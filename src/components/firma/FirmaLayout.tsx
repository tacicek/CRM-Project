import { ReactNode, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useNavigate, Link, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { clearTenantSession } from "@/lib/tenantSession";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useNotificationSound } from "@/hooks/useNotificationSound";
import { useNotificationHistory } from "@/hooks/useNotificationHistory";
import { useBoxRentalStats } from "@/hooks/useBoxRentalStats";
import { supabase } from "@/integrations/supabase/client";
import { firmaImports } from "@/App";
import { MODULES } from "@/config/modules";
import {
  FIRMA_NAV_ITEMS,
  FIRMA_FALLBACK_ICON,
  FIRMA_NAV_GROUPS,
  FIRMA_QUICK_LINKS,
  type FirmaNavItem,
} from "@/config/firmaNav";
import { findActiveTabUrl } from "@/lib/mobileNav";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationDropdown } from "@/components/NotificationDropdown";
import { LanguageSwitcher } from "@/components/firma/LanguageSwitcher";
import { CommandPalette } from "@/components/firma/CommandPalette";
import { BottomTabBar } from "@/components/firma/mobile/BottomTabBar";
import { Fab } from "@/components/firma/mobile/Fab";
import { MoreSheet } from "@/components/firma/mobile/MoreSheet";
import { ThemeMenuItems } from "@/components/firma/ThemeMenuItems";
import { WikiHelpButton } from "@/features/wiki/components/WikiHelpButton";
import { useI18n, useT } from "@/i18n/useI18n";
import type { MessageKey } from "@/i18n/translator";
import { getAppointmentStatusLabel, getAppointmentTypeLabel } from "@/i18n/domain";
import { formatDate } from "@/i18n/format";
import {
  LogOut,
  Loader2,
  ShieldAlert,
  Building2,
  Volume2,
  VolumeX,
  Bell,
  BellOff,
  ChevronDown,
  Check,
  Search,
  PanelLeft,
} from "lucide-react";

interface FirmaLayoutProps {
  children: ReactNode;
}

interface Company {
  id: string;
  company_name: string;
  logo_url: string | null;
  is_verified?: boolean | null;
}

// =============================================================================
// Menu data — the static shape lives in @/config/firmaNav; this layer only adds the
// live badge counts, which need Supabase state the config file must not depend on.
// =============================================================================

type MenuItem = FirmaNavItem & { badge?: number };

type MenuGroup = { id: string; labelKey: MessageKey; items: MenuItem[] };

/** Badge counts by route — the only per-render difference from the static config. */
type BadgeCounts = Readonly<Record<string, number | undefined>>;

const withBadges = (items: readonly FirmaNavItem[], badges: BadgeCounts): MenuItem[] =>
  items.map((item) => {
    const count = badges[item.url];
    return count ? { ...item, badge: count } : item;
  });

/** A module-less entry (Hilfe) can never be hidden; everything else follows its flag. */
const isVisible = (item: FirmaNavItem) => item.moduleKey === null || MODULES[item.moduleKey];

// =============================================================================
// Sidebar
// =============================================================================

const FirmaSidebar = ({
  company, user, groups, quickLinks, activeUrl, collapsed, onSearch, onSignOut,
}: {
  company: Company;
  user: { email?: string | null };
  groups: MenuGroup[];
  quickLinks: MenuItem[];
  activeUrl: string | null;
  collapsed: boolean;
  onSearch: () => void;
  onSignOut: () => void;
}) => {
  const t = useT();
  const initials = company.company_name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const userName = user.email?.split("@")[0] || t("nav.user");
  const renderItem = (item: MenuItem) => {
    const active = activeUrl === item.url;
    const title = t(item.titleKey);
    return (
      <Link
        key={item.url}
        to={item.url}
        aria-current={active ? "page" : undefined}
        title={collapsed ? title : undefined}
        className={cn(
          "relative flex min-h-9 items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-[13.5px] leading-5 transition-colors focus-visible:outline-folk-mint",
          collapsed && "justify-center",
          active
            ? "bg-gradient-to-r from-[#0f5f4b] to-[#13755c] font-bold text-white shadow-sm"
            : "font-medium text-folk-ink2 hover:bg-folk-bg-warm hover:text-folk-ink",
        )}
      >
        <item.icon className="h-4 w-4 shrink-0" strokeWidth={active ? 2 : 1.7} aria-hidden />
        <span className={collapsed ? "sr-only" : "min-w-0 flex-1"}>{title}</span>
        {item.badge && (
          <span className={cn("rounded-full bg-amber-300 px-1.5 text-[11px] font-bold tabular-nums leading-[18px] text-amber-950",
            collapsed && "absolute -right-1 -top-1 px-1 text-[10px] leading-4")}>
            {item.badge}
          </span>
        )}
      </Link>
    );
  };

  return (
    <aside id="firma-sidebar" className={cn("flex h-full flex-col border-r border-folk-line bg-folk-card text-folk-ink", collapsed ? "w-16" : "w-[248px]")}>
      <div className="border-b border-folk-line p-3">
        <Link to="/firma" className="flex items-center gap-2.5 rounded-lg" title={company.company_name}>
          {company.logo_url ? (
            <img src={company.logo_url} alt={company.company_name} className="h-9 w-9 rounded-lg object-contain" />
          ) : (
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-folk-mint text-sm font-bold text-folk-bg">{initials}</span>
          )}
          <span className={collapsed ? "sr-only" : "min-w-0"}>
            <span className="block truncate text-[15px] font-bold tracking-tight">{company.company_name}</span>
            <span className="block text-xs text-folk-ink3">{t("nav.workspace")}</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={onSearch}
          aria-haspopup="dialog"
          aria-label={t("nav.mobile.search")}
          title={t("nav.mobile.search")}
          className="mt-3 flex min-h-9 w-full items-center justify-center gap-2 rounded-lg border border-folk-line bg-folk-bg px-2 text-folk-ink3 hover:border-folk-mint"
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden />
          {!collapsed && <>
            <span className="flex-1 truncate text-left text-xs">{t("nav.searchPlaceholder")}</span>
            <kbd className="rounded border border-folk-line bg-folk-card px-1 font-mono text-[10px]">{/Mac/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>
          </>}
        </button>
      </div>
      <nav aria-label={t("nav.menu")} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-2">
        <div className="space-y-0.5">{quickLinks.map(renderItem)}</div>
        {groups.map(group => (
          <div key={group.id} className="space-y-0.5 border-t border-folk-line-soft pt-2">
            <h2 className={collapsed ? "sr-only" : "px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-folk-ink3"}>{t(group.labelKey)}</h2>
            {group.items.map(renderItem)}
          </div>
        ))}
      </nav>
      <div className="flex items-center justify-center gap-2 border-t border-folk-line p-3">
        {!collapsed && <>
          <span className="grid h-8 w-8 place-items-center rounded-full bg-folk-mint-bg text-xs font-bold text-folk-mint">{userName.slice(0, 2).toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{userName}</div>
            <div className="truncate text-xs text-folk-ink3">{user.email}</div>
          </div>
        </>}
        <button type="button" onClick={onSignOut} title={t("nav.logout")} aria-label={t("nav.logout")}
          className="grid h-9 w-9 place-items-center rounded-lg text-folk-ink3 hover:bg-folk-bg-warm hover:text-folk-ink">
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
};

// =============================================================================
// Main Layout
// =============================================================================

const FirmaLayout = ({ children }: FirmaLayoutProps) => {
  const { user, isLoading, signOut } = useAuth();
  const { companies, activeCompany, companyId, role, loading: companyLoading, switchCompany } = useCompanyContext();
  const { isSoundEnabled, toggleSound, isPushEnabled, togglePushNotifications, pushPermission, notify } = useNotificationSound();
  const { notifications, unreadCount, addNotification, markAsRead, markAllAsRead, clearAll, loadNotifications } = useNotificationHistory();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();

  const company = activeCompany as Company | null;
  const [besichtigungUploadedCount, setBesichtigungUploadedCount] = useState(0);
  const [inboundReviewCount, setInboundReviewCount] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const notifyWithHistory = useCallback((title: string, body?: string, route?: string, type?: string, id?: string, metadata?: Record<string, unknown>) => {
    notify(title, body);
    addNotification(title, body, route, type, id, metadata);
  }, [notify, addNotification]);

  const handleNotificationClick = useCallback((notification: { route?: string }) => {
    if (notification.route) navigate(notification.route);
  }, [navigate]);

  const handleMarkAsRead = useCallback(async (id: string) => {
    markAsRead(id);
    await supabase.from("notifications").update({ read: true }).eq("id", id);
  }, [markAsRead]);

  const handleMarkAllAsRead = useCallback(async () => {
    markAllAsRead();
    if (companyId) await supabase.from("notifications").update({ read: true }).eq("company_id", companyId).eq("read", false);
  }, [companyId, markAllAsRead]);

  const handleClearAll = useCallback(async () => {
    clearAll();
    if (companyId) await supabase.from("notifications").delete().eq("company_id", companyId);
  }, [clearAll, companyId]);

  // Fetch notifications
  useEffect(() => {
    if (!companyId) return;
    const fetchNotifications = async () => {
      const { data } = await supabase.from("notifications").select("*").eq("company_id", companyId).order("created_at", { ascending: false }).limit(20);
      if (data) {
        loadNotifications(data.map(n => {
          const m = n.metadata as Record<string, unknown> | null;
          let route: string | undefined;
          if (n.type === 'offer_response') route = `/firma/offerten`;
          else if (n.type === 'appointment' || n.type === 'appointment_reschedule') route = '/firma/kalender';
          else if (n.type === 'besichtigung_confirmed' || n.type === 'besichtigung_rejected') route = '/firma/kalender';
          else if (n.type === 'besichtigung_request' || n.type === 'besichtigung_uploaded') route = '/firma/besichtigungen';
          else if (n.type === 'inbound_email') route = '/firma/email-import';
          return { id: n.id, title: n.title, body: n.body || undefined, timestamp: new Date(n.created_at || Date.now()), read: n.read || false, route, type: n.type, metadata: m || undefined };
        }));
      }
    };
    fetchNotifications();
  }, [companyId, loadNotifications]);

  // Auth redirect
  useEffect(() => {
    if (!isLoading && !user) navigate("/auth");
  }, [user, isLoading, navigate]);

  // Besichtigung count
  useEffect(() => {
    if (!companyId) return;
    supabase.from("virtual_besichtigung_sessions").select("*", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "uploaded").then(({ count }) => setBesichtigungUploadedCount(count || 0));
  }, [companyId]);

  // Zu prüfende E-Mails
  useEffect(() => {
    if (!companyId) return;
    supabase.from("inbound_emails").select("*", { count: "exact", head: true }).eq("company_id", companyId).eq("processing_status", "needs_review").then(({ count }) => setInboundReviewCount(count || 0));
  }, [companyId]);

  // Dringende Boxen-Abholungen. Begruendung der Quelle und der Haltbarkeit
  // steht im Hook — die Uebersicht liest dieselbe Zahl aus demselben Speicher.
  const { data: boxStats } = useBoxRentalStats(companyId);
  const boxUrgentCount = boxStats?.urgent ?? 0;

  // Real-time: notifications
  useEffect(() => {
    if (!user || !companyId) return;
    const channel = supabase.channel("firma-notifications").on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `company_id=eq.${companyId}` }, (payload) => {
      const n = payload.new as { id: string; title: string; body: string; type: string; metadata: Record<string, unknown> };
      let route: string | undefined;
      if (n.type === 'offer_response') route = '/firma/offerten';
      else if (n.type === 'appointment_reschedule') route = '/firma/kalender';
      else if (n.type === 'besichtigung_confirmed' || n.type === 'besichtigung_rejected') route = '/firma/kalender';
      else if (n.type === 'besichtigung_request' || n.type === 'besichtigung_uploaded') route = '/firma/besichtigungen';
      else if (n.type === 'inbound_email') route = '/firma/email-import';
      // Der Zähler neben "E-Mail-Eingang" hängt an derselben Meldung: die
      // Pipeline schreibt die Zeile, sobald eine Mail verarbeitet ist.
      if (n.type === 'inbound_email' && companyId) {
        supabase.from("inbound_emails").select("*", { count: "exact", head: true }).eq("company_id", companyId).eq("processing_status", "needs_review").then(({ count }) => setInboundReviewCount(count || 0));
      }
      if (n.type === 'besichtigung_uploaded' && companyId) {
        supabase.from("virtual_besichtigung_sessions").select("*", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "uploaded").then(({ count }) => setBesichtigungUploadedCount(count || 0));
      }
      notifyWithHistory(n.title, n.body, route, n.type, n.id, n.metadata);
    }).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [companyId, notifyWithHistory, user]);

  // Real-time: besichtigung sessions
  useEffect(() => {
    if (!user || !companyId) return;
    const channel = supabase.channel("firma-besichtigung-sessions").on("postgres_changes", { event: "UPDATE", schema: "public", table: "virtual_besichtigung_sessions", filter: `company_id=eq.${companyId}` }, () => {
      supabase.from("virtual_besichtigung_sessions").select("*", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "uploaded").then(({ count }) => setBesichtigungUploadedCount(count || 0));
    }).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [companyId, user]);

  // Real-time: appointments
  useEffect(() => {
    if (!user || !companyId) return;
    const channel = supabase.channel("firma-appointments")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "appointments", filter: `company_id=eq.${companyId}` }, (payload) => {
        const a = payload.new as { title: string; appointment_type: string; appointment_date: string };
        notifyWithHistory(
          t("nav.notifications.newAppointment", { type: getAppointmentTypeLabel(a.appointment_type, locale) }),
          t("nav.notifications.appointmentOn", { title: a.title, date: formatDate(a.appointment_date, locale) }),
          "/firma/kalender",
          "appointment",
        );
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "appointments", filter: `company_id=eq.${companyId}` }, (payload) => {
        const a = payload.new as { title: string; status: string };
        const old = payload.old as { status?: string } | null;
        // Nur diese Statuswechsel lösen eine Meldung aus — wie zuvor (die alte Label-Map
        // war zugleich die Whitelist).
        const NOTIFIED_STATUSES = ["confirmed", "cancelled", "completed", "rescheduled"];
        if (old && old.status !== a.status && NOTIFIED_STATUSES.includes(a.status)) {
          notifyWithHistory(
            t("nav.notifications.appointmentStatusChanged", { status: getAppointmentStatusLabel(a.status, locale) }),
            a.title,
            "/firma/kalender",
            "appointment",
          );
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [companyId, notifyWithHistory, user, t, locale]);

  const handleSignOut = async () => {
    // Die Schluesselnamen standen hier abgeschrieben — ein zweiter Ort, der sie
    // kennt, und damit einer, der bei einer Umbenennung still stehen bleibt.
    // Jetzt raeumt die Stelle auf, die sie definiert.
    clearTenantSession();
    await signOut();
    navigate("/auth");
  };

  // Prefetch map
  const urlToImport: Record<string, () => Promise<unknown>> = useMemo(() => ({
    "/firma": firmaImports.Dashboard,
    "/firma/einstellungen": firmaImports.Einstellungen,
    "/firma/kunden": firmaImports.Kunden,
    "/firma/aufgaben": firmaImports.Aufgaben,
    "/firma/offerten": firmaImports.Offerten,
    "/firma/quittungen": firmaImports.Quittungen,
    "/firma/rechnungen": firmaImports.Rechnungen,
    "/firma/kalender": firmaImports.Kalender,
    "/firma/auftraege": firmaImports.Auftraege,
    "/firma/umzugsboxen": firmaImports.Umzugsboxen,
    "/firma/besichtigungen": firmaImports.Besichtigungen,
    "/firma/manual-import": firmaImports.ManualImport,
    "/firma/anfragen": firmaImports.Anfragen,
    "/firma/leistungskatalog": firmaImports.Leistungskatalog,
    "/firma/checkliste": firmaImports.Checkliste,
    "/firma/team": firmaImports.Team,
    "/firma/preisgestaltung": firmaImports.Preisgestaltung,
    "/firma/datenarchiv": firmaImports.Datenarchiv,
    "/firma/hilfe": firmaImports.Hilfe,
  }), []);

  const prefetchedRef = useRef<Set<string>>(new Set());
  const handlePrefetch = useCallback((url: string) => {
    if (prefetchedRef.current.has(url)) return;
    const importFn = urlToImport[url];
    if (importFn) {
      const timeoutId = setTimeout(() => { prefetchedRef.current.add(url); importFn(); }, 100);
      return () => clearTimeout(timeoutId);
    }
  }, [urlToImport]);

  // Kein Vorabladen von Offerten und Kalender mehr.
  //
  // Gemessen an der gebauten Fassung zog dieser Block ueber 700 kB (gzip) in
  // jede Sitzung: beide Seiten importieren @react-pdf/renderer, jspdf und
  // qrcode statisch, also kam der komplette PDF- und QR-Stapel mit —
  // vendor-react-pdf 314 kB, vendor-pdf 179 kB, vendor-qr 207 kB. Auf einem
  // Telefon ist das nicht "schnellere Navigation", sondern eine Minute
  // Parsen, bevor ueberhaupt etwas bedienbar ist.
  //
  // Das gezielte Vorabladen beim Darueberfahren (handlePrefetch) bleibt: es
  // laedt genau die eine Seite, auf die jemand gerade zeigt.

  // The nav shape lives in @/config/firmaNav; this layer only adds the live counters.
  const badges: BadgeCounts = useMemo(() => ({
    "/firma/email-import": inboundReviewCount > 0 ? inboundReviewCount : undefined,
    "/firma/besichtigungen": besichtigungUploadedCount > 0 ? besichtigungUploadedCount : undefined,
    "/firma/umzugsboxen": boxUrgentCount > 0 ? boxUrgentCount : undefined,
  }), [inboundReviewCount, besichtigungUploadedCount, boxUrgentCount]);

  const quickLinksRaw: MenuItem[] = useMemo(
    () => withBadges(FIRMA_QUICK_LINKS, badges),
    [badges],
  );

  const menuGroups: MenuGroup[] = useMemo(
    () => FIRMA_NAV_GROUPS.map(g => ({ ...g, items: withBadges(g.items, badges) })),
    [badges],
  );

  // Apply module flag filtering
  const quickLinks = useMemo(() => quickLinksRaw.filter(isVisible), [quickLinksRaw]);
  const filteredGroups = useMemo(() => menuGroups
    .map(g => ({ ...g, items: g.items.filter(isVisible) }))
    .filter(g => g.items.length > 0), [menuGroups]);

  // Prefetch on hover (attach via wrapping the sidebar links is complex with the new structure;
  // simplest: prefetch on hover of all rendered links via event delegation on the <aside>).
  const sidebarRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = sidebarRef.current;
    if (!root) return;
    const onOver = (e: Event) => {
      const target = (e.target as HTMLElement | null)?.closest("a");
      if (!target) return;
      const href = target.getAttribute("href");
      if (href) handlePrefetch(href);
    };
    root.addEventListener("mouseover", onOver);
    return () => root.removeEventListener("mouseover", onOver);
  }, [handlePrefetch, companyLoading, isLoading, company, user]);

  // Loading
  if (isLoading || companyLoading) return (
    <div className="flex min-h-screen items-center justify-center bg-folk-bg">
      <Loader2 className="h-8 w-8 animate-spin text-folk-coral" />
    </div>
  );

  if (!user) return null;

  // No company
  if (!company) return (
    <div className="flex min-h-screen items-center justify-center bg-folk-bg">
      <div className="mx-auto max-w-md space-y-4 p-6 text-center">
        <ShieldAlert className="mx-auto h-16 w-16 text-folk-coral" />
        <h1 className="text-2xl font-bold">{t("nav.noCompany.title")}</h1>
        <p className="text-folk-ink3">{t("nav.noCompany.description")}</p>
        <Button variant="hero" onClick={handleSignOut}>{t("nav.logout")}</Button>
      </div>
    </div>
  );

  // Not verified
  if (company.is_verified === false) return (
    <div className="flex min-h-screen items-center justify-center bg-folk-bg">
      <div className="mx-auto max-w-md space-y-4 p-6 text-center">
        <ShieldAlert className="mx-auto h-16 w-16 text-folk-coral" />
        <h1 className="text-2xl font-bold">{t("nav.notVerified.title")}</h1>
        <p className="text-folk-ink3">{t("nav.notVerified.description")}</p>
        <Button variant="hero" onClick={handleSignOut}>{t("nav.logout")}</Button>
      </div>
    </div>
  );

  const hasMultipleCompanies = companies.length > 1;
  // Unfiltered on purpose: a module flag hides the sidebar link but leaves the route
  // reachable by URL, so the header must still be able to name the page. (Previously
  // this mixed the *filtered* quick links with the *unfiltered* groups, so the two
  // halves of the same lookup disagreed.)
  const activeUrl = findActiveTabUrl(location.pathname, FIRMA_NAV_ITEMS.map(item => item.url));
  const currentItem = FIRMA_NAV_ITEMS.find(item => item.url === activeUrl);
  const pageTitle = t(currentItem?.titleKey ?? "nav.overview");
  const PageIcon = currentItem?.icon ?? FIRMA_FALLBACK_ICON;

  return (
    <div className="flex min-h-screen w-full bg-folk-bg">
      {/* Sidebar (desktop) */}
      {/* shell-tablet: 820px — dieselbe Grenze wie useBreakpoint. Mit md: (768px)
          widersprächen sich Darstellung und Verhalten im Band dazwischen. */}
      <div ref={sidebarRef} className="sticky top-0 hidden h-dvh shrink-0 shell-tablet:block print:hidden">
        <FirmaSidebar
          company={company}
          activeUrl={activeUrl}
          collapsed={collapsed}
          onSearch={() => setSearchOpen(true)}
          user={user}
          groups={filteredGroups}
          quickLinks={quickLinks}
          onSignOut={handleSignOut}
        />
      </div>

      {/* Main column */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 items-center gap-1 border-b border-folk-line bg-folk-card px-2 sm:gap-2 sm:px-5 print:hidden">
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls="firma-sidebar"
            aria-label={t("nav.menu")}
            title={t("nav.menu")}
            onClick={() => setCollapsed(value => !value)}
            className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg text-folk-ink2 hover:bg-folk-bg-warm shell-tablet:grid"
          >
            <PanelLeft className="h-[18px] w-[18px]" aria-hidden />
          </button>
          {/* Der Hamburger ist entfallen: unter 820px navigiert die Tab-Leiste.
              An seine Stelle tritt die Suche — Sprachumschalter, Hilfe und
              Benachrichtigungen bleiben rechts stehen, sie sind auf dem Telefon
              die einzigen Zugänge zu diesen Funktionen. */}
          <button
            onClick={() => setSearchOpen(true)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-folk-ink2 hover:bg-folk-bg-warm shell-tablet:hidden"
            aria-label={t("nav.mobile.search")}
          >
            <Search className="h-5 w-5" />
          </button>

          {/* Breadcrumb + title */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="hidden max-w-[15vw] truncate text-sm text-folk-ink3 xl:inline">
              {company.company_name} <span className="mx-1.5 text-folk-ink4">/</span>
            </span>
            <PageIcon className="h-[18px] w-[18px] shrink-0 text-folk-ink2" strokeWidth={1.8} aria-hidden="true" />
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-folk-ink sm:text-base">
              {pageTitle}
            </h1>
          </div>

          <NotificationDropdown
            notifications={notifications}
            unreadCount={unreadCount}
            onMarkAsRead={handleMarkAsRead}
            onMarkAllAsRead={handleMarkAllAsRead}
            onClearAll={handleClearAll}
            onNotificationClick={handleNotificationClick}
          />

          {/* Dashboard-Sprache: wirkt nur auf diese Ansicht, nicht auf Kundendokumente */}
          <LanguageSwitcher />

          {/* Führt zur Anleitung für genau diesen Bildschirm, sonst zur Übersicht. */}
          <WikiHelpButton />

          {/* Company switcher / profile */}
          {hasMultipleCompanies ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 shrink-0 gap-1.5 border-folk-line bg-folk-card px-2 text-folk-ink2 hover:bg-folk-bg-warm sm:px-3">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-folk-coral-bg">
                    <Building2 className="h-3.5 w-3.5 text-folk-coral" />
                  </div>
                  <span className="hidden max-w-[100px] truncate text-sm font-medium sm:block">{company.company_name}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-folk-ink3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="text-xs uppercase tracking-wider text-folk-ink3">{t("nav.switchCompany")}</DropdownMenuLabel>
                {companies.map(c => (
                  <DropdownMenuItem key={c.id} onClick={() => switchCompany(c.id)} className="cursor-pointer gap-2">
                    <Building2 className="h-4 w-4 shrink-0" />
                    <span className="flex-1 truncate">{c.company_name}</span>
                    {c.id === company.id && <Check className="h-4 w-4 text-folk-coral" />}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <ThemeMenuItems />
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleSignOut} className="cursor-pointer gap-2 text-destructive focus:bg-destructive/10 focus:text-destructive">
                  <LogOut className="h-4 w-4" />{t("nav.logout")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 shrink-0 gap-1.5 border-folk-line bg-folk-card px-2 text-folk-ink2 hover:bg-folk-bg-warm sm:px-3">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-folk-coral-bg">
                    <Building2 className="h-3.5 w-3.5 text-folk-coral" />
                  </div>
                  <span className="hidden max-w-[120px] truncate text-sm font-medium sm:block">{user.email?.split("@")[0]}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-folk-ink3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="flex flex-col gap-1 pb-2">
                  <span className="truncate text-sm font-semibold">{user.email}</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-folk-coral">
                    <Building2 className="h-3 w-3" />
                    {role === 'owner' ? t("nav.role.owner") : role === 'admin' ? t("nav.role.admin") : t("nav.role.member")}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={toggleSound} className="cursor-pointer gap-2">
                  {isSoundEnabled ? <Volume2 className="h-4 w-4 text-folk-mint" /> : <VolumeX className="h-4 w-4 text-folk-ink3" />}
                  <span>{isSoundEnabled ? t("nav.sound.on") : t("nav.sound.off")}</span>
                  <span className={`ml-auto rounded-full px-1.5 py-0.5 text-xs ${isSoundEnabled ? "bg-folk-mint-bg text-folk-mint" : "bg-folk-bg-warm text-folk-ink3"}`}>{isSoundEnabled ? t("nav.state.on") : t("nav.state.off")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={togglePushNotifications} disabled={pushPermission === "denied"} className="cursor-pointer gap-2">
                  {isPushEnabled ? <Bell className="h-4 w-4 text-folk-sky" /> : <BellOff className="h-4 w-4 text-folk-ink3" />}
                  <span className="flex-1">{pushPermission === "denied" ? t("nav.push.blocked") : isPushEnabled ? t("nav.push.on") : t("nav.push.off")}</span>
                  {pushPermission !== "denied" && <span className={`rounded-full px-1.5 py-0.5 text-xs ${isPushEnabled ? "bg-folk-sky-bg text-folk-sky" : "bg-folk-bg-warm text-folk-ink3"}`}>{isPushEnabled ? t("nav.state.on") : t("nav.state.off")}</span>}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <ThemeMenuItems />
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleSignOut} className="cursor-pointer gap-2 text-destructive focus:bg-destructive/10 focus:text-destructive">
                  <LogOut className="h-4 w-4" />{t("nav.logout")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>

        {/* pb-24 sind 96px: ohne diesen Bodenabstand verschwindet die letzte
            Karte unter FAB und Tab-Leiste. Ab 820px entfallen beide. */}
        <div className="flex-1 p-3 pb-24 sm:p-4 sm:pb-24 md:p-6 md:pb-24 shell-tablet:pb-6 print:p-0">
          {children}
        </div>
      </main>

      {/* Mobile Shell — jeweils selbst auf shell-tablet:hidden gestellt. */}
      <BottomTabBar onOpenMore={() => setMoreOpen(true)} />
      {location.pathname !== "/firma" && location.pathname !== "/firma/manual-import" && MODULES.manualImport && (
        <Fab onClick={() => navigate("/firma/manual-import")} />
      )}
      <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} />
      <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
};

export default FirmaLayout;
