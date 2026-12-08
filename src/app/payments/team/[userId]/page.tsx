import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Trash2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/access";
import { getLabSettings } from "@/lib/labSettings";
import { formatEGP } from "@/lib/money";
import {
  STAFF_PAYMENT_KINDS,
  type StaffPaymentKind,
  formatPaidAt,
  staffBalances,
  staffCaseEarnings,
  todayKey,
} from "@/lib/payments";
import { StatusBadge } from "@/components/StatusBadge";
import { PrintButton } from "@/components/PrintButton";
import { formatDate } from "@/lib/dates";
import { ConfirmSubmitButton } from "@/components/ConfirmSubmitButton";
import { DateField } from "@/components/DateField";
import { addStaffPayment, deleteStaffPayment } from "../../actions";
import { BalanceText, INPUT, Notice, Stat } from "../../ui";

export default async function StaffPaymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ error?: string; saved?: string; deleted?: string }>;
}) {
  await requirePermission("money.payments");
  const { userId } = await params;
  const [summary] = await staffBalances(userId);
  if (!summary) notFound();

  const [person, payments, earnings, lab] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { baseSalary: true } }),
    prisma.staffPayment.findMany({
      where: { userId },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      include: { createdBy: { select: { name: true } } },
    }),
    staffCaseEarnings(userId),
    getLabSettings(),
  ]);

  // One row per piece of work; units and materials come from the case.
  const rows = earnings.flatMap(({ c, items }) =>
    items.map((item) => ({
      c,
      item,
      units: (c.unitsUpper ?? 0) + (c.unitsLower ?? 0),
      materials: [...new Set(c.materials.map((m) => m.material.name))].join(", "),
    }))
  );
  const totals = (done: boolean) => {
    const list = rows.filter((r) => r.item.done === done);
    return {
      cases: new Set(list.map((r) => r.c.id)).size,
      // Units counted once per case, even if the person did two jobs on it.
      units: [...new Map(list.map((r) => [r.c.id, r.units])).values()].reduce((a, b) => a + b, 0),
      amount: list.reduce((a, r) => a + (r.item.amount ?? 0), 0),
    };
  };
  const delivered = totals(true);
  const pending = totals(false);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <p className="mb-2 hidden text-xs text-slate-500 print:block">
        {lab.name} · printed {formatDate(new Date())}
      </p>
      <Link href="/payments?tab=team" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900 print:hidden">
        <ArrowLeft size={15} />
        Payments
      </Link>
      <h1 className="text-2xl font-semibold text-slate-900">{summary.name}</h1>
      <p className="mb-6 text-sm text-slate-500">
        {summary.role}
        {person?.baseSalary ? ` · base salary ${formatEGP(person.baseSalary)} / month` : ""}
      </p>
      <div className="print:hidden">
        <Notice {...await searchParams} />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Earned (done)" hint={summary.pending > 0 ? `${formatEGP(summary.pending)} more in progress` : undefined}>
          {formatEGP(summary.earned)}
        </Stat>
        <Stat label="Paid toward fees">{formatEGP(summary.paidFees)}</Stat>
        <Stat label="Balance">
          <BalanceText balance={summary.balance} owing="Owed" ahead="Paid ahead" />
        </Stat>
        <Stat label="Salary / other paid">{formatEGP(summary.paidOther)}</Stat>
      </div>

      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 print:hidden">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Add a payment</h2>
        <form action={addStaffPayment} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.7fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_auto] lg:items-end [&_input]:w-full [&_input]:min-w-0 [&_select]:w-full [&_select]:min-w-0">
          <input type="hidden" name="userId" value={userId} />
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Amount (EGP)
            <input name="amount" type="number" min={1} step="0.01" required className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Date
            <DateField name="paidAt" required defaultValue={todayKey()} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            For
            <select name="kind" defaultValue="FEES" className={INPUT}>
              {(Object.keys(STAFF_PAYMENT_KINDS) as StaffPaymentKind[]).map((k) => (
                <option key={k} value={k}>
                  {STAFF_PAYMENT_KINDS[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Method
            <select name="method" required defaultValue="" className={INPUT}>
              <option value="" disabled>
                Choose...
              </option>
              {lab.paymentMethods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Note (optional)
            <input name="note" maxLength={200} placeholder="e.g. Advance, October salary" className={INPUT} />
          </label>
          <button type="submit" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-hover">
            Add
          </button>
        </form>
      </section>

      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 print:hidden">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Payments</h2>
        {payments.length === 0 ? (
          <p className="text-sm text-slate-400">No payments yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">
                    {formatEGP(p.amount)} <span className="font-normal text-slate-500">· {formatPaidAt(p.paidAt)}</span>
                    <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      {STAFF_PAYMENT_KINDS[p.kind as StaffPaymentKind] ?? p.kind}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {[p.method, p.note].filter(Boolean).join(" · ")}
                    {p.method || p.note ? " · " : ""}entered by {p.createdBy.name}
                  </p>
                </div>
                <form action={deleteStaffPayment}>
                  <input type="hidden" name="id" value={p.id} />
                  <ConfirmSubmitButton
                    message={`Delete the payment of ${formatEGP(p.amount)} on ${formatPaidAt(p.paidAt)}?`}
                    className="p-1.5 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 size={15} />
                  </ConfirmSubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 print:border-0 print:p-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Earnings on cases</h2>
          {rows.length > 0 && <PrintButton />}
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-slate-400">No case earnings.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm print:min-w-0 print:text-[11px]">
              <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Patient</th>
                  <th className="py-2 pr-3 font-medium">Doctor</th>
                  <th className="py-2 pr-3 font-medium">Work</th>
                  <th className="py-2 pr-3 font-medium">Material</th>
                  <th className="py-2 pr-3 text-right font-medium">Units</th>
                  <th className="py-2 pr-3 font-medium">
                    <span className="print:hidden">Status</span>
                    <span className="hidden print:inline">Date</span>
                  </th>
                  <th className="py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ c, item, units, materials }) => (
                  <tr key={`${c.id}-${item.label}`} className="break-inside-avoid">
                    <td className="py-2 pr-3">
                      <Link href={`/cases/${c.id}`} className="font-medium text-slate-800 hover:text-brand">
                        {c.patientName}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{c.doctor.name}</td>
                    <td className="py-2 pr-3 text-slate-600">{item.label}</td>
                    <td className="py-2 pr-3 text-slate-600">{materials || "-"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-slate-800">{units || "-"}</td>
                    <td className="py-2 pr-3">
                      {c.status === "DELIVERED" ? (
                        <span className="text-slate-600">
                          <span className="print:hidden">Delivered </span>
                          {c.deliveredAt ? formatDate(c.deliveredAt) : ""}
                        </span>
                      ) : (
                        <StatusBadge status={c.status} />
                      )}
                    </td>
                    <td className={`py-2 text-right tabular-nums ${item.done ? "text-slate-900" : "text-slate-400"}`}>
                      {formatEGP(item.amount)}
                      {item.done ? "" : " (pending)"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-300">
                <tr className="font-semibold text-slate-900">
                  <td className="py-2.5 pr-3" colSpan={4}>
                    <span className="print:hidden">Delivered: </span>
                    <span className="hidden print:inline">Total: </span>
                    {delivered.cases} case{delivered.cases === 1 ? "" : "s"}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{delivered.units}</td>
                  <td className="py-2.5 pr-3" />
                  <td className="py-2.5 text-right tabular-nums">{formatEGP(delivered.amount)}</td>
                </tr>
                {pending.cases > 0 && (
                  <tr className="text-slate-500">
                    <td className="pb-2 pr-3" colSpan={4}>
                      Still in progress: {pending.cases} case{pending.cases === 1 ? "" : "s"}
                    </td>
                    <td className="pb-2 pr-3 text-right tabular-nums">{pending.units}</td>
                    <td className="pb-2 pr-3" />
                    <td className="pb-2 text-right tabular-nums">{formatEGP(pending.amount)}</td>
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
