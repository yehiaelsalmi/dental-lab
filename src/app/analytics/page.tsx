import Link from "next/link";
import { requirePermission } from "@/lib/access";
import { PERIODS, getAnalytics, type Period } from "@/lib/analytics";
import { formatEGP } from "@/lib/money";
import { getMoneyStartMonth } from "@/lib/moneyStart";
import { monthLabel } from "@/lib/overheads";
import { MonthBars, RankBars, SplitBar, StatTile } from "@/components/charts";

function change(now: number, before: number, unit: (n: number) => string, previous = "last month", higherIsGood = true) {
  if (!before && !now) return undefined;
  const diff = now - before;
  if (diff === 0) return { text: `Same as ${previous}`, good: null };
  const pct = before ? ` (${diff > 0 ? "+" : ""}${Math.round((diff / Math.abs(before)) * 100)}%)` : "";
  return {
    text: `${diff > 0 ? "+" : "−"}${unit(Math.abs(diff))} vs ${previous}${pct}`,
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

const PERIOD_WORDS: Record<Period, { label: string; noun: string; current: string; previous: string }> = {
  day: { label: "Day", noun: "day", current: "Today", previous: "yesterday" },
  week: { label: "Week", noun: "week", current: "This week", previous: "last week" },
  month: { label: "Month", noun: "month", current: "This month", previous: "last month" },
  year: { label: "Year", noun: "year", current: "This year", previous: "last year" },
};

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  await requirePermission("page.analytics");
  const asked = (await searchParams).period;
  const period: Period = PERIODS.includes(asked as Period) ? (asked as Period) : "month";
  const [a, moneyStart] = await Promise.all([getAnalytics(period), getMoneyStartMonth()]);
  const word = PERIOD_WORDS[period].noun;
  const { current: currentText, previous } = PERIOD_WORDS[period];
  const t = a.series[a.series.length - 1];
  const l = a.series[a.series.length - 2];
  // Expenses and salaries are monthly: day and week show case profit.
  const profitName = period === "day" || period === "week" ? "Case profit" : "Net profit";
  const pts = (pick: (s: (typeof a.series)[number]) => number, show: (n: number, s: (typeof a.series)[number]) => string) =>
    a.series.map((s) => ({ label: s.label, axis: s.axis, value: pick(s), display: show(pick(s), s) }));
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

      <nav aria-label="Chart period" className="mb-6 inline-flex rounded-lg border border-slate-300 bg-white p-1 text-sm font-medium">
        {PERIODS.map((p) => (
          <Link
            key={p}
            href={p === "month" ? "/analytics" : `/analytics?period=${p}`}
            aria-current={p === period ? "page" : undefined}
            className={`rounded-md px-3.5 py-1.5 transition-colors ${p === period ? "bg-brand text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            {PERIOD_WORDS[p].label}
          </Link>
        ))}
      </nav>

      <Section
        title="Money and cases"
        sub={`${currentText} (${t.label.replace("Week of ", "from ")}) so far${l ? `, compared with ${previous}` : ""}. Charts: ${
          period === "day" ? "the last 30 days" : period === "week" ? "the last 12 weeks" : period === "year" ? "by year" : "by month"
        }.`}
      >
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Revenue" value={egp(t.revenue)} change={l && change(t.revenue, l.revenue, egp, previous)} />
          <StatTile label={profitName} value={egp(t.profit)} change={l && change(t.profit, l.profit, egp, previous)} tone={t.profit < 0 ? "alert" : undefined} />
          <StatTile label="Cases created" value={count(t.created)} change={l && change(t.created, l.created, count, previous)} />
          <StatTile label="Cases delivered" value={count(t.cases)} change={l && change(t.cases, l.cases, count, previous)} />

        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title={`Revenue per ${word}`} sub="Price of the cases delivered.">
            <MonthBars title={`Revenue per ${word}`} valueHeader="Revenue" points={pts((s) => s.revenue, (n) => egp(n))} />
          </Card>
          <Card
            title={`${profitName} per ${word}`}
            sub={profitName === "Net profit" ? "Case profit minus expenses and salaries. Red is a loss." : "Price minus the team's fees and costs (expenses and salaries are monthly). Red is a loss."}
          >
            <MonthBars title={`${profitName} per ${word}`} valueHeader={profitName} points={pts((s) => s.profit, (n) => egp(n))} />
          </Card>
          <Card title={`Cases created per ${word}`} sub="New cases entered (by entry date).">
            <MonthBars title={`Cases created per ${word}`} valueHeader="Cases created" points={pts((s) => s.created, (n) => count(n))} />
          </Card>
          <Card title={`Cases delivered per ${word}`}>
            <MonthBars title={`Cases delivered per ${word}`} valueHeader="Cases delivered" points={pts((s) => s.cases, (n) => count(n))} />
          </Card>
          <Card title={`Units delivered per ${word}`}>
            <MonthBars title={`Units delivered per ${word}`} valueHeader="Units" points={pts((s) => s.units, (n) => count(n))} />
          </Card>
        </div>
      </Section>

      <Section title="Team and materials" sub={`Delivered cases, ${a.windowLabel} (follows the ${PERIOD_WORDS[period].label} switch above).`}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card title="Materials used" sub="Units delivered, by material.">
            <SplitBar unit="units" parts={a.materials.map((m) => ({ name: m.name, value: m.units }))} />
          </Card>
          {a.team.map((g) => (
            <Card key={g.group} title={g.group} sub="Top 5, by units on delivered cases.">
              <RankBars
                items={g.people.map((p) => ({
                  key: p.id,
                  label: p.name,
                  value: p.units,
                  display: `${p.units} units`,
                  sub: `${p.cases} case${p.cases === 1 ? "" : "s"}`,
                  href: `/payments/team/${p.id}`,
                }))}
              />
            </Card>
          ))}
        </div>
      </Section>

      <Section title="Block usage" sub={`Milling from the inventory blocks, ${a.windowLabel}.`}>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatTile label="Units milled" value={count(a.blocks.units)} />
          <StatTile label="Blocks used up" value={count(a.blocks.finished)} />
          <StatTile
            label="Units per block"
            value={a.blocks.perBlock == null ? "-" : a.blocks.perBlock.toFixed(1)}
            hint="Average, over the blocks used up"
          />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title={`Units milled per ${word}`}>
            <MonthBars
              title={`Units milled per ${word}`}
              valueHeader="Units milled"
              points={a.blocks.series.map((s) => ({ label: s.label, axis: s.axis, value: s.units, display: count(s.units) }))}
            />
          </Card>
          <Card title="By material" sub="Units milled, with blocks used up and blocks left in stock.">
            <RankBars
              empty="No blocks milled yet."
              items={a.blocks.items.map((i) => ({
                key: i.id,
                label: i.name,
                value: i.units,
                display: `${i.units} units`,
                sub: `${i.finished} used up${i.perBlock != null ? ` · ~${Math.round(i.perBlock)}/block` : ""} · ${i.left} left`,
                href: `/inventory/${i.id}`,
              }))}
            />
          </Card>
        </div>
      </Section>

      <Section title="Delays" sub={`Due dates moved later (with the reason), ${a.windowLabel}, and who overdue cases are waiting on now.`}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card title="Delays by who caused them" sub={`${a.delays.total} due date${a.delays.total === 1 ? "" : "s"} moved later.`}>
            <RankBars
              empty="No due dates moved later."
              items={a.delays.byPerson.map((d) => ({
                key: d.key,
                label: d.label,
                value: d.count,
                display: `${d.count} delay${d.count === 1 ? "" : "s"}`,
                sub: d.days ? `+${d.days} days` : undefined,
              }))}
            />
          </Card>
          <Card title="Delays by status" sub="Where the case was when its due date was moved.">
            <RankBars
              empty="No due dates moved later."
              items={a.delays.byStatus.map((d) => ({ key: d.status, label: d.label, value: d.count, display: count(d.count) }))}
            />
          </Card>
          <Card title="Overdue now, waiting on" sub="Who each overdue case is waiting on right now.">
            <RankBars
              empty="No overdue cases."
              items={a.delays.waitingOn.map((d) => ({ key: d.key, label: d.label, value: d.count, display: `${d.count} case${d.count === 1 ? "" : "s"}` }))}
            />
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
          <Card title={`Average days to deliver, per ${word}`} sub={`From entry to delivery, for the cases delivered each ${word}.`}>
            <MonthBars
              title={`Average days to deliver per ${word}`}
              valueHeader="Days"
              points={pts((s) => Math.round(s.turnaround * 10) / 10, (n, s) => (s.cases ? days(n) : "-"))}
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
          <StatTile label="Remakes" value={count(a.remakes)} hint="Requested in the last 6 months" />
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
