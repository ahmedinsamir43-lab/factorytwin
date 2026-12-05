# FactoryTwin

[English version](README.en.md) · **[Live-Demo im Browser](https://ahmedinsamir43-lab.github.io/factorytwin/)** (GitHub Pages, keine Installation nötig)

## Kurzbeschreibung

FactoryTwin ist eine browserbasierte Anwendung zur Layoutplanung und zur ereignisdiskreten Materialflusssimulation einer automobilen Vormontage (Demo: Cockpit-Vormontage aus Sicht eines OEM). Ein Hallenlayout wird im 1-m-Raster editiert, die Versorgung der Montagelinie per Kanban und Routenzug läuft reproduzierbar im Zeitraffer, und Kennzahlen wie Ausbringung, Durchlaufzeit und Bandstillstand durch Fehlteile werden live angezeigt. Das Projekt ist ein **digitales Modell** (keine Kopplung an reale Daten, siehe Abschnitt „Einordnung“), alle Szenariodaten sind synthetisch.

**Stand:** Meilensteine M1 bis M6 umgesetzt: Simulationskern und Editor (M1), Fördermittel, Lager, Störungen, Schichten und Personal (M2), Auswertung mit Replikationen und Variantenvergleich (M3), Missionen und Stammdatenimport (M4), Dokumentation, Demo und Smoke-Test (M5), Abschlussarbeiten mit vereinfachtem Lieferabruf (M6). Alle sechs Meilensteine sind abgenommen und in `main` zusammengeführt, ebenso die Nacharbeiten zu M6 (Pull Requests #9 bis #12). Alle Stories oberhalb der Schnittlinie sind umgesetzt, der Validierungsstand ist „bestanden“ ohne offene Befunde (Prüflauf 24). Jeder Stand auf `main` wird automatisch als Live-Demo veröffentlicht.

## Vorführung

![Vorführung in 29 s: Lauf im 1000-fachen Zeitraffer mit Fehlteilstillstand an ST-040, Verkehrsauswertung (Durchfahrten, Spaghetti-Diagramm), Auswertung des Laufs und Start der Mission „Fehlteile am Airbag beseitigen“](docs/img/demo.gif)

Weitere Ansichten: [Simulationslauf](docs/img/simulation.png), [Layout-Editor](docs/img/editor.png), [Ergebnis am Laufende](docs/img/ergebnis.png). Das GIF ist mit `RECORD_DEMO=1 npx playwright test demo-recording` reproduzierbar (`e2e/demo-recording.spec.ts`).

**Vorführung in fünf Minuten** (Drehbuch in [docs/backlog.md](docs/backlog.md)); die Schaltfläche „Einführung“ führt durch dieselben Schritte:

1. Demo „Cockpit-Vormontage (OEM)“ laden; Wareneingang, Lager, Supermarkt, Linie mit sieben Taktstationen und Routenzugschleife erläutern.
2. „Simulation starten“ im Zeitraffer; an ST-040 steht das Band regelmäßig wegen des Airbags LL (81-5001-L).
3. Mission „Fehlteile am Airbag beseitigen“ starten; Kartenzahl des Kanban-Regelkreises in den Planungsparametern erhöhen und prüfen (10 Replikationen, gepaarter Vergleich mit der Ausgangslage).
4. Reiter „Auswertung“: Replikationsversuch und Variantenvergleich A/B mit Konfidenzintervallen.
5. Nach dem Lauf: Verkehrsauswertung (Durchfahrten, Spaghetti-Diagramm), Von-Nach-Matrix und Little-Prüfung; Validierungsbericht und Einordnung als digitales Modell.

## Problemstellung und Zielsetzung

In der Vormontage eines Automobilwerks hängt die Ausbringung einer getakteten Linie davon ab, dass jedes Teil rechtzeitig am Verbauort liegt. Fehlt ein Teil, steht das Band. Ob eine Versorgung aus Supermarkt, Routenzug und Kanban-Regelkreisen ausreicht, lässt sich mit statischen Rechnungen nur grob beurteilen, weil Variantenmix, Bearbeitungszeiten und Fahrplan zusammenwirken.

Ziele des Projekts:

- Layout und Versorgungsprinzip gemeinsam planen und die Wirkung am Modell nachvollziehen.
- Planungsrechnung (Bedarf, Behälter, Kanban-Karten, Routenzugauslastung) und Simulation gegeneinander prüfen.
- Jede Modellannahme offenlegen und das Simulationsmodell gegen analytische Referenzfälle validieren.

## Funktionsumfang

### Umgesetzt in M1 (US-101 bis US-115)

- **Layout-Editor:** Stationen, Linienregale, Supermarkt, Puffer, Leergutplatz und Stellflächen im 1-m-Raster platzieren, verschieben, drehen, löschen; Verkehrswege zeichnen; Undo/Redo; Bedienung auch per Tastatur über die Objektliste.
- **Regelprüfung:** Kollisionen, Objekte außerhalb der Halle, blockierte Verkehrswege und nicht angebundene Andienpunkte werden markiert; ein Start mit Verstößen ist gesperrt. Die Breitenprüfung nach ASR A1.8 ist seit US-207 (M2) umgesetzt.
- **Wegegraph:** Aus achsparallelen Verkehrswegen entsteht ein Graph (Einbahn, Fahrzeugfreigabe); kürzeste Wege nach Dijkstra.
- **Getaktete Montagelinie:** synchroner Modus (Stillstandsursachen Fehlteil und Taktüberschreitung) und asynchroner Modus mit Puffern und Blockierung; stochastische Bearbeitungszeiten.
- **Materialbedarf:** Teilestamm und Stückliste je Station; Verbrauch zu Beginn der Bearbeitung; Linienregale mit Kapazität.
- **Versorgung:** Kanban-Regelkreise (Auslöser `onEmpty` oder `onFirstPick`), Routenzug nach Fahrplan mit Haltestellen, Leergutrücknahme, Kommissionierung im Supermarkt (in M1 unbegrenzt nachversorgt).
- **Simulationslauf:** Simulationskern im Web Worker; Zeitraffer 1x bis 1000x, Pause, Einzelschritt, Lauf bis Ende; deterministisch bei gleichem Seed.
- **Darstellung:** Draufsicht mit PixiJS, interpolierte Routenzugfahrt, Stationszustände mit Farbe und Symbol, Füllstand der Linienregale, Stillstandsbanner.
- **Kennzahlen:** Ausbringung, Durchlaufzeit, WIP, Bandstillstand je Ursache, Fehlteilereignisse, Routenzugauslastung, Umlaufzeit, Ladefaktor, Fahrweg, Little-Prüfung; jeweils mit Einheit, Bezugszeitraum und Definition.
- **Szenarien:** JSON-Import und -Export mit Schemaprüfung (Zod) und Fehlerbericht, Autosave im Browser, Demo-Szenario `scenarios/demo-cockpit.json`.
- **Oberfläche** zweisprachig (Deutsch, Englisch).
- **Validierung** gegen analytische Referenzfälle (Abschnitt „Validierung“).

### Umgesetzt in M2 (US-201 bis US-213)

- **Wareneingang und Lager:** LKW-Zeitfenster mit Verspätung, Tore mit Torzuschlag, Entladung in eine WE-Zone, Einlagerung in ein Lager mit Kapazität in Lagerplätzen; Abruf nach Verbrauch (A-30, A-31, A-35).
- **Transportpool:** Stapler und fahrerlose Transportsysteme (FTS) in einer Auftragswarteschlange mit Vorrangklassen (Linie vor Supermarkt vor Einlagerung), Disposition an das nächstgelegene freie Fahrzeug und zulässigen Auftragsarten je Fahrzeugtyp ([ADR-0011](docs/adr/0011-transportpool-mit-vorrangklassen-und-auftragsarten.md)).
- **Bestellpunktverfahren (s, Q):** für GLT-Bereitstellflächen und Supermarkt-Nachschub aus dem Lager; Leergut im Doppelspiel; Leergut-Rückverladung bis zum Warenausgang (A-36, A-53).
- **JIS (Just-in-Sequence):** Kabelsatz vom Lieferanten mit Perlenkette, Sequenzgestellen, Vertauschungen, Falschteilen und Notversorgung ([ADR-0012](docs/adr/0012-jis-sequenzmodell.md)).
- **Verkehrssteuerung:** Segmentreservierung je Richtungskante, Wartezeiten, Deadlock-Erkennung und -Auflösung durch Umplanung ([ADR-0013](docs/adr/0013-deadlock-aufloesung-durch-umplanung.md)).
- **Störungen:** MTBF/MTTR für Stationen und Fahrzeuge mit Unterbrechung und Fortsetzung; geplante Störereignisse (Lieferverzug, Fahrzeug- und Stationsausfall).
- **Schichtmodell und Personal:** Schichtkalender mit Pausen, Nachtarbeit, Zusatz- und Ausfallschichten; Personal je Rolle und Schicht mit Bindung an Stationen, Fahrzeuge und Aufträge; Kennzahlen je Schicht, Personalauslastung und Personalkosten ([ADR-0009](docs/adr/0009-schicht-und-personalmodell.md), [ADR-0014](docs/adr/0014-betriebszeit-als-bezugsgroesse.md)).
- **Regelprüfung:** Wegbreitenprüfung in Anlehnung an ASR A1.8 und Erreichbarkeit je Fahrzeugart (A-46).
- **Demo-Szenario v1** (`scenarios/demo-cockpit.json`) mit allen M2-Teilmodellen; Referenzszenario v0 (`scenarios/reference/`) für die Regression.

### Umgesetzt in M3 (US-301 bis US-310)

Die Auswertung liegt im Reiter „Auswertung“ (neben „Layout“). Alle Auswertungen laufen im Browser; der Simulationskern ist von ihnen rückwirkungsfrei (Ereignisprotokoll und Kennzahlen bleiben bitgleich, geprüft in den Prüfläufen 13 bis 20a).

- **Kennzahlen-Dashboard** (US-301, ECharts): Bestandsverläufe, gestapelte Zustandsanteile je Ressource, Stillstands-Pareto und Reichweite je Sachnummer am Linienregal; jeweils mit Legende, Einheit und Zeitbezug (A-59 bis A-61).
- **Replikationsversuch** (US-302): mehrere Replikationen mit verworfener Einschwingphase im Worker-Pool, Fortschrittsanzeige, Mittelwert und 95-%-Konfidenzintervall (Student-t) je Kennzahl; Replikationszahl und Einschwingphase sind einstellbar (A-62).
- **Variantenvergleich** (US-303): Variante A wird festgehalten, Variante B ist der aktuelle Stand. Beide laufen mit gemeinsamen Zufallszahlen (CRN); je Kennzahl wird die Differenz B − A mit gepaartem Konfidenzintervall und Kennzeichnung „signifikant“ bzw. „nicht nachweisbar“ ausgewiesen, ergänzt um Bestandskennzahlen (A-63, A-64).
- **Verkehrsauswertung** (US-304): Heatmap der Durchfahrten bzw. Wartezeit je Wegabschnitt und Stunde sowie Verkehrsfluss nach Fahrzeugart (Spaghetti-Diagramm als Verdichtung je Fahrzeugart), ein- und ausblendbar (A-65).
- **Von-Nach-Matrix** (US-305): Transportbeziehungen in Ladungsträgern (LT), Transporteinheiten (TE) und Fahrten mit Transportaufwand (LT·m bzw. TE·m), konsistent mit den Platzzählern (A-66).
- **Sankey-Diagramm** (US-308): Mengenströme zwischen Bereichstypen einschließlich Leergut, aus derselben Matrix abgeleitet (A-70).
- **Welch-Karte** (US-307): grafische Prüfung der Einschwingphase aus gleitenden Mittelwerten über mehrere Replikationen für Ausbringung, Umlaufbestand und die Bestände der Kanban-Kreise (A-69).
- **CSV-Export** (US-306): Einzellauf, Versuchszusammenfassung und Werte je Replikation; Trennzeichen und Dezimalzeichen wählbar; Metadaten mit Szenario-Hash, Startwert und Replikationen (A-67).
- **Isometrische Ansicht** (US-309): Umschalter Draufsicht/Isometrie über der Zeichenfläche; Objekte als Quader mit typabhängiger Höhe (A-68), Fahrzeuge und Zustände wie in der Draufsicht. Bearbeitet wird nur in der Draufsicht ([ADR-0016](docs/adr/0016-isometrische-ansicht.md)).
- **Farbschema** (US-310): System, Hell oder Dunkel in der Kopfzeile, Wahl im Browser gespeichert; Zeichenfläche und Diagramme wechseln ohne Neuladen; Kontraste nach WCAG 2.1 AA geprüft ([ADR-0015](docs/adr/0015-farbschema-hell-dunkel.md)).

**Bedienung (Kurzfassung):** Simulation im Reiter „Layout“ starten, dann im Reiter „Auswertung“ den Lauf auswerten. Für den Replikationsversuch Anzahl (mindestens 5 empfohlen) und Einschwingphase einstellen und den Versuch starten; Intervalle, Welch-Karte und die Zusammenfassungs-CSV beziehen sich auf diesen Versuch. Für den Variantenvergleich die Ausgangsvariante festhalten, das Szenario ändern und den Vergleich starten. Konfidenzintervalle gelten je Kennzahl einzeln (keine Korrektur für Mehrfachvergleiche).

### Umgesetzt in M4 (US-402, US-403, US-404, US-406)

- **Missionen** (US-402, US-403): vier Aufgaben auf dem Demo-Szenario (Fehlteile, Logistikkosten, Bestand am Verbauort, Routenzugausfall) mit Zielen, Restriktionen (Fahrzeuge, Personal, Schichtplan, feste Objekte), Investitionsbudget und Score mit Aufschlüsselung (A-72, A-74, A-75, A-78). Eine Mission gilt erst als erfüllt, wenn die untere Grenze des gepaarten Konfidenzintervalls das Ziel erreicht (A-73). Planungshebel im Editor: Kartenzahl je Kanban-Kreis, Routenzugzyklus, Fahrzeuge und Grundbesetzung (A-71). Restriktionen sperren verletzende Änderungen im Editor ([ADR-0017](docs/adr/0017-missionsmodell.md)).
- **Stammdatenimport** (US-404): Teilestamm und Stückliste aus CSV oder JSON mit Spaltenzuordnung, Fehlerbericht je Zeile und Übernahme als rückgängig machbarer Schritt; vor der Übernahme zeigt der Dialog die Wirkung (neu, geändert, unverändert, entfallend); ein nicht geschlossenes Anführungszeichen in der CSV wird mit Zeile gemeldet; in Missionen gesperrt (A-76, [ADR-0018](docs/adr/0018-stammdatenimport.md)).
- **Geführte Einführung** (US-406): fünf Schritte entlang der Vorführung, nicht modal und überspringbar (A-77).
- Die Missionswerte sind an das Demo-Szenario gebunden; Änderungen am Demo erfordern eine Neukalibrierung (Tests in `src/game/missions.test.ts`).

### Umgesetzt in M5 (US-501 bis US-505)

- Zweisprachiges README, abschließender Validierungsbericht mit Datum und Commit-Hash, Demo-GIF entlang des Drehbuchs, englische Oberfläche mit einheitlicher Fachterminologie, Playwright-Smoke-Test (Demo laden, Lauf bis Laufende, Ausbringung > 0) in der CI.

### Umgesetzt in M6 (Abschlussarbeiten, US-405)

- **Vereinfachter Lieferabruf** (US-405, Could): Einlesen einer Textdatei mit Trennzeichen _in Anlehnung an_ die Satzarten des VDA-4905-Lieferabrufs (511, 512, 513/514, 519); das ist **kein normgerechter VDA-4905-Leser**. Die Abrufmengen werden auf die vorhandenen Anlieferzeitfenster abgebildet (kein Lieferantenmodell) und wirken je Sachnummer bis zu deren letztem Abruftermin; eine Menge 0 verlängert die Wirkung. Fällt eine Anlieferung mit Abrufmenge in schichtfreie Zeit, kommt die Menge mit der nächsten Anlieferung desselben Zeitfensters in der Schicht (Übertrag, H-40). Der Dialog zeigt Hinweise zur Abbildung und bietet eine wirkungsneutrale Musterdatei an; ein aktiver Abruf ist im Menü, in den Kennzahlen (mit Wirkungsende als Kalenderdatum) und im CSV-Export (Metadatenfeld `call_off`) gekennzeichnet, die Übernahme ist rückgängig machbar und in Missionen gesperrt (A-80, [ADR-0019](docs/adr/0019-lieferabruf-vda4905-vereinfacht.md)).
- **Kennzahlen zum Lieferabruf** (H-41, nur bei aktivem Abruf): `inbound.trucksCancelledCallOff` zählt Zeitfensterwiederholungen in der Schicht, die nicht anfahren, weil ihre Ladung erst durch den Abruf leer wird; `inbound.callOffCarriedUnits` summiert die Ladeeinheiten, die aus schichtfreier Zeit übertragen werden.
- **Little-Prüfung der Puffer** (V-9, H-39): Verbauort und Supermarkt geben stückgenau gebuchte Flusskennzahlen aus (mittlerer Bestand, Abgangsrate, Verweildauer, Little-Abweichung). Die Oberfläche bewertet die Little-Abweichung nur über volle Kalenderwochen und nach Laufende, sonst „nicht bewertet“; Schwelle 5 % (A-79).

**Lieferabruf einlesen (Kurzanleitung).** Menüpunkt „Lieferabruf einlesen …“ in der Kopfzeile:

1. Musterdatei herunterladen oder eigene Datei wählen. Trennzeichen ist Semikolon, Tabulator oder Komma; Mengen in Stück.

   ```text
   511;LAB-1;LIEF-4711;2026-12-04
   512;81-3001
   513;261207;8;261208;8;261209;0
   519
   ```

   Satz 511 enthält Abrufnummer, Lieferantennummer und Abrufdatum, Satz 512 die Sachnummer (optional mit Abladestelle), Satz 513 bis zu fünf Paare aus Termin und Menge (514 setzt fort), Satz 519 schließt ab. Termine sind als `JJJJ-MM-TT`, VDA-Kurzdatum `JJMMTT` oder `TT.MM.JJJJ` (z. B. aus einer deutschen Tabellenkalkulation) zulässig, wahlweise mit Uhrzeit `HH:MM`.

2. Bezugsdatum prüfen: den Montag der Simulationswoche 1. Vorbelegt ist der Montag der Woche des frühesten Termins.
3. Abbildung prüfen: Der Dialog zeigt, wie viele Sachnummern abbildbar sind, die Ladeeinheiten je Sachnummer und das Wirkungsende des Abrufs. Abweichungen erscheinen als gruppierte Hinweise mit Menge (Sachnummer unbekannt, kein zuständiges Zeitfenster, Rückstand vor Simulationsbeginn, auf früheres Zeitfenster verschoben). Endet der Lauf vor dem letzten Abruftermin, nennt der Dialog, wie viele Lieferpositionen der Lauf erfasst.
4. Übernehmen und Simulation starten. Die Übernahme ist ein Bearbeitungsschritt (Rückgängig) und lässt sich im Dialog wieder entfernen.

Nicht umgesetzt sind die Could-Stories unterhalb der Schnittlinie. Einzelheiten und Priorisierung: [docs/backlog.md](docs/backlog.md).

## Fachliche Grundlagen

**Ereignisdiskrete Simulation (DES).** Der Systemzustand ändert sich nur zu diskreten Zeitpunkten (Ereignissen). Die Simulationsuhr springt zum nächsten Ereignis. FactoryTwin verwaltet die Ereignisse in einer Warteschlange mit der Ordnung (Zeit, Priorität, Einfügereihenfolge), sodass gleichzeitige Ereignisse deterministisch abgearbeitet werden. Zufallszahlen kommen aus einem seedbaren Generator mit einem eigenen Strom je Zufallsquelle.

**Steuerungsprinzipien und Begriffe.**

- _Takt_: feste Zeit, nach der eine synchron getaktete Linie weitertaktet. Sind Stationen nicht fertig oder fehlt ein Teil, entsteht ein _Bandstillstand_.
- _Supermarkt_: Zwischenlager, in dem Teile für die Linie kommissioniert werden.
- _Kanban_: Pull-Steuerung über Karten. Ist ein Behälter am Verbauort leer, wird die Karte freigegeben und löst die Nachlieferung aus. Die Kartenzahl bestimmt die Reichweite des Regelkreises.
- _Routenzug_ (tugger train): Fahrzeug mit Anhängern, das nach Fahrplan Haltestellen anfährt, Vollgut liefert und Leergut mitnimmt.
- _KLT_ (Kleinladungsträger, VDA-Behälter) und _GLT_ (Großladungsträger): Behälterklassen.
- _Bestellpunktverfahren (s, Q)_: Unterschreitet die Bestandsposition (volle Ladungsträger plus offene Bestellungen) den Bestellpunkt s, werden Q Ladungsträger aus dem Lager nachgefordert (A-53).
- _JIS_ (Just-in-Sequence, Sequenzanlieferung): Der Lieferant liefert variantenspezifische Teile in der Reihenfolge der Montagelinie auf Sequenzgestellen; der Abruf erfolgt je Einheit mit einem festen Vorlauf (ADR-0012).
- _Betriebszeit_: Kalenderzeit ohne Pausen und schichtfreie Zeit; Takt, Fahrplan, Ausfalluhren und Auslastung beziehen sich auf sie (ADR-0014).
- _Lieferabruf_: Bedarfsmeldung des Abnehmers an den Lieferanten mit Sachnummern, Lieferterminen und Mengen über einen Planungshorizont; in der deutschen Automobilindustrie als Datenfernübertragung nach VDA 4905, verfeinert durch den Feinabruf nach VDA 4915. FactoryTwin bildet ihn vereinfacht auf die Anlieferzeitfenster ab (ADR-0019).

**Kanban-Dimensionierung.** Die Kartenzahl im Demo-Szenario folgt K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1) mit Bedarf D, Wiederbeschaffungszeit T_WBZ, Füllmenge C und streuungsbasiertem Sicherheitsbestand SB; der Summand +1 ist der Anbruchbehälter. Herleitung und Begründung: [ADR-0010](docs/adr/0010-kanban-dimensionierung.md).

**Replikationen und Vergleich.** Stochastische Kennzahlen werden über unabhängige Replikationen mit verworfener Einschwingphase geschätzt und mit einem 95-%-Konfidenzintervall nach Student-t angegeben. Beim Variantenvergleich nutzt Replikation r beider Varianten dieselben Zufallszahlenströme (gemeinsame Zufallszahlen, CRN); das gepaarte Intervall der Differenz ist dadurch bei kleinen Änderungen schmaler. Die Einschwingphase lässt sich nach Welch grafisch prüfen (Law 2015, Abschn. 9.5.1).

**Kennzahlen** (Definitionen in der Oberfläche): Ausbringung (Einheiten/h), Durchlaufzeit, WIP, Bandstillstand je Ursache, Fehlteilereignisse, Auslastung und Umlaufzeit des Routenzugs, Ladefaktor, Fahrweg; seit M2 zusätzlich Auslastung von Staplern und FTS (getrennt), Wareneingang (Wartezeit, Standzeit am Tor), Lagerfüllgrad, Leergutbestand, JIS-Sequenzfehler, Wartezeiten und Verklemmungen auf den Wegen, Stillstandsanteil, Personalauslastung, Ausbringung je Personalstunde und Personalkosten; seit M6 stückgenaue Flusskennzahlen für Verbauort und Supermarkt sowie bei aktivem Lieferabruf die ausgefallenen Fahrten und die übertragenen Ladeeinheiten. Die Durchlaufzeit zählt ab dem Einsteuern in die Linie (A-54). Die Little-Prüfung vergleicht den gemessenen Bestand mit dem Produkt aus Ankunftsrate und Durchlaufzeit. Der Auswertungszeitraum ist halboffen: [Einschwingende, Laufende).

## Architektur

```mermaid
flowchart TB
  subgraph Main["Hauptthread"]
    UI["ui/ – React"]
    RENDER["render/ – PixiJS-Draufsicht"]
    STORE["store/ – Zustand, Immer, Undo/Redo"]
  end
  subgraph Worker["Web Worker"]
    WK["sim/worker – Protokoll, Laufsteuerung"]
    SIM["sim/ – Kern, Fabrikmodell, Routing, Experiment"]
  end
  DOMAIN["domain/ – Zod-Schemas, Wegegraph, Regelprüfung"]
  UI --> STORE
  UI --> RENDER
  RENDER --> STORE
  STORE -->|postMessage| WK
  WK --> SIM
  SIM --> DOMAIN
  STORE --> DOMAIN
```

| Modul              | Aufgabe                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `src/sim`          | Simulationskern (Uhr, Event-Queue, Zufallszahlen, Statistik), Fabrikmodell, Routing, Replikationen |
| `src/domain`       | Datenvertrag (Zod), Layout-Geometrie, Wegegraph, Regelprüfung                                      |
| `src/store`        | Zustand der Anwendung, Szenario-Historie, Worker-Client, Persistenz                                |
| `src/render`       | PixiJS-Szene, Projektion (Draufsicht/Isometrie), Farbpalette, Interpolation der Fahrzeugbewegung   |
| `src/ui`           | React-Komponenten (Editor, Laufsteuerung, Kennzahlen, Dashboard, Auswertungskarten mit ECharts)    |
| `src/i18n`         | Texte Deutsch und Englisch                                                                         |
| `src/game`         | Missionen, Restriktionen, Budget und Score                                                         |
| `src/io`           | Szenario laden und speichern, CSV-Export, Szenario-Hash, Stammdatenimport, Lieferabruf-Einleser    |
| `tests/validation` | Validierungstests gegen analytische Referenzfälle                                                  |

Abhängigkeitsregel: `src/sim` importiert weder React noch PixiJS noch DOM-APIs (per ESLint erzwungen). Der Kern ist deshalb ohne Browser testbar ([ADR-0001](docs/adr/0001-simulationskern-im-web-worker.md)).

**Technologien:** TypeScript (strict), Vite, React, PixiJS, ECharts (Diagramme), Zustand mit Immer, Zod, Vitest und fast-check. Eine rein clientseitige Anwendung, kein Backend.

Weitere Dokumente:

| Dokument                                         | Inhalt                                                          |
| ------------------------------------------------ | --------------------------------------------------------------- |
| [docs/architektur.md](docs/architektur.md)       | Bausteine, Laufzeitsicht, Simulationskern, Wegfindung, Risiken  |
| [docs/datenmodell.md](docs/datenmodell.md)       | Szenario-Schema, Laufzeit-Entitäten, Kennzahlendefinitionen     |
| [docs/backlog.md](docs/backlog.md)               | User Stories, Priorisierung, Zeitplan, Demo-Drehbuch            |
| [docs/projektplan.md](docs/projektplan.md)       | Projektplan und Abschlussstand                                  |
| [docs/demo-szenario.md](docs/demo-szenario.md)   | Synthetischer Datensatz mit Planungsrechnung und Ergebnissen v0 |
| [docs/modellannahmen.md](docs/modellannahmen.md) | Standardparameter und Annahmen mit Quelle und Status            |
| [docs/validierung.md](docs/validierung.md)       | Validierungsbericht                                             |
| [docs/adr/](docs/adr/)                           | Architekturentscheidungen (ADR-0001 bis ADR-0019)               |
| [docs/quellen.md](docs/quellen.md)               | Literatur, Normen, Richtlinien                                  |

## Validierung

Der Simulationskern und das Fabrikmodell werden gegen analytische Referenzfälle geprüft: M/M/1, Little's Law, D/D/1, deterministische Fließlinie, Routenzug-Umlaufzeit, Kanban-Kartenformel, Erhaltungssätze je Sachnummer, Reproduzierbarkeit und Kausalität. Stochastische Fälle gelten als bestanden, wenn der analytische Wert im 95-%-Konfidenzintervall von mindestens 10 Replikationen liegt. Mit M2 kamen Referenzfälle für Stapler- und FTS-Fahrzeiten, Torabläufe, Bestellpunktauslösung, Segmentreservierung, Deadlock-Auflösung, Störungen, Schichtkalender, Personalkosten, JIS-Sequenztreue und Leergut-Ladungsträgererhaltung hinzu (Prüfläufe 6 bis 12). Mit M3 kamen die Prüfläufe 13 bis 20a hinzu: Rückwirkungsfreiheit und Exaktheit der Zeitreihen, Stillstands-Pareto, Replikationsversuch im Worker-Pool, gepaartes Intervall unter gemeinsamen Zufallszahlen, Verkehrsauswertung, Transportjournal der Von-Nach-Matrix, Stationsauslastung sowie Welch-Reihen und Bestandssummen. Prüflauf 21 (Abschlussprüfung nach M4, geprüfter Code `a93bc82`) wiederholte alle Referenzfälle, da der Kern unter `src/sim/` in M4 unverändert blieb, und prüfte zusätzlich die Ersetzung der Störereignisse durch die Mission und die CRN-Paarung des Missionsvergleichs (`tests/validation/mission-disruptions-crn.test.ts`). Jeder Lauf mit Änderungen am Kern fand Befunde (V-10 bis V-29); alle sind behoben und in Folgeläufen bestätigt, Prüflauf 21 fand keine neuen Befunde. Prüflauf 22 (M6, geprüfter Code `4e8cf49`) behob V-9: Verbauort und Supermarkt geben nun stückgenau gebuchte Flusskennzahlen aus (`stockPcsMean`, `departedPcsPerH`, `sojournMeanMin`, `littleDeviation`, `flowIdentityError`); Little's Law liegt für beide Bereiche im 95-%-Konfidenzintervall, wenn das Auswertungsfenster volle Kalenderwochen umfasst, und die Identität ∫N dt = Σ Verweildauern gilt auf 10⁻¹³. Prüflauf 23 prüfte den Lieferabruf je Sachnummer (US-405): Rückwirkungsfreiheit ohne Abruf (gleicher Ereignis-Hash in 42 Vergleichsläufen), Abbildung auf die Zeitfensterwiederholungen und die Lagerbilanz je Sachnummer; der dabei gefundene Befund V-30 (Nachbestellung einer nur abgerufenen Sachnummer beim Abruf nach Verbrauch) ist behoben und nachgeprüft. Prüflauf 24 bestätigte den Übertrag aus schichtfreier Zeit (H-40) und die Kennzahlen zum Lieferabruf (H-41), einschließlich der Erhaltung der Abrufmengen (Σ Abrufzeilen = direkt angeliefert + mit Übertrag angeliefert + Übertrag am Laufende) über 1 824 Ankünfte. Der Stand nach Prüflauf 24 ist „bestanden“; alle Befunde der Klasse V (bis V-30) sind behoben und bestätigt. Offen sind nur Hinweise ohne Einfluss auf die Richtigkeit: H-28, H-29, H-31, H-33 und H-35 bis H-37 (Liste in `docs/validierung.md`). Die Testsuite umfasst 121 Testdateien mit 1 014 Tests sowie drei Browser-Tests (Playwright).

Ergebnisse, Befunde und Commit-Stände: [docs/validierung.md](docs/validierung.md). Die Simulationsergebnisse des Demo-Szenarios stehen in [docs/demo-szenario.md](docs/demo-szenario.md), Abschnitt 10.

## Einordnung: digitales Modell, Schatten, Zwilling

Nach Kritzinger et al. (2018) unterscheiden sich die drei Begriffe im Grad der automatischen Datenkopplung zwischen realem und virtuellem Objekt:

| Stufe              | Datenfluss real → virtuell | Datenfluss virtuell → real | FactoryTwin                  |
| ------------------ | -------------------------- | -------------------------- | ---------------------------- |
| Digitales Modell   | manuell                    | manuell                    | **Ist-Stand**                |
| Digitaler Schatten | automatisch                | manuell                    | mögliche Erweiterung         |
| Digitaler Zwilling | automatisch                | automatisch                | außerhalb des Projektumfangs |

FactoryTwin ist ein **digitales Modell**: Alle Eingangsdaten werden manuell (Szenariodatei) eingegeben, und Ergebnisse wirken nicht automatisch auf ein reales System zurück. Der Namensbestandteil „Twin“ ist ein Arbeitstitel und keine fachliche Behauptung.

**Weg zur Kopplung** (nicht umgesetzt; Konzept in [docs/architektur.md](docs/architektur.md), Abschnitt 11): Der Kern ist darauf vorbereitet, externe Ereignisse (z. B. „Behälter leer gemeldet“, „Fahrzeugposition“, „Störung Station“) über dieselben Ereignistypen einzuspeisen wie interne. Dafür ist eine Adapterschnittstelle `ExternalEventSource` vorgesehen, bislang nur als Konzept.

- **MQTT** lässt sich im Browser über WebSockets anbinden.
- **OPC UA** ist im Browser nicht direkt nutzbar und erfordert ein Gateway (z. B. OPC UA zu MQTT oder zu WebSocket).
- Für einen digitalen Schatten müsste der Kern zusätzlich von Vorausrechnung auf Echtzeitbetrieb mit Zustandsabgleich umgestellt werden. Das ist eine bewusst dokumentierte Limitation.

## Limitationen

- Alle Szenariodaten sind **synthetisch**; es gibt keine Kopplung an reale Daten und keine Validierung gegen ein reales Werk. Die Validierung belegt die Korrektheit der Rechnung gegenüber analytischen Fällen, nicht die Übereinstimmung mit einer realen Anlage.
- Die Demo-Linie hat 7 Stationen mit verdichtetem Arbeitsinhalt; reale Cockpit-Vormontagen haben deutlich mehr (Erfahrungswert des `logistik-reviewer`: 10 bis 20).
- Fahrzeuge fahren mit konstanter Geschwindigkeit, ohne Beschleunigung, Kurvenverlangsamung und Schleppkurven (A-02). Fahrzeiten werden tendenziell unterschätzt.
- Eine Haltestelle je Linienregal, keine Eilversorgung (Sonderfahrten): Ein Fehlteil wartet auf den nächsten planmäßigen Halt (A-18, A-23).
- Wareneingang, Lager, Stapler, FTS, Störungen, Schichtmodell, Personal und JIS sind seit M2 im Modell. Ihre Parameter sind Annahmen und nicht an ein reales Werk kalibriert (`docs/modellannahmen.md`). Das FTS ist Katalogtyp im Demo-Szenario, aber nicht im Fuhrpark; es gibt keine FTS-Leitsteuerung (A-51).
- GLT-Leergut wird bis zum Warenausgang zurückgeführt (A-36); KLT-Leergut verlässt das System beim Abwurf am Supermarkt-Bahnhof (A-24). Leergestelle des JIS-Lieferanten verlassen das System am Dock (A-47).
- Fahrzeuge halten an Andienpunkten neben dem Fahrweg; Gegenverkehr auf schmalen Wegen und Folgefahrt innerhalb einer Kante sind vereinfacht, Wartezeiten werden eher unterschätzt (A-34). Im Demo-Layout entstehen keine Deadlocks; die Auflösung ist an synthetischen Layouts validiert (ADR-0013).
- Personen werden nicht simuliert; Springer:innen, Mehrfachqualifikation und Wege der Kommissionierkräfte fehlen (A-12, A-45).
- Synchrone Linie ohne Springer und ohne Arbeiten in die Folgestation (A-03).
- Auswertung (M3): Konfidenzintervalle gelten je Kennzahl einzeln, ohne Korrektur für Mehrfachvergleiche; „kein Unterschied nachweisbar“ ist kein Nachweis der Gleichwertigkeit (A-62, A-63). Die Einschwingphase wird nicht automatisch bestimmt, die Welch-Karte ist eine Sichtprüfung (A-69). Variante A geht beim Neuladen der Seite verloren (A-63). Heatmap, Verkehrsfluss, Von-Nach-Matrix und Sankey-Diagramm werten einen einzelnen Lauf aus, nicht das Mittel über Replikationen (A-65, A-66). Die Von-Nach-Matrix rechnet mit dem kürzesten Weg, nicht mit der gefahrenen Strecke, und addiert KLT und GLT ungewichtet (A-66).
- Isometrische Ansicht: reine Anzeige mit pauschalen Höhen je Objektart (A-68); überlappende Grundrisse können falsch verdeckt dargestellt werden, Fahrzeuge werden nicht von Quadern verdeckt. Die Bildrate wurde nur im kopflosen Browser mit Software-Rendering gemessen, eine Messung auf Zielhardware steht aus (ADR-0016).
- Das Demo-Szenario schwingt aus dem vollen Anfangsbestand der Supermarktfächer langsamer ein als die Linie; die Einschwingphase von 3,5 h liegt knapp vor dem abgelesenen Ende (≈ 4 h, A-69). Auf eine Neukalibrierung wurde verzichtet, weil die Missionen an die Kennzahlen des Demo-Szenarios kalibriert sind (A-75).
- `littleDeviation` je Bereich (Verbauort, Supermarkt) ist im kurzen Auswertungsfenster vom Randterm der Ordnung W/T bestimmt (Demo, 24 h: Supermarkt −2,1 %, W ≈ 6,5–8 h) und erst über volle Kalenderwochen aussagekräftig (H-39, A-79); die Oberfläche bewertet deshalb nur volle Kalenderwochen.
- Lieferabruf (US-405): vereinfachtes Format ohne feste Feldlängen, ohne Fortschrittszahlen, Rückstände und Freigaben; Termine gelten als Ankunftstermine (kein Lieferantenmodell, keine Transportzeit). Die Wirkung gilt je Sachnummer, nicht je Lieferant oder Abladestelle. Abrufmengen außerhalb der Schicht kommen mit der nächsten Anlieferung desselben Zeitfensters in der Schicht, nicht zwingend zum nächsten Schichtbeginn (H-40); die feste Ladung einer Wiederholung außerhalb der Schicht entfällt dagegen weiterhin (A-44). Zusammengefasste Ladungen sind nicht durch eine LKW-Ladekapazität begrenzt, und nach dem Abrufende gibt es keinen Ausgleich zum Sollbestand (A-80, ADR-0019).
- Hinweise ohne Einfluss auf die Richtigkeit (z. B. Stationsauslastung nur als Mittel über alle Stationen, H-28) sind im Abschnitt „Validierung“ aufgeführt.
- Alle Standardparameter ohne Beleg haben den Status **Annahme** ([docs/modellannahmen.md](docs/modellannahmen.md)).

## Installation, Start, Tests

Voraussetzung: Node.js ≥ 22.

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm run check
```

`npm run check` führt Formatierungsprüfung, Lint, Typprüfung und Tests mit Abdeckung aus. Die Tests umfassen Unit-, Property- und Validierungstests (`tests/validation/`). Den Produktions-Build erzeugt `npm run build`.

```bash
npm run test:e2e
```

Der Smoke-Test (`e2e/smoke.spec.ts`) baut die Anwendung, startet `vite preview` und prüft im Browser: Demo laden, Lauf bis Laufende, Ausbringung größer null; die Auswertung öffnet ohne Fehler; ein Lieferabruf wird eingelesen, übernommen und gerechnet. Er benötigt einen Chromium-Browser für Playwright (`npx playwright install chromium`).

Hinweis: Neue Abhängigkeiten werden mit npm ≥ 11 installiert (`npx npm@11 install …`). Bei npm 10.9 tritt beim Auflösen der Peer-Abhängigkeiten von Vitest 5 ein interner Fehler auf; `npm ci` ist davon nicht betroffen.

Der Projektstand ist im [CHANGELOG](CHANGELOG.md) dokumentiert. Lizenz: MIT.

## Rolle des Autors und Einsatz von KI-Agenten

Der Autor hat Zielsetzung und fachliche Anforderungen vorgegeben, die Zwischenstände fachlich geprüft und jeden Meilenstein per Pull Request abgenommen. Code, Tests und Dokumentation wurden mit Claude Code (Anthropic) erstellt, gesteuert über die Arbeitsregeln in `CLAUDE.md` und geprüft durch die folgenden Subagenten.

Subagenten (`.claude/agents/`):

| Subagent            | Prüfaufgabe                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sim-validator`     | Prüft Änderungen am Simulationskern gegen analytische Referenzfälle mit Konfidenzintervallen; Ergebnisse in `docs/validierung.md`                           |
| `logistik-reviewer` | Bewertet Szenarien, Standardparameter, Steuerungsprinzipien und Fördermittelmodelle auf logistische Plausibilität (realistisch, grenzwertig, unrealistisch) |
| `ui-reviewer`       | Prüft die Oberfläche auf Vorführbarkeit, Terminologie, Barrierefreiheit und Leistung                                                                        |
| `docs-writer`       | Pflegt README, Modellannahmen, Validierungsbericht, Änderungsprotokoll und Architekturentscheidungen und gleicht sie mit Code und Szenarien ab              |

Die Arbeitsregeln für die Umsetzung stehen in `CLAUDE.md`.
