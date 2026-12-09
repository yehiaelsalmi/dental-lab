import type { CaseStatus } from "@/lib/constants";
import { activeDesignerId } from "@/lib/caseFlow";

// Defaults; the Lab Leader can change both on Lab Settings.
// pausedStatuses: while a case is in one of these (e.g. at the doctor for a
// try-in) its due date doesn't count: it's not overdue or due soon.
export const DEFAULT_PAUSED_STATUSES = ["TRY_IN"];
export const DEFAULT_ALERT_OPTIONS: AlertOptions = { staleDays: 2, dueSoonDays: 1, pausedStatuses: DEFAULT_PAUSED_STATUSES };
export type AlertOptions = { staleDays: number; dueSoonDays: number; pausedStatuses: string[] };

// Overdue: not delivered, not paused, and the due day is before today.
export function isOverdue(
  c: { status: string; dueDate: Date | null; deliveredAt?: Date | null },
  pausedStatuses: string[],
  now: Date = new Date()
): boolean {
  if (!c.dueDate || c.status === "DELIVERED" || c.status === "COMPLETED" || pausedStatuses.includes(c.status)) return false;
  return c.dueDate.toISOString().slice(0, 10) < new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(now);
}

const LAB_TIME_ZONE = "Africa/Cairo";
const FINISHED: CaseStatus[] = ["COMPLETED", "DELIVERED"];
const WAITING_ON_DESIGNER: CaseStatus[] = [
  "READY_FOR_DESIGN",
  "IN_DESIGN",
  "CHANGES_REQUESTED",
  "REDESIGN",
];
const DAY_MS = 24 * 60 * 60 * 1000;

export type CaseAlert = { label: string };

// "YYYY-MM-DD" for a moment as seen on the lab's wall clock.
function labDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: LAB_TIME_ZONE }).format(
    date,
  );
}

function addDays(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Why a case needs attention, or null if it doesn't. Due dates are stored as
// midnight UTC of the chosen day, so their ISO date is the day itself.
export function getCaseAlert(
  c: {
    status: string;
    dueDate: Date | null;
    assignedDesignerId: string | null;
    firstDesignerId: string | null;
    ibarDesignerId: string | null;
    ibarDoneAt: Date | null;
    updatedAt: Date;
    tryInDoneAt?: Date | null;
    shade?: string | null;
  },
  now: Date = new Date(),
  options: AlertOptions = DEFAULT_ALERT_OPTIONS,
): CaseAlert | null {
  const status = c.status as CaseStatus;
  if (FINISHED.includes(status)) return null;

  if (c.dueDate && !options.pausedStatuses.includes(c.status)) {
    const today = labDateKey(now);
    // Back from the try-in but still on the due date from before it.
    if (c.tryInDoneAt && c.dueDate.toISOString().slice(0, 10) < labDateKey(c.tryInDoneAt) && c.dueDate.toISOString().slice(0, 10) < today) {
      return { label: "Needs a new due date" };
    }
    const due = c.dueDate.toISOString().slice(0, 10);
    if (due < today) return { label: "Overdue" };
    if (due === today) return { label: "Due today" };
    for (let d = 1; d <= options.dueSoonDays; d++) {
      if (due === addDays(today, d)) {
        return { label: d === 1 ? "Due tomorrow" : `Due in ${d} days` };
      }
    }
  }

  // Every case needs its shade.
  if ("shade" in c && !c.shade?.trim()) return { label: "No shade" };

  if (activeDesignerId(c) && WAITING_ON_DESIGNER.includes(status)) {
    const idleDays = Math.floor(
      (now.getTime() - c.updatedAt.getTime()) / DAY_MS,
    );
    if (idleDays >= options.staleDays)
      return { label: `No progress for ${idleDays} days` };
  }

  return null;
}
