"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  can,
  requireAccess,
  requirePermission,
  requireVisibleCase,
  toRoleAccess,
} from "@/lib/access";
import type { Permission } from "@/lib/permissions";
import { createCaseFolder, trashDriveFile, uploadFileToDrive, uploadedFileInfo } from "@/lib/googleDrive";
import {
  CASE_SUBFOLDERS,
  designSubfolder,
  isCaseSubfolder,
  uploadSubfolder,
  type CaseSubfolder,
} from "@/lib/caseFolders";
import { readAdjustment, readAdjustmentRows, syncCaseTotals } from "@/lib/adjustments";
import {
  notifyCeramistAssigned,
  notifyRoleAssigned,
  notifyDesignerAssigned,
  notifyDesignerIbarDone,
  notifyLabLeadersAssigned,
  notifyLabLeadersReviewReady,
  notifyLabLeadersMatchingDone,
  notifyMatchingReady,
  notifyProblemReported,
  notifyDesignerRedesign,
  notifyTryInReady,
  notifyPhotogrammetryDone,
  notifyPhotogrammetryNeeded,
  notifyStatusWatchers,
  notifyWorkReviewed,
  notifyWorkSubmitted,
} from "@/lib/notifications";
import {
  APPROVAL_ROUTES,
  CERAMIST_ASSIGNABLE_STATUSES,
  type ApprovalRoute,
  type CaseFileType,
  type CaseStatus,
  type ReviewDecision,
} from "@/lib/constants";
import { ceramistFeeFor, computeCasePricing, designerFeeFor, ibarFeeFor, matchingFeeFor, millingFeeFor } from "@/lib/pricing";
import { IBAR_ROLE_KEY, MATCHING_ROLE_KEY, MILLING_ROLE_KEY, PHOTOGRAMMETRY_ROLE_KEY } from "@/lib/permissions";
import { remakePeople, remakeShare } from "@/lib/remake";
import { refreshCaseRoleFees, roleFeeFor } from "@/lib/roleFees";
import {
  linesKey,
  parseLineInputs,
  pricedLinesForCase,
  priceLines,
  unitTotals,
} from "@/lib/caseMaterials";
import { activeDesignerId, isBeforeIbar } from "@/lib/caseFlow";
import { availableRoutes, getStatuses, hiddenStatuses, nextStatus, statusLabel } from "@/lib/statuses";
import { assertChecklistDone } from "@/lib/checklists";
import { problemStatuses } from "@/lib/problems";
import { cleanAddress, cleanPhone } from "@/lib/doctors";
import { activeFields, parseFieldValues, saveFieldValues } from "@/lib/customFields";

const createCaseSchema = z.object({
  doctorId: z.string().min(1, "Select a doctor"),
  newDoctorName: z.string().optional(),
  ibarDesignerId: z.string().optional(),
  newIbarDesignerName: z.string().optional(),
  patientName: z.string().trim().min(1, "Patient name is required"),
  system: z.string().optional(),
  shade: z.string().optional(),
  dueDate: z.string().optional(),
  notes: z.string().optional(),
  matchingBy: z.string().trim().optional(),
  needsPhotogrammetry: z.boolean(),
  fullArch: z.boolean(),
  assignedDesignerId: z.string().optional(),
  firstDesignerId: z.string().optional(),
});

function emptyToUndefined(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  return value;
}

function parseUnits(formData: FormData): { code: string }[] {
  return formData
    .getAll("unitCode")
    .map((v) => String(v).trim())
    .filter(Boolean)
    .map((code) => ({ code }));
}

// A designer or ceramist must be an active user whose role allows that work.
async function assertCanWork(userId: string, permission: Permission, what: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { role: true } });
  if (!user || !user.active || !toRoleAccess(user.role).permissions.has(permission)) {
    throw new Error(`That person can't be assigned as ${what}.`);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

// A file the browser already sent straight to Drive (see DirectFileField).
type DriveUpload = { driveFileId: string };

// The files a form sent for `field`: uploaded straight to Drive (the usual
// way: "<field>__uploaded" holds a JSON list of Drive ids) or attached.
function filesFrom(formData: FormData | undefined, field: string): (File | DriveUpload)[] {
  if (!formData) return [];
  const direct = formData.getAll(field).filter((f): f is File => f instanceof File && f.size > 0);
  let ids: unknown = [];
  try {
    ids = JSON.parse(String(formData.get(`${field}__uploaded`) || "[]"));
  } catch {
    ids = [];
  }
  const uploaded = (Array.isArray(ids) ? ids : [])
    .filter((id): id is string => typeof id === "string" && /^[\w-]{10,100}$/.test(id))
    .map((driveFileId) => ({ driveFileId }));
  return [...uploaded, ...direct];
}

async function attachFile(
  caseId: string,
  folderId: string,
  file: File | DriveUpload,
  type: CaseFileType,
  uploadedById: string,
  subfolder?: CaseSubfolder
) {
  const stage = (await prisma.case.findUnique({ where: { id: caseId }, select: { status: true } }))?.status ?? null;

  if (!(file instanceof File)) {
    // Already in Drive: check it's in this case's folder (or one of its
    // subfolders), then record it. The same file twice returns the first.
    const existing = await prisma.caseFile.findFirst({ where: { driveFileId: file.driveFileId, caseId } });
    if (existing) return existing;
    const info = await uploadedFileInfo(file.driveFileId);
    const inCaseFolder = info.parentId === folderId;
    if (!inCaseFolder && !info.grandParents.includes(folderId)) {
      throw new Error("That file isn't in this case's Drive folder.");
    }
    return prisma.caseFile.create({
      data: {
        caseId,
        type,
        fileName: info.name,
        driveFileId: info.id,
        driveLink: info.url,
        uploadedById,
        folder: inCaseFolder ? null : info.parentName,
        stage,
      },
    });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const uploaded = await uploadFileToDrive(
    folderId,
    file.name,
    file.type || "application/octet-stream",
    buffer,
    subfolder
  );

  return prisma.caseFile.create({
    data: {
      caseId,
      type,
      fileName: file.name,
      driveFileId: uploaded.id,
      driveLink: uploaded.url,
      uploadedById,
      folder: subfolder ? CASE_SUBFOLDERS[subfolder] : null,
      stage,
    },
  });
}

export async function createCase(formData: FormData) {
  const session = await requirePermission("case.create");

  const parsed = createCaseSchema.safeParse({
    doctorId: formData.get("doctorId") ?? "",
    newDoctorName: emptyToUndefined(formData.get("newDoctorName")),
    ibarDesignerId: emptyToUndefined(formData.get("ibarDesignerId")),
    newIbarDesignerName: emptyToUndefined(formData.get("newIbarDesignerName")),
    patientName: formData.get("patientName") ?? "",
    system: emptyToUndefined(formData.get("system")),
    shade: emptyToUndefined(formData.get("shade")),
    dueDate: emptyToUndefined(formData.get("dueDate")),
    notes: emptyToUndefined(formData.get("notes")),
    matchingBy: emptyToUndefined(formData.get("matchingBy")),
    needsPhotogrammetry: formData.get("needsPhotogrammetry") === "on",
    fullArch: formData.get("fullArch") === "on",
    assignedDesignerId: emptyToUndefined(formData.get("assignedDesignerId")),
    firstDesignerId: emptyToUndefined(formData.get("firstDesignerId")),
  });

  if (!parsed.success) {
    redirect(`/cases/new?error=${encodeURIComponent(parsed.error.issues.map((i) => i.message).join(", "))}`);
  }

  const data = parsed.data;
  const scanFiles = filesFrom(formData, "scanFile");

  let createdId: string;
  try {
    const units = parseUnits(formData);
    const lineInputs = parseLineInputs(formData);
    const pricedLines = await priceLines(lineInputs);
    const fieldValues = parseFieldValues(formData, await activeFields());

    const doctor =
      data.doctorId === "__new__"
        ? await (async () => {
            const name = data.newDoctorName?.trim();
            if (!name) throw new Error("Enter the new doctor's name.");
            const phone = cleanPhone(formData.get("doctorPhone") ?? formData.get("newDoctorPhone"), true);
            const address = cleanAddress(formData.get("doctorAddress") ?? formData.get("newDoctorAddress"));
            const existing = await prisma.doctor.findUnique({ where: { name } });
            if (existing) {
              // Same name already listed: fill in what it was missing.
              return prisma.doctor.update({
                where: { id: existing.id },
                data: { phone: existing.phone ?? phone, address: existing.address ?? address },
              });
            }
            return prisma.doctor.create({ data: { name, phone, address } });
          })()
        : await saveDoctorContact(data.doctorId, formData);

    const ibarDesigner =
      data.ibarDesignerId === "__new__"
        ? await (async () => {
            const name = data.newIbarDesignerName?.trim();
            if (!name) throw new Error("Enter the new ibar designer's name.");
            return prisma.ibarDesigner.upsert({ where: { name }, create: { name }, update: {} });
          })()
        : data.ibarDesignerId
          ? await prisma.ibarDesigner.findUniqueOrThrow({ where: { id: data.ibarDesignerId } })
          : null;

    // A designer before the ibar only makes sense when there is an ibar.
    const firstDesignerId = ibarDesigner ? data.firstDesignerId : undefined;
    if (data.assignedDesignerId) await assertCanWork(data.assignedDesignerId, "work.design", "a designer");
    if (firstDesignerId) await assertCanWork(firstDesignerId, "work.design", "a designer");

    const pricing = computeCasePricing({
      lines: pricedLines,
      hasDesigner: !!data.assignedDesignerId,
      hasFirstDesigner: !!firstDesignerId,
      hasCeramist: false,
      hasIbarDesigner: !!ibarDesigner,
      needsPhotogrammetry: data.needsPhotogrammetry,
    });

    // Extra fees / deductions typed on the form (only for people allowed to).
    const adjustments = can(session, "money.adjust") ? readAdjustmentRows(formData) : [];

    const folder = await createCaseFolder(doctor.name, data.patientName);
    const startStatus = await nextStatus("READY_FOR_DESIGN");

    const created = await prisma.case.create({
      data: {
        status: startStatus,
        doctorId: doctor.id,
        ibarDesignerId: ibarDesigner?.id ?? null,
        ...pricing,
        units: { create: units },
        materials: { create: lineInputs.map((l, i) => ({ ...l, pricePerUnit: pricedLines[i].material.pricePerUnit })) },
        ...unitTotals(lineInputs),
        patientName: data.patientName,
        system: data.system,
        shade: data.shade,
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
        notes: data.notes,
        matchingBy: data.matchingBy || null,
        needsPhotogrammetry: data.needsPhotogrammetry,
        fullArch: data.fullArch,
        assignedDesignerId: data.assignedDesignerId,
        firstDesignerId: firstDesignerId ?? null,
        driveFolderId: folder.id,
        driveFolderUrl: folder.url,
        createdById: session.userId,
      },
    });

    await saveFieldValues(created.id, fieldValues);
    if (adjustments.length > 0) {
      await prisma.caseAdjustment.createMany({
        data: adjustments.map((a) => ({ ...a, caseId: created.id, createdById: session.userId })),
      });
      await syncCaseTotals(created.id);
    }

    for (const scanFile of scanFiles) {
      await attachFile(created.id, folder.id, scanFile, "SCAN", session.userId, "SCANS");
    }

    if (data.needsPhotogrammetry) {
      await notifyPhotogrammetryNeeded(created.id, data.patientName);
    }

    // Only whoever works first is told now; on ibar cases the second designer
    // hears about it when the ibar is done (see completeIbar).
    const startsWith = ibarDesigner ? firstDesignerId : data.assignedDesignerId;
    if (startsWith) {
      await notifyDesignerAssigned(created.id, startsWith, data.patientName);
      await notifyLabLeadersAssigned(created.id, data.patientName, startsWith, session.userId);
    }
    await notifyStatusWatchers(created.id, data.patientName, startStatus, session.userId);

    createdId = created.id;
  } catch (error) {
    redirect(`/cases/new?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath("/cases");
  redirect(`/cases/${createdId}`);
}

// `slot` "first" is the designer before the ibar; "second" is the assigned
// designer (the only one on cases without an ibar).
export async function assignDesigner(
  caseId: string,
  designerId: string | null,
  slot: "first" | "second" = "second"
) {
  const session = await requirePermission("case.assign");

  try {
    const previous = await requireVisibleCase(session, caseId);
    const currentId = slot === "first" ? previous.firstDesignerId : previous.assignedDesignerId;
    if (designerId) await assertCanWork(designerId, "work.design", "a designer");

    let fee = slot === "first" ? previous.firstDesignerFee : previous.designerFee;
    if (designerId && designerId !== currentId) {
      fee = designerFeeFor(await pricedLinesForCase(caseId));
    } else if (!designerId) {
      fee = null;
    }

    await prisma.case.update({
      where: { id: caseId },
      data:
        slot === "first"
          ? { firstDesignerId: designerId, firstDesignerFee: fee }
          : { assignedDesignerId: designerId, designerFee: fee },
    });

    // Tell them only if it's their turn; a second designer picked while the
    // case is still before the ibar is told when the ibar is done.
    const theirTurn =
      slot === "first"
        ? isBeforeIbar(previous) && previous.status !== "IBAR_DESIGN"
        : !isBeforeIbar(previous);
    if (designerId && designerId !== currentId && theirTurn) {
      await notifyDesignerAssigned(caseId, designerId, previous.patientName);
      await notifyLabLeadersAssigned(caseId, previous.patientName, designerId, session.userId);
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

export async function startDesign(caseId: string) {
  const session = await requirePermission("work.design");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (activeDesignerId(caseRecord) !== session.userId) {
      throw new Error("This case isn't assigned to you.");
    }
    if (caseRecord.status !== "READY_FOR_DESIGN") {
      throw new Error("This case is not ready to start.");
    }
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    await prisma.case.update({
      where: { id: caseId },
      data: { status: "IN_DESIGN" },
    });
    await notifyStatusWatchers(caseId, caseRecord.patientName, "IN_DESIGN", session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

export async function submitForReview(caseId: string, formData: FormData) {
  const session = await requirePermission("work.design");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (activeDesignerId(caseRecord) !== session.userId) {
      throw new Error("This case isn't assigned to you.");
    }
    const submittable = ["IN_DESIGN", "CHANGES_REQUESTED", "REDESIGN"];
    if ((await hiddenStatuses()).has("IN_DESIGN")) submittable.push("READY_FOR_DESIGN");
    if (!submittable.includes(caseRecord.status)) {
      throw new Error("This case can't be submitted for review right now.");
    }
    if (!caseRecord.driveFolderId) {
      throw new Error("This case has no Drive folder to upload into.");
    }
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    const designFiles = filesFrom(formData, "designFile");
    if (designFiles.length === 0) throw new Error("Attach the design file before submitting for review.");

    for (const designFile of designFiles) {
      await attachFile(caseId, caseRecord.driveFolderId, designFile, "DESIGN", session.userId, designSubfolder(caseRecord));
    }

    // Every design goes to review; matching only happens after a try-in.
    const beforeIbar = isBeforeIbar(caseRecord);
    const redesign = caseRecord.status === "REDESIGN";
    await prisma.case.update({ where: { id: caseId }, data: { status: "WAITING_FOR_REVIEW" } });
    await notifyStatusWatchers(caseId, caseRecord.patientName, "WAITING_FOR_REVIEW", session.userId);
    await notifyLabLeadersReviewReady(
      caseId,
      caseRecord.patientName,
      beforeIbar ? "design before ibar" : redesign ? "redesign after try-in" : undefined
    );
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

export async function reviewCase(
  caseId: string,
  decision: ReviewDecision,
  comment: string | undefined,
  route?: ApprovalRoute
) {
  const session = await requirePermission("case.review");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (caseRecord.status !== "WAITING_FOR_REVIEW") {
      throw new Error("This case is not waiting for review.");
    }
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    // Approving the design before the ibar sends the case to the ibar designer;
    // any other approval goes to printing or milling, as the reviewer picks.
    const beforeIbar = isBeforeIbar(caseRecord);
    if (
      decision === "APPROVED" &&
      !beforeIbar &&
      !(route && Object.hasOwn(APPROVAL_ROUTES, route) && availableRoutes(await hiddenStatuses()).includes(route))
    ) {
      throw new Error("Pick where the case goes next: printing or milling.");
    }

    await prisma.caseReview.create({
      data: {
        caseId,
        decision,
        comment,
        reviewedById: session.userId,
      },
    });

    let next: CaseStatus;
    let production = {};
    if (decision !== "APPROVED") next = await nextStatus("CHANGES_REQUESTED");
    else if (beforeIbar) next = "IBAR_DESIGN";
    else {
      next = route === "MILL" ? "MILLING" : "PRINTING";
      production = { productionMethod: next, printForTryIn: route === "PRINT_TRYIN" };
    }
    await prisma.case.update({ where: { id: caseId }, data: { status: next, ...production } });
    await notifyStatusWatchers(caseId, caseRecord.patientName, next, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

export async function assignCeramist(caseId: string, ceramistId: string | undefined) {
  const session = await requirePermission("case.assign");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (!CERAMIST_ASSIGNABLE_STATUSES.includes(caseRecord.status as CaseStatus)) {
      throw new Error("The ceramist can be assigned once the design has been submitted.");
    }

    const resolvedId = ceramistId || null;
    if (resolvedId) await assertCanWork(resolvedId, "work.ceramist", "a ceramist");
    // Changing nothing keeps the fee that was locked when they were assigned.
    if (resolvedId === caseRecord.ceramistId) return;

    let ceramistFee: number | null = null;
    if (resolvedId) ceramistFee = ceramistFeeFor(await pricedLinesForCase(caseId));

    await prisma.case.update({
      where: { id: caseId },
      data: { ceramistId: resolvedId, ceramistFee },
    });
    if (resolvedId) await notifyCeramistAssigned(caseId, resolvedId, caseRecord.patientName);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

export async function markDelivered(caseId: string) {
  const session = await requirePermission("case.deliver");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (caseRecord.status !== "COMPLETED") {
      throw new Error(`Only cases in ${await statusLabel("COMPLETED")} can be marked as delivered.`);
    }
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    // Delivered again after being moved back: its money already counts in
    // the month it was first delivered, so the date stays.
    await prisma.case.update({
      where: { id: caseId },
      data: { status: "DELIVERED", ...(caseRecord.deliveredAt ? {} : { deliveredAt: new Date() }) },
    });
    await notifyStatusWatchers(caseId, caseRecord.patientName, "DELIVERED", session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// Printing / Milling -> Stain & Glaze -> Completed (a print for a try-in goes
// to the doctor instead; see completeTryIn).
const PRODUCTION_STEPS: Record<string, { next: CaseStatus; permission: Permission }> = {
  PRINTING: { next: "STAIN_AND_GLAZE", permission: "case.printing" },
  MILLING: { next: "STAIN_AND_GLAZE", permission: "case.milling" },
  STAIN_AND_GLAZE: { next: "COMPLETED", permission: "case.stainGlaze" },
};

export async function advanceProduction(caseId: string) {
  const session = await requireAccess();

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const step = PRODUCTION_STEPS[caseRecord.status];
    if (!step) throw new Error("This case isn't in printing, milling or stain & glaze.");
    // Each step has its own permission (e.g. a Milling role vs a Ceramist role).
    if (!can(session, step.permission)) {
      throw new Error("You don't have permission for this step.");
    }
    const next: CaseStatus =
      caseRecord.status === "PRINTING" && caseRecord.printForTryIn ? "TRY_IN" : await nextStatus(step.next);
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    await prisma.case.update({
      where: { id: caseId },
      data: { status: next, ...(next === "DELIVERED" && !caseRecord.deliveredAt ? { deliveredAt: new Date() } : {}) },
    });
    await notifyStatusWatchers(caseId, caseRecord.patientName, next, session.userId);
    if (next === "TRY_IN") await notifyTryInReady(caseId, caseRecord.patientName, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// The doctor tried the print in; the new scans come back and the case goes to
// matching, then back to the designer for the redesign.
export async function completeTryIn(caseId: string, formData: FormData) {
  const session = await requirePermission("case.tryIn");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (caseRecord.status !== "TRY_IN") throw new Error("This case isn't at the doctor for a try-in.");
    if (!caseRecord.driveFolderId) throw new Error("This case has no Drive folder to upload into.");
    const files = filesFrom(formData, "scanFiles");
    if (files.length === 0) throw new Error("Attach the new scans from the try-in.");
    // Back at the lab after the try-in: it gets a new due date.
    const newDue = String(formData.get("newDueDate") ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDue)) throw new Error("Pick the new due date for the case.");
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    for (const file of files) {
      await attachFile(caseId, caseRecord.driveFolderId, file, "SCAN", session.userId, "TRYIN_SCANS");
    }
    const next = await nextStatus("MATCHING");
    await prisma.case.update({
      where: { id: caseId },
      data: { status: next, tryInDoneAt: new Date(), printForTryIn: false, dueDate: new Date(`${newDue}T00:00:00Z`) },
    });
    await notifyStatusWatchers(caseId, caseRecord.patientName, next, session.userId);
    if (next === "MATCHING") {
      await notifyMatchingReady(caseId, caseRecord.patientName, caseRecord.matchingBy?.trim() || null);
    } else {
      const designerId = activeDesignerId(caseRecord);
      if (designerId) await notifyDesignerRedesign(caseId, designerId, caseRecord.patientName);
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// Ibar Design -> Ready for Design, handing the case to the second designer.
export async function completeIbar(caseId: string, formData: FormData) {
  const session = await requirePermission("case.ibar");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (caseRecord.status !== "IBAR_DESIGN") throw new Error("This case isn't in ibar design.");
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    for (const file of filesFrom(formData, "ibarFile")) {
      if (!caseRecord.driveFolderId) throw new Error("This case has no Drive folder to upload into.");
      await attachFile(caseId, caseRecord.driveFolderId, file, "IBAR", session.userId, "IBAR");
    }

    const next = await nextStatus("READY_FOR_DESIGN");
    await prisma.case.update({
      where: { id: caseId },
      data: { status: next, ibarDoneAt: new Date() },
    });
    await handOffAfterIbar(caseRecord, session.userId);
    await notifyStatusWatchers(caseId, caseRecord.patientName, next, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

async function handOffAfterIbar(
  c: { id: string; patientName: string; assignedDesignerId: string | null },
  actorId: string
) {
  if (!c.assignedDesignerId) return;
  await notifyDesignerIbarDone(c.id, c.assignedDesignerId, c.patientName);
  await notifyLabLeadersAssigned(c.id, c.patientName, c.assignedDesignerId, actorId);
}

// Puts a person from an assignable role (milling, printing, ...) on a case, at
// any stage; an empty userId removes them. Their fee (role fee per unit x the
// case's units) is locked now.
export async function assignRolePerson(caseId: string, roleId: string, userId: string | null) {
  const session = await requirePermission("case.assign");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const role = await prisma.role.findUnique({ where: { id: roleId } });
    if (!role || !role.assignable) throw new Error("That role can't be assigned to cases.");
    const current = await prisma.caseAssignment.findUnique({
      where: { caseId_roleId: { caseId, roleId } },
    });

    if (!userId) {
      if (current) await prisma.caseAssignment.delete({ where: { id: current.id } });
      // No I-Bar designer in the role any more: the old ibar field's fee counts again.
      if (current && role.key === IBAR_ROLE_KEY && caseRecord.ibarDesignerId) {
        await prisma.case.update({ where: { id: caseId }, data: { ibarFee: ibarFeeFor(await pricedLinesForCase(caseId)) } });
      }
    } else if (userId !== current?.userId) {
      const person = await prisma.user.findUnique({ where: { id: userId } });
      if (!person || !person.active || person.roleId !== roleId) {
        throw new Error(`That person doesn't have the ${role.name} role.`);
      }
      const units = (caseRecord.unitsUpper ?? 0) + (caseRecord.unitsLower ?? 0);
      // Matching, milling and I-Bar design are paid per material (Pricing
      // page), like designers and ceramists; other roles use the role's own
      // fee per unit.
      const fee = roleFeeFor(role, await pricedLinesForCase(caseId), units);
      await prisma.caseAssignment.upsert({
        where: { caseId_roleId: { caseId, roleId } },
        create: { caseId, roleId, userId, fee },
        update: { userId, fee },
      });
      if (role.key === IBAR_ROLE_KEY) await refreshCaseRoleFees(caseId);
      await notifyRoleAssigned(caseId, userId, role.name, caseRecord.patientName);
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

// Someone working on the case (designer, ceramist or an assignable role like
// Milling) uploads a file for review. The case status doesn't change.
export async function submitWork(caseId: string, formData: FormData) {
  const session = await requirePermission("work.upload");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const onCase =
      [caseRecord.assignedDesignerId, caseRecord.firstDesignerId, caseRecord.ceramistId].includes(session.userId) ||
      caseRecord.assignments.some((a) => a.userId === session.userId);
    if (!onCase) throw new Error("You can only upload work on cases you're assigned to.");
    if (!caseRecord.driveFolderId) throw new Error("This case has no Drive folder to upload into.");

    const file = filesFrom(formData, "workFile")[0];
    if (!file) throw new Error("Attach the file to submit.");
    const note = String(formData.get("note") ?? "").trim() || null;

    const saved = await attachFile(
      caseId,
      caseRecord.driveFolderId,
      file,
      "WORK",
      session.userId,
      uploadSubfolder(caseRecord.status, session.role.name)
    );
    await prisma.workSubmission.create({
      data: { caseId, fileId: saved.id, uploadedById: session.userId, roleName: session.role.name, note },
    });
    await notifyWorkSubmitted(caseId, caseRecord.patientName, session.name, session.role.name, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
}

export async function reviewWork(submissionId: string, approved: boolean, comment: string | undefined) {
  const session = await requirePermission("case.reviewWork");
  const submission = await prisma.workSubmission.findUnique({ where: { id: submissionId } });
  if (!submission) redirect("/cases");

  try {
    const caseRecord = await requireVisibleCase(session, submission.caseId);
    if (submission.status !== "PENDING") throw new Error("This upload was already reviewed.");
    await prisma.workSubmission.update({
      where: { id: submissionId },
      data: {
        status: approved ? "APPROVED" : "CHANGES_REQUESTED",
        reviewComment: comment?.trim() || null,
        reviewedById: session.userId,
        reviewedAt: new Date(),
      },
    });
    await notifyWorkReviewed(submission.caseId, caseRecord.patientName, submission.uploadedById, approved, comment?.trim() || null);
  } catch (error) {
    redirect(`/cases/${submission.caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${submission.caseId}`);
}

// Ticks or unticks a checklist item in the case's current status. Anyone who
// can see the case can do it; who and when is recorded.
export async function toggleChecklistItem(caseId: string, key: string) {
  const session = await requireAccess();
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const [kind, id] = key.split(":");
    if (kind === "t") {
      const template = await prisma.checklistTemplateItem.findUnique({ where: { id } });
      if (!template || template.status !== caseRecord.status) throw new Error("That item isn't on this case's checklist.");
      const current = await prisma.caseChecklistItem.findUnique({
        where: { caseId_templateItemId: { caseId, templateItemId: id } },
      });
      const done = !current?.done;
      await prisma.caseChecklistItem.upsert({
        where: { caseId_templateItemId: { caseId, templateItemId: id } },
        create: { caseId, status: template.status, templateItemId: id, done, doneById: session.userId, doneAt: new Date() },
        update: { done, doneById: done ? session.userId : null, doneAt: done ? new Date() : null },
      });
    } else {
      const item = await prisma.caseChecklistItem.findUnique({ where: { id } });
      if (!item || item.caseId !== caseId || item.status !== caseRecord.status) {
        throw new Error("That item isn't on this case's checklist.");
      }
      const done = !item.done;
      await prisma.caseChecklistItem.update({
        where: { id },
        data: { done, doneById: done ? session.userId : null, doneAt: done ? new Date() : null },
      });
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

// An extra checklist item for just this case, in its current status.
export async function addCaseChecklistItem(caseId: string, text: string) {
  const session = await requirePermission("page.checklists");
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const clean = text.trim();
    if (!clean) throw new Error("Write the checklist item first.");
    await prisma.caseChecklistItem.create({ data: { caseId, status: caseRecord.status, text: clean.slice(0, 200) } });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

export async function removeCaseChecklistItem(caseId: string, itemId: string) {
  const session = await requirePermission("page.checklists");
  try {
    await requireVisibleCase(session, caseId);
    await prisma.caseChecklistItem.deleteMany({ where: { id: itemId, caseId, templateItemId: null } });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

// Any file, any time, into the subfolder the uploader picks ("" = the patient
// folder itself). Permission "Upload files to a case at any time".
export async function uploadCaseFile(caseId: string, formData: FormData) {
  const session = await requirePermission("case.upload");
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (!caseRecord.driveFolderId) throw new Error("This case has no Drive folder to upload into.");
    const files = filesFrom(formData, "caseFile");
    if (files.length === 0) throw new Error("Attach the file to upload.");
    const folder = formData.get("subfolder") || undefined;
    if (folder !== undefined && !isCaseSubfolder(folder)) throw new Error("Pick a folder to upload into.");
    for (const file of files) {
      await attachFile(caseId, caseRecord.driveFolderId, file, "OTHER", session.userId, folder);
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

// Manual move to any status (built-in or custom). Only the status changes:
// none of the automatic steps run, but roles watching that status are told.
export async function setCaseStatus(caseId: string, status: string, newDueDate = "") {
  const session = await requirePermission("case.setStatus");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const statuses = await getStatuses();
    if (!statuses.some((s) => s.key === status)) throw new Error("Pick a status.");
    if (status === caseRecord.status) return;
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    // Back at the lab from the try-in: the case gets a new due date (not
    // needed when it goes straight to delivered/completed).
    const backFromTryIn = caseRecord.status === "TRY_IN" && status !== "DELIVERED" && status !== "COMPLETED";
    if (backFromTryIn && !/^\d{4}-\d{2}-\d{2}$/.test(newDueDate)) {
      throw new Error("The case is back from the try-in: pick its new due date.");
    }

    await prisma.case.update({
      where: { id: caseId },
      data: {
        status,
        // Once delivered, a case keeps its delivery date (and its money stays
        // in that month) even if it is moved to another status and back.
        ...(status === "DELIVERED" && !caseRecord.deliveredAt ? { deliveredAt: new Date() } : {}),
        ...(backFromTryIn ? { dueDate: new Date(`${newDueDate}T00:00:00Z`), tryInDoneAt: new Date(), printForTryIn: false } : {}),
      },
    });
    await notifyStatusWatchers(caseId, caseRecord.patientName, status, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// Optional files from the matching go to "data after matching".
export async function completeMatching(caseId: string, formData?: FormData) {
  const session = await requirePermission("case.matching");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (caseRecord.status !== "MATCHING") throw new Error("This case isn't in matching.");
    await assertChecklistDone(caseId, caseRecord.status, await statusLabel(caseRecord.status));

    const files = filesFrom(formData, "matchingFiles");
    if (files.length > 0 && !caseRecord.driveFolderId) throw new Error("This case has no Drive folder to upload into.");
    for (const file of files) {
      await attachFile(caseId, caseRecord.driveFolderId!, file, "MATCHING", session.userId, "MATCHING_DATA");
    }

    // Done by the matching person themselves: they're assigned if nobody is.
    const me = await prisma.user.findUnique({ where: { id: session.userId }, include: { role: true } });
    if (me?.role.key === MATCHING_ROLE_KEY) {
      const assigned = await prisma.caseAssignment.findUnique({ where: { caseId_roleId: { caseId, roleId: me.roleId } } });
      if (!assigned) await prisma.caseAssignment.create({ data: { caseId, roleId: me.roleId, userId: me.id } });
    }

    if (caseRecord.tryInDoneAt) {
      const next = await nextStatus("REDESIGN");
      await prisma.case.update({ where: { id: caseId }, data: { status: next } });
      await notifyStatusWatchers(caseId, caseRecord.patientName, next, session.userId);
      const designerId = activeDesignerId(caseRecord);
      if (designerId) await notifyDesignerRedesign(caseId, designerId, caseRecord.patientName);
    } else {
      await prisma.case.update({ where: { id: caseId }, data: { status: "WAITING_FOR_REVIEW" } });
      await notifyLabLeadersMatchingDone(caseId, caseRecord.patientName, session.userId);
      await notifyStatusWatchers(caseId, caseRecord.patientName, "WAITING_FOR_REVIEW", session.userId);
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// Photogrammetry runs alongside the main flow; it doesn't change the status.
export async function markPhotogrammetryDone(caseId: string, formData: FormData) {
  const session = await requirePermission("case.photogrammetry");

  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (!caseRecord.needsPhotogrammetry) {
      throw new Error("This case doesn't need photogrammetry.");
    }
    if (caseRecord.photogrammetryDoneAt) throw new Error("Photogrammetry is already done.");

    for (const file of filesFrom(formData, "photogrammetryFile")) {
      if (!caseRecord.driveFolderId) throw new Error("This case has no Drive folder to upload into.");
      await attachFile(caseId, caseRecord.driveFolderId, file, "PHOTOGRAMMETRY", session.userId);
    }

    await prisma.case.update({
      where: { id: caseId },
      data: { photogrammetryDoneAt: new Date(), photogrammetryDoneById: session.userId },
    });
    // Done by the photogrammetry person themselves: they're assigned (and earn
    // the photogrammetry fee) if nobody is yet.
    const me = await prisma.user.findUnique({ where: { id: session.userId }, include: { role: true } });
    if (me?.role.key === PHOTOGRAMMETRY_ROLE_KEY) {
      const assigned = await prisma.caseAssignment.findUnique({ where: { caseId_roleId: { caseId, roleId: me.roleId } } });
      if (!assigned) await prisma.caseAssignment.create({ data: { caseId, roleId: me.roleId, userId: me.id } });
    }
    await notifyPhotogrammetryDone(caseId, caseRecord.patientName, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

const updateCaseSchema = createCaseSchema.omit({ assignedDesignerId: true });

export async function updateCase(formData: FormData) {
  const session = await requirePermission("case.edit");
  const caseId = formData.get("caseId") as string;

  const parsed = updateCaseSchema.safeParse({
    doctorId: formData.get("doctorId") ?? "",
    newDoctorName: emptyToUndefined(formData.get("newDoctorName")),
    ibarDesignerId: emptyToUndefined(formData.get("ibarDesignerId")),
    newIbarDesignerName: emptyToUndefined(formData.get("newIbarDesignerName")),
    patientName: formData.get("patientName") ?? "",
    system: emptyToUndefined(formData.get("system")),
    shade: emptyToUndefined(formData.get("shade")),
    dueDate: emptyToUndefined(formData.get("dueDate")),
    notes: emptyToUndefined(formData.get("notes")),
    matchingBy: emptyToUndefined(formData.get("matchingBy")),
    needsPhotogrammetry: formData.get("needsPhotogrammetry") === "on",
    fullArch: formData.get("fullArch") === "on",
  });

  if (!parsed.success) {
    redirect(
      `/cases/${caseId}/edit?error=${encodeURIComponent(parsed.error.issues.map((i) => i.message).join(", "))}`
    );
  }
  const data = parsed.data;

  try {
    const previous = await requireVisibleCase(session, caseId);
    // Moving the due date later is a delay: it needs a reason and who caused it.
    const newDue = data.dueDate ? new Date(data.dueDate) : null;
    const extended = !!previous.dueDate && !!newDue && newDue.getTime() > previous.dueDate.getTime();
    let delay: { reason: string; userId: string | null; label: string } | null = null;
    if (extended) {
      const reason = String(formData.get("delayReason") ?? "").trim().slice(0, 300);
      if (!reason) throw new Error("You moved the due date later: write the reason for the delay.");
      const by = String(formData.get("delayBy") ?? "LAB");
      if (by.startsWith("user:")) {
        const person = await prisma.user.findUnique({ where: { id: by.slice(5) }, select: { id: true, name: true } });
        delay = { reason, userId: person?.id ?? null, label: person?.name ?? "Lab / other" };
      } else {
        delay = { reason, userId: null, label: by === "DOCTOR" ? "The doctor" : "Lab / other" };
      }
    }
    const previousLines = await prisma.caseMaterial.findMany({ where: { caseId } });
    const units = parseUnits(formData);
    const lineInputs = parseLineInputs(formData);
    const pricedLines = await priceLines(lineInputs);
    const fieldValues = parseFieldValues(formData, await activeFields());

    const doctor =
      data.doctorId === "__new__"
        ? await (async () => {
            const name = data.newDoctorName?.trim();
            if (!name) throw new Error("Enter the new doctor's name.");
            const phone = cleanPhone(formData.get("doctorPhone") ?? formData.get("newDoctorPhone"), true);
            const address = cleanAddress(formData.get("doctorAddress") ?? formData.get("newDoctorAddress"));
            const existing = await prisma.doctor.findUnique({ where: { name } });
            if (existing) {
              // Same name already listed: fill in what it was missing.
              return prisma.doctor.update({
                where: { id: existing.id },
                data: { phone: existing.phone ?? phone, address: existing.address ?? address },
              });
            }
            return prisma.doctor.create({ data: { name, phone, address } });
          })()
        : await saveDoctorContact(data.doctorId, formData);

    const ibarDesigner =
      data.ibarDesignerId === "__new__"
        ? await (async () => {
            const name = data.newIbarDesignerName?.trim();
            if (!name) throw new Error("Enter the new ibar designer's name.");
            return prisma.ibarDesigner.upsert({ where: { name }, create: { name }, update: {} });
          })()
        : data.ibarDesignerId
          ? await prisma.ibarDesigner.findUniqueOrThrow({ where: { id: data.ibarDesignerId } })
          : null;


    // Locked-in amounts are only recalculated when something that affects
    // money changed; correcting a name or a note leaves them alone.
    const pricingChanged =
      linesKey(previousLines) !== linesKey(lineInputs) ||
      previous.ibarDesignerId !== (ibarDesigner?.id ?? null) ||
      previous.needsPhotogrammetry !== data.needsPhotogrammetry;

    // An ibar designer added before any design starts means the first
    // designer goes first; added later, it's only recorded (treated as done).
    // Removing it while waiting for the ibar releases the case to the designer.
    const hasIbar = !!ibarDesigner;
    const ibarDoneAt = !hasIbar
      ? null
      : previous.ibarDesignerId
        ? previous.ibarDoneAt
        : previous.status === "READY_FOR_DESIGN"
          ? null
          : new Date();
    const status =
      !hasIbar && previous.status === "IBAR_DESIGN" ? await nextStatus("READY_FOR_DESIGN") : previous.status;

    const repriced = pricingChanged
      ? computeCasePricing({
          lines: pricedLines,
          hasDesigner: !!previous.assignedDesignerId,
          hasFirstDesigner: !!previous.firstDesignerId,
          hasCeramist: !!previous.ceramistId,
          hasIbarDesigner: !!ibarDesigner,
          needsPhotogrammetry: data.needsPhotogrammetry,
        })
      : null;
    // The case's own extra fees and deductions stay on top of the new price.
    const pricing = repriced
      ? { ...repriced, totalPrice: repriced.totalPrice + (previous.extraFee ?? 0) - (previous.deduction ?? 0) }
      : {};

    await prisma.case.update({
      where: { id: caseId },
      data: {
        doctorId: doctor.id,
        patientName: data.patientName,
        ...unitTotals(lineInputs),
        materials: {
          deleteMany: {},
          // Re-priced lines take today's price; unchanged lines keep theirs.
          create: lineInputs.map((l, i) => {
            const kept = previousLines.find(
              (p) => p.arch === l.arch && p.materialId === l.materialId && p.units === l.units && p.metalTypeId === l.metalTypeId
            );
            return {
              ...l,
              pricePerUnit: !pricingChanged && kept ? kept.pricePerUnit : pricedLines[i].material.pricePerUnit,
            };
          }),
        },
        ibarDesignerId: ibarDesigner?.id ?? null,
        status,
        ibarDoneAt,
        system: data.system ?? null,
        shade: data.shade ?? null,
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
        notes: data.notes ?? null,
        matchingBy: data.matchingBy || null,
        needsPhotogrammetry: data.needsPhotogrammetry,
        fullArch: data.fullArch,
        // Unticking clears "done", so ticking it again starts fresh.
        ...(data.needsPhotogrammetry ? {} : { photogrammetryDoneAt: null, photogrammetryDoneById: null }),
        units: { deleteMany: {}, create: units },
        ...pricing,
      },
    });

    await saveFieldValues(caseId, fieldValues);
    if (pricingChanged) await refreshCaseRoleFees(caseId);
    if (delay) {
      await prisma.dueDateChange.create({
        data: {
          caseId,
          oldDue: previous.dueDate,
          newDue: newDue!,
          reason: delay.reason,
          status: previous.status,
          responsibleUserId: delay.userId,
          responsibleLabel: delay.label,
          createdById: session.userId,
        },
      });
    }

    if (data.needsPhotogrammetry && !previous.needsPhotogrammetry) {
      await notifyPhotogrammetryNeeded(caseId, data.patientName);
    }
    if (previous.status === "IBAR_DESIGN" && status !== "IBAR_DESIGN") {
      await handOffAfterIbar(
        { id: caseId, patientName: data.patientName, assignedDesignerId: previous.assignedDesignerId },
        session.userId
      );
    }
    if (status !== previous.status) {
      await notifyStatusWatchers(caseId, data.patientName, status as CaseStatus, session.userId);
    }
  } catch (error) {
    redirect(`/cases/${caseId}/edit?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
  redirect(`/cases/${caseId}`);
}

export async function deleteCase(formData: FormData) {
  const session = await requirePermission("case.delete");
  const caseId = formData.get("caseId") as string;

  try {
    await requireVisibleCase(session, caseId);
    await prisma.case.delete({ where: { id: caseId } });
  } catch (error) {
    redirect(`/cases/${caseId}/edit?error=${encodeURIComponent(errorMessage(error))}`);
  }

  revalidatePath("/cases");
  redirect("/cases");
}

// An extra fee or deduction on a case, at any stage.
export async function addCaseAdjustment(caseId: string, formData: FormData) {
  const session = await requirePermission("money.adjust");
  try {
    await requireVisibleCase(session, caseId);
    const input = readAdjustment(formData.get("kind"), formData.get("amount"), formData.get("reason"));
    await prisma.caseAdjustment.create({ data: { ...input, caseId, createdById: session.userId } });
    await syncCaseTotals(caseId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

export async function removeCaseAdjustment(caseId: string, adjustmentId: string) {
  const session = await requirePermission("money.adjust");
  try {
    await requireVisibleCase(session, caseId);
    await prisma.caseAdjustment.deleteMany({ where: { id: adjustmentId, caseId } });
    await syncCaseTotals(caseId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

// Removes a file from the case and moves it to Drive's trash. The record is
// kept (marked deleted) so the Drive sync doesn't bring it back.
export async function deleteCaseFile(caseId: string, fileId: string) {
  const session = await requirePermission("case.deleteFiles");
  try {
    await requireVisibleCase(session, caseId);
    const file = await prisma.caseFile.findFirst({ where: { id: fileId, caseId, deletedAt: null } });
    if (!file) throw new Error("That file was already deleted.");
    await trashDriveFile(file.driveFileId);
    await prisma.caseFile.update({ where: { id: file.id }, data: { deletedAt: new Date() } });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

// Anyone who can see the case reports a problem, on cases in a status that
// allows it (Statuses page). Lab leaders / the lab team are notified.
export async function reportProblem(caseId: string, text: string) {
  const session = await requireAccess();
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (!(await problemStatuses()).has(caseRecord.status)) {
      throw new Error("Problems can't be reported in this status.");
    }
    const clean = text.trim().slice(0, 1000);
    if (!clean) throw new Error("Write the problem first.");
    await prisma.caseProblem.create({
      data: { caseId, text: clean, status: caseRecord.status, createdById: session.userId },
    });
    await notifyProblemReported(caseId, caseRecord.patientName, clean, session.name, session.userId);
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// Marks a problem solved, or opens it again.
export async function toggleProblemSolved(caseId: string, problemId: string) {
  const session = await requireAccess();
  try {
    await requireVisibleCase(session, caseId);
    const problem = await prisma.caseProblem.findFirst({ where: { id: problemId, caseId } });
    if (!problem) throw new Error("That problem no longer exists.");
    await prisma.caseProblem.update({
      where: { id: problem.id },
      data: problem.solvedAt
        ? { solvedAt: null, solvedById: null }
        : { solvedAt: new Date(), solvedById: session.userId },
    });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
}

// What was printed for a case (units, models, number of prints), entered while
// it's in Printing by people who mark printing done.
export async function addPrintRecord(caseId: string, formData: FormData) {
  const session = await requirePermission("case.printing");
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    if (caseRecord.status !== "PRINTING") throw new Error("Prints can only be recorded while the case is in printing.");
    const count = (name: string, label: string) => {
      const n = Number(formData.get(name));
      if (!Number.isInteger(n) || n < 0) throw new Error(`Enter the number of ${label} (0 or more).`);
      return n;
    };
    const units = count("units", "units");
    const models = count("models", "models");
    const prints = count("prints", "prints");
    if (units + models + prints === 0) throw new Error("Enter what was printed.");
    await prisma.printRecord.create({ data: { caseId, units, models, prints, createdById: session.userId } });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

export async function deletePrintRecord(caseId: string, recordId: string) {
  const session = await requirePermission("case.printing");
  try {
    await requireVisibleCase(session, caseId);
    await prisma.printRecord.deleteMany({ where: { id: recordId, caseId } });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}

// The scan picked on the New Case form uploads in the background while the
// case is created; once it's in Drive it's attached to the case whose folder
// it's in (waiting briefly if the case is still being created).
export async function attachNewCaseScan(formData: FormData) {
  const session = await requirePermission("case.create");
  let caseId: string | null = null;
  for (const upload of filesFrom(formData, "scanFile")) {
    if (upload instanceof File) continue;
    const info = await uploadedFileInfo(upload.driveFileId);
    let found = null;
    for (let i = 0; i < 20 && !found; i++) {
      found = await prisma.case.findFirst({
        where: { driveFolderId: { in: info.grandParents } },
        orderBy: { createdAt: "desc" },
      });
      if (!found) await new Promise((r) => setTimeout(r, 1500));
    }
    if (!found?.driveFolderId) throw new Error("The case for this scan wasn't found.");
    await requireVisibleCase(session, found.id);
    await attachFile(found.id, found.driveFolderId, upload, "SCAN", session.userId, "SCANS");
    caseId = found.id;
  }
  if (caseId) revalidatePath(`/cases/${caseId}`);
  return caseId;
}

// An existing doctor picked on the case form: the phone (and address) shown
// there are saved to the doctor, so they're filled in on the next case.
async function saveDoctorContact(doctorId: string, formData: FormData) {
  const doctor = await prisma.doctor.findUniqueOrThrow({ where: { id: doctorId } });
  if (!formData.has("doctorPhone")) return doctor;
  const phone = cleanPhone(formData.get("doctorPhone"), true);
  const address = cleanAddress(formData.get("doctorAddress"));
  if (phone === doctor.phone && (address ?? doctor.address) === doctor.address) return doctor;
  return prisma.doctor.update({
    where: { id: doctor.id },
    // A blank address keeps the saved one.
    data: { phone, address: address ?? doctor.address },
  });
}

// The Lab Leader asks for a remake at any point: the case goes back to the
// chosen status with the reason recorded, and optionally a remake fee is added
// to the doctor's price (an extra fee, so it shows on the invoice). A
// delivered case keeps its delivery month for the money already counted.
export async function requestRemake(caseId: string, formData: FormData) {
  const session = await requirePermission("case.remake");
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
    if (!reason) throw new Error("Write why the case needs a remake.");
    const toStatus = String(formData.get("toStatus") ?? "");
    const statuses = await getStatuses();
    if (!statuses.some((s) => s.key === toStatus) || toStatus === "DELIVERED" || toStatus === "COMPLETED") {
      throw new Error("Pick the status the case goes back to.");
    }
    let fee: number | null = null;
    if (formData.get("chargeFee") === "on") {
      fee = Number(String(formData.get("fee") ?? "").replace(/,/g, ""));
      if (!Number.isFinite(fee) || fee <= 0) throw new Error("Enter the remake fee (more than 0), or untick it.");
    }

    // The whole case, or some of its units.
    const full = await prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      include: { firstDesigner: true, assignedDesigner: true, ceramist: true, photogrammetryDoneBy: true, assignments: { include: { user: true, role: true } } },
    });
    const totalUnits = (full.unitsUpper ?? 0) + (full.unitsLower ?? 0);
    let units: number | null = null;
    if (formData.get("scope") === "units") {
      units = Number(formData.get("units"));
      if (!Number.isInteger(units) || units < 1) throw new Error("Enter how many units are remade (1 or more).");
      if (totalUnits && units > totalUnits) throw new Error(`The case has ${totalUnits} units.`);
      if (totalUnits && units === totalUnits) units = null;
    }
    const remadeUnits = units ?? totalUnits;

    const remake = await prisma.caseRemake.create({
      data: { caseId, reason, fromStatus: caseRecord.status, toStatus, fee, units, createdById: session.userId },
    });
    // Ticked people earn their fee again, for the units remade.
    const payAgain = new Set(formData.getAll("payAgain").map(String));
    for (const p of remakePeople(full)) {
      if (!payAgain.has(p.key) || !p.fee) continue;
      await prisma.caseExtraEarning.create({
        data: {
          caseId,
          userId: p.userId,
          label: `Remake: ${p.work}${units ? ` (${units} of ${totalUnits} units)` : ""}`,
          amount: remakeShare(p.fee, remadeUnits, totalUnits),
          remakeId: remake.id,
        },
      });
    }
    if (fee) {
      await prisma.caseAdjustment.create({
        data: { caseId, kind: "FEE", amount: fee, reason: `Remake fee: ${reason}`.slice(0, 120), createdById: session.userId },
      });
      await syncCaseTotals(caseId);
    }
    if (toStatus !== caseRecord.status) {
      await prisma.case.update({ where: { id: caseId }, data: { status: toStatus } });
      await notifyStatusWatchers(caseId, caseRecord.patientName, toStatus, session.userId);
    }
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
  revalidatePath("/cases");
  redirect(`/cases/${caseId}?remade=1`);
}

// The matching fee is decided per case: by the matching person on the case
// (until it's delivered) or by someone who can adjust money.
export async function setMatchingFee(caseId: string, formData: FormData) {
  const session = await requireAccess();
  try {
    const caseRecord = await requireVisibleCase(session, caseId);
    const assignment = await prisma.caseAssignment.findFirst({ where: { caseId, role: { key: MATCHING_ROLE_KEY } } });
    if (!assignment) throw new Error("Nobody is assigned to the matching on this case.");
    const isLeaderish = can(session, "money.adjust");
    if (!isLeaderish && (assignment.userId !== session.userId || caseRecord.deliveredAt)) {
      throw new Error("Only the matching person (before delivery) or the lab leader can set this fee.");
    }
    const raw = String(formData.get("fee") ?? "").replace(/,/g, "").trim();
    const fee = raw === "" ? null : Number(raw);
    if (fee != null && (!Number.isFinite(fee) || fee < 0)) throw new Error("Enter the matching fee as a number.");
    await prisma.caseAssignment.update({ where: { id: assignment.id }, data: { fee } });
  } catch (error) {
    redirect(`/cases/${caseId}?error=${encodeURIComponent(errorMessage(error))}`);
  }
  revalidatePath(`/cases/${caseId}`);
}
