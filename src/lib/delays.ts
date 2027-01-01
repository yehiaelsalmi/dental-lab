import { activeDesignerId } from "@/lib/caseFlow";

// Who a case is waiting on in a status: the person responsible for that
// stage (designer, ceramist, the person in the Milling / Matching / Printing /
// I-Bar role...). Null when it's the lab itself (e.g. waiting for review).
type Person = { id: string; name: string };

export type ResponsibilityCase = {
  status: string;
  ibarDesignerId: string | null;
  ibarDoneAt: Date | null;
  firstDesignerId: string | null;
  assignedDesignerId: string | null;
  firstDesigner?: Person | null;
  assignedDesigner?: Person | null;
  ceramist?: Person | null;
  assignments?: { user: Person; role: { key: string | null; name: string } }[];
};

const DESIGN = ["READY_FOR_DESIGN", "IN_DESIGN", "CHANGES_REQUESTED", "REDESIGN"];

export function responsibleFor(c: ResponsibilityCase, status: string, statusLabel = ""): Person | null {
  const byRole = (test: (r: { key: string | null; name: string }) => boolean) =>
    c.assignments?.find((a) => test(a.role))?.user ?? null;
  if (DESIGN.includes(status)) {
    const id = activeDesignerId(c);
    return [c.firstDesigner, c.assignedDesigner].find((d) => d?.id === id) ?? null;
  }
  if (status === "IBAR_DESIGN") return byRole((r) => r.key === "IBAR");
  if (status === "STAIN_AND_GLAZE") return c.ceramist ?? null;
  if (status === "MATCHING") return byRole((r) => r.key === "MATCHING");
  const label = `${status} ${statusLabel}`;
  if (status === "MILLING" || /mill/i.test(label)) return byRole((r) => r.key === "MILLING" || /mill/i.test(r.name));
  if (status === "PRINTING" || /print/i.test(label)) return byRole((r) => /print/i.test(r.name));
  return null;
}

// Everyone who could have caused a delay on a case, for the "caused by" list.
export function delayOptions(c: ResponsibilityCase): { value: string; label: string }[] {
  const people = new Map<string, string>();
  const add = (p: Person | null | undefined, work: string) => {
    if (p && !people.has(p.id)) people.set(p.id, `${p.name} (${work})`);
  };
  add(c.firstDesigner, "design");
  add(c.assignedDesigner, "design");
  add(c.ceramist, "stain & glaze");
  for (const a of c.assignments ?? []) add(a.user, a.role.name.toLowerCase());
  return [
    ...[...people.entries()].map(([id, label]) => ({ value: `user:${id}`, label })),
    { value: "DOCTOR", label: "The doctor" },
    { value: "LAB", label: "Lab / other" },
  ];
}
