import { prisma } from "@/lib/prisma";
import { pricedLinesForCase } from "@/lib/caseMaterials";
import { ibarFeeFor, millingFeeFor, type PricedLine } from "@/lib/pricing";
import { IBAR_ROLE_KEY, MATCHING_ROLE_KEY, MILLING_ROLE_KEY, PHOTOGRAMMETRY_ROLE_KEY } from "@/lib/permissions";

// After a material's matching / milling / ibar fee is saved on Pricing, brings
// the Matching, Milling and I-Bar designer fees of the cases using it up to date. Fees on cases
// not delivered yet follow the current price; delivered cases only get a fee
// filled in if they never had one, so past months' reports don't change when
// a price changes later. Returns how many assignments were updated.
export async function refreshMaterialRoleFees(materialId: string): Promise<number> {
  const assignments = await prisma.caseAssignment.findMany({
    where: {
      role: { key: { in: [MILLING_ROLE_KEY, IBAR_ROLE_KEY] } },
      case: { materials: { some: { materialId } } },
    },
    include: { role: { select: { key: true } }, case: { select: { deliveredAt: true } } },
  });

  let updated = 0;
  for (const a of assignments) {
    if (a.case.deliveredAt && a.fee != null) continue;
    const lines = await pricedLinesForCase(a.caseId);
    const fee = a.role.key === IBAR_ROLE_KEY ? ibarFeeFor(lines) : millingFeeFor(lines);
    if (fee === a.fee) continue;
    await prisma.caseAssignment.update({ where: { id: a.id }, data: { fee } });
    updated++;
  }
  return updated;
}

// The fee of a person assigned in a role on a case. Milling and I-Bar design
// are paid per material (Pricing page); Matching is set by hand on each case
// (the matching person decides); Photogrammetry earns the
// case's photogrammetry fee instead (so nothing here, or it would be paid
// twice); other roles use the role's own fee per unit.
export function roleFeeFor(role: { key: string | null; feePerUnit: number | null }, lines: PricedLine[], units: number): number | null {
  if (role.key === MILLING_ROLE_KEY) return millingFeeFor(lines);
  if (role.key === IBAR_ROLE_KEY) return ibarFeeFor(lines);
  if (role.key === MATCHING_ROLE_KEY) return null;
  if (role.key === PHOTOGRAMMETRY_ROLE_KEY) return null;
  return role.feePerUnit != null ? role.feePerUnit * units : null;
}

// After a case's units or materials change: its role fees follow, like the
// designer and ceramist fees do. With someone in the I-Bar designer role, the
// old "Ibar designer" field's fee isn't counted too.
export async function refreshCaseRoleFees(caseId: string): Promise<void> {
  const c = await prisma.case.findUnique({ where: { id: caseId }, include: { assignments: { include: { role: true } } } });
  if (!c) return;
  const lines = await pricedLinesForCase(caseId);
  const units = (c.unitsUpper ?? 0) + (c.unitsLower ?? 0);
  for (const a of c.assignments) {
    // The matching fee is set by hand on each case.
    if (a.role.key === MATCHING_ROLE_KEY) continue;
    const fee = roleFeeFor(a.role, lines, units);
    if (fee !== a.fee) await prisma.caseAssignment.update({ where: { id: a.id }, data: { fee } });
  }
  if (c.assignments.some((a) => a.role.key === IBAR_ROLE_KEY) && c.ibarFee != null) {
    await prisma.case.update({ where: { id: caseId }, data: { ibarFee: null } });
  }
}
