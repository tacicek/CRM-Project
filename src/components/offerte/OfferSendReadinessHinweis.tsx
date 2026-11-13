import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/useI18n";
import { LOCALE_NAMES, type Locale } from "@/i18n/locale";
import { blockerText, blockerZiel, gruppiereBlocker } from "@/lib/offerSendBlockerText";
import { ladeLeadServiceTypeFuerOffer, ladeVorlagenBereitschaft } from "@/lib/offerSendReadinessInput";

interface OfferSendReadinessHinweisProps {
  companyId: string;
  /** Die im Formular gewählte KUNDENsprache — nicht die des Dashboards. */
  locale: Locale;
  /** Die Zahlungskondition, wie sie gerade im Formular steht. */
  paymentTerms: string;
  /** Erfassen: die Leistungsart der Anfrage. */
  leadServiceType?: string | null;
  /** Bearbeiten/Detail: die Leistungsart wird über die Offerte gefunden. */
  offerId?: string;
}

/**
 * Sagt beim ERFASSEN, was beim Senden fehlen wird.
 *
 * Bis 2026-11 erfuhr der Bediener erst nach „Senden", dass für eine
 * französische Offerte die AGB der Leistungsart nicht übersetzt sind — und dann
 * in einer Meldung, die er nicht verstand. Dieselbe Prüfung wie beim Senden
 * (`ladeVorlagenBereitschaft` → `buildOfferSendReadiness`), nur früher.
 */
export const OfferSendReadinessHinweis = ({
  companyId,
  locale,
  paymentTerms,
  leadServiceType,
  offerId,
}: OfferSendReadinessHinweisProps) => {
  const { t, locale: dashboardLocale } = useI18n();
  // Nur ob es eine eigene gibt, entscheidet — nicht jeder Tastendruck.
  const hatEigeneZahlungskondition = paymentTerms.trim() !== "";
  // Deutsch ist die Basissprache der Vorlagen: dafür kann nichts fehlen.
  const aktiv = locale !== "de";

  const { data, isError } = useQuery({
    queryKey: [
      "offer-send-readiness-vorlagen",
      companyId,
      offerId ?? null,
      leadServiceType ?? null,
      locale,
      hatEigeneZahlungskondition,
    ],
    queryFn: async () => {
      const serviceType = leadServiceType !== undefined
        ? leadServiceType
        : offerId
          ? await ladeLeadServiceTypeFuerOffer(offerId)
          : null;
      return ladeVorlagenBereitschaft({
        companyId,
        leadServiceType: serviceType,
        locale,
        ownPaymentTerms: hatEigeneZahlungskondition ? paymentTerms : null,
      });
    },
    enabled: aktiv,
    // Der Bediener trägt die Übersetzung im zweiten Tab nach (Link unten) und
    // kommt zurück: dann muss der Hinweis verschwinden, ohne Neuladen.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  if (!aktiv) return null;

  if (isError) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="text-xs text-muted-foreground">
          {t("offer.send.readiness.checkFailed", { locale: LOCALE_NAMES[locale] })}
        </AlertDescription>
      </Alert>
    );
  }

  if (!data || data.ok) return null;

  const gruppen = gruppiereBlocker(data.blockers);
  const ziele = [...new Set(gruppen.map(blockerZiel).filter((z): z is string => z !== null))];

  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle className="text-sm">
        {t("offer.send.readiness.title", { locale: LOCALE_NAMES[locale] })}
      </AlertTitle>
      <AlertDescription className="space-y-2 text-xs">
        <ul className="list-disc space-y-1 pl-4">
          {gruppen.map((g, i) => (
            <li key={i}>{blockerText(g, t, dashboardLocale)}</li>
          ))}
        </ul>
        <p className="text-muted-foreground">{t("offer.send.readiness.hint")}</p>
        {/* Neuer Tab: das Formular ist hier meist noch nicht gespeichert. */}
        {ziele.map((ziel) => (
          <Button key={ziel} asChild size="sm" variant="outline">
            <Link to={ziel} target="_blank" rel="noopener">
              {t("offer.send.blocked.action.openAgb")}
            </Link>
          </Button>
        ))}
      </AlertDescription>
    </Alert>
  );
};
