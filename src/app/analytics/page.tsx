import Link from "next/link";
import { requirePermission } from "@/lib/access";
import { getAnalytics } from "@/lib/analytics";
import { formatEGP } from "@/lib/money";
import { getMoneyStartMonth } from "@/lib/moneyStart";
import { monthLabel } from "@/lib/overheads";
import { MonthBars, RankBars, StatTile } from "@/components/charts";

function change(now: number, before: number, unit: (n: number) => string, higherIsGood = true) {
  if (!before && !now) return undefined;
  const diff = now - before;
  if (diff === 0) return { text: "Same as last month", good: null };
  const pct = before ? ` (${diff > 0 ? "+" : ""}${Math.round((diff / Math.abs(before)) * 100)}%)` : "";
  return {
    text: `${diff > 0 ? "+" : "−"}${unit(Math.abs(diff))} vs last month${pct}`,
    good: diff > 0 === higherIsGood,
  };
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      {sub && <p className="mb-4 mt-0.5 text-sm text-slate-500">{sub}</p>}
      {children}
    </section>
  );
}

function Card({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {sub && <p className="mb-3 mt-0.5 text-xs text-slate-500">{sub}</p>}
      {!sub && <div className="mb-3" />}
      {children}
    </div>
  );
}

const pct = (r: number | null) => (r == null ? "-" : `${Math.round(r * 100)}%`);
const days = (d: number | null) => (d == null ? "-" : `${d.toFixed(1)} days`);

export default async function AnalyticsPage() {
  await requirePermission("page.analytics");
  const [a, moneyStart] = await Promise.all([getAnalytics(), getMoneyStartMonth()]);
  const t = a.thisMonth;
  const l = a.lastMonth;
  const egp = (n: number) => formatEGP(n);
  const count = (n: number) => String(n);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <h1 className="text-2xl font-semibold text-slate-900">Analytics</h1>
      <p className="mb-6 mt-1 text-sm text-slate-500">
        How the lab is doing, from the cases in the system. Money counts delivered cases only (by delivery month), from
        {" "}{a.periodStart} to now (at most the last 12 months).
        {moneyStart && ` Money is counted from ${monthLabel(moneyStart)} (Lab settings).`} Hover a bar for its value, or open
        &quot;Show numbers&quot;.
      </p>

      <Section title="Money" sub={`This month (${t.label}) so far, compared with last month.`}>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Revenue" value={egp(t.revenue)} change={change(t.revenue, l.revenue, egp)} />
          <StatTile label="Net profit" value={egp(t.net)} change={change(t.net, l.net, egp)} tone={t.net < 0 ? "alert" : undefined} />
          <StatTile label="Cases delivered" value={count(t.cases)} change={change(t.cases, l.cases, count)} />
          <StatTile
            label="Average per case"
            value={t.cases ? egp(t.revenue / t.cases) : "-"}
            hint={t.units ? `${egp(t.revenue / t.units)} per unit · ${t.units} units` : undefined}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Revenue per month" sub="Price of the cases delivered each month.">
            <MonthBars title="Revenue per month" valueHeader="Revenue" points={a.months.map((m) => ({ label: m.label, value: m.revenue, display: egp(m.revenue) }))} />
          </Card>
          <Card title="Net profit per month" sub="Case profit minus that month's expenses and salaries. Red is a loss.">
            <MonthBars title="Net profit per month" valueHeader="Net profit" points={a.months.map((m) => ({ label: m.label, value: m.net, display: egp(m.net) }))} />
          </Card>
          <Card title="Cases delivered per month">
            <MonthBars title="Cases delivered per month" valueHeader="Cases" points={a.months.map((m) => ({ label: m.label, value: m.cases, display: count(m.cases) }))} />
          </Card>
          <Card title="Units delivered per month">
            <MonthBars title="Units delivered per month" valueHeader="Units" points={a.months.map((m) => ({ label: m.label, value: m.units, display: count(m.units) }))} />
          </Card>
        </div>
      </Section>

      <Section title="Doctors">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card title="Top doctors" sub="By revenue, last 3 months.">
            <RankBars
              items={a.topDoctors.map((d) => ({
                key: d.id,
                label: d.name,
                value: d.revenue,
                display: egp(d.revenue),
                sub: `${d.cases} case${d.cases === 1 ? "" : "s"}`,
                href: `/payments/doctors/${d.id}`,
              }))}
            />
          </Card>
          <Card title="Owe the most" sub="Delivered cases not paid for yet.">
            <RankBars
              empty="No doctor owes anything."
              items={a.owing.map((d) => ({ key: d.id, label: d.name, value: d.balance, display: egp(d.balance), href: `/payments/doctors/${d.id}` }))}
            />
          </Card>
          <Card title="Sending fewer cases" sub="New cases in the last 60 days vs the 60 days before: worth a call.">
            {a.dropping.length === 0 ? (
              <p className="py-4 text-sm text-slate-400">No doctor has dropped off.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-slate-100 text-sm">
                {a.dropping.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate text-slate-700">{d.name}</span>
                    <span className="shrink-0 tabular-nums text-slate-500">
                      {d.before} → <span className="font-semibold text-rose-600">{d.recent}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </Section>

      <Section title="Speed and deadlines">
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatTile label="Average time to deliver" value={days(a.avgTurnaround)} hint="Entry to delivery, last 3 months" />
          <StatTile label="Delivered on time" value={pct(a.onTimeRate)} hint={`Of ${a.dueCount} cases with a due date, last 3 months`} />
          <StatTile label="Overdue now" value={count(a.overdueCount)} tone={a.overdueCount > 0 ? "alert" : undefined} hint="Past the due date (not counting try-in / with the doctor)" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Average days to deliver, per month" sub="From entry to delivery, for the cases delivered each month.">
            <MonthBars
              title="Average days to deliver per month"
              valueHeader="Days"
              points={a.months.map((m) => ({ label: m.label, value: Math.round(m.turnaround * 10) / 10, display: m.cases ? days(m.turnaround) : "-" }))}
            />
          </Card>
          <Card title="Where overdue cases are stuck" sub="Overdue cases by their current status.">
            <RankBars
              empty="No overdue cases."
              items={a.overdueByStatus.map((s) => ({
                key: s.status,
                label: s.label,
                value: s.count,
                display: count(s.count),
                href: `/cases?status=${s.status}`,
              }))}
            />
          </Card>
        </div>
      </Section>

      <Section title="Quality" sub="Last 6 months.">
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatTile
            label="Changes requested"
            value={pct(a.reviewTotal ? a.changesTotal / a.reviewTotal : null)}
            hint={`${a.changesTotal} of ${a.reviewTotal} reviews`}
          />
          <StatTile label="Open problems" value={count(a.openProblems)} tone={a.openProblems > 0 ? "alert" : undefined} hint="Reported and not solved yet" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Changes requested per designer" sub="Share of reviews that asked the designer for changes (lower is better).">
            <RankBars
              empty="No reviews yet."
              items={a.designerQuality.map((d) => ({
                key: d.id,
                label: d.name,
                value: d.rate,
                display: pct(d.rate),
                sub: `${d.changes} of ${d.total}`,
              }))}
            />
          </Card>
          <Card title="Problems reported, by status" sub="Which stage the case was in when a problem was reported.">
            <RankBars
              empty="No problems reported."
              items={a.problemsByStatus.map((s) => ({ key: s.status, label: s.label, value: s.count, display: count(s.count) }))}
            />
          </Card>
        </div>
      </Section>

      <p className="text-xs text-slate-400">
        From now on every status change is also recorded, so time spent in each stage (design, milling, …) can be added here
        once a few weeks of history exist. <Link href="/reports" className="text-brand hover:text-brand-hover">Detailed money: Reports</Link>
      </p>
    </div>
  );
}
