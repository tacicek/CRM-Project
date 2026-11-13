import { describe, expect, it } from "vitest";
import { createTranslator } from "@/i18n/translator";
import {
  blockerZeilen,
  blockerZiel,
  erstesBlockerZiel,
  gruppiereBlocker,
} from "@/lib/offerSendBlockerText";
import type { ReadinessFinding } from "../../../supabase/functions/_shared/offerSendReadiness.ts";

const agbBefund = (id: string, field: string, label: string): ReadinessFinding => ({
  code: "GERMAN_FALLBACK",
  entity: "agb_section",
  entityId: id,
  field,
  requestedLocale: "fr",
  fallbackLocale: "de",
  messageKey: "offer.send.blocked.GERMAN_FALLBACK",
  focus: "einstellungen#agb",
  label,
  scope: "entsorgung",
});

// Der Fall vom 2026-11-03: fünf Entsorgungs-Abschnitte ohne fr, je Titel und Inhalt.
const zehn = ["Entsorgung", "Wertsachen", "Versicherung", "Pause", "Schlussworte"].flatMap((titel, i) => [
  agbBefund(`a${i}`, "title", titel),
  agbBefund(`a${i}`, "content", titel),
]);

describe("gruppiereBlocker", () => {
  it("macht aus Titel+Inhalt eines Abschnitts EINE Zeile", () => {
    const g = gruppiereBlocker(zehn);
    expect(g).toHaveLength(5);
    expect(g[0].felder).toEqual(["title", "content"]);
    expect(g[0].label).toBe("Entsorgung");
  });

  it("legt Befunde ohne entityId nicht zusammen", () => {
    const ohneId: ReadinessFinding = { ...agbBefund("x", "title", "X"), entityId: null };
    expect(gruppiereBlocker([ohneId, ohneId])).toHaveLength(2);
  });
});

describe("blockerZeilen", () => {
  it("nennt Leistungsart, Abschnitt und Felder in der Sprache des Bedieners", () => {
    const de = blockerZeilen(zehn, createTranslator("de"), "de");
    expect(de).toHaveLength(5);
    expect(de[0]).toContain("AGB Entsorgung");
    expect(de[0]).toContain("«Entsorgung»");
    expect(de[0]).toContain("Titel, Inhalt");
    expect(de[0]).toContain("Français");

    const fr = blockerZeilen(zehn, createTranslator("fr"), "fr");
    expect(fr[1]).toContain("Wertsachen");
    expect(fr[1]).toContain("Titre, Contenu");
    expect(fr[1]).not.toContain("Titel");
  });

  it("schickt die Firmen-Zahlungskondition in die Offerte, nicht in eine Übersetzung", () => {
    const zeilen = blockerZeilen(
      [{
        code: "GERMAN_FALLBACK", entity: "company", entityId: "f1", field: "default_payment_terms",
        requestedLocale: "fr", fallbackLocale: "de", messageKey: "offer.send.blocked.GERMAN_FALLBACK",
        focus: null, label: null, scope: null,
      }],
      createTranslator("de"),
      "de",
    );
    expect(zeilen[0]).toContain("in der Offerte");
  });
});

describe("blockerZiel", () => {
  it("öffnet die AGB der richtigen Leistungsart", () => {
    expect(blockerZiel({ entity: "agb_section", scope: "entsorgung" }))
      .toBe("/firma/einstellungen?tab=offerten&agb=entsorgung");
    expect(blockerZiel({ entity: "agb_section", scope: null })).toBe("/firma/einstellungen?tab=offerten");
  });

  it("hat für Dinge ohne Bearbeitungsseite kein Ziel", () => {
    expect(blockerZiel({ entity: "company", scope: null })).toBeNull();
    expect(blockerZiel({ entity: "pdf", scope: null })).toBeNull();
  });

  it("erstesBlockerZiel überspringt Befunde ohne Ziel", () => {
    const zahlung: ReadinessFinding = { ...agbBefund("f", "default_payment_terms", ""), entity: "company", scope: null };
    expect(erstesBlockerZiel([zahlung, ...zehn])).toBe("/firma/einstellungen?tab=offerten&agb=entsorgung");
    expect(erstesBlockerZiel([zahlung])).toBeNull();
  });
});
