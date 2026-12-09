import { can, getAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { getLabSettings, pdfLab } from "@/lib/labSettings";
import { deliveredEarnings } from "@/lib/payments";
import {
  PDFDocument,
  drawDocHeader,
  drawPageFooters,
  drawStatCards,
  drawTable,
  formatDate,
  formatMoney,
  pdfToBuffer,
  type PdfColumn,
} from "@/lib/pdfTable";

const COLUMNS: PdfColumn[] = [
  { header: "Patient", width: 175 },
  { header: "Doctor", width: 165 },
  { header: "Units", width: 55, align: "right" },
  { header: "Date", width: 70 },
  { header: "Amount", width: 90, align: "right" },
];

// One person's delivered cases as a PDF (same as the list on their payments page).
export async function GET(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const access = await getAccess();
  if (!access) return new Response("Unauthorized", { status: 401 });
  if (!can(access, "money.payments")) return new Response("Forbidden", { status: 403 });
  const { userId } = await params;
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { role: true } });
  if (!user) return new Response("Not found", { status: 404 });

  const { rows, total } = await deliveredEarnings(userId);
  const doc = new PDFDocument({ size: "A4", margin: 20, bufferPages: true });
  drawDocHeader(doc, pdfLab(await getLabSettings()), "Delivered cases", [`${user.name} · ${user.role.name}`, `Generated ${formatDate(new Date())}`]);
  drawStatCards(doc, [
    { label: "Cases", value: String(rows.length) },
    { label: "Units", value: String(total.units) },
    { label: "Total", value: formatMoney(total.amount), highlight: true },
  ]);
  drawTable(
    doc,
    COLUMNS,
    rows.map((r) => [
      r.c.patientName,
      r.c.doctor.name,
      r.units ? String(r.units) : "-",
      r.c.deliveredAt ? formatDate(r.c.deliveredAt) : "-",
      formatMoney(r.amount),
    ]),
    { footer: [`Total: ${rows.length} case${rows.length === 1 ? "" : "s"}`, "", String(total.units), "", formatMoney(total.amount)] }
  );
  drawPageFooters(doc, `${user.name} · delivered cases`);

  const safeName = user.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "person";
  return new Response(new Uint8Array(await pdfToBuffer(doc)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="delivered-cases-${safeName}.pdf"`,
    },
  });
}
