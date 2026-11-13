import type { Translator, MessageKey } from "@/i18n/translator";
import { LOCALE_NAMES, isLocale, type Locale } from "@/i18n/locale";
import { getServiceLabel } from "@/i18n/domain";
import type { ReadinessFinding } from "../../supabase/functions/_shared/offerSendReadiness.ts";

/**
 * Blocker in Sätze, die der Bediener lesen — und abarbeiten — kann.
 *
 * Die Prüfung selbst liefert SCHLÜSSEL, keine Sätze — sie läuft in zwei
 * Laufzeiten und darf keinen Katalog kennen. Übersetzt wird hier, in der
 * Sprache des BEDIENERS (`useT`), nicht in der des Kunden: er ist es, der die
 * Meldung liest und die fehlende Übersetzung nachträgt.
 *
 * Bis 2026-11 stand für eine Entsorgungs-Offerte auf Französisch zehnmal
 * „AGB · Titel / AGB · Inhalt" untereinander: ohne Abschnitt, ohne
 * Leistungsart, ohne Weg dorthin, und mit deutschen Feldnamen auch im
 * französischen Dashboard. Der Bediener hat die Meldung nicht verstanden und
 * die Offerte nicht gesendet. Deshalb: eine Zeile je ABSCHNITT, mit Namen, und
 * ein Ziel, das die Oberfläche anspringen kann.
 */

/** Alle Felder einer Zeile, die aus demselben Grund blockieren. */
export interface BlockerGruppe {
  code: ReadinessFinding["code"];
  entity: ReadinessFinding["entity"];
  entityId: string | null;
  label: string | null;
  scope: string | null;
  requestedLocale: string;
  messageKey: string;
  felder: string[];
}

export const gruppiereBlocker = (blockers: ReadonlyArray<ReadinessFinding>): BlockerGruppe[] => {
  const gruppen = new Map<string, BlockerGruppe>();
  for (const b of blockers) {
    // Ohne entityId ist die Zeile nicht zu unterscheiden — dann nicht zusammenlegen.
    const schluessel = b.entityId === null
      ? `${gruppen.size}|einzeln`
      : `${b.code}|${b.entity}|${b.entityId}`;
    const vorhanden = gruppen.get(schluessel);
    if (vorhanden) {
      if (!vorhanden.felder.includes(b.field)) vorhanden.felder.push(b.field);
      continue;
    }
    gruppen.set(schluessel, {
      code: b.code,
      entity: b.entity,
      entityId: b.entityId,
      label: b.label,
      scope: b.scope,
      requestedLocale: b.requestedLocale,
      messageKey: b.messageKey,
      felder: [b.field],
    });
  }
  return [...gruppen.values()];
};

const FELDNAMEN: Partial<Record<string, MessageKey>> = {
  title: "offer.send.blocked.field.title",
  content: "offer.send.blocked.field.content",
  payment_terms: "offer.send.blocked.field.paymentTerms",
  default_payment_terms: "offer.send.blocked.field.paymentTerms",
  language: "offer.send.blocked.field.language",
  attachment_locale: "offer.send.blocked.field.attachmentLocale",
  description: "offer.send.blocked.field.description",
};

const BEREICH: Record<ReadinessFinding["entity"], MessageKey> = {
  offer: "offer.send.blocked.entity.offer",
  offer_item: "offer.send.blocked.entity.offerItem",
  company: "offer.send.blocked.entity.company",
  agb_section: "offer.send.blocked.entity.agbSection",
  checklist_template: "offer.send.blocked.entity.checklist",
  leistungsuebersicht: "offer.send.blocked.entity.leistungsuebersicht",
  email: "offer.send.blocked.entity.email",
  pdf: "offer.send.blocked.entity.pdf",
  public_view: "offer.send.blocked.entity.publicView",
  attachment: "offer.send.blocked.entity.attachment",
};

const feldname = (feld: string, t: Translator): string => {
  const schluessel = FELDNAMEN[feld];
  return schluessel ? t(schluessel) : feld;
};

/** `AGB Entsorgung · «Haftung» (Titel, Inhalt)` — genau genug zum Finden. */
export const blockerOrt = (g: BlockerGruppe, t: Translator, locale: Locale): string => {
  const felder = g.felder.map((f) => feldname(f, t)).join(", ");
  if (g.entity === "agb_section") {
    return t("offer.send.blocked.where.agbSection", {
      service: g.scope ? getServiceLabel(g.scope, locale) : t("offer.send.blocked.entity.agbSection"),
      section: g.label ?? "—",
      fields: felder,
    });
  }
  return `${t(BEREICH[g.entity])} · ${felder}`;
};

const sprachname = (code: string): string => (isLocale(code) ? LOCALE_NAMES[code] : code);

export const blockerText = (g: BlockerGruppe, t: Translator, locale: Locale): string => {
  // Die Firmen-Zahlungskondition hat keine Übersetzungsquelle, die man
  // „ergänzen" könnte — sie gehört in die Offerte selbst.
  if (g.code === "GERMAN_FALLBACK" && g.entity === "company" && g.felder.includes("default_payment_terms")) {
    return t("offer.send.blocked.GERMAN_FALLBACK.paymentTerms", { locale: sprachname(g.requestedLocale) });
  }
  return t(g.messageKey as MessageKey, {
    field: blockerOrt(g, t, locale),
    locale: sprachname(g.requestedLocale),
  });
};

/**
 * Wo der Bediener das Fehlende nachträgt — `null`, wenn es dafür keine Seite
 * gibt. Die AGB-Ansicht der Einstellungen liest `tab` und `agb` aus der URL.
 */
export const blockerZiel = (g: Pick<BlockerGruppe, "entity" | "scope">): string | null => {
  if (g.entity !== "agb_section") return null;
  const params = new URLSearchParams({ tab: "offerten" });
  if (g.scope) params.set("agb", g.scope);
  return `/firma/einstellungen?${params.toString()}`;
};

/**
 * Alle Blocker, eine Zeile je Abschnitt. Bewusst vollständig und nicht
 * „und 3 weitere": wer drei Übersetzungen nachtragen muss, will alle drei auf
 * einmal sehen.
 */
export const blockerZeilen = (
  blockers: ReadonlyArray<ReadinessFinding>,
  t: Translator,
  locale: Locale,
): string[] => gruppiereBlocker(blockers).map((g) => blockerText(g, t, locale));

/** Das erste Ziel, das sich anspringen lässt — für den einen Knopf im Toast. */
export const erstesBlockerZiel = (blockers: ReadonlyArray<ReadinessFinding>): string | null => {
  for (const g of gruppiereBlocker(blockers)) {
    const ziel = blockerZiel(g);
    if (ziel) return ziel;
  }
  return null;
};
