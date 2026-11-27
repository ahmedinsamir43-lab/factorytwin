# FactoryTwin – Modellannahmen und Standardparameter

Status: **Entwurf M0** · Stand: 2026-11-27 · Gepflegt durch den Subagenten `docs-writer`; ab M1 werden die Werte mit dem Code bzw. `scenarios/` abgeglichen.

**Status `belegt`:** Der Wert ist einer genannten Quelle entnommen.

**Status `Annahme`:** Der Wert ist begründet gesetzt, aber nicht belegt. Er ist im Szenario parametrierbar und vor einer fachlichen Aussage zu plausibilisieren.

**`[Quelle prüfen]`:** Eine Quelle ist benannt, der Wert bzw. die Fundstelle muss aber noch am Original verifiziert werden. Bis dahin gilt der Status `Annahme`.

Die szenariospezifischen Werte des Demo-Szenarios (Varianten, Teilestamm, Füllmengen, Kartenanzahlen, Besetzung) stehen mit Herleitung in [`demo-szenario.md`](demo-szenario.md). Der Datensatz ist vollständig synthetisch, und alle seine Werte haben den Status `Annahme`.

## 1 Strukturelle Modellannahmen

| Nr. | Annahme | Begründung | Auswirkung / Limitation |
|---|---|---|---|
| A-01 | Raster 1 m × 1 m; Verkehrswegbreiten in ganzen Metern | Projektvorgabe; ausreichend für Grobplanung im Sinne VDI 5200 | Zwischenmaße (z. B. 2,30 m) werden aufgerundet, die Breitenprüfung ist dadurch konservativ |
| A-02 | Fahrzeuge fahren mit konstanter Geschwindigkeit je Segment, ohne Beschleunigungs-, Brems- und Kurvenphasen | Komplexitätsreduktion; übliche Vereinfachung in der Grobsimulation | Fahrzeiten werden tendenziell unterschätzt; Korrektur über reduzierte Durchschnittsgeschwindigkeit möglich |
| A-03 | Synchron getaktete Linie: Weitertakten erst, wenn alle Stationen fertig sind | entspricht dem Grundprinzip der getakteten Fließmontage | Springereinsatz und das Arbeiten in die Folgestation hinein werden nicht abgebildet |
| A-04 | Materialentnahme zu Beginn der Bearbeitung, vollständige Stücklistenmenge | eindeutiger Fehlteilzeitpunkt | Teilverbau über den Takt hinweg wird nicht abgebildet |
| A-05 | Kanban-Karte wird freigegeben, wenn der Behälter leer ist (`onEmpty`) | verbreitete Ausprägung des Zweibehälter- bzw. Mehrbehälterprinzips | Alternative `onFirstPick` ist parametrierbar |
| A-06 | Wiederbeschaffungszeit Routenzug-Kanban ≈ 2 Zykluszeiten (einsammeln → kommissionieren → liefern) | in der Literatur zu Routenzugsystemen beschriebener Ablauf `[Quelle prüfen: Günthner et al. 2012]` | bestimmt die Kartenanzahl über die Kanban-Formel |
| A-07 | Ausfallzeiten in Betriebszeit gezählt | Empfehlung für Maschinenausfälle bei Law (2015, Kap. 14.4) `[Quelle prüfen: Kapitelnummer]` | Ausfälle treten in Pausen nicht auf |
| A-08 | Pausen unterbrechen laufende Bearbeitungen (preempt-resume) | Pausen sind in der Linie verbindlich | Ausprägung „Takt zu Ende arbeiten“ wird nicht abgebildet |
| A-09 | Logistikressourcen pausieren mit der Linie | einfachster Fall, Standard `scope: 'all'` | versetzte Pausen sind über `scope: 'line'` einstellbar |
| A-12 | Personal ist je Rolle einfach qualifiziert; keine Springer:innen | Komplexitätsreduktion | Flexibilitätseffekte durch Mehrfachqualifikation werden nicht abgebildet (Could) |
| A-13 | Gleiche Leistung (Bearbeitungs- und Fahrzeiten) in allen Schichten einschließlich Nachtschicht | keine belastbaren Leistungsgradunterschiede als Standard ableitbar | schichtabhängige Leistungsgrade wären als Erweiterung je Schichtart parametrierbar |
| A-14 | Neue Kopfzahl wird beim Schichtwechsel wirksam; laufende Einzelaufträge werden zu Ende geführt | vermeidet Auftragsabbrüche am Schichtwechsel | Übergabezeiten am Schichtwechsel werden nicht abgebildet |
| A-10 | Supermarkt in M1 unbegrenzt nachversorgt | MVP-Abgrenzung | Ab M2 ersetzt durch Bestellpunktverfahren aus dem Lager |
| A-11 | Auslastung bezogen auf Betriebszeit ohne Pausen | Konvention, im Dashboard erläutert | Vergleich mit Kennzahlen auf Kalenderzeitbasis nur nach Umrechnung |

## 2 Standardparameter

| Parameter | Wert | Einheit | Quelle / Begründung | Status |
|---|---|---|---|---|
| Taktzeit Montagelinie | 72 | s | Projektvorgabe 60–90 s; 72 s entspricht 50 Einheiten/h | Annahme |
| Bearbeitungszeit Station | Dreieck(0,80·T; 0,90·T; 1,02·T) | s | Austaktungsgrad um 90 % mit seltener Taktüberschreitung; typische Spannen der Austaktung `[Quelle erforderlich]` | Annahme |
| Schichtmodell | 3 Schichten à 8 h: Früh 06:00–14:00, Spät 14:00–22:00, Nacht 22:00–06:00, Mo–Fr (24-h-Betrieb) | – | Projektvorgabe; Nachtschicht je Wochentag ab- und als Zusatzschicht zuschaltbar | Annahme |
| Pausendauer je Schicht | 30 | min | ArbZG § 4: bei 6–9 h Arbeitszeit mindestens 30 min Ruhepause | belegt |
| Pausenlage | Früh 09:00 und 11:30, Spät 17:00 und 19:30, Nacht 01:00 und 03:30 (je 15 min) | – | Aufteilung in Abschnitte von je mindestens 15 min nach ArbZG § 4 zulässig; Lage frei gewählt | Annahme |
| Nachtzeit / Nachtarbeit | 23:00–06:00; Nachtarbeit bei > 2 h Anteil an der Nachtzeit | – | ArbZG § 2 Abs. 3 und 4 | belegt |
| Nachtzuschlag auf Personalkosten | 25 | % | ArbZG § 6 Abs. 5 verlangt einen angemessenen Ausgleich, ohne Höhe; tatsächliche Höhe tarif- bzw. betriebsabhängig `[Quelle erforderlich]` | Annahme |
| Zuschlag Samstag / Sonntag | 25 / 50 | % | tarif- bzw. betriebsabhängig `[Quelle erforderlich]` | Annahme |
| Grundbesetzung je Schicht | 1 Werker:in je Station; 1 Fahrer:in je Routenzug; 1 Staplerfahrer:in; 1 Kommissionierer:in; 1 Person Wareneingang | Personen | Mindestbesetzung des Demo-Szenarios, je Schicht erweiterbar | Annahme |
| Personalkostensatz | offen | EUR/h | wird in M4 je Rolle mit Größenordnung und Status `Annahme` hinterlegt | offen |
| Routenzug Geschwindigkeit leer / beladen | 1,7 / 1,4 | m/s | ≈ 6 / 5 km/h; Geschwindigkeit in Hallen mit Fußgängerverkehr i. d. R. betrieblich begrenzt `[Quelle erforderlich]` | Annahme |
| Routenzug Kapazität | 3 Anhänger × 12 | KLT | typische Zugkonfiguration für KLT-Versorgung `[Quelle erforderlich]` | Annahme |
| Routenzug Zykluszeit | 30 | min | in der Praxis verbreitete Fahrplantakte im Bereich 20–60 min `[Quelle prüfen: Günthner et al. 2012]` | Annahme |
| Routenzug Haltezuschlag | 30 | s/Halt | Anhalten, Absteigen, Wiederanfahren | Annahme |
| Umschlagzeit je KLT (Be-/Entladen) | 10 | s/KLT | manuelles Umsetzen eines KLT | Annahme |
| Kommissionierzeit Supermarkt | 15 | s/KLT | inklusive Wegzeit im Supermarkt | Annahme |
| Stapler Geschwindigkeit leer / beladen | 2,5 / 2,0 | m/s | ≈ 9 / 7 km/h; betriebliche Begrenzung in Hallen `[Quelle erforderlich]` | Annahme |
| Stapler Lastaufnahme / -abgabe | 20 / 20 | s/GLT | Ein- und Ausfahren der Gabel, Bodenebene | Annahme |
| Stapler Ein-/Auslagerzuschlag Hochregal | 45 | s/GLT | Hubzeit; abhängig von Fachhöhe, hier pauschal | Annahme |
| FTS Geschwindigkeit | 1,0 | m/s | reduziert wegen Personenschutzfeld; Anforderungen nach DIN EN ISO 3691-4 `[Quelle prüfen]` | Annahme |
| MTBF / MTTR Station | 8 h / 10 min (exponentiell) | – | ergibt A ≈ 98 %; Größenordnung zu plausibilisieren | Annahme |
| MTBF / MTTR Routenzug | 40 h / 30 min (exponentiell) | – | Größenordnung zu plausibilisieren | Annahme |
| Kanban-Sicherheitsfaktor α | 0,15 | – | übliche Spanne 0,1–0,3 `[Quelle erforderlich]` | Annahme |
| Kanban-Kartenformel | K = ⌈D · (T_W + T_S) · (1 + α) / C⌉ | Karten | Grundformel nach Toyota `[Quelle prüfen: Monden 2012]` | Annahme |
| LKW-Zeitfenster | 60 | min | Zeitfenstermanagement am Wareneingang | Annahme |
| LKW-Verspätung | Dreieck(−10; 0; 30) | min | asymmetrisch: Verspätungen wahrscheinlicher als Verfrühungen | Annahme |
| Entladezeit je GLT | 60 | s | Stapler, ebenerdige Rampe | Annahme |
| Fahrweg: Randzuschlag | 0,50 | m je Seite | ASR A1.8, Abschn. 4.3 `[Quelle prüfen]` | Annahme |
| Fahrweg: Begegnungszuschlag | 0,40 | m | ASR A1.8, Abschn. 4.3 `[Quelle prüfen]` | Annahme |
| Gehweg Mindestbreite (bis 5 Personen) | 0,875 | m | ASR A1.8, Tab. 1 `[Quelle prüfen]`; im 1-m-Raster faktisch 1,0 m | Annahme |
| Ladungsträger VDA-KLT 3147 / 4147 / 6147 | 300×200×147 / 400×300×147 / 600×400×147 | mm | VDA 4500 `[Quelle prüfen]` | Annahme |
| Ladungsträger GLT (Gitterbox) | 1240×835×970 | mm | Gitterboxpalette nach DIN 15155 `[Quelle prüfen]` | Annahme |
| Einschwingphase | 1 | h | vor M3 per Welch-Verfahren am Demo-Szenario zu bestimmen | Annahme |
| Replikationen | 10 | – | Mindestzahl nach Validierungsvorgabe (`sim-validator`) | Annahme |
| Konfidenzniveau | 95 | % | übliche Konvention (Law 2015) | belegt |
| Kosten (Investition, Betrieb) | offen | EUR | wird in M4 mit Größenordnungen und Status `Annahme` hinterlegt | offen |
