/**
 * Unter welchem `agb_sections.service_type` stehen die AGB einer Anfrage?
 *
 * EIN VERTRAG, ZWEI LAUFZEITEN
 *
 * Wie `offerSendReadiness.ts`: die Edge Function `send-offer` importiert diese
 * Datei mit `../_shared/agbServiceType.ts`, das Frontend mit einem relativen
 * Pfad. Keine Abhängigkeiten.
 *
 * Bis 2026-11 gab es zwei Fassungen (Ledger E-04): das Frontend suchte mit
 * `.eq` EINEN normalisierten Typ, `send-offer` mit `.in` eine Liste aus exaktem
 * Typ und Basis — und bildete `usm_transport`/`wasserbett_transport` noch auf
 * `transport` ab, `reinigung_end`/`reinigung_grund` gar nicht. Der Browser baut
 * aber die angehängte AGB-PDF; der Server prüfte also andere Abschnitte als die,
 * die hinausgingen. Eine fr-Offerte für `usm_transport` lief durch die
 * Browser-Prüfung und scheiterte am Server, eine für `reinigung_end` prüfte der
 * Server gar nicht.
 *
 * Massgeblich ist die Fassung, nach der die Anhänge gebaut werden — diese hier.
 *
 * WICHTIG: raeumung und entsorgung sind getrennte Leistungsarten mit eigenen
 * AGB — sie werden NICHT zusammengelegt.
 */
export const normalizeServiceTypeForAgb = (serviceType: string): string => {
  const mappings: Record<string, string> = {
    // Umzug variants → umzug
    'umzug_privat': 'umzug',
    'umzug_firma': 'umzug',
    'umzug_buero': 'umzug',
    'umzug_international': 'umzug',
    'privatumzug': 'umzug',
    'firmenumzug': 'umzug',

    // Reinigung variants → reinigung (incl. the lead-form enum values reinigung_end / reinigung_grund)
    'endreinigung': 'reinigung',
    'grundreinigung': 'reinigung',
    'umzugsreinigung': 'reinigung',
    'reinigung_umzug': 'reinigung',
    'reinigung_bau': 'reinigung',
    'reinigung_buero': 'reinigung',
    'reinigung_end': 'reinigung',
    'reinigung_grund': 'reinigung',

    // Räumung variants → raeumung (NOT entsorgung)
    'raeumung_wohnung': 'raeumung',
    'raeumung_keller': 'raeumung',
    'raeumung_haus': 'raeumung',
    'entrümpelung': 'raeumung',

    // Entsorgung variants → entsorgung
    'entsorgung_moebel': 'entsorgung',
    'entsorgung_sperrgut': 'entsorgung',

    // NOTE: usm_transport, wasserbett_transport, klaviertransport, moebellift and malerarbeit
    // are themselves template keys (see SERVICE_TYPES in constants/service-catalog.ts). They must
    // NOT be collapsed to a 'transport' base — the collapse made their AGB/checklist templates
    // unfindable. Left unmapped, they fall through to themselves.
  };

  return mappings[serviceType.toLowerCase()] || serviceType;
};
