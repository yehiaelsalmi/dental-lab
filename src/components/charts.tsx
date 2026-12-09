// Small server-rendered charts for the Analytics page. Single-series marks in
// the chart teal (validated against white: chroma, contrast, colour-blind
// separation from the negative red). Each bar has a hover tooltip (<title>)
// and every chart has a "Show numbers" table.

export const CHART_TEAL = "#0d9488";
export const CHART_RED = "#dc2626";

export type ChartPoint = { label: string; value: number; display: string; axis?: string };

function niceMax(max: number): number {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const n = max / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${+(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${+(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${Math.round(value)}`;
}

// A bar with 4px rounded ends on its data side, square at the baseline.
function barPath(x: number, w: number, y0: number, y1: number): string {
  const r = Math.min(4, w / 2, Math.abs(y1 - y0));
  if (y1 < y0) {
    return `M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + w - r} Q${x + w},${y1} ${x + w},${y1 + r} V${y0} Z`;
  }
  return `M${x},${y0} V${y1 - r} Q${x},${y1} ${x + r},${y1} H${x + w - r} Q${x + w},${y1} ${x + w},${y1 - r} V${y0} Z`;
}

export function NumbersTable({ points, valueHeader }: { points: ChartPoint[]; valueHeader: string }) {
  return (
    <details className="mt-2 text-xs text-slate-500 print:hidden">
      <summary className="cursor-pointer select-none hover:text-slate-800">Show numbers</summary>
      <table className="mt-2 w-full max-w-sm text-left">
        <thead className="text-[11px] uppercase tracking-wider text-slate-400">
          <tr>
            <th className="py-1 font-medium" />
            <th className="py-1 text-right font-medium">{valueHeader}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {points.map((p) => (
            <tr key={p.label}>
              <td className="py-1 text-slate-600">{p.label}</td>
              <td className="py-1 text-right tabular-nums text-slate-900">{p.display}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

// Vertical bars over months. Negative values go below the zero line in red
// (and carry a minus sign in labels, so colour isn't the only cue).
export function MonthBars({
  points,
  title,
  valueHeader,
  axisSuffix = "",
}: {
  points: ChartPoint[];
  title: string;
  valueHeader: string;
  axisSuffix?: string;
}) {
  const W = 640;
  const H = 200;
  const m = { top: 20, right: 8, bottom: 26, left: 44 };
  const plotW = W - m.left - m.right;
  const plotH = H - m.top - m.bottom;
  const maxPos = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const minNeg = Math.min(0, ...points.map((p) => p.value));
  const negSpan = minNeg < 0 ? niceMax(-minNeg) : 0;
  const span = maxPos + negSpan;
  const y = (v: number) => m.top + ((maxPos - v) / span) * plotH;
  const zero = y(0);
  const slot = plotW / Math.max(points.length, 1);
  const barW = Math.max(6, Math.min(36, slot - 6));
  const ticks = [0, 0.5, 1].map((f) => maxPos * f).concat(negSpan ? [-negSpan] : []);
  // Label only the latest month and the highest one, so it stays readable.
  const lastIndex = points.length - 1;
  const maxIndex = points.reduce((best, p, i) => (p.value > points[best].value ? i : best), 0);

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={W - m.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#cbd5e1" : "#eef2f6"} strokeWidth={1} />
            <text x={m.left - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill="#64748b">
              {compact(t)}
              {axisSuffix}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = m.left + i * slot + (slot - barW) / 2;
          const top = y(p.value);
          const neg = p.value < 0;
          return (
            <g key={p.label} className="group">
              <title>{`${p.label}: ${p.display}`}</title>
              <rect x={m.left + i * slot} y={m.top} width={slot} height={plotH} fill="transparent" />
              {p.value !== 0 && (
                <path
                  d={barPath(x, barW, zero, top)}
                  fill={neg ? CHART_RED : CHART_TEAL}
                  className="transition-opacity group-hover:opacity-75"
                />
              )}
              <text x={m.left + i * slot + slot / 2} y={H - 8} textAnchor="middle" fontSize={10} fill="#64748b">
                {p.axis ?? p.label.slice(0, 3)}
              </text>
              {(i === lastIndex || i === maxIndex) && p.value !== 0 && (
                <text
                  x={x + barW / 2}
                  y={neg ? top + 12 : top - 5}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={600}
                  fill="#0f172a"
                >
                  {compact(p.value)}
                  {axisSuffix}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <NumbersTable points={points} valueHeader={valueHeader} />
    </figure>
  );
}

// Ranked horizontal bars (HTML, so long names wrap nicely on phones).
export function RankBars({
  items,
  empty = "Nothing to show yet.",
}: {
  items: { key: string; label: string; value: number; display: string; sub?: string; href?: string }[];
  empty?: string;
}) {
  if (items.length === 0) return <p className="py-4 text-sm text-slate-400">{empty}</p>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item) => (
        <li key={item.key} title={`${item.label}: ${item.display}${item.sub ? ` (${item.sub})` : ""}`} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            {item.href ? (
              <a href={item.href} className="min-w-0 truncate text-slate-700 hover:text-brand">
                {item.label}
              </a>
            ) : (
              <span className="min-w-0 truncate text-slate-700">{item.label}</span>
            )}
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold text-slate-900">{item.display}</span>
              {item.sub && <span className="ml-1.5 text-xs text-slate-400">{item.sub}</span>}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100">
            <div
              className="h-2 rounded-full transition-opacity group-hover:opacity-75"
              style={{ width: `${Math.max(2, (item.value / max) * 100)}%`, background: CHART_TEAL }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StatTile({
  label,
  value,
  change,
  hint,
  tone,
}: {
  label: string;
  value: string;
  change?: { text: string; good: boolean | null };
  hint?: string;
  tone?: "alert";
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className={`mt-1.5 text-2xl font-semibold tabular-nums ${tone === "alert" ? "text-rose-600" : "text-slate-900"}`}>{value}</p>
      {change && (
        <p
          className={`mt-0.5 text-xs font-medium ${
            change.good == null ? "text-slate-500" : change.good ? "text-emerald-700" : "text-rose-600"
          }`}
        >
          {change.text}
        </p>
      )}
      {hint && <p className="mt-0.5 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

// Categorical slots (validated: adjacent pairs pass colour-blind checks), in
// fixed order; the tail folds into a neutral "Other".
const PARTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const OTHER = "#94a3b8";

// One whole split into parts: a thin segmented bar with, under it, each part's
// swatch, name, amount and share (the list carries the figures).
export function SplitBar({ parts, unit }: { parts: { name: string; value: number }[]; unit: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total <= 0) return <p className="py-4 text-sm text-slate-400">Nothing to show yet.</p>;
  const top = parts.slice(0, PARTS.length);
  const rest = parts.slice(PARTS.length).reduce((s, p) => s + p.value, 0);
  const rows = [
    ...top.map((p, i) => ({ ...p, color: PARTS[i] })),
    ...(rest > 0 ? [{ name: `Other (${parts.length - PARTS.length})`, value: rest, color: OTHER }] : []),
  ];
  const share = (v: number) => `${Math.round((v / total) * 100)}%`;
  return (
    <figure>
      <div
        role="img"
        aria-label={rows.map((r) => `${r.name}: ${r.value} ${unit} (${share(r.value)})`).join(", ")}
        className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full"
      >
        {rows.map((r) => (
          <div
            key={r.name}
            title={`${r.name}: ${r.value} ${unit} (${share(r.value)})`}
            className="h-full first:rounded-l-full last:rounded-r-full hover:opacity-75"
            style={{ width: `${(r.value / total) * 100}%`, background: r.color }}
          />
        ))}
      </div>
      <ul className="mt-4 flex flex-col divide-y divide-slate-100 text-sm">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-3 py-1.5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: r.color }} />
              <span className="truncate text-slate-700">{r.name}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold text-slate-900">
                {r.value} {unit}
              </span>
              <span className="ml-2 inline-block w-10 text-right text-xs text-slate-500">{share(r.value)}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-400">
        Total {total} {unit}
      </p>
    </figure>
  );
}
