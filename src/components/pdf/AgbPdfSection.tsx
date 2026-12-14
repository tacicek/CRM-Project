import { Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { documentI18nFor } from "@/i18n/documentLocale";
import type { Locale } from "@/i18n/locale";
import type { OfferAgbSection } from "./types/offer.types";

/**
 * Shared AGB (Allgemeine Geschäftsbedingungen) page for the offer PDF.
 *
 * Rendered as its own trailing A4 `<Page>` so it always starts fresh, appended by all three
 * templates (classic / modern / brief) — one component, no per-template copy. It is also
 * the single rendering used by the standalone AGB e-mail attachment (generateAgbPdf.tsx),
 * so both documents show byte-identical AGB output.
 *
 * `content` is treated as PLAIN TEXT with significant line breaks (`whiteSpace: pre-wrap`) —
 * the established contract of the shipping AGB.pdf. No HTML is interpreted.
 *
 * Order is preserved verbatim: every caller already queries `ORDER BY display_order`, so the
 * component must NOT re-sort. Empty / no sections → renders nothing.
 *
 * `contact` adds a firm footer (name · address · phone · e-mail, page x / y) to every AGB page.
 * Only the standalone AGB.pdf passes it: that file travels alone, so it has to say whose terms
 * these are. Inside the offer PDF the offer pages already carry the firm footer and the AGB
 * page there is unchanged. The AGB sections themselves are identical in both.
 */

/** Space reserved above the bottom edge for the contact footer. */
const CONTACT_FOOTER_BOTTOM_PT = 20;

/**
 * Line height of the AGB text, set on each text style — NOT on the Page. A Page-level
 * lineHeight is inherited by the fixed footer, and @react-pdf (renderer 4.3.2 / layout 4.4.2)
 * then drops the whole fixed View when it holds a dynamic `render` Text (the page number):
 * the footer silently vanishes from every page. The offer templates never set it on the Page
 * either, which is why their footer works.
 *
 * Absolute on purpose: @react-pdf multiplies a unitless lineHeight by the font size of the
 * style it sits in, so the former Page-level `1.45` resolved once to 1.45 × 10pt = 14.5pt and
 * every text (12pt / 16pt headings included) inherited that. "14.5pt" keeps the AGB layout
 * exactly as it was.
 */
const BODY_LINE_HEIGHT = "14.5pt";

const styles = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 28,
    paddingHorizontal: 24,
    fontSize: 10,
    color: "#111827",
  },
  header: {
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    paddingBottom: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: 700,
    marginBottom: 4,
    lineHeight: BODY_LINE_HEIGHT,
  },
  subtitle: {
    fontSize: 10,
    color: "#6B7280",
    lineHeight: BODY_LINE_HEIGHT,
  },
  section: {
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: 700,
    marginBottom: 4,
    color: "#111827",
    lineHeight: BODY_LINE_HEIGHT,
  },
  sectionText: {
    fontSize: 10,
    color: "#374151",
    whiteSpace: "pre-wrap",
    lineHeight: BODY_LINE_HEIGHT,
  },
  pageWithContact: {
    // footer (up to 2 lines of 8pt + top rule) must never be overlapped by section text
    paddingBottom: CONTACT_FOOTER_BOTTOM_PT + 34,
  },
  contactFooter: {
    position: "absolute",
    bottom: CONTACT_FOOTER_BOTTOM_PT,
    left: 24,
    right: 24,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  contactText: {
    flex: 1,
    fontSize: 8,
    color: "#6B7280",
    lineHeight: 1.35,
  },
  pageNumber: {
    fontSize: 8,
    color: "#6B7280",
    marginLeft: 12,
  },
});

/** The firm as printed in the AGB footer. Empty fields are left out. */
export interface AgbCompanyContact {
  name: string;
  street?: string | null;
  houseNumber?: string | null;
  plz?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
}

interface AgbPdfSectionProps {
  sections: OfferAgbSection[];
  /** Document (customer) language — the AGB chrome (title/subtitle) is translated with it. */
  locale: Locale;
  companyName?: string;
  /** Firm footer on every page — standalone AGB.pdf only (see the note above). */
  contact?: AgbCompanyContact;
}

/** Joins the non-empty parts; stored values are free text and may carry stray spaces. */
const joinParts = (parts: Array<string | null | undefined>, separator: string): string =>
  parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part.length > 0)
    .join(separator);

const contactLine = (contact: AgbCompanyContact): string => {
  const streetLine = joinParts([contact.street, contact.houseNumber], " ");
  const placeLine = joinParts([contact.plz, contact.city], " ");
  const address = joinParts([streetLine, placeLine], ", ");
  return joinParts([contact.name, address, contact.phone, contact.email], " · ");
};

export const AgbPdfSection = ({ sections, locale, companyName, contact }: AgbPdfSectionProps) => {
  if (!sections || sections.length === 0) return null;

  const { t } = documentI18nFor(locale);

  return (
    <Page size="A4" style={contact ? [styles.page, styles.pageWithContact] : styles.page} wrap>
      <View style={styles.header}>
        <Text style={styles.title}>{t("doc.agb.title")}</Text>
        <Text style={styles.subtitle}>
          {companyName
            ? t("doc.agb.subtitle", { company: companyName })
            : t("doc.agb.subtitleGeneric")}
        </Text>
      </View>

      {sections.map((section, index) => (
        <View key={section.id || `${section.title}-${index}`} style={styles.section} wrap>
          <Text style={styles.sectionTitle}>{section.title}</Text>
          <Text style={styles.sectionText}>{section.content}</Text>
        </View>
      ))}

      {contact ? (
        <View style={styles.contactFooter} fixed>
          <Text style={styles.contactText}>{contactLine(contact)}</Text>
          <Text
            style={styles.pageNumber}
            render={({ pageNumber, totalPages }) =>
              t("doc.footer.page", { page: pageNumber, total: totalPages })
            }
          />
        </View>
      ) : null}
    </Page>
  );
};
