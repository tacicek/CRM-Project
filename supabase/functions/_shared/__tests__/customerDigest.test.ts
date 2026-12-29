import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CustomerAppointment, dailyReservationId, groupAppointments, inDigestWindow,
  renderDigest, sendDigest,
} from "../../notify-appointment-reminder/customerDigest";

const base: CustomerAppointment = {
  id: "11111111-2222-3333-4444-555555555555", company_id: "company",
  appointment_date: "2027-01-20", appointment_type: "service",
  start_time: "10:00", end_time: "13:00", all_day: false,
  title: "Transport <A>", location_address: "Rue <1>", location_city: "Bern",
  location_plz: "3000", location_notes: null, language: "fr",
  customer_email: "A@Example.invalid ", customer_action_token: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
};

describe("daily customer reminders", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("combines three services and a visit for the same recipient and orders them by start time", () => {
    const rows = [base, { ...base, id: "b" }, { ...base, id: "c" },
      { ...base, id: "d", customer_email: "a@example.invalid", start_time: "08:00", appointment_type: "besichtigung" }];
    const groups = Array.from(groupAppointments(rows));
    expect(groups).toHaveLength(1);
    expect(groups[0].map(row => row.id)).toEqual(["d", base.id, "b", "c"]);
  });

  it("never groups across dates, companies or addresses and ignores internal entries", () => {
    const groups = Array.from(groupAppointments([base, { ...base, company_id: "other" },
      { ...base, appointment_date: "2027-01-21" }, { ...base, customer_email: "other@example.invalid" },
      { ...base, customer_email: "   " }, { ...base, appointment_type: "meeting" },
      { ...base, appointment_type: "blocked" }, { ...base, appointment_type: "follow_up" }]));
    expect(groups.map(g => g.length)).toEqual([1, 1, 1, 1]);
  });

  it("reserves a stable daily key independently of changes to the appointments", async () => {
    const id = await dailyReservationId("1", "a@EXAMPLE.invalid ", "2027-01-01");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(id).toBe(await dailyReservationId("1", "a@example.invalid", "2027-01-01"));
    expect(id).not.toBe(await dailyReservationId("1", "a@example.invalid", "2027-01-02"));
    expect(id).not.toBe(await dailyReservationId("2", "a@example.invalid", "2027-01-01"));
  });

  it.each([
    ["2027-01-10T07:59:00Z", false], ["2027-01-10T08:00:00Z", true],
    ["2027-03-28T07:00:00Z", true], ["2027-07-10T06:59:00Z", false],
    ["2027-07-10T18:00:00Z", false], ["2027-10-31T08:00:00Z", true],
  ] as const)("uses the Zurich sending window at %s", (instant, allowed) => {
    expect(inDigestWindow(new Date(instant))).toBe(allowed);
  });

  it("keeps the correct cancellation links and escapes all user input", () => {
    const mail = renderDigest([base, { ...base, customer_action_token: null, title: "Cleaning" }],
      "<script>company</script>", "https://example.invalid");
    expect(mail.html).toContain('lang="fr"');
    expect(mail.html).toContain("Transport &lt;A&gt;");
    expect(mail.html).toContain("Cleaning");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("A@Example");
    expect(mail.html.match(/#t=/g)).toHaveLength(1);
    expect(mail.html).toContain("/termin/" + base.id + "/absagen?lang=fr#t=" + base.customer_action_token);
  });

  it("does not count a rejection or an unacknowledged request as sent and reuses the key", async () => {
    const provider = vi.fn().mockResolvedValueOnce(Response.json({ error: "rate" }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ id: "ok" }));
    vi.stubGlobal("fetch", provider);
    const mail = { from: "a@example.invalid", to: ["b@example.invalid"], subject: "tomorrow", html: "test", attachments: [] };
    await expect(sendDigest("fake", "day", mail)).rejects.toThrow("429");
    await expect(sendDigest("fake", "day", mail)).rejects.toThrow("acknowledgement");
    await sendDigest("fake", "day", mail);
    expect(provider.mock.calls.map(call => call[1].headers["Idempotency-Key"])).toEqual(Array(3).fill("appointment-day/day"));
  });
});
