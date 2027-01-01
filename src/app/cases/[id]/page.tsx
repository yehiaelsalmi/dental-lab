import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  RotateCcw,
  FolderOpen,
  FileText,
  CheckCircle2,
  XCircle,
  User,
  Printer,
  Pencil,
  Square,
  CheckSquare,
  Trash2,
  Upload,
  TriangleAlert,
  Plus,
  Mic,
  Images,
} from "lucide-react";
import QRCode from "qrcode";
import { caseUrl } from "@/lib/email";
import { formatEGP } from "@/lib/money";
import { prisma } from "@/lib/prisma";
import { can, canViewCase, requireAccess, usersWithPermission } from "@/lib/access";
import { earningsOnCase } from "@/lib/earnings";
import {
  availableRoutes,
  findStatus,
  getAllStatuses,
  hiddenStatuses,
  isBuiltInStatus,
  resolveStatus,
} from "@/lib/statuses";
import { formatFieldValue } from "@/lib/customFields";
import { caseChecklist } from "@/lib/checklists";
import { problemStatuses } from "@/lib/problems";
import { blockLabel, itemLabel, stockText } from "@/lib/inventory";
import { CaseMediaAdder } from "@/components/CaseMediaAdder";
import { durationText } from "@/lib/media";
import { getLabSettings } from "@/lib/labSettings";
import { DateField } from "@/components/DateField";
import { StockPicker } from "@/components/StockPicker";
import { RemakeForm } from "@/components/RemakeForm";
import { remakePeople } from "@/lib/remake";
import { responsibleFor } from "@/lib/delays";
import { undoUse, useForCase } from "@/app/inventory/actions";
import { ADJUSTMENT_KINDS, type AdjustmentKind } from "@/lib/adjustments";
import { CASE_SUBFOLDERS, uploadSubfolder, type CaseSubfolder } from "@/lib/caseFolders";
import {
  APPROVAL_ROUTES,
  CERAMIST_ASSIGNABLE_STATUSES,
  DESIGN_PHASE_STATUSES,
  type ApprovalRoute,
  type CaseStatus,
} from "@/lib/constants";
import { activeDesignerId, isBeforeIbar } from "@/lib/caseFlow";
import { StatusBadge } from "@/components/StatusBadge";
import { WorkflowStepper } from "@/components/WorkflowStepper";
import { DirectFileField } from "@/components/DirectFileField";
import { PendingSubmitButton } from "@/components/PendingSubmitButton";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import {
  advanceProductionAction,
  assignCeramistAction,
  assignDesignerAction,
  completeIbarAction,
  assignRolePersonAction,
  completeMatchingAction,
  completeTryInAction,
  markDeliveredAction,
  setCaseStatusAction,
  submitWorkAction,
  approveWorkAction,
  requestWorkChangesAction,
  markPhotogrammetryDoneAction,
  requestChangesAction,
  approveAction,
  approveWithRouteAction,
  startDesignAction,
  submitForReviewAction,
  toggleChecklistItemAction,
  addCaseChecklistItemAction,
  removeCaseChecklistItemAction,
  uploadCaseFileAction,
  addCaseAdjustmentAction,
  reportProblemAction,
  addPrintRecordAction,
  deletePrintRecordAction,
  toggleProblemSolvedAction,
  removeCaseAdjustmentAction,
  deleteCaseFileAction,
  deleteCaseMediaAction,
  requestRemakeAction,
  setMatchingFeeAction,
} from "./actions";

import { formatDate, formatDateTime } from "@/lib/dates";
export default async function CaseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; used?: string; remade?: string }>;
}) {
  const { id } = await params;
  const { error, used, remade } = await searchParams;
  const access = await requireAccess();
  const userId = access.userId;
  const lab = await getLabSettings();

  const caseRecord = await prisma.case.findUnique({
    where: { id },
    include: {
      assignedDesigner: true,
      firstDesigner: true,
      createdBy: true,
      doctor: true,
      ceramist: true,
      photogrammetryDoneBy: true,
      ibarDesigner: true,
      assignments: { include: { role: true, user: true } },
      fieldValues: { include: { field: true }, orderBy: { field: { position: "asc" } } },
      workSubmissions: {
        orderBy: { createdAt: "desc" },
        include: { file: true, uploadedBy: true, reviewedBy: true },
      },
      materials: { orderBy: { createdAt: "asc" }, include: { material: true, metalType: true } },
      units: { orderBy: { createdAt: "asc" } },
      media: { orderBy: { createdAt: "desc" }, include: { createdBy: { select: { name: true } } } },
      remakes: { orderBy: { createdAt: "desc" }, include: { createdBy: { select: { name: true } } } },
      extraEarnings: { orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } },
      dueChanges: { orderBy: { createdAt: "desc" }, include: { createdBy: { select: { name: true } } } },
      files: {
        where: { deletedAt: null },
        orderBy: { createdAt: "asc" },
        include: { uploadedBy: { select: { name: true } } },
      },
      adjustments: { orderBy: { createdAt: "asc" }, include: { createdBy: { select: { name: true } } } },
      printRecords: { orderBy: { createdAt: "desc" }, include: { createdBy: { select: { name: true } } } },
      inventoryUses: {
        where: { kind: { in: ["USED", "BLOCK_DONE"] } },
        orderBy: { createdAt: "desc" },
        include: { item: true, block: { select: { code: true, name: true } }, createdBy: { select: { name: true } } },
      },
      problems: {
        orderBy: { createdAt: "desc" },
        include: { createdBy: { select: { name: true } }, solvedBy: { select: { name: true } } },
      },
      reviews: { orderBy: { createdAt: "desc" }, include: { reviewedBy: true } },
    },
  });

  if (!caseRecord || !canViewCase(access, caseRecord)) notFound();

  const status = caseRecord.status as CaseStatus;
  const allStatuses = await getAllStatuses();
  const hidden = await hiddenStatuses();
  // A case in a custom status shows it in the progress bar right after the
  // built-in status it hangs off.
  let customStep: { key: string; label: string; afterBuiltIn: string } | undefined;
  if (!isBuiltInStatus(caseRecord.status)) {
    const info = findStatus(allStatuses, caseRecord.status);
    let anchor = info.afterStatus ?? "COMPLETED";
    for (let i = 0; i < 20 && !isBuiltInStatus(anchor); i++) {
      anchor = findStatus(allStatuses, anchor).afterStatus ?? "COMPLETED";
    }
    customStep = { key: info.key, label: info.label, afterBuiltIn: anchor };
  }
  const canAssign = can(access, "case.assign");
  const canAssignCeramist =
    canAssign &&
    CERAMIST_ASSIGNABLE_STATUSES.includes(status);

  const [ceramists, designers, assignableRoles] = await Promise.all([
    canAssignCeramist ? usersWithPermission("work.ceramist") : [],
    canAssign ? usersWithPermission("work.design") : [],
    canAssign
      ? prisma.role.findMany({
          where: { assignable: true },
          orderBy: { name: "asc" },
          include: { users: { where: { active: true, deletedAt: null }, orderBy: { name: "asc" } } },
        })
      : [],
  ]);

  const checklist = await caseChecklist(caseRecord.id, caseRecord.status);
  const canEditChecklist = can(access, "page.checklists");
  const canReportProblem = (await problemStatuses()).has(caseRecord.status);
  const canUseStock = can(access, "inventory.use");
  const stock = canUseStock
    ? await prisma.inventoryItem.findMany({
        orderBy: { name: "asc" },
        include: { blocks: { where: { finishedAt: null }, orderBy: { code: "asc" } } },
      })
    : [];
  const openProblems = caseRecord.problems.filter((p) => !p.solvedAt).length;
  const statusName = findStatus(allStatuses, caseRecord.status).label;

  const qrDataUrl = await QRCode.toDataURL(caseUrl(caseRecord.id), { margin: 1, width: 220 });

  const hasIbar = !!caseRecord.ibarDesignerId;
  const beforeIbar = isBeforeIbar(caseRecord);
  // Only the designer whose turn it is can start or submit.
  const isAssignedDesigner = can(access, "work.design") && activeDesignerId(caseRecord) === userId;
  // Without direct Drive access, downloads go through the app instead.
  const viaApp = !can(access, "files.drive");
  const canMarkPhotogrammetry =
    caseRecord.needsPhotogrammetry &&
    !caseRecord.photogrammetryDoneAt &&
    can(access, "case.photogrammetry");
  const productionPermission =
    status === "PRINTING" ? "case.printing" : status === "MILLING" ? "case.milling" : "case.stainGlaze";
  const label = (key: string) => findStatus(allStatuses, key).label;
  // The status a step actually moves to (hidden statuses are skipped).
  const nextLabel = (key: CaseStatus) => label(resolveStatus(key, hidden));
  // Uploading work for review is only for people working on this case.
  const canSubmitWork =
    can(access, "work.upload") &&
    ([caseRecord.assignedDesignerId, caseRecord.firstDesignerId, caseRecord.ceramistId].includes(userId) ||
      caseRecord.assignments.some((a) => a.userId === userId));
  const myEarnings =
    !can(access, "money.viewAll") && can(access, "money.viewOwn")
      ? earningsOnCase(caseRecord, userId)
      : [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-8">
      <Link
        href="/cases"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft size={15} />
        Back to cases
      </Link>

      <div className="mb-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <StatusBadge status={status} />
              {caseRecord.remakes.length > 0 && (
                <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20">
                  Remake{caseRecord.remakes.length > 1 ? ` ×${caseRecord.remakes.length}` : ""}
                </span>
              )}
              {caseRecord.fullArch && (
                <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
                  Full arch
                </span>
              )}
            </div>
            <h1 className="break-words text-2xl font-semibold text-slate-900 sm:text-3xl">{caseRecord.patientName}</h1>
            <p className="mt-1 text-sm text-slate-500">
              <span className="font-medium text-slate-700">{caseRecord.doctor.name}</span>
              {caseRecord.doctor.phone && (
                <>
                  {" · "}
                  <a href={`tel:${caseRecord.doctor.phone.replace(/[^\d+]/g, "")}`} className="font-medium text-brand hover:text-brand-hover">
                    {caseRecord.doctor.phone}
                  </a>
                </>
              )}
              {caseRecord.doctor.address && <span className="text-slate-400"> · {caseRecord.doctor.address}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/cases/${caseRecord.id}/print`}
              className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer size={14} />
              Case sheet
            </Link>
            {can(access, "case.edit") && (
              <Link
                href={`/cases/${caseRecord.id}/edit`}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                <Pencil size={14} />
                Edit
              </Link>
            )}
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm sm:grid-cols-4">
          <Fact
            label="Due"
            value={caseRecord.dueDate ? formatDate(caseRecord.dueDate) : "-"}
            tone={!caseRecord.deliveredAt && !lab.pausedStatuses.includes(status) && isPastDue(caseRecord.dueDate) ? "alert" : undefined}
          />
          <Fact label="Units (upper / lower)" value={`${caseRecord.unitsUpper ?? "-"} / ${caseRecord.unitsLower ?? "-"}`} />
          <Fact
            label="System · Shade"
            value={`${caseRecord.system ?? "-"} · ${caseRecord.shade?.trim() || "No shade"}`}
            tone={!caseRecord.shade?.trim() && !caseRecord.deliveredAt ? "alert" : undefined}
          />
          <Fact label="Entered" value={formatDate(caseRecord.entryDate)} />
        </dl>
        {!caseRecord.deliveredAt && !lab.pausedStatuses.includes(status) && isPastDue(caseRecord.dueDate) && (
          <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
            Overdue: in <span className="font-semibold">{label(status)}</span>,{" "}
            {(() => {
              const who = responsibleFor(caseRecord, status, label(status));
              return who ? (
                <>
                  waiting on <span className="font-semibold">{who.name}</span>
                </>
              ) : (
                "waiting on the lab"
              );
            })()}
            . To give it a new due date, use Edit (it asks why).
          </p>
        )}
        {caseRecord.dueChanges.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-800">
              Due date moved {caseRecord.dueChanges.length} time{caseRecord.dueChanges.length === 1 ? "" : "s"}
            </summary>
            <ul className="mt-2 flex flex-col divide-y divide-slate-100">
              {caseRecord.dueChanges.map((d) => (
                <li key={d.id} className="py-1.5">
                  <p className="text-slate-800">
                    {d.oldDue ? formatDate(d.oldDue) : "-"} → {formatDate(d.newDue)} · <span className="font-medium">{d.responsibleLabel}</span> ·{" "}
                    {label(d.status)}
                  </p>
                  <p className="text-xs text-slate-500">
                    {d.reason} · {d.createdBy?.name ?? "Someone"}, {formatDateTime(d.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {error && (
        <p className="mb-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}
      {remade && (
        <p className="mb-6 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">Remake requested: the case was sent back.</p>
      )}

      <section className="mb-6 overflow-x-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <WorkflowStepper
          caseInfo={caseRecord}
          hasIbar={hasIbar}
          beforeIbar={beforeIbar}
          customStep={customStep}
          labels={Object.fromEntries(allStatuses.map((s) => [s.key, s.label]))}
          hidden={[...hidden]}
        />
      </section>

      <div className="grid grid-cols-1 gap-x-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
      {(canReportProblem || caseRecord.problems.length > 0) && (
        <section
          className={`mb-6 rounded-xl border p-5 ${openProblems > 0 ? "border-rose-200 bg-rose-50/40" : "border-slate-200 bg-white"}`}
        >
          <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <TriangleAlert size={15} className={openProblems > 0 ? "text-rose-600" : "text-slate-400"} />
            Problems
            {openProblems > 0 && (
              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-700">
                {openProblems} open
              </span>
            )}
          </h2>
          {caseRecord.problems.length === 0 ? (
            <p className="mb-3 text-sm text-slate-400">No problems reported.</p>
          ) : (
            <ul className="mb-3 flex flex-col divide-y divide-slate-100 text-sm">
              {caseRecord.problems.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className={`whitespace-pre-wrap break-words ${p.solvedAt ? "text-slate-400 line-through" : "text-slate-800"}`}>
                      {p.text}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {p.createdBy?.name ?? "Someone"} · {formatDateTime(p.createdAt)} · in {label(p.status)}
                      {p.solvedAt &&
                        ` · solved${p.solvedBy ? ` by ${p.solvedBy.name}` : ""} ${formatDateTime(p.solvedAt)}`}
                    </p>
                  </div>
                  <form action={toggleProblemSolvedAction} className="shrink-0">
                    <input type="hidden" name="caseId" value={caseRecord.id} />
                    <input type="hidden" name="problemId" value={p.id} />
                    <button
                      type="submit"
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        p.solvedAt
                          ? "border border-slate-300 text-slate-600 hover:bg-slate-50"
                          : "bg-emerald-600 text-white hover:bg-emerald-700"
                      }`}
                    >
                      {p.solvedAt ? "Reopen" : "Mark solved"}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {canReportProblem && (
            <form action={reportProblemAction} className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <textarea
                name="text"
                required
                rows={2}
                maxLength={1000}
                placeholder="Describe the problem"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
              <button type="submit" className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700">
                Report problem
              </button>
            </form>
          )}
        </section>
      )}

      {(checklist.length > 0 || canEditChecklist) && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">{statusName} checklist</h2>
            {checklist.length > 0 && (
              <span className="text-xs text-slate-500">
                {checklist.filter((e) => e.done).length} of {checklist.length} done
                {checklist.some((e) => !e.done) && " · finish it before moving the case on"}
              </span>
            )}
          </div>
          {checklist.length === 0 ? (
            <p className="text-sm text-slate-400">No checklist for this status.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-slate-100">
              {checklist.map((e) => (
                <li key={e.key} className="flex items-center gap-3 py-2 text-sm">
                  <form action={toggleChecklistItemAction} className="flex min-w-0 flex-1">
                    <input type="hidden" name="caseId" value={caseRecord.id} />
                    <input type="hidden" name="key" value={e.key} />
                    <button
                      type="submit"
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      aria-label={e.done ? `Untick ${e.text}` : `Tick ${e.text}`}
                    >
                      {e.done ? (
                        <CheckSquare size={18} className="mt-px shrink-0 text-emerald-600" />
                      ) : (
                        <Square size={18} className="mt-px shrink-0 text-slate-400" />
                      )}
                      <span className="min-w-0">
                        <span className={e.done ? "text-slate-500 line-through" : "text-slate-800"}>{e.text}</span>
                        {e.done && (e.doneBy || e.doneAt) && (
                          <span className="block text-xs text-slate-400">
                            {e.doneBy ?? "Someone"}
                            {e.doneAt && ` · ${formatDateTime(e.doneAt)}`}
                          </span>
                        )}
                      </span>
                    </button>
                  </form>
                  {e.extraId && canEditChecklist && (
                    <form action={removeCaseChecklistItemAction}>
                      <input type="hidden" name="caseId" value={caseRecord.id} />
                      <input type="hidden" name="itemId" value={e.extraId} />
                      <button type="submit" className="text-slate-400 hover:text-rose-600" aria-label={`Remove ${e.text}`}>
                        <Trash2 size={15} />
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEditChecklist && (
            <form action={addCaseChecklistItemAction} className="mt-3 flex gap-2">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <input
                name="text"
                required
                maxLength={200}
                placeholder="Add an item for this case only"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
              <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
                Add
              </button>
            </form>
          )}
        </section>
      )}

      {can(access, "case.ibar") && status === "IBAR_DESIGN" && (
        <section className="mb-6 rounded-xl border border-fuchsia-200 bg-fuchsia-50/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Ibar design</h2>
          <p className="mb-3 text-sm text-slate-500">
            Waiting for the ibar from {caseRecord.ibarDesigner?.name ?? "the ibar designer"}. When
            it&apos;s back, attach the file if you have it and mark it done.{" "}
            {caseRecord.assignedDesigner
              ? `${caseRecord.assignedDesigner.name} is notified to start the design.`
              : "Assign the designer below so they're notified when the ibar is done."}
          </p>
          <form action={completeIbarAction} className="flex flex-col gap-4">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <DirectFileField name="ibarFile" purpose="ibar" caseId={caseRecord.id} caseName={caseRecord.patientName} hint="Optional: the ibar file, ZIP or STL" />
            <PendingSubmitButton overlay pendingText="Uploading the ibar file..." className="self-start rounded-lg bg-fuchsia-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-fuchsia-700">
              Ibar done: send to designer
            </PendingSubmitButton>
          </form>
        </section>
      )}

      {can(access, "case.matching") && status === "MATCHING" && (
        <section className="mb-6 rounded-xl border border-teal-200 bg-teal-50/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Matching</h2>
          <p className="mb-3 text-sm text-slate-500">
            {caseRecord.tryInDoneAt
              ? `The new scans from the try-in are with ${caseRecord.matchingBy ?? "the matching person"} for matching. When it's done, the case goes back to ${caseRecord.assignedDesigner?.name ?? "the designer"} for the redesign.`
              : `The design is with ${caseRecord.matchingBy ?? "the matching person"} for matching. When it's done, send the case for review.`}
          </p>
          <form action={completeMatchingAction} className="flex flex-col gap-4">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            {caseRecord.driveFolderId && (
              <DirectFileField
                name="matchingFiles" purpose="matching" caseId={caseRecord.id} caseName={caseRecord.patientName}
                multiple
                hint={`Optional: the matching data (saved to "${CASE_SUBFOLDERS.MATCHING_DATA}")`}
              />
            )}
            <PendingSubmitButton overlay pendingText="Saving the matching data..." className="self-start rounded-lg bg-teal-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-teal-700">
              {caseRecord.tryInDoneAt ? `Matching done: send for ${nextLabel("REDESIGN").toLowerCase()}` : "Matching done: send for review"}
            </PendingSubmitButton>
          </form>
        </section>
      )}

      {canMarkPhotogrammetry && (
        <section className="mb-6 rounded-xl border border-sky-200 bg-sky-50/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Photogrammetry</h2>
          <p className="mb-3 text-sm text-slate-500">
            Attach the photogrammetry file if there is one, then mark it done. The Lab Leader is
            notified.
          </p>
          <form action={markPhotogrammetryDoneAction} className="flex flex-col gap-4">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <DirectFileField name="photogrammetryFile" purpose="photogrammetry" caseId={caseRecord.id} caseName={caseRecord.patientName} hint="Optional: photogrammetry export or ZIP" />
            <PendingSubmitButton overlay pendingText="Saving photogrammetry..." className="self-start rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-sky-700">
              Mark photogrammetry done
            </PendingSubmitButton>
          </form>
        </section>
      )}

      {(status === "PRINTING" || status === "MILLING" || status === "STAIN_AND_GLAZE") &&
        can(access, productionPermission) && (
          <section className="mb-6 rounded-xl border border-orange-200 bg-orange-50/50 p-5">
            <h2 className="mb-1 text-sm font-semibold text-slate-900">{label(status)}</h2>
            <p className="mb-3 text-sm text-slate-500">
              {status === "STAIN_AND_GLAZE"
                ? `When the ceramist has finished, move the case to ${nextLabel("COMPLETED")}.`
                : status === "PRINTING" && caseRecord.printForTryIn
                  ? "This print goes to the doctor for a try-in. When it's printed, send it out."
                  : `When it's finished, send the case on to ${nextLabel("STAIN_AND_GLAZE")}.`}
            </p>
            <form action={advanceProductionAction}>
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <button
                type="submit"
                className="rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-orange-700"
              >
                {status === "STAIN_AND_GLAZE"
                  ? `${label(status)} done: move to ${nextLabel("COMPLETED")}`
                  : status === "PRINTING" && caseRecord.printForTryIn
                    ? `${label(status)} done: send for ${label("TRY_IN")}`
                    : `${label(status)} done: send to ${nextLabel("STAIN_AND_GLAZE")}`}
              </button>
            </form>
          </section>
        )}

      {((status === "PRINTING" && can(access, "case.printing")) || caseRecord.printRecords.length > 0) && (
        <section className="mb-6 rounded-xl border border-cyan-200 bg-cyan-50/40 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Print log</h2>
          <p className="mb-3 text-xs text-slate-500">
            What was printed for this case. The lab leader sees the monthly totals in Reports.
          </p>
          {caseRecord.printRecords.length > 0 && (
            <ul className="mb-3 flex flex-col divide-y divide-cyan-100 text-sm">
              {caseRecord.printRecords.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="text-slate-800">
                      <strong>{r.units}</strong> unit{r.units === 1 ? "" : "s"} · <strong>{r.models}</strong> model
                      {r.models === 1 ? "" : "s"} · <strong>{r.prints}</strong> print{r.prints === 1 ? "" : "s"}
                    </p>
                    <p className="text-xs text-slate-400">
                      {r.createdBy?.name ?? "Someone"} · {formatDateTime(r.createdAt)}
                    </p>
                  </div>
                  {can(access, "case.printing") && (
                    <form action={deletePrintRecordAction}>
                      <input type="hidden" name="caseId" value={caseRecord.id} />
                      <input type="hidden" name="recordId" value={r.id} />
                      <ConfirmSubmitButton message="Delete this print entry?" className="p-1.5 text-slate-400 hover:text-rose-600">
                        <Trash2 size={14} />
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {status === "PRINTING" && can(access, "case.printing") && (
            <form action={addPrintRecordAction} className="grid grid-cols-3 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              {[
                ["units", "Units", (caseRecord.unitsUpper ?? 0) + (caseRecord.unitsLower ?? 0)],
                ["models", "Models", (caseRecord.unitsUpper ? 1 : 0) + (caseRecord.unitsLower ? 1 : 0)],
                ["prints", "Prints", 1],
              ].map(([name, text, value]) => (
                <label key={name as string} className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                  {text}
                  <input
                    name={name as string}
                    type="number"
                    min={0}
                    step={1}
                    required
                    defaultValue={value as number}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </label>
              ))}
              <button
                type="submit"
                className="col-span-3 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-800 sm:col-span-1"
              >
                Save print
              </button>
            </form>
          )}
        </section>
      )}

      {(canUseStock || caseRecord.inventoryUses.length > 0) && (
        <section className="mb-6 rounded-xl border border-brand/25 bg-brand-soft/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Materials used</h2>
          <p className="mb-3 text-xs text-slate-500">
            Pick the material, then the block (or just scan the block&apos;s label), and enter how many units you milled. Pieces are taken off the stock straight away.
          </p>
          {used && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">Taken from stock.</p>}
          {caseRecord.inventoryUses.length > 0 && (
            <ul className="mb-3 flex flex-col divide-y divide-brand/10 text-sm">
              {caseRecord.inventoryUses.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-slate-800">
                      {u.kind === "BLOCK_DONE" ? (
                        <>Block finished · </>
                      ) : (
                        <strong>{u.units != null ? `${u.units} units milled` : `${-u.change} used`} · </strong>
                      )}
                      {itemLabel(u.item)}
                      {u.block && <span className="text-xs text-slate-500"> {blockLabel(u.block)}</span>}
                      {u.note ? <span className="text-slate-500"> · {u.note}</span> : null}
                    </p>
                    <p className="text-xs text-slate-400">
                      {u.createdBy?.name ?? "Someone"} · {formatDateTime(u.createdAt)}
                    </p>
                  </div>
                  {canUseStock && u.kind === "USED" && (
                    <form action={undoUse}>
                      <input type="hidden" name="caseId" value={caseRecord.id} />
                      <input type="hidden" name="movementId" value={u.id} />
                      <ConfirmSubmitButton
                        message={`Undo this use of ${u.item.name}?`}
                        className="text-xs font-medium text-slate-500 hover:text-rose-600"
                      >
                        Undo
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canUseStock && (
            <form action={useForCase} className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:items-end lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_90px_minmax(0,1fr)_auto]">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <StockPicker
                items={stock.map((i) => ({
                  id: i.id,
                  label: itemLabel(i),
                  stock: `${stockText(i)}${i.trackBlocks ? "" : " in stock"}`,
                  trackBlocks: i.trackBlocks,
                  quantity: i.quantity,
                  // Blocks already in use first, so the one on the machine is on top.
                  blocks: [...i.blocks]
                    .sort((a, b) => Number(b.unitsMilled > 0) - Number(a.unitsMilled > 0))
                    .map((b) => ({
                      id: b.id,
                      label: `${blockLabel(b)}${b.name ? ` (${b.code})` : ""} · ${b.unitsMilled ? `${b.unitsMilled} units milled so far` : "new"}`,
                    })),
                }))}
              />
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                Units milled / pieces
                <input name="quantity" type="number" min={1} step={1} defaultValue={1} required className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                Or scan the block&apos;s label here
                <input name="code" data-scan-target autoComplete="off" placeholder="BLK..." className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900" />
              </label>
              <button type="submit" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover">
                Take from stock
              </button>
              <label className="flex items-center gap-2 text-xs text-slate-600 sm:col-span-2 lg:col-span-5">
                <input type="checkbox" name="blockDone" className="h-4 w-4 accent-brand" />
                This finished the block (it&apos;s taken out of stock)
              </label>
            </form>
          )}
        </section>
      )}

      {can(access, "case.tryIn") && status === "TRY_IN" && (
        <section className="mb-6 rounded-xl border border-lime-200 bg-lime-50/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">{label("TRY_IN")}</h2>
          <p className="mb-3 text-sm text-slate-500">
            The print is with the doctor for the try-in. If new scans come back, upload them here
            (with the new due date): the case goes to {label("MATCHING")}
            {caseRecord.matchingBy ? ` (${caseRecord.matchingBy})` : ""}, then back to the designer
            for the redesign. Otherwise use &quot;Move to status&quot; below.
          </p>
          <form action={completeTryInAction} className="flex flex-col gap-4">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <DirectFileField name="scanFiles" purpose="tryInScans" caseId={caseRecord.id} caseName={caseRecord.patientName} required multiple hint="The new scans (you can pick several files)" />
            <label className="flex max-w-xs flex-col gap-1.5 text-sm font-medium text-slate-700">
              New due date
              <DateField name="newDueDate" required />
              <span className="text-xs font-normal text-slate-500">The case is back at the lab: when is it due now?</span>
            </label>
            <PendingSubmitButton overlay pendingText="Uploading the new scans..." className="self-start rounded-lg bg-lime-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-lime-800">
              New scans uploaded: send to {label("MATCHING")}
            </PendingSubmitButton>
          </form>
        </section>
      )}

      {can(access, "case.deliver") && caseRecord.status === "COMPLETED" && (
        <section className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Deliver to the doctor</h2>
          <p className="mb-3 text-sm text-slate-500">
            Once the doctor has approved the work and it has been delivered, mark the case as
            delivered.
          </p>
          <form action={markDeliveredAction}>
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <button
              type="submit"
              className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
            >
              Mark as Delivered
            </button>
          </form>
        </section>
      )}

      {canAssignCeramist && (
          <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
            <form action={assignCeramistAction} className="flex items-end gap-3">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium text-slate-700">
                Ceramist
                <select
                  name="ceramistId"
                  defaultValue={caseRecord.ceramistId ?? ""}
                  className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                >
                  <option value="">None</option>
                  {ceramists.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {ceramists.length === 0 && (
                  <span className="text-xs font-normal text-amber-600">
                    No ceramist accounts yet. Add users with a role that can be assigned as ceramist.
                  </span>
                )}
              </label>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800"
              >
                Save
              </button>
            </form>
          </section>
      )}

      {/* The designer can be changed at any stage; the new designer's fee is
          locked when they're saved. */}
      {canAssign && (
        <section className="mb-6 flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5">
          {!DESIGN_PHASE_STATUSES.includes(status) && (
            <p className="text-xs text-slate-500">
              Changing the designer now moves the designer fee to the new designer.
            </p>
          )}
          {hasIbar && (
            <DesignerForm
              caseId={caseRecord.id}
              slot="first"
              label="Designer before ibar"
              defaultId={caseRecord.firstDesignerId}
              designers={designers}
            />
          )}
          <DesignerForm
            caseId={caseRecord.id}
            slot="second"
            label={hasIbar ? "Designer after ibar" : "Designer"}
            defaultId={caseRecord.assignedDesignerId}
            designers={designers}
          />
        </section>
      )}

      {isAssignedDesigner && status === "READY_FOR_DESIGN" && !hidden.has("IN_DESIGN") && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <form action={startDesignAction}>
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <button
              type="submit"
              className="rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-hover"
            >
              Start Design
            </button>
          </form>
        </section>
      )}

      {isAssignedDesigner &&
        (status === "IN_DESIGN" ||
          status === "CHANGES_REQUESTED" ||
          status === "REDESIGN" ||
          (status === "READY_FOR_DESIGN" && hidden.has("IN_DESIGN"))) && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">
            {status === "REDESIGN" ? `Submit the ${label("REDESIGN").toLowerCase()} for review` : "Submit for review"}
          </h2>
          {status === "REDESIGN" && (
            <p className="text-sm text-slate-500">
              The doctor tried the print in and matching is done. The new scans are under Files.
            </p>
          )}
          <div className="mb-3" />
          <form action={submitForReviewAction} className="flex flex-col gap-4">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <DirectFileField name="designFile" purpose="design" caseId={caseRecord.id} caseName={caseRecord.patientName} required hint="Exocad export, ZIP or STL" />
            <PendingSubmitButton overlay pendingText="Uploading your design..." className="self-start rounded-lg bg-brand px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-hover">
              Submit for Review
            </PendingSubmitButton>
          </form>
        </section>
      )}

      {can(access, "case.review") && status === "WAITING_FOR_REVIEW" && (
        <section className="mb-6 rounded-xl border border-violet-200 bg-violet-50/50 p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">
            {beforeIbar ? "Review the design before the ibar" : "Review this case"}
          </h2>
          <p className="mb-3 text-sm text-slate-500">
            {beforeIbar
              ? "Approving sends the case to the ibar designer."
              : "Approve by picking where the case goes next, or request changes from the designer."}
          </p>
          <form action={requestChangesAction} className="flex flex-col gap-3">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
              Review comment
              <textarea
                name="comment"
                rows={2}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
            </label>
            <div className="flex flex-wrap gap-3">
              {beforeIbar ? (
                <button
                  formAction={approveAction}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
                >
                  <CheckCircle2 size={16} />
                  Approve
                </button>
              ) : (
                availableRoutes(hidden).map((route) => (
                  <button
                    key={route}
                    formAction={approveWithRouteAction.bind(null, route)}
                    data-route={route}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
                  >
                    <CheckCircle2 size={16} />
                    Approve: {APPROVAL_ROUTES[route]}
                  </button>
                ))
              )}
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-rose-700"
              >
                <XCircle size={16} />
                Request Changes
              </button>
            </div>
          </form>
        </section>
      )}

      {(() => {
        const matching = caseRecord.assignments.find((a) => a.role.key === "MATCHING");
        if (!matching) return null;
        const canSet = can(access, "money.adjust") || (matching.userId === userId && !caseRecord.deliveredAt);
        if (!canSet && !can(access, "money.viewAll")) return null;
        return (
          <section className="mb-6 rounded-xl border border-teal-200 bg-teal-50/40 p-5">
            <h2 className="mb-1 text-sm font-semibold text-slate-900">Matching fee</h2>
            <p className="mb-3 text-xs text-slate-500">
              {matching.user.name} decides the matching fee for this case.
              {matching.fee == null ? " Not set yet." : ` Now: ${formatEGP(matching.fee)}.`}
            </p>
            {canSet && (
              <form action={setMatchingFeeAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="caseId" value={caseRecord.id} />
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                  Fee for this case (EGP)
                  <input
                    name="fee"
                    inputMode="decimal"
                    defaultValue={matching.fee ?? ""}
                    placeholder="e.g. 500"
                    className="w-40 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </label>
                <button type="submit" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover">
                  Save fee
                </button>
              </form>
            )}
          </section>
        );
      })()}

      {assignableRoles.length > 0 && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Team</h2>
          <p className="mb-4 text-xs text-slate-500">
            Assign people for other jobs at any stage. They&apos;re notified when assigned.
          </p>
          <div className="flex flex-col gap-3">
            {assignableRoles.map((role) => {
              const current = caseRecord.assignments.find((a) => a.roleId === role.id);
              return (
                <form key={role.id} action={assignRolePersonAction} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="caseId" value={caseRecord.id} />
                  <input type="hidden" name="roleId" value={role.id} />
                  <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm font-medium text-slate-700">
                    {role.name}
                    <select
                      name="userId"
                      defaultValue={current?.userId ?? ""}
                      className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                    >
                      <option value="">Nobody</option>
                      {role.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800"
                  >
                    Save
                  </button>
                  {role.users.length === 0 && (
                    <span className="w-full text-xs text-amber-600">
                      Nobody has the {role.name} role yet. Add them on the Users page.
                    </span>
                  )}
                </form>
              );
            })}
          </div>
        </section>
      )}

      {(canSubmitWork || caseRecord.workSubmissions.length > 0) && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Submitted work</h2>
          <p className="mb-4 text-xs text-slate-500">
            Files uploaded for review by the people working on this case.
          </p>

          {caseRecord.workSubmissions.length > 0 && (
            <ul className="mb-4 flex flex-col divide-y divide-slate-100 rounded-lg border border-slate-200">
              {caseRecord.workSubmissions.map((w) => (
                <li key={w.id} className="flex flex-col gap-2 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {w.file.deletedAt ? (
                      <span className="flex items-center gap-2 text-slate-400 line-through">
                        <FileText size={15} className="shrink-0" />
                        {w.file.fileName}
                      </span>
                    ) : (
                      <a
                        href={viaApp ? `/api/files/${w.file.id}` : w.file.driveLink}
                        {...(viaApp ? {} : { target: "_blank", rel: "noreferrer" })}
                        className="flex items-center gap-2 font-medium text-slate-800 hover:text-brand"
                      >
                        <FileText size={15} className="shrink-0 text-slate-400" />
                        {w.file.fileName}
                      </a>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        w.status === "APPROVED"
                          ? "bg-emerald-50 text-emerald-700"
                          : w.status === "CHANGES_REQUESTED"
                            ? "bg-rose-50 text-rose-700"
                            : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {w.status === "APPROVED" ? "Approved" : w.status === "CHANGES_REQUESTED" ? "Changes requested" : "Waiting for review"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {w.uploadedBy.name} ({w.roleName}) · {formatDateTime(w.createdAt)}
                  </p>
                  {w.note && <p className="text-slate-600">{w.note}</p>}
                  {w.reviewedBy && (
                    <p className="text-xs text-slate-500">
                      Reviewed by {w.reviewedBy.name}
                      {w.reviewComment ? `: ${w.reviewComment}` : ""}
                    </p>
                  )}
                  {w.status === "PENDING" && can(access, "case.reviewWork") && (
                    <form action={requestWorkChangesAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="submissionId" value={w.id} />
                      <input
                        name="comment"
                        placeholder="Comment (optional)"
                        className="min-w-48 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-brand"
                      />
                      <button
                        formAction={approveWorkAction}
                        className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 size={14} />
                        Approve
                      </button>
                      <button
                        type="submit"
                        className="flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                      >
                        <XCircle size={14} />
                        Request changes
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canSubmitWork && (
            <form action={submitWorkAction} className="flex flex-col gap-3">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <DirectFileField name="workFile" purpose="work" caseId={caseRecord.id} caseName={caseRecord.patientName} required hint="The file to be reviewed (any type)" />
              <input
                name="note"
                placeholder="Note for the reviewer (optional)"
                className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
              <PendingSubmitButton overlay pendingText="Uploading your file..." className="self-start rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-brand-hover">
              Submit for review
            </PendingSubmitButton>
            </form>
          )}
        </section>
      )}

      {(can(access, "case.remake") || caseRecord.remakes.length > 0) && (
        <section className="mb-6 rounded-xl border border-rose-200 bg-white p-5">
          <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <RotateCcw size={15} className="text-rose-600" />
            Remake
            {caseRecord.remakes.length > 0 && (
              <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-700">{caseRecord.remakes.length}</span>
            )}
          </h2>
          {caseRecord.remakes.length > 0 && (
            <ul className="mb-3 flex flex-col divide-y divide-slate-100 text-sm">
              {caseRecord.remakes.map((r) => (
                <li key={r.id} className="py-2">
                  <p className="whitespace-pre-wrap break-words text-slate-800">{r.reason}</p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {r.createdBy?.name ?? "Someone"} · {formatDateTime(r.createdAt)} · {label(r.fromStatus)} → {label(r.toStatus)} ·{" "}
                    {r.units ? `${r.units} units · ` : "whole case · "}
                    {r.fee ? <span className="font-medium text-slate-600">remake fee {formatEGP(r.fee)}</span> : "no fee to the doctor"}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {can(access, "case.remake") && (
            <details className="group">
              <summary className="cursor-pointer select-none text-sm font-medium text-rose-700 hover:text-rose-800">Request a remake</summary>
              <RemakeForm
                action={requestRemakeAction}
                caseId={caseRecord.id}
                statuses={allStatuses.filter((s) => !s.hidden && s.key !== "DELIVERED" && s.key !== "COMPLETED").map((s) => ({ key: s.key, label: s.label }))}
                defaultStatus={allStatuses.some((s) => s.key === "REDESIGN" && !s.hidden) ? "REDESIGN" : "READY_FOR_DESIGN"}
                totalUnits={(caseRecord.unitsUpper ?? 0) + (caseRecord.unitsLower ?? 0)}
                people={remakePeople(caseRecord)}
                showFees={can(access, "money.viewAll")}
              />
            </details>
          )}
        </section>
      )}

      {can(access, "case.setStatus") && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <form action={setCaseStatusAction} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm font-medium text-slate-700">
              Move to status
              <select
                name="status"
                defaultValue=""
                required
                className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              >
                <option value="" disabled>
                  Pick a status
                </option>
                {allStatuses
                  .filter((s) => s.key !== caseRecord.status && !s.hidden)
                  .map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
              </select>
            </label>
            {caseRecord.status === "TRY_IN" && (
              <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
                New due date
                <DateField name="newDueDate" />
              </label>
            )}
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800"
            >
              Move
            </button>
          </form>
          <p className="mt-2 text-xs text-slate-500">
            Only changes the status. The usual automatic steps (like review emails) don&apos;t run;
            roles set to be notified for the new status are told.
            {caseRecord.status === "TRY_IN" && " Coming back from the try-in, give the case its new due date (not needed if it's delivered)."}
          </p>
        </section>
      )}

      {(can(access, "case.media") || caseRecord.media.length > 0) && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Images size={15} className="text-brand" />
            Photos &amp; voice notes
          </h2>
          <p className="mb-3 text-xs text-slate-500">Kept in the system (not in Drive). Everyone who can see this case can view and play them.</p>
          {can(access, "case.media") && (
            <div className="mb-4">
              <CaseMediaAdder caseId={caseRecord.id} />
            </div>
          )}
          {caseRecord.media.length === 0 ? (
            <p className="text-sm text-slate-400">No photos or voice notes yet.</p>
          ) : (
            <>
              {caseRecord.media.some((m) => m.kind === "PHOTO") && (
                <ul className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
                  {caseRecord.media
                    .filter((m) => m.kind === "PHOTO")
                    .map((m) => (
                      <li key={m.id} className="group relative">
                        <a href={`/api/media/${m.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/media/${m.id}`}
                            alt={`Photo added ${formatDateTime(m.createdAt)}`}
                            loading="lazy"
                            className="aspect-square w-full object-cover transition-transform group-hover:scale-105"
                          />
                        </a>
                        <p className="mt-1 truncate text-[11px] text-slate-400">
                          {m.createdBy?.name ?? "Someone"} · {formatDateTime(m.createdAt)}
                        </p>
                        {(m.createdById === userId || can(access, "case.deleteFiles")) && (
                          <form action={deleteCaseMediaAction} className="absolute right-1 top-1">
                            <input type="hidden" name="caseId" value={caseRecord.id} />
                            <input type="hidden" name="mediaId" value={m.id} />
                            <ConfirmSubmitButton
                              message="Delete this photo?"
                              className="rounded-md bg-white/90 p-1 text-slate-500 shadow-sm hover:text-rose-600"
                            >
                              <Trash2 size={13} />
                            </ConfirmSubmitButton>
                          </form>
                        )}
                      </li>
                    ))}
                </ul>
              )}
              {caseRecord.media.some((m) => m.kind === "VOICE") && (
                <ul className="flex flex-col gap-2">
                  {caseRecord.media
                    .filter((m) => m.kind === "VOICE")
                    .map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                          <Mic size={15} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <audio src={`/api/media/${m.id}`} controls preload="metadata" className="h-9 w-full" />
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {m.createdBy?.name ?? "Someone"} · {formatDateTime(m.createdAt)}
                            {m.durationSec ? ` · ${durationText(m.durationSec)}` : ""}
                          </p>
                        </div>
                        {(m.createdById === userId || can(access, "case.deleteFiles")) && (
                          <form action={deleteCaseMediaAction}>
                            <input type="hidden" name="caseId" value={caseRecord.id} />
                            <input type="hidden" name="mediaId" value={m.id} />
                            <ConfirmSubmitButton message="Delete this voice note?" className="p-1.5 text-slate-400 hover:text-rose-600">
                              <Trash2 size={14} />
                            </ConfirmSubmitButton>
                          </form>
                        )}
                      </li>
                    ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Files</h2>
        <ul className="flex flex-col divide-y divide-slate-100">
          {caseRecord.files.map((f) => {
            // Files added in Drive by hand can only be opened in Drive.
            const inApp = viaApp && f.type !== "DRIVE";
            return (
              <li key={f.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <a
                    href={inApp ? `/api/files/${f.id}` : f.driveLink}
                    {...(inApp ? {} : { target: "_blank", rel: "noreferrer" })}
                    className="flex items-center gap-2 break-all text-slate-700 hover:text-brand"
                  >
                    <FileText size={15} className="shrink-0 text-slate-400" />
                    {f.fileName}
                  </a>
                  <p className="mt-0.5 pl-6 text-xs text-slate-400">
                    {formatDateTime(f.createdAt)}
                    {f.uploadedBy ? ` · ${f.uploadedBy.name}` : f.type === "DRIVE" ? " · added in Drive" : ""}
                    {f.folder ? ` · ${f.folder}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
                    {fileBadge(f, label)}
                  </span>
                  {can(access, "case.deleteFiles") && (
                    <form action={deleteCaseFileAction}>
                      <input type="hidden" name="caseId" value={caseRecord.id} />
                      <input type="hidden" name="fileId" value={f.id} />
                      <ConfirmSubmitButton
                        message={`Delete "${f.fileName}" from this case? It also moves to the Drive trash (restorable there for 30 days).`}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 size={14} />
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </div>
              </li>
            );
          })}
          {caseRecord.files.length === 0 && (
            <li className="py-4 text-sm text-slate-400">No files yet.</li>
          )}
        </ul>
        {can(access, "case.upload") && caseRecord.driveFolderId && (
          <form action={uploadCaseFileAction} className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4">
            <input type="hidden" name="caseId" value={caseRecord.id} />
            <DirectFileField name="caseFile" purpose="upload" caseId={caseRecord.id} caseName={caseRecord.patientName} required hint="Any file: photos, scans, ZIP, STL..." />
            <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
              Folder in Drive
              <select
                name="subfolder"
                defaultValue={uploadSubfolder(caseRecord.status) ?? ""}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 sm:max-w-sm"
              >
                <option value="">Patient folder (no subfolder)</option>
                {(Object.keys(CASE_SUBFOLDERS) as CaseSubfolder[]).map((key) => (
                  <option key={key} value={key}>
                    {CASE_SUBFOLDERS[key]}
                  </option>
                ))}
              </select>
            </label>
            <PendingSubmitButton overlay pendingText="Uploading the file..." className="flex items-center gap-1.5 self-start rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-slate-800">
              <Upload size={15} />
              Upload
            </PendingSubmitButton>
          </form>
        )}
      </section>

      {caseRecord.reviews.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Review history</h2>
          <ul className="flex flex-col gap-4">
            {caseRecord.reviews.map((r) => (
              <li key={r.id} className="flex gap-3 text-sm">
                <div
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                    r.decision === "APPROVED" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                  }`}
                >
                  {r.decision === "APPROVED" ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                </div>
                <div>
                  <p className="text-slate-800">
                    <span className="font-medium">
                      {r.decision === "APPROVED" ? "Approved" : "Changes requested"}
                    </span>{" "}
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <User size={12} /> {r.reviewedBy.name}
                    </span>{" "}
                    <span className="text-slate-400">
                      · {formatDateTime(r.createdAt)}
                    </span>
                  </p>
                  {r.comment && <p className="mt-0.5 text-slate-500">{r.comment}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
        </div>
        <aside className="min-w-0 lg:col-start-2 lg:row-start-1">
      <section className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="col-span-2 text-sm font-semibold text-slate-900">Case details</h2>
        <Info label="Units (Upper / Lower)" value={`${caseRecord.unitsUpper ?? "-"} / ${caseRecord.unitsLower ?? "-"}`} />
        <Info label="Ibar designer" value={caseRecord.ibarDesigner?.name ?? "-"} />
        <Info label="System" value={caseRecord.system ?? "-"} />
        <Info label="Shade" value={caseRecord.shade ?? "-"} />
        <Info label="Entry date" value={formatDate(caseRecord.entryDate)} />
        <Info label="Due date" value={caseRecord.dueDate ? formatDate(caseRecord.dueDate) : "-"} />
        <Info label="Created by" value={caseRecord.createdBy.name} />
        {hasIbar && (
          <Info
            label="Designer before ibar"
            value={caseRecord.firstDesigner?.name ?? "Unassigned"}
          />
        )}
        <Info
          label={hasIbar ? "Designer after ibar" : "Designer"}
          value={caseRecord.assignedDesigner?.name ?? "Unassigned"}
        />
        <Info label="Ceramist" value={caseRecord.ceramist?.name ?? "-"} />
        <Info label="Matching" value={caseRecord.matchingBy ?? "-"} />
        {caseRecord.assignments.map((a) => (
          <Info key={a.id} label={a.role.name} value={a.user.name} />
        ))}
        <Info
          label="Photogrammetry"
          value={
            !caseRecord.needsPhotogrammetry
              ? "Not needed"
              : caseRecord.photogrammetryDoneAt
                ? `Done ${formatDate(caseRecord.photogrammetryDoneAt)}`
                : "Pending"
          }
        />
        {caseRecord.notes && <Info label="Notes" value={caseRecord.notes} full />}
        {caseRecord.driveFolderUrl && !viaApp && (
          <div className="col-span-2 border-t border-slate-100 pt-4">
            <a
              href={caseRecord.driveFolderUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:text-brand-hover"
            >
              <FolderOpen size={15} />
              Open case folder in Google Drive
            </a>
          </div>
        )}
      </section>

      {caseRecord.fieldValues.length > 0 && (
        <section className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="col-span-2 text-sm font-semibold text-slate-900">More details</h2>
          {caseRecord.fieldValues.map((v) => (
            <Info
              key={v.id}
              label={v.field.label}
              value={formatFieldValue(v.field.type, v.value)}
              full={v.field.type === "LONGTEXT"}
            />
          ))}
        </section>
      )}

      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Materials</h2>
        {caseRecord.materials.length === 0 ? (
          <p className="text-sm text-slate-400">No materials recorded.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {caseRecord.materials.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-slate-800">
                  <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                    {l.arch === "UPPER" ? "Upper" : "Lower"}
                  </span>
                  {l.material.name}
                  {l.metalType && <span className="text-slate-500"> · {l.metalType.name}</span>}
                </span>
                <span className="font-medium text-slate-900">
                  {l.units} unit{l.units === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {myEarnings.length > 0 && (
        <section className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50/50 p-5 text-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Your earnings on this case</h2>
          <ul className="flex flex-col gap-2">
            {myEarnings.map((e) => (
              <li key={e.label} className="flex items-center justify-between gap-3">
                <span className="text-slate-700">
                  {e.label}{" "}
                  <span className={e.done ? "text-emerald-700" : "text-slate-400"}>
                    ({e.done ? "done" : "pending"})
                  </span>
                </span>
                <span className="font-semibold text-slate-900">{formatEGP(e.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(can(access, "money.adjust") || can(access, "money.viewAll")) && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Extra fees &amp; deductions</h2>
          <p className="mb-3 text-xs text-slate-500">
            Added to or taken off the price to the doctor and shown on the invoice, e.g. a rush order
            or a discount for a remake.
          </p>
          {caseRecord.adjustments.length === 0 ? (
            <p className="mb-3 text-sm text-slate-400">None.</p>
          ) : (
            <ul className="mb-3 flex flex-col divide-y divide-slate-100 text-sm">
              {caseRecord.adjustments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-slate-800">
                      <span className={a.kind === "DEDUCTION" ? "font-semibold text-rose-700" : "font-semibold text-emerald-700"}>
                        {a.kind === "DEDUCTION" ? "−" : "+"}
                        {formatEGP(a.amount)}
                      </span>{" "}
                      {a.reason}
                    </p>
                    <p className="text-xs text-slate-400">
                      {ADJUSTMENT_KINDS[a.kind as AdjustmentKind] ?? a.kind}
                      {a.createdBy ? ` · added by ${a.createdBy.name}` : ""} · {formatDateTime(a.createdAt)}
                    </p>
                  </div>
                  {can(access, "money.adjust") && (
                    <form action={removeCaseAdjustmentAction}>
                      <input type="hidden" name="caseId" value={caseRecord.id} />
                      <input type="hidden" name="adjustmentId" value={a.id} />
                      <ConfirmSubmitButton
                        message={`Remove "${a.reason}" (${formatEGP(a.amount)}) from this case?`}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 size={15} />
                      </ConfirmSubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {can(access, "money.adjust") && (
            <form action={addCaseAdjustmentAction} className="grid grid-cols-2 gap-2">
              <input type="hidden" name="caseId" value={caseRecord.id} />
              <select name="kind" defaultValue="FEE" aria-label="Type" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900">
                <option value="FEE">Extra fee</option>
                <option value="DEDUCTION">Deduction</option>
              </select>
              <input name="amount" type="number" min={1} step="0.01" required placeholder="EGP" aria-label="Amount" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
              <input name="reason" required maxLength={120} placeholder="Reason, e.g. Remake discount" aria-label="Reason" className="col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
              <button type="submit" className="col-span-2 flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
                <Plus size={14} />
                Add
              </button>
            </form>
          )}
          <p className="mt-3 text-sm text-slate-700">
            Price to the doctor: <span className="font-semibold text-slate-900">{formatEGP(caseRecord.totalPrice)}</span>
          </p>
        </section>
      )}

      {can(access, "money.viewAll") && (
        <section className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="col-span-2 text-sm font-semibold text-slate-900">Money</h2>
          <Money label="Price to doctor" value={caseRecord.totalPrice} />
          <Money label="Extra fees (included)" value={caseRecord.extraFee} />
          <Money label="Deductions (included)" value={caseRecord.deduction} />
          <Money label="Ceramist fee" value={caseRecord.ceramistFee} />
          {hasIbar && (
            <Money label="Designer fee (before ibar)" value={caseRecord.firstDesignerFee} />
          )}
          <Money
            label={hasIbar ? "Designer fee (after ibar)" : "Designer fee"}
            value={caseRecord.designerFee}
          />
          {!!caseRecord.ibarFee && <Money label="Ibar fee" value={caseRecord.ibarFee} />}
          <Money label="Metal cost" value={caseRecord.metalCost} />
          {caseRecord.assignments.map((a) => (
            <Money key={a.id} label={`${a.role.name} fee (${a.user.name})`} value={a.fee} />
          ))}
          <Money label="Photogrammetry fee" value={caseRecord.photogrammetryCost} />
          {caseRecord.extraEarnings.map((e) => (
            <Money key={e.id} label={`${e.label} (${e.user.name})`} value={e.amount} />
          ))}
          <Money
            label="Profit"
            value={
              caseRecord.totalPrice == null
                ? null
                : caseRecord.totalPrice -
                  (caseRecord.ceramistFee ?? 0) -
                  (caseRecord.designerFee ?? 0) -
                  (caseRecord.firstDesignerFee ?? 0) -
                  (caseRecord.ibarFee ?? 0) -
                  (caseRecord.metalCost ?? 0) -
                  (caseRecord.photogrammetryCost ?? 0) -
                  caseRecord.assignments.reduce((sum, a) => sum + (a.fee ?? 0), 0) -
                  caseRecord.extraEarnings.reduce((sum, e) => sum + e.amount, 0)
            }
            emphasize
          />
        </section>
      )}

      <section className="mb-6 flex items-center gap-5 rounded-xl border border-slate-200 bg-white p-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qrDataUrl} alt="Case QR code" width={96} height={96} className="rounded-md" />
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Case QR code</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Scan it to open this case. Print the case sheet (it has this QR code) and keep it
            with the physical work.
          </p>
          <Link
            href={`/cases/${caseRecord.id}/print`}
            className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:text-brand-hover"
          >
            <Printer size={15} />
            Print case sheet
          </Link>
        </div>
      </section>

      {caseRecord.units.length > 0 && (
        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Unit codes</h2>
          <div className="flex flex-wrap gap-2">
            {caseRecord.units.map((u) => (
              <span
                key={u.id}
                className="rounded-md bg-slate-100 px-2.5 py-1 text-sm font-medium text-slate-700"
              >
                {u.code}
              </span>
            ))}
          </div>
        </section>
      )}

        </aside>
      </div>
    </div>
  );
}

function DesignerForm({
  caseId,
  slot,
  label,
  defaultId,
  designers,
}: {
  caseId: string;
  slot: "first" | "second";
  label: string;
  defaultId: string | null;
  designers: { id: string; name: string }[];
}) {
  return (
    <form action={assignDesignerAction} className="flex items-end gap-3">
      <input type="hidden" name="caseId" value={caseId} />
      <input type="hidden" name="slot" value={slot} />
      <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium text-slate-700">
        {label}
        <select
          name="designerId"
          defaultValue={defaultId ?? ""}
          className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        >
          <option value="">Unassigned</option>
          {designers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800"
      >
        Save
      </button>
    </form>
  );
}

// Due before today (a case due today isn't late yet).
function isPastDue(due: Date | null): boolean {
  return !!due && due.getTime() < Date.now() - 86_400_000;
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: "alert" }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className={`mt-0.5 truncate font-medium ${tone === "alert" ? "text-rose-600" : "text-slate-900"}`}>{value}</dd>
    </div>
  );
}

function Info({ label, value, full }: { label: string; value: string; full?: boolean }) {
  return (
    <div className={full ? "col-span-2" : undefined}>
      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-0.5 break-words text-slate-800">{value}</p>
    </div>
  );
}

function Money({
  label,
  value,
  emphasize,
}: {
  label: string;
  value: number | null | undefined;
  emphasize?: boolean;
}) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</p>
      <p className={emphasize ? "mt-0.5 font-semibold text-slate-900" : "mt-0.5 text-slate-800"}>
        {formatEGP(value)}
      </p>
    </div>
  );
}

// General uploads show the stage the case was in when the file was added;
// older ones (from before stages were recorded) fall back to their subfolder.
const FOLDER_LABELS: Record<string, string> = {
  "scans (for design)": "Scan",
  "project (designer)": "Design",
  ibar: "Ibar",
  "new scans (for matching)": "Try-in scans",
  "data after matching": "Matching",
  "project after matching (2nd design)": "Redesign",
  milling: "Milling",
  models: "Models",
};

function fileBadge(
  f: { type: string; stage: string | null; folder: string | null },
  statusLabel: (key: string) => string
): string {
  if (!["OTHER", "WORK", "DRIVE"].includes(f.type)) return FILE_TYPE_LABELS[f.type] ?? f.type;
  if (f.stage) return statusLabel(f.stage);
  if (f.folder) return FOLDER_LABELS[f.folder] ?? f.folder;
  return FILE_TYPE_LABELS[f.type] ?? f.type;
}

const FILE_TYPE_LABELS: Record<string, string> = {
  SCAN: "Scan",
  IBAR: "Ibar",
  DESIGN: "Design",
  PHOTOGRAMMETRY: "Photogrammetry",
  WORK: "Work",
  MATCHING: "Matching",
  OTHER: "Upload",
  DRIVE: "Added in Drive",
};
