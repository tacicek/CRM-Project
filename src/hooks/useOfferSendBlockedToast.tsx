import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useI18n } from "@/i18n/useI18n";
import { blockerZeilen, erstesBlockerZiel } from "@/lib/offerSendBlockerText";
import type { ReadinessFinding } from "../../supabase/functions/_shared/offerSendReadiness.ts";

/**
 * Der eine Toast für „diese Offerte kann so nicht hinaus".
 *
 * Stand bis 2026-11 viermal kopiert (Liste, Detail, Erstellen, Bearbeiten) —
 * als Fliesstext ohne Weg zur Quelle. Jetzt: eine Zeile je Abschnitt und ein
 * Knopf, der die AGB der richtigen Leistungsart öffnet. Lang sichtbar, weil man
 * ihn lesen und anklicken können muss.
 */
export const useOfferSendBlockedToast = () => {
  const { toast } = useToast();
  const { t, locale } = useI18n();
  const navigate = useNavigate();

  return useCallback(
    (blockers: ReadonlyArray<ReadinessFinding>) => {
      const ziel = erstesBlockerZiel(blockers);
      toast({
        title: t("offer.send.blocked.title"),
        description: (
          <ul className="list-disc space-y-1 pl-4">
            {blockerZeilen(blockers, t, locale).map((zeile, i) => (
              <li key={i}>{zeile}</li>
            ))}
          </ul>
        ),
        variant: "destructive",
        duration: 20000,
        action: ziel ? (
          <Button size="sm" variant="outline" onClick={() => navigate(ziel)}>
            {t("offer.send.blocked.action.openAgb")}
          </Button>
        ) : undefined,
      });
    },
    [toast, t, locale, navigate],
  );
};
