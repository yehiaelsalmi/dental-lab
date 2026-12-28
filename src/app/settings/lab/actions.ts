"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/access";
import { setSetting } from "@/lib/settings";
import { LAB_SETTING_KEYS, parsePaymentMethods } from "@/lib/labSettings";
import { MONEY_START_KEY } from "@/lib/moneyStart";
import { LIVE_KEY_SETTING } from "@/lib/liveKey";
import { randomBytes } from "node:crypto";
import { currentMonthKey, isMonthKey } from "@/lib/overheads";

const MAX_LOGO_BYTES = 1024 * 1024;

function fail(message: string): never {
  redirect(`/settings/lab?error=${encodeURIComponent(message)}`);
}

export async function saveLabSettings(formData: FormData) {
  await requirePermission("page.settings");
  const text = (key: string) => String(formData.get(key) ?? "").trim();

  const name = text("name");
  if (!name) fail("The lab name can't be empty.");
  if (name.length > 80) fail("Keep the lab name under 80 characters.");

  const staleDays = Number(text("staleDays"));
  const dueSoonDays = Number(text("dueSoonDays"));
  if (!Number.isInteger(staleDays) || staleDays < 1) fail("'Forgotten after' must be at least 1 day.");
  if (!Number.isInteger(dueSoonDays) || dueSoonDays < 0) fail("'Due soon' must be 0 days or more.");

  const paymentMethods = parsePaymentMethods(String(formData.get("paymentMethods") ?? ""));
  if (paymentMethods.length === 0) fail("Add at least one payment method.");

  // PNG or JPEG only, so it can go into the PDFs too.
  const logo = formData.get("logo");
  let logoDataUrl: string | null = null;
  if (logo instanceof File && logo.size > 0) {
    if (!["image/png", "image/jpeg"].includes(logo.type)) fail("The logo must be a PNG or JPG image.");
    if (logo.size > MAX_LOGO_BYTES) fail("The logo must be under 1 MB.");
    logoDataUrl = `data:${logo.type};base64,${Buffer.from(await logo.arrayBuffer()).toString("base64")}`;
  }

  await Promise.all([
    setSetting(LAB_SETTING_KEYS.name, name),
    setSetting(LAB_SETTING_KEYS.invoiceAddress, text("invoiceAddress")),
    setSetting(LAB_SETTING_KEYS.invoicePhone, text("invoicePhone")),
    setSetting(LAB_SETTING_KEYS.invoicePayment, text("invoicePayment")),
    setSetting(LAB_SETTING_KEYS.invoiceFooter, text("invoiceFooter")),
    setSetting(LAB_SETTING_KEYS.staleDays, String(staleDays)),
    setSetting(LAB_SETTING_KEYS.dueSoonDays, String(dueSoonDays)),
    setSetting(
      LAB_SETTING_KEYS.pausedStatuses,
      JSON.stringify([...new Set(formData.getAll("pausedStatuses").map(String).filter((s) => /^[A-Za-z0-9_-]{1,60}$/.test(s)))])
    ),
    setSetting(LAB_SETTING_KEYS.paymentMethods, paymentMethods.join("\n")),
  ]);
  if (logoDataUrl) await setSetting(LAB_SETTING_KEYS.logo, logoDataUrl);
  else if (formData.get("removeLogo") === "on") {
    await prisma.appSetting.deleteMany({ where: { key: LAB_SETTING_KEYS.logo } });
  }

  revalidatePath("/", "layout");
  redirect("/settings/lab?saved=1");
}



// Start counting money afresh from a month (Reports, payment balances and
// earnings ignore anything before it), or count everything again. Nothing is
// deleted.
export async function setMoneyStartAction(formData: FormData) {
  await requirePermission("page.settings");
  const mode = String(formData.get("mode") ?? "");
  if (mode === "clear") {
    await prisma.appSetting.deleteMany({ where: { key: MONEY_START_KEY } });
  } else {
    let key = String(formData.get("month") ?? "");
    if (mode === "next") {
      const [y, m] = currentMonthKey().split("-").map(Number);
      key = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    }
    if (!isMonthKey(key)) redirect(`/settings/lab?error=${encodeURIComponent("Pick the month to start counting from.")}#money-start`);
    await setSetting(MONEY_START_KEY, key);
  }
  revalidatePath("/", "layout");
  redirect("/settings/lab?moneyStart=1#money-start");
}

// A new secret link for the lab TV's live board; the old link stops working.
export async function newLiveLinkAction() {
  await requirePermission("page.settings");
  await setSetting(LIVE_KEY_SETTING, randomBytes(16).toString("hex"));
  redirect("/settings/lab?liveLink=1#live-screen");
}
