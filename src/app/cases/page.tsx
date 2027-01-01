import Link from "next/link";
import { Plus, Inbox, Search, X, TriangleAlert, Layers, Palette, Tv } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { can, caseVisibilityWhere, requireAccess } from "@/lib/access";
import {
} from "@/lib/constants";
import { StatusBadge } from "@/components/StatusBadge";
import { STATUS_COLORS, findStatus, getStatuses } from "@/lib/statuses";
import { AutoSubmitSelect } from "@/components/AutoSubmitSelect";
import { getCaseAlert } from "@/lib/caseAlerts";
import { responsibleFor } from "@/lib/delays";
import { getLabSettings } from "@/lib/labSettings";
import { isBeforeIbar } from "@/lib/caseFlow";

import { formatDate } from "@/lib/dates";
import { caseCardLabels, hiddenCaseCards } from "@/lib/caseCards";
const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "due", label: "Due date (soonest)" },
  { value: "patient", label: "Patient name (A-Z)" },
  { value: "doctor", label: "Doctor name (A-Z)" },
] as const;
type SortKey = (typeof SORT_OPTIONS)[number]["value"];
const DEFAULT_SORT: SortKey = "newest";

export default async function CasesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; sort?: string; error?: string; ceramist?: string; arch?: string; material?: string; shade?: string }>;
}) {
  const { status: statusParam, q, sort: sortParam, error, ceramist: ceramistParam, arch, material: materialParam, shade: shadeParam } = await searchParams;
  // Only active cases with no shade filled in.
  const noShadeOnly = shadeParam === "none";
  // Only cases ticked "Full arch" on the case form.
  const fullArchOnly = arch === "full";
  const query = (q ?? "").trim();
  const sort: SortKey = SORT_OPTIONS.some((o) => o.value === sortParam)
    ? (sortParam as SortKey)
    : DEFAULT_SORT;
  const access = await requireAccess();
  const { caseScope, visibleStatuses } = access.role;
  const allStatuses = await getStatuses();
  const activeStatus = allStatuses.some((s) => s.key === statusParam) ? statusParam! : null;
  // Without a status: "Active" (not delivered) by default, or "All".
  const [hiddenCards, cardLabels] = await Promise.all([hiddenCaseCards(), caseCardLabels()]);
  // With the Active card hidden, the page opens on every case instead.
  const defaultAll = hiddenCards.has("ACTIVE");
  const showAll = statusParam === "ALL" || (!activeStatus && defaultAll);
  // Status counters only for the statuses this role can see.
  const shownStatuses = allStatuses
    .filter((s) => visibleStatuses.length === 0 || visibleStatuses.includes(s.key))
    .map((s) => s.key);

  const cases = await prisma.case.findMany({
    where: caseVisibilityWhere(access),
    include: {
      assignedDesigner: true,
      firstDesigner: true,
      doctor: true,
      ceramist: { select: { id: true, name: true } },
      problems: { where: { solvedAt: null }, select: { id: true } },
      _count: { select: { remakes: true } },
      assignments: { include: { user: { select: { id: true, name: true } }, role: { select: { key: true, name: true } } } },
      materials: { orderBy: { createdAt: "asc" }, select: { units: true, materialId: true, material: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });


  // Matches anywhere in the patient or doctor name, ignoring case.
  const needle = query.toLowerCase();
  // Materials used on the cases this person can see, for the filter.
  const materialOptions = [
    ...new Map(cases.flatMap((c) => c.materials.map((m) => [m.materialId, m.material.name] as const))),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const materialFilter = materialOptions.some(([id]) => id === materialParam) ? materialParam! : "";
  const missingShade = (c: (typeof cases)[number]) => !c.shade?.trim() && c.status !== "DELIVERED" && c.status !== "COMPLETED";
  const matchingCases = cases.filter(
    (c) =>
      (!needle || c.patientName.toLowerCase().includes(needle) || c.doctor.name.toLowerCase().includes(needle)) &&
      (!fullArchOnly || c.fullArch) &&
      (!materialFilter || c.materials.some((m) => m.materialId === materialFilter)) &&
      (!noShadeOnly || missingShade(c))
  );
  const noShadeCount = cases.filter(missingShade).length;

  const counts: Record<string, number> = Object.fromEntries(
    allStatuses.map((s) => [s.key, matchingCases.filter((c) => c.status === s.key).length]),
  );

  const activeCount = matchingCases.filter((c) => c.status !== "DELIVERED").length;
  // In Stain & Glaze each case shows its ceramist and can be filtered by one.
  const showCeramist = activeStatus === "STAIN_AND_GLAZE";
  const ceramistOptions = showCeramist
    ? [
        ...new Map(
          matchingCases
            .filter((c) => c.status === activeStatus && c.ceramist)
            .map((c) => [c.ceramist!.id, c.ceramist!.name] as const)
        ),
      ].sort((a, b) => a[1].localeCompare(b[1]))
    : [];
  const ceramistFilter = showCeramist ? (ceramistParam ?? "") : "";
  const filteredCases = activeStatus
    ? matchingCases.filter(
        (c) =>
          c.status === activeStatus &&
          (!ceramistFilter ||
            (ceramistFilter === "none" ? !c.ceramist : c.ceramist?.id === ceramistFilter))
      )
    : showAll
      ? matchingCases
      : matchingCases.filter((c) => c.status !== "DELIVERED");

  // Printing: what has to be printed across the cases waiting for it.
  const printing =
    activeStatus === "PRINTING"
      ? {
          units: filteredCases.reduce((s, c) => s + (c.unitsUpper ?? 0) + (c.unitsLower ?? 0), 0),
          upper: filteredCases.filter((c) => (c.unitsUpper ?? 0) > 0).length,
          lower: filteredCases.filter((c) => (c.unitsLower ?? 0) > 0).length,
        }
      : null;

  // `cases` is already newest first. Cases without a due date go last.
  const byName = (a: string, b: string) =>
    a.localeCompare(b, undefined, { sensitivity: "base" });
  const sortedCases = [...filteredCases];
  if (sort === "oldest") sortedCases.reverse();
  if (sort === "due") {
    sortedCases.sort((a, b) => {
      if (!a.dueDate || !b.dueDate) return a.dueDate ? -1 : b.dueDate ? 1 : 0;
      return a.dueDate.getTime() - b.dueDate.getTime();
    });
  }
  if (sort === "patient")
    sortedCases.sort((a, b) => byName(a.patientName, b.patientName));
  if (sort === "doctor")
    sortedCases.sort((a, b) => byName(a.doctor.name, b.doctor.name));

  // Cases due by tomorrow or stuck with a designer go on top, in red; each
  // group keeps the chosen sort order.
  const now = new Date();
  const { staleDays, dueSoonDays, pausedStatuses } = await getLabSettings();
  const alerts = new Map(
    sortedCases.map((c) => [c.id, getCaseAlert(c, now, { staleDays, dueSoonDays, pausedStatuses })]),
  );
  // Urgent ones (due dates, no progress) go on top; "No shade" is only marked
  // and keeps its place in the chosen order.
  // Overdue: which status it's stuck in and who it's waiting on.
  const stuckText = (c: (typeof cases)[number]) => {
    const info = findStatus(allStatuses, c.status);
    const who = responsibleFor(c, c.status, info.label);
    return `in ${info.label} · ${who ? `waiting on ${who.name}` : "waiting on the lab"}`;
  };
  const urgent = (id: string) => {
    const label = alerts.get(id)?.label;
    return !!label && label !== "No shade";
  };
  const visibleCases = [...sortedCases.filter((c) => urgent(c.id)), ...sortedCases.filter((c) => !urgent(c.id))];
  const alertCount = visibleCases.filter((c) => alerts.get(c.id)).length;

  const currentView = activeStatus ?? (statusParam === "ALL" ? "ALL" : null);
  const withParams = (params: { status?: string | null; q?: string; fullArch?: boolean; noShade?: boolean }) => {
    const search = new URLSearchParams();
    if (params.status) search.set("status", params.status);
    if (params.q) search.set("q", params.q);
    if (sort !== DEFAULT_SORT) search.set("sort", sort);
    if (params.fullArch ?? fullArchOnly) search.set("arch", "full");
    if (materialFilter) search.set("material", materialFilter);
    if (params.noShade ?? noShadeOnly) search.set("shade", "none");
    const qs = search.toString();
    return qs ? `/cases?${qs}` : "/cases";
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Cases</h1>
          <p className="mt-1 text-sm text-slate-500">
            {caseScope === "OWN"
              ? "Cases assigned to you"
              : caseScope === "PHOTOGRAMMETRY"
                ? "Cases that need photogrammetry"
                : visibleStatuses.length > 0
                  ? "Cases in your stages"
                  : "All lab cases"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {can(access, "page.live") && (
          <a
            href="/live"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
          >
            <Tv size={16} className="text-rose-600" />
            Live screen
          </a>
        )}
        {can(access, "case.create") && (
          <Link
            href="/cases/new"
            className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-hover"
          >
            <Plus size={16} />
            New Case
          </Link>
        )}
        </div>
      </div>

      {error === "forbidden" && (
        <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Your role doesn&apos;t have access to that page. Ask a Lab Leader if you need it.
        </p>
      )}

      <form action="/cases" className="mb-4 flex flex-col gap-2 sm:flex-row">
        {currentView && <input type="hidden" name="status" value={currentView} />}
        {fullArchOnly && <input type="hidden" name="arch" value="full" />}
        {noShadeOnly && <input type="hidden" name="shade" value="none" />}
        <div className="flex flex-1 gap-2">
          <div className="relative flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              name="q"
              defaultValue={query}
              placeholder="Search by patient or doctor name"
              className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800"
          >
            Search
          </button>
          {query && (
            <Link
              href={withParams({ status: currentView })}
              aria-label="Clear search"
              className="flex items-center rounded-lg border border-slate-300 bg-white px-3 text-slate-500 hover:bg-slate-50"
            >
              <X size={16} />
            </Link>
          )}
        </div>
        {showCeramist && (
          <AutoSubmitSelect
            name="ceramist"
            label="Filter by ceramist"
            defaultValue={ceramistFilter}
            options={[
              { value: "", label: "All ceramists" },
              ...ceramistOptions.map(([id, name]) => ({ value: id, label: name })),
              { value: "none", label: "No ceramist yet" },
            ]}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        )}
        {materialOptions.length > 0 && (
          <AutoSubmitSelect
            name="material"
            label="Filter by material"
            defaultValue={materialFilter}
            options={[{ value: "", label: "All materials" }, ...materialOptions.map(([id, name]) => ({ value: id, label: name }))]}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        )}
        <AutoSubmitSelect
          name="sort"
          label="Sort cases"
          defaultValue={sort}
          options={[...SORT_OPTIONS]}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
      </form>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link
          href={withParams({ status: currentView, q: query, fullArch: !fullArchOnly })}
          aria-pressed={fullArchOnly}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
            fullArchOnly
              ? "border-amber-500 bg-amber-50 text-amber-800"
              : "border-slate-300 bg-white text-slate-600 hover:border-amber-400 hover:text-slate-900"
          }`}
        >
          <Layers size={15} className={fullArchOnly ? "text-amber-600" : "text-slate-400"} />
          Full arch only
          {fullArchOnly && <X size={14} className="text-amber-700" />}
        </Link>
        {(noShadeCount > 0 || noShadeOnly) && (
          <Link
            href={withParams({ status: currentView, q: query, noShade: !noShadeOnly })}
            aria-pressed={noShadeOnly}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
              noShadeOnly
                ? "border-rose-500 bg-rose-50 text-rose-800"
                : "border-slate-300 bg-white text-slate-600 hover:border-rose-400 hover:text-slate-900"
            }`}
          >
            <Palette size={15} className={noShadeOnly ? "text-rose-600" : "text-slate-400"} />
            No shade
            <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-rose-700">{noShadeCount}</span>
            {noShadeOnly && <X size={14} className="text-rose-700" />}
          </Link>
        )}
      </div>

      <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
        {!hiddenCards.has("ACTIVE") && (
          <CountChip
            href={withParams({ status: null, q: query })}
            active={!currentView}
            count={activeCount}
            label={cardLabels.ACTIVE}
            strong
          />
        )}
        {shownStatuses.map((status) => {
          const info = findStatus(allStatuses, status);
          const active = status === activeStatus;
          return (
            <CountChip
              key={status}
              href={withParams({ status: active ? null : status, q: query })}
              active={active}
              count={counts[status]}
              label={info.label}
              dot={STATUS_COLORS[info.color].dot}
            />
          );
        })}
        {!hiddenCards.has("ALL") && (
          <CountChip
            href={withParams({ status: defaultAll ? null : "ALL", q: query })}
            active={showAll}
            count={matchingCases.length}
            label={cardLabels.ALL}
          />
        )}
      </div>

      {printing && (
        <div className="mb-4 grid grid-cols-2 gap-3 rounded-xl border border-cyan-200 bg-cyan-50/60 p-4 text-sm sm:grid-cols-4">
          <PrintStat label="Cases to print" value={filteredCases.length} />
          <PrintStat label="Total units" value={printing.units} />
          <PrintStat label="Upper models" value={printing.upper} />
          <PrintStat label="Lower models" value={printing.lower} />
        </div>
      )}

      <p className="mb-4 text-sm text-slate-500">
        {activeStatus || query || (showAll && !defaultAll) ? (
          <>
            Showing {visibleCases.length} case
            {visibleCases.length === 1 ? "" : "s"}
            {query && (
              <>
                {" "}
                matching{" "}
                <span className="font-medium text-slate-900">
                  &quot;{query}&quot;
                </span>
              </>
            )}
            {showAll && " (all cases, delivered included)"}
            {!activeStatus && !showAll && " that aren't delivered"}
            {activeStatus && (
              <>
                {" "}
                in{" "}
                <span className="font-medium text-slate-900">
                  {findStatus(allStatuses, activeStatus).label}
                </span>
              </>
            )}
            .{" "}
            <Link
              href="/cases"
              className="font-medium text-brand hover:text-brand-hover"
            >
              {defaultAll ? "Show all" : "Back to active cases"}
            </Link>
          </>
        ) : (
          defaultAll
            ? `Showing all ${visibleCases.length} case${visibleCases.length === 1 ? "" : "s"}. Click a status to see only the cases in it.`
            : `Showing the ${visibleCases.length} active case${visibleCases.length === 1 ? "" : "s"} (not delivered). Click a status to see only the cases in it.`
        )}
      </p>

      {alertCount > 0 && (
        <p className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200/70 bg-white px-3 py-2.5 text-sm text-rose-700 shadow-[inset_3px_0_0_0_#f43f5e]">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" />
          <span>
            {alertCount} case{alertCount === 1 ? " needs" : "s need"} attention:{" "}
            {dueSoonDays === 0
              ? "due today or overdue"
              : dueSoonDays === 1
                ? "due by tomorrow"
                : `due within ${dueSoonDays} days`}
            , no progress from the designer for {staleDays}+ days, or no shade. They&apos;re shown first,
            in red.
          </span>
        </p>
      )}

      <ul className="flex flex-col gap-3 sm:hidden">
        {visibleCases.map((c) => {
          const alert = alerts.get(c.id);
          return (
            <li key={c.id}>
              <Link
                href={`/cases/${c.id}`}
                className={`block rounded-xl border p-4 ${
                  alert
                    ? "border-rose-200 bg-white shadow-[inset_3px_0_0_0_#f43f5e] active:bg-rose-50"
                    : "border-slate-200 bg-white active:bg-slate-50"
                }`}
              >
                {alert && (
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-rose-700">
                    <TriangleAlert size={13} />
                    {alert.label}
                    {alert.label === "Overdue" && <span className="font-normal"> · {stuckText(c)}</span>}
                  </p>
                )}
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 break-words font-medium text-slate-900">
                    {c.patientName}
                  </p>
                  <StatusBadge status={c.status} />
                </div>
                <p className="mt-1 text-sm text-slate-500">{c.doctor.name}</p>
                {(materialNames(c) || totalUnits(c) > 0) && (
                  <p className="mt-0.5 text-sm text-slate-600">
                    {materialNames(c)}
                    {materialNames(c) && totalUnits(c) > 0 ? " · " : ""}
                    {totalUnits(c) > 0 ? `${totalUnits(c)} unit${totalUnits(c) === 1 ? "" : "s"}` : ""}
                  </p>
                )}
              {c.needsPhotogrammetry && <PhotogrammetryTag done={!!c.photogrammetryDoneAt} />}
              {c.problems.length > 0 && <ProblemTag count={c.problems.length} />}
              {c.fullArch && <FullArchTag />}
                    {c._count.remakes > 0 && <RemakeTag count={c._count.remakes} />}
                <p className="mt-2 text-xs text-slate-400">
                  {showCeramist ? `Ceramist: ${c.ceramist?.name ?? "none yet"}` : (isBeforeIbar(c) ? c.firstDesigner : c.assignedDesigner)?.name ?? "Unassigned"}
                  {c.dueDate
                    ? ` - Due ${formatDate(c.dueDate)}`
                    : ""}
                </p>
              </Link>
            </li>
          );
        })}
        {visibleCases.length === 0 && (
          <li className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-400">
            {query
              ? "No cases match your search."
              : activeStatus
                ? "No cases in this status."
                : "No cases yet."}
          </li>
        )}
      </ul>

      <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white sm:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-5 py-3 font-medium">Patient</th>
              <th className="px-5 py-3 font-medium">Doctor</th>
              <th className="px-5 py-3 font-medium">Material</th>
              <th className="px-5 py-3 text-right font-medium">Units</th>
              <th className="px-5 py-3 font-medium">{showCeramist ? "Ceramist" : "Designer"}</th>
              <th className="px-5 py-3 font-medium">Due</th>
              <th className="px-5 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleCases.map((c) => {
              const alert = alerts.get(c.id);
              return (
                <tr
                  key={c.id}
                  className={`transition-colors ${
                    alert
                      ? "bg-rose-50/50 shadow-[inset_3px_0_0_0_#f43f5e] hover:bg-rose-50"
                      : "hover:bg-slate-50"
                  }`}
                >
                  <td className="px-5 py-4">
                    <Link
                      href={`/cases/${c.id}`}
                      className="font-medium text-slate-900 hover:text-brand"
                    >
                      {c.patientName}
                    </Link>
                    {alert && (
                      <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-rose-700">
                        <TriangleAlert size={12} />
                        {alert.label}
                      </p>
                    )}
                    {alert?.label === "Overdue" && (
                      <p className="mt-0.5 text-xs text-rose-600">{stuckText(c)}</p>
                    )}
                    {c.problems.length > 0 && <ProblemTag count={c.problems.length} />}
                    {c.fullArch && <FullArchTag />}
                    {c._count.remakes > 0 && <RemakeTag count={c._count.remakes} />}
                  </td>
                  <td className="px-5 py-4 text-slate-500">
                  {c.doctor.name}
                  {c.needsPhotogrammetry && (
                    <PhotogrammetryTag done={!!c.photogrammetryDoneAt} />
                  )}
                </td>
                  <td className="px-5 py-4 text-slate-600">{materialNames(c) || <span className="text-slate-300">-</span>}</td>
                  <td className="whitespace-nowrap px-5 py-4 text-right">
                    <UnitsCell upper={c.unitsUpper} lower={c.unitsLower} />
                  </td>
                  <td className="px-5 py-4 text-slate-500">
                    {(showCeramist ? c.ceramist : isBeforeIbar(c) ? c.firstDesigner : c.assignedDesigner)?.name ?? (
                      <span className="text-slate-300">Unassigned</span>
                    )}
                  </td>
                  <td className="px-5 py-4 text-slate-500">
                    {c.dueDate ? formatDate(c.dueDate) : "-"}
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge status={c.status} />
                  </td>
                </tr>
              );
            })}
            {visibleCases.length === 0 && (
              <tr>
                <td
                  colSpan={7}
                  className="px-5 py-16 text-center text-slate-400"
                >
                  <Inbox className="mx-auto mb-3 text-slate-300" size={28} />
                  {query
                    ? "No cases match your search."
                    : activeStatus
                      ? "No cases in this status."
                      : "No cases yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PhotogrammetryTag({ done }: { done: boolean }) {
  return (
    <span
      className={`mt-1.5 block w-fit rounded-full px-2 py-0.5 text-[11px] font-medium ${
        done ? "bg-slate-100 text-slate-500" : "bg-sky-50 text-sky-700"
      }`}
    >
      {done ? "Photogrammetry done" : "Photogrammetry pending"}
    </span>
  );
}

// The case's materials, each named once (e.g. "Zirconia, PMMA").
function materialNames(c: { materials: { material: { name: string } }[] }): string {
  return [...new Set(c.materials.map((m) => m.material.name))].join(", ");
}

function totalUnits(c: { unitsUpper: number | null; unitsLower: number | null }): number {
  return (c.unitsUpper ?? 0) + (c.unitsLower ?? 0);
}

function UnitsCell({ upper, lower }: { upper: number | null; lower: number | null }) {
  const total = (upper ?? 0) + (lower ?? 0);
  if (total === 0) return <span className="text-slate-300">-</span>;
  return (
    <>
      <span className="font-medium text-slate-900">{total}</span>
      <span className="block text-xs text-slate-400">
        {upper ? `U${upper}` : ""}
        {upper && lower ? " · " : ""}
        {lower ? `L${lower}` : ""}
      </span>
    </>
  );
}

function RemakeTag({ count }: { count: number }) {
  return (
    <span className="mt-1.5 flex w-fit items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20">
      Remake{count > 1 ? ` ×${count}` : ""}
    </span>
  );
}

function FullArchTag() {
  return (
    <span className="mt-1.5 flex w-fit items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
      <Layers size={11} />
      Full arch
    </span>
  );
}

function ProblemTag({ count }: { count: number }) {
  return (
    <span className="mt-1.5 flex w-fit items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-medium text-rose-700">
      <TriangleAlert size={11} />
      {count} open problem{count === 1 ? "" : "s"}
    </span>
  );
}

function CountChip({
  href,
  active,
  count,
  label,
  strong,
  dot,
}: {
  href: string;
  active: boolean;
  count: number;
  label: string;
  strong?: boolean;
  dot?: string;
}) {
  const empty = count === 0 && !active;
  return (
    <Link
      href={href}
      className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border py-1.5 pl-3 pr-1.5 text-sm font-medium transition-colors ${
        active
          ? "border-brand bg-brand text-white shadow-sm"
          : strong
            ? "border-slate-300 bg-white text-slate-900 hover:border-brand/50"
            : empty
              ? "border-slate-200 bg-white/60 text-slate-400 hover:border-slate-300 hover:text-slate-600"
              : "border-slate-200 bg-white text-slate-700 hover:border-brand/50 hover:text-slate-900"
      }`}
    >
      {dot && <span className={`h-2 w-2 rounded-full ${active ? "bg-white" : dot} ${empty ? "opacity-40" : ""}`} />}
      {label}
      <span
        className={`min-w-6 rounded-full px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums ${
          active ? "bg-white/20 text-white" : empty ? "bg-slate-100 text-slate-400" : "bg-slate-100 text-slate-700"
        }`}
      >
        {count}
      </span>
    </Link>
  );
}

function PrintStat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-2xl font-semibold text-cyan-900">{value}</p>
      <p className="text-xs font-medium text-cyan-800">{label}</p>
    </div>
  );
}
