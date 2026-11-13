import { supabase } from "@/integrations/supabase/client";
import {
  buildOfferSendReadiness,
  evaluateOfferSendReadiness,
  type ReadinessResult,
} from "../../supabase/functions/_shared/offerSendReadiness.ts";
import { resolveLocalizedRowField } from "../../supabase/functions/_shared/localizedRow.ts";
import { normalizeServiceTypeForAgb } from "../../supabase/functions/_shared/agbServiceType.ts";

/**
 * Die Sendebereitschaft aus Sicht des Browsers.
 *
 * ZWEI PRUEFUNGEN, EIN VERTRAG
 *
 * Die MASSGEBLICHE Pruefung sitzt in `send-offer` — daran kommt weder ein
 * veralteter Bundle noch ein direkter Aufruf vorbei. Diese hier ist die
 * schnelle: sie sagt dem Bediener, was fehlt, BEVOR PDFs erzeugt und eine
 * Anfrage gestellt wird — und, seit 2026-11, schon beim Erfassen der Offerte.
 *
 * Beide bauen ihre Eingabe mit `buildOfferSendReadiness` aus `_shared/` und
 * suchen die AGB mit `normalizeServiceTypeForAgb` aus `_shared/`. Bis 2026-11
 * baute diese Datei ihre Slots selbst, und die Leistungsart normalisierten
 * Browser und Server verschieden (Ledger E-04) — zwei Prüfungen, die für
 * dieselbe Offerte verschiedene Antworten geben konnten.
 *
 * WAS SIE PRUEFT — UND WARUM NICHT MEHR
 *
 * Titel und Positionstexte sind beim Anlegen in der Kundensprache eingefroren
 * worden. Ihre Herkunft laesst sich hier nicht mehr belegen, und ein Blocker
 * auf Verdacht hielte jede richtige Offerte auf. Geprueft wird, was zur
 * Sendezeit noch aus einer Vorlage geholt wird: Zahlungskondition und AGB.
 * Über die Anhänge sagt sie nichts — die gibt es hier noch nicht.
 */

export type { ReadinessFinding, ReadinessResult } from "../../supabase/functions/_shared/offerSendReadiness.ts";

export interface VorlagenKontext {
  companyId: string;
  /** `leads.service_type`, roh — normalisiert wird hier. */
  leadServiceType: string | null;
  /** Die Kundensprache, ungeprüft (`offers.language` oder die Auswahl im Formular). */
  locale: unknown;
  /** Die Zahlungskondition auf der Offerte selbst. Leer → es greift die Firmenspalte. */
  ownPaymentTerms: string | null;
}

/**
 * Bereitschaft der VORLAGEN für eine Sprache — braucht keine gespeicherte
 * Offerte. Damit warnt das Erfassen-Formular, sobald Französisch gewählt wird,
 * statt erst beim Klick auf „Senden".
 */
export const ladeVorlagenBereitschaft = async (k: VorlagenKontext): Promise<ReadinessResult> => {
  const eigene = (k.ownPaymentTerms ?? "").trim();

  let paymentTerms: string | null = eigene === "" ? null : eigene;
  if (paymentTerms === null) {
    const { data: firma, error } = await supabase
      .from("companies")
      .select("default_payment_terms")
      .eq("id", k.companyId)
      .maybeSingle();
    if (error) throw error;
    paymentTerms = firma?.default_payment_terms ?? null;
  }

  const agbServiceType = k.leadServiceType ? normalizeServiceTypeForAgb(k.leadServiceType) : null;
  let agbSections: Array<Record<string, unknown>> = [];
  if (agbServiceType) {
    const { data, error } = await supabase
      .from("agb_sections")
      .select("id, title, content, display_order, translations")
      .eq("company_id", k.companyId)
      .eq("service_type", agbServiceType)
      .eq("is_active", true)
      .order("display_order", { ascending: true });
    // Ein Lesefehler ist kein „keine AGB" — sonst meldete die Prüfung grün.
    if (error) throw error;
    agbSections = (data ?? []) as unknown as Array<Record<string, unknown>>;
  }

  return buildOfferSendReadiness(
    {
      offerLanguage: k.locale,
      paymentTerms,
      paymentTermsFromOfferRow: eigene !== "",
      companyId: k.companyId,
      agbServiceType,
      agbSections,
      declaredAttachmentLocale: k.locale,
      hasAttachments: false,
    },
    resolveLocalizedRowField,
  );
};

/** Die Leistungsart der Anfrage hinter einer gespeicherten Offerte. */
export const ladeLeadServiceTypeFuerOffer = async (offerId: string): Promise<string | null> => {
  const { data, error } = await supabase
    .from("offers")
    .select("leads(service_type)")
    .eq("id", offerId)
    .maybeSingle();
  if (error) throw error;
  return (data?.leads as { service_type?: string | null } | null)?.service_type ?? null;
};

export const ladeOfferSendReadiness = async (offerId: string): Promise<ReadinessResult> => {
  const { data: offer, error } = await supabase
    .from("offers")
    .select("id, language, payment_terms, company_id, lead_id, leads(service_type)")
    .eq("id", offerId)
    .maybeSingle();

  if (error) throw error;
  if (!offer) {
    // Keine Zeile — die Sprache ist dann erst recht nicht bekannt. Fail closed.
    return evaluateOfferSendReadiness({ requestedLocale: null, slots: [] });
  }

  return ladeVorlagenBereitschaft({
    companyId: offer.company_id,
    leadServiceType: (offer.leads as { service_type?: string | null } | null)?.service_type ?? null,
    locale: offer.language,
    ownPaymentTerms: offer.payment_terms,
  });
};
