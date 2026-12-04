# FactoryTwin – Verifikation und Validierung

Stand: Prüflauf 13 mit Nachlauf (2026-12-04, Commits `8a83f1c` und `8864d23`, Branch `claude/m3-dashboard`), Gesamturteil **bestanden**. Alle Befunde bis V-25 sind behoben und durch Folgeläufe bestätigt. Offen bleibt V-9. Prüfläufe 1 bis 5 gehören zu M1, die Prüfläufe 6 bis 12 zu M2, ab Prüflauf 13 zu M3.

Vorgehen in Anlehnung an VDI 3633 Blatt 1 und Rabe, Spieckermann und Wenzel (2008). Die Prüfungen nimmt der Subagent `sim-validator` vor. Die Tests liegen unter `tests/validation/` und laufen in der CI bei jedem Push mit.

**Prüfregeln:**

- Stochastische Fälle: mindestens 10 Replikationen und verworfene Einschwingphase. Ein Test gilt als bestanden, wenn der analytische Wert im 95-%-Konfidenzintervall liegt (t-Verteilung).
- Deterministische Fälle: relative Toleranz 10⁻⁹.
- Toleranzen werden nicht nachträglich aufgeweitet.

## Prüflauf 1 – Simulationskern (US-102 bis US-104)

| Merkmal        | Angabe                                      |
| -------------- | ------------------------------------------- |
| Datum          | 2026-11-28                                  |
| Geprüfter Code | Commit `3168f35` (`main` nach PR #1)        |
| Testsuite      | 14 Testdateien, 121 Tests, Laufzeit ≈ 2,7 s |

### Ergebnisse

M/M/1 ρ = 0,5: λ = 0,5, μ = 1; 20 Replikationen, Einschwingphase 1 000, Lauf 10 000.
M/M/1 ρ = 0,8: λ = 0,8, μ = 1; 20 Replikationen, Einschwingphase 2 000, Lauf 20 000.

| Referenzfall                                                                                                      | Erwartet                                     | Simuliert (95-%-KI)                                                                                        | Status                                           |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| M/M/1 ρ = 0,5: ρ                                                                                                  | 0,5                                          | 0,4984 [0,4934; 0,5034]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,5: L                                                                                                  | 1                                            | 0,9988 [0,9666; 1,0309]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,5: W                                                                                                  | 2                                            | 2,0023 [1,9458; 2,0588]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,5: L_q                                                                                                | 0,5                                          | 0,5004 [0,4726; 0,5282]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,5: W_q                                                                                                | 1                                            | 1,0028 [0,9512; 1,0545]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,5: Ausbringung                                                                                        | 0,5                                          | 0,4986 [0,4953; 0,5019]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,8: ρ                                                                                                  | 0,8                                          | 0,7982 [0,7934; 0,8030]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,8: L                                                                                                  | 4                                            | 3,9029 [3,7220; 4,0837]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,8: W                                                                                                  | 5                                            | 4,8881 [4,6795; 5,0967]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,8: L_q                                                                                                | 3,2                                          | 3,1047 [2,9280; 3,2814]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,8: W_q                                                                                                | 4                                            | 3,8877 [3,6809; 4,0945]                                                                                    | bestanden                                        |
| M/M/1 ρ = 0,8: Ausbringung                                                                                        | 0,8                                          | 0,7979 [0,7939; 0,8019]                                                                                    | bestanden                                        |
| Little's Law L − λ̂·Ŵ (ρ = 0,5 / 0,8)                                                                              | 0                                            | 0,00006 [−0,00002; 0,00014] / 0,00022 [−0,00054; 0,00098]                                                  | bestanden                                        |
| Little's Law L_q − λ̂·Ŵ_q (ρ = 0,5 / 0,8)                                                                          | 0                                            | 0,00003 [−0,00003; 0,00008] / 0,00025 [−0,00050; 0,00100]                                                  | bestanden                                        |
| Little's Law auf dem Stichprobenpfad (leer → leer, 3 Replikationen, je ≈ 16 000 Kunden)                           | exakt, rel. 10⁻⁹                             | größter rel. Fehler 6,6 · 10⁻¹⁵                                                                            | bestanden                                        |
| D/D/1 a = 10, s = 8                                                                                               | ρ = L = 0,8; W = 8; W_q = 0; Ausbringung 0,1 | exakt                                                                                                      | bestanden                                        |
| D/D/1 a = 0,1, s = 0,07 (nicht exakt darstellbar)                                                                 | ρ = 0,7; W = 0,07                            | größter rel. Fehler 1,2 · 10⁻¹³                                                                            | bestanden                                        |
| D/D/1 a = s = 10 (Gleichzeitigkeit)                                                                               | ρ = 1; W = 10; W_q = 0                       | exakt                                                                                                      | bestanden                                        |
| D/D/1 Überlast a = 8, s = 10                                                                                      | Ausbringung = 1/max(a, s) = 0,1              | exakt                                                                                                      | bestanden                                        |
| Reproduzierbarkeit, gleicher Seed                                                                                 | identisches Protokoll                        | 10 941 Ereignisse identisch, Hash `81bd9713` = `81bd9713`, unabhängig von der Anlagereihenfolge der Ströme | bestanden                                        |
| Anderer Seed: Hashes verschieden                                                                                  | 20 von 20 verschieden                        | 20 von 20                                                                                                  | bestanden                                        |
| Anderer Seed: Differenz-KI enthält 0 (W / L / ρ)                                                                  | 0                                            | 0,0315 [−0,0589; 0,1220] / 0,0300 [−0,0187; 0,0788] / 0,0039 [−0,0059; 0,0136]                             | bestanden                                        |
| Kausalität (monotone Uhr, Folgeereignis ≥ Auslöser, FIFO)                                                         | 0 Verstöße                                   | 0                                                                                                          | bestanden                                        |
| Event-Queue gegen naive Referenzimplementierung (fast-check, 300 Läufe)                                           | gleiche Reihenfolge                          | identisch                                                                                                  | bestanden                                        |
| Stornierung (M/M/1 mit Abbruch nach Geduldszeit)                                                                  | Zugang = bedient + abgebrochen + Bestand     | 23 856 = 15 928 + 7 928 + 0                                                                                | bestanden                                        |
| t-Quantile gegen geschlossene Form (ν = 1…60)                                                                     | rel. 10⁻⁹                                    | größter rel. Fehler 2,2 · 10⁻¹²                                                                            | bestanden                                        |
| KI-Überdeckung Normalverteilung (2 000 × 10 Replikationen)                                                        | 0,95; Annahmebereich [1867; 1931]            | 1914 / 2000 = 0,957                                                                                        | bestanden                                        |
| KI-Überdeckung Exponentialverteilung                                                                              | 0,95; [1867; 1931]                           | 1899 / 2000 = 0,950                                                                                        | bestanden                                        |
| Fließlinie, Routenzug-Umlaufzeit, Kanban, Erhaltungssätze je Sachnummer, Little's Law für Puffer/Supermarkt/Linie | –                                            | –                                                                                                          | nicht prüfbar – Komponente fehlt (US-108/US-110) |

### Befunde

**V-1 – Fehlerhaft angelegter Test (behoben in der Testanlage, nicht im Kern)**

- **Fehlschlag:** Die erste Fassung von `reproducibility.test.ts` prüfte zwei Seeds mit je 10 Replikationen und je drei Kennzahlen. Für jeden Seed musste das 95-%-KI den analytischen Wert enthalten. Für Seed 1001 lag L bei 0,9693 [0,9434; 0,9952], erwartet ist 1. Der Test schlug fehl.
- **Analyse durch `sim-validator`:**
  - Dieselbe Seed-Folge mit 200 Replikationen ergibt 0,9955 [0,9879; 1,0031].
  - Die geschätzte Ankunftsrate der ersten 10 Replikationen lag zufällig niedrig (0,4964 [0,4922; 0,5006]).
  - Über 400 unabhängige Seeds verfehlt das 10-Replikationen-KI den Wert in 6,5 % der Fälle. Das ist mit dem nominalen Fehler 1. Art von 5 % verträglich.
- **Ursache:** Die Testanlage selbst. Sie prüfte gleichzeitig mehrere Intervalle zu je 95 %, ohne das Gesamtniveau anzupassen, etwa nach Bonferroni. Ein Fehlalarm war damit wahrscheinlich.
- **Entscheidung:** Der Test prüft nur noch seinen eigentlichen Gegenstand, die Verträglichkeit zweier Seeds über das Differenz-KI. Die Lage der KI zum analytischen Wert prüft `mm1.test.ts` mit 20 Replikationen. Seed und Toleranzen wurden nicht verändert. Die ursprünglich gemessenen Werte bleiben in diesem Bericht und in der Testausgabe sichtbar.

**V-2 – Hinweis für künftige Komponenten**

`Simulator.run(until)` verarbeitet auch Ereignisse mit Zeitpunkt genau `until`. Zähler am Ende eines Beobachtungsfensters (Einschwingphase, Auswertungsende) müssen das berücksichtigen, insbesondere in US-108 und US-110.

### Gesamturteil

**Bestanden mit Einschränkungen.** Alle prüfbaren Referenzfälle für Uhr, Event-Queue, Zufallszahlen, Verteilungen, Statistik und Konfidenzintervalle bestehen. Die Referenzfälle der Logistikkomponenten folgen mit US-115.

## Prüflauf 2 – Wegfindung (US-107)

| Merkmal        | Angabe                                             |
| -------------- | -------------------------------------------------- |
| Datum          | 2026-11-28                                         |
| Geprüfter Code | Commit `26f05b7`; Korrektur von R-1 im Folgecommit |
| Neue Tests     | `tests/validation/routing-*.test.ts`               |
| Toleranz       | deterministisch, relativ 10⁻⁹                      |

| Referenzfall                                                               | Erwartet                            | Simuliert                                           | Status                   |
| -------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------------- | ------------------------ |
| Demo: Rundkurslänge                                                        | 140 m                               | 140 m (11 Knoten, 11 Kanten)                        | bestanden                |
| Demo: Distanzmatrix aller Andienpunkte                                     | d = (s_b − s_a) mod 140             | alle 49 Paare exakt                                 | bestanden                |
| Demo: Umlauf über alle Halte                                               | 140 m                               | 140 m                                               | bestanden                |
| Dreiecksungleichung (Demo)                                                 | erfüllt                             | 343 von 343 Tripeln                                 | bestanden                |
| Pfadkonsistenz (Demo, Gitter, Ringe)                                       | 0 Verstöße                          | 0                                                   | bestanden                |
| Rechteckgitter 4 × 4 und 6 × 3, beidseitig                                 | Manhattan-Distanz                   | exakt                                               | bestanden                |
| Einbahn-Ringe (n = 10 … 14)                                                | ((j − i) mod n) · a                 | exakt                                               | bestanden                |
| Zufallslayouts gegen Breitensuche im 0,5-m-Gitter (150 Läufe)              | Referenzwert                        | zunächst Abweichung (R-1), nach Korrektur bestanden | bestanden nach Korrektur |
| Andienpunkt auf kollinear überlappenden Wegen                              | 9 m                                 | zunächst ∞ (R-1), nach Korrektur 9 m                | bestanden nach Korrektur |
| Reichweite, nicht angebundene Andienpunkte, nicht freigegebene Fahrzeugart | erkannt                             | erkannt                                             | bestanden                |
| Routenzug-Umlaufzeit                                                       | T = L/v + n · t_Halt + Σ t_Umschlag | –                                                   | nicht prüfbar (US-110)   |

Die Trennschärfe der Tests wurde mit 14 gezielt eingebauten Fehlern geprüft. 13 davon wurden erkannt. Die vierzehnte Änderung verändert das Ergebnis nicht und konnte deshalb nicht auffallen.

### Befunde

- **R-1 (behoben):** Der Knoten eines Andienpunkts wurde nur in den gewählten Weg eingefügt. Kollinear überlappende Wege führten ohne Knoten daran vorbei. Der Projektionspunkt wird jetzt in alle Wege eingefügt, deren Mittellinie ihn enthält (`src/domain/layout/way-graph.ts`).
- **H-1 (als Annahme A-20 dokumentiert):** Die Anbindung berücksichtigt keine Fahrzeugfreigabe. Gehwege sind seit der Korrektur für Fahrzeuge gesperrt.
- **D-1 (behoben):** Die Umlaufzeitrechnung in `docs/demo-szenario.md` passte nicht zum Szenario. Sie ist nach dem Logistik-Review korrigiert.

**Gesamturteil:** nach Korrektur von R-1 alle prüfbaren Referenzfälle bestanden. Die Bestätigung durch einen erneuten Prüflauf folgt mit dem überarbeiteten Demo-Szenario.

## Prüflauf 3 – Wegfindung nach Korrektur (US-107)

| Merkmal        | Angabe                             |
| -------------- | ---------------------------------- |
| Datum          | 2026-11-28                         |
| Geprüfter Code | Commit `8971a80`                   |
| Testsuite      | 25 Testdateien, 185 Tests (1 todo) |

| Referenzfall                                                           | Erwartet                            | Simuliert                            | Status                   |
| ---------------------------------------------------------------------- | ----------------------------------- | ------------------------------------ | ------------------------ |
| R-1 Regressionsfall                                                    | 9 m in beide Richtungen             | 9 m / 9 m                            | bestanden                |
| R-1 Gegenprobe gegen den Stand vor der Korrektur                       | Test schlägt fehl                   | schlägt fehl                         | bestanden                |
| Zufallslayouts mit Fahr-, Misch- und Gehwegen (150 Läufe in der Suite) | keine Abweichung zur Rasterreferenz | 3 150 Paare, 0 Verstöße              | bestanden                |
| Zufallslayouts lokal (4 Seeds, bis 20 000 Läufe)                       | keine Abweichung                    | 0 Verstöße                           | bestanden                |
| Gehwege für alle Fahrzeugarten gesperrt (H-1), Anbindung nach A-20     | ∞ bzw. Umweg                        | wie erwartet                         | bestanden                |
| Demo nach Überarbeitung: Rundkurs, Distanzmatrix, 6 Halte              | 140 m; Handrechnung                 | identisch                            | bestanden                |
| Erwartete Umlaufzeit nach `demo-szenario.md`, Abschn. 6.2              | 3 296/3 s ≈ 1 098,7 s               | Rechnung aus den Szenariodaten exakt | bestanden (nur Rechnung) |
| Simulierte Umlaufzeit                                                  | 1 098,7 s                           | –                                    | offen bis US-110         |

**Hinweise:**

- **H-2/H-3:** Die Beschreibung des Rundkurses und die Angabe zu Gehwegen in `docs/demo-szenario.md` sind korrigiert.
- **H-4:** Die Abstandsregel in US-207 muss festlegen, ob der Mindestabstand vom Wegrand oder von der Fahrzeugkontur gemessen wird.
- **H-5:** Die Referenz-Umlaufzeit rechnet durchgehend mit der beladenen Geschwindigkeit, und das Fahrzeugmodell muss dieselbe Konvention verwenden.

**Gesamturteil:** bestanden mit Einschränkungen (Umlaufzeit erst mit US-110 prüfbar).

## Prüflauf 4 – Fabrikmodell (US-108 bis US-111)

| Merkmal            | Angabe                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| Datum              | 2026-11-28                                                                                             |
| Geprüfter Code     | Commit `7a2ac68`                                                                                       |
| Ergebnis des Laufs | nicht bestanden (V-4, V-5, V-8); Korrekturen im Folgecommit                                            |
| Neue Tests         | `tests/validation/factory-*.test.ts`, `kanban-cards.test.ts`, `tugger-tour.test.ts`, `demo-s1.test.ts` |

| Referenzfall                                              | Erwartet                         | Simuliert (95-%-KI)                                                | Status                              |
| --------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------ | ----------------------------------- |
| Fließlinie asynchron, Überlast (5 Aufbauten)              | TH = 3600 / max t_i              | exakt (Fehler ≤ 1e-9)                                              | bestanden                           |
| Asynchron, endlicher Puffer, exponentielle Zeiten         | 40 / 48 / 48,82 /h               | 39,91 [39,73; 40,09] / 47,87 [47,71; 48,03] / 48,95 [48,78; 49,12] | bestanden                           |
| Synchron, TH = 1 / max(Takt, t_i)                         | 50 / 45 / 40 /h                  | exakt                                                              | bestanden                           |
| Synchron, Grenzfall max t_i = Takt                        | Stillstand 0                     | Stillstand 100 % (V-4)                                             | nach Korrektur bestanden            |
| Auswertungsfenster halboffen                              | 500 Abgänge                      | 500                                                                | bestanden                           |
| Umlaufzeit deterministisch (feste Liefermenge)            | 840 / 946,67 / 840 s             | Fehler ≤ 3,5e-14                                                   | bestanden                           |
| Umlaufzeit Demo je Umlauf gegen Formel                    | L/v + Halte + Umschlag           | Fehler ≤ 3,3e-14                                                   | bestanden                           |
| Kanban scharf (16 Fälle, onEmpty/onFirstPick)             | mit K keine, mit K − 1 Fehlteile | wie erwartet                                                       | bestanden                           |
| Kanban mit α = 0,15, deutlich zu wenig Karten             | 0 bzw. > 0 Fehlteile             | wie erwartet                                                       | bestanden                           |
| Erhaltung je Platz und Sachnummer, Verbrauch = Stückliste | exakt                            | exakt                                                              | bestanden                           |
| `supply.cards` bestimmt den Regelkreis                    | Änderung wirkt                   | wirkungslos (V-5)                                                  | nach Korrektur bestanden            |
| Haltestelle nicht auf der Route                           | Fehler                           | stiller Stillstand (V-8)                                           | nach Korrektur bestanden            |
| M/M/1 im Fabrikmodell, ρ = 0,8                            | L 4; W 360 s                     | 4,03 [3,92; 4,15]; 363,6 [354,3; 372,8] s                          | bestanden                           |
| Tandem (Jackson-Netz)                                     | L 5; W 450 s                     | 5,00 [4,89; 5,12]; 450,8 [440,6; 461,0] s                          | bestanden                           |
| Little's Law Linie (Demo)                                 | 0                                | −0,0006 [−0,0024; 0,0011]                                          | bestanden                           |
| Reproduzierbarkeit, Kausalität                            | identisch, 0 Verstöße            | erfüllt                                                            | bestanden                           |
| S-1: Ausbringung / Fehlmenge / Fehlteilstillstand         | ≤ 44,4 /h; ≈ 5 Stk/h; 6–7 min/h  | 44,11 [43,78; 44,44]; 5,20 [5,09; 5,30]; 6,95 [6,57; 7,34]         | bestätigt (44,4 ist obere Schranke) |
| S-1 mit Sollkarten, gepaart (CRN)                         | Stillstand deutlich niedriger    | Δ −6,59 [−7,09; −6,09] min/h, Δ TH +5,48 [5,05; 5,90] /h           | bestanden                           |

Die Trennschärfe der Tests wurde mit 12 gezielt eingebauten Fehlern geprüft; alle 12 wurden erkannt.

### Befunde und Korrekturen

- **V-4 (behoben):** Ein veraltetes Taktereignis bei max t_i = Takt zählte jeden Takt als Stillstand. Korrektur: Taktereignisse vor dem aktuellen Fälligkeitszeitpunkt werden ignoriert.
- **V-5 (behoben):** `supply.cards` wurde ignoriert. Jetzt bestimmt die Kartenzahl den Regelkreis: Karten, die über den Anfangsbestand hinausgehen, liegen zu Beginn in der Kommissionierung. Ein Anfangsbestand über der Kartenzahl wird abgewiesen.
- **V-8 (behoben):** Lag die Haltestelle eines Regelkreises nicht auf der Route, gingen Karten verloren. Jetzt meldet das die Schemaprüfung, zusätzlich bricht der Modellaufbau mit Fehler ab.
- **V-7 (teilweise behoben):** Ein Fehlteil, das in der Einschwingphase beginnt, zählt jetzt im Auswertungszeitraum. Offen ist der Grenzfall K = 1 mit `onEmpty`, wenn die Menge je Einheit die Füllmenge nicht teilt. Er ist durch die Mindestzahl von 2 Karten im Demo ausgeschlossen und im Pull Request dokumentiert.
- **V-6, V-11, V-12 (Dokumentation):**
  - Die Kartenformel enthält jetzt den Anbruchbehälter.
  - 44,4 Einheiten/h ist als obere Schranke gekennzeichnet; „Fehlteilereignisse“ zählt Episoden.
  - Die Umlaufzeit gilt nur bei voller Taktleistung.
- **V-3, V-10 (Testanlage):** Im Test korrigiert. V-10 betraf wie V-1 mehrere gleichzeitige 95-%-KI.
- **V-9 (offen):** Zähler für Karten- und Ladungsträgerzustände sowie Pufferkennzahlen sind nicht ausgegeben; Little für Puffer und Supermarkt bleibt deshalb ungeprüft.

**Gesamturteil nach Korrektur:** Die Regressionstests zu V-4, V-5 und V-8 bestehen; bestätigt in Prüflauf 5.

## Prüflauf 5 – Fabrikmodell nach Korrektur (US-115)

| Merkmal        | Angabe                                               |
| -------------- | ---------------------------------------------------- |
| Datum          | 2026-11-28                                           |
| Geprüfter Code | Commit `01ea64e`                                     |
| Testsuite      | 41 Dateien, 328 Tests (1 todo); `npm run check` grün |
| Abdeckung      | Zeilen 97,8 %, Zweige 87,1 %                         |

| Referenzfall                                                             | Erwartet                                | Simuliert (95-%-KI)                                                 | Status    |
| ------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------- | --------- |
| V-4: alle Stationen exakt im Takt, 1 000 Takte                           | 1 000 Abgänge, Stillstand 0             | exakt                                                               | bestanden |
| V-5: Anfangsbestand > Kartenzahl                                         | Schemameldung, Modellabbruch            | wie erwartet                                                        | bestanden |
| V-5: Kartenzahl wirkt (Airbag LL, cards 10, Anfangsbestand 4)            | ≤ 41,83 Stk/h und > 16,83 Stk/h         | 39,90 [39,85; 39,96] Stk/h                                          | bestanden |
| V-8: Haltestelle nicht auf der Route                                     | Schemameldung, Modellabbruch            | wie erwartet                                                        | bestanden |
| V-7: Fehlteil über das Ende der Einschwingphase                          | Zählung gleich der Referenz             | 6 von 6 Fällen exakt                                                | bestanden |
| Zustandsmeldung (Snapshot): `waitingFor`, `missingParts`, `missingCount` | 0 Verstöße                              | 0 Verstöße nach jedem Ereignis (≈ 17 250 Ereignisse, 5 Varianten)   | bestanden |
| Kartenformel für alle 13 Kreise                                          | Soll 73, Basisfall 69                   | exakt                                                               | bestanden |
| Sollfall: Fehlteil-Episoden je Kreis und Wiederbeschaffungszeit          | ≤ 0,01 (Servicegrad 99 %)               | 0,00064 [−0,00081; 0,00209]                                         | bestanden |
| Fehlteilfreie Vergleichsvariante: TH = 3600 / E[max(72, max T_i)]        | 49,886 /h                               | 49,892 [49,876; 49,907]                                             | bestanden |
| Sollfall: Ausbringung                                                    | 49,83–49,92 /h (Doku)                   | 49,883 [49,864; 49,902]                                             | bestanden |
| S-1: Ausbringung / Fehlmenge / Fehlteilstillstand                        | ≤ 44,4 /h; ≈ 5 Stk/h; 6–7 min/h         | 44,17 [43,86; 44,48]; 5,15 [5,06; 5,23]; 6,89 [6,52; 7,25]          | bestätigt |
| S-1 gegen Sollkarten (gepaart, CRN)                                      | Stillstand niedriger, Ausbringung höher | Δ Stillstand −6,88 [−7,25; −6,51] min/h; Δ TH +5,72 [5,40; 6,04] /h | bestanden |

Die Trennschärfe der Tests wurde mit 12 gezielt eingebauten Fehlern geprüft; alle 12 wurden erkannt.

### Befunde und Hinweise

- **V-7, Restfall:** Bei K = 1, Auslöser `onEmpty` und einer Entnahmemenge, die die Füllmenge nicht teilt, blockiert die Linie dauerhaft. Behoben über die Schemaregel A-28 (bei `onEmpty` mindestens 2 Karten). Der frühere `it.todo` ist durch einen Test der Schemaregel ersetzt. Das Modell selbst blockiert bei direkter Verwendung ohne Schema weiterhin.
- **H-6:** Der Fehlteilzähler an der Station springt zum Ende der Einschwingphase auf 0 bzw. auf 1, wenn gerade ein Fehlteil andauert. Das ist konsistent mit den übrigen Kennzahlen.
- **H-8:** „Fehlteilereignisse“ zählt je Sachnummer, der Stationszähler im Layout zählt Episoden. Bezeichnung und Definition in der Oberfläche sind angepasst.
- **H-9:** Die Haltestelle ist der erste Andienpunkt des Linienregals, dokumentiert als A-27.
- **H-10:** Die S-1-Ausbringung verschiebt sich leicht von 44,11 auf 44,17 /h, weil die übrigen Kreise je eine Karte mehr haben (Anbruchbehälter). Die KI überlappen.

**Gesamturteil:** **bestanden.** Die Einschränkung aus V-7 ist durch die Schemaregel A-28 behoben. Offen bleibt V-9: Zähler für Karten- und Ladungsträgerzustände sowie Pufferkennzahlen fehlen noch, sodass Little's Law für Puffer und Supermarkt erst ab M2 prüfbar ist.

## Prüflauf 6 – Wareneingang, Lager, Stapler, Bestellpunkt (US-201 bis US-203)

| Merkmal            | Angabe                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Datum              | 2026-11-28                                                                                                                           |
| Geprüfter Code     | Commit `cf799e3` (isolierter Worktree; der Arbeitsbaum wurde während des Laufs parallel geändert, HEAD stand danach auf `9e83798`)   |
| Vergleichsstand    | M1-Kern auf `d56b7ea` (zweiter Worktree)                                                                                             |
| Testsuite vorher   | 42 Dateien, 337 Tests, alle bestanden                                                                                                |
| Testsuite nachher  | 46 Dateien, 382 Tests, davon 9 fehlgeschlagen (je ein neuer Test je Befund)                                                          |
| Ergebnis des Laufs | nicht bestanden (V-10 bis V-15); Korrekturen in `10ceda5`                                                                            |
| Neue Tests         | `tests/validation/forklift-transport`, `inbound-docks`, `intralogistics-conservation`, `intralogistics-reproducibility` (`.test.ts`) |

| Referenzfall                                                                       | Erwartet                                         | Simuliert (95-%-KI)                                       | Status                 |
| ---------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------- | ---------------------- |
| Erhaltung je Platz (Lager, Supermarkt, Bereitstellfläche)                          | Anfang + Zugang − Abgang = Bestand               | exakt                                                     | bestanden              |
| Kettenbilanz je Sachnummer (Lager → Stapler → SM → Zug → Linie), 4 Fälle           | Rest 0                                           | Rest 0 an über 1 400 Prüfzeitpunkten je Lauf              | bestanden              |
| Kartenzahl bleibt konstant, auch beim Überspringen leerer SM-Fächer                | konstant                                         | konstant                                                  | bestanden              |
| Kartenzahl = K, Regelkreis LR-010/07-0950                                          | 3                                                | 4                                                         | nicht bestanden (V-12) |
| Staplerfahrzeit je Phase (Minimalfall, 1,7 / 2,0 m/s; 20 / 20 / 45 s)              | rel. Fehler < 10⁻⁹                               | höchstens 3,0 · 10⁻¹⁴; Umlauf 241,735 s                   | bestanden              |
| Stochastischer Staplerfall (10 Rep.): Durchlaufzeit / Auslastung                   | 121,735 s / 0,40289                              | 122,348 [121,601; 123,094] s / 0,40362 [0,40204; 0,40520] | bestanden              |
| Disposition an das nächstgelegene freie Fahrzeug (beide Anordnungen)               | der nähere Stapler fährt alle Aufträge           | ja                                                        | bestanden              |
| Snapshot während der Leergutfahrt                                                  | Vollgut 0, Leergut 1                             | Vollgut 1, Leergut 0                                      | nicht bestanden (V-14) |
| Bestellpunkt: Auslösung und Doppelbestellung (4 Fälle, ≈ 790 Bestellungen je Lauf) | 0 Verletzungen                                   | 0                                                         | bestanden              |
| Liefermenge je Nachschubauftrag                                                    | Q                                                | 10 von 12 LT in einzelnen Replikationen, Rest entfällt    | nicht bestanden (V-11) |
| Zweibehälterprinzip bei s = 1, Q = 1 (laut Dokumentation)                          | höchstens 2 GLT                                  | 3 GLT (bei s = 2: 4)                                      | nicht bestanden (V-13) |
| Tor: 2 Tore Wartezeit 0; 1 Tor FCFS                                                | 0; Reihenfolge B vor C                           | 0; B vor C                                                | bestanden              |
| Liegezeit bei 1 LE; 1 Tor mit 3 LKW (Wartezeit / Liegezeit)                        | 49 s; 368,27 / 411,31 s                          | 29 s; 354,94 / 404,65 s                                   | nicht bestanden (V-10) |
| Reproduzierbarkeit (Seeds 2026, 7, 4711); anderer Seed 2 × 10 Rep.                 | gleicher Hash; 20 Hashes, Differenz-KI enthält 0 | gleich; 20 verschiedene, Differenz-KI enthält 0           | bestanden              |
| CRN: LKW-Ankünfte bei 1, 2 oder 3 Staplern                                         | identisch                                        | identisch                                                 | bestanden              |
| Eindeutige IDs für `fleet[].id` und `inbound.windows[].id`                         | Schema lehnt Dubletten ab                        | Dubletten werden angenommen                               | nicht bestanden (V-15) |
| Regression v0: Referenzdatei gegen M1-Demo; M1-Kern gegen M2-Kern (18 Läufe)       | byteidentisch; gleicher Hash und KPIs            | byteidentisch; 18 von 18 gleich                           | bestanden              |
| Warm-up-Reset (Stapler, LKW, Aufträge, km)                                         | exakt                                            | exakt                                                     | bestanden              |

### Befunde und Korrekturen

- **V-10 (mittel, behoben in `10ceda5`):** Das Tor wurde zu Beginn der letzten Aufnahme frei statt an ihrem Ende; jede Liegezeit war um die Aufnahmezeit (20 s) zu kurz. Korrektur: Freigabe nach Abschluss des Ladeschritts.
- **V-11 (mittel, behoben in `10ceda5`):** Teillieferungen wurden als vollständig verbucht, die Restmenge verschwand aus der Bestandsposition. Korrektur: Teilmengen führen zu einem Rückstandsauftrag (`forklift.backorders`).
- **V-12 (mittel, seit M1 `d56b7ea`, behoben in `10ceda5`):** Der Regelkreis LR-010/07-0950 hatte eine Karte zu viel, weil die Karten erst nach dem ersten Transfer angelegt wurden. Korrektur: Karten vor dem ersten Takt. Die v0-Hashes ändern sich dadurch bewusst (Prüflauf 7).
- **V-13 (mittel, Widerspruch zwischen Dokumentation und Code, behoben in `10ceda5`):** Die Auslösung bei IP ≤ s widersprach der Aussage, s = 1, Q = 1 entspreche dem Zweibehälterprinzip. Entscheidung: Der Bestellpunkt löst bei IP < s aus (Bestandsposition unterschreitet s).
- **V-14 (gering, behoben in `10ceda5`):** Der Snapshot meldete Leergut auf dem Stapler als Vollgut.
- **V-15 (gering, behoben in `10ceda5`):** Das Schema erzwingt jetzt eindeutige IDs für Fahrzeuge, Routen und Zeitfenster, weil die Zufallszahlenströme aus ihnen gebildet werden.
- **Hinweise:** `forklift.queueLength` ist ein Momentwert am Laufende, kein Zeitmittel. `forklift.orderLeadTimeMeanMin` misst bis zum Beginn der Abgabe. Bestand unterwegs und Kartenorte sind weiterhin nicht öffentlich beobachtbar (V-9). Den Warm-up-Reset von `supermarket.shortageEvents` hat der `sim-validator` nur im Code geprüft.

**Gesamturteil:** **nicht bestanden.** Mengenerhaltung, Fahrzeiten, Bestellpunktauslösung, Reproduzierbarkeit, CRN, Regression und Warm-up-Reset bestanden; V-10 bis V-15 sind in `10ceda5` behoben und werden in Prüflauf 7 bestätigt.

## Prüflauf 7 – Stapler, Verkehrssteuerung, Störungen, Schichten, Personal (US-201 bis US-206, US-211)

| Merkmal            | Angabe                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| Datum              | 2026-11-28                                                                                                      |
| Geprüfter Code     | Commit `f045278` (Zwischenstand `10ceda5` ebenfalls angefahren; HEAD stand danach auf `5b228e6`, nicht geprüft) |
| Testsuite vorher   | 50 Dateien, 392 Tests, alle bestanden                                                                           |
| Testsuite nachher  | 56 Dateien, 467 Tests, davon 4 fehlgeschlagen (V-16, V-17, V-18)                                                |
| Ergebnis des Laufs | nicht bestanden (V-16 bis V-18); Korrekturen in `4498ca7`                                                       |
| Neue Tests         | `tests/validation/traffic-segments`, `failures-shifts` sowie umgestellte Tests aus Prüflauf 6 (`.test.ts`)      |

Die Tests aus Prüflauf 6 sind auf die neue Semantik umgestellt: Auslösung bei IP < s, Rückstandsaufträge, Torablauf nach A-35, Minimalszenarien ohne Störungen, Kalender und Personal. Die neuen v0-Referenzhashes sind `c997c713`, `72c7a52b`, `752bf7b9` und `13cc73d4`; die Begründung steht im Testkommentar.

| Referenzfall                                                                                       | Erwartet                                               | Simuliert (95-%-KI)                                                 | Status                 |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------- | ---------------------- |
| V-10 bis V-15 (Regressionstests)                                                                   | bestanden                                              | bestanden                                                           | behoben bestätigt      |
| Staplerfahrzeit je Phase (Doppelspiel, 22 Aufträge)                                                | rel. Fehler < 10⁻⁹                                     | höchstens 3,0 · 10⁻¹⁴; Umlauf 266,735 s                             | bestanden              |
| Stapler stochastisch (10 Rep.): Durchlaufzeit / Auslastung                                         | 121,735 s / 0,40289                                    | 122,468 [121,712; 123,224] s / 0,40397 [0,40258; 0,40536]           | bestanden              |
| Tor: Liegezeit = O + e + n · u (O = 600 s); höchstens `forkliftsPerDoor` Stapler je Tor            | exakt                                                  | exakt                                                               | bestanden              |
| Lagerkapazität in LE (A-30), Rest in der WE-Zone                                                   | 1 LE eingelagert, WE-Zone max. 3                       | so                                                                  | bestanden              |
| Einlagerung beginnt am Tor (1 LKW, 3 LE)                                                           | 6 × 58 m                                               | 7 × 58 m                                                            | nicht bestanden (V-16) |
| 1 Tor, 3 LKW: Wartezeit / Liegezeit                                                                | 362,451 / 535,902 s                                    | 372,118 / 555,235 s                                                 | nicht bestanden (V-16) |
| Kettenbilanz LKW → WE-Zone → Lager → Stapler → SM → Zug → Linie (5 Fälle, alle 20 Ereignisse)      | Rest 0                                                 | Rest 0; Ersatzaufträge im Stressfall vorhanden                      | bestanden              |
| Abruf nach Verbrauch: Lager + WE-Pipeline + Abrufkonto                                             | = Anfangsbestand                                       | exakt in allen 5 Fällen                                             | bestanden              |
| Kartenzahl = K und konstant                                                                        | K                                                      | K                                                                   | bestanden              |
| (s, Q): Auslösung bei IP < s, danach s ≤ IP ≤ s − 1 + Q; bestellt = geliefert + offen              | 0 Verletzungen                                         | 0                                                                   | bestanden              |
| Segmentreservierung: Kantenkapazität, FIFO, Σ Wartezeit je Kante = KPI = Σ `blocked` (4 Varianten) | exakt                                                  | z. B. 170,512 s in allen drei Größen; 2 449,699 s bei Kapazität 1   | bestanden              |
| Deadlock-Gegentest (300 Zufallsabläufe gegen unabhängige Zyklensuche)                              | alle Zyklusmitglieder markiert, keine Fehlalarme       | 174 Zyklenzustände, 0 Fehlalarme, 110 nicht markierte Mitglieder    | nicht bestanden (V-17) |
| Preempt-resume Station und Stapler (Stillstände, Dauer, Ausfallzeit, Ausbringung)                  | exakt (Taktrekursion)                                  | exakt                                                               | bestanden              |
| Verfügbarkeit Stationen, Dauerbetrieb (10 × 5 Tage)                                                | 0,98765                                                | 0,98778 [0,98689; 0,98867]                                          | bestanden              |
| Verfügbarkeit Stationen mit Kalender                                                               | 0,98765                                                | 0,98775 [0,98675; 0,98874]                                          | bestanden              |
| Verfügbarkeit Fahrzeuge mit Kalender (MTBF 4 h, MTTR 30 min)                                       | 0,88889                                                | 0,88511 [0,87739; 0,89282]                                          | bestanden              |
| Pause und Wochenende als angehaltene Zeit (deterministisch)                                        | gleiche Stückzahl über die Betriebszeit; `stopShare` 0 | exakt                                                               | bestanden              |
| Ausbringung je Betriebsstunde, Kalender gegen Dauerbetrieb (Demo v1, 10 Rep., gleiche Seeds)       | KI enthält 0                                           | −2,110 [−2,388; −1,832] /h                                          | nicht bestanden (V-18) |
| Bezahlte Stunden und Kosten je Rolle mit Nacht-, Sa- und So-Zuschlag (7 Tage)                      | exakt (unabhängige Kalenderrechnung)                   | exakt                                                               | bestanden              |
| Auslastung je Rolle (Staplerfahrer:innen = belegte Staplerzeit / bezahlte Zeit)                    | in [0; 1]; rel. < 10⁻⁹                                 | so                                                                  | bestanden              |
| Reproduzierbarkeit mit Kalender; CRN (Ankünfte unabhängig von Staplerzahl und Torzuschlag)         | gleicher Hash; 20 Hashes; Differenz-KI enthält 0       | Auslastung 0,00384 [−0,00813; 0,01582]; Ankünfte identisch          | bestanden              |
| Regression v0 (M1-Kern mit V-12-Korrektur nachgebildet)                                            | gleiche Hashes und KPIs                                | 36 von 36 gleich; `tugger.utilization` nur Rundungsrauschen < 10⁻¹⁵ | bestanden              |

### Befunde und Korrekturen

- **V-16 (mittel, behoben in `4498ca7`):** Nach dem Entladen am Tor kannte der Stapler seinen Standort nicht (`atAp` zeigte auf den vorherigen Ort). Folge war eine Scheinfahrt Lager → Tor (58 m, 29 s) je Wechsel zur Einlagerung. Korrektur: Standort nach `unloadLE` gesetzt; bestätigt in Prüflauf 8.
- **V-17 (gering, behoben in `4498ca7`):** Die Deadlock-Erkennung markierte nur den ersten gefundenen Zyklus. Korrektur: Markierung der ganzen stark zusammenhängenden Komponente; bestätigt in Prüflauf 8 (0 nicht markierte Mitglieder, 0 Fehlalarme).
- **V-18 (mittel, behoben in `4498ca7`):** Der Routenzug-Fahrplan lief in Kalenderzeit, der Linientakt in Betriebszeit (2,13 statt 2,00 Umläufe je Betriebsstunde; Ausbringung −2,11 /h). Entscheidung: Der Fahrplan läuft in Betriebszeit (A-48); bestätigt in Prüflauf 8.
- **Hinweise:** Mit Demo-Personal bleiben Stapler oberhalb der Fahrerzahl (6) unbesetzt. Der Verdacht, der Torzuschlag koppele die Ankünfte, bestätigte sich nicht (CRN-Test bestanden).

**Gesamturteil:** **nicht bestanden** (V-16 bis V-18). V-10 bis V-15 sind behoben und durch Tests bestätigt. Alle übrigen Prüfschwerpunkte bestanden.

## Prüflauf 8 – JIS, Stillstandsursachen, Deadlock-Auflösung (US-208, US-213)

| Merkmal            | Angabe                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Datum              | 2026-11-29                                                                                                                                         |
| Geprüfter Code     | Commit `2139e7d` (über `8c5a2ef`); HEAD stand danach auf `024e928`, nicht geprüft                                                                  |
| Testsuite vorher   | 61 Dateien, 501 Tests, alle bestanden                                                                                                              |
| Testsuite nachher  | 63 Dateien, 513 Tests, davon 3 fehlgeschlagen (V-20, V-22)                                                                                         |
| Ergebnis des Laufs | nicht bestanden (V-20, V-22); Korrekturen in `52fb249`                                                                                             |
| Neue Tests         | `tests/validation/jis-sequence`, `deadlock-replanning` (`.test.ts`); `stop-causes.test.ts` ist inhaltlich identisch mit der Fassung des Validators |

| Referenzfall                                                                                                                                  | Erwartet                                                             | Simuliert                                                    | Status                 |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------- |
| V-16, V-17, V-18 (Regressionstests)                                                                                                           | bestanden                                                            | bestanden                                                    | behoben bestätigt      |
| JIS-Positionserhaltung mit Kennzeichnung (5 Fälle, alle 20 Ereignisse): abgerufen = Befüllung + unterwegs + Verbauort + Rücklagen + entnommen | exakt                                                                | exakt                                                        | bestanden              |
| Sequenztreue: jede Entnahme nimmt genau die Position ihrer Einheit                                                                            | 0 Verstöße                                                           | 0 (über 500 Entnahmen je Fall)                               | bestanden              |
| Vertauschungen ohne Fehlteil (5 %, Falschteil 0)                                                                                              | Fehlteile 0, Korrekturen > 0                                         | so; überlappende Vertauschungen aufgelöst                    | bestanden              |
| Fehlteile Kabelsatz = Falschteile + fehlende Positionen                                                                                       | Gleichheit                                                           | Gleichheit in allen Fällen                                   | bestanden              |
| FIFO: Ankunft am Dock in Sequenzreihenfolge                                                                                                   | monoton                                                              | monoton                                                      | bestanden              |
| Abrufvorlauf, deterministisch                                                                                                                 | Schlupf ≥ 15 min ⇒ 0 fehlende Positionen; Schlupf < 0 ⇒ 1 je Gestell | so (Abweichung ≤ 1)                                          | bestanden              |
| Gestelle am Verbauort, voll + leer (A-47: bis ≈ 6–8), 10 Rep.                                                                                 | ≤ 8                                                                  | bis 10                                                       | nicht bestanden (V-20) |
| Gestellbestand am Verbauort im 10-Tage-Lauf                                                                                                   | wächst nicht                                                         | 6 → 8, nie fallend                                           | nicht bestanden (V-20) |
| Summe der Stillstandsursachen = Bandstillstand (inkl. Personalmangel); Ursache = Snapshot-Ursache                                             | exakt                                                                | exakt                                                        | bestanden              |
| Ursachenvorrang bei mehreren späten Stationen (2 Fenster)                                                                                     | exakt nach Rekursion                                                 | exakt                                                        | bestanden              |
| Wartendes Fahrzeug umgeplant                                                                                                                  | verlässt die Warteschlange; Umweg ab Standort ohne gesperrte Kante   | so; `waitingAtEnd` 0                                         | bestanden              |
| Deadlock ohne Ausweichweg (Einbahnring)                                                                                                       | Protokoll ohne `resolvedBy`, Fahrzeug wartet                         | so                                                           | bestanden              |
| Anfragendes Fahrzeug umgeplant (Rückruf innerhalb `request()`)                                                                                | nächster Schritt ≠ gesperrte Kante                                   | wieder gesperrte Kante 19 (Seed 2026, STA-3, t = 4 443,49 s) | nicht bestanden (V-22) |
| Deadlocks im Demo-Layout unter Sättigung (Kapazität 1, Einbahnring, bis 40 Stapler)                                                           | –                                                                    | keine, Fahrzeuge verlassen das Netz an jedem Andienpunkt     | Hinweis                |
| Regression: alle bisherigen Validierungstests und v0-Hashes                                                                                   | grün                                                                 | grün                                                         | bestanden              |

### Befunde und Korrekturen

- **V-19 (JIS-Kaskade bei überlappenden Vertauschungen, gefunden im Zwischenlauf 8a, behoben in `437dfe7`):** Überlappende Vertauschungen werden am Verbauort aufgelöst; bestätigt in Prüflauf 8. Schwere im Bericht nicht angegeben. Die Zuordnung zum Commit folgt der Commit-Nachricht (JIS-Sequenzkorrektur), die keine V-Nummer nennt.
- **V-21 (Personalmangel fehlte im Stillstandsanteil, gefunden im Zwischenlauf 8a, behoben in `437dfe7`):** Der Stillstandsanteil bezieht sich jetzt auf die Betriebszeit und enthält den Personalmangel; bestätigt in Prüflauf 8. Schwere im Bericht nicht angegeben; Zuordnung wie bei V-19.
- **V-22 (hoch, behoben in `52fb249`):** Die Deadlock-Auflösung wirkte nicht, wenn das anfragende Fahrzeug umgeplant wurde: Der angefragte Schritt war bereits aus dem Plan genommen, `replanDrives` plante ab der Kante nach der gesperrten, und der Aufrufer setzte die gesperrte Kante wieder vorn ein. `resolvedBy` war gesetzt, der Zyklus blieb bestehen. Korrektur: Umplanung nach Rückkehr der Wegeanfrage, der Fahrschritt bleibt während der Anfrage im Plan ([ADR-0013](adr/0013-deadlock-aufloesung-durch-umplanung.md)). Bestätigt in Prüflauf 9.
- **V-20 (mittel, behoben in `52fb249`):** Leergestelle wurden nur im Doppelspiel abgeholt; der Gestellbestand am Verbauort sank nie. Korrektur: eigener Leergestell-Abholauftrag, wenn keine Zustellung das Leergestell mitnimmt; A-47 angepasst. Die Schranke im Test ist auf ≤ 10 angehoben (siehe Prüflauf 9).
- **Hinweise:** Die JIS-Transferzeit überspringt Pausen mit Scope `all`; die A-47-Formulierung war entsprechend zu präzisieren. `stopsByStation` ist nicht öffentlich ausgegeben und wurde deshalb nicht geprüft.

**Gesamturteil:** **nicht bestanden** (V-22 hoch, V-20 mittel). V-16 bis V-19 und V-21 sind bestätigt behoben; die Prüfschwerpunkte JIS, Stillstandsursachen und Umplanung wartender Fahrzeuge bestanden.

## Prüflauf 9 – FTS, geplante Störereignisse, Leergut (US-209, US-210, US-212)

| Merkmal            | Angabe                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Datum              | 2026-11-29                                                                                                                                    |
| Geprüfter Code     | Commits `75b23a2` und `4a8f885` (isolierte Worktrees)                                                                                         |
| Testsuite vorher   | `75b23a2`: 66 Dateien, 526 Tests; `4a8f885`: 66 Dateien, 528 Tests; jeweils alle bestanden                                                    |
| Testsuite nachher  | `4a8f885` mit neuen Tests: 69 Dateien, 547 Tests, davon 1 fehlgeschlagen (V-23)                                                               |
| Ergebnis des Laufs | nicht bestanden (V-23); Korrektur in `e212973`                                                                                                |
| Neue Tests         | `tests/validation/agv-transport`, `planned-disruptions`, `empties-return` (`.test.ts`); `jis-sequence.test.ts` nur Kopfkommentar und Schranke |

| Referenzfall                                                                                      | Erwartet                                                               | Simuliert                                 | Status                    |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------- | ------------------------- |
| V-22: Umplanung des anfragenden Fahrzeugs                                                         | nächster Schritt ≠ gesperrte Kante                                     | so                                        | behoben bestätigt         |
| V-20: Gestelle am Verbauort ≤ 10; kein Anstieg im 10-Tage-Lauf                                    | so                                                                     | so; Leergestelle ≤ 1                      | behoben bestätigt         |
| FTS-Fahrzeiten (1,0 m/s, 30 s je Lastwechsel, 22 Aufträge): Zustandszeiten, km, `agv.utilization` | exakt                                                                  | exakt (rel. < 10⁻⁹)                       | bestanden                 |
| Erreichbarkeit: FTS auf allen Wegen und näher am Lager; F-S ohne FTS-Freigabe                     | FTS fährt alle Aufträge; Stapler fährt alle Aufträge                   | so; Erhaltung je Platz                    | bestanden                 |
| Keine Personalbindung (Staplerfahrer:innen = 0)                                                   | FTS unverändert; Stapler `unstaffed`, 0 Aufträge                       | so                                        | bestanden                 |
| Auftragsarten: Standard (nur `floor`), Demo v1 mit 2 FTS, `jobKinds` = alle                       | FTS fährt nur Bodenaufträge bzw. alle bei Freigabe                     | so                                        | bestanden                 |
| Nur FTS im Pool bei Lagernachschub                                                                | klare Fehlermeldung                                                    | Fehler „Kein Stapler bzw. FTS erreicht …“ | bestanden (siehe Hinweis) |
| `stationDown` 300 s mitten in der Bearbeitung                                                     | Stillstand 288 s, Ursache Störung, Ausfallzeit 300 s                   | exakt                                     | bestanden                 |
| Verlängerung einer laufenden Störung (881,3 → 1 100 s)                                            | Stillstand 206,7 s, Ausfallzeit 218,7 s                                | exakt                                     | bestanden                 |
| Ausfalluhr nach geplantem Ausfall nicht neu gezogen                                               | 2 Stillstände 88 + 108 s, Ausfall 220 s                                | exakt                                     | bestanden                 |
| `vehicleDown` im Auftrag und im Leerlauf                                                          | Arbeit und km unverändert, down = 170 s                                | exakt                                     | bestanden                 |
| `supplierDelay` (Wiederholung 3, +900 s)                                                          | nur die 3. Ankunft verschoben                                          | 1 800, 5 400, 9 900, 12 600 s …           | bestanden                 |
| Erhaltung der GLT-Ladungsträger (Demo v1, 2 Rep., alle 20 Ereignisse)                             | geleert = an Flächen + auf Staplern + Leergutplatz + verladen          | exakt                                     | bestanden                 |
| Ohne Leergut am Platz; Rückverladung bis zur entladenen Menge                                     | keine Rückverladung (89 s); 3 LE / 4 Leergut ⇒ 3; 3 LE / 1 Leergut ⇒ 1 | so                                        | bestanden                 |
| Standzeit = Anfahrt + Entladung + Rückverladung (1 LE)                                            | 133,353 s                                                              | 113,353 s                                 | nicht bestanden (V-23)    |
| Regression aller bisherigen Validierungstests                                                     | grün                                                                   | grün                                      | bestanden                 |

### Befunde und Korrekturen

- **V-23 (gering, behoben in `e212973`):** Das Tor wurde bei der Leergut-Rückverladung zu Beginn der letzten Abgabe auf dem Shuttle frei statt an deren Ende (nach demselben Muster wie V-10). Die Standzeit war um die Abgabezeit (20 s) zu kurz. Korrektur: Freigabe nach Ende der Abgabe. Bestätigt in Prüflauf 10.
- **Hinweise:**
  - Die Fehlermeldung bei unzulässiger Auftragsart nennt nur die Erreichbarkeit, nicht die fehlende Auftragsart. Das Schema lehnt einen reinen FTS-Pool mit Lagernachschub zunächst nicht ab. Im Commit `e212973` sind Auftragsarten im Schema ergänzt (Regel in `scenarioSchema`, A-51); die Laufzeitmeldung nennt im Code inzwischen auch die fehlende Auftragsart.
  - Im Demo-Szenario ist das FTS auf den Staplerwegen nicht freigegeben (`F-*` nur `forklift`); wer `VT-FTS` in den Fuhrpark nimmt, muss die Wege ergänzen.
  - Die angehobene Schranke im JIS-Test (≤ 10 Gestelle) trägt der `sim-validator` fachlich mit: Mit der Leergestell-Abholung steht höchstens ein Leergestell am Verbauort; die Spitzen (6 bis 9) sind volle Gestelle während Stillständen. A-47 nennt „im Mittel ≈ 3, bei längerem Bandstillstand bis ≈ 10“.

**Gesamturteil:** **nicht bestanden** (V-23, gering). FTS, geplante Störereignisse, Leergut-Ladungsträgererhaltung und die Befunde V-20 und V-22 bestanden.

## Prüflauf 10 – Bestätigung der Korrekturen vor dem Pull Request M2

| Merkmal        | Angabe                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Datum          | 2026-12-04                                                                                                                                                   |
| Geprüfter Code | `ac2e06a` (isolierter Worktree; Gegenprobe der neuen Tests auf `4a8f885`); `src/sim` und `src/domain` bis `8eb29db` unverändert                              |
| Gegenstand     | Bestätigung von V-23 (behoben in `e212973`) sowie der Änderungen „Durchlaufzeit ab Einsteuern“ (K-neu-1) und „Auslastung Stapler und FTS getrennt“ (H-neu-3) |

Neue bzw. erweiterte Tests: `tests/validation/little-jis.test.ts` (3), `tests/validation/pool-kpis.test.ts` (13), `tests/validation/empties-return.test.ts` (+3 zur Torbelegung). Die einschlägigen Fälle schlagen auf `4a8f885` fehl und erkennen damit die behobenen Fehler. Suite danach: 72 Dateien, 569 Tests, alle bestanden.

| Referenzfall                                                                   | Erwartet                                                        | Simuliert (95-%-KI)                                              | Urteil    |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------- | --------- |
| K-neu-1: deterministische JIS-Linie (7 Stationen, Takt 72 s, Vorlauf 97 Takte) | W = n · Takt = 504 s, L = 7, λ = 50/h                           | 504 s, 7, 50/h; Little-Abweichung 0 (rel. < 10⁻⁹)                | bestanden |
| Gegenprobe auf `4a8f885`                                                       | –                                                               | W = 7 488 s = (7 + 97) · 72 s, Abweichung −13,9                  | erkannt   |
| Little Demo v1 (JIS), 10 Rep., L − λ̂Ŵ                                          | 0                                                               | −0,0037 [−0,0128; 0,0055]; Ŵ = 632,6 s [625,7; 639,6]            | bestanden |
| Little Demo v1, Vertauschung 5 %, Falschteil 1 %, Vorlauf 100 min, 10 Rep.     | 0                                                               | 0,0183 [−0,0126; 0,0491]                                         | bestanden |
| Little Demo v0 (bestehender Test)                                              | 0 im KI                                                         | 0 im KI                                                          | bestanden |
| V-23: Standzeit bei 1 LE und 1 Leergut                                         | 133,353 s                                                       | 133,353 s (vorher 113,353 s)                                     | bestanden |
| Torbelegung: zweiter LKW an einem Tor (Ankunft 3 300 s)                        | Wartezeit 103,353 s                                             | exakt (auf `4a8f885`: 83,353 s)                                  | bestanden |
| Torbelegung Demo v1, Rep. 0 und 1, alle 20 Ereignisse                          | laufende Leergutaufträge ≤ Stapler je Tor; keine frühe Freigabe | Maximum 1; 0 vorzeitige Freigaben                                | bestanden |
| Erhaltung GLT bis zum Shuttle, je Sachnummer, Platz und JIS-Position           | exakt                                                           | exakt                                                            | bestanden |
| Reproduzierbarkeit, Kausalität                                                 | gleicher Seed ⇒ gleicher Log-Hash; Zeit monoton                 | so                                                               | bestanden |
| Regression `4a8f885` → `ac2e06a`, Demo v0                                      | unverändert                                                     | Log-Hash Rep. 0 und 1 identisch; neu nur `traffic.deadlocksOpen` | bestanden |
| H-neu-3: Auslastung je Fahrzeugart (nur FTS, nur Stapler, gemischt, Kalender)  | Σ belegt / Σ verfügbar je Art; fehlende Art ohne Kennzahl       | rel. < 10⁻⁹; Kennzahl der fehlenden Art fehlt                    | bestanden |
| Schemaregeln Auftragsarten (`truck`, `storageRack`) und Laufzeitmeldung        | genau die fehlende Auftragsart wird gemeldet                    | so                                                               | bestanden |
| H-neu-1: `traffic.deadlocksOpen` mit bzw. ohne Ausweichweg                     | offen 0 / aufgelöst 1 bzw. offen 1 / aufgelöst 0                | so                                                               | bestanden |

**Hinweise (kein Fehler im Simulationskern):**

- Durch V-23 arbeitet bei der Leergut-Rückverladung durchgehend höchstens ein Stapler je Tor (vorher zeitweise zwei). Im Demo v1 steigt die LKW-Standzeit dadurch um ≈ 20 % (Rep. 0: 66,2 → 79,9 min), die Torwartezeit auf 0,4–0,6 min. Fachliche Bewertung durch den `logistik-reviewer` (A-35, A-36).
- `forklift.distanceKm` summiert weiterhin die Fahrwege von Staplern und FTS; die Definition in `datenmodell.md` (Abschn. 3.1) nennt das ausdrücklich.
- Der Einzellauf-Test zu Little in `src/sim/model/jis.test.ts` ist schwach; die belastbare Prüfung mit Konfidenzintervall steht in `tests/validation/little-jis.test.ts`.

**Gesamturteil:** **bestanden**. Keine neuen Befunde.

## Prüflauf 11 – Leergut-Stapelfaktor und Wartezeit ohne Pausen

| Merkmal        | Angabe                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Datum          | 2026-12-04                                                                                             |
| Geprüfter Code | `efe1876` (isolierte Worktrees auf `efe1876` und `efe1876~1`)                                          |
| Gegenstand     | Leergut-Stapelfaktor `dock.emptiesPerTrip` (A-57); Wartezeit im Wegenetz ohne Pause und Störung (A-58) |
| Neue Tests     | `tests/validation/empties-stacking.test.ts` (16), `tests/validation/traffic-held.test.ts` (6)          |

| Referenzfall                                                                  | Erwartet                                                         | Simuliert                              | Urteil                     |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------- | -------------------------- |
| Standzeit mit Stapel, 9 Fälle (u LE, Stapel k)                                | Formel mit ⌈u/k⌉ Spielen, je Spiel eine Aufnahme und eine Abgabe | exakt (rel. < 10⁻⁹); `loadedOutLT` = u | bestanden                  |
| Ohne Feld = Feld 1; Regression `efe1876~1` ohne Feld (Demo v0, v1; Rep. 0–2)  | gleiche Ereignisprotokolle                                       | alle Hashes und Kennzahlen gleich      | bestanden                  |
| Erhaltung der Leer-GLT bis zum Shuttle (Demo v1, k = 2, 3, 5, je Ereignis)    | geleert = an Flächen + auf Staplern + am Platz + verladen        | exakt; Spielmenge ≤ k                  | bestanden                  |
| Wartebilanz A-58 (Kapazität 1, Rep. 0–2; Pause bzw. Ausfall vor der 1. Kante) | Σ blocked = Σ Warten ohne Halt; FIFO                             | exakt (< 10⁻⁶ s), 0 FIFO-Verletzungen  | bestanden                  |
| Geplanter Fahrzeugausfall während des Wartens auf einer Kante                 | Lauf läuft weiter                                                | Ausnahme „Fahrzeug … wartet noch“      | **nicht bestanden (V-24)** |

**Befund V-24 (hoch, behoben in `0c04f44`):** Ein geplanter Fahrzeugausfall (US-209) während einer Wartephase rief `TrafficControl.leave` für ein wartendes Fahrzeug auf und brach den Lauf ab (seit `75b23a2`; Ausfälle nach MTBF treten beim Warten nicht auf, weil die Betriebszeituhr steht). Korrektur: Ein wartendes Fahrzeug behält bei Ausfall Kante und Warteplatz bis zur Reparatur (A-58).

**Gesamturteil:** **nicht bestanden** (V-24). Stapelfaktor und Wartezeitbilanz bestanden.

## Prüflauf 12 – Bestätigung V-24 und Beladezeit im Auflieger

| Merkmal        | Angabe                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Datum          | 2026-12-04                                                                                                                   |
| Geprüfter Code | `0c04f44` (isolierte Worktrees auf `0c04f44` und `0c04f44~1`)                                                                |
| Gegenstand     | V-24; Beladezeit je Leergutspiel im Auflieger `dock.emptiesLoadTimeS` (A-57, Befund „unrealistisch“ des `logistik-reviewer`) |
| Neue Tests     | `tests/validation/empties-truck-load.test.ts` (6), `tests/validation/traffic-held.test.ts` (+2); Suite 75 Dateien, 602 Tests |

| Referenzfall                                                                 | Erwartet                                                          | Simuliert                                | Urteil    |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------- | --------- |
| V-24: Ausfall während des Wartens, Zuteilung während bzw. nach der Störung   | kein Abbruch; Weiterfahrt nach Reparatur; Wartebilanz exakt; FIFO | so; längste Wartephase ohne Halt 20,6 s  | bestanden |
| Erhaltung je Platz (beide Fälle)                                             | exakt                                                             | exakt                                    | bestanden |
| Beladezeit gesetzt (45 s bzw. 90 s)                                          | Standzeit 158,353 bzw. 203,353 s                                  | exakt (rel. < 10⁻⁹)                      | bestanden |
| Standardwert ohne Feld                                                       | Beladezeit = `unloadTimePerUnitS` des Docks, ohne beide 60 s      | exakt                                    | bestanden |
| Demo v1, Dreieck(35; 45; 70) s, 10 Rep.                                      | Mittel 50 s im KI, alle Ziehungen in [35; 70]                     | 50,14 [49,84; 50,44] s bei 3 203 Spielen | bestanden |
| Regression `0c04f44~1` mit Beladezeit = alte Abgabezeit 20 s (Rep. 0–2)      | gleiche Ereignisprotokolle                                        | alle 9 Hashes und Kennzahlen gleich      | bestanden |
| Übrige Validierungstests (Erhaltung, Reproduzierbarkeit, Kausalität, Little) | grün                                                              | grün                                     | bestanden |

**Hinweis H-1:** Ein Fahrzeug, das während des Wartens ausfällt, wird weder geborgen noch überholt; es belegt seine Kante (und eine während der Störung zugeteilte Kante) bis zur Reparatur. Das ist konservativ und rechnerisch konsistent, weicht aber von der Bergezeit nach A-40 ab; dokumentiert in A-58.

**Gesamturteil:** **bestanden**. Keine neuen Befunde.

## Prüflauf 13 – Zeitreihen und Stillstands-Pareto (US-301)

| Merkmal        | Angabe                                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Datum          | 2026-12-04                                                                                                                                                                                                                  |
| Geprüfter Code | `8a83f1c` (Branch `claude/m3-dashboard`); Regressionsvergleich gegen `52c3228` (vor US-301) in einem isolierten Worktree                                                                                                    |
| Gegenstand     | Vorrückbeobachter `Simulator.setAdvanceListener`, `SeriesRecorder`/`seriesInterval`, Zeitreihen und `stopsByStation` im `RunResult` (A-59, A-60)                                                                            |
| Neue Tests     | `tests/validation/series-exactness.test.ts` (Erstlauf 21, davon 3 rot wegen V-25; nach Nachlauf 35, alle grün); Suite vorher 80 Dateien, 633 Tests, alle bestanden; nach dem Nachlauf 81 Dateien, 671 Tests, alle bestanden |

| Referenzfall                                                                                                                                                                                             | Erwartet                                                                                                | Simuliert                                                                                                    | Urteil                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------- |
| (a) Regression `52c3228` → `8a83f1c`: 8 Szenarien, 31 Läufe (Demo v1 Seed 2026 Rep. 0–9 und Seed 7 Rep. 0–2, Demo v0, Referenzbasis, Demo v1 ohne Einschwingen, M/M/1, deterministisch, GLT-Minimalfall) | Log-Hash, Ereigniszahl, Kennzahlen, `RunResult` ohne neue Felder und Endzustand aller RNG-Ströme gleich | 31 von 31 identisch (≈ 0,62 Mio. Ereignisse)                                                                 | bestanden                  |
| (a) Aufteilung des Laufs auf beiden Commits (Einzelschritte, Zeitscheiben wie im Worker), je Szenario Rep. 0 und 1                                                                                       | wie Lauf in einem Stück                                                                                 | 30 von 30 identisch                                                                                          | bestanden                  |
| (a) Reproduzierbarkeit, verschiedene Seeds                                                                                                                                                               | gleicher Seed ⇒ gleiches Protokoll; anderer Seed ⇒ anderes Protokoll                                    | so (bestehende Tests grün)                                                                                   | bestanden                  |
| (b) Rasterwert = Zustand nach dem letzten Ereignis mit t ≤ g, alle Reihen (`wip:`, `slots:`, `storage:`, `empties:`), 5 Fälle                                                                            | exakt; Referenz eigene Zählung nach jedem Ereignis                                                      | 32 416 Werte exakt; 509 Rasterpunkte mit Ereignis genau auf g                                                | bestanden                  |
| (b) Raster 0, Δ, …, Ende; Ende auf bzw. neben dem Raster (6 h + 77 s)                                                                                                                                    | gleichabständig, Endpunkt einmal                                                                        | so                                                                                                           | bestanden                  |
| (b) Lauf in einem Stück, Einzelschritte, Worker-Zeitscheiben (Zielzeit zwischen Rasterpunkten), Halt auf jedem Rasterpunkt, Teilung an der Einschwinggrenze                                              | gleiche Reihen, gleicher Log-Hash                                                                       | 3 Fälle × 4 Aufteilungen identisch; Zwischenstand endet beim letzten Rasterpunkt vor der Zielzeit            | bestanden                  |
| (c) Regale: Rasterwert = Σ (Anfang + Zugang − Abgang − Anbruch) / Inhalt zum Rasterzeitpunkt; Erhaltung je Platz                                                                                         | exakt, ganzzahlig                                                                                       | exakt (Demo v1 6 h Rep. 0 und 1, Demo v0)                                                                    | bestanden                  |
| (d) Deterministische Linie: zeitgewichtetes WIP-Rastermittel                                                                                                                                             | = `wipMean` = 7 (rel. 10⁻⁹)                                                                             | 7                                                                                                            | bestanden                  |
| (d) Demo v1, 10 Rep.: Rastermittel − `wipMean`                                                                                                                                                           | 0 im KI                                                                                                 | 0 [0; 0] (WIP im Auswertungszeitraum konstant 7)                                                             | bestanden                  |
| (d) M/M/1 ρ = 0,8 (Raster 3 720 s), 10 Rep.                                                                                                                                                              | Differenz 0 im KI; L = 4 im KI                                                                          | `wipMean` 3,9506 [3,7973; 4,1038]; Rastermittel 3,9480 [3,7913; 4,1046]; Differenz −0,0026 [−0,0703; 0,0651] | bestanden                  |
| (e) Σ `stopsByStation` je Ursache = `stop*Min`, Anzahl = `stops*`; auch zu Zwischenzeitpunkten, 10 Rep.                                                                                                  | exakt (rel. 10⁻⁹)                                                                                       | exakt                                                                                                        | bestanden                  |
| (e) Reset am Ende der Einschwingphase (5 Rep.)                                                                                                                                                           | davor Einträge = Kennzahlen seit 0; danach leer, Kennzahlen 0                                           | so                                                                                                           | bestanden                  |
| (e) Station je Stillstand = angezeigte Station unmittelbar vor dem Stillstandsende (Demo v1 Rep. 0, 4; Personalmangel)                                                                                   | gleiche Zuordnung (Regel K1)                                                                            | Taktüberschreitung weicht ab: 24 von 1 666 Stillständen (0,3 von 31,8 min) in 10 Rep.                        | **nicht bestanden (V-25)** |

**Befund V-25 (gering):** Bei Taktüberschreitung mehrerer Stationen ordnet `stopCauseOf` in `src/sim/model/factory-model.ts` den Stillstand beim Weitertakten der letzten verspäteten Station in Linienreihenfolge zu (`late[late.length - 1]`), weil dann alle Stationen fertig sind. Der Snapshot zeigt bis kurz vor dem Ende die zuletzt fertige Station. Beispiel Demo v1 Rep. 0, t = 19 071 s: verspätet ST-060 und ST-070, ST-070 zuerst fertig, angezeigt ST-060, verbucht ST-070. Die Summen je Ursache stimmen, nur die Station im Pareto weicht ab, was A-60 („nach derselben Vorrangregel“) und dem Kommentar zu K1 widerspricht. Störung, Personalmangel und Fehlteil sind nicht betroffen, weil ihre Merkmale bis zum Weitertakten erhalten bleiben. Vorschlag: die zuletzt fertig gewordene verspätete Station merken und für die Verbuchung verwenden.

**Hinweise (kein Fehler):**

- H-2: Der Vertrag „der Beobachter plant keine Ereignisse“ wird nicht erzwungen. Ein späterer Beobachter, der `scheduleAt` aufruft, würde die Rückwirkungsfreiheit unbemerkt verletzen. Eine Sperre in `Simulator` während des Beobachteraufrufs würde das abfangen.
- H-3: Rasterabweichung. Bei konstantem WIP (Demo v1, synchrone Linie mit Taktfreigabe) ist das Rastermittel exakt. Bei schwankendem WIP ist es erwartungstreu, je Lauf aber ein Stichprobenwert (M/M/1: −3,1 % bis +3,6 % je Replikation). Das Dashboard mittelt ungewichtet über alle Rasterpunkte ab Einschwingende einschließlich des Endpunkts. Bei ≈ 540 Punkten ist das vernachlässigbar, entspricht aber A-59 (Kennwerte sind Rasterwerte).
- H-4: Der Endwert bei t = Laufende ist der Zustand nach `endOfRun`; gleichzeitige spätere Ereignisse sind wie bei den Kennzahlen nicht enthalten (halboffenes Intervall).

**Gesamturteil Erstlauf:** **nicht bestanden** (V-25, gering). Rückwirkungsfreiheit, Exaktheit der Rasterwerte, Erhaltung, Little und die Ursachensummen sind bestanden.

### Nachlauf: Korrektur V-25 und Bestand je Sachnummer (UI-Review K2)

Geprüft wurde `src/sim/model/factory-model.ts` im Stand von `8864d23` (vor dem Commit im Arbeitsbaum geprüft, inhaltsgleich). Gegenüber `8a83f1c` gibt es unter `src/sim` zwei Änderungen:

- V-25: `stopCauseOf(line, finishing)` bucht eine Taktüberschreitung auf die Station, deren Bearbeitungsende das Weitertakten auslöst.
- K2: neue Reihen `slot:<Regal>/<Sachnummer>` = `onHandPcs / qtyPerContainer` (LT-Äquivalente einschließlich Anbruch) und `RunResult.stockMin`.

Die Gegenprobe des Tests auf `8a83f1c` ergibt 13 rote Fälle; die Fehlzuordnung wird also erkannt.

| Referenzfall                                                                                                                               | Erwartet                                                                                   | Simuliert                                                                                   | Urteil    |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | --------- |
| V-25: Pareto ≙ Anzeige vor Stillstandsende, Demo v1 Rep. 0–9, Personalmangel Rep. 0 und 1, Demo v0 Rep. 0                                  | keine Abweichung                                                                           | 13 von 13 Läufen ohne Abweichung (Station, Ursache, Anzahl, Dauer < 10⁻⁶ rel.)              | bestanden |
| V-25, Randfall: Bei Taktüberschreitung liegt die auslösende Station nicht unter den verspäteten Stationen                                  | tritt nicht auf                                                                            | 0 Fälle in 13 Läufen; die Codeanalyse bestätigt das (siehe unten)                           | bestanden |
| Regression gegen `52c3228` und `8a83f1c` (31 Läufe + 30 Aufteilungsläufe wie im Erstlauf)                                                  | Log-Hash, Ereigniszahl, Kennzahlen, `RunResult` (ohne neue Felder), RNG-Endzustände gleich | 61 von 61 identisch                                                                         | bestanden |
| Ursachensummen aus `stopsByStation` gegen `8a83f1c`                                                                                        | unverändert, nur die Station ändert sich                                                   | 61 von 61 gleich; die Zuordnung je Station ändert sich in 23 von 31 Läufen                  | bestanden |
| `slot:` Rasterwert = Referenz nach dem letzten Ereignis mit t ≤ g (5 Fälle, je 13 Plätze)                                                  | exakt                                                                                      | exakt (zusammen mit den übrigen Reihen 65 787 Werte)                                        | bestanden |
| `slot:` Rasterwert × `qtyPerContainer` = `onHandPcs` zum Rasterzeitpunkt                                                                   | exakt                                                                                      | 33 371 von 33 371 Produkten bitgleich                                                       | bestanden |
| `stockMin` = Minimum von `onHandPcs` nach jedem Ereignis ab Einschwingende (Demo v1 Rep. 0 und 1, ohne Einschwingen, Demo v0; alle Plätze) | exakt, wird angenommen                                                                     | exakt; Bestandszähler nach jedem Ereignis gleich dem Platzbestand (0 veraltete Werte)       | bestanden |
| `stockMin` ≤ min(Rasterwert × Inhalt) im Auswertungszeitraum                                                                               | ≤                                                                                          | erfüllt; echt kleiner bei 27 von 65 Platz-Fall-Paaren (Minimum zwischen zwei Rasterpunkten) | bestanden |

**Randfall V-25:** `trySyncTransfer` wird nur aus `onProcessEnd` aufgerufen. Bei stehender Linie waren alle nicht verspäteten Stationen zum Taktende bereits `done` oder `empty` und können kein Bearbeitungsende mehr auslösen. `lateStations` bleibt bis zum Weitertakten unverändert, auch beim Reset am Ende der Einschwingphase. Die auslösende Station ist deshalb stets eine verspätete Station. Der Rückfall `late[late.length - 1]` ist nicht erreichbar und nur noch eine Absicherung. Enden zwei verspätete Stationen zur selben Zeit, gilt die in der Ereignisreihenfolge zweite als Verursacher. Sie ist zugleich die nach dem ersten Ereignis angezeigte Station.

**Hinweis H-5:** `stockMin` ist das exakte Minimum. Die `slot:`-Reihen sind Rasterwerte. In der Tabelle des Dashboards kann deshalb das Minimum der Reihe größer sein als `stockMin`; im Demo kommt das an 2 bis 9 von 13 Plätzen vor. Das deckt sich mit A-59. Eine Beschriftung, die beide Größen unterscheidet, ist empfehlenswert.

**Gesamturteil nach Nachlauf:** **bestanden**. V-25 ist behoben und bestätigt. Die Erweiterung K2 ist rückwirkungsfrei und exakt.

## Prüflauf 14 – Leerzeit je Regalplatz und Planverbrauch (US-301, A-61)

| Merkmal        | Angabe                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Datum          | 2026-12-04                                                                                                                                                                                                                                                                                                                                                                                    |
| Geprüfter Code | `b68ad03` (Branch `claude/m3-dashboard`). Unter `src/sim` und `src/domain` ist der Stand gleich dem zur Prüfung übergebenen Arbeitsbaum. Regressionsvergleich gegen `5de8c32` in einem isolierten Abzug                                                                                                                                                                                       |
| Gegenstand     | `recordStock`, `emptyStats` und `RunResult.stockEmptyS` in `src/sim/model/factory-model.ts`; `slotPlanning` in `src/domain/planning/slot-planning.ts` (Gegenprüfung gegen die Simulation)                                                                                                                                                                                                     |
| Neue Tests     | `tests/validation/stock-empty-planning.test.ts` (18 Tests, alle grün). Suite vorher 82 Dateien und 672 Tests, nachher 83 Dateien und 690 Tests, alle bestanden. Geprüft auf einem Abzug von `b68ad03` mit der neuen Testdatei, Format, Lint und Typprüfung fehlerfrei. Nachkontrolle auf `84caa07` (`src/sim` und `src/domain` unverändert): 83 Dateien, 693 Tests, alle Prüfungen fehlerfrei |

| Referenzfall                                                                                                                                                                                                                                              | Erwartet                                                                                                                                    | Simuliert (95-%-KI)                                                                                                                                        | Urteil    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| (1) Regression `5de8c32` → `b68ad03`: 40 Läufe. Demo v1 Seed 2026 Rep. 0–9, Seed 7 Rep. 0–2, Demo v0 (S-1), Referenzbasis, Demo v1 ohne Einschwingen, M/M/1, deterministisch, GLT-Minimalfall; davon 15 aufgeteilt (Einzelschritte, Zeitscheiben)         | Log-Hash, Ereigniszahl, Kennzahlen, `RunResult` ohne `stockEmptyS` (mit `stockMean`, `stockMin`, Reihen, Pareto) und RNG-Endzustände gleich | 40 von 40 identisch (≈ 0,80 Mio. Ereignisse). Die aufgeteilten Läufe sind gleich dem Lauf in einem Stück                                                   | bestanden |
| (1) `stockMean` und `stockMin` nach dem Umbau, eigene Zählung nach jedem Ereignis (7 Fälle, 334 Platz-Fall-Paare)                                                                                                                                         | `stockMean` rel. 10⁻⁹, `stockMin` exakt                                                                                                     | erfüllt                                                                                                                                                    | bestanden |
| (2) `stockEmptyS` = Σ Dauer der Intervalle mit `onHandPcs` ≤ 0 in [W, Ende): Demo v1 Rep. 0 und 6, Demo v0 (S-1), Demo v1 ohne Einschwingen, Platz ab t = 0 leer (W = 0), Platz über das Einschwingende leer (W = 1 s), Schraubenkreis LR-020 mit 1 Karte | rel. 10⁻⁹                                                                                                                                   | 334 von 334 bitgleich. Leerzeit Airbag LL (LR-040/81-5001-L) z. B. 9 124,8 s (v1 Rep. 0), 13 345,9 s (S-1), 2 149,8 s (W = 0)                              | bestanden |
| (2) Zwischenstände vor W (ohne Rücksetzung, ab 0), kurz nach W und zur Laufmitte                                                                                                                                                                          | wie Referenz bis `now`                                                                                                                      | 900 Werte, max. rel. Abweichung 0                                                                                                                          | bestanden |
| (2) `stockEmptyS` > 0 ⇔ `stockMin` = 0                                                                                                                                                                                                                    | gilt bis auf Leerstände der Dauer 0                                                                                                         | ausnahmslos erfüllt in 334 Paaren; Grenzfälle der Dauer 0 treten in den vollständigen Läufen nicht auf, der Zwischenstandsfall ist gezielt geprüft (s. u.) | bestanden |
| (3) `slotPlanning` gegen eigene Herleitung aus Stückliste, Mix und Takt (Demo v1, Demo v0); Platzmenge = Verbauorte mit Verbrauch in der Simulation; T_Z = Fahrplantakt, WBZ = 2 · T_Z                                                                    | rel. 10⁻⁹, gleiche Platzmenge                                                                                                               | erfüllt (22 bzw. 28 Plätze; Demo v0 hat keine JIS-Versorgung, JIS-010 ist dort eine unbegrenzte Bereitstellfläche)                                         | bestanden |
| (3) Demo v1, 10 Rep.: Ist ÷ Plan = Taktausnutzung N · Takt ÷ B × Mixfaktor (je Lauf exakt)                                                                                                                                                                | Taktausnutzung = 1 − `stopShare` bis auf einen angebrochenen Takt                                                                           | N · Takt ÷ B 0,8504 [0,8416; 0,8592]; 1 − `stopShare` 0,8505 [0,8415; 0,8595]; \|N · Takt − R\| ≤ 72 s in allen Läufen                                     | bestanden |
| (3) Mixunabhängige Plätze (alle Varianten gleiche Menge, 7 Plätze)                                                                                                                                                                                        | Mixfaktor = 1 (rel. 10⁻⁹), Verbrauch = N · Menge exakt                                                                                      | erfüllt; Ist ÷ Plan = Taktausnutzung 0,8504 [0,8416; 0,8592]                                                                                               | bestanden |
| (3) Mixabhängige Plätze (15 Plätze)                                                                                                                                                                                                                       | Mixfaktor 1 im KI                                                                                                                           | alle 15 im KI, z. B. 81-5001-L 1,0036 [0,9959; 1,0113]; 81-5001-R 0,9676 [0,8981; 1,0371]; 81-6103 1,0173 [0,9545; 1,0802]                                 | bestanden |
| (3) Routenzug: Abfahrten im Auswertungszeitraum gegen B ÷ T_Z = 1 350 min ÷ 30 min = 45                                                                                                                                                                   | ± 1                                                                                                                                         | 44 bis 46                                                                                                                                                  | bestanden |

**Quantitative Begründung zu (3):** Der Planverbrauch setzt eine volle Taktausnutzung voraus. In Demo v1 beträgt die Betriebszeit B = 1 440 − 6 · 15 = 1 350 min je Replikation. Davon steht das Band im Mittel 201 min (14,9 %), die Linie läuft also R ≈ 1 148 min. Die Taktausnutzung N · Takt ÷ B weicht von R ÷ B höchstens um einen angebrochenen Takt ab (72 s ÷ 81 000 s ≈ 0,09 %). Damit liegt der Ist-Verbrauch aller Plätze im Mittel um den Faktor 0,850 unter dem Plan. Bei mixunabhängigen Plätzen erklärt der Bandstillstand die Abweichung vollständig. Bei mixabhängigen Plätzen kommt der Mixfaktor hinzu. Seine Streuung je Lauf ist σ = √(Σ pᵥ qᵥ² − q̄²) ÷ (q̄ √N) mit N ≈ 957. Sie beträgt 0,011 für LL-Teile (90 %), 0,097 für RL-Teile (10 %) und 0,021 bis 0,065 für die Kabelsätze. Die beobachteten Standardabweichungen über 10 Replikationen stimmen damit überein (0,011 bzw. 0,097). Die Reichweite aus dem Planverbrauch ist deshalb in Demo v1 im Mittel um den Faktor 1 ÷ 0,85 ≈ 1,18 konservativ, für RL-Teile je Tag bis etwa ± 20 % (2σ) zusätzlich.

**Grenzfälle der Dauer 0 (`stockMin` = 0, `stockEmptyS` = 0):**

- Ein Platz wird zum Zeitpunkt t leer und durch ein späteres Ereignis derselben Zeit t wieder befüllt. Beispiel: Entnahme und Routenzughalt zur gleichen Sekunde.
- Ein Platz ist beim Einschwingende leer und wird durch ein Ereignis mit t = W befüllt. Das Ereignis `warmUpEnd` hat Vorrang −10; die Rücksetzung übernimmt den Wert 0 in `stockMin`.
- Zwischenstand (Worker, `results()` während des Laufs) unmittelbar nach dem Ereignis, das den Platz leert. Geprüft in Demo v0 (S-1): `stockMin` = 0 und `stockEmptyS` = 0 beim ersten Leerlaufen nach W.

Das Ereignis `endOfRun` hat Vorrang vor gleichzeitigen Ereignissen. Ein Leerlaufen genau zum Laufende ist deshalb nicht möglich. Die umgekehrte Richtung (`stockEmptyS` > 0 bei `stockMin` > 0) ist ausgeschlossen, weil jede Zeitspanne mit Indikator 1 einen Bestandswert ≤ 0 voraussetzt. `stockMin` < 0 kommt nicht vor, weil `consume` eine Entnahme über den Bestand ablehnt. Unbegrenzte Plätze (Demo v0: BF- und JIS-Plätze) haben einen konstanten Bestand und die Leerzeit 0.

**Befund V-26 (gering, Gültigkeit der Kennzahl, kein Rechenfehler):** `stockEmptyS` und die Stufe „leer“ (`reachLevel`) erfassen nur `onHandPcs` ≤ 0. Eine Station wartet aber schon auf Fehlteil, wenn der Restbestand kleiner ist als der Bedarf je Einheit, weil `consume` keine Teilentnahme zulässt. Das ist möglich, wenn die Füllmenge kein Vielfaches des Bedarfs ist. Im Demo betrifft das LR-020/07-0812: 500 Stück je KLT, 6 Stück je Einheit, Rest 2. Mit nur einer Karte stand ST-020 im Fall „Schraubenkreis LR-020 mit 1 Karte“ 25 741 s auf Fehlteil bei 2 Stück am Platz. Ausgewiesen wurden dabei eine Leerzeit von 0 s und die Stufe „kritisch“ statt „leer“. Mit Standardparametern tritt das nicht auf (Demo v1 und v0, je 10 Rep.: 0 s). Betroffen sind `src/sim/model/factory-model.ts` (`recordStock`, Indikator) und `src/domain/planning/slot-planning.ts` (`reachLevel`). Vorschlag: den Indikator als „verfügbar < größter Bedarf je Einheit am Platz“ definieren oder die Grenze in A-61 dokumentieren.

**Hinweise (kein Fehler):**

- H-6: `slotPlanning` rechnet auch bei asynchronen Linien mit Freigabe `arrival` mit 60 ÷ `taktTimeS`. Bei einem mittleren Ankunftsabstand ≠ Takt weicht der Planverbrauch dann von der Einlastung ab. Für Plätze ohne Kanban-Regelkreis (GLT-Bereitstellflächen) ist T_Z ein Ersatzwert (kleinster Routenzyklus). Das betrifft das Demo nicht: Die Linie ist synchron, und GLT-Plätze werden laut A-61 nicht dargestellt.
- H-7: `stockEmptyS` umfasst alle Plätze, auch Lager und Supermarkt. In Demo v1 Rep. 0 ist zum Beispiel STO-1/07-0950 10 737 s leer und STO-1/81-5001-R 2 944 s, ohne dass an der Linie ein Fehlteil entsteht. Das ist kein Rechenfehler. Der Wert kann aber für das Logistik-Review von Interesse sein.
- H-8: Demo v0 enthält bereits den S-1-Zustand (Airbag LL mit 10 Karten). Die Fälle „Demo v0“ und „S-1“ der Regression sind deshalb identisch.

**Gesamturteil:** **bestanden**. Der Umbau ist rückwirkungsfrei, `stockEmptyS` ist exakt, und `slotPlanning` ist gegen die Simulation plausibel. Die Abweichung Ist ÷ Plan ist quantitativ durch Bandstillstand und Mixstreuung erklärt. Befund V-26 (gering) betrifft die fachliche Definition der Kennzahl, nicht die Rechnung, und bleibt offen.

### Nachlauf: Korrektur V-26

Geprüft wurde `3e0c478`, zunächst als Arbeitsbaum auf `84caa07`, nach dem Commit inhaltsgleich. Gegenüber `84caa07` gibt es zwei Änderungen:

- `src/sim/model/factory-model.ts`: Neue Map `slotMaxNeed` mit dem größten Bedarf je Einheit je Platz. Der Wert ist das Maximum über die Varianten, wie bei `needs` je Station und Variante aggregiert; ohne Bedarf gilt 1. Der Leerindikator in `recordStock` lautet jetzt `onHandPcs < slotMaxNeed`. Nach dem Aufbau der Linien wird der Indikator für alle Plätze einmal bei t = 0 neu gesetzt.
- `src/domain/planning/slot-planning.ts`: Neues Feld `maxQtyPerUnit`. `reachLevel` liefert „leer“, wenn der Bestand kleiner als `maxQtyPerUnit` ist.

Die Referenzzählung in `tests/validation/stock-empty-planning.test.ts` folgt der neuen Definition. Den Bedarf je Platz leitet der Test unabhängig aus der Stückliste ab. Neu sind zwei Prüfungen: Fehlteilzeit der Station ⊆ Leerzeit des Platzes (alle Fälle) und ein eigener Test V-26. Die Datei umfasst jetzt 19 Tests. Gegenprobe der angepassten Datei auf `84caa07`: 4 von 19 Tests rot. Zwei davon sind die beiden Schraubenfälle, weil die Fehlteilzeit nicht in der Leerzeit liegt. Die anderen beiden sind die `slotPlanning`-Abgleiche, weil `maxQtyPerUnit` und `slotMaxNeed` dort fehlen. Der Befund wird also erkannt.

| Referenzfall                                                                                                                        | Erwartet                                                                                 | Simuliert                                                                                       | Urteil    |
| ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------- |
| Regression `84caa07` → `3e0c478`: dieselben 40 Läufe wie oben (davon 15 aufgeteilt)                                                 | Log-Hash, Ereigniszahl, Kennzahlen, übrige `RunResult`-Felder und RNG-Endzustände gleich | 40 von 40 identisch (≈ 0,80 Mio. Ereignisse)                                                    | bestanden |
| `stockEmptyS` in denselben 40 Läufen, darunter Demo v1 Seed 2026 Rep. 0–9 und Seed 7 Rep. 0–2 sowie Demo v0                         | unverändert, solange kein Platz einen Rest > 0 unter dem Bedarf hat                      | 40 von 40 bitgleich                                                                             | bestanden |
| `stockEmptyS` = Σ Dauer mit `onHandPcs` < größter Bedarf je Einheit in [W, Ende), 7 Fälle, 334 Platz-Fall-Paare, 900 Zwischenstände | rel. 10⁻⁹                                                                                | 334 von 334 bitgleich, Zwischenstände Abweichung 0                                              | bestanden |
| `stockEmptyS` > 0 ⇔ `stockMin` < Bedarf                                                                                             | gilt bis auf Leerstände der Dauer 0                                                      | ausnahmslos erfüllt; keine Grenzfälle der Dauer 0 in den vollständigen Läufen                   | bestanden |
| Fehlteilzeit jeder Station für eine Sachnummer liegt in der Leerzeit des Platzes (alle Plätze, alle 7 Fälle)                        | Fehlteilzeit bei „nicht leer“ = 0                                                        | 0 s in allen Fällen; z. B. Airbag LL in Demo v1 Rep. 0: Fehlteil 6 456,2 s ⊂ Leerzeit 9 124,8 s | bestanden |
| V-26, Schraubenkreis LR-020 mit 1 Karte (500 Stück je KLT, 6 je Einheit)                                                            | Fehlteilzeit ST-020 ⊆ Leerzeit; `stockMin` = 2 < 6                                       | Fehlteil 25 741,4 s, Leerzeit 25 813,4 s (vorher 0 s), Minimum 2 Stück                          | bestanden |
| `maxQtyPerUnit` (`slotPlanning`) = eigene Herleitung = `slotMaxNeed` im Modell (Demo v1, Demo v0)                                   | gleich                                                                                   | gleich (z. B. LR-010/07-0950: 20, LR-020/07-0812: 6, Variantenteile: 1)                         | bestanden |
| Vollständige Suite auf `3e0c478` mit der angepassten Testdatei                                                                      | grün, Format, Lint und Typprüfung fehlerfrei                                             | 83 Dateien, 694 Tests, alle bestanden                                                           | bestanden |

Die Leerzeit liegt im Schraubenfall 72 s über der Fehlteilzeit. Das ist erwartet: Der Platz ist bereits nicht lieferfähig, bevor die nächste Einheit die Station erreicht.

**Hinweise (kein Fehler):**

- H-9: Der Indikator nutzt den größten Bedarf über alle Varianten. Brauchen Varianten am selben Platz unterschiedliche Mengen größer 0, gilt der Platz schon als leer, wenn der Rest noch für die kleinere Menge reicht. Die Kennzahl ist dann konservativ. Im Demo kommt das nicht vor: Gleichteile haben je Station eine feste Menge, Variantenteile den Bedarf 1.
- H-10: Unbegrenzte Plätze sind ebenfalls nach `onHandPcs` < Bedarf bewertet, obwohl `availablePcs` dort unendlich ist. Ein unbegrenzter Platz mit Anfangsbestand unter dem Bedarf würde dauerhaft als leer gelten. In Demo v0 liegt der Bestand der unbegrenzten Plätze mit mindestens 10 Stück über dem Bedarf von 1. Die Regel betraf schon die Fassung `≤ 0`.

**Gesamturteil nach Nachlauf:** **bestanden**. V-26 ist behoben und bestätigt. Die Korrektur ist rückwirkungsfrei: Bei Standardparametern ändert sich auch `stockEmptyS` nicht.

## Offene Befunde nach Prüflauf 14

| Nr.  | Schwere | Gegenstand                                                                                                                                                  | Status                                                     |
| ---- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| V-9  | gering  | Zähler für Karten- und Ladungsträgerzustände sowie Pufferkennzahlen sind nicht öffentlich ausgegeben; die Validierungstests lesen interne Felder nur lesend | offen; Little für Puffer und Supermarkt ungeprüft          |
| V-23 | gering  | Torfreigabe bei Leergut-Rückverladung 20 s zu früh                                                                                                          | behoben in `e212973`, bestätigt in Prüflauf 10             |
| V-24 | hoch    | Geplanter Fahrzeugausfall während einer Wartephase brach den Lauf ab                                                                                        | behoben in `0c04f44`, bestätigt in Prüflauf 12             |
| V-25 | gering  | Stillstands-Pareto: Taktüberschreitung mehrerer Stationen wird der letzten verspäteten Station in Linienreihenfolge statt der zuletzt fertigen zugeordnet   | behoben in `8864d23`, bestätigt im Nachlauf zu Prüflauf 13 |
| V-26 | gering  | Leerzeit `stockEmptyS` und Stufe „leer“ erfassten keinen Fehlteil bei Restbestand > 0 und < Bedarf je Einheit                                               | behoben in `3e0c478`, bestätigt im Nachlauf zu Prüflauf 14 |
