# FactoryTwin – Architektur (M0)

Status: **freigegeben (M0)**, umgesetzt in M1 · Stand: 2026-11-28

Dieses Dokument beschreibt Architektur, Bausteine, Laufzeitverhalten und Ordnerstruktur von FactoryTwin. Das Datenmodell steht in [`datenmodell.md`](datenmodell.md), das Backlog in [`backlog.md`](backlog.md), die Standardparameter in [`modellannahmen.md`](modellannahmen.md) und die Einzelentscheidungen in [`adr/`](adr/). Quellen sind in [`quellen.md`](quellen.md) gesammelt.

Kennzeichnung im Dokument: **Annahme** steht für einen begründeten, aber nicht belegten Wert oder eine nicht belegte Festlegung. `[Quelle prüfen]` bedeutet, dass die Angabe aus der Fachliteratur stammt, bibliografische Details oder Zahlenwerte vor der Veröffentlichung aber noch am Original geprüft werden müssen.

---

## 1 Zweck und Abgrenzung

FactoryTwin ist eine rein clientseitige Webanwendung. Sie dient der Planung eines Hallenlayouts und der **ereignisdiskreten Simulation** innerbetrieblicher Materialflüsse in einem automobilen Vormontagebereich.

_Ereignisdiskrete Simulation_ (Discrete-Event Simulation, DES) bezeichnet Modelle, deren Zustand sich nur zu diskreten Zeitpunkten (Ereignissen) ändert. Zwischen zwei Ereignissen bleibt der Zustand konstant, und die Simulationsuhr springt direkt zum nächsten Ereignis (Law 2015, Kap. 1.3).

Nach der Klassifikation von Kritzinger et al. (2018) ist FactoryTwin ein **digitales Modell**: Zwischen realem und virtuellem Objekt gibt es keinen automatischen Datenfluss. Abschnitt 11 beschreibt den Weg zum digitalen Schatten (automatischer Datenfluss real → virtuell) und zum digitalen Zwilling (bidirektional). Der Arbeitstitel „Twin“ wird in der Dokumentation entsprechend eingeordnet und nicht als fachliche Behauptung verwendet.

Das Vorgehen lehnt sich an das Simulationsvorgehen der VDI 3633 Blatt 1 an (Aufgabendefinition → Systemanalyse → Modellformalisierung → Implementierung → Experimente und Analyse, mit begleitender Verifikation und Validierung nach Rabe, Spieckermann und Wenzel 2008). Die Layoutplanung entspricht der Phase Grob- und Feinplanung nach VDI 5200 Blatt 1, wird aber nur vereinfacht abgebildet. FactoryTwin ist kein Fabrikplanungswerkzeug im Sinne der vollständigen Richtlinie.

## 2 Qualitätsziele

| Prio | Qualitätsziel                       | Messbares Kriterium                                                                                                                       | Status                |
| ---- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1    | **Korrektheit und Validierbarkeit** | Analytische Referenzfälle (M/M/1, Little's Law, deterministische Fließlinie, Routenzug-Umlaufzeit, Kanban) bestehen gemäß `sim-validator` | Zielwert              |
| 2    | **Reproduzierbarkeit**              | Gleicher Seed und gleiches Szenario ergeben einen bitidentischen Ereignisprotokoll-Hash                                                   | Zielwert              |
| 3    | **Vorführbarkeit**                  | Demo-Szenario laden, starten und erste Erkenntnis ablesen in < 2 min; Gesamtvorführung ≤ 5 min                                            | Zielwert              |
| 4    | **Leistung**                        | ≥ 30 FPS bei 1000-facher Geschwindigkeit im Demo-Szenario; 1 Schicht (8 h) ohne Darstellung in < 1 s auf einem Mittelklasse-Laptop        | Zielwert, **Annahme** |
| 5    | **Wartbarkeit**                     | Simulationskern ohne Abhängigkeit zu UI, DOM, React und PixiJS; Zeilenabdeckung `src/sim` ≥ 90 %                                          | Zielwert, **Annahme** |

## 3 Systemkontext

```mermaid
flowchart LR
  U[Nutzer:in<br/>Logistikplaner / Demo-Publikum] -->|Layout, Parameter, Missionen| APP[FactoryTwin<br/>Browser, rein clientseitig]
  F1[(Szenario-JSON)] <-->|Laden / Speichern| APP
  F2[(CSV / JSON:<br/>Teilestamm, Bedarfe)] -->|Import| APP
  F3[(Vereinfachter Lieferabruf<br/>angelehnt an VDA 4905 / DELFOR)] -->|Import, optional| APP
  APP -->|Export| F4[(Kennzahlen-CSV)]
  APP -.->|zukünftig: Adapter| EXT[MQTT-Broker / OPC-UA-Gateway]
  GH[GitHub Pages] -->|statische Auslieferung| APP
```

Es gibt kein Backend. Alle Daten bleiben im Browser (lokaler Speicher, Datei-Export).

## 4 Bausteinsicht

### 4.1 Schichten und Module

```mermaid
flowchart TB
  subgraph Main["Hauptthread"]
    UI["ui/ – React-Komponenten<br/>Editor, Lauf, Dashboard, Vergleich, Missionen"]
    RENDER["render/ – PixiJS-Szene<br/>Raster, Objekte, Fahrzeuge, Overlays"]
    STORE["store/ – Zustand-Stores<br/>Szenario, Editor-Historie, Lauf, UI"]
    GAME["game/ – Missionen, Budget, Score"]
    IO["io/ – Import/Export, Lieferabruf"]
    I18N["i18n/"]
  end
  subgraph Worker["Web Worker(s)"]
    WK["sim/worker – Protokoll, Laufsteuerung"]
    SIM["sim/ – Simulationskern<br/>core, model, components, control,<br/>routing, calendar, kpi, experiment"]
  end
  DOMAIN["domain/ – Zod-Schemas, Typen, Einheiten,<br/>Layout-Regelprüfung (rein funktional)"]

  UI --> STORE
  UI --> RENDER
  UI --> GAME
  UI --> IO
  UI --> I18N
  RENDER --> STORE
  STORE -->|postMessage| WK
  WK --> SIM
  SIM --> DOMAIN
  STORE --> DOMAIN
  GAME --> DOMAIN
  IO --> DOMAIN
  RENDER --> DOMAIN
```

### 4.2 Modulverantwortung

| Modul            | Verantwortung                                                                                                                                      | Darf importieren                                                |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `domain/`        | Datenvertrag (Zod-Schemas, abgeleitete TS-Typen), Einheiten, Schema-Migrationen, Layout-Regelprüfung (Kollision, Wegbreiten nach ASR A1.8)         | nur `zod`                                                       |
| `sim/core`       | Simulationsuhr, Event-Queue, Zufallszahlenströme, Verteilungen, Statistikobjekte                                                                   | nichts außerhalb `sim/core`                                     |
| `sim/model`      | Kompilierung `Scenario → SimModel` (Wegegraph, Distanzmatrix, Komponenteninstanzen), Laufzeit-Entitäten                                            | `domain`, `sim/*`                                               |
| `sim/components` | Station, Montagelinie, Puffer, Lager, Supermarkt, Linienregal, Dock, Fahrzeug, Personalpool je Rolle                                               | `sim/core`, `sim/routing`, `sim/calendar`                       |
| `sim/control`    | Steuerungsprinzipien (Kanban, Bestellpunktverfahren, JIT, JIS), Disposition von Transportaufträgen, Routenzug-Fahrplan                             | `sim/core`, `sim/components`                                    |
| `sim/routing`    | Wegegraph, Dijkstra, A*, Segmentreservierung, Deadlock-Erkennung                                                                                   | `sim/core`                                                      |
| `sim/calendar`   | Schichtmodell (Schichtarten, Wochenplan, Zusatzschichten, Nachtarbeit), Pausen, Personalbesetzung je Schicht, Umrechnung Simulationszeit ↔ Uhrzeit | `domain`                                                        |
| `sim/kpi`        | Kennzahlenberechnung, Von-Nach-Matrix, Heatmap-Zähler, Little-Prüfung                                                                              | `sim/core`                                                      |
| `sim/experiment` | Replikationen, Einschwingphase, Konfidenzintervalle, Variantenvergleich mit gemeinsamen Zufallszahlen                                              | `sim/*`                                                         |
| `sim/worker`     | Nachrichtenprotokoll und zeitliche Kopplung an die Wanduhr                                                                                         | `sim/*`, `domain`                                               |
| `io/`            | CSV/JSON-Import mit Fehlerbericht, Lieferabruf-Parser, CSV-Export                                                                                  | `domain`                                                        |
| `game/`          | Missionsdefinition, Zielprüfung, Budget, Score (reine Funktionen auf Kennzahlen)                                                                   | `domain`                                                        |
| `store/`         | Zustand-Stores, Undo/Redo, Persistenz, Worker-Client                                                                                               | `domain`, `io`, `game`                                          |
| `render/`        | PixiJS-Szene, Ebenen, Projektion, Interpolation von Fahrzeugbewegungen                                                                             | `domain`, `store`                                               |
| `ui/`            | React-Komponenten                                                                                                                                  | alles außer `sim/*` (Ausnahme: Typen aus `sim/worker/protocol`) |

**Abhängigkeitsregel:** `src/sim/**` importiert weder React, PixiJS, ECharts noch DOM-APIs. Die Regel wird per ESLint (`no-restricted-imports` bzw. `eslint-plugin-boundaries`) in CI erzwungen. Damit bleibt der Kern in Node unter Vitest testbar, ohne Browser (ADR-0001).

## 5 Laufzeitsicht

### 5.1 Vom Layout zum Simulationsmodell

1. Der Editor verändert das `Scenario` im `scenarioStore` über Befehle mit Undo/Redo (ADR-0008).
2. Nach jeder Änderung läuft die Regelprüfung aus `domain/layout-rules`. Verstöße erscheinen als Overlay mit Begründung.
3. Beim Start wird das Szenario per Zod validiert und an den Worker gesendet.
4. Der Worker kompiliert das `SimModel`:
   - Wegegraph aus den Verkehrswegsegmenten
   - Anbindung der Andienpunkte (Übergabepunkte der Objekte)
   - Distanzmatrix (Dijkstra) zwischen allen Andienpunkten
   - Komponenteninstanzen und Zufallszahlenströme

### 5.2 Interaktiver Lauf (animiert)

```mermaid
sequenceDiagram
  participant UI as UI / Store
  participant W as Sim-Worker
  UI->>W: init(scenario, seed)
  W-->>UI: ready(modelSummary) | error(validationIssues)
  UI->>W: run(speed = 100)
  loop alle ~33 ms Wanduhr
    W->>W: Ereignisse bis t_ziel = t_sim + speed · Δt_Wand abarbeiten<br/>(Budget: max. N Ereignisse je Scheibe)
    W-->>UI: snapshot(t_sim, Bewegungen, Zustände, Bestandsdeltas, Live-KPIs)
  end
  UI->>UI: requestAnimationFrame: Positionen interpolieren
  UI->>W: setSpeed(1000) | pause() | step() | stop()
  W-->>UI: finished(results)
```

- **Zeitliche Kopplung:** Der Worker bestimmt die Zielsimulationszeit aus Wanduhr und Geschwindigkeitsfaktor (Pause, 1x bis 1000x). Bei Überlast (Ereignisbudget erschöpft) läuft die Simulation langsamer als nominal. Die Oberfläche zeigt die tatsächlich erreichte Geschwindigkeit an.
- **Bewegungsdarstellung:** Fahrzeugbewegungen werden als Segmentfahrten `(x0, y0, x1, y1, t0, t1)` übertragen, nicht als Einzelpositionen. Der Hauptthread interpoliert zwischen den Snapshots linear. Das hält die Nachrichten klein und die Animation flüssig, auch wenn zwischen zwei Snapshots tausende Ereignisse liegen.
- **Bestände:** Es werden nur Änderungen seit dem letzten Snapshot übertragen.

### 5.3 Experimentlauf (Replikationen, Variantenvergleich)

- Replikationen laufen ohne Snapshots in einem Worker-Pool mit `min(hardwareConcurrency − 1, R)` Workern.
- Jede Replikation _r_ erhält den Basis-Seed `hash(seed, r)`. Die Ergebnisse werden nach Ablauf der Einschwingphase aggregiert. Ausgewiesen werden der Mittelwert und das 95-%-Konfidenzintervall über die Replikationsmittelwerte mit t-Verteilung (Law 2015, Kap. 9).
- Beim **Variantenvergleich A/B** nutzen beide Varianten identische Replikations-Seeds und quellenbezogene Zufallszahlenströme. Dieses Verfahren heißt _Common Random Numbers_ (CRN). Es senkt die Varianz der Differenz und erlaubt ein gepaartes Konfidenzintervall der Differenz (Law 2015, Kap. 11.2).

## 6 Entwurf des Simulationskerns

### 6.1 Modellierungsparadigma

Der Kern ist **ereignisorientiert** (Event Scheduling) aufgebaut. Jede Komponente ist ein expliziter endlicher Zustandsautomat. Generator-basierte Prozessinteraktion im Stil von SimPy wurde verworfen, weil explizite Zustände direkt in Auslastungsstatistik, Visualisierung und Snapshots eingehen und sich leichter prüfen lassen (ADR-0003).

### 6.2 Zeit, Ereignisse, Determinismus

- Die Simulationszeit wird als `float64` in **Sekunden** geführt. _t_ = 0 entspricht dem Beginn der ersten Schicht im Kalender (ADR-0004).
- Die Event-Queue ist ein binärer Min-Heap mit der Ordnung `(t, priority, seq)`. `seq` ist ein monoton steigender Einfügezähler. Gleichzeitige Ereignisse werden damit eindeutig und deterministisch nach FIFO abgearbeitet.
- Ereignisse werden verzögert storniert: Jedes geplante Ereignis trägt ein Token, und stornierte Tokens werden beim Entnehmen übersprungen. Das wird für Unterbrechungen durch Störungen und Pausen benötigt.
- Kausalität: `schedule(t)` mit `t < now` löst eine Ausnahme aus. Die Prüfung ist Teil der Property-Tests.
- Ereignisprotokoll: Ein fortlaufender FNV-1a-Hash über `(t, type, entityId)` dient dem Reproduzierbarkeitsnachweis. Ein optionaler Ringpuffer hält die letzten _n_ Ereignisse für die Fehlersuche.

### 6.3 Zufallszahlen und Verteilungen

- Als Generator dient **xoshiro128\*\*** (Blackman und Vigna 2021). Er rechnet mit 32-Bit-Ganzzahlen und ist daher in JavaScript exakt und schnell. Initialisiert wird er über SplitMix32 aus `hash(seed, replikation, quellenId)`.
- Jede stochastische Quelle erhält einen eigenen Strom, etwa „Bearbeitungszeit Station ST-030“, „Ausfall Routenzug RZ-1“ oder „LKW-Verspätung Dock 2“. Fügt man in Variante B eine Station hinzu, verschieben sich deshalb nicht die Zufallszahlen aller übrigen Quellen. Das ist Voraussetzung für einen wirksamen CRN-Einsatz.
- Folgende Verteilungen sind vorgesehen:

| Verteilung       | Parameter                                                      | Erzeugung                                              |
| ---------------- | -------------------------------------------------------------- | ------------------------------------------------------ |
| konstant         | Wert                                                           | –                                                      |
| gleichverteilt   | min, max                                                       | Inversion                                              |
| Dreieck          | min, Modalwert, max                                            | Inversion                                              |
| exponentiell     | Mittelwert                                                     | Inversion                                              |
| Normal, gestutzt | μ, σ, min, max                                                 | Inversion (Acklam), gestutzt                           |
| Lognormal        | Mittelwert _m_, Variationskoeffizient _cv_ (optional min, max) | Inversion über ln; σ² = ln(1 + cv²), μ = ln _m_ − σ²/2 |
| empirisch        | Stützstellen                                                   | Inversion                                              |

Alle Verteilungen werden per **Inversion** erzeugt und verbrauchen damit genau eine Zufallszahl je Ziehung. Die Quantilfunktionen sind monoton steigend. Bei gemeinsamen Zufallszahlen bleiben die Ströme zweier Varianten dadurch synchron, und Ziehungen gleicher Quellen sind positiv korreliert (Law 2015, Kap. 11.2). Gestutzte Normal- und Lognormalverteilungen werden ohne Verwerfung erzeugt, also mit deterministischem Rechenaufwand. Liegt das zulässige Intervall vollständig im oberen Ausläufer, wird gespiegelt gerechnet, um Auslöschung bei Φ ≈ 1 zu vermeiden. Für Φ⁻¹ wird die rationale Approximation nach Acklam verwendet (relativer Fehler < 1,15 · 10⁻⁹), für Φ die erfc-Approximation aus Press et al. (relativer Fehler < 1,2 · 10⁻⁷). Beide Fehlergrenzen sind gegen Referenzwerte getestet.

Die Lognormalverteilung wird bewusst über Mittelwert und Variationskoeffizient parametriert. Planer kennen in der Regel die mittlere Zeit und die Streuung, nicht aber μ und σ der zugrunde liegenden Normalverteilung.

### 6.4 Statistikerfassung

- **Tally** (beobachtungsbasiert, z. B. Durchlaufzeit): Mittelwert und Varianz nach dem Verfahren von Welford (1962), dazu Minimum, Maximum und optional ein Histogramm für P95.
- **Zeitgewichtete Statistik** (z. B. Bestand, WIP): Integral über die Zeit, Mittelwert = ∫ x(t) dt / T.
- **Zustandszeiten je Ressource:** Arbeiten, Fahren beladen, Fahren leer, Laden/Entladen, Warten (unterversorgt), Blockiert, Gestört, Pause.
- **Systemtyp und Auswertungshorizont:** Im Standardfall läuft der Betrieb rund um die Uhr in drei Schichten. Das System ist damit _nicht terminierend_, und eine Analyse des eingeschwungenen Zustands mit Einschwingphase ist angemessen (Law 2015, Kap. 9). Pausen, Schichtwechsel und betriebsfreie Wochenenden erzeugen jedoch eine periodische Instationarität. Der Auswertungszeitraum wird daher auf ganze Perioden gelegt: Vielfache von 24 h bzw. ganze Wochen, wenn das Schichtmodell nach Wochentagen variiert. Kennzahlen werden zusätzlich je Schicht und Schichtart ausgewiesen.
- **Einschwingphase:** Bei `warmUpEnd` werden alle Statistiken zurückgesetzt, Bestände und Zustände bleiben erhalten. Die Länge der Einschwingphase lässt sich in M3 mit dem Verfahren nach Welch über gleitende Mittelwerte mehrerer Replikationen grafisch bestimmen (Law 2015, Kap. 9.5.1).

### 6.5 Fachliche Komponenten (Überblick)

```mermaid
flowchart LR
  LKW[LKW-Anlieferung<br/>Zeitfenster] --> DOCK[Dock /<br/>Wareneingang]
  DOCK -->|Stapler, GLT| LAGER[Lager<br/>Hochregal/Blocklager]
  LAGER -->|Stapler, Bestellpunkt s,Q| SM[Supermarkt]
  SM -->|Routenzug, Kanban| LR[Linienregal /<br/>Bereitstellung am Verbauort]
  LAGER -->|Stapler/FTS, JIS-Sequenz| LR
  LR --> LINIE[Montagelinie<br/>Taktstationen + Puffer]
  LINIE --> WA[Warenausgang]
  LR -.->|Leergut| SM
  SM -.->|Leergut| LG[Leergutsammelplatz] -.-> WA
```

- **Montagelinie:** Standardmäßig eine _synchron getaktete_ Linie. Alle Stationen eines Linienabschnitts takten gleichzeitig weiter, sobald die Taktzeit abgelaufen ist und alle Stationen fertig sind. Sind eine oder mehrere Stationen nicht fertig, entsteht ein **Bandstillstand**. Ursache ist entweder ein Fehlteil, eine Störung, eine Taktüberschreitung, eine Blockierung oder eine Unterversorgung, jeweils der Station zugeordnet. Für Validierungsfälle wie M/M/1 und Tandemwarteschlange gibt es zusätzlich den _asynchronen_ Modus mit Puffern und Blockierung nach der Bearbeitung (ADR-0007).
- **Materialverbrauch:** Jede Station verbraucht je Einheit die Stücklistenmenge aus dem Linienregal, und zwar zu Beginn der Bearbeitung. Fehlt ein Teil, wartet die Station im Zustand `missingPart`.
- **Bestandsführung:** Alle Bestandsbewegungen laufen über ein Buchungsjournal `(t, von, nach, Sachnummer, Menge)`. Der Erhaltungssatz Zugang − Abgang = Bestandsänderung ist damit je Sachnummer prüfbar. Gerechnet wird in Stück. Ladungsträger werden als Vollgut- bzw. Leergutzähler je Ort geführt, dazu ein angebrochener Behälter am Verbauort.
- **Kanban:** Wird ein Behälter am Verbauort leer, entsteht eine Leergutmeldung und die Karte wird freigegeben. Der Auslöser ist parametrierbar (`onEmpty` oder `onFirstPick`). Der Routenzug sammelt die Karten beim Halt ein, kommissioniert im Supermarkt und liefert im folgenden Umlauf. Die Wiederbeschaffungszeit beträgt damit etwa zwei Zykluszeiten. Diese Wirkungsweise wird in der Literatur zu Routenzugsystemen beschrieben, ist hier aber eine **Annahme** `[Quelle prüfen: Günthner et al. 2012]`.
- **Routenzug:** Er fährt nach Fahrplan mit fester Zykluszeit auf einer festen Route mit Haltestellen. Die bedarfsgesteuerte Abfahrt ist eine spätere Erweiterung.
- **Stapler und FTS:** Sie bearbeiten Einzelaufträge (Transportaufträge). Die Disposition erfolgt in M2 nach FCFS mit Zuteilung an das nächstgelegene freie Fahrzeug.
- **Störungen:** Die Zeit bis zum Ausfall wird in Betriebszeit gezählt (_busy-time based_), nicht in Kalenderzeit (Law 2015, Kap. 14.4). Die Reparaturdauer folgt einer parametrierten Verteilung. Die technische Verfügbarkeit ergibt sich als A = MTBF / (MTBF + MTTR).
- **Schichtmodell:** Standard ist ein 3-Schicht-Betrieb mit Früh, Spät und Nacht à 8 h, also 24 h an Mo–Fr. Nachtschichten lassen sich je Wochentag abschalten und als Zusatzschichten für einzelne Wochen zuschalten. Gleiches gilt für Sonderschichten am Wochenende. Außerhalb aktiver Schichten sind alle Ressourcen im Zustand `offShift`; laufende Bearbeitungen werden wie bei Pausen unterbrochen und fortgesetzt.
- **Pausen:** Zu Pausenbeginn werden laufende Bearbeitungen unterbrochen (_preempt-resume_) und nach der Pause mit der Restzeit fortgesetzt. Ob Logistikressourcen in den Pausen der Linie weiterarbeiten, ist je Ressource einstellbar. Standardmäßig pausieren sie mit, was eine **Annahme** ist.
- **Personal:** Für jede Rolle gibt es einen Personalpool, dessen Kopfzahl beim Schichtbeginn aus der Besetzungstabelle gesetzt wird. Grundbesetzung und Zusatzpersonal werden je Schichtart, Wochentag und Woche festgelegt (ADR-0009).
  - _Bindung je Schicht:_ Werker:innen werden Stationen zugeordnet, Fahrerinnen und Fahrer den Fahrzeugen. Ohne Besetzung ist die Ressource `unstaffed`; an der Linie entsteht dann ein Stillstand mit der Ursache _Personalmangel_.
  - _Bindung je Auftrag:_ Kommissionierung und Wareneingang belegen eine Person je Auftrag und geben sie danach wieder frei. Weitere Aufträge warten in einer FIFO-Warteschlange.
  - Zusätzliches Personal wirkt damit unmittelbar auf Kapazität, Wartezeiten und Kosten und ist in Missionen als Restriktion oder Kostenfaktor nutzbar.

## 7 Wegfindung und Blockierung

Ausführlich in ADR-0006.

- **Verkehrswege** sind achsparallele Segmente mit Mittellinie und Breite in ganzen Metern, gezeichnet auf dem 1-m-Raster. Attribute: Richtung (beidseitig oder Einbahn), zulässige Fahrzeugtypen, Geschwindigkeitsbegrenzung und Kapazität.
- **Graph:** Knoten liegen an Segmentenden, Kreuzungen und den Projektionen der Andienpunkte auf die Mittellinie. Kanten sind gerichtete Teilsegmente mit Länge in Metern.
- **Kürzeste Wege:** Beim Kompilieren berechnet Dijkstra (1959) die Distanzmatrix zwischen allen Andienpunkten. Sie dient zugleich als Grundlage für die Von-Nach-Matrix. Muss zur Laufzeit wegen blockierter Kanten umgeplant werden, kommt A* (Hart, Nilsson und Raphael 1968) mit der Manhattan-Distanz als Heuristik zum Einsatz. Sie ist bei achsparallelen Wegen zulässig.
- **Blockierung:** Ein Fahrzeug reserviert das nächste Teilsegment, bevor es einfährt. Ist dessen Kapazität erschöpft, wartet es in einer FIFO-Warteschlange an der Einfahrt. Für Gegenverkehr auf beidseitigen Segmenten wird die Kapazität je Richtung geprüft.
- **Deadlocks:** Ein Wartegraph (_wait-for graph_) wird bei jedem neuen Wartezustand auf Zyklen geprüft (Coffman et al. 1971). Wird ein Zyklus gefunden, plant das Fahrzeug mit der niedrigsten Priorität per A* ohne die blockierte Kante um. Gibt es keinen Ausweichweg, wird ein Deadlock-Ereignis protokolliert und als Kennzahl ausgewiesen. Im Demo-Szenario werden Deadlocks konstruktiv vermieden, insbesondere durch Einbahn-Ringe.
- **Vereinfachungen** (Limitationen): konstante Geschwindigkeit je Segment, keine Beschleunigungs- und Bremsphasen, keine Kurvenverlangsamung, punktförmige Fahrzeuge mit Länge nur für die Kapazitätsableitung.

## 8 Darstellung

- **PixiJS** (WebGL/WebGPU, 2D) mit **orthogonaler Draufsicht** (ADR-0002). Ebenen: Raster mit Maßstabsleiste, Boden und Verkehrswege, Objekte, Fahrzeuge, Overlays (Regelverstöße, Heatmap, Spaghetti-Diagramm) und Auswahl.
- Weltkoordinaten in Metern. Ursprung oben links, _x_ nach rechts, _y_ nach unten. Zelle (_i_, _j_) belegt [_i_, _i_+1) × [_j_, _j_+1) m.
- Die Projektion ist in `render/projection.ts` gekapselt. Eine isometrische Ansicht lässt sich später über eine andere Projektion ergänzen (Backlog: Could).
- Zustände werden nicht nur über die Farbe codiert, sondern auch über Symbol oder Form (WCAG 2.1, Kriterium 1.4.1).

## 9 Zustandsverwaltung und Persistenz

- **Zustand-Stores:** `scenarioStore` (Szenario, Editor-Befehle, Historie), `runStore` (Worker-Client, Snapshots, Laufstatus), `resultsStore` (Ergebnisse, Varianten), `uiStore` (Auswahl, Werkzeuge, Sprache).
- **Undo/Redo** über Immer-Patches mit invertierbaren Befehlen und begrenzter Historie (ADR-0008).
- **Persistenz:** Szenario als JSON mit `schemaVersion` und Migrationsfunktionen in `domain/migrations`. Automatisches Zwischenspeichern in `localStorage`; Import und Export als Datei.
- **CSV-Export:** wählbar ist Semikolon mit Dezimalkomma (deutsches Excel) oder Komma mit Dezimalpunkt.

## 10 Qualitätssicherung, Build und Auslieferung

| Ebene             | Werkzeug                                                                                      | Inhalt                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Statische Prüfung | TypeScript `strict`, `noUncheckedIndexedAccess`; ESLint (typescript-eslint, strict), Prettier | Typfehler, Abhängigkeitsregel aus 4.2                                           |
| Unit-Tests        | Vitest (Node), Tests im Quellbaum (`*.test.ts`)                                               | Event-Queue, Zufallszahlen, Verteilungen, Statistik, Routing, Komponenten       |
| Property-Tests    | fast-check                                                                                    | Kausalität, Heap-Ordnung, Erhaltungssätze bei zufälligen Szenarien              |
| Validierung       | Vitest unter `tests/validation/`, gepflegt durch den Subagenten `sim-validator`               | analytische Referenzfälle, Konfidenzintervalle (s. `docs/validierung.md` ab M1) |
| Oberfläche        | Subagent `ui-reviewer`; Playwright-Smoke-Test (Should)                                        | Vorführbarkeit, Terminologie, Barrierefreiheit, FPS                             |
| CI                | GitHub Actions: `lint` → `typecheck` → `test --coverage` → `build`                            | bei Push und Pull Request                                                       |
| CD                | GitHub Actions → GitHub Pages                                                                 | bei Push auf `main`; Vite `base` = Repository-Pfad                              |

**Commits** folgen _Conventional Commits_ (`feat(sim): …`, `test(validation): …`, `docs(adr): …`).

**Definition of Done je Meilenstein:**

- CI grün
- `sim-validator` ohne offenen Befund oder mit dokumentiertem Befund
- `ui-reviewer` ohne kritischen Befund
- `docs-writer` hat README, Modellannahmen, Validierungsbericht und CHANGELOG aktualisiert
- lauffähiger Stand auf GitHub Pages

## 11 Einordnung und Erweiterung zur Datenkopplung

| Stufe nach Kritzinger et al. (2018) | Datenfluss real → virtuell | Datenfluss virtuell → real | FactoryTwin                  |
| ----------------------------------- | -------------------------- | -------------------------- | ---------------------------- |
| Digitales Modell                    | manuell                    | manuell                    | **Ist-Stand**                |
| Digitaler Schatten                  | automatisch                | manuell                    | mögliche Erweiterung         |
| Digitaler Zwilling                  | automatisch                | automatisch                | außerhalb des Projektumfangs |

Der Kern ist darauf vorbereitet: Externe Ereignisse wie „Behälter leer gemeldet“, „Fahrzeugposition“ oder „Störung Station“ werden über dieselben Ereignistypen eingespeist wie interne. Vorgesehen ist dafür eine Adapterschnittstelle `ExternalEventSource` (nur als Schnittstelle, keine Implementierung im Projektumfang).

- **MQTT** lässt sich im Browser direkt über WebSockets anbinden, z. B. mit MQTT.js.
- **OPC UA** ist im Browser nicht direkt nutzbar, sondern erfordert ein Gateway, etwa OPC UA → MQTT oder OPC UA → WebSocket.

Für einen digitalen Schatten müsste der Kern außerdem vom Vorausrechnen auf Echtzeitbetrieb mit Zustandsabgleich umgestellt werden. Das ist eine bewusst dokumentierte Limitation.

## 12 Ordnerstruktur (Zielzustand)

```
factorytwin/
├─ .claude/agents/            Subagenten: sim-validator, logistik-reviewer, ui-reviewer, docs-writer
├─ .github/workflows/
│  ├─ ci.yml                  Lint, Typecheck, Test mit Coverage, Build
│  └─ deploy.yml              GitHub Pages
├─ docs/
│  ├─ architektur.md          dieses Dokument
│  ├─ datenmodell.md
│  ├─ backlog.md              User Stories, Demo-Drehbuch
│  ├─ modellannahmen.md       Standardparameter mit Quelle/Status
│  ├─ validierung.md          ab M1, Ergebnisse sim-validator
│  ├─ quellen.md
│  └─ adr/NNNN-titel.md       Architekturentscheidungen
├─ scenarios/
│  ├─ demo-cockpit.json       Demo-Szenario (M1: v0, M5: final)
│  └─ reference/              Referenzszenarien für Validierung (M/M/1, Fließlinie, Routenzugschleife)
├─ src/
│  ├─ domain/
│  │  ├─ schema/              Zod-Schemas je Teilmodell, Scenario
│  │  ├─ migrations/
│  │  ├─ layout-rules/        Kollision, Wegbreiten (ASR A1.8, parametrierbar), Erreichbarkeit
│  │  └─ units.ts
│  ├─ sim/
│  │  ├─ core/                clock, event-queue, rng, distributions, stats
│  │  ├─ model/               compile.ts, entities
│  │  ├─ components/          station, line, buffer, storage, supermarket, line-rack, dock, vehicle, personnel-pool
│  │  ├─ control/             kanban, reorder-point, jit, jis, dispatcher, tugger-schedule
│  │  ├─ routing/             graph, dijkstra, astar, reservation, deadlock
│  │  ├─ calendar/            Schichtmodell, Personalbesetzung
│  │  ├─ kpi/
│  │  ├─ experiment/          replications, warm-up, confidence, compare
│  │  └─ worker/              protocol.ts, sim.worker.ts, pool.ts
│  ├─ io/                     import (CSV/JSON), call-off (Lieferabruf), export
│  ├─ game/                   missions, budget, score
│  ├─ store/
│  ├─ render/                 scene, layers/, projection.ts, interpolation.ts
│  ├─ ui/                     editor/, run/, dashboard/, compare/, missions/, common/
│  ├─ i18n/                   de.ts, en.ts (typisierte Schlüssel)
│  └─ main.tsx
├─ tests/
│  ├─ validation/             analytische Referenzfälle (sim-validator)
│  └─ e2e/                    Playwright-Smoke-Test (Should)
├─ README.md, README.en.md, CHANGELOG.md, LICENSE (MIT)
└─ package.json, vite.config.ts, vitest.config.ts, tsconfig*.json, eslint.config.js, .prettierrc
```

Unit-Tests liegen neben dem Quellcode (`*.test.ts`), damit Kern und Test gemeinsam gepflegt werden. Validierungstests sind Systemtests über ganze Szenarien und liegen getrennt unter `tests/validation/`, wie es der Subagent `sim-validator` vorsieht.

## 13 Technologieentscheidungen (Kurzfassung)

| Bereich        | Wahl                                                 | Begründung                                                                                          | ADR  |
| -------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---- |
| Sprache, Build | TypeScript (strict), Vite                            | Typsicherheit für das Datenmodell, schneller Dev-Server, native Worker-Unterstützung                | –    |
| UI             | React                                                | Vorgabe; großes Ökosystem                                                                           | –    |
| Darstellung    | PixiJS (2D)                                          | Batch-Rendering vieler Sprites, einfache Trefferprüfung im Editor, geringe Komplexität gegenüber 3D | 0002 |
| State          | Zustand + Immer                                      | Vorgabe; schlanke Stores, Patches für Undo/Redo                                                     | 0008 |
| Diagramme      | Apache ECharts                                       | Vorgabe; Sankey, Heatmap und große Zeitreihen nativ                                                 | –    |
| Datenvertrag   | Zod                                                  | ein Schema für Typen, Laufzeitvalidierung beim Import und Fehlermeldungen                           | 0005 |
| Tests          | Vitest, fast-check, (Playwright)                     | Vite-nativ; Property-Tests für Erhaltungssätze                                                      | –    |
| Kern-Laufzeit  | Web Worker, eigenes typisiertes Nachrichtenprotokoll | UI blockiert nicht; Kern bleibt framework-frei                                                      | 0001 |

Die Versionen werden beim Anlegen des Projekts (M1) auf die zu diesem Zeitpunkt aktuelle stabile Hauptversion festgelegt und in `package.json` exakt fixiert.

## 14 Risiken

| Risiko                             | Auswirkung                      | Gegenmaßnahme                                                                                |
| ---------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------- |
| Umfang übersteigt 6–10 Wochen      | Meilensteine verschieben sich   | MoSCoW-Priorisierung und Schnittlinie im Backlog; MVP zuerst vollständig vorführbar          |
| Deadlocks im Wegenetz              | Simulation stagniert            | Erkennung und Umplanung (M2), konstruktive Vermeidung im Demo-Szenario                       |
| Leistung bei 1000x                 | Ruckeln, Vorführung leidet      | Segmentfahrten statt Positionen, Delta-Snapshots, Ereignisbudget je Zeitscheibe              |
| Fachlich unplausible Standardwerte | Glaubwürdigkeit im Fachgespräch | `modellannahmen.md` mit Status je Parameter; Werte vor M5 gegen Literatur bzw. Praxis prüfen |
| Komplexität JIS und Schichtmodell  | Fehler im Kern                  | eigene Referenzfälle und Erhaltungsprüfung je Steuerungsprinzip                              |
