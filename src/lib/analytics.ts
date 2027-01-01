import { prisma } from "@/lib/prisma";
import { computeTotals, getReportCases } from "@/lib/reporting";
import { countedOverheadsForMonth, currentMonthKey, monthLabel, monthStart } from "@/lib/overheads";
import { doctorBalances } from "@/lib/payments";
import { findStatus, getAllStatuses } from "@/lib/statuses";
import { getMoneyStartMonth } from "@/lib/moneyStart";
import { getLabSettings } from "@/lib/labSettings";
import { formatDate } from "@/lib/dates";
import { responsibleFor } from "@/lib/delays";

export const PERIODS = ["day", "week", "month", "year"] as const;
export type Period = (typeof PERIODS)[number];

type Bucket = { key: string; start: Date; end: Date; label: string; axis: string };

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

// The time buckets each chart is split into: the last 30 days, the last 12
// weeks (Monday to Sunday), the months (as in Reports) or the years.
function buckets(period: Period, months: string[], today: Date): Bucket[] {
  if (period === "day") {
    return Array.from({ length: 30 }, (_, i) => {
      const start = addDays(today, i - 29);
      return { key: start.toISOString().slice(0, 10), start, end: addDays(start, 1), label: formatDate(start), axis: String(start.getUTCDate()) };
    });
  }
  if (period === "week") {
    const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
    return Array.from({ length: 12 }, (_, i) => {
      const start = addDays(monday, (i - 11) * 7);
      return {
        key: start.toISOString().slice(0, 10),
        start,
        end: addDays(start, 7),
        label: `Week of ${formatDate(start)}`,
        axis: `${start.getUTCDate()} ${SHORT_MONTHS[start.getUTCMonth()]}`,
      };
    });
  }
  if (period === "year") {
    const first = Number(months[0].slice(0, 4));
    const last = Number(months[months.length - 1].slice(0, 4));
    return Array.from({ length: last - first + 1 }, (_, i) => {
      const y = first + i;
      return { key: String(y), start: new Date(Date.UTC(y, 0, 1)), end: new Date(Date.UTC(y + 1, 0, 1)), label: String(y), axis: String(y) };
    });
  }
  return months.map((key) => ({
    key,
    start: monthStart(key),
    end: monthStart(shift(key, 1)),
    label: monthLabel(key),
    axis: SHORT_MONTHS[Number(key.slice(5, 7)) - 1],
  }));
}

const DAY = 86_400_000;

function shift(key: string, by: number): string {
  const d = monthStart(key);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}

const keyOf = (d: Date) => d.toISOString().slice(0, 7);
const units = (c: { unitsUpper: number | null; unitsLower: number | null }) => (c.unitsUpper ?? 0) + (c.unitsLower ?? 0);

// Delivered on time: on or before the due day.
function onTime(c: { deliveredAt: Date | null; dueDate: Date | null }): boolean {
  return !!c.deliveredAt && !!c.dueDate && c.deliveredAt.getTime() < c.dueDate.getTime() + DAY;
}

export async function getAnalytics(period: Period = "month") {
  const current = currentMonthKey();
  // From the lab's first month with a delivered case or an expense (or the
  // money start month), at most the last 12 months: no empty months and no
  // made-up losses from salaries before the lab used the system.
  const [firstCase, firstExpense, startKey] = await Promise.all([
    prisma.case.findFirst({ where: { deliveredAt: { not: null } }, orderBy: { deliveredAt: "asc" }, select: { deliveredAt: true } }),
    prisma.expense.findFirst({ orderBy: { month: "asc" }, select: { month: true } }),
    getMoneyStartMonth(),
  ]);
  const firsts = [firstCase?.deliveredAt, firstExpense?.month].filter((d): d is Date => !!d).map(keyOf).sort();
  let firstKey = firsts[0] ?? current;
  if (startKey && startKey > firstKey) firstKey = startKey;
  const oldest = shift(current, -11);
  if (firstKey < oldest) firstKey = oldest;
  if (firstKey > current) firstKey = current;
  const months: string[] = [];
  for (let k = firstKey; k <= current; k = shift(k, 1)) months.push(k);
  const from = monthStart(months[0]);
  const now = new Date();
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const [delivered, statuses, open, reviews, problems, recentEntries] = await Promise.all([
    getReportCases(), // delivered, from the money start month (Lab settings) on
    getAllStatuses(),
    prisma.case.findMany({ where: { status: { notIn: ["DELIVERED", "COMPLETED"] } }, select: { id: true, status: true, dueDate: true, tryInDoneAt: true } }),
    prisma.caseReview.findMany({
      where: { createdAt: { gte: monthStart(shift(current, -5)) } },
      select: {
        decision: true,
        case: { select: { assignedDesigner: { select: { id: true, name: true } }, firstDesigner: { select: { id: true, name: true } }, tryInDoneAt: true } },
      },
    }),
    prisma.caseProblem.findMany({ where: { createdAt: { gte: monthStart(shift(current, -5)) } }, select: { status: true, solvedAt: true } }),
    prisma.case.findMany({
      where: { entryDate: { gte: new Date(now.getTime() - 120 * DAY) } },
      select: { entryDate: true, doctorId: true, doctor: { select: { name: true } } },
    }),
  ]);

  // ---- Charts over time, split by the chosen period. Expenses and salaries
  // are monthly, so day and week charts show case profit (before them).
  const periodBuckets = buckets(period, months, todayStart);
  const seriesFrom = periodBuckets[0].start;
  const created = await prisma.case.findMany({ where: { entryDate: { gte: seriesFrom } }, select: { entryDate: true } });
  const series = await Promise.all(
    periodBuckets.map(async (b) => {
      const cases = delivered.filter((c) => c.deliveredAt && c.deliveredAt >= b.start && c.deliveredAt < b.end);
      const totals = computeTotals(cases);
      let overhead = 0;
      if (period === "month" || period === "year") {
        // The months of this bucket that the charts cover (no salaries before
        // the lab used the system).
        const inBucket = months.filter((k) => monthStart(k) >= b.start && monthStart(k) < b.end);
        const o = await Promise.all(inBucket.map((k) => countedOverheadsForMonth(k)));
        overhead = o.reduce((s, x) => s + x.expenseTotal + x.salaryTotal, 0);
      }
      return {
        key: b.key,
        label: b.label,
        axis: b.axis,
        created: created.filter((c) => c.entryDate >= b.start && c.entryDate < b.end).length,
        cases: cases.length,
        units: cases.reduce((s, c) => s + units(c), 0),
        revenue: totals.price,
        profit: totals.profit - overhead,
        turnaround: cases.length ? cases.reduce((s, c) => s + (c.deliveredAt!.getTime() - c.entryDate.getTime()) / DAY, 0) / cases.length : 0,
      };
    })
  );
  const inWindow = delivered.filter((c) => c.deliveredAt && c.deliveredAt >= from);

  // ---- Money per month
  const money = await Promise.all(
    months.map(async (key) => {
      const cases = inWindow.filter((c) => keyOf(c.deliveredAt!) === key);
      const totals = computeTotals(cases);
      const o = await countedOverheadsForMonth(key);
      return {
        key,
        label: monthLabel(key),
        cases: cases.length,
        units: cases.reduce((s, c) => s + units(c), 0),
        revenue: totals.price,
        net: totals.profit - o.expenseTotal - o.salaryTotal,
        turnaround: cases.length ? cases.reduce((s, c) => s + (c.deliveredAt!.getTime() - c.entryDate.getTime()) / DAY, 0) / cases.length : 0,
        withDue: cases.filter((c) => c.dueDate).length,
        onTime: cases.filter(onTime).length,
      };
    })
  );

  // ---- Doctors: top by revenue over the last 3 months
  const last3 = new Set(months.slice(-3));
  const byDoctor = new Map<string, { name: string; revenue: number; cases: number; units: number }>();
  for (const c of inWindow) {
    if (!last3.has(keyOf(c.deliveredAt!))) continue;
    const row = byDoctor.get(c.doctorId) ?? { name: c.doctor.name, revenue: 0, cases: 0, units: 0 };
    row.revenue += c.totalPrice ?? 0;
    row.cases += 1;
    row.units += units(c);
    byDoctor.set(c.doctorId, row);
  }
  const topDoctors = [...byDoctor.entries()]
    .map(([id, d]) => ({ id, ...d }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  const owing = (await doctorBalances())
    .filter((d) => d.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 10);

  // Doctors sending fewer cases: last 60 days vs the 60 days before.
  const cut = now.getTime() - 60 * DAY;
  const trend = new Map<string, { name: string; recent: number; before: number }>();
  for (const c of recentEntries) {
    const row = trend.get(c.doctorId) ?? { name: c.doctor.name, recent: 0, before: 0 };
    if (c.entryDate.getTime() >= cut) row.recent += 1;
    else row.before += 1;
    trend.set(c.doctorId, row);
  }
  const dropping = [...trend.entries()]
    .map(([id, t]) => ({ id, ...t }))
    .filter((t) => t.before >= 2 && t.recent <= t.before / 2)
    .sort((a, b) => b.before - b.recent - (a.before - a.recent))
    .slice(0, 10);

  // ---- Speed
  const last3Cases = inWindow.filter((c) => last3.has(keyOf(c.deliveredAt!)));
  const avgTurnaround = last3Cases.length
    ? last3Cases.reduce((s, c) => s + (c.deliveredAt!.getTime() - c.entryDate.getTime()) / DAY, 0) / last3Cases.length
    : null;
  const due3 = last3Cases.filter((c) => c.dueDate);
  const onTimeRate = due3.length ? due3.filter(onTime).length / due3.length : null;
  // Not counted while the case is with the doctor (e.g. try-in; Lab settings).
  const { pausedStatuses } = await getLabSettings();
  // Nor cases back from the try-in still on their old due date (they need a new one).
  const overdue = open.filter(
    (c) => !pausedStatuses.includes(c.status) && c.dueDate && c.dueDate < todayStart && !(c.tryInDoneAt && c.dueDate < c.tryInDoneAt)
  );
  const overdueByStatus = [...overdue.reduce((m, c) => m.set(c.status, (m.get(c.status) ?? 0) + 1), new Map<string, number>())]
    .map(([status, count]) => ({ status, label: findStatus(statuses, status).label, count }))
    .sort((a, b) => b.count - a.count);

  // ---- Quality (last 6 months)
  const byDesigner = new Map<string, { name: string; total: number; changes: number }>();
  for (const r of reviews) {
    const designer = r.case.assignedDesigner ?? r.case.firstDesigner;
    if (!designer) continue;
    const row = byDesigner.get(designer.id) ?? { name: designer.name, total: 0, changes: 0 };
    row.total += 1;
    if (r.decision === "CHANGES_REQUESTED") row.changes += 1;
    byDesigner.set(designer.id, row);
  }
  const designerQuality = [...byDesigner.entries()]
    .map(([id, d]) => ({ id, ...d, rate: d.total ? d.changes / d.total : 0 }))
    .sort((a, b) => b.rate - a.rate || b.total - a.total);
  const problemsByStatus = [...problems.reduce((m, p) => m.set(p.status, (m.get(p.status) ?? 0) + 1), new Map<string, number>())]
    .map(([status, count]) => ({ status, label: findStatus(statuses, status).label, count }))
    .sort((a, b) => b.count - a.count);
  const openProblems = await prisma.caseProblem.count({ where: { solvedAt: null } });
  const remakes = await prisma.caseRemake.count({ where: { createdAt: { gte: monthStart(shift(current, -5)) } } });
  const reviewTotal = reviews.length;
  const changesTotal = reviews.filter((r) => r.decision === "CHANGES_REQUESTED").length;

  // ---- Team and materials, over the same window as the charts.
  const windowCases = delivered.filter((c) => c.deliveredAt && c.deliveredAt >= seriesFrom);
  type Row = { id: string; name: string; cases: number; units: number };
  const groups = new Map<string, Map<string, Row>>();
  const credit = (group: string, person: { id: string; name: string } | null | undefined, u: number, seen: Set<string>) => {
    if (!person || seen.has(`${group}:${person.id}`)) return;
    seen.add(`${group}:${person.id}`);
    const g = groups.get(group) ?? new Map<string, Row>();
    const row = g.get(person.id) ?? { id: person.id, name: person.name, cases: 0, units: 0 };
    row.cases += 1;
    row.units += u;
    g.set(person.id, row);
    groups.set(group, g);
  };
  for (const c of windowCases) {
    const u = units(c);
    const seen = new Set<string>();
    credit("Designers", c.firstDesigner, u, seen);
    credit("Designers", c.assignedDesigner, u, seen);
    credit("Ceramists", c.ceramist, u, seen);
    for (const a of c.assignments) credit(a.role.name, a.user, u, seen);
  }
  const order = (name: string) => (name === "Designers" ? 0 : name === "Ceramists" ? 1 : 2);
  const team = [...groups.entries()]
    .map(([group, rows]) => ({ group, people: [...rows.values()].sort((a, b) => b.units - a.units || b.cases - a.cases).slice(0, 5) }))
    .sort((a, b) => order(a.group) - order(b.group) || a.group.localeCompare(b.group));

  const byMaterial = new Map<string, number>();
  for (const c of windowCases) for (const m of c.materials) byMaterial.set(m.material.name, (byMaterial.get(m.material.name) ?? 0) + m.units);
  const materials = [...byMaterial.entries()].map(([name, units]) => ({ name, units })).sort((a, b) => b.units - a.units);

  // ---- Block usage (inventory), over the same window.
  const [milled, finishedBlocks] = await Promise.all([
    prisma.inventoryMovement.findMany({
      where: { kind: "USED", units: { not: null }, createdAt: { gte: seriesFrom } },
      select: { units: true, createdAt: true, itemId: true },
    }),
    prisma.inventoryBlock.findMany({
      where: { finishedAt: { gte: seriesFrom } },
      select: { unitsMilled: true, finishedAt: true, itemId: true },
    }),
  ]);
  const blockSeries = periodBuckets.map((b) => ({
    key: b.key,
    label: b.label,
    axis: b.axis,
    units: milled.filter((m) => m.createdAt >= b.start && m.createdAt < b.end).reduce((s, m) => s + (m.units ?? 0), 0),
    finished: finishedBlocks.filter((f) => f.finishedAt! >= b.start && f.finishedAt! < b.end).length,
  }));
  const itemIds = [...new Set([...milled.map((m) => m.itemId), ...finishedBlocks.map((f) => f.itemId)])];
  const blockItems = (await prisma.inventoryItem.findMany({ where: { id: { in: itemIds } } }))
    .map((item) => {
      const done = finishedBlocks.filter((f) => f.itemId === item.id);
      return {
        id: item.id,
        name: [item.name, item.colour, item.size].filter(Boolean).join(" · "),
        units: milled.filter((m) => m.itemId === item.id).reduce((s, m) => s + (m.units ?? 0), 0),
        finished: done.length,
        perBlock: done.length ? done.reduce((s, f) => s + f.unitsMilled, 0) / done.length : null,
        left: item.quantity,
      };
    })
    .sort((a, b) => b.units - a.units);
  const blocks = {
    series: blockSeries,
    items: blockItems,
    units: milled.reduce((s, m) => s + (m.units ?? 0), 0),
    finished: finishedBlocks.length,
    perBlock: finishedBlocks.length ? finishedBlocks.reduce((s, f) => s + f.unitsMilled, 0) / finishedBlocks.length : null,
  };

  // ---- Delays: due dates moved later (over the chart window), and who the
  // overdue cases are waiting on right now.
  const changes = await prisma.dueDateChange.findMany({ where: { createdAt: { gte: seriesFrom } } });
  const delayBy = new Map<string, { label: string; count: number; days: number }>();
  const delayStatus = new Map<string, number>();
  for (const d of changes) {
    const k = d.responsibleUserId ?? d.responsibleLabel;
    const row = delayBy.get(k) ?? { label: d.responsibleLabel, count: 0, days: 0 };
    row.count += 1;
    if (d.oldDue) row.days += Math.max(0, Math.round((d.newDue.getTime() - d.oldDue.getTime()) / DAY));
    delayBy.set(k, row);
    delayStatus.set(d.status, (delayStatus.get(d.status) ?? 0) + 1);
  }
  const overdueCases = await prisma.case.findMany({
    where: { id: { in: overdue.map((c) => c.id) } },
    include: {
      firstDesigner: { select: { id: true, name: true } },
      assignedDesigner: { select: { id: true, name: true } },
      ceramist: { select: { id: true, name: true } },
      assignments: { include: { user: { select: { id: true, name: true } }, role: { select: { key: true, name: true } } } },
    },
  });
  const waiting = new Map<string, { label: string; count: number }>();
  for (const c of overdueCases) {
    const who = responsibleFor(c, c.status, findStatus(statuses, c.status).label);
    const k = who?.id ?? "LAB";
    const row = waiting.get(k) ?? { label: who?.name ?? "The lab (e.g. waiting for review)", count: 0 };
    row.count += 1;
    waiting.set(k, row);
  }
  const delays = {
    total: changes.length,
    byPerson: [...delayBy.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.count - a.count || b.days - a.days),
    byStatus: [...delayStatus.entries()]
      .map(([status, count]) => ({ status, label: findStatus(statuses, status).label, count }))
      .sort((a, b) => b.count - a.count),
    waitingOn: [...waiting.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.count - a.count),
  };

  return {
    period,
    series,
    delays,
    blocks,
    team,
    materials,
    windowLabel: `${formatDate(seriesFrom)} to now`,
    months: money,
    thisMonth: money[money.length - 1],
    lastMonth: money[money.length - 2] ?? { ...money[money.length - 1], revenue: 0, net: 0, cases: 0, units: 0 },
    topDoctors,
    owing,
    dropping,
    avgTurnaround,
    onTimeRate,
    dueCount: due3.length,
    overdueCount: overdue.length,
    overdueByStatus,
    designerQuality,
    problemsByStatus,
    openProblems,
    remakes,
    reviewTotal,
    changesTotal,
    periodStart: monthLabel(months[0]),
  };
}

