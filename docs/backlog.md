# FactoryTwin – Backlog (M0)

Status: **Entwurf zur Abstimmung** · Stand: 2026-11-27

## Konventionen

- **Format:** „Als *Rolle* möchte ich *Ziel*, um *Nutzen*.“ Abnahmekriterien (AK) sind prüfbar formuliert.
- **Rollen:**
  - **P** – Logistikplaner:in, die Layout und Steuerung plant und bewertet
  - **V** – Vorführpublikum, z. B. Recruiting oder Fachvorgesetzte
  - **E** – Entwickler:in bzw. Autor:in in der Rolle Qualitätssicherung
- **Priorität (MoSCoW):** Must / Should / Could. Could-Stories liegen unterhalb der Schnittlinie und entfallen bei Zeitknappheit zuerst.
- **Aufwand:** Gesamtaufwand des Autors in Stunden, einschließlich Review und Abnahme bei KI-gestützter Umsetzung. Die Werte sind Schätzungen (**Annahme**) und werden nach M1 anhand der Ist-Werte kalibriert.

**Kapazität (Annahme):** ca. 12 h/Woche über 8–10 Wochen, also ca. 95–120 h.

**Aufwandssumme:**

| Kategorie | Aufwand |
|---|---|
| Must | ≈ 121 h |
| Should | ≈ 14 h |
| Could | ≈ 3 h |

Die Must-Stories liegen damit an der Obergrenze der Kapazität. Hinzu kommt das Personalmodell (US-211), das in M0 nachträglich als Anforderung aufgenommen wurde. Daraus folgt:

1. Nach M1 werden die Schätzungen anhand der Ist-Aufwände kalibriert.
2. Should-Stories werden nur umgesetzt, wenn die Kalibrierung Spielraum zeigt. Die mit ✂ markierten Stories entfallen zuerst.
3. Lässt sich der Must-Umfang nicht halten, wird zuerst US-201 vereinfacht: Lager ohne Dock-Zeitfenster, Anlieferung als konstanter Zustrom.

---

## M1 – MVP (≈ 57 h)

Ziel: Eine synchron getaktete Montagelinie mit Supermarkt und einem Routenzug unter Kanban-Steuerung ist im Rasterlayout editierbar, läuft reproduzierbar und zeigt Kernkennzahlen.

| ID | Story | AK | Prio | h |
|---|---|---|---|---|
| US-101 | Als E möchte ich ein Projektgerüst mit CI und Deployment, um von Beginn an prüfbar auszuliefern. | Vite + React + TS strict; ESLint/Prettier; Vitest mit Coverage; GitHub Actions (lint, typecheck, test, build); Deployment auf GitHub Pages; Abhängigkeitsregel `src/sim` ↛ UI per ESLint | Must | 4 |
| US-102 | Als E möchte ich eine deterministische Event-Queue mit Simulationsuhr, um Ereignisse kausal korrekt abzuarbeiten. | Heap-Ordnung (t, prio, seq); Stornierung über Tokens; `schedule(t < now)` wirft; Property-Tests mit fast-check; 10⁶ Ereignisse < 1 s in Node (**Annahme** Zielwert) | Must | 4 |
| US-103 | Als E möchte ich seedbare Zufallszahlenströme und Verteilungen, um stochastische Läufe reproduzierbar zu machen. | xoshiro128\*\* + SplitMix32; ein Strom je Quelle; gleicher Seed ergibt gleiche Folge; Mittelwert und Varianz der Verteilungen aus 10⁵ Stichproben im 99-%-KI | Must | 3 |
| US-104 | Als E möchte ich Statistikobjekte und Replikationen mit Einschwingphase, um Kennzahlen statistisch abzusichern. | Tally (Welford), zeitgewichtet, Zustandszeiten; Reset bei `WarmUpEnd`; Mittelwert und 95-%-KI mit t-Verteilung | Must | 3 |
| US-105 | Als P möchte ich Szenarien als JSON speichern und laden, um Planungsstände zu sichern. | Zod-Schema `Scenario` v1; Import mit Fehlerbericht; Autosave in `localStorage`; Datei-Export | Must | 3 |
| US-106 | Als P möchte ich Objekte im 1-m-Raster platzieren, verschieben, drehen und löschen, um ein Hallenlayout zu entwerfen. | Station, Linienregal, Supermarkt, Puffer, Andienpunkte; Maßstabsleiste; Kollisionsprüfung mit Markierung; Undo/Redo; Bedienung per Maus und Tastatur | Must | 7 |
| US-107 | Als P möchte ich Verkehrswege zeichnen, um Fahrwege festzulegen. | Segmente mit Breite und Richtung; Graphableitung; Andienpunkte angebunden; nicht erreichbare Andienpunkte markiert; Dijkstra-Distanzmatrix | Must | 4 |
| US-108 | Als P möchte ich eine getaktete Montagelinie mit stochastischen Bearbeitungszeiten parametrieren, um Taktüberschreitungen und Stillstände zu untersuchen. | Taktzeit parametrierbar (60–90 s); synchroner und asynchroner Modus; Stillstand mit Ursache und Station; deterministische Fließlinie: TH = 1/max(t_i) (asynchron) bzw. 1/max(T, t_i) (synchron) | Must | 5 |
| US-109 | Als P möchte ich Teilestamm und Stückliste je Station pflegen, um den Materialbedarf je Einheit abzubilden. | Sachnummer, Ladungsträger, Füllmenge, Verbrauch je Einheit; Linienregal mit Kapazität in LT; Verbrauch bei Bearbeitungsbeginn; Fehlteil führt zu `missingPart` | Must | 3 |
| US-110 | Als P möchte ich die Linie per Kanban über einen Routenzug aus dem Supermarkt versorgen, um den Kanban-Regelkreis zu bewerten. | Karten mit Auslöser `onEmpty`; Routenzug mit Fahrplan, Route und Haltestellen; Kartenaufnahme, Kommissionierung, Belieferung, Leergutrücknahme; Supermarkt in M1 unbegrenzt nachversorgt (**Annahme**, in M2 ersetzt) | Must | 6 |
| US-111 | Als V möchte ich die Simulation starten, pausieren, im Einzelschritt ausführen und zwischen 1x und 1000x beschleunigen, um den Ablauf nachzuvollziehen. | Kern im Web Worker; typisiertes Protokoll; Anzeige von Soll- und Ist-Geschwindigkeit; UI bleibt bedienbar | Must | 3 |
| US-112 | Als V möchte ich Fahrzeuge und Zustände animiert sehen, um den Materialfluss intuitiv zu verstehen. | PixiJS-Draufsicht; interpolierte Routenzugfahrt; Stationszustände mit Farbe und Symbol; Füllstand der Linienregale | Must | 4 |
| US-113 | Als P möchte ich Kernkennzahlen live und am Laufende sehen, um Varianten fachlich zu bewerten. | Ausbringung, DLZ, WIP, Bestände, Auslastung (Routenzug, Stationen), Bandstillstand durch Fehlteile, Little-Prüfung; jede Kennzahl mit Einheit, Bezugszeitraum und Tooltip | Must | 3 |
| US-114 | Als V möchte ich ein vorbereitetes Demo-Szenario laden, um ohne Einarbeitung zu starten. | `scenarios/demo-cockpit.json` v0 mit ca. 6 Stationen, ca. 12 Sachnummern und 1 Routenzug; erzeugt im Basisfall nachvollziehbare Fehlteile | Must | 2 |
| US-115 | Als E möchte ich den MVP gegen analytische Referenzfälle prüfen, um die Korrektheit nachzuweisen. | `sim-validator`: M/M/1, Little's Law, Fließlinie, Umlaufzeit Routenzug, Kanban-Kartenformel, Erhaltungssätze, Reproduzierbarkeit; `docs/validierung.md` angelegt | Must | 3 |

## M2 – Fördermittel, Wegfindung, Störungen, Schicht- und Personalmodell (≈ 37 h)

| ID | Story | AK | Prio | h |
|---|---|---|---|---|
| US-201 | Als P möchte ich Wareneingang, Lager und LKW-Anlieferung in Zeitfenstern modellieren, um die Versorgungskette ab Rampe abzubilden. | Docks mit Toren; Zeitfenster mit Verspätungsverteilung; Entladung; Einlagerung per Stapler; Lagerkapazität | Must | 5 |
| US-202 | Als P möchte ich Stapler und FTS mit Transportauftragsdisposition einsetzen, um Einzelaufträge zu bedienen. | Fahrzeugtypen mit Geschwindigkeit beladen/leer, Kapazität, Lade- und Entladezeiten; Disposition FCFS mit nächstgelegenem freiem Fahrzeug; FTS nur auf freigegebenen Wegen | Must | 4 |
| US-203 | Als P möchte ich den Supermarkt per Bestellpunktverfahren aus dem Lager nachversorgen, um die Kette Lager → Supermarkt zu schließen. | (s, Q) je Sachnummer; Stapler-Auftrag bei Unterschreitung von *s*; ersetzt die unbegrenzte Nachversorgung aus M1 | Must | 2 |
| US-204 | Als P möchte ich, dass sich Fahrzeuge auf Wegsegmenten gegenseitig blockieren, um Engpässe im Wegenetz zu erkennen. | Segmentreservierung mit Kapazität je Richtung; Wartezeit je Kante; Deadlock-Erkennung über Wartegraph; Umplanung per A* | Must | 5 |
| US-205 | Als P möchte ich Störungen über MTBF/MTTR für Stationen und Fördermittel abbilden, um Verfügbarkeitseffekte zu bewerten. | Betriebszeitbasierte Ausfallzeit; Zustand `down`; Verfügbarkeit im Langlauf ≈ MTBF/(MTBF+MTTR) im KI | Must | 3 |
| US-206 | Als P möchte ich ein Schichtmodell mit Pausen hinterlegen und Nacht- bzw. Zusatzschichten bei Bedarf zu- oder abschalten, um Betriebszeit und Kapazität zu variieren. | Standard: 3-Schicht-Betrieb mit Früh, Spät und Nacht à 8 h, also 24 h an Mo–Fr; Nachtschicht je Wochentag zu- und abschaltbar (Umstellung auf 2-Schicht-Betrieb); Zusatzschichten (z. B. Sa-Früh, So-Nacht) je Woche zuschaltbar; Schichten über Mitternacht; Überlappungsprüfung; Pausen mit preempt-resume; Kennzahlen je Schicht und Schichtart | Must | 4 |
| US-211 | Als P möchte ich die Personalbesetzung je Schicht und Rolle festlegen und zusätzliches Personal zuweisen, um Personalengpässe und den Nutzen zusätzlicher Kräfte zu bewerten. | Rollen: Werker:in, Routenzugfahrer:in, Staplerfahrer:in, Kommissionierer:in, Wareneingang; Kopfzahl je Schichtart und Wochentag, Zusatzpersonal über spezifischere Einträge; Fahrzeuge mit Fahrerpflicht und Stationen nur mit Besetzung einsatzfähig (Zustand `unstaffed`); Kommissionierung und Entladung parallel bis zur Kopfzahl; Kennzahlen: Personalauslastung je Rolle und Schicht, Ausbringung je Personalstunde, Personalkosten inkl. Schichtzuschlägen | Must | 4 |
| US-207 | Als P möchte ich Verkehrswegbreiten gegen parametrierbare Mindestbreiten prüfen, um Planungsfehler früh zu erkennen. | Regel in Anlehnung an ASR A1.8 (Rand- und Begegnungszuschlag, Gehwegbreite); Verstoß mit Erklärung und Sollbreite; Parameter in `modellannahmen.md` | Must | 2 |
| US-208 | Als P möchte ich variantenabhängige Teile JIS in Sequenz anliefern, um Sequenzversorgung zu untersuchen. | Abruf bei Sequenzfreigabe mit Vorlaufzeit; Sequenzierbereich; Sequenzgestell mit *n* Plätzen; Fehlteil bei fehlender Sequenzposition | Should | 4 |
| US-209 | Als P möchte ich geplante Störereignisse (Lieferverzug, Routenzugausfall) einspielen, um die Robustheit eines Layouts zu prüfen. | Störereignisse im Szenario; Anzeige in Zeitleiste; Wirkung in den Kennzahlen | Should | 2 |
| US-210 | Als P möchte ich Leergut bis zum Warenausgang zurückführen, um den Ladungsträgerkreislauf zu schließen. | Leergutsammelplatz; Abholung im Warenausgang; Erhaltungssatz für Ladungsträger | Should ✂ | 2 |

## M3 – Dashboard, Szenariovergleich, Heatmap, Von-Nach-Matrix (≈ 19 h)

| ID | Story | AK | Prio | h |
|---|---|---|---|---|
| US-301 | Als P möchte ich ein Kennzahlen-Dashboard, um Verläufe und Ursachen zu analysieren. | ECharts: Bestandsverläufe, gestapelte Zustandsanteile je Ressource, Stillstands-Pareto; Legende, Einheit, Zeitbezug | Must | 4 |
| US-302 | Als P möchte ich mehrere Replikationen mit Einschwingphase ausführen, um belastbare Aussagen zu treffen. | Worker-Pool; Fortschrittsanzeige; KI je Kennzahl; Welch-Diagramm zur Bestimmung der Einschwingphase | Must | 4 |
| US-303 | Als P möchte ich zwei Varianten gegenüberstellen, um Layout- oder Steuerungsentscheidungen zu begründen. | Variante duplizieren und ändern; CRN; Differenz absolut und relativ mit gepaartem KI; Kennzeichnung signifikant/nicht signifikant | Must | 4 |
| US-304 | Als P möchte ich eine Heatmap der Verkehrsdichte und ein Spaghetti-Diagramm sehen, um Verkehrsschwerpunkte zu erkennen. | Durchfahrten je Kante/Zelle und Stunde; Wartezeiten; Legende; ein- und ausblendbar | Must | 3 |
| US-305 | Als P möchte ich Von-Nach-Matrix und Sankey-Diagramm sehen, um Transportbeziehungen zu bewerten. | Matrix in LT und LT·m; Sankey nach Bereichstypen; konsistent mit dem Buchungsjournal | Must | 3 |
| US-306 | Als P möchte ich Kennzahlen als CSV exportieren, um sie extern weiterzuverarbeiten. | Trennzeichen und Dezimalformat wählbar; Metadaten (Szenario-Hash, Seed, Replikationen) | Must | 1 |

## M4 – Gamification, Missionen, Datenimport (≈ 15 h, davon 3 h Could)

| ID | Story | AK | Prio | h |
|---|---|---|---|---|
| US-401 | Als V möchte ich ein Budget aus Investitions- und Betriebskosten sehen, um Zielkonflikte zu verstehen. | Kosten je Objekt und Fahrzeug; Budgetanzeige; Kosten je Einheit | Must | 2 |
| US-402 | Als V möchte ich Missionen mit Zielen und Restriktionen spielen, um die Planungslogik spielerisch zu erleben. | 3 Missionen; Zielprüfung über untere KI-Grenze; Restriktionen (u. a. maximale Fahrzeuganzahl, maximale Kopfzahl je Rolle und Schicht, Budget) werden im Editor erzwungen; Score mit Aufschlüsselung | Must | 4 |
| US-403 | Als V möchte ich Störereignisse in Missionen erleben, um Robustheit als Ziel zu erkennen. | Missionen mit Störereignissen aus US-209 | Should | 1 |
| US-404 | Als P möchte ich Teilestamm und Bedarfe aus CSV/JSON importieren, um eigene Daten zu nutzen. | Importdialog; Zuordnung der Spalten; Fehlerbericht mit Zeile und Feld | Must | 3 |
| US-405 | Als P möchte ich einen vereinfachten Lieferabruf einlesen, um daraus Anlieferbedarfe zu erzeugen. | Format angelehnt an VDA 4905; Abbildung auf Zeitfenster; ausdrücklich als vereinfacht gekennzeichnet | Could | 3 |
| US-406 | Als V möchte ich eine geführte Einführung, um die Vorführung ohne Erklärung zu verstehen. | Overlay in 5 Schritten entlang des Demo-Drehbuchs; überspringbar | Should | 2 |

## M5 – Dokumentation, Demo, Portfolio (≈ 10 h)

| ID | Story | AK | Prio | h |
|---|---|---|---|---|
| US-501 | Als V möchte ich ein zweisprachiges README, um Projekt und Kompetenz schnell zu erfassen. | Gliederung nach `docs-writer`; Einordnung nach Kritzinger et al. (2018); Limitationen; Rolle des Autors und der KI | Must | 3 |
| US-502 | Als P möchte ich einen Validierungsbericht, um der Simulation zu vertrauen. | `docs/validierung.md` mit Datum und Commit-Hash; alle Referenzfälle | Must | 1 |
| US-503 | Als V möchte ich ein finales Demo-Szenario mit GIF, um die Vorführung in 5 Minuten zu erleben. | Demo-Drehbuch (unten) durchspielbar; GIF ≤ 30 s im README | Must | 3 |
| US-504 | Als V möchte ich die Oberfläche auf Englisch nutzen, um das Projekt international vorzuzeigen. | i18n-Schlüssel ab M1; englische Übersetzung mit konsistenter Fachterminologie | Should | 2 |
| US-505 | Als E möchte ich einen Playwright-Smoke-Test, um die Vorführfähigkeit automatisch abzusichern. | Demo laden, starten, Kennzahl > 0 | Should ✂ | 1 |

## Unterhalb der Schnittlinie (Could, nicht eingeplant)

- Isometrische Ansicht (nur andere Projektion in `render/projection.ts`)
- Bedarfsgesteuerter Routenzug (Abfahrt bei Mindestauftragsmenge)
- FTS mit Ladezyklen und Ladestationen
- Strenge EDIFACT-DELFOR-Verarbeitung
- MQTT-Demo-Adapter (digitaler Schatten mit simuliertem Broker)
- Mehrere Montagelinien und Variantenfließlinie mit Springer-Logik

---

## Demo-Drehbuch (5 Minuten, Zielbild)

Die genannten Effekte sind Zielbilder für die Parametrierung des Demo-Szenarios. Es handelt sich **nicht** um Ergebnisse.

| Zeit | Schritt | Gezeigte Kompetenz |
|---|---|---|
| 0:00–0:30 | Demo „Cockpit-Vormontage“ laden; Layout erklären: Wareneingang, Lager, Supermarkt, Linie mit Taktstationen, Routenzugschleife | Fabrikplanung, Fachterminologie |
| 0:30–1:30 | Lauf mit 200x; Routenzug fährt, Linie taktet; Dashboard zeigt Bandstillstände durch Fehlteile an einer Station | Ereignisdiskrete Simulation, Kennzahlen |
| 1:30–2:30 | Mission „Fehlteilstillstände beseitigen ohne zusätzlichen Routenzug“; Maßnahme: Kanban-Karten neu dimensionieren oder Routenzugzyklus verkürzen | Kanban-Dimensionierung, Zielkonflikte |
| 2:30–3:30 | Variante B mit 10 Replikationen; A/B-Vergleich mit Konfidenzintervallen | Statistische Auswertung, Variantenbewertung |
| 3:30–4:30 | Heatmap und Von-Nach-Matrix zeigen Verkehrsschwerpunkt am Supermarkt; Little-Prüfung | Materialflussanalyse |
| 4:30–5:00 | Validierungsseite: M/M/1 analytisch vs. simuliert; Einordnung digitales Modell/Schatten/Zwilling | Methodenkompetenz, kritische Reflexion |
