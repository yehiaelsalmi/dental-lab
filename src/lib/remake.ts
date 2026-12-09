// The people who worked on a case and their fee on it, for "pay again" on a
// remake. Same list on the form and in the action.
export type RemakePerson = { key: string; userId: string; name: string; work: string; fee: number };

type Who = { id: string; name: string } | null;

export function remakePeople(c: {
  firstDesigner: Who;
  firstDesignerFee: number | null;
  assignedDesigner: Who;
  designerFee: number | null;
  ibarDesignerId: string | null;
  ceramist: Who;
  ceramistFee: number | null;
  photogrammetryDoneBy: Who;
  photogrammetryCost: number | null;
  assignments: { roleId: string; fee: number | null; user: { id: string; name: string }; role: { name: string; key: string | null } }[];
}): RemakePerson[] {
  const people: RemakePerson[] = [];
  const add = (key: string, who: Who, work: string, fee: number | null) => {
    if (who) people.push({ key, userId: who.id, name: who.name, work, fee: fee ?? 0 });
  };
  add("first", c.firstDesigner, "Design before ibar", c.firstDesignerFee);
  add("designer", c.assignedDesigner, c.ibarDesignerId ? "Design after ibar" : "Design", c.designerFee);
  add("ceramist", c.ceramist, "Stain & glaze", c.ceramistFee);
  // The photogrammetry fee belongs to the person in the Photogrammetry role.
  for (const a of c.assignments) {
    const fee = a.role.key === "PHOTOGRAMMETRY" ? (a.fee ?? 0) + (c.photogrammetryCost ?? 0) : a.fee;
    add(`role:${a.roleId}`, a.user, a.role.name, fee);
  }
  return people;
}

// A share of the fee for the units remade (all of it for the whole case).
export function remakeShare(fee: number, units: number, total: number): number {
  if (total <= 0 || units >= total) return fee;
  return Math.round(((fee * units) / total) * 100) / 100;
}
