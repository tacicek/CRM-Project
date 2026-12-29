import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { Resend } from "https://esm.sh/resend@2.0.0";
import { getCalendarFrom, getSiteUrl } from "../_shared/envConfig.ts";
import { dailyReservationId, groupAppointments, inDigestWindow, normalizeAddress, renderDigest, sendDigest, type CustomerAppointment } from "./customerDigest.ts";
import {
  createTranslator,
  formatDateLong,
  toLocale,
  translateAppointmentType,
  type Locale,
} from "../_shared/i18n/index.ts";
import { isCronRequest, unauthorizedResponse } from "../_shared/cronAuth.ts";
import { nextDateString, zonedDateString, zonedWallClockToUtc } from "../_shared/appointmentDay.ts";
import { loadCompanySecrets } from "../_shared/companySecrets.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Appointments store a naive Swiss wall-clock (date + time, no offset) and the Deno runtime is
// UTC. Beide Übersetzungsrichtungen liegen jetzt in `_shared/appointmentDay.ts` und sind dort
// getestet — die frühere Kopie an dieser Stelle kannte nur die eine Richtung, und für die
// andere stand `toISOString()` da (siehe die Datumsherleitung im Handler).

interface Appointment {
  id: string;
  title: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  appointment_type: string;
  location_address: string | null;
  location_plz: string | null;
  location_city: string | null;
  location_notes: string | null;
  customer_first_name: string | null;
  customer_last_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  reminder_sent_firma: boolean;
  company_id: string;
  /**
   * Document language. This cron has NO caller that could pass a locale — the row is the
   * only source, which is precisely why appointments.language exists.
   */
  language: string | null;
}

interface Company {
  id: string;
  company_name: string;
  email: string;
  notification_email: string | null;
  /** Dashboard language of the firm — governs every firma-bound reminder. */
  default_language: string | null;
  resend_enabled: boolean | null;
  resend_from_email: string | null;
  resend_from_name: string | null;
}

// Generate ICS calendar file content
function generateIcsContent(appointment: Appointment, company: Company, now = new Date()): string {
  const uid = `${appointment.id}@crm.internal`;
  const dtstamp = now.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  
  const dateClean = appointment.appointment_date.replace(/-/g, "");
  const startTimeClean = appointment.start_time.substring(0, 5).replace(":", "") + "00";
  const endTimeClean = appointment.end_time.substring(0, 5).replace(":", "") + "00";
  
  const dtstart = `${dateClean}T${startTimeClean}`;
  const dtend = `${dateClean}T${endTimeClean}`;
  
  const location = [
    appointment.location_address,
    appointment.location_plz,
    appointment.location_city,
  ].filter(Boolean).join(", ");
  
  const escapeText = (text: string) => text.replace(/\r/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
  
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CRM//Termin//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${dtstart}`,
    `DTEND:${dtend}`,
    `SUMMARY:${escapeText(appointment.title)}`,
    `DESCRIPTION:${escapeText(`Termin bei ${company.company_name}`)}`,
  ];
  
  if (location) {
    lines.push(`LOCATION:${escapeText(location)}`);
  }
  
  if (company.company_name && company.email) {
    lines.push(`ORGANIZER;CN=${escapeText(company.company_name)}:mailto:${company.email}`);
  }
  
  lines.push("END:VEVENT", "END:VCALENDAR");
  
  return lines.join("\r\n");
}

// Convert string to base64
function stringToBase64(str: string): string {
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  return btoa(String.fromCharCode(...data));
}

type Db = ReturnType<typeof createClient>;

// The primary key serializes cron runs. A failed or interrupted send can be
// reclaimed after 30 minutes, with the same provider key and a conditional update.
async function reserve(db: Db, id: string, appointmentId: string, email: string, stamp: string,
  recipient: "customer" | "firma", kind: "email" | "day_before") {
  const row = {
    id, appointment_id: appointmentId, recipient_type: recipient, recipient_email: email,
    reminder_type: kind, status: "sending", sent_at: stamp,
  };
  const { error } = await db.from("appointment_reminders").insert(row);
  if (!error) return true;
  if (error.code !== "23505") throw error;
  const { data, error: retryError } = await db.from("appointment_reminders")
    .update({ status: "sending", sent_at: stamp, error_message: null, appointment_id: appointmentId })
    .eq("id", id).in("status", ["sending", "failed"])
    .lt("sent_at", new Date(Date.parse(stamp) - 30 * 60000).toISOString())
    .select("id");
  if (retryError) throw retryError;
  return data.length === 1;
}

async function settle(db: Db, id: string, stamp: string, sent: boolean) {
  const { error } = await db.from("appointment_reminders")
    .update({ status: sent ? "sent" : "failed", error_message: sent ? null : "Provider did not confirm delivery" })
    .eq("id", id).eq("sent_at", stamp).eq("status", "sending").select("id").single();
  if (error) throw error;
}

async function companyMailer(db: Db, companyId: string) {
  const { data, error } = await db.from("companies")
    .select("id,company_name,email,notification_email,default_language,resend_enabled,resend_from_email,resend_from_name")
    .eq("id", companyId).single();
  if (error) throw error;
  const company = data as Company;
  const secrets = company.resend_enabled ? await loadCompanySecrets(db, companyId) : null;
  const key = secrets?.resend_api_key || Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("Missing mail configuration");
  const from = company.resend_enabled && company.resend_from_email
    ? `${company.resend_from_name || company.company_name} <${company.resend_from_email}>`
    : getCalendarFrom();
  return { company, from, key };
}

// Internal recipients keep their two-hour window and the prior-day inspection notice.
async function notifyCompany(db: Db, appointment: Appointment, tomorrow: boolean, now: Date) {
  const kind = tomorrow ? "day_before" : "email";
  if (tomorrow) {
    const { data, error } = await db.from("appointment_reminders").select("id")
      .eq("appointment_id", appointment.id).eq("recipient_type", "firma")
      .eq("reminder_type", kind).eq("status", "sent").limit(1);
    if (error) throw error;
    if (data.length) return false;
  }
  const hours = (zonedWallClockToUtc(appointment.appointment_date, appointment.start_time).getTime() - now.getTime()) / 3600000;
  if (!tomorrow && (appointment.reminder_sent_firma || !(hours > 1.5 && hours <= 2.5))) return false;
  const { company, from, key } = await companyMailer(db, appointment.company_id);
  const recipient = company.notification_email || company.email;
  const locale = toLocale(company.default_language);
  const t = createTranslator(locale);
  const timeUntil = t("email.reminder.hours", { count: Math.round(hours) });
  const type = translateAppointmentType(appointment.appointment_type, t, appointment.appointment_type);
  const id = await dailyReservationId(appointment.company_id, "firma/" + appointment.id,
    [kind, appointment.appointment_date, tomorrow ? "" : appointment.start_time].join("/"));
  const stamp = now.toISOString();
  if (!await reserve(db, id, appointment.id, recipient, stamp, "firma", kind)) return false;
  const { error: sendError } = await new Resend(key).emails.send({
    from, to: [recipient],
    subject: tomorrow ? `📅 Morgen: Besichtigung "${appointment.title}"` : `⏰ Erinnerung: ${appointment.title} in ${timeUntil}`,
    html: tomorrow ? generateDayBeforeReminderEmail(appointment, company, "firma", locale)
      : generateFirmaReminderEmail(appointment, company, timeUntil, type, locale),
    attachments: [{ filename: `termin-${appointment.appointment_date}.ics`,
      content: stringToBase64(generateIcsContent(appointment, company)) }],
  });
  await settle(db, id, stamp, !sendError);
  if (sendError) throw new Error("Company reminder failed");
  if (!tomorrow) {
    const { error } = await db.from("appointments").update({
      reminder_sent_firma: true, reminder_sent_at: now.toISOString(),
    }).eq("id", appointment.id).eq("company_id", appointment.company_id);
    if (error) throw error;
  }
  return true;
}

const appointmentColumns = `id,title,appointment_date,start_time,end_time,appointment_type,
  location_address,location_plz,location_city,location_notes,customer_first_name,customer_last_name,
  customer_email,customer_phone,reminder_sent_firma,company_id,language`;

async function customerDigests(db: Db, now: Date, today: string, tomorrow: string) {
  if (!inDigestWindow(now)) return { sent: 0, failed: 0 };
  const rows: (Appointment & CustomerAppointment)[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("appointments")
      .select(`${appointmentColumns},all_day,
        customer_action_token
      `)
      .eq("appointment_date", tomorrow)
      .in("status", ["pending", "confirmed"])
      .in("appointment_type", ["service", "besichtigung"])
      .not("customer_email", "is", null)
      .order("id").range(offset, offset + 499);
    if (error) throw error;
    rows.push(...(data as unknown as (Appointment & CustomerAppointment)[]));
    if (data.length < 500) break;
  }
  let sent = 0;
  let failed = 0;
  const priorRecipients = new Map<string, Set<string> | null>();
  for (const group of groupAppointments(rows)) {
    const first = group[0];
    const companyId = first.company_id;
    const email = normalizeAddress(first.customer_email);
    try {
      if (!priorRecipients.has(companyId)) {
        const { data, error } = await db.from("company_reminder_settings")
          .select("customer_reminders_enabled").eq("company_id", companyId).maybeSingle();
        if (error) throw error;
        if (data && !data.customer_reminders_enabled) {
          priorRecipients.set(companyId, null);
        } else {
          // Cover legacy sends on rollout day. Load once per company, without
          // relying on PostgREST returning all recipients in a single page.
          const recipients = new Set<string>();
          for (let offset = 0; ; offset += 500) {
            const { data: prior, error: lookupError } = await db.from("appointment_reminders")
              .select("recipient_email,appointments!inner(company_id)")
              .eq("appointments.company_id", companyId).eq("recipient_type", "customer").eq("status", "sent")
              .gte("sent_at", zonedWallClockToUtc(today, "00:00").toISOString())
              .lt("sent_at", zonedWallClockToUtc(tomorrow, "00:00").toISOString())
              .order("id").range(offset, offset + 499);
            if (lookupError) throw lookupError;
            for (const row of prior) recipients.add(normalizeAddress(row.recipient_email));
            if (prior.length < 500) break;
          }
          priorRecipients.set(companyId, recipients);
        }
      }
      const recipients = priorRecipients.get(companyId);
      if (!recipients || recipients.has(email)) continue;

      const { company, from, key } = await companyMailer(db, companyId);
      const id = await dailyReservationId(companyId, email, today);
      const stamp = now.toISOString();
      const mail = {
        from, to: [email], ...renderDigest(group, company.company_name, getSiteUrl()),
        attachments: group.map((a, i) => ({
          filename: `termin-${tomorrow}-${i + 1}.ics`,
          content: stringToBase64(generateIcsContent(a, company, zonedWallClockToUtc(today, "09:00"))),
        })),
      };
      if (!await reserve(db, id, first.id, email, stamp, "customer", "day_before")) continue;
      try {
        await sendDigest(key, id, mail);
      } catch (failure) {
        await settle(db, id, stamp, false);
        throw failure;
      }
      await settle(db, id, stamp, true);
      recipients.add(email);
      sent++;
      const { error: updateError } = await db.from("appointments").update({ reminder_sent_customer: true })
        .eq("company_id", companyId).eq("appointment_date", tomorrow).in("id", group.map(a => a.id));
      if (updateError) throw updateError;
    } catch {
      // Don't log provider request bodies, customer addresses or action links.
      console.error("[notify-appointment-reminder] Customer digest failed", first.id);
      failed++;
    }
  }
  return { sent, failed };
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (!isCronRequest(req)) return unauthorizedResponse(corsHeaders);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const now = new Date();
  const today = zonedDateString(now);
  const tomorrow = nextDateString(today);
  let remindersSent = 0;
  let failed = 0;
  for (const day of [today, tomorrow]) {
    const query = db.from("appointments").select(appointmentColumns)
      .eq("appointment_date", day).in("status", ["pending", "confirmed"]);
    const { data, error } = await (day === tomorrow ? query.eq("appointment_type", "besichtigung") : query);
    if (error) { failed++; continue; }
    for (const appointment of data as Appointment[]) {
      try {
        if (await notifyCompany(db, appointment, day === tomorrow, now)) remindersSent++;
      } catch {
        console.error("[notify-appointment-reminder] Company reminder failed", appointment.id);
        failed++;
      }
    }
  }
  try {
    const counts = await customerDigests(db, now, today, tomorrow);
    remindersSent += counts.sent;
    failed += counts.failed;
  } catch {
    console.error("[notify-appointment-reminder] Cannot load tomorrow's appointments");
    failed++;
  }
  return new Response(JSON.stringify({ success: failed === 0, remindersSent, failed }), {
    status: failed ? 500 : 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
};

function formatTime(time: string): string {
  return time.substring(0, 5);
}

/**
 * Day-before reminder — serves BOTH recipients.
 *
 * The locale is an explicit parameter rather than something derived inside: the firma copy MUST
 * be rendered with the COMPANY locale and the customer copy with the DOCUMENT locale. Deriving
 * one locale here would have made the firm start receiving French headers whenever a French
 * customer had a viewing the next day.
 */
function generateDayBeforeReminderEmail(
  appointment: Appointment,
  company: Company,
  recipientType: "firma" | "customer",
  locale: Locale,
): string {
  const t = createTranslator(locale);
  const isFirma = recipientType === "firma";
  const headerColor = isFirma ? "#3B82F6, #1D4ED8" : "#8B5CF6, #6D28D9";
  const accentColor = isFirma ? "#3B82F6" : "#8B5CF6";

  // Firma-side prose is company-internal CRM copy and stays German by catalog policy; every
  // catalog-backed label below is still rendered through `t`, i.e. in the company's locale.
  const greeting = isFirma
    ? `Guten Tag,`
    : t("common.greeting", {
        name: `${appointment.customer_first_name ?? ""} ${appointment.customer_last_name ?? ""}`.trim(),
      });

  const intro = isFirma
    ? `Morgen findet eine Besichtigung statt. Hier sind die Details:`
    : t("email.reminder.dayBefore.intro");

  return `
    <!DOCTYPE html>
    <html lang="${locale}">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; }
        .container { width:100%;max-width:100%;box-sizing:border-box;margin:0;padding:16px 14px;background-color:#e4e4e8; }
        .header { background: linear-gradient(135deg, ${headerColor}); color: white; padding: 30px; border-radius: 12px 12px 0 0; text-align: center; }
        .content { background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; }
        .info-box { background: white; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid ${accentColor}; }
        .label { font-size: 12px; color: #6b7280; text-transform: uppercase; margin-bottom: 4px; }
        .value { font-size: 16px; font-weight: 600; }
        .highlight-box { background: #FEF3C7; padding: 15px; border-radius: 8px; margin-top: 15px; border: 1px solid #F59E0B; }
        .customer-box { background: #EFF6FF; padding: 15px; border-radius: 8px; margin-top: 15px; }
        .footer { text-align: center; margin-top: 30px; color: #6b7280; font-size: 14px; }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1 style="margin: 0; font-size: 24px;">📅 ${t("email.reminder.dayBefore.headerTitle")}</h1>
          <p style="margin: 10px 0 0; opacity: 0.9;">${t("email.reminder.dayBefore.headerSubtitle")}</p>
        </div>
        <div class="content">
          <p>${greeting}</p>
          <p>${intro}</p>

          <div class="info-box">
            <h2 style="margin: 0 0 15px; color: #1f2937;">${appointment.title}</h2>
            <div style="display: grid; gap: 15px;">
              <div class="highlight-box">
                <div class="label">📅 ${t("common.dateAndTime")}</div>
                <div class="value" style="font-size: 18px;">${formatDateLong(appointment.appointment_date, locale)}</div>
                <div class="value" style="color: ${accentColor};">${t("common.timeRange", { start: formatTime(appointment.start_time), end: formatTime(appointment.end_time) })}</div>
              </div>
              ${appointment.location_address ? `
              <div>
                <div class="label">📍 ${t("common.address")}</div>
                <div class="value">${appointment.location_address}<br>${appointment.location_plz} ${appointment.location_city}</div>
              </div>
              ` : ""}
              ${appointment.location_notes ? `
              <div>
                <div class="label">ℹ️ ${t("common.note")}</div>
                <div class="value" style="color: ${accentColor};">${appointment.location_notes}</div>
              </div>
              ` : ""}
            </div>

            ${isFirma && appointment.customer_first_name ? `
            <div class="customer-box">
              <div class="label">👤 ${t("common.customer")}</div>
              <div class="value">${appointment.customer_first_name} ${appointment.customer_last_name}</div>
              ${appointment.customer_phone ? `<div style="margin-top: 5px;">📞 <a href="tel:${appointment.customer_phone}" style="color: ${accentColor};">${appointment.customer_phone}</a></div>` : ""}
              ${appointment.customer_email ? `<div>✉️ <a href="mailto:${appointment.customer_email}" style="color: ${accentColor};">${appointment.customer_email}</a></div>` : ""}
            </div>
            ` : ""}

            ${!isFirma ? `
            <div class="customer-box">
              <div class="label">🏢 ${t("common.company")}</div>
              <div class="value">${company.company_name}</div>
            </div>
            ` : ""}
          </div>

          <div style="background: #DBEAFE; padding: 15px; border-radius: 8px; margin-top: 20px;">
            <p style="margin: 0; color: #1E40AF;">
              ${isFirma
                ? "💡 <strong>Tipp:</strong> Stellen Sie sicher, dass Sie alle notwendigen Unterlagen und Materialien für die Besichtigung vorbereitet haben."
                : `💡 <strong>${t("email.reminder.dayBefore.tipLabel")}</strong> ${t("email.reminder.dayBefore.tip")}`}
            </p>
          </div>

          <div class="footer">
            <p>${t("common.autoReminderSent")}</p>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}

/**
 * Firma-only — COMPANY locale. Firma-internal prose stays German by catalog policy; the
 * catalog-backed labels follow the company's own language.
 */
function generateFirmaReminderEmail(
  appointment: Appointment,
  company: Company,
  timeUntil: string,
  appointmentType: string,
  locale: Locale,
): string {
  const t = createTranslator(locale);
  return `
    <!DOCTYPE html>
    <html lang="${locale}">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; }
        .container { width:100%;max-width:100%;box-sizing:border-box;margin:0;padding:16px 14px;background-color:#e4e4e8; }
        .header { background: linear-gradient(135deg, #3B82F6, #1D4ED8); color: white; padding: 30px; border-radius: 12px 12px 0 0; text-align: center; }
        .content { background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; }
        .info-box { background: white; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #3B82F6; }
        .label { font-size: 12px; color: #6b7280; text-transform: uppercase; margin-bottom: 4px; }
        .value { font-size: 16px; font-weight: 600; }
        .customer-box { background: #EFF6FF; padding: 15px; border-radius: 8px; margin-top: 15px; }
        .footer { text-align: center; margin-top: 30px; color: #6b7280; font-size: 14px; }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1 style="margin: 0; font-size: 24px;">⏰ ${t("email.reminder.customer.headerTitle")}</h1>
          <p style="margin: 10px 0 0; opacity: 0.9;">${t("email.reminder.customer.headerSubtitle", { timeUntil })}</p>
        </div>
        <div class="content">
          <div class="info-box">
            <h2 style="margin: 0 0 15px; color: #1f2937;">${appointment.title}</h2>
            <div style="display: grid; gap: 15px;">
              <div>
                <div class="label">${t("common.type")}</div>
                <div class="value">${appointmentType}</div>
              </div>
              <div>
                <div class="label">${t("common.dateAndTime")}</div>
                <div class="value">${formatDateLong(appointment.appointment_date, locale)} • ${formatTime(appointment.start_time)} - ${formatTime(appointment.end_time)}</div>
              </div>
              ${appointment.location_address ? `
              <div>
                <div class="label">${t("common.address")}</div>
                <div class="value">${appointment.location_address}<br>${appointment.location_plz} ${appointment.location_city}</div>
              </div>
              ` : ""}
              ${appointment.location_notes ? `
              <div>
                <div class="label">${t("common.note")}</div>
                <div class="value" style="color: #3B82F6;">ℹ️ ${appointment.location_notes}</div>
              </div>
              ` : ""}
            </div>

            ${appointment.customer_first_name ? `
            <div class="customer-box">
              <div class="label">${t("common.customer")}</div>
              <div class="value">${appointment.customer_first_name} ${appointment.customer_last_name}</div>
              ${appointment.customer_phone ? `<div style="margin-top: 5px;">📞 ${appointment.customer_phone}</div>` : ""}
              ${appointment.customer_email ? `<div>✉️ ${appointment.customer_email}</div>` : ""}
            </div>
            ` : ""}
          </div>

          <div class="footer">
            <p>${t("common.autoReminderSent")}</p>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}

serve(handler);
