"use client";

import { useState } from "react";

export type StockOption = {
  id: string;
  label: string; // e.g. "DD Cube X2 · A1 · 98.5*14"
  stock: string; // e.g. "7 blocks"
  trackBlocks: boolean;
  quantity: number;
  blocks: { id: string; label: string }[];
};

const SELECT = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

// Pick the material first, then (for blocks) which block. Sends `pick` as
// "block:<id>" or "item:<id>", as the Materials used form expects.
export function StockPicker({ items }: { items: StockOption[] }) {
  const [itemId, setItemId] = useState("");
  const [blockId, setBlockId] = useState("");
  const item = items.find((i) => i.id === itemId);
  const blockValue = item?.blocks.some((b) => b.id === blockId) ? blockId : (item?.blocks[0]?.id ?? "");
  const pick = !item ? "" : item.trackBlocks ? (blockValue ? `block:${blockValue}` : "") : `item:${item.id}`;

  return (
    <>
      <input type="hidden" name="pick" value={pick} />
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
        Material
        <select value={itemId} onChange={(e) => setItemId(e.target.value)} className={SELECT}>
          <option value="">Pick the material…</option>
          {items.map((i) => (
            <option key={i.id} value={i.id} disabled={i.quantity === 0}>
              {i.label} ({i.stock})
            </option>
          ))}
        </select>
      </label>
      {item?.trackBlocks && (
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
          Block
          <select value={blockValue} onChange={(e) => setBlockId(e.target.value)} className={SELECT}>
            {item.blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}
