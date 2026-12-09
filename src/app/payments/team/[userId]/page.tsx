import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileText, Trash2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/access";
import { getLabSettings } from "@/lib/labSettings";
import { formatEGP } from "@/lib/money";
import {
  STAFF_PAYMENT_KINDS,
  type StaffPaymentKind,
  formatPaidAt,
  staffBalances,
  deliveredEarnings,
  todayKey,
} from "@/lib/payments";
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

  const [person, payments, lab] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { baseSalary: true } }),
    prisma.staffPayment.findMany({
      where: { userId },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      include: { createdBy: { select: { name: true } } },
    }),
    getLabSettings(),
  ]);

  const { rows, total } = await deliveredEarnings(userId);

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
          <h2 className="text-sm font-semibold text-slate-900">Delivered cases</h2>
          {rows.length > 0 && (
            <div className="flex items-center gap-2 print:hidden">
              <a
                href={`/api/payments/team/${userId}/pdf`}
                className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <FileText size={16} />
                PDF
              </a>
              <PrintButton />
            </div>
          )}
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-slate-400">No delivered cases yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm print:min-w-0 print:text-[11px]">
              <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Patient</th>
                  <th className="py-2 pr-3 font-medium">Doctor</th>
                  <th className="py-2 pr-3 text-right font-medium">Units</th>
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ c, amount, units }) => (
                  <tr key={c.id} className="break-inside-avoid">
                    <td className="py-2 pr-3">
                      <Link href={`/cases/${c.id}`} className="font-medium text-slate-800 hover:text-brand">
                        {c.patientName}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{c.doctor.name}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-slate-800">{units || "-"}</td>
                    <td className="py-2 pr-3 text-slate-600">{c.deliveredAt ? formatDate(c.deliveredAt) : "-"}</td>
                    <td className="py-2 text-right tabular-nums text-slate-900">{formatEGP(amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-300">
                <tr className="font-semibold text-slate-900">
                  <td className="py-2.5 pr-3" colSpan={2}>
                    Total: {rows.length} case{rows.length === 1 ? "" : "s"}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{total.units}</td>
                  <td className="py-2.5 pr-3" />
                  <td className="py-2.5 text-right tabular-nums">{formatEGP(total.amount)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
