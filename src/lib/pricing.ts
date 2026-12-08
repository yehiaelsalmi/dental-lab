type MaterialRates = {
  id: string;
  pricePerUnit: number;
  ceramistFeePerUnit: number;
  designerFeePerUnit: number;
  matchingFeePerUnit: number | null;
  millingFeePerUnit: number | null;
  ibarFeePerUnit: number | null;
  extraFee: number | null;
  deduction: number | null;
  photogrammetryCostPerUnit: number | null;
};

// One material line on a case (see the CaseMaterial model).
export type PricedLine = {
  material: MaterialRates;
  metalCostPerUnit: number | null;
  units: number;
};

// Sums an optional per-unit rate over the lines; null when no line has it.
function sumRate(lines: PricedLine[], rate: (line: PricedLine) => number | null): number | null {
  let total: number | null = null;
  for (const line of lines) {
    const perUnit = rate(line);
    if (perUnit != null) total = (total ?? 0) + perUnit * line.units;
  }
  return total;
}

export function designerFeeFor(lines: PricedLine[]): number {
  return sumRate(lines, (l) => l.material.designerFeePerUnit) ?? 0;
}

// Null when no material on the case has a matching fee.
export function matchingFeeFor(lines: PricedLine[]): number | null {
  return sumRate(lines, (l) => l.material.matchingFeePerUnit);
}

export function ibarFeeFor(lines: PricedLine[]): number | null {
  return sumRate(lines, (l) => l.material.ibarFeePerUnit);
}

export function millingFeeFor(lines: PricedLine[]): number | null {
  return sumRate(lines, (l) => l.material.millingFeePerUnit);
}

export function ceramistFeeFor(lines: PricedLine[]): number {
  return sumRate(lines, (l) => l.material.ceramistFeePerUnit) ?? 0;
}

// The amounts locked onto a case. A fee is only charged when someone is
// actually assigned to do that part of the work.
export function computeCasePricing(input: {
  lines: PricedLine[];
  hasDesigner: boolean;
  hasFirstDesigner: boolean;
  hasCeramist: boolean;
  hasIbarDesigner: boolean;
  needsPhotogrammetry: boolean;
}) {
  const { lines } = input;
  // The price for the materials only; extra fees and deductions are entered
  // per case (see lib/adjustments.ts) and added on top.
  return {
    totalPrice: sumRate(lines, (l) => l.material.pricePerUnit) ?? 0,
    designerFee: input.hasDesigner ? designerFeeFor(lines) : null,
    // Both designers on an ibar case earn the full designer fee.
    firstDesignerFee: input.hasFirstDesigner ? designerFeeFor(lines) : null,
    ceramistFee: input.hasCeramist ? ceramistFeeFor(lines) : null,
    ibarFee: input.hasIbarDesigner ? sumRate(lines, (l) => l.material.ibarFeePerUnit) : null,
    metalCost: sumRate(lines, (l) => l.metalCostPerUnit),
    photogrammetryCost: input.needsPhotogrammetry
      ? sumRate(lines, (l) => l.material.photogrammetryCostPerUnit)
      : null,
  };
}
