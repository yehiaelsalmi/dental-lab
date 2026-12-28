import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { can, caseVisibilityWhere, getAccess } from "@/lib/access";
import { getLabSettings } from "@/lib/labSettings";
import { getSetting } from "@/lib/settings";
import { LIVE_KEY_SETTING } from "@/lib/liveKey";
import { findStatus, getAllStatuses } from "@/lib/statuses";

// The lab TV: cases overdue, due today and due tomorrow, big and dark.
//
// Built to work on old TV browsers (an LG TV runs Chrome 87): plain CSS in
// this page (the app's stylesheet uses newer CSS those browsers drop), no
// scripts needed (a meta refresh reloads it, long lists scroll with a CSS
// animation). The TV can open it with the secret link from Lab settings
// (?key=...), so nobody has to sign in on the TV.
export const dynamic = "force-dynamic";

const REFRESH_SECONDS = 30;
const SCROLL_FROM = 7; // more cases than this in a column: it scrolls

const DOT: Record<string, string> = {
  slate: "#94a3b8",
  sky: "#38bdf8",
  amber: "#fbbf24",
  teal: "#2dd4bf",
  violet: "#a78bfa",
  rose: "#fb7185",
  orange: "#fb923c",
  pink: "#f472b6",
  emerald: "#34d399",
  fuchsia: "#e879f9",
  lime: "#a3e635",
  cyan: "#22d3ee",
  indigo: "#818cf8",
};

function labDay(offset = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

const CSS = `
.lv{position:fixed;top:0;left:0;right:0;bottom:0;z-index:1000;background:#070f17;color:#fff;
  font-family:Arial,Helvetica,sans-serif;padding:2vh 1.5vw;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden}
.lv *{box-sizing:border-box;margin:0;padding:0}
.lv-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:2vh}
.lv-brand{display:flex;align-items:center}
.lv-logo{width:6vh;height:6vh;border-radius:1vh;background:#fff;margin-right:1.2vw;object-fit:contain}
.lv-logo-fallback{width:6vh;height:6vh;border-radius:1vh;background:#0f766e;margin-right:1.2vw}
.lv-name{font-size:3.4vh;font-weight:bold;text-transform:uppercase;letter-spacing:.05em}
.lv-sub{font-size:1.9vh;color:#94a3b8;margin-top:.4vh}
.lv-clock{text-align:right}
.lv-time{font-size:4.4vh;font-weight:bold}
.lv-date{font-size:1.9vh;color:#94a3b8;margin-top:.4vh}
.lv-cols{flex:1;display:flex;min-height:0}
.lv-col{flex:1 1 0;min-width:0;display:flex;flex-direction:column;min-height:0;border-radius:2vh;padding:2vh 1.2vw;margin-right:1.2vw}
.lv-col:last-child{margin-right:0}
.lv-overdue{background:linear-gradient(#3b0a14,#2a0a12);border:1px solid #7f1d2d}
.lv-today{background:linear-gradient(#052e24,#06231d);border:1px solid #065f46}
.lv-tomorrow{background:linear-gradient(#0b2545,#0a1d36);border:1px solid #1e3a8a}
.lv-colhead{display:flex;flex-shrink:0;justify-content:space-between;align-items:flex-end;border-bottom:1px solid rgba(255,255,255,.12);padding-bottom:1.5vh;margin-bottom:1.5vh}
.lv-title{font-size:2.8vh;font-weight:bold;text-transform:uppercase;letter-spacing:.04em}
.lv-overdue .lv-title{color:#fda4af}.lv-today .lv-title{color:#6ee7b7}.lv-tomorrow .lv-title{color:#7dd3fc}
.lv-count{font-size:5vh;font-weight:bold;line-height:1}
.lv-count small{font-size:2vh;color:#94a3b8;font-weight:normal;margin-left:.5vw}
.lv-list{flex:1;min-height:0;overflow:hidden}
.lv-empty{color:#64748b;font-size:2.6vh;text-align:center;margin-top:10vh}
.lv-card{display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,.07);border-radius:1.3vh;padding:1.4vh 1vw;margin-bottom:1.2vh}
.lv-who{min-width:0;flex:1;margin-right:1vw}
.lv-patient{font-size:2.8vh;font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lv-doctor{font-size:1.9vh;color:#94a3b8;margin-top:.4vh;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lv-status{flex-shrink:0;display:flex;align-items:center;background:rgba(255,255,255,.12);border-radius:3vh;padding:.7vh .9vw;font-size:1.9vh;font-weight:bold;white-space:nowrap}
.lv-dot{width:1.2vh;height:1.2vh;border-radius:50%;margin-right:.6vw;display:inline-block}
@keyframes lvscroll{from{transform:translateY(0)}to{transform:translateY(-50%)}}
.lv-scroll{animation-name:lvscroll;animation-timing-function:linear;animation-iteration-count:infinite}
`;

type LiveCase = { id: string; patientName: string; doctor: string; units: number; status: string; due: string };

export default async function LivePage({ searchParams }: { searchParams: Promise<{ key?: string }> }) {
  const { key } = await searchParams;
  const savedKey = await getSetting(LIVE_KEY_SETTING);
  const byKey = !!key && !!savedKey && key === savedKey;
  let visibility = {};
  if (!byKey) {
    const access = await getAccess();
    if (!access) redirect("/login?next=/live");
    if (!can(access, "page.live")) redirect("/cases?error=forbidden");
    visibility = caseVisibilityWhere(access);
  }

  const [lab, statuses] = await Promise.all([getLabSettings(), getAllStatuses()]);
  const today = labDay(0);
  const tomorrow = labDay(1);
  const rows = await prisma.case.findMany({
    where: {
      AND: [visibility],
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
  const columns = [
    ...(overdue.length ? [{ key: "overdue", title: "Overdue", cases: overdue }] : []),
    { key: "today", title: "Delivery today", cases: cases.filter((c) => c.due === today) },
    { key: "tomorrow", title: "Delivery tomorrow", cases: cases.filter((c) => c.due === tomorrow) },
  ];

  const now = new Date();
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" });
  const date = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" });

  const card = (c: LiveCase, col: string, k: string) => {
    const info = findStatus(statuses, c.status);
    return (
      <div key={k} className="lv-card">
        <div className="lv-who">
          <p className="lv-patient">{c.patientName}</p>
          <p className="lv-doctor">
            {c.doctor}
            {c.units ? ` · ${c.units} unit${c.units === 1 ? "" : "s"}` : ""}
            {col === "overdue" ? ` · due ${c.due.split("-").reverse().join("/")}` : ""}
          </p>
        </div>
        <span className="lv-status">
          <span className="lv-dot" style={{ background: DOT[info.color] ?? DOT.slate }} />
          {info.label}
        </span>
      </div>
    );
  };

  return (
    <div className="lv">
      {/* Works without scripts: the browser reloads the page itself. */}
      <meta httpEquiv="refresh" content={String(REFRESH_SECONDS)} />
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="lv-head">
        <div className="lv-brand">
          {lab.logoDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={lab.logoDataUrl} alt="" className="lv-logo" />
          ) : (
            <div className="lv-logo-fallback" />
          )}
          <div>
            <p className="lv-name">{lab.name}</p>
            <p className="lv-sub">Live delivery board</p>
          </div>
        </div>
        <div className="lv-clock">
          <p className="lv-time">{time}</p>
          <p className="lv-date">{date}</p>
        </div>
      </div>
      <div className="lv-cols">
        {columns.map((col) => {
          const scroll = col.cases.length > SCROLL_FROM;
          return (
            <div key={col.key} className={`lv-col lv-${col.key}`}>
              <div className="lv-colhead">
                <p className="lv-title">{col.title}</p>
                <p className="lv-count">
                  {col.cases.length}
                  <small>case{col.cases.length === 1 ? "" : "s"}</small>
                </p>
              </div>
              <div className="lv-list">
                {col.cases.length === 0 ? (
                  <p className="lv-empty">No cases</p>
                ) : scroll ? (
                  // The list twice, moved up by half, loops seamlessly.
                  <div className="lv-scroll" style={{ animationDuration: `${col.cases.length * 3}s` }}>
                    {col.cases.map((c) => card(c, col.key, `a-${c.id}`))}
                    {col.cases.map((c) => card(c, col.key, `b-${c.id}`))}
                  </div>
                ) : (
                  col.cases.map((c) => card(c, col.key, c.id))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
