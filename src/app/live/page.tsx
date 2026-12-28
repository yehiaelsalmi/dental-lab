import { prisma } from "@/lib/prisma";
import { caseVisibilityWhere, requirePermission } from "@/lib/access";
import { getLabSettings } from "@/lib/labSettings";
import { STATUS_COLORS, findStatus, getAllStatuses } from "@/lib/statuses";
import { LabMark } from "@/components/LabMark";
import { LiveRefresh, LiveClock, AutoScroll } from "./LiveClient";

// The lab TV: cases due today and tomorrow (and overdue ones), big and dark,
// refreshing itself. Opens full screen over the app (no sidebar).
export const dynamic = "force-dynamic";

function labDay(offset = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

type LiveCase = {
  id: string;
  patientName: string;
  doctor: string;
  units: number;
  status: string;
  due: string;
};

export default async function LivePage() {
  const access = await requirePermission("page.live");
  const [lab, statuses] = await Promise.all([getLabSettings(), getAllStatuses()]);
  const today = labDay(0);
  const tomorrow = labDay(1);
  const rows = await prisma.case.findMany({
    where: {
      AND: [caseVisibilityWhere(access)],
      status: { not: "DELIVERED" },
      dueDate: { not: null, lt: new Date(`${labDay(2)}T00:00:00Z`) },
    },
    include: { doctor: { select: { name: true } } },
    orderBy: [{ dueDate: "asc" }, { patientName: "asc" }],
  });
  // Cases with the doctor or on hold (Lab settings) aren't waiting on the lab.
  const cases: LiveCase[] = rows
    .filter((c) => !lab.pausedStatuses.includes(c.status))
    .map((c) => ({
      id: c.id,
      patientName: c.patientName,
      doctor: c.doctor.name,
      units: (c.unitsUpper ?? 0) + (c.unitsLower ?? 0),
      status: c.status,
      due: c.dueDate!.toISOString().slice(0, 10),
    }));
  const overdue = cases.filter((c) => c.due < today);
  const dueToday = cases.filter((c) => c.due === today);
  const dueTomorrow = cases.filter((c) => c.due === tomorrow);

  const columns = [
    ...(overdue.length ? [{ key: "overdue", title: "Overdue", cases: overdue, tone: "rose" as const }] : []),
    { key: "today", title: "Delivery today", cases: dueToday, tone: "emerald" as const },
    { key: "tomorrow", title: "Delivery tomorrow", cases: dueTomorrow, tone: "sky" as const },
  ];
  const TONES = {
    rose: { panel: "from-rose-950/80 to-rose-900/40 ring-rose-500/30", title: "text-rose-300" },
    emerald: { panel: "from-emerald-950/80 to-emerald-900/40 ring-emerald-500/30", title: "text-emerald-300" },
    sky: { panel: "from-sky-950/80 to-blue-900/40 ring-sky-500/30", title: "text-sky-300" },
  };

  return (
    <div className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-[#070f17] p-[2vh] text-white">
      <LiveRefresh seconds={30} />
      <header className="mb-[2vh] flex items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <LabMark lab={lab} size={56} />
          <div>
            <h1 className="text-[3.2vh] font-bold uppercase tracking-wide">{lab.name}</h1>
            <p className="text-[1.8vh] text-slate-400">Live delivery board</p>
          </div>
        </div>
        <LiveClock />
      </header>

      <main className={`grid min-h-0 flex-1 gap-[1.5vw] ${columns.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {columns.map((col) => (
          <section key={col.key} className={`flex min-h-0 flex-col rounded-2xl bg-gradient-to-b p-[2vh] ring-1 ${TONES[col.tone].panel}`}>
            <div className="mb-[1.5vh] flex items-baseline justify-between border-b border-white/10 pb-[1.5vh]">
              <h2 className={`text-[2.6vh] font-bold uppercase tracking-wide ${TONES[col.tone].title}`}>{col.title}</h2>
              <p className="text-[4.5vh] font-bold leading-none tabular-nums">
                {col.cases.length}
                <span className="ml-2 text-[2vh] font-medium text-slate-400">case{col.cases.length === 1 ? "" : "s"}</span>
              </p>
            </div>
            {col.cases.length === 0 ? (
              <p className="m-auto text-[2.4vh] text-slate-500">No cases</p>
            ) : (
              <AutoScroll>
                <ul className="flex flex-col gap-[1.2vh]">
                  {col.cases.map((c) => {
                    const info = findStatus(statuses, c.status);
                    return (
                      <li key={c.id} className="flex items-center justify-between gap-4 rounded-xl bg-white/[0.06] px-[1.2vw] py-[1.4vh]">
                        <div className="min-w-0">
                          <p className="truncate text-[2.6vh] font-semibold">{c.patientName}</p>
                          <p className="truncate text-[1.8vh] text-slate-400">
                            {c.doctor}
                            {c.units ? ` · ${c.units} unit${c.units === 1 ? "" : "s"}` : ""}
                            {col.key === "overdue" ? ` · due ${c.due.split("-").reverse().join("/")}` : ""}
                          </p>
                        </div>
                        <span className="flex shrink-0 items-center gap-2 rounded-full bg-white/10 px-[0.9vw] py-[0.6vh] text-[1.8vh] font-medium">
                          <span className={`h-[1.1vh] w-[1.1vh] rounded-full ${STATUS_COLORS[info.color].dot}`} />
                          {info.label}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </AutoScroll>
            )}
          </section>
        ))}
      </main>
    </div>
  );
}
