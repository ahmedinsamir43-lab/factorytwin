# FactoryTwin – Projektplan und Projektstand

Stand: 2026-12-05 · Branch `claude/m6-abschluss` (auf Basis von `main`) · PRs #2 bis #8 vom Autor zusammengeführt · Live-Demo: <https://ahmedinsamir43-lab.github.io/factorytwin/>

Dieses Dokument führt alle noch offenen Aufgaben bis zum Projektende. Es wird bei jedem abgeschlossenen
Arbeitsschritt aktualisiert. Erledigte Punkte bleiben abgehakt stehen, damit der Verlauf nachvollziehbar
ist. Grundlage sind `docs/backlog.md` (User Stories, Aufwände) und die Arbeitsregeln in `CLAUDE.md`.

## 1 Gesamtstand

| Meilenstein | Inhalt                                                                           | Stand                | Fortschritt |
| ----------- | -------------------------------------------------------------------------------- | -------------------- | ----------- |
| M0          | Architektur, Datenmodell, Backlog                                                | abgeschlossen        | 100 %       |
| M1          | Simulationskern, Linie, Kanban/Routenzug, Editor, Kennzahlen                     | abgeschlossen        | 100 %       |
| M2          | Fördermittel, Lager, Wareneingang, Störungen, Schichten, Personal, JIS, FTS      | abgeschlossen        | 100 %       |
| M3          | Dashboard, Replikationen, Szenariovergleich, Heatmap, Von-Nach-Matrix, Isometrie | abgeschlossen        | 100 %       |
| M4          | Missionen, Budget, Spielmechanik, Datenimport                                    | abgeschlossen        | 100 %       |
| M5          | README, Validierungsbericht, finales Demo, Deployment                            | abgeschlossen        | 100 %       |
| M6          | Abschlussarbeiten: Live-Link, Anzeige zu H-39, Lieferabruf (US-405)              | zusammengeführt (#9) | 100 %       |
| **Gesamt**  |                                                                                  |                      | **≈ 100 %** |

**Restaufwand:** Alle Stories des Backlogs oberhalb der Schnittlinie sind umgesetzt und zusammengeführt, einschließlich der Abschlussarbeiten M6 (#9) und ihrer Nacharbeiten (#10). Es verbleiben nur Entscheidungen des Autors (Abschnitt 6).

**Nächster Schritt:** offene Entscheidungen des Autors in Abschnitt 6 (Text zur Person im README); Erweiterungen unterhalb der Schnittlinie nur auf ausdrücklichen Auftrag.

## 2 M2 – Abschluss (100 %, zusammengeführt)

Umgesetzt und gepusht (alle Tests grün):

- [x] US-201 Wareneingang, Lager, Tore · US-202 Stapler · US-203 Bestellpunktverfahren
- [x] US-204 Segmentreservierung, Deadlock-Erkennung
- [x] US-205 Störungen nach MTBF/MTTR
- [x] US-206 Schichtmodell · US-211 Personal je Schicht und Rolle
- [x] US-207 Wegbreitenprüfung nach ASR A1.8, Erreichbarkeit je Fahrzeugart
- [x] US-208 JIS Kabelsatz (Should, Rang 1)
- [x] US-213 A\*-Umplanung bei Deadlock (Should, Rang 2)
- [x] US-212 FTS als Fördermittel (Should, Rang 3)
- [x] US-209 Geplante Störereignisse (Should, Rang 4)
- [x] US-210 Leergut bis Warenausgang (Should, Rang 11)
- [x] Logistik-Review Durchläufe 1–5 eingearbeitet (Gesamturteil Demo v1: „mit Einschränkungen realitätsnah“)
- [x] Validator-Prüfläufe 6–8 eingearbeitet (Befunde V-10 bis V-22 behoben)
- [x] UI-Review: Befunde K1, H1–H5 behoben

Offen:

- [x] Prüflauf 9 `sim-validator` ausgewertet: alle Punkte bestanden außer V-23
- [x] V-23 behoben (`e212973`): Torfreigabe erst nach der letzten Leergut-Abgabe; Validierungstest aktiviert
- [x] Hinweise aus Prüflauf 9 umgesetzt (`e212973`): Fehlermeldung je Auftragsart, Schemaregeln für den Transportpool
- [x] UI-Nachprüfung `ui-reviewer` ausgewertet: K1, H3, H5 behoben; H1, H2 weitgehend; neue Befunde:
- [x] K-neu-1 behoben (`e212973`): Durchlaufzeit misst seit US-208 den JIS-Vorlauf mit (Demo 172,7 min statt ≈ 10 min, Little-Abweichung −1 558 %); Einsteuerzeitpunkt als Bezug einführen, Little-Kachel bei > 5 % Abweichung als Warnung; danach `sim-validator`
- [x] H-neu-1 behoben (`ac2e06a`): Verklemmungs-Banner nur für ungelöste Verklemmungen, aufgelöste als Info; Zeit im Kalenderformat
- [x] H-neu-2 behoben (`ac2e06a`): Zeitleiste verbreitern, Marken als fokussierbare Schaltflächen mit Liste der Ereignisse, Symbol mit ausreichendem Kontrast, vergangene Marken abgedimmt
- [x] H-neu-3 behoben (`ac2e06a`): „Auslastung Stapler“ enthält die FTS; getrennte Kennzahlen Stapler und FTS anzeigen
- Mittel/Niedrig für den PR: FTS nur über Farbe unterscheidbar, Halos bei Pause zu dominant, zwei Zeitformate, EN-Legende „1 LU“ vs. Zeichenfläche „1 LE“, doppelte Legendenzeile, Restarbeit-Hinweis nach Reparatur, Banner verdeckt DOCK-1; aus Durchlauf 1 offen: M1–M8, N2–N4
- [x] Prüflauf 10 `sim-validator`: **bestanden** (V-23, K-neu-1, H-neu-1, H-neu-3 bestätigt)
- [x] UI-Nachprüfung 3: K-neu-1, H-neu-1, H-neu-3 behoben; neue Regression H-1 (Zeitleiste ragte aus dem Fenster) und M-1 bis M-4 behoben (`efe1876`)
- [x] Leergut-Stapelfaktor `dock.emptiesPerTrip` (A-57): LKW-Standzeit 64 statt 84 min; Wartezeit im Wegenetz ohne Pausen (A-58)
- [x] Prüflauf 11 (V-24 gefunden) und Prüflauf 12: **bestanden**; Logistik-Review Durchlauf 6: „mit Einschränkungen realitätsnah“ (Beladezeit im Auflieger korrigiert); UI-Nachprüfung 4: keine kritischen oder hohen Befunde
- [x] `docs/validierung.md` um Prüfläufe 6–12 ergänzt
- [x] `docs/datenmodell.md` mit dem Schema abgeglichen
- [x] `docs-writer` für M2: README, Annahmen A-53 bis A-58, Validierungsbericht, ADR 0011–0014, CHANGELOG
- [x] `npm run check` vollständig grün (75 Dateien, 602 Tests)
- [x] Pull Request M2 erstellt: [PR #3](https://github.com/ahmedinsamir43-lab/factorytwin/pull/3) (gestapelt auf PR #2) – Merge durch den Autor

Für den PR vorgemerkte grenzwertige Punkte (Logistik-Review Durchläufe 5 und 6): LKW-Standzeit ≈ 73 min über
30–60 min (A-57, Auflieger-Pendel als Hebel), Staplerauslastung ≈ 79 % ohne Batteriewechsel und Verteilzeiten
(effektiv ≈ 84–89 %), Leergutplatz EMP-1 in Spitzen 58 LT bei 50 LT Kapazität auf 36 m² (A-36), gestörtes
wartendes Fahrzeug behält seinen Platz in der Warteschlange (A-58), gemeinsame Logistikpause (A-09/A-42),
LKW-Fenster auf Pausen (A-49), Zuschläge nach Starttag (A-43), Personalkennzahlen nicht übertragbar (A-12),
KLT-Leergut ohne Rückverladung (A-24), JIS ohne Losbildung und Notfallbestand (A-47), Gehweg G-LINIE im
Arbeitsbereich (A-50), Abruf ohne Vorlauf (A-31), Meldeverzug Linie, Lagergangkapazität, Leistungsreserve der
Vormontage (A-25).

## 3 M3 – Dashboard, Szenariovergleich, Heatmap, Von-Nach-Matrix, isometrische Ansicht

Neuer Branch auf Basis des M2-Stands. Reihenfolge nach Backlog; US-310 (Farbschema) zuerst, damit alle Diagramme beide Schemata unterstützen.

| Story  | Inhalt                                                                                      | Prio                     | h   | Stand                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------- | ------------------------ | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| US-310 | Farbschema hell/dunkel: Umschalter System/Hell/Dunkel, Zeichenfläche und Diagramme          | Must (Wunsch 2026-12-04) | 2   | erledigt (`52c3228`), UI-Review: H-310-1 behoben                                                                                                           |
| US-301 | Kennzahlen-Dashboard (ECharts): Verläufe, Zustandsanteile, Pareto, Reichweite je Sachnummer | Must                     | 4   | erledigt (`ed1b95c`); Prüflauf 13 und 14 bestanden (V-25, V-26 behoben); UI-Review K/H behoben; Logistik: realitätsnah mit Einschränkungen                 |
| US-302 | Replikationen mit Einschwingphase, Worker-Pool, KI je Kennzahl                              | Must                     | 3   | erledigt (`1cc51f8`); Prüflauf 15 mit Nachlauf bestanden (V-27 behoben); UI-Review K1/H1/H2 und Mittel behoben; Logistik: realitätsnah mit Einschränkungen |
| US-303 | Szenariovergleich zweier Varianten mit CRN, Differenz-KI                                    | Must                     | 4   | erledigt (`28e0ace`); Prüflauf 16 bestanden; UI-Review K1/H1/H2/H-neu behoben; Logistik: realitätsnah mit Einschränkungen (A-63, A-64)                     |
| US-304 | Heatmap Verkehrsdichte, Spaghetti-Diagramm, Wartezeiten                                     | Must                     | 3   | erledigt (`7626fd9`, `d8272b1`, `6598b8b`, A-65); Prüflauf 17 bestanden, UI-Nachprüfung ohne Kritisch/Hoch                                                 |
| US-305 | Von-Nach-Matrix in LT und LT·m                                                              | Must                     | 2   | erledigt (`40a1209`, `6598b8b`, A-66); Prüflauf 18 bestanden, Logistik-Befund „unrealistisch“ (LT statt TE) behoben, UI-Nachprüfung läuft                  |
| US-306 | CSV-Export der Kennzahlen                                                                   | Must                     | 1   | erledigt (`617429b`, `7ae647e`, A-67); UI-Befunde H1/H2 behoben, Nachprüfung läuft                                                                         |
| US-309 | Isometrische Ansicht (Umschalter Draufsicht/Isometrie)                                      | Must                     | 5   | erledigt (`ac14697`, `f76cb97`, `ba8b0f7`, ADR-0016, A-68); UI-Review und Nachprüfung: Hoch behoben, Rest in ADR-0016 dokumentiert                         |
| US-307 | Einschwingphase grafisch bestimmen (Welch)                                                  | Should (Rang 5)          | 1   | erledigt (`b58189b`, `2c94203`, A-69); Prüflauf 20/20a bestanden (V-29 behoben); UI-Review K1/H1–H3 behoben                                                |
| US-308 | Sankey-Diagramm der Mengenströme                                                            | Should (Rang 6)          | 1   | erledigt (`5f75264`, `f4cba1d`, A-70); Summen identisch mit der Matrix (Tests); UI- und Logistik-Review eingearbeitet                                      |

Je Story: Tests, `sim-validator` bei Änderungen unter `src/sim/`, `ui-reviewer` bei Änderungen unter
`src/ui/`; am Ende `docs-writer` und Pull Request. Aus M2 übernommen: offene UI-Punkte mittlerer Stufe
(Etiketten-Layer, Farbkollisionen, Gruppierung der Kennzahlen, Kennzeichnung der Personalkosten im Dashboard).

## 4 M4 – Gamification, Missionen, Datenimport

| Story  | Inhalt                                                              | Prio            | h   | Stand          |
| ------ | ------------------------------------------------------------------- | --------------- | --- | -------------- |
| US-402 | Missionen mit Zielen, Restriktionen, Budget und Score (3 Missionen) | Must            | 5   | erledigt       |
| US-404 | Import von Teilestamm und Bedarfen (CSV/JSON)                       | Should (Rang 7) | 3   | erledigt       |
| US-406 | Geführte Einführung in 5 Schritten                                  | Should (Rang 8) | 2   | erledigt       |
| US-403 | Störereignisse in Missionen                                         | Should (Rang 9) | 1   | erledigt       |
| US-405 | Vereinfachter Lieferabruf (VDA 4905)                                | Could           | 3   | in M6 erledigt |

Planungshebel, Kostensätze für Investition und Betrieb sowie die Zielprüfung sind als Annahmen
A-71 bis A-73 hinterlegt und vom `logistik-reviewer` geprüft (Score A-74, Missionen A-75 und A-78,
Import A-76, Einführung A-77). Vier Missionen (Fehlteile, Logistikkosten, Bestand am Verbauort,
Routenzugausfall) mit gepaartem Zielnachweis über CRN. US-405 (Could) war zugunsten von M5
zurückgestellt und ist in M6 ohne Lieferantenmodell umgesetzt (ADR-0019, A-80); ursprüngliche Begründung: Der Lieferabruf nach VDA 4905 setzt ein Lieferantenmodell mit Abrufhorizont voraus,
das über den Wareneingang hinaus bisher fehlt; der Aufwand steht in keinem Verhältnis zum Restumfang.

## 5 M5 – Dokumentation, Demo, Portfolio

| Story  | Inhalt                                                 | Prio               | h   | Stand                             |
| ------ | ------------------------------------------------------ | ------------------ | --- | --------------------------------- |
| US-501 | Zweisprachiges README                                  | Must               | 3   | erledigt (Autorenabschnitt offen) |
| US-502 | Validierungsbericht mit Datum und Commit-Hash          | Must               | 1   | erledigt (Prüflauf 21 bestanden)  |
| US-503 | Finales Demo-Szenario mit GIF (5-Minuten-Drehbuch)     | Must               | 3   | erledigt                          |
| US-504 | Englische Oberfläche mit konsistenter Fachterminologie | Should (Rang 10)   | 2   | erledigt                          |
| US-505 | Playwright-Smoke-Test                                  | Should ✂ (Rang 12) | 1   | erledigt                          |

Das Demo-Szenario bleibt unverändert das finale Szenario (keine Neukalibrierung der Einschwingphase),
weil die Missionen an seine Kennzahlen kalibriert sind (A-75). Das GIF entsteht reproduzierbar aus
`e2e/demo-recording.spec.ts`.

Zusätzlich vor der Veröffentlichung: die Angaben der Arbeitsliste „Offene Quellenprüfung“ am Ende von
`docs/modellannahmen.md` am Original verifizieren; GitHub Pages aktivieren; FPS auf realer Hardware messen.

Offene Punkte aus der Validierung: keine. V-9 ist seit Prüflauf 22 behoben (A-79), V-30 seit Prüflauf 23; die Hinweise H-39 bis H-42 sind erledigt (H-40 und H-41 in Prüflauf 24: Übertrag von Abrufmengen aus schichtfreier Zeit, Kennzahlen zum Lieferabruf).

## 5a M6 – Abschlussarbeiten

| Punkt                                                     | Prio  | Stand                                                                                                                     |
| --------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------- |
| Live-Demo-Link in README (DE/EN), Projektplan nachgeführt | –     | erledigt                                                                                                                  |
| H-39: Little-Abweichung der Puffer in der Oberfläche      | –     | erledigt (`358013b`, `f0f8856`); UI-Review H1/H2/M1–M6 behoben                                                            |
| US-405 Vereinfachter Lieferabruf (VDA 4905)               | Could | erledigt (`11e0675`, `b36c054`, ADR-0019, A-80); Prüflauf 23 bestanden (V-30 behoben); H-40, H-41 in Prüflauf 24 erledigt |
| `docs-writer` und Pull Request                            | –     | erledigt (Dokumentation nachgeführt); Pull Request offen, Merge durch den Autor                                           |

## 6 Entscheidungen und Mitwirkung des Auftraggebers

| Punkt                                                               | benötigt bis | Stand                                |
| ------------------------------------------------------------------- | ------------ | ------------------------------------ |
| Text zur Person im README (Standardtext, eigener Text, Platzhalter) | M5           | offen, derzeit Platzhalter           |
| Review und Merge der Pull Requests #2 bis #8                        | vor M6       | erledigt (2026-12-05)                |
| Review und Merge des Pull Requests M6                               | Projektende  | erledigt (2026-12-05, #9)            |
| GitHub Pages im Repository aktivieren                               | M5           | erledigt, Deployment aus `main` grün |
| Kürzung von Should-Stories bei Zeitknappheit                        | laufend      | keine Vorgabe, Backlog-Reihenfolge   |

## 7 Änderungsprotokoll

| Datum      | Änderung                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-29 | Plan angelegt; M2 alle Stories umgesetzt, Abschlussprüfungen laufen                                                                                                             |
| 2026-11-29 | Prüflauf 9 ausgewertet: ein geringer Befund (V-23) offen; neue Validierungstests gesichert                                                                                      |
| 2026-11-29 | UI-Nachprüfung ausgewertet: ein kritischer (K-neu-1) und drei hohe Befunde offen                                                                                                |
| 2026-12-04 | V-23, K-neu-1, H-neu-1 bis H-neu-3 behoben; 550 Tests grün; Nachprüfungen gestartet                                                                                             |
| 2026-12-04 | Prüflauf 12 bestanden; Pull Request M2 erstellt                                                                                                                                 |
| 2026-12-04 | Wunsch Dark Mode als US-310 an den Anfang von M3 aufgenommen                                                                                                                    |
| 2026-12-04 | PR #3 (M2) erstellt; M3 auf Branch `claude/m3-dashboard` begonnen                                                                                                               |
| 2026-12-04 | US-310 Farbschema abgeschlossen (UI-Review: H-310-1 und M-310-1 bis M-310-6 behoben)                                                                                            |
| 2026-12-04 | US-301 Dashboard umgesetzt (Zeitreihen A-59, Pareto A-60); Prüflauf 13 und UI-Review laufen                                                                                     |
| 2026-12-04 | US-301 abgeschlossen: Reichweitenkarte je Sachnummer (A-61), V-25 und V-26 behoben, Prüfläufe 13/14 bestanden                                                                   |
| 2026-12-04 | US-302 Replikationsversuch: Worker-Pool, KI je Kennzahl, Versuchskarte (A-62); V-27 behoben; Reviews eingearbeitet                                                              |
| 2026-12-04 | Prüflauf 10 bestanden; Doku M2 nachgeführt; Leergut-Stapelfaktor; 572 Tests grün                                                                                                |
| 2026-12-04 | US-303 Variantenvergleich abgeschlossen (A-63, A-64; Prüflauf 16 bestanden); US-304 Verkehrs-Heatmap umgesetzt (A-65)                                                           |
| 2026-12-04 | US-304 abgeschlossen (Prüflauf 17 bestanden, UI-Befunde H-1 bis H-3 behoben); US-305 Von-Nach-Matrix umgesetzt (A-66)                                                           |
| 2026-12-04 | US-305 nach Reviews überarbeitet (TE, Fahrten, gemeinsame Achse; Prüflauf 18 bestanden); US-306 CSV-Export (A-67)                                                               |
| 2026-12-04 | US-309 Isometrie abgeschlossen (ADR-0016, A-68); US-307 Welch-Verfahren mit Beständen der Kanban-Kreise (A-69, Prüflauf 20/20a)                                                 |
| 2026-12-04 | US-308 Sankey-Diagramm umgesetzt (A-70); Einschwingphase Demo (3,5 h) liegt vor dem Einschwingen des Supermarktbestands (≈ 4 h)                                                 |
| 2026-12-04 | M3 abgeschlossen: `docs-writer` (README, CHANGELOG, Modellannahmen, Validierung, ADR-Status), PR für M3 erstellt                                                                |
| 2026-12-04 | M4 abgeschlossen, PR #5 erstellt; M5 umgesetzt (US-501 bis US-505), Prüflauf 21 bestanden, PR M5 offen, Gesamtstand ≈ 100 %                                                     |
| 2026-12-04 | Nachtrag nach M5 (`claude/m6-feinschliff`): offene UI-Befunde aus M4 behoben; V-9 behoben (Prüflauf 22 bestanden, A-79); offen nur Hinweis H-39                                 |
| 2026-12-05 | PRs #2 bis #7 zusammengeführt, GitHub Pages aktiv; zwei instabile Tests (Leistungsschranke unter Coverage, ±0 im Welford-Test) mit PR #8 behoben; M6-Abschlussarbeiten begonnen |
| 2026-12-05 | M6 abgeschlossen: Live-Link, Anzeige zu H-39, US-405 (ADR-0019, A-80); Prüflauf 23 bestanden nach V-30, offen H-40, H-41; Pull Request M6 offen                                 |
| 2026-12-05 | PR #9 (M6) und #10 (Nacharbeiten) zusammengeführt; Abrufzeitpunkte im Lieferabruf mit Kalenderdatum; Backlog oberhalb der Schnittlinie vollständig                              |
| 2026-12-05 | H-40/H-41: Übertrag von Abrufmengen aus schichtfreier Zeit und Kennzahlen zum Lieferabruf; Prüflauf 24 bestanden, Logistik-Review realitätsnah                                  |
