import { APP_TIME_ZONE } from "../_shared/appointmentDay.ts";
import { escapeHtml } from "../_shared/escapeHtml.ts";
import { buildReminderActions, renderCancelAction } from "../_shared/appointmentReminderActions.ts";
import { createTranslator, formatDateLong, toLocale, translateAppointmentType } from "../_shared/i18n/index.ts";

export interface CustomerAppointment {
  id: string;
  company_id: string;
  appointment_date: string;
  appointment_type: string;
  title: string;
  start_time: string;
  end_time: string;
  all_day: boolean;
  customer_email: string | null;
  language: string | null;
  customer_action_token: string | null;
  location_address: string | null;
  location_plz: string | null;
  location_city: string | null;
  location_notes: string | null;
}

// Run after 09:00, including catch-up for late bookings during the day.
export const inDigestWindow = (now: Date) => {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", hourCycle: "h23", timeZone: APP_TIME_ZONE,
  }).format(now));
  return hour >= 9 && hour < 20;
};

export const normalizeAddress = (value: string | null) => value?.trim().toLowerCase() ?? "";

export function groupAppointments<T extends CustomerAppointment>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const email = normalizeAddress(row.customer_email);
    if (!email || !["service", "besichtigung"].includes(row.appointment_type)) continue;
    const key = JSON.stringify([row.company_id, email, row.appointment_date]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.id.localeCompare(b.id));
  }
  return groups.values();
}

// A deterministic UUIDv8 in the existing appointment_reminders primary key.
// Neither appointment count nor order can change a recipient's daily reservation.
export async function dailyReservationId(companyId: string, address: string, day: string) {
  const input = JSON.stringify(["crm/customer-reminder", companyId, normalizeAddress(address), day]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const bytes = new Uint8Array(digest, 0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function renderDigest(group: CustomerAppointment[], companyName: string, siteUrl: string) {
  const locale = toLocale(group[0].language);
  const t = createTranslator(locale);
  const date = formatDateLong(group[0].appointment_date, locale);
  const subject = t("email.reminder.customer.headerTitle") + " · " + date;
  const cards = group.map(appointment => {
    const actions = buildReminderActions({
      baseUrl: siteUrl,
      appointmentId: appointment.id,
      actionToken: appointment.customer_action_token,
      locale,
    });
    const cancel = renderCancelAction(actions, {
      title: t("email.reminder.oneHour.actionsTitle"),
      cta: t("email.reminder.oneHour.cancelCta"),
      note: t("email.reminder.oneHour.actionsNote"),
    });
    const time = appointment.all_day ? date : t("common.timeRange", {
      start: appointment.start_time.slice(0, 5), end: appointment.end_time.slice(0, 5),
    });
    const address = [appointment.location_address, appointment.location_plz, appointment.location_city]
      .filter(Boolean).join(" ");
    const type = translateAppointmentType(appointment.appointment_type, t, appointment.appointment_type);
    return `<section style="background:#fff;border:1px solid #d9e8e4;border-radius:12px;padding:18px;margin:14px 0">
      <strong style="color:#116b56">${escapeHtml(time)} · ${escapeHtml(type)}</strong>
      <h2 style="font-size:17px">${escapeHtml(appointment.title)}</h2>
      ${address ? `<p>${escapeHtml(address)}</p>` : ""}
      ${appointment.location_notes ? `<p>${escapeHtml(appointment.location_notes)}</p>` : ""}
      ${cancel}</section>`;
  }).join("");
  const html = `<!doctype html><html lang="${locale}"><body style="font:15px/1.5 Arial,sans-serif;color:#14302b">
    <main style="max-width:620px;margin:auto;padding:20px;background:#f4f9f7">
    <strong>${escapeHtml(companyName)}</strong><h1 style="font-size:22px">${escapeHtml(subject)}</h1>
    ${cards}<p>${escapeHtml(t("email.reminder.customer.footerHelp"))}</p>
    <small>${escapeHtml(t("common.autoReminderSent"))}</small></main></body></html>`;
  return { subject, html };
}

export async function sendDigest(key: string, id: string, mail: {
  from: string; to: string[]; subject: string; html: string;
  attachments: {filename: string; content: string}[];
}) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json",
      "Idempotency-Key": "appointment-day/" + id },
    body: JSON.stringify(mail),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Reminder provider rejected request: " + response.status);
  const result = await response.json();
  if (!result?.id || result.error) throw new Error("Missing reminder delivery acknowledgement");
}
