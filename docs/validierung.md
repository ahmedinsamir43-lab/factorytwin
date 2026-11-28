# FactoryTwin – Verifikation und Validierung

Stand: Prüflauf 5 (2026-11-28, Commit `01ea64e`); die Dokumentation wurde zum Commit `feecf43` formal geprüft, Ergebnisse unverändert.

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
