# Changelog

Format in Anlehnung an [Keep a Changelog](https://keepachangelog.com/de/1.1.0/). Gegliedert nach Meilensteinen.

## [Unreleased] – Nacharbeiten zu M6 (Pull Requests #10 bis #12, Branch `claude/readme-abschluss`)

### Neu

- H-40: Abrufmengen einer Zeitfensterwiederholung in schichtfreier Zeit werden auf die nächste Wiederholung desselben Zeitfensters in der Schicht übertragen (A-80); Prüflauf 24 bestanden.
- H-41: Kennzahlen `inbound.trucksCancelledCallOff` und `inbound.callOffCarriedUnits`, nur bei aktivem Lieferabruf.
- README und README.en: Endstand aller Meilensteine, Kurzanleitung zum Lieferabruf mit Beispieldatei, Begriff „Lieferabruf“, Validierungsstand nach Prüflauf 24, aktualisierte Limitationen.

### Geändert

- Oberfläche: Abrufzeitpunkte, Abrufquelle und Auswertungszeitraum bei aktivem Lieferabruf mit Kalenderdatum im Format der Sprache; Hinweis, wenn der Abruf über das Laufende hinausreicht; Pufferhinweis während des Laufs.
- Fehlermeldung zu ungültigen Abrufterminen nennt auch das Format `TT.MM.JJJJ`.

### Behoben

- H-42: Der Unit-Test zum Übertrag prüft die Wirkung auf die Ladung (Vergleich mit einem Abruf über 0 LE).

## [Unreleased] – M6 (Branch `claude/m6-abschluss`)

### Neu

- US-405 (Could): vereinfachter Lieferabruf in Anlehnung an VDA 4905 (Satzarten 511, 512, 513/514, 519 als Textdatei mit Trennzeichen; **kein** normgerechter Leser). Einleser `src/io/vda4905.ts`, Dialog `src/ui/CallOffDialog.tsx` mit Bezugsdatum (Montag der Simulationswoche 1), Hinweisen und Musterdatei, Übernahme als rückgängig machbarer Schritt, in Missionen gesperrt. Neues optionales Schemafeld `inbound.callOffSchedule` (`schemaVersion` bleibt 1, bestehende Szenarien bleiben gültig). Wirkung je Sachnummer: Der Abruf ersetzt die Anlieferung der abgerufenen Sachnummern bis zu ihrem letzten Abruftermin, übrige Sachnummern bleiben unverändert; eine Menge 0 verlängert die Wirkung; die Musterdatei ist wirkungsneutral (JJMMTT). Kennzeichnung in den Kennzahlen (`panel.callOffRun`) und im CSV-Export (Metadatenfeld `call_off`) (ADR-0019, A-80).
- Prüflauf 23 (`sim-validator`): bestanden nach Korrektur V-30; offene Hinweise H-40 und H-41 (`docs/validierung.md`).
- Live-Demo-Link in `README.md` und `README.en.md`.
- H-39: Die Oberfläche zeigt die Little-Abweichung der Puffer (Verbauort, Supermarkt) nur über volle Kalenderwochen; sonst „nicht bewertet“, Schwelle 5 % (A-79).

### Geändert

- Simulation (`src/sim/model/intralogistics.ts`): Ladung je Ankunft aus dem Abruf; beim Abruf nach Verbrauch werden nur Sachnummern der Fensterladungen des Lagers nachbestellt (`consumptionParts`, V-30). Ohne Abruf bleibt das Verhalten bitgleich (42 von 42 Läufen).
- Die Zurückstellung von US-405 aus M4 ist aufgehoben.

## [Unreleased] – CI-Stabilität (Branch `claude/ci-stabilitaet`)

### Behoben

- Leistungstest US-102 (10⁶ Ereignisse): Die feste Wandzeitschranke von 5 s scheiterte im CI unter v8-Coverage knapp (5,1 s). Die absolute Schranke gilt jetzt nur ohne Instrumentierung (eigener CI-Schritt); unter Coverage sichert ein maschinenunabhängiger Komplexitätstest ab (Zeitverhältnis bei 10⁴ gegenüber 10³ ausstehenden Ereignissen < 3; binärer Heap ≈ 1,3, O(n)-Warteschlange deutlich darüber).
- Property-Test zum Welford-Tally: Vergleich von Minimum und Maximum ohne Unterscheidung von +0 und −0 (fast-check-Gegenbeispiel mit 0 und −0).

## [Unreleased] – Nachtrag nach M5 (Branch `claude/m6-feinschliff`)

### Neu

- Flusskennzahlen je Bereich `lineSide.*` und `supermarket.*`: `stockPcsMean`, `departedPcsPerH`, `sojournMeanMin`, `littleDeviation`, `flowIdentityError` aus stückgenauer FIFO-Buchung (A-79). Little's Law für Verbauort und Supermarkt damit prüfbar; Prüflauf 22 bestanden. Hinweis H-39: `littleDeviation` ist im 24-h-Fenster vom Randterm bestimmt (Supermarkt −2,1 %), aussagekräftig erst über volle Kalenderwochen.
- Importdialog zeigt vor der Übernahme die Wirkung (neu, geändert, unverändert, entfallend).

### Geändert

- Missionsaufträge füllen Zielwerte, Budget und Störzeitpunkt aus den Missionsdaten; die Meldung bei Lieferverzug nennt den geplanten Zeitpunkt; die Einführungskarte passt sich schmalen Ansichten an.

### Behoben

- V-9 (Pufferkennzahlen für Little's Law), im Test H-38 (Auswertungsfenster zwei volle Kalenderwochen statt 8 Tagen).
- Ein nicht geschlossenes Anführungszeichen in der CSV wird mit Zeilenangabe gemeldet.

## [Unreleased] – M5

### Neu

- US-501: zweisprachiges README (DE/EN) mit Einordnung als digitales Modell; Platzhalter für den Autorenabschnitt bis zur Freigabe durch den Autor.
- US-502: Validierungsbericht mit Prüflauf 21 (bestanden, Code `a93bc82`, Datum und Commit-Hash); neuer Test
  `tests/validation/mission-disruptions-crn.test.ts` für die Störereignisse der Mission und die CRN-Paarung (V-9 offen, Hinweis H-37).
- US-503: Demo-GIF `docs/img/demo.gif` (29 s) entlang des Fünf-Minuten-Drehbuchs, reproduzierbar über `e2e/demo-recording.spec.ts`.
- US-504: englische Oberfläche vollständig mit einheitlicher Fachterminologie.
- US-505: Playwright-Smoke-Test (`e2e/smoke.spec.ts`, `playwright.config.ts`, `npm run test:e2e`) als CI-Schritt: Demo laden, Lauf bis Laufende, Ausbringung > 0.

### Geändert

- Demo-Szenario unverändert, keine Neukalibrierung der Einschwingphase, weil die Missionen an seine Kennzahlen kalibriert sind (A-75).

## [Unreleased] – M4

### Neu

- US-402: Missionen auf dem Demo-Szenario (Fehlteile, Logistikkosten, Bestand am Verbauort, Routenzugausfall) mit Zielen,
  Restriktionen, Investitionsbudget und Score; Zielnachweis über das gepaarte Konfidenzintervall mit CRN (A-71 bis A-75, A-78, ADR-0017).
- US-403: Mission „Robust bei Routenzugausfall“ mit terminiertem Störereignis (RZ-1, Mo 17:30, 60 min); die Störereignisse der Mission ersetzen die geplanten Störereignisse des Szenarios (A-78).
- US-404: Import von Teilestamm und Stückliste aus CSV oder JSON mit Spaltenzuordnung, Fehlerbericht je Zeile und
  rückgängig machbarer Übernahme; in Missionen gesperrt (A-76, ADR-0018).
- US-406: geführte Einführung in fünf Schritten, nicht modal und überspringbar (A-77).

### Geändert

- Der Simulationskern unter `src/sim/` bleibt in M4 unverändert.
- US-405 (vereinfachter Lieferabruf, Could) zurückgestellt; Begründung in `docs/projektplan.md`.

## [Unreleased] – M3

### Neu

- US-310: Farbschema System, Hell und Dunkel für Oberfläche, Zeichenfläche und Diagramme (ADR-0015).
- US-301: Kennzahlen-Dashboard mit Bestandsverläufen, Zustandsanteilen je Station, Stillstands-Pareto und Reichweite
  je Sachnummer (A-59 bis A-61).
- US-302: Replikationsversuch im Worker-Pool mit Einschwingphase und t-Konfidenzintervall je Kennzahl (A-62).
- US-303: Variantenvergleich A/B mit gemeinsamen Zufallszahlen und gepaartem Konfidenzintervall; Bestandskennzahlen
  je Versorgungsbereich (A-63, A-64).
- US-304: Verkehrs-Heatmap, Verkehrsfluss nach Fahrzeugart und Wartezeiten je Wegabschnitt (A-65).
- US-305: Von-Nach-Matrix in LT, TE, Fahrten und Transportaufwand (A-66).
- US-306: CSV-Export für Einzellauf, Versuchszusammenfassung und Replikationen; Stationsauslastung als Kennzahl
  (A-67, ADR-0014).
- US-309: Isometrische Ansicht als reiner Ansichtsmodus (ADR-0016, A-68).
- US-307: Welch-Diagramm zur Einschwingphase mit Beständen der Kanban-Kreise, Lesehilfe und Urteil (A-69).
- US-308: Sankey-Diagramm der Mengenströme nach Bereichstyp einschließlich Leergut (A-70).

### Behoben

- V-25 bis V-29 aus den Prüfläufen 13 bis 20a (`docs/validierung.md`).

## [Unreleased] – M2

### Neu

- US-201 bis US-203: Wareneingang mit Toren und LKW-Zeitfenstern, Lager, Staplerpool (FCFS, nächstgelegenes
  freies Fahrzeug, Doppelspiel mit Leergut), Bestellpunktverfahren für GLT-Bereitstellung und Supermarkt-Nachschub;
  Supermarkt mit Bestand und Fehlbestandszählung; Demo-Szenario v1; Referenzszenario v0 für die Validierung.
- US-204: Segmentreservierung je Richtungskante mit FIFO-Warteschlange, Fahrzeugzustand `blocked`, Wartezeit je
  Kante und Deadlock-Erkennung über den Wartegraphen mit Protokoll und Kennzahl (A-34).

- US-205: Störungen nach MTBF/MTTR in Betriebszeit für Stationen, Routenzug und Stapler mit preempt-resume;
  Zustand `down`, Bandstillstandsursache „Störung“, Hinweis und Legende in der Oberfläche (A-07, A-40).
- Abruf nach Verbrauch für die LKW-Anlieferung (`inbound.callOff`, A-31).

- US-206: Schichtkalender mit Schichtarten, Wochenplan, Zusatz- und Ausfallschichten, Pausen (auch nur für die Linie)
  und Nachtarbeit nach ArbZG § 2; Pausen und schichtfreie Zeit unterbrechen Linie und Logistik (preempt-resume);
  Kennzahlen je Schichtart, Ausbringung je Betriebsstunde (A-08, A-09, A-41, A-44).
- US-211: Personal je Schicht und Rolle mit Besetzungsregeln nach Spezifität; Werker:innen an Stationen,
  Fahrer:innen an Fahrzeugen, Kommissionier- und Wareneingangspool; Zustand `unstaffed`, Stillstandsursache
  Personalmangel; Personalauslastung je Rolle und Schicht, Ausbringung je Personalstunde, Personalkosten mit
  Schichtzuschlägen (A-12 bis A-14, A-42, A-43, A-45).

- US-207: Wegbreitenprüfung in Anlehnung an ASR A1.8 (Einrichtungs- und Begegnungsverkehr, Mischverkehr,
  Gehwege) mit Ist- und Sollbreite in der Meldung; Erreichbarkeitsprüfung je Fahrzeugart für Routenzughaltestellen,
  Bestellpunktverfahren und Wareneingang (A-20, A-46).

- US-208: JIS-Anlieferung des Kabelsatzes vom Lieferanten mit Perlenkette, Sequenzgestellen, Vertauschungsfehlern,
  Notversorgung, Staplertransport mit Linienvorrang und Leergestell im Doppelspiel (A-47).

- US-213: Deadlock-Auflösung durch A*-Umplanung des Fahrzeugs mit dem geringsten Vorrang; Protokoll ohne Ausweichweg.
- US-212: FTS als Fördermittel im gemeinsamen Transportpool mit den Staplern, ohne Fahrerpflicht, nur auf
  freigegebenen Wegen, mit reduzierter Geschwindigkeit; Katalogtyp `VT-FTS`; Darstellung in Petrol (A-51).

- US-209: geplante Störereignisse (Lieferverzug, Fahrzeug- und Stationsausfall) mit Marken auf der Zeitleiste und
  Kennzahl `disruptions.applied` (A-52).

- US-210: Leergut bis zum Warenausgang: Bestand am Leergutsammelplatz, Rückverladung auf die Shuttles nach der
  Entladung, Erhaltung der Ladungsträger; Kennzahlen `empties.loadedOutLT`, `empties.stockMeanLT` (A-36).

- US-212 (Ergänzung): zulässige Auftragsarten je Fahrzeugtyp (`vehicleType.jobKinds`: `truck`, `storageRack`, `floor`);
  FTS führen standardmäßig nur Übergaben am Boden aus; Schemaregeln für den Transportpool bei Anlieferung und
  Bestellpunktverfahren (A-51, ADR-0011).
- Kennzahlen: `agv.utilization` (FTS getrennt), `traffic.deadlocksResolved`, `traffic.deadlocksOpen`, `jis.*`,
  `empties.*`, `inbound.*`, `storage.*`, `forklift.*`, `stopShare` und `stop*Min`, Personalkennzahlen
  (`personnel.*`, `shift.*`); Definitionen in `docs/datenmodell.md`, Abschn. 3.1.
- Dokumentation: ADR-0011 (Transportpool), ADR-0012 (JIS-Sequenzmodell), ADR-0013 (Deadlock-Auflösung),
  ADR-0014 (Betriebszeit als Bezugsgröße); Annahmen A-07 bis A-58; Prüfläufe 6 bis 11 in `docs/validierung.md`.

### Geändert

- Leergut-Rückverladung in Stapeln: optionale Felder `dock.emptiesPerTrip` (Standard 1, Demo 2) und
  `dock.emptiesLoadTimeS` (Beladezeit im Auflieger, Standard wie die Entladezeit, Demo Dreieck(35; 45; 70) s);
  LKW-Standzeit im Sollfall 73 statt 84 min (A-57). Wartezeit im Wegenetz ohne Pause und Störung des wartenden Fahrzeugs (A-58).
- UI-Nachprüfung 3: Zeitleiste in eigener Zeile der Fußleiste ohne Überlauf (H-1), Gruppierung der Störungsmarken
  nach Bildschirmabstand (M-1), Warnkacheln mit Symbol und Screenreader-Text (M-2), gemeinsames Zeitformat für Banner
  und Zeitleiste (M-3), Ereignisliste als Popover mit Escape (M-4), Zielgröße 24 px (N-3), Legende der
  Einschwingphase (N-1), Hinweis auf aufgelöste Verklemmungen nur 30 min (N-2).
- Befunde nach Prüflauf 9 und Review: Torfreigabe nach der letzten Leergut-Abgabe (V-23, `e212973`); Durchlaufzeit
  zählt ab dem Einsteuern in die Linie, nicht ab dem JIS-Sequenzabruf (K-neu-1, A-54); Verklemmungshinweis nur für
  ungelöste Fälle (H-neu-1, A-56); barrierearme Störungszeitleiste; Auslastung von Stapler und FTS getrennt
  (H-neu-3, A-55); doppelte Legendenzeile Routenzug entfernt, Fahrzeugzustände nach den Importen (N-neu-1, N-neu-2).
- Befunde `sim-validator` Prüflauf 8 (Zwischenlauf): JIS-Sequenzkorrektur bei überlappenden Vertauschungen und FIFO-Anlieferung
  (V-19); Stillstandsanteil in Betriebszeit einschließlich Personalmangel (V-21).
- Wareneingang nach `logistik-reviewer`: Torzuschlag, höchstens ein Stapler je Tor, Entladen in eine WE-Zone
  mit anschließender Einlagerung (A-35); Lagerkapazität in Lagerplätzen als wirksame Grenze (320 LE, A-30);
  Vorrang der Linienversorgung in der Staplerdisposition (A-32); sechster Stapler; Leergutplatz 50 LT.
  Schema additiv: `dock.unloadTimePerUnitS`, `dock.forkliftsPerDoor`, `dock.truckOverheadS`,
  `control.forkliftDispatch`.
- Fahrzeugstörungen nach `logistik-reviewer`: Vorbeifahren auf begegnungstauglichen Wegen, sonst Bergezeit;
  Ersatzauftrag für beladene Linienaufträge; MTBF/MTTR 150 h / 45 min (A-40).
- Befunde `sim-validator` Prüflauf 8: Deadlock-Auflösung nach Rückkehr der Wegeanfrage, Fahrschritt bleibt während
  der Anfrage im Plan (V-22); Leergestell-Abholauftrag, wenn keine Zustellung es mitnimmt (V-20).
- Befunde `sim-validator` Prüflauf 7: Standort des Staplers nach der Entladung (V-16), Deadlock-Markierung der ganzen
  Komponente (V-17), Routenzug-Fahrplan in Betriebszeit (V-18, A-48).
- Befunde `ui-reviewer`: Stillstandsursache aus der Simulation (K1), Fahrzeuglegende (H1), Hervorhebung gestörter und
  blockierter Fahrzeuge (H2), Kontraste (H3), Hinweis bei Verklemmung (H4), Pausenhinweis und Kalenderuhr (H5).
- Demo v1 nach `logistik-reviewer`: Gehwege mit Überweg (A-50), W-S als Mischverkehr, Einschwingphase 3,5 h,
  JIS-Transfer in Betriebszeit; Kennzahl Logistik-Personalkosten je Einheit.
- Befunde `sim-validator` Prüflauf 6: Torfreigabe nach der letzten Entladung (V-10), Teillieferungen mit
  Rückstandsauftrag (V-11), Kanban-Karten vor dem ersten Takt (V-12, ändert die v0-Hashes), Bestellpunkt löst bei
  Unterschreiten aus (V-13), Leergut im Stapler-Snapshot (V-14), eindeutige IDs (V-15).

### Behoben

- Kommissionierung: Ein leeres Supermarktfach blockierte die ganze Kartenwarteschlange, und eine verschachtelte
  Kommissionierung überschrieb Karten (Kartenverlust). Jetzt werden betroffene Karten übersprungen und nachgeholt.

## M1 – MVP (2026-11-28)

Umgesetzt: US-101 bis US-115. Offener Befund: V-9 (siehe `docs/validierung.md`).

### Neu

- US-101: Projektgerüst mit Vite, React und TypeScript (strict); ESLint mit Abhängigkeitsregel für `src/sim`
  (keine UI-Bibliotheken, keine Wanduhr, kein `Math.random`); Prettier; Vitest mit Abdeckungsschwelle;
  CI (Formatierung, Lint, Typprüfung, Tests, Build) und Deployment auf GitHub Pages; i18n-Grundgerüst (DE/EN).
- US-102: Deterministische Event-Queue (Min-Heap, Ordnung time/priority/seq), Simulator mit
  Kausalitätsprüfung und Ereignisprotokoll-Hash; 10⁶ Ereignisse in ca. 0,9 s.
- US-103: Zufallszahlen xoshiro128\*\* mit SplitMix32, quellenbezogene Ströme (CRN-fähig);
  Verteilungen konstant, gleich, Dreieck, exponentiell, gestutzt normal, (gestutzt) lognormal,
  empirisch; alle per Inversion; analytische Momente; Zod-Schema mit Parameterprüfung.
- US-104: Statistikobjekte (Tally nach Welford, zeitgewichtet, Zustandszeiten) mit Rücksetzung zum
  Ende der Einschwingphase; Replikationen mit t-Konfidenzintervall und gepaarter Differenz (CRN);
  M/M/1-Integrationstest (λ = 0,8/min, μ = 1/min, 20 Replikationen): W = 4,96 min [4,82; 5,10],
  L = 3,97 [3,85; 4,10], analytisch 5 bzw. 4.
- Validierung des Simulationskerns durch `sim-validator` (`tests/validation/`, `docs/validierung.md`):
  M/M/1 bei ρ = 0,5 und 0,8, Little's Law, D/D/1, Reproduzierbarkeit, Kausalität, KI-Überdeckung.
- US-105: Szenario-Schema v1 (Zod) mit referenzieller Integrität und Fehlerbericht mit Pfad;
  JSON-Laden/Speichern mit Round-Trip-Test; Autosave-Logik; Demo-Szenario v0
  `scenarios/demo-cockpit.json` (synthetisch, OEM-Sicht).
- US-107: Wegegraph aus achsparallelen Verkehrswegsegmenten (Kreuzungen, T-Stöße, Einbahn,
  Andienpunkt-Anbindung, Fahrzeugartfreigabe); Dijkstra mit Pfadrekonstruktion und Wegetabelle;
  Property-Test gegen Bellman-Ford.
- US-108 bis US-110: Fabrikmodell mit synchron getakteter Linie (Stillstandsursachen Fehlteil und
  Taktüberschreitung), asynchronem Modus mit Puffern und Blockierung, Materialverbrauch nach Stückliste am
  Verbauort, Kanban-Regelkreisen (Auslöser onEmpty/onFirstPick), Routenzug nach Fahrplan mit
  Haltestellen, Leergutrücknahme und Kapazitätsgrenze, Kommissionierung im Supermarkt;
  Kennzahlen Ausbringung, DLZ, WIP, Little-Prüfung, Stillstand je Ursache, Fehlteilereignisse,
  Routenzugauslastung, Fahrweg, Ladefaktor; Erhaltungsprüfung je Bereitstellplatz.
- US-111: Worker-Protokoll und Laufsteuerung (Zeitraffer 1x–1000x, Pause, Einzelschritt, Lauf bis
  Ende) mit Snapshots; testbar ohne Browser über eine injizierte Uhr.
- Auswertungszeitraum halboffen [Einschwingende, Laufende) (Hinweis V-2).
- US-106/US-112/US-113: Oberfläche mit PixiJS-Draufsicht (Raster, Maßstab, Zoom/Pan, Objekte verschieben,
  drehen, löschen, platzieren; Verkehrswege zeichnen und bearbeiten; Undo/Redo), Regelprüfung mit
  Startsperre, Stationszuständen mit Symbol und Fehlteilzähler, interpoliertem Routenzug, Stillstandsbanner,
  Kennzahlen mit Einheit, Bezugszeitraum und Definition, Objektliste für die Tastaturbedienung, DE/EN.
- US-114: Demo-Szenario v0 mit Plausibilitätsrechnung als Test; Kanban-Kartenformel mit Anbruchbehälter und
  streuungsbasiertem Sicherheitsbestand (A-21, ADR-0010); Demo-Szenario nach zwei Logistik-Reviews
  überarbeitet (7 Stationen, GLT-Bereitstellflächen, JIS-Platzhalter, 73 Sollkarten, Basisfall 69).
- US-115: Validierung des Fabrikmodells (Prüfläufe 2 bis 5 in `docs/validierung.md`): Fließlinie,
  Umlaufzeit, Kanban, Erhaltungssätze, Reproduzierbarkeit, Servicegrad im Sollfall; Prüflauf 5 bestanden.
- Schemaregel A-28: bei Auslöser `onEmpty` mindestens 2 Karten je Regelkreis (Befund V-7).
- Dokumentation: README zweisprachig (DE/EN) mit Einordnung nach Kritzinger et al. (2018), ADR-0010,
  Modellannahmen mit Kennzeichnung „ab M2“, Screenshots unter `docs/img/`.

### Geändert

- Auswertungszeitraum halboffen [Einschwingende, Laufende) (V-2).
- Fehlteilzähler und Bezeichnung „Fehlteilereignisse“ präzisiert: Kennzahl je Sachnummer, Stationszähler
  zählt Episoden (H-8); Haltestelle eines Regelkreises ist der erste Andienpunkt des Linienregals (A-27).

### Behoben

- V-4: veraltetes Taktereignis bei max t_i = Takt; V-5: `supply.cards` wirkungslos; V-8: Karten bei nicht
  angefahrener Haltestelle verloren; R-1: Andienpunkt auf kollinear überlappenden Wegen;
  V-7: Fehlteil über das Ende der Einschwingphase wird im Auswertungszeitraum gezählt.

## M0 – Architektur und Planung

### Neu

- Architektur, Datenmodell, Backlog, Modellannahmen, Demo-Szenario (synthetisch, OEM-Sicht), ADR-0001 bis ADR-0009.
