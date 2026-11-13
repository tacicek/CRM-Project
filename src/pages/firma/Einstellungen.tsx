import { Helmet } from "react-helmet-async";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Loader2, Save, Building2, Bell, FileText, MessageSquare, CheckCircle, Mail, Bot, Languages, Inbox, Copy } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { SecretKeyField, type SecretStatus } from "@/components/firma/SecretKeyField";
import { INBOUND_WEBHOOK_EVENT, buildInboundWebhookUrl } from "@/lib/inboundEmailWebhook";
import { fetchCompanyById } from "@/lib/fetchCompanyById";
import { assertSameTenant, createTenantScopedDebounce, tenantBound } from "@/lib/tenantBoundWrite";
import { antwortGehoertNochZumMandanten } from "@/lib/aktiverMandant";
import { useAuth } from "@/hooks/useAuth";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useToast } from "@/hooks/use-toast";
import { useI18n } from "@/i18n/useI18n";
import { LOCALES, LOCALE_NAMES, toLocale } from "@/i18n/locale";
import { getServiceLabel } from "@/i18n/domain";
import { LogoUpload } from "@/components/firma/LogoUpload";
import { SignatureUpload } from "@/components/firma/SignatureUpload";
import { AgbSectionEditor } from "@/components/firma/AgbSectionEditor";
import { ReminderSettings } from "@/components/firma/ReminderSettings";
import { CalendarFeedSettings } from "@/components/firma/CalendarFeedSettings";
import { cn } from "@/lib/utils";
interface Company {
  id: string;
  company_name: string;
  legal_name: string | null;
  email: string;
  phone: string | null;
  website: string | null;
  street: string | null;
  house_number: string | null;
  plz: string;
  city: string;
  canton: string | null;
  notification_email: string | null;
  notification_phone: string | null;
  logo_url: string | null;
  signature_url: string | null;
  mwst_number: string | null;
  iban: string | null;
  default_terms_and_conditions: string | null;
  default_payment_terms: string | null;
  primary_color: string | null;
  pdf_template: string | null;
  /** Dashboard-Sprache der Firma (de | fr | en) — NICHT die Sprache der Kundendokumente. */
  default_language: string | null;
  twilio_enabled: boolean | null;
  twilio_phone_number: string | null;
  sms_reminders_enabled: boolean | null;
  resend_enabled: boolean | null;
  resend_from_email: string | null;
  resend_from_name: string | null;
  lead_sharing_preference: 'only_1' | 'only_3' | 'only_5' | 'both' | null;
}





// Der Entwurf haengt an der FIRMA, nicht an der Sitzung. Bis 2026-08-28 stand er
// unter einem festen Schluessel: wer die Einstellungen der Firma A halb ausfuellte
// und dann zu B wechselte, bekam den A-Entwurf in das B-Formular gespielt — und
// beim Speichern in B-Zeilen geschrieben.
//
// Der Schluessel kommt aus `company.id` — der Zeile, aus der die Werte
// TATSAECHLICH stammen —, nicht aus dem Kontextwert. Die beiden laufen beim
// Wechsel auseinander: `activeCompanyId` springt sofort auf B, `company` traegt
// bis zum Ende der Abfrage noch A. Ein an den Kontext gebundener Schluessel
// haette in genau diesem Fenster A-Werte unter B abgelegt.
const profileDraftKey = (companyId: string) => `einstellungen_profile_draft:${companyId}`;

// Die Spalten, die `interface Company` oben nennt. Vorher stand hier `*`. Die
// Zugangsdaten sind 2026-07-27 aus `companies` nach `company_secrets` gezogen
// worden, WEIL sie im Browser lesbar waren (20260727160000) — ein `*` holt die
// naechste solche Spalte automatisch zurueck.
const EINSTELLUNGEN_FIRMA_SELECT = [
  "id", "company_name", "legal_name", "email", "phone", "website",
  "street", "house_number", "plz", "city", "canton",
  "notification_email", "notification_phone",
  "logo_url", "signature_url", "mwst_number", "iban",
  "default_terms_and_conditions", "default_payment_terms",
  "primary_color", "pdf_template", "default_language",
  "twilio_enabled", "twilio_phone_number", "sms_reminders_enabled",
  "resend_enabled", "resend_from_email", "resend_from_name",
  "lead_sharing_preference",
].join(", ");

const PROFILE_DRAFT_FIELDS = [
  "company_name", "legal_name", "email", "phone", "website",
  "street", "house_number", "plz", "city", "canton",
  "notification_email", "notification_phone",
  "mwst_number", "iban",
  "default_terms_and_conditions", "default_payment_terms",
  "primary_color", "pdf_template", "default_language",
] as const;

const SETTINGS_TABS = ["profile", "notifications", "email", "sms", "reminders", "offerten", "ki", "calendar"] as const;

const FirmaEinstellungen = () => {
  const { user } = useAuth();
  // Der ausgewaehlte Mandant ist die einzige Firmenquelle unter /firma.
  const { companyId: activeCompanyId, refresh: refreshCompanyContext } = useCompanyContext();
  const { t, locale } = useI18n();
  const { toast } = useToast();
  // Sprungziel aus einer blockierten Offerte: `?tab=offerten&agb=entsorgung`
  // öffnet direkt die AGB der Leistungsart, deren Übersetzung fehlt.
  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const initialTab = SETTINGS_TABS.find((tab) => tab === tabParam) ?? "profile";
  const [company, setCompany] = useState<Company | null>(null);
  const [selectedTemplateService, setSelectedTemplateService] = useState<string>(
    () => searchParams.get("agb")?.trim() || "umzug",
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingTwilio, setIsSavingTwilio] = useState(false);
  const [isSavingResend, setIsSavingResend] = useState(false);
  const [isTestingEmail, setIsTestingEmail] = useState(false);
  const [aiProvider, setAiProvider] = useState<"anthropic" | "openai" | "gemini">("anthropic");
  /**
   * Zustand der hinterlegten Schluessel — NUR "gesetzt" und die letzten vier
   * Zeichen. Die Werte selbst verlassen den Server nicht mehr.
   */
  const [secretStatus, setSecretStatus] = useState<Record<string, SecretStatus>>({});
  /** Empfangsadresse des E-Mail-Eingangs. Kein Geheimnis, sondern eine Zuordnung. */
  const [inboundAlias, setInboundAlias] = useState<string | null>(null);

  /**
   * Die Webhook-Adresse wird abgeleitet, nicht gespeichert: sie ergibt sich aus
   * der Serveradresse und dem festen Namen der Edge Function. Zwei Ablagen fuer
   * denselben Wert waeren zwei Wahrheiten.
   */
  const webhookUrl = useMemo(
    () => buildInboundWebhookUrl(import.meta.env.VITE_SUPABASE_URL),
    [],
  );
  const [anthropicModel, setAnthropicModel] = useState("");
  const [openaiModel, setOpenaiModel] = useState("");
  const [geminiModel, setGeminiModel] = useState("");
  const [isSavingAiSettings, setIsSavingAiSettings] = useState(false);

  // Draft tracking: user's unsaved profile changes persist across navigation
  const [isDirty, setIsDirty] = useState(false);
  const entwurfSchreiber = useMemo(
    () =>
      createTenantScopedDebounce<Record<string, unknown>>({
        delayMs: 600,
        write: (tenantId, entwurf) => {
          try {
            sessionStorage.setItem(profileDraftKey(tenantId), JSON.stringify(entwurf));
          } catch {
            /* privater Modus o. ae. — ein fehlender Entwurf ist kein Datenverlust */
          }
        },
      }),
    [],
  );

  // Update a profile field and mark form as dirty
  const setProfileField = useCallback(<K extends keyof Company>(field: K, value: Company[K]) => {
    setCompany(prev => prev ? { ...prev, [field]: value } : null);
    setIsDirty(true);
  }, []);

  // Save draft to sessionStorage (debounced 600ms) when form is dirty.
  //
  // Mandant und Nutzlast reisen im selben Paket: `createTenantScopedDebounce`
  // gibt dem Schreibvorgang die `tenantId`, die beim PLANEN galt — nicht die,
  // die beim Ausloesen des Timers gerade aktuell ist. Genau dort lag der
  // Befund: der Schluessel kam aus dem Kontext (springt sofort auf B), die
  // Werte aus der geladenen Zeile (bleibt bis zum Ende der Abfrage A).
  useEffect(() => {
    if (!isDirty || !company?.id) return;
    entwurfSchreiber.schedule(
      tenantBound(
        company.id,
        Object.fromEntries(PROFILE_DRAFT_FIELDS.map(f => [f, company[f as keyof Company]])),
      ),
    );
    return () => entwurfSchreiber.cancel();
  }, [company, isDirty, entwurfSchreiber]);

  // Mandantenwechsel: das Formular gehoert ab sofort einer anderen Firma. Den
  // alten Satz stehen zu lassen hiesse, A-Werte unter der Ueberschrift B
  // anzuzeigen — und `handleSaveProfile` schreibt mit `.eq("id", company.id)`,
  // also in die Zeile, die gerade im Zustand liegt. Erst leeren, dann laden.
  useEffect(() => {
    setCompany(null);
    setIsDirty(false);
    entwurfSchreiber.cancel();
  }, [activeCompanyId, entwurfSchreiber]);

  // For AGB template selector only — keys must match the service_type values
  // stored on leads (e.g. "malerarbeit" singular, NOT "malerarbeiten").

  // Category labels for service catalog


  /**
   * Zustand der Zugangsschluessel holen. Antwortet mit "gesetzt" und den letzten
   * vier Zeichen — nie mit dem Wert. Deshalb gibt es hier auch keinen State,
   * in dem ein Klartext-Schluessel liegen koennte.
   */
  /**
   * Adresse in die Zwischenablage legen.
   *
   * `navigator.clipboard` gibt es nur in sicheren Kontexten; ohne HTTPS wirft
   * der Aufruf. Statt dann still nichts zu tun, sagt die Oberflaeche es —
   * markieren und von Hand kopieren geht immer noch.
   */
  const kopieren = useCallback(async (wert: string) => {
    try {
      await navigator.clipboard.writeText(wert);
      toast({ title: t("settings.inbound.copied") });
    } catch {
      toast({ title: t("settings.inbound.copyFailed"), variant: "destructive" });
    }
  }, [t, toast]);

  const loadSecretStatus = useCallback(async (companyId: string) => {
    const { data, error } = await supabase.functions.invoke("company-secrets", {
      body: { company_id: companyId, action: "status" },
    });
    if (error || !data?.status) return;
    setSecretStatus(data.status as Record<string, SecretStatus>);
    if (typeof data.ai_provider === "string") {
      setAiProvider(data.ai_provider as "anthropic" | "openai" | "gemini");
    }
    setInboundAlias(typeof data.inbound_email_alias === "string" ? data.inbound_email_alias : null);
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      if (!user) return;
      // Ohne aufgeloesten Mandanten wird nicht geladen — die Einstellungen
      // schreiben in `companies`, und in WELCHE Zeile darf nicht geraten werden.
      if (!activeCompanyId) return;
      // Der Mandant, fuer den DIESER Lauf laedt. Beim Eintreffen der Antwort
      // wird verglichen: eine ueberholte A-Antwort darf den B-Bildschirm nicht
      // fuellen. Der verzoegerte SCHREIBvorgang war abgesichert, der LESEweg
      // nicht — gefunden von der unabhaengigen Durchsicht am 2026-08-28.
      const geladenFuer = activeCompanyId;

      try {
        // Get company — GENAU der aktive Mandant.
        const companyData = await fetchCompanyById<Company>({
          companyId: activeCompanyId,
          select: EINSTELLUNGEN_FIRMA_SELECT,
        });

        if (!companyData) return;

        // Zustand der Schluessel getrennt holen (Werte bleiben serverseitig).
        void loadSecretStatus(companyData.id);

        // Load existing AI settings
        const { data: aiRows } = await supabase
          .from("api_keys")
          .select("key_name, key_value")
          .eq("company_id", companyData.id)
          .in("key_name", [
            "ai_provider", "anthropic_model", "openai_model", "gemini_model",
          ]);
        // Nur noch die NICHT geheimen Einstellungen. Die Schluessel selbst
        // werden bewusst nicht mehr geladen — ihr Zustand kommt aus
        // loadSecretStatus() als "gesetzt + letzte vier Zeichen".
        for (const row of (aiRows ?? [])) {
          if (row.key_name === "ai_provider")     setAiProvider(row.key_value as "anthropic" | "openai" | "gemini");
          if (row.key_name === "anthropic_model") setAnthropicModel(row.key_value);
          if (row.key_name === "openai_model")    setOpenaiModel(row.key_value);
          if (row.key_name === "gemini_model")    setGeminiModel(row.key_value);
        }

        // Restore unsaved draft if user navigated away before saving
        // Der Entwurf wird unter der ID der GELADENEN Zeile gesucht, nicht unter
        // dem Kontextwert — sonst koennte hier der Entwurf einer anderen Firma
        // ueber die frisch geladenen Werte gelegt werden.
        // Ueberholt? Dann gehoert diese Antwort einem anderen Bildschirm.
        if (!antwortGehoertNochZumMandanten(geladenFuer, activeCompanyId)) return;

        const savedDraft = sessionStorage.getItem(profileDraftKey(companyData.id));
        if (savedDraft) {
          try {
            const draft = JSON.parse(savedDraft);
            setCompany({ ...companyData, ...draft });
            setIsDirty(true);
          } catch {
            setCompany(companyData);
            setIsDirty(false);
          }
        } else {
          setCompany(companyData);
          // Kein Entwurf heisst: das Formular steht auf dem gespeicherten Stand.
          // Ohne dieses Zuruecksetzen bliebe ein `isDirty` aus der vorigen Firma
          // stehen und der Speichern-Knopf verspraeche ungespeicherte Aenderungen,
          // die es nicht gibt.
          setIsDirty(false);
        }
      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [user, activeCompanyId, loadSecretStatus]);

  const handleSaveProfile = async () => {
    if (!company) return;

    // Nutzlast und Ziel muessen denselben Mandanten tragen. Die Werte kommen aus
    // `company` (der geladenen Zeile), der aktive Mandant aus dem Kontext — beide
    // richtig, beide zu verschiedenen Zeitpunkten entstanden. Weichen sie ab,
    // waere das Ergebnis ein Schreibvorgang mit zwei plausibel aussehenden
    // Haelften. Hier wird daraus ein Fehler.
    let zielFirma: string;
    try {
      zielFirma = assertSameTenant(company.id, activeCompanyId);
    } catch {
      toast({
        title: t("common.error"),
        description: t("settings.toast.tenantMismatch"),
        variant: "destructive",
      });
      return;
    }

    setIsSaving(true);

    try {
      const { error } = await supabase
        .from("companies")
        .update({
          company_name: company.company_name,
          legal_name: company.legal_name,
          email: company.email,
          phone: company.phone,
          website: company.website,
          street: company.street,
          house_number: company.house_number,
          plz: company.plz,
          city: company.city,
          canton: company.canton,
          notification_email: company.notification_email,
          notification_phone: company.notification_phone,
          mwst_number: company.mwst_number,
          iban: company.iban,
          default_terms_and_conditions: company.default_terms_and_conditions,
          default_payment_terms: company.default_payment_terms,
          primary_color: company.primary_color,
          // Spalte ist NOT NULL DEFAULT 'classic' — null (z. B. alter Draft) fällt auf den Default zurück
          pdf_template: company.pdf_template ?? "classic",
          // Spalte ist NOT NULL DEFAULT 'de'; toLocale() verwirft unbekannte Werte
          default_language: toLocale(company.default_language),
        })
        .eq("id", zielFirma);

      if (error) throw error;

      // Clear draft — changes are now saved to DB
      sessionStorage.removeItem(profileDraftKey(zielFirma));
      setIsDirty(false);

      // Die Dashboard-Sprache kommt aus dem CompanyContext (activeCompany.default_language).
      // Ohne dieses Refresh bliebe der Context auf dem alten Wert und die soeben gespeicherte
      // Firmensprache würde erst nach einem Reload sichtbar.
      await refreshCompanyContext();

      toast({
        title: t("common.success"),
        description: t("settings.profile.saved"),
      });
    } catch (error) {
      console.error("Error saving profile:", error);
      toast({
        title: t("common.error"),
        description: t("settings.saveFailed"),
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveTwilioSettings = async () => {
    if (!company) return;
    setIsSavingTwilio(true);

    try {
      const { error } = await supabase
        .from("companies")
        .update({
          twilio_enabled: company.twilio_enabled,
          twilio_phone_number: company.twilio_phone_number,
          sms_reminders_enabled: company.sms_reminders_enabled,
        })
        .eq("id", company.id);

      if (error) throw error;

      toast({
        title: t("common.success"),
        description: t("settings.sms.saved"),
      });
    } catch (error) {
      console.error("Error saving Twilio settings:", error);
      toast({
        title: t("common.error"),
        description: t("settings.sms.saveFailed"),
        variant: "destructive",
      });
    } finally {
      setIsSavingTwilio(false);
    }
  };


  /** Einen Schluessel setzen oder (bei null) entfernen. */
  const saveSecret = useCallback(async (field: string, value: string | null) => {
    if (!company) return;
    const { error } = await supabase.functions.invoke("company-secrets", {
      body: { company_id: company.id, action: "set", values: { [field]: value } },
    });
    if (error) {
      toast({
        title: t("common.error"),
        description: t("settings.secret.saveFailed"),
        variant: "destructive",
      });
      return;
    }
    toast({
      title: value === null ? t("settings.secret.removed") : t("settings.secret.saved"),
    });
    await loadSecretStatus(company.id);
  }, [company, toast, t, loadSecretStatus]);

  const upsertApiKey = async (keyName: string, keyValue: string) => {
    if (!company) return;
    const { error } = await supabase
      .from("api_keys")
      .upsert({ company_id: company.id, key_name: keyName, key_value: keyValue }, { onConflict: "company_id,key_name" });
    if (error) throw error;
  };


  const handleSaveAiSettings = async () => {
    if (!company) return;
    setIsSavingAiSettings(true);
    try {
      await upsertApiKey("ai_provider", aiProvider);
      if (anthropicModel.trim()) await upsertApiKey("anthropic_model", anthropicModel.trim());
      if (openaiModel.trim()) await upsertApiKey("openai_model", openaiModel.trim());
      if (geminiModel.trim()) await upsertApiKey("gemini_model", geminiModel.trim());
      toast({ title: t("common.success"), description: t("settings.ki.saved") });
    } catch (err) {
      console.error("Error saving AI settings:", err);
      toast({ title: t("common.error"), description: t("settings.ki.saveFailed"), variant: "destructive" });
    } finally {
      setIsSavingAiSettings(false);
    }
  };

  const handleSaveResendSettings = async () => {
    if (!company) return;
    setIsSavingResend(true);

    try {
      const { error } = await supabase
        .from("companies")
        .update({
          resend_enabled: company.resend_enabled,
          resend_from_email: company.resend_from_email,
          resend_from_name: company.resend_from_name,
        })
        .eq("id", company.id);

      if (error) throw error;

      toast({
        title: t("common.success"),
        description: t("settings.email.saved"),
      });
    } catch (error) {
      console.error("Error saving Resend settings:", error);
      toast({
        title: t("common.error"),
        description: t("settings.email.saveFailed"),
        variant: "destructive",
      });
    } finally {
      setIsSavingResend(false);
    }
  };

  const handleTestResendEmail = async () => {
    if (!company || !secretStatus.resend_api_key?.configured || !company.resend_from_email) {
      toast({
        title: t("common.error"),
        description: t("settings.email.testMissingConfig"),
        variant: "destructive",
      });
      return;
    }

    setIsTestingEmail(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        toast({
          title: t("settings.email.sessionExpired"),
          description: t("settings.email.sessionExpiredDescription"),
          variant: "destructive",
        });
        setIsTestingEmail(false);
        return;
      }

      const { data, error } = await supabase.functions.invoke('test-resend-email', {
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: {
          company_id: company.id,
          to_email: company.notification_email || company.resend_from_email || company.email,
        }
      });

      if (error) throw error;

      if (data?.error) {
        throw new Error(data.error);
      }

      toast({
        title: t("settings.email.testSuccess"),
        description: t("settings.email.testSuccessDescription", {
          email: company.notification_email || company.resend_from_email || company.email,
        }),
      });
    } catch (error: unknown) {
      console.error("Error testing Resend email:", error);
      toast({
        title: t("settings.email.testFailed"),
        description: error instanceof Error ? error.message : t("settings.email.testFailedDescription"),
        variant: "destructive",
      });
    } finally {
      setIsTestingEmail(false);
    }
  };

  // AGB-Vorlagen sind nach service_type geschlüsselt; die Anzeige folgt der Dashboard-Sprache.
  const availableServices = useMemo(
    () =>
      ["umzug", "reinigung", "raeumung", "transport", "lagerung", "entsorgung", "sonstige"].map(
        (type) => ({ type, label: getServiceLabel(type, locale) })
      ),
    [locale]
  );

  if (isLoading) {
    return (
      <>
        <Helmet>
          <title>{t("settings.pageTitle")}</title>
        </Helmet>
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-secondary" />
          </div>
      </>
    );
  }

  if (!company) {
    return (
      <>
        <Helmet>
          <title>{t("settings.pageTitle")}</title>
        </Helmet>
          <div className="text-center py-12 text-muted-foreground">
            {t("settings.companyNotFound")}
          </div>
      </>
    );
  }

  return (
    <>
      <Helmet>
        <title>{t("settings.pageTitle")}</title>
      </Helmet>
        <div className="space-y-6">
          {/* Folk-style header */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
            <span className="text-4xl leading-none">⚙️</span>
            <div className="flex-1">
              <h1 className="text-2xl font-bold tracking-tight text-folk-ink">{t("settings.title")}</h1>
              <p className="mt-1 text-[15px] text-folk-ink2">
                {t("settings.subtitle")}
              </p>
            </div>
          </div>

          <Tabs defaultValue={initialTab} className="w-full">
            <TabsList className="mb-4 flex-wrap h-auto gap-1">
              <TabsTrigger value="profile">{t("settings.tab.profile")}</TabsTrigger>
              <TabsTrigger value="notifications">{t("settings.tab.notifications")}</TabsTrigger>
              <TabsTrigger value="email">{t("settings.tab.email")} (Resend)</TabsTrigger>
              <TabsTrigger value="sms">{t("settings.tab.sms")} (Twilio)</TabsTrigger>
              <TabsTrigger value="reminders">{t("settings.tab.reminders")}</TabsTrigger>
              <TabsTrigger value="offerten">{t("settings.tab.agb")}</TabsTrigger>
              <TabsTrigger value="ki">{t("settings.tab.ki")}</TabsTrigger>
              <TabsTrigger value="calendar">{t("settings.tab.calendar")}</TabsTrigger>
            </TabsList>

            <TabsContent value="profile">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Building2 className="w-5 h-5" />
                    {t("settings.profile.title")}
                  </CardTitle>
                  <CardDescription>
                    {t("settings.profile.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Logo Upload */}
                  {user && (
                    <LogoUpload
                      currentLogoUrl={company.logo_url}
                      userId={user.id}
                      companyId={company.id}
                      onLogoChange={(newUrl) =>
                        setCompany({ ...company, logo_url: newUrl })
                      }
                    />
                  )}

                  <Separator />

                  {/* Signature Upload */}
                  {user && (
                    <SignatureUpload
                      currentSignatureUrl={company.signature_url}
                      userId={user.id}
                      companyId={company.id}
                      onSignatureChange={(newUrl) =>
                        setCompany({ ...company, signature_url: newUrl })
                      }
                    />
                  )}

                  <Separator />

                  {/* Primary Color */}
                  <div className="flex items-center gap-4">
                    <div className="flex-1">
                      <Label htmlFor="primary_color">{t("settings.profile.primaryColor")}</Label>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.profile.primaryColorHint")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        id="primary_color"
                        type="color"
                        value={company.primary_color || "#3b82f6"}
                        onChange={(e) =>
                          setProfileField("primary_color", e.target.value)
                        }
                        className="w-14 h-10 p-1 cursor-pointer"
                      />
                      <Input
                        type="text"
                        value={company.primary_color || "#3b82f6"}
                        onChange={(e) =>
                          setProfileField("primary_color", e.target.value)
                        }
                        className="w-24 font-mono text-sm"
                        maxLength={7}
                        placeholder="#3b82f6"
                      />
                    </div>
                  </div>

                  <Separator />

                  {/* Offerte PDF-Vorlage */}
                  <div className="space-y-3">
                    <div>
                      <Label>{t("settings.pdf.offerTitle")}</Label>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.pdf.hint")}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {([
                        { id: "classic", label: t("settings.pdf.classic"), desc: t("settings.pdf.classicDesc") },
                        { id: "modern", label: t("settings.pdf.modern"), desc: t("settings.pdf.modernDesc") },
                      ] as const).map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          onClick={() => setProfileField("pdf_template", template.id)}
                          className={cn(
                            "flex flex-col items-start p-3 rounded-lg border-2 text-left transition-all",
                            (company.pdf_template ?? "classic") === template.id
                              ? "bg-gradient-to-br from-teal-50 to-emerald-50 border-teal-300"
                              : "border-border hover:border-muted-foreground/30"
                          )}
                        >
                          <span className="font-medium text-sm">{template.label}</span>
                          <span className="text-xs text-muted-foreground mt-0.5">{template.desc}</span>
                          {(company.pdf_template ?? "classic") === template.id && (
                            <CheckCircle className="w-4 h-4 mt-1 text-primary" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* Firmensprache — Dashboard-Sprache der Firma, NICHT die Sprache der Kundendokumente */}
                  <div className="space-y-3">
                    <div>
                      <Label className="flex items-center gap-2">
                        <Languages className="w-4 h-4" />
                        {t("settings.language.default")}
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.language.defaultHint")}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {LOCALES.map((l) => (
                        <button
                          key={l}
                          type="button"
                          onClick={() => setProfileField("default_language", l)}
                          className={cn(
                            "flex items-center justify-between p-3 rounded-lg border-2 text-left transition-all",
                            toLocale(company.default_language) === l
                              ? "bg-gradient-to-br from-teal-50 to-emerald-50 border-teal-300"
                              : "border-border hover:border-muted-foreground/30"
                          )}
                        >
                          <span className="font-medium text-sm">{LOCALE_NAMES[l]}</span>
                          <span className="flex items-center gap-2">
                            <span className="text-xs uppercase text-muted-foreground">{l}</span>
                            {toLocale(company.default_language) === l && (
                              <CheckCircle className="w-4 h-4 text-primary" />
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-800">
                      {t("settings.language.customerNotice")}
                    </p>
                  </div>

                  <div className="border-t pt-4">
                    <h4 className="font-medium mb-3">{t("settings.profile.companyData")}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <Label>{t("settings.profile.companyName")}</Label>
                        <Input
                          value={company.company_name}
                          onChange={(e) =>
                            setProfileField("company_name", e.target.value)
                          }
                        />
                      </div>
                      <div>
                        <Label>{t("settings.profile.legalName")}</Label>
                        <Input
                          value={company.legal_name || ""}
                          onChange={(e) =>
                            setProfileField("legal_name", e.target.value)
                          }
                        />
                      </div>
                      <div>
                        <Label>{t("common.email")}</Label>
                        <Input
                          type="email"
                          value={company.email}
                          onChange={(e) =>
                            setProfileField("email", e.target.value)
                          }
                        />
                      </div>
                      <div>
                        <Label>{t("common.phone")}</Label>
                        <Input
                          value={company.phone || ""}
                          onChange={(e) =>
                            setProfileField("phone", e.target.value)
                          }
                        />
                      </div>
                      <div className="md:col-span-2">
                        <Label>{t("settings.profile.website")}</Label>
                        <Input
                          value={company.website || ""}
                          onChange={(e) =>
                            setProfileField("website", e.target.value)
                          }
                          placeholder="https://"
                        />
                      </div>
                      <div>
                        <Label>{t("settings.profile.vatNumber")}</Label>
                        <Input
                          value={company.mwst_number || ""}
                          onChange={(e) =>
                            setProfileField("mwst_number", e.target.value)
                          }
                          placeholder="CHE-XXX.XXX.XXX"
                        />
                      </div>
                      <div>
                        <Label>{t("settings.profile.iban")}</Label>
                        <Input
                          value={company.iban || ""}
                          onChange={(e) =>
                            setProfileField("iban", e.target.value)
                          }
                          placeholder="CH00 0000 0000 0000 0000 0"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="border-t pt-4">
                    <h4 className="font-medium mb-3">{t("common.address")}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                      <div className="md:col-span-2">
                        <Label>{t("common.street")}</Label>
                        <Input
                          value={company.street || ""}
                          onChange={(e) =>
                            setProfileField("street", e.target.value)
                          }
                        />
                      </div>
                      <div>
                        <Label>{t("common.houseNumber")}</Label>
                        <Input
                          value={company.house_number || ""}
                          onChange={(e) =>
                            setProfileField("house_number", e.target.value)
                          }
                        />
                      </div>
                      <div>
                        <Label>{t("common.plz")}</Label>
                        <Input
                          value={company.plz}
                          onChange={(e) =>
                            setProfileField("plz", e.target.value)
                          }
                        />
                      </div>
                      <div className="md:col-span-2">
                        <Label>{t("common.city")}</Label>
                        <Input
                          value={company.city}
                          onChange={(e) =>
                            setProfileField("city", e.target.value)
                          }
                        />
                      </div>
                      <div>
                        <Label>{t("common.canton")}</Label>
                        <Input
                          value={company.canton || ""}
                          onChange={(e) =>
                            setProfileField("canton", e.target.value)
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    {isDirty && (
                      <span className="text-xs text-amber-600 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse inline-block" />
                        {t("settings.unsavedChanges")}
                      </span>
                    )}
                    <div className="ml-auto">
                      <Button onClick={handleSaveProfile} disabled={isSaving}>
                        {isSaving ? (
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <Save className="w-4 h-4 mr-2" />
                        )}
                        {isSaving ? t("common.saving") : t("common.save")}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>



            <TabsContent value="notifications">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Bell className="w-5 h-5" />
                    {t("settings.tab.notifications")}
                  </CardTitle>
                  <CardDescription>
                    {t("settings.notifications.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label>{t("settings.notifications.email")}</Label>
                    <Input
                      type="email"
                      value={company.notification_email || ""}
                      onChange={(e) =>
                        setProfileField("notification_email", e.target.value)
                      }
                      placeholder={t("settings.notifications.emailPlaceholder")}
                    />
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("settings.notifications.emailHint")}
                    </p>
                  </div>
                  <div>
                    <Label>{t("settings.notifications.phoneLabel")}</Label>
                    <Input
                      value={company.notification_phone || ""}
                      onChange={(e) =>
                        setProfileField("notification_phone", e.target.value)
                      }
                      placeholder="+41 79 xxx xx xx"
                    />
                  </div>
                  <div className="flex justify-end">
                    <Button onClick={handleSaveProfile} disabled={isSaving}>
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4 mr-2" />
                      )}
                      {isSaving ? t("common.saving") : t("common.save")}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="email">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Mail className="w-5 h-5" />
                    {t("settings.email.title")}
                  </CardTitle>
                  <CardDescription>
                    {t("settings.email.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="bg-muted/50 border rounded-lg p-4">
                    <h4 className="font-medium mb-2">{t("settings.email.setupTitle")}</h4>
                    <ol className="list-decimal list-inside space-y-1 text-sm text-muted-foreground">
                      <li>{t("settings.email.step1")} <a href="https://resend.com" target="_blank" rel="noopener noreferrer" className="text-primary underline">resend.com</a></li>
                      <li>{t("settings.email.step2")} <a href="https://resend.com/domains" target="_blank" rel="noopener noreferrer" className="text-primary underline">Domains</a></li>
                      <li>{t("settings.email.step3")} <a href="https://resend.com/api-keys" target="_blank" rel="noopener noreferrer" className="text-primary underline">API Keys</a></li>
                      <li>{t("settings.email.step4")}</li>
                    </ol>
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-lg border">
                    <div>
                      <p className="font-medium">{t("settings.email.useOwn")}</p>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.email.useOwnHint")}
                      </p>
                    </div>
                    <Switch
                      checked={company.resend_enabled || false}
                      onCheckedChange={(checked) =>
                        setCompany({ ...company, resend_enabled: checked })
                      }
                    />
                  </div>

                  {company.resend_enabled && (
                    <>
                      <div className="space-y-4">
                        <SecretKeyField
                          label={t("settings.email.apiKey")}
                          status={secretStatus.resend_api_key}
                          placeholder="re_xxxxxxxxxxxxxxxxxxxxxxxx"
                          onSave={(value) => saveSecret("resend_api_key", value)}
                        />
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <Label>{t("settings.email.fromName")}</Label>
                            <Input
                              value={company.resend_from_name || ""}
                              onChange={(e) =>
                                setCompany({ ...company, resend_from_name: e.target.value })
                              }
                              placeholder={company.company_name}
                            />
                          </div>
                          <div>
                            <Label>{t("settings.email.fromEmail")}</Label>
                            <Input
                              type="email"
                              value={company.resend_from_email || ""}
                              onChange={(e) =>
                                setCompany({ ...company, resend_from_email: e.target.value })
                              }
                              placeholder="offerten@ihredomain.ch"
                            />
                            <p className="text-sm text-muted-foreground mt-1">
                              {t("settings.email.fromEmailHint")}
                            </p>
                          </div>
                        </div>
                      </div>

                      {secretStatus.resend_api_key?.configured && company.resend_from_email && (
                        <div className="flex items-center gap-2 p-3 bg-green-500/10 border border-green-500/20 rounded-lg text-green-600">
                          <CheckCircle className="w-5 h-5" />
                          <span className="text-sm">{t("settings.email.configComplete")}</span>
                        </div>
                      )}

                      {/* Test Email Button */}
                      {secretStatus.resend_api_key?.configured && company.resend_from_email && (
                        <div className="p-4 border rounded-lg bg-muted/30">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="font-medium">{t("settings.email.testTitle")}</p>
                              <p className="text-sm text-muted-foreground">
                                {t("settings.email.testHint", {
                                  email: company.notification_email || company.resend_from_email || company.email,
                                })}
                              </p>
                            </div>
                            <Button
                              variant="outline"
                              onClick={handleTestResendEmail}
                              disabled={isTestingEmail}
                            >
                              {isTestingEmail ? (
                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                              ) : (
                                <Mail className="w-4 h-4 mr-2" />
                              )}
                              {t("settings.email.testButton")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {!company.resend_enabled && (
                    <div className="p-3 bg-muted/50 border rounded-lg text-muted-foreground text-sm">
                      {t("settings.email.disabledNote")}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <Button onClick={handleSaveResendSettings} disabled={isSavingResend}>
                      {isSavingResend ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4 mr-2" />
                      )}
                      {isSavingResend ? t("common.saving") : t("common.save")}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Eingehende Mails. Die Webhook-Adresse stand bisher nirgends im
                  CRM — wer sie brauchte, musste sie aus der Dokumentation holen. */}
              <Card className="mt-6">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Inbox className="w-5 h-5" />
                    {t("settings.inbound.title")}
                  </CardTitle>
                  <CardDescription>{t("settings.inbound.description")}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div>
                    <Label>{t("settings.inbound.webhookUrl")}</Label>
                    {webhookUrl ? (
                      <div className="flex gap-2 mt-1">
                        <Input readOnly value={webhookUrl} className="font-mono text-xs" />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          aria-label={t("settings.inbound.webhookUrl")}
                          onClick={() => kopieren(webhookUrl)}
                        >
                          <Copy className="w-4 h-4" />
                        </Button>
                      </div>
                    ) : (
                      <p className="mt-1 text-sm text-destructive">
                        {t("settings.inbound.webhookUrlMissing")}
                      </p>
                    )}
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("settings.inbound.webhookUrlHint")}
                    </p>
                  </div>

                  <div>
                    <Label>{t("settings.inbound.event")}</Label>
                    <Input readOnly value={INBOUND_WEBHOOK_EVENT} className="font-mono text-xs mt-1" />
                  </div>

                  <div>
                    <Label>{t("settings.inbound.alias")}</Label>
                    <Input
                      readOnly
                      value={inboundAlias ?? ""}
                      placeholder={t("settings.inbound.aliasMissing")}
                      className="font-mono text-xs mt-1"
                    />
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("settings.inbound.aliasHint")}
                    </p>
                  </div>

                  <SecretKeyField
                    label={t("settings.inbound.secret")}
                    status={secretStatus.inbound_webhook_secret}
                    placeholder="whsec_…"
                    onSave={(value) => saveSecret("inbound_webhook_secret", value)}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="sms">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <MessageSquare className="w-5 h-5" />
                    {t("settings.sms.title")}
                  </CardTitle>
                  <CardDescription>
                    {t("settings.sms.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="bg-muted/50 border rounded-lg p-4">
                    <h4 className="font-medium mb-2">{t("settings.sms.setupTitle")}</h4>
                    <ol className="list-decimal list-inside space-y-1 text-sm text-muted-foreground">
                      <li>{t("settings.sms.step1")} <a href="https://www.twilio.com" target="_blank" rel="noopener noreferrer" className="text-primary underline">twilio.com</a></li>
                      <li>{t("settings.sms.step2")}</li>
                      <li>{t("settings.sms.step3")}</li>
                      <li>{t("settings.sms.step4")}</li>
                    </ol>
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-lg border">
                    <div>
                      <p className="font-medium">{t("settings.sms.enable")}</p>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.sms.enableHint")}
                      </p>
                    </div>
                    <Switch
                      checked={company.twilio_enabled || false}
                      onCheckedChange={(checked) =>
                        setCompany({ ...company, twilio_enabled: checked })
                      }
                    />
                  </div>

                  {company.twilio_enabled && (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <SecretKeyField
                          label={t("settings.sms.accountSidLabel")}
                          status={secretStatus.twilio_account_sid}
                          placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                          onSave={(value) => saveSecret("twilio_account_sid", value)}
                        />
                        <SecretKeyField
                          label={t("settings.sms.authTokenLabel")}
                          status={secretStatus.twilio_auth_token}
                          placeholder={t("settings.sms.authTokenPlaceholder")}
                          onSave={(value) => saveSecret("twilio_auth_token", value)}
                        />
                        <div className="md:col-span-2">
                          <Label>{t("settings.sms.phoneNumber")}</Label>
                          <Input
                            value={company.twilio_phone_number || ""}
                            onChange={(e) =>
                              setCompany({ ...company, twilio_phone_number: e.target.value })
                            }
                            placeholder="+1234567890"
                          />
                          <p className="text-sm text-muted-foreground mt-1">
                            {t("settings.sms.phoneNumberHint")}
                          </p>
                        </div>
                      </div>

                      <Separator />

                      <div className="flex items-center justify-between p-4 rounded-lg border">
                        <div>
                          <p className="font-medium">{t("settings.sms.remindersEnable")}</p>
                          <p className="text-sm text-muted-foreground">
                            {t("settings.sms.remindersHint")}
                          </p>
                        </div>
                        <Switch
                          checked={company.sms_reminders_enabled || false}
                          onCheckedChange={(checked) =>
                            setCompany({ ...company, sms_reminders_enabled: checked })
                          }
                        />
                      </div>

                      {secretStatus.twilio_account_sid?.configured && secretStatus.twilio_auth_token?.configured && company.twilio_phone_number && (
                        <div className="flex items-center gap-2 p-3 bg-green-500/10 border border-green-500/20 rounded-lg text-green-600">
                          <CheckCircle className="w-5 h-5" />
                          <span className="text-sm">{t("settings.sms.configComplete")}</span>
                        </div>
                      )}
                    </>
                  )}

                  <div className="flex justify-end">
                    <Button onClick={handleSaveTwilioSettings} disabled={isSavingTwilio}>
                      {isSavingTwilio ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4 mr-2" />
                      )}
                      {isSavingTwilio ? t("common.saving") : t("common.save")}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="reminders">
              <ReminderSettings companyId={company.id} />
            </TabsContent>

            <TabsContent value="offerten">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="w-5 h-5" />
                    {t("settings.agb.title")}
                  </CardTitle>
                  <CardDescription>
                    {t("settings.agb.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap gap-2 pb-2">
                    {availableServices.map((service) => (
                      <Button
                        key={service.type}
                        variant={selectedTemplateService === service.type ? "default" : "outline"}
                        size="sm"
                        onClick={() => setSelectedTemplateService(service.type)}
                      >
                        {service.label}
                      </Button>
                    ))}
                  </div>

                  <Separator />

                  <AgbSectionEditor
                    companyId={company.id}
                    serviceType={selectedTemplateService}
                    serviceLabel={availableServices.find(s => s.type === selectedTemplateService)?.label || getServiceLabel(selectedTemplateService, locale)}
                    allServiceTypes={availableServices}
                  />
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="ki">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Bot className="w-5 h-5" />
                    {t("settings.tab.ki")}
                  </CardTitle>
                  <CardDescription>
                    {t("settings.ki.description")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">

                  {/* Provider selector */}
                  <div className="space-y-3">
                    <Label>{t("settings.ki.provider")}</Label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {([
                        { id: "anthropic", label: "Anthropic Claude", desc: "claude-haiku-4-5", color: "from-orange-50 to-amber-50 border-orange-200" },
                        { id: "openai",    label: "OpenAI",           desc: "gpt-4o-mini",      color: "from-green-50 to-emerald-50 border-green-200" },
                        { id: "gemini",    label: "Google Gemini",    desc: "gemini-2.0-flash",  color: "from-blue-50 to-sky-50 border-blue-200" },
                      ] as const).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setAiProvider(p.id)}
                          className={cn(
                            "flex flex-col items-start p-3 rounded-lg border-2 text-left transition-all",
                            aiProvider === p.id
                              ? `bg-gradient-to-br ${p.color} border-current`
                              : "border-border hover:border-muted-foreground/30"
                          )}
                        >
                          <span className="font-medium text-sm">{p.label}</span>
                          <span className="text-xs text-muted-foreground font-mono mt-0.5">{p.desc}</span>
                          {aiProvider === p.id && <CheckCircle className="w-4 h-4 mt-1 text-primary" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* Anthropic key */}
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      {t("settings.ki.apiKeyFor", { provider: "Anthropic" })}
                      {aiProvider === "anthropic" && <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">{t("settings.ki.active")}</span>}
                    </Label>
                    <SecretKeyField
                      label={t("settings.ki.apiKeyFor", { provider: "Anthropic" })}
                      status={secretStatus.anthropic_api_key}
                      placeholder="sk-ant-api03-..."
                      hint={t("settings.ki.keyMissingFallback")}
                      onSave={(value) => saveSecret("anthropic_api_key", value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm">{t("settings.ki.model")} <span className="text-muted-foreground font-normal">({t("common.optional")})</span></Label>
                    <Input
                      value={anthropicModel}
                      onChange={(e) => setAnthropicModel(e.target.value)}
                      placeholder="claude-haiku-4-5"
                      className="font-mono text-sm"
                    />
                    <p className="text-xs text-muted-foreground">{t("settings.ki.modelHint", { model: "claude-haiku-4-5" })} <a href="https://docs.anthropic.com/en/docs/about-claude/models" target="_blank" rel="noopener noreferrer" className="text-primary underline">{t("settings.ki.allModels")}</a></p>
                  </div>

                  {/* OpenAI key */}
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      {t("settings.ki.apiKeyFor", { provider: "OpenAI" })}
                      {aiProvider === "openai" && <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">{t("settings.ki.active")}</span>}
                    </Label>
                    <SecretKeyField
                      label={t("settings.ki.apiKeyFor", { provider: "OpenAI" })}
                      status={secretStatus.openai_api_key}
                      placeholder="sk-proj-..."
                      hint={t("settings.ki.keyMissing")}
                      onSave={(value) => saveSecret("openai_api_key", value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm">{t("settings.ki.model")} <span className="text-muted-foreground font-normal">({t("common.optional")})</span></Label>
                    <Input
                      value={openaiModel}
                      onChange={(e) => setOpenaiModel(e.target.value)}
                      placeholder="gpt-4o-mini"
                      className="font-mono text-sm"
                    />
                    <p className="text-xs text-muted-foreground">{t("settings.ki.modelHint", { model: "gpt-4o-mini" })} <a href="https://platform.openai.com/docs/models" target="_blank" rel="noopener noreferrer" className="text-primary underline">{t("settings.ki.allModels")}</a></p>
                  </div>

                  {/* Gemini key */}
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      {t("settings.ki.apiKeyFor", { provider: "Google Gemini" })}
                      {aiProvider === "gemini" && <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">{t("settings.ki.active")}</span>}
                    </Label>
                    <SecretKeyField
                      label={t("settings.ki.apiKeyFor", { provider: "Gemini" })}
                      status={secretStatus.gemini_api_key}
                      placeholder="AIza..."
                      hint={t("settings.ki.keyMissing")}
                      onSave={(value) => saveSecret("gemini_api_key", value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm">{t("settings.ki.model")} <span className="text-muted-foreground font-normal">({t("common.optional")})</span></Label>
                    <Input
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      placeholder="gemini-2.0-flash"
                      className="font-mono text-sm"
                    />
                    <p className="text-xs text-muted-foreground">{t("settings.ki.modelHint", { model: "gemini-2.0-flash" })} <a href="https://ai.google.dev/gemini-api/docs/models" target="_blank" rel="noopener noreferrer" className="text-primary underline">{t("settings.ki.allModels")}</a></p>
                  </div>

                  <Button onClick={handleSaveAiSettings} disabled={isSavingAiSettings}>
                    {isSavingAiSettings
                      ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{t("common.saving")}</>
                      : <><Save className="w-4 h-4 mr-2" />{t("settings.ki.save")}</>}
                  </Button>
                </CardContent>
              </Card>
            </TabsContent>
            <TabsContent value="calendar">
              <CalendarFeedSettings companyId={company.id} />
            </TabsContent>
          </Tabs>
        </div>
    </>
  );
};

export default FirmaEinstellungen;
