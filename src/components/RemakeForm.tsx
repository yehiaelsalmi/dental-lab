"use client";

import { useState } from "react";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import { remakeShare, type RemakePerson } from "@/lib/remake";

const INPUT = "rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

function egp(n: number) {
  return `${Math.round(n).toLocaleString("en-US")} EGP`;
}

// The remake form: why, where the case goes back to, the whole case or some
// units, a remake fee to the doctor, and who gets paid again (their fee for
// the units remade).
export function RemakeForm({
  action,
  caseId,
  statuses,
  defaultStatus,
  totalUnits,
  people,
  showFees,
}: {
  action: (formData: FormData) => void | Promise<void>;
  caseId: string;
  statuses: { key: string; label: string }[];
  defaultStatus: string;
  totalUnits: number;
  people: RemakePerson[];
  showFees: boolean;
}) {
  const [whole, setWhole] = useState(true);
  const [units, setUnits] = useState(totalUnits || 1);
  const remadeUnits = whole ? totalUnits : Math.min(Math.max(1, units), totalUnits || units);

  return (
    <form action={action} className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <input type="hidden" name="caseId" value={caseId} />
      <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
        Why is a remake needed?
        <textarea name="reason" required rows={2} maxLength={500} placeholder="e.g. Doesn't fit, shade wrong, broken" className={INPUT} />
      </label>

      <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
        Send the case back to
        <select name="toStatus" required defaultValue={defaultStatus} className={INPUT}>
          {statuses.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="flex flex-col gap-1.5 text-sm text-slate-700">
        <legend className="mb-1.5 font-medium">What is remade</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="whole" checked={whole} onChange={() => setWhole(true)} className="h-4 w-4 accent-rose-600" />
          The whole case{totalUnits ? ` (${totalUnits} units)` : ""}
        </label>
        <label className="flex flex-wrap items-center gap-2">
          <input type="radio" name="scope" value="units" checked={!whole} onChange={() => setWhole(false)} className="h-4 w-4 accent-rose-600" />
          Some units:
          <input
            name="units"
            type="number"
            min={1}
            max={totalUnits || undefined}
            step={1}
            value={units}
            onChange={(e) => {
              setUnits(Number(e.target.value));
              setWhole(false);
            }}
            className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            aria-label="Units remade"
          />
          {totalUnits ? <span className="text-slate-500">of {totalUnits}</span> : null}
        </label>
      </fieldset>

      <div className="flex flex-col gap-1.5 text-sm text-slate-700">
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" name="chargeFee" className="h-4 w-4 accent-rose-600" />
          Charge the doctor a remake fee
        </label>
        <input name="fee" inputMode="decimal" placeholder="Remake fee (EGP)" aria-label="Remake fee (EGP)" className={INPUT} />
        <span className="text-xs text-slate-500">Left unticked, the remake is free for the doctor. The fee shows on the invoice.</span>
      </div>

      <fieldset className="flex flex-col gap-1.5 text-sm text-slate-700">
        <legend className="mb-1.5 font-medium">Who gets paid again</legend>
        {people.length === 0 ? (
          <p className="text-xs text-slate-400">Nobody is on this case yet.</p>
        ) : (
          people.map((p) => (
            <label key={p.key} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2">
              <span className="flex min-w-0 items-center gap-2">
                <input type="checkbox" name="payAgain" value={p.key} className="h-4 w-4 accent-rose-600" />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-slate-900">{p.name}</span>
                  <span className="block text-xs text-slate-500">{p.work}</span>
                </span>
              </span>
              {showFees && (
                <span className="shrink-0 text-xs tabular-nums text-slate-600">
                  {p.fee ? egp(remakeShare(p.fee, remadeUnits, totalUnits)) : "no fee"}
                </span>
              )}
            </label>
          ))
        )}
        <span className="text-xs text-slate-500">
          Ticked people earn their fee again{whole ? "" : " for the units remade"}. Unticked: remake at no extra pay.
        </span>
      </fieldset>

      <div className="sm:col-span-2">
        <ConfirmSubmitButton
          message="Request a remake and send the case back?"
          className="rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-rose-700"
        >
          Request remake
        </ConfirmSubmitButton>
      </div>
    </form>
  );
}
