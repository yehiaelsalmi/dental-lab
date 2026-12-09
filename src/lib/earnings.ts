import { PHOTOGRAMMETRY_ROLE_KEY } from "@/lib/permissions";
export type EarningItem = { label: string; amount: number | null; done: boolean };

type EarningFields = {
  status: string;
  deliveredAt: Date | null;
  printForTryIn?: boolean;
  ibarDesignerId: string | null;
  ibarDoneAt: Date | null;
  firstDesignerId: string | null;
  firstDesignerFee: number | null;
  assignedDesignerId: string | null;
  designerFee: number | null;
  ceramistId: string | null;
  ceramistFee: number | null;
  photogrammetryDoneById: string | null;
  photogrammetryCost: number | null;
  assignments?: { userId: string; fee: number | null; role: { name: string; key?: string | null } }[];
  // Extra pay, e.g. paid again for a remake.
  extraEarnings?: { userId: string; label: string; amount: number }[];
};

// What one person earns on a case, and whether their part is done (so the
// amount is due). Uses the amounts locked onto the case.
export function earningsOnCase(c: EarningFields, userId: string): EarningItem[] {
  // Nothing is earned until the case is delivered.
  // (Delivered once is enough: moving it back later doesn't undo it.)
  const done = !!c.deliveredAt;
  const items: EarningItem[] = [];

  if (c.firstDesignerId === userId) {
    items.push({ label: "Design before ibar", amount: c.firstDesignerFee, done });
  }
  if (c.assignedDesignerId === userId) {
    items.push({ label: c.ibarDesignerId ? "Design after ibar" : "Design", amount: c.designerFee, done });
  }
  if (c.ceramistId === userId) {
    items.push({ label: "Stain & glaze", amount: c.ceramistFee, done });
  }
  // The photogrammetry fee goes to the person assigned in the Photogrammetry
  // role (not to whoever clicked "Photogrammetry done").
  for (const a of c.assignments ?? []) {
    if (a.userId === userId) {
      const photo = a.role.key === PHOTOGRAMMETRY_ROLE_KEY;
      const amount = photo ? (a.fee ?? 0) + (c.photogrammetryCost ?? 0) || null : a.fee;
      items.push({ label: a.role.name, amount, done });
    }
  }
  for (const e of c.extraEarnings ?? []) {
    if (e.userId === userId) items.push({ label: e.label, amount: e.amount, done });
  }
  return items;
}
