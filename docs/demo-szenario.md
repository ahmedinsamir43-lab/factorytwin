# Demo-Szenario „Cockpit-Vormontage (OEM)“ – synthetischer Referenzdatensatz

Status: **Version v1 (M2) in Arbeit** · Stand: 2026-12-04 · Umsetzung als `scenarios/demo-cockpit.json`: v0 in US-114 (M1, Referenz unter `scenarios/reference/`), v1 in M2 (Abschnitt 11), final in US-503 (M5)

## 1 Zweck und Kennzeichnung

Das Szenario bildet eine Cockpit-Vormontage im Werk eines Automobilherstellers (OEM) nach. Die fertigen Cockpitmodule gehen in Sequenz an die Endmontage.

Der Datensatz ist **vollständig synthetisch**. Er beruht auf keinen realen Unternehmensdaten, und alle Werte sind **Annahmen**. Realitätstreue soll nicht über „echte“ Einzelwerte entstehen, sondern über zwei Eigenschaften:

1. **Fachlich plausible Struktur:** Montagefolge, Variantenbildung und Steuerungsprinzipien je Teileklasse.
2. **Innere Konsistenz:** Alle Mengen werden aus einer durchgängigen Planungsrechnung abgeleitet (Taktzeit → Bedarf → Behälterbedarf → Kanban-Karten → Fördermittel und Personal).

Im Szenario (`meta.assumptionsNote`) und in der Oberfläche wird der Datensatz ausdrücklich als synthetisch gekennzeichnet.

## 2 Methodik der Datensynthese

1. **Struktur aus Fachlogik:**
   - Die Arbeitsinhalte der Stationen orientieren sich an branchenüblichen Umfängen einer Cockpitmontage: Querträger, Kabelsatz, Klimagerät, Lenksäule, Airbag, Instrumente, Infotainment. Konkrete Umfänge realer Werke sind nicht belegt `[Quelle erforderlich]`.
   - Varianten entstehen aus zwei Merkmalen, nämlich Lenkung (Links- bzw. Rechtslenker) und Ausstattung (Basis, Komfort, Premium).
2. **Mengen aus Planungsrechnung:** Bedarfe, Behälterzahlen, Kartenanzahlen und Fördermittelauslastung werden mit den Formeln in Abschnitt 6 hergeleitet. Abschnitt 6 dokumentiert diese Rechnung.
3. **Freie Parameter** wie Füllmengen, Wegelängen und Verteilungsparameter erhalten eine kurze Begründung und gelten als Annahme mit Plausibilitätsspanne.
4. **Bewusste Planungsschwäche im Basisfall:** Für die Vorführung ist ein Regelkreis gezielt unterdimensioniert (Abschnitt 7). Das ist dokumentiert und nicht als „Befund“ ausgegeben.
5. **Prüfbarkeit:** Die Plausibilitätsrechnungen aus Abschnitt 6 werden in US-114 als automatisierte Tests gegen die Szenariodatei umgesetzt. Datensatz und Dokumentation können so nicht auseinanderlaufen.

## 3 Produkt, Varianten, Programm

| Merkmal     | Ausprägungen                         | Anteil             | Status                                       |
| ----------- | ------------------------------------ | ------------------ | -------------------------------------------- |
| Lenkung     | Linkslenker (LL) / Rechtslenker (RL) | 90 % / 10 %        | Annahme (europäisches Werk mit Exportanteil) |
| Ausstattung | Basis / Komfort / Premium            | 30 % / 50 % / 20 % | Annahme                                      |

- **Produktvarianten:** 2 × 3 = 6. Ihre Anteile werden als Produkt der Merkmalsanteile berechnet, unter der **Annahme** statistisch unabhängiger Merkmale.
- **Programm:** Die Perlenkette der Endmontage ist eine zufällige Sequenz nach Mixanteilen mit eigenem Zufallsstrom und einer eingefrorenen Zone von 120 Einheiten (**Annahme**). Sie umfasst den JIS-Abrufvorlauf von ≈ 109 Einheiten (130 min), sodass nur aus der eingefrorenen Folge abgerufen wird.
- **Taktzeit:** 72 s, das sind 50 Einheiten je Stunde Betriebszeit.
- **Schichtmodell:** drei Schichten (Früh, Spät, Nacht), Mo–Fr, je 30 min Pause.
- **Theoretische Ausbringung:**
  - je Schicht: 450 min · 60 / 72 s = 375 Einheiten
  - je Tag: 1 125 Einheiten
  - je Woche: 5 625 Einheiten

## 4 Montagelinie

Die Linie ist synchron getaktet und hat 7 Stationen. Danach folgt ein Sequenzpuffer mit 10 Plätzen vor der Übergabe an die Endmontage. Die Übergabe ist als Senke modelliert.

**Verdichtung (Annahme):** Reale Cockpit-Vormontagen haben deutlich mehr Stationen und einen höheren Arbeitsinhalt je Modul (Erfahrungswert des `logistik-reviewer`: 10–20 Stationen). Die Demo-Linie fasst Arbeitsinhalte zusammen, damit sie in einer Vorführung überschaubar bleibt. Die Logistikaussagen (Bedarfe je Stunde, Regelkreise, Fördermittel) hängen von der Taktzeit und der Stückliste ab, nicht von der Stationszahl. Sie bleiben deshalb gültig.

| Station | Arbeitsinhalt (synthetisch, verdichtet)                           | Bearbeitungszeit              | MTBF / MTTR |
| ------- | ----------------------------------------------------------------- | ----------------------------- | ----------- |
| ST-010  | Querträger auflegen, Kabelsatz einlegen und clipsen               | Dreieck(0,80; 0,90; 1,02) · T | 4 h / 3 min |
| ST-020  | Klimagerät montieren                                              | wie oben                      | wie oben    |
| ST-030  | Lenksäule montieren                                               | wie oben                      | wie oben    |
| ST-040  | Beifahrerairbag und Handschuhkasten montieren                     | wie oben                      | wie oben    |
| ST-050  | Kombiinstrument und Head Unit montieren                           | wie oben                      | wie oben    |
| ST-060  | Instrumententafel aufsetzen und verschrauben, Luftdüsen montieren | wie oben                      | wie oben    |
| ST-070  | Elektrische Prüfung und Sichtkontrolle                            | Dreieck(0,85; 0,93; 1,05) · T | wie oben    |

- **ST-070** ist bewusst knapper ausgetaktet, sodass Taktüberschreitungen sichtbar werden. Das ist eine **Annahme** für die Vorführung.
  - Die Wahrscheinlichkeit einer Taktüberschreitung an ST-070 beträgt ≈ 10 % je Takt, an den übrigen Stationen je ≈ 1,5 %. Auf Linienebene überschreitet damit in ≈ 18 % der Takte mindestens eine Station den Takt (1 − 0,985⁶ · 0,90). In einer real ausgetakteten Linie läge der Wert je Station bei unter 1–2 % (Erfahrungswert).
  - Der Ausbringungsverlust ist trotzdem gering (≈ 0,1–0,3 s je Takt). Die Wirkung zeigt sich vor allem in der Zahl der Taktüberschreitungen.
- **Störungen:** An Handarbeitsplätzen treten eher häufige, kurze Stillstände auf. Dafür stehen MTBF 4 h und MTTR 3 min (Erfahrungswert des `logistik-reviewer`).

**Erwartete Verfügbarkeit der Linie** (Plausibilitätsrechnung, Orientierungswert):

- In einer starr verketteten Linie ohne Zwischenpuffer stehen bei einer Störung alle Stationen. Sind die Ausfälle betriebszeitbezogen, ergibt sich näherungsweise A_Linie ≈ 1 / (1 + Σ MTTR_i / MTBF_i) `[Quelle prüfen: Buzacott und Shanthikumar 1993]`.
- Mit den Werten oben: A_Linie = 1 / (1 + 7 · 3/240) ≈ 0,920. Das liegt im Bereich von 90–97 %, den der `logistik-reviewer` als Erfahrungswert für manuelle Montagelinien nennt.
- Ohne Fehlteile und Taktüberschreitungen sind damit ≈ 46,0 Einheiten/h zu erwarten.
- Der Wert dient zugleich als zusätzlicher Validierungsfall für `sim-validator`. Störungen sind seit US-205 wirksam (Abschnitt 11).

## 5 Teilestamm, Stückliste, Steuerung

| Sachnummer     | Bezeichnung                      | Variante                  | Station            | Menge/Einheit | Ladungsträger      | Füllmenge | Steuerung                                                                                              |
| -------------- | -------------------------------- | ------------------------- | ------------------ | ------------- | ------------------ | --------- | ------------------------------------------------------------------------------------------------------ |
| 81-1001-L / -R | Querträger Cockpit               | LL / RL                   | ST-010             | 1             | GLT Sondergestell  | 8         | Bestellpunkt (Q = 1, s = 1 bzw. 2, Abschn. 11), Stapler aus Lager                                      |
| 81-2001…2006   | Kabelsatz Cockpit                | 6 Varianten               | ST-010             | 1             | JIS-Sequenzgestell | 10        | JIS vom Lieferanten (US-208), Bereitstellfläche `JIS-010` direkt südlich von ST-010; in v0 Platzhalter |
| 81-3001        | Klimagerät                       | –                         | ST-020             | 1             | GLT                | 6         | Bestellpunkt (Q = 1, s = 1 bzw. 2, Abschn. 11), Stapler                                                |
| 81-4001-L / -R | Lenksäule                        | LL / RL                   | ST-030             | 1             | GLT                | 12        | Bestellpunkt (Q = 1, s = 1 bzw. 2, Abschn. 11), Stapler                                                |
| 81-5001-L / -R | Airbagmodul Beifahrer            | LL / RL                   | ST-040             | 1             | VDA-KLT 6147       | 4         | Kanban, Routenzug                                                                                      |
| 81-5101-L / -R | Handschuhkasten                  | LL / RL                   | ST-040             | 1             | GLT                | 16        | Bestellpunkt (Q = 1, s = 1 bzw. 2, Abschn. 11), Stapler                                                |
| 81-6001 / 6002 | Kombiinstrument analog / digital | Basis / Komfort+Premium   | ST-050             | 1             | VDA-KLT 6147       | 6         | Kanban, Routenzug                                                                                      |
| 81-6101…6103   | Head Unit                        | Basis / Komfort / Premium | ST-050             | 1             | VDA-KLT 6147       | 4         | Kanban, Routenzug                                                                                      |
| 81-8001-L / -R | Instrumententafel (Oberschale)   | LL / RL                   | ST-060             | 1             | GLT Sondergestell  | 6         | Bestellpunkt (Q = 1, s = 1 bzw. 2, Abschn. 11), Stapler                                                |
| 81-7001        | Luftdüsen-Set                    | –                         | ST-060             | 1             | VDA-KLT 6147       | 10        | Kanban, Routenzug                                                                                      |
| 07-0812        | Schraube M6                      | –                         | ST-020/030/040/060 | 6 / 4 / 2 / 4 | VDA-KLT 3147       | 500       | Kanban, Routenzug (4 Regelkreise)                                                                      |
| 07-0950        | Befestigungsclip                 | –                         | ST-010             | 20            | VDA-KLT 3147       | 1 000     | Kanban, Routenzug                                                                                      |

**Umfang:** 25 Sachnummern, davon 10 KLT-Sachnummern in 13 Kanban-Regelkreisen und 15 GLT- bzw. JIS-Sachnummern.

**Vereinfachungen (Annahme):**

- Die Instrumententafel wird nur nach Lenkung unterschieden. Farb- und Dekorvarianten sind nicht abgebildet. Sie sind in der Praxis ein typischer JIS-Kandidat.
- Das Klimagerät ist ein Gleichteil.
- Der JIS-Platzhalter JIS-010 führt in v0 je Kabelsatzvariante einen Platz. Die sechs Plätze stehen für die Sequenzpositionen in zwei gemischt bestückten Sequenzgestellen, nicht für eine sortenreine Bereitstellung. Die echte Sequenzlogik folgt mit US-208.

**Zuordnung der Steuerungsprinzipien:**

- Kleine, wertarme Teile und Teile mit mittlerer Variantenzahl im KLT laufen über Kanban und Routenzug aus dem Supermarkt. Sie werden im **Linienregal** (KLT-Durchlaufregal) bereitgestellt.
- Großvolumige GLT-Teile versorgt der Stapler direkt aus dem Lager nach dem Zweibehälterprinzip. Das entspricht einem Bestellpunktverfahren mit s = 1 und Q = 1. Sie stehen auf **GLT-Bereitstellflächen** (Bodenstellplätzen) auf der Südseite der Linie, nicht im Linienregal.
- Der variantenreiche, großvolumige Kabelsatz kommt per JIS.

Diese Zuordnung folgt der üblichen Logik nach Volumen, Wert und Variantenvielfalt. Sie ist hier eine **Annahme** `[Quelle erforderlich]`.

**Begründung für JIS beim Kabelsatz:**

- Ohne JIS müssten sechs Kabelsatzvarianten als Gitterboxen am Verbauort stehen, also mindestens 12 GLT-Stellplätze nach dem Zweibehälterprinzip.
- Mit JIS genügen im Probelauf ≈ 4–6 Stellplätze einschließlich Leergestell (Abschnitt 11).
- Der Vorteil liegt bei der **Fläche**, nicht beim Transportaufwand (Abschnitt 6.3).

**Füllmengen:** Sie sind als Annahme gesetzt. Kriterien waren die Bauteilgröße im Verhältnis zur Behältergröße und die Handhabbarkeit (Gewicht je KLT unter ca. 15 kg, ebenfalls eine **Annahme**). Airbagmodule und Head Units kämen in der Praxis eher in Sonder-KLT mit Einsätzen (Erfahrungswert).

**Hinweis Airbagmodule:** Airbagmodule sind pyrotechnische Gegenstände und unterliegen besonderen Lager- und Transportvorschriften. Das Modell bildet diese nicht ab (Limitation).

## 6 Planungsrechnung (Plausibilität)

Alle Bedarfe beziehen sich auf 50 Einheiten je Stunde Betriebszeit.

### 6.1 Behälterbedarf Kanban-Teile (KLT)

| Regelkreis (Sachnummer, Verbauort) | Bedarf Stk/h | Füllmenge | KLT/h     | Kanban-Karten K         |
| ---------------------------------- | ------------ | --------- | --------- | ----------------------- |
| Airbag LL, ST-040                  | 45,0         | 4         | 11,25     | 14 (Basisfall: 10, S-1) |
| Airbag RL, ST-040                  | 5,0          | 4         | 1,25      | 4                       |
| Kombi analog, ST-050               | 15,0         | 6         | 2,50      | 5                       |
| Kombi digital, ST-050              | 35,0         | 6         | 5,83      | 9                       |
| Head Unit Basis, ST-050            | 15,0         | 4         | 3,75      | 7                       |
| Head Unit Komfort, ST-050          | 25,0         | 4         | 6,25      | 10                      |
| Head Unit Premium, ST-050          | 10,0         | 4         | 2,50      | 6                       |
| Luftdüsen-Set, ST-060              | 50,0         | 10        | 5,00      | 7                       |
| Schraube M6, ST-020                | 300,0        | 500       | 0,60      | 2                       |
| Schraube M6, ST-030                | 200,0        | 500       | 0,40      | 2                       |
| Schraube M6, ST-040                | 100,0        | 500       | 0,20      | 2                       |
| Schraube M6, ST-060                | 200,0        | 500       | 0,40      | 2                       |
| Befestigungsclip, ST-010           | 1 000,0      | 1 000     | 1,00      | 3                       |
| **Summe (13 Regelkreise)**         |              |           | **40,93** | **73 (Basisfall: 69)**  |

Die Kartenzahl folgt aus K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1) mit T_WBZ = 2 · 30 min = 1 h (Annahme A-06). Der Summand +1 ist der **Anbruchbehälter**: Beim Auslöser `onEmpty` wird die Karte erst frei, wenn der Behälter leer ist. Dann müssen die übrigen K − 1 Behälter die Wiederbeschaffungszeit überbrücken (Befund des `logistik-reviewer`; ohne diesen Summanden hatten Clips und Luftdüsen bei voller Taktleistung keine Reserve).

- **Sicherheitsbestand:** SB = max(α · D · T_WBZ; z · σ_WBZ) mit α = 0,15 und z = 2,33, das entspricht einem Servicegrad von 99 % (Annahme A-21).
- **Streuung des Bedarfs:** σ_WBZ ist die Standardabweichung des Bedarfs innerhalb der Wiederbeschaffungszeit. Sie ergibt sich aus dem Variantenmix: Bei 50 Einheiten je Stunde und Variantenanteil p ist der Bedarf binomialverteilt, σ_WBZ = √(50 · p · (1 − p)). Für Gleichteile wie Schrauben, Clips und Luftdüsen ist σ = 0, dort wirkt allein α.
- **Begründung:** Eine erste Fassung verwendete nur den pauschalen Faktor α. In der Simulation (US-110) führte sie bei Varianten mit geringem Anteil (Airbag RL, Head Unit Premium, Kombi analog) zu häufigen Fehlteilen und ≈ 13–19 % Bandstillstand, obwohl die Kartenzahlen „richtig“ dimensioniert waren. Der Grund ist die relative Streuung des Variantenbedarfs. Sie ist bei kleinen Anteilen hoch und deckt sich nicht durch einen pauschalen Zuschlag. Mit streuungsbasiertem Sicherheitsbestand und Anbruchbehälter ist der Sollfall in der Simulation (10 Replikationen à 24 h) in 9 von 10 Läufen fehlteilfrei; der Reststillstand von ≈ 3 min/Tag stammt aus Taktüberschreitungen (Abschnitt 10).
- **Linienregale** sind auf die Sollkartenzahl ausgelegt, beim Airbag LL also auf 14 Plätze, auch wenn der Basisfall nur 10 Karten führt.

- **Beispiel Airbag LL (p = 0,9):** α · D = 6,75 > z · σ = 2,33 · 2,12 = 4,94, also K = ⌈(45 + 6,75) / 4⌉ + 1 = 14.
- **Beispiel Head Unit Premium (p = 0,2):** z · σ = 2,33 · 2,83 = 6,59 > α · D = 1,5, also K = ⌈(10 + 6,59) / 4⌉ + 1 = 6. Mit α allein und ohne Anbruchbehälter wären es 3.
- **Hinweis zur Wiederbeschaffungszeit:** Bei festem Fahrplan liegt die WBZ zwischen einem und zwei Zyklen (30–60 min), im Mittel bei ≈ 45 min. 60 min ist die konservative Obergrenze.

### 6.2 Routenzug

- **Kapazitätsprüfung:** 3 Anhänger × 12 KLT = 36 KLT je Umlauf. Bei 30 min Zykluszeit sind das 72 KLT/h. Der Bedarf von 40,9 KLT/h ergibt eine mittlere Ladekapazitätsauslastung von ≈ 57 %. Der Rest ist Reserve für Mixschwankungen.
  - Vereinfachung: Jeder KLT belegt unabhängig von seiner Größe einen Platz. Ein KLT 3147 zählt also wie ein KLT 6147. Das ist konservativ.
- **Umlaufzeit** (deterministische Näherung): T_Umlauf = L / v + n_Halte · t_Halt + Σ t_Umschlag.
  - Rundkurs L = 140 m: Einbahn-Rechteck zwischen Supermarkt (Norden) und Linie (Süden), Werte aus `scenarios/demo-cockpit.json`. v = 1,4 m/s.
  - 6 Haltestellen à 30 s, eine je Linienregal. Die Prüfstation ST-070 hat kein Linienregal.
    - In der Praxis bedient ein Halt eher zwei Regale, es wären also 3–4 Halte; der Fahrer geht dann am Zug entlang.
    - Die Modellvereinfachung kostet ≈ 90 s je Umlauf (Erfahrungswert des `logistik-reviewer`).
  - Umschlag an der Linie: je Umlauf ≈ 20,5 Voll- und 20,5 Leer-KLT à 10 s ≈ 410 s.
  - **Umschlag am Supermarkt-Bahnhof:** Der Fahrer lädt das Leergut ab und das vorkommissionierte Vollgut auf, ohne Wechselanhänger. Das sind weitere ≈ 410 s (**Annahme**).
  - Ergebnis: T_Umlauf ≈ 100 s + 180 s + 410 s + 410 s ≈ 1 100 s ≈ 18,3 min.
  - Der Fahrer ist damit zu ≈ 61 % des 30-min-Zyklus gebunden. Diese Werte gelten bei voller Taktleistung (50 Einheiten/h). Im Basisfall mit S-1 (≈ 44 Einheiten/h) sinken Umlaufzeit und Bindung auf ≈ 16,7 min bzw. ≈ 56 % (Abschnitt 10). Die Kommissionierung übernimmt eine eigene Rolle im Supermarkt.
- **Planungshebel für die Vorführung:** Ein kürzerer Zyklus von 20 min senkt die Wiederbeschaffungszeit.
  - Beim Airbag LL sinkt die Kartenzahl auf ⌈45 · 0,667 · 1,15 / 4⌉ + 1 = 10, der Bestand am Band also deutlich.
  - Im Gegenzug steigt die zeitliche Bindung des Fahrers auf ≈ 69 %: 100 s + 180 s + 2 · 27,3 KLT · 10 s ≈ 826 s je 20-min-Umlauf.
  - Damit ist der Zielkonflikt zwischen Bestand am Verbauort und Fördermitteleinsatz quantifizierbar.
- **Limitation:** Schleppkurven des 10 m langen Zugs in den 90°-Ecken bei 3 m Wegbreite werden nicht betrachtet (Annahme A-02). In der Praxis werden Kurven häufig auf 3,5–4,5 m aufgeweitet (Erfahrungswert).

### 6.3 Stapler (GLT; umgesetzt in v1, Abschnitt 11)

| Transportart                                                                                      | Menge            | Zeit je Spiel       | Stapler-Äquivalente |
| ------------------------------------------------------------------------------------------------- | ---------------- | ------------------- | ------------------- |
| Linienversorgung ohne JIS (Querträger, Instrumententafel, Klimagerät, Lenksäule, Handschuhkasten) | ≈ 28 GLT/h       | Doppelspiel ≈ 260 s | ≈ 2,0               |
| Wareneingang: Entladung in die WE-Zone (1 Stapler je Tor)                                         | ≈ 30 LE/h        | ≈ 65 s              | ≈ 0,5               |
| Einlagerung WE-Zone → Lager                                                                       | ≈ 30 LE/h        | ≈ 175 s             | ≈ 1,5               |
| Supermarkt-Nachschub (KLT-Paletten)                                                               | ≈ 1,6 LE/h       | ≈ 151 s             | ≈ 0,07              |
| JIS-Gestelle Kabelsatz Dock → JIS-010, Leergestell zurück (Doppelspiel)                           | ≈ 4,5 Gestelle/h | ≈ 200 s             | ≈ 0,25              |
| Leergut-Rückverladung EMP-1 → Shuttle (US-210), Zweierstapel je Spiel (A-57)                      | ≈ 14 Stapel/h    | ≈ 105 s             | ≈ 0,4               |
| **Summe**                                                                                         |                  |                     | **≈ 4,75**          |

**Spielzeiten (Annahmen, Nachrechnung des `logistik-reviewer`, zweiter Durchlauf):**

- Doppelspiel Linie: Auslagerung mit 70 s Lagerzuschlag (A-38), Vollgut zur Bereitstellfläche, Leergut zum Leergutsammelplatz `EMP-1`, Lastwechsel je 20 s; zusammen ≈ 260 s.
- Entladung: Dreieck(45; 60; 90) s je LE an der Rampe einschließlich Abstellen in der WE-Zone (A-35).
- Einlagerung: Fahrt WE-Zone → Lager und zurück, 2 × 20 s Lastwechsel und 70 s Lagerzuschlag; ≈ 175 s.

**Fuhrpark:**

- **6 Stapler** werden in einem gemeinsamen Pool mit Linienvorrang disponiert (A-32). Mit ≈ 4,75 Äquivalenten ergibt sich eine mittlere Auslastung von ≈ 79 % (Probelauf: 79 ± 1,5 %). Der Zielbereich des `logistik-reviewer` für einen Pool mit Torspitzen liegt bei 65–85 %; mit 5 Staplern ergäbe sich rechnerisch ≈ 95 % (4,75 / 5), der Pool wäre überlastet. Nicht enthalten sind Batteriewechsel und Verteilzeiten (zusammen ≈ 5–10 %, Erfahrungswert `logistik-reviewer`); damit liegt der Pool nahe an seiner Kapazitätsgrenze.
- **Zweibehälterprinzip für GLT:** Bestellung bei Unterschreiten von s, also beim Anbruch des letzten Vollbehälters (s = 1). Bei Reichweiten je GLT unter 15 min (Querträger LL, Klimagerät, Instrumententafel LL) gilt s = 2. Im Probelauf beträgt die mittlere Nachschubzeit an die Linie ≈ 2,8 min; Fehlteile an GLT treten im Sollfall nicht auf (Abschnitt 11). Der Meldeverzug beim Leerwerden ist darin nicht enthalten (Hinweis des `logistik-reviewer`).

**Wirkung von JIS beim Kabelsatz:**

- 2,5 GLT/h Gitterboxen entfallen.
- Dafür müssen ≈ 5 Sequenzgestelle/h intern zugestellt werden (10 Plätze je Gestell). Der Transportaufwand der Linie steigt damit auf ≈ 35,2 Transporte/h (+ 7,6 %).
- Eine Ausnahme wäre die Direktanlieferung des Lieferanten an den Verbauort. Sie würde einen Anlieferrhythmus von 12 min erfordern und ist nicht vorgesehen.
- Der Nutzen von JIS liegt in der Fläche: ≈ 4–6 statt 12 Stellplätze.

### 6.4 Wareneingang (ab M2, Größenordnung)

- Bei 22,5 h Betriebszeit je Tag fallen ≈ 736 GLT und ≈ 920 KLT an.
- Auf Paletten verdichtet ergeben die KLT ≈ 38 Ladeeinheiten. Angenommen sind 24 KLT 6147 je Palette.
- Mit ≈ 33 Stellplätzen je Sattelauflieger und teilweiser Stapelbarkeit der GLT ergeben sich rechnerisch ≈ 15–16 LKW-Anlieferungen je Tag. Die Stellplatzzahl ist eine **Annahme**.
- Umgesetzt ist in v1 stattdessen ein stündlicher Shuttle aus einem werksnahen Versorgungszentrum mit 24 LKW je Tag an einem Dock mit 2 Toren (Abschnitt 11, A-31). Der kürzere Takt senkt den Lagerbestand.
- Umgesetzt in v1: Lager `STO-1` an der Nordwand mit 320 Lagerplätzen (LE) als Frontstapler-Palettenregal; Anfangsbestand ≈ 8 h Reichweite als Ausfallpuffer (Abschnitt 11).

### 6.5 Personal je Schicht (Grundbesetzung)

| Rolle                             | Kopfzahl | Begründung                                                                   |
| --------------------------------- | -------- | ---------------------------------------------------------------------------- |
| Werker:in                         | 7        | 1 je Station (Annahme)                                                       |
| Routenzugfahrer:in                | 1        | 1 Routenzug, ≈ 61 % gebunden (Abschnitt 6.2)                                 |
| Kommissionierer:in Supermarkt     | 1        | ≈ 20,5 KLT je 30 min à 15 s ≈ 17 % Auslastung zuzüglich Supermarkt-Nachschub |
| Staplerfahrer:in                  | 6        | Abschnitt 6.3; die Entladung im Wareneingang übernimmt der Staplerpool       |
| Wareneingang (Buchung, Kontrolle) | 1        | ohne Flurförderzeug                                                          |

Die Kommissionierkraft ist schwach ausgelastet. In der Praxis kommissioniert der Routenzugfahrer häufig selbst. Das ist ein Hebel für eine Mission in M4 (Erfahrungswert des `logistik-reviewer`).

## 7 Bewusste Schwachstellen des Basisfalls (für die Vorführung)

| Nr. | Schwachstelle                                                      | Erwartete Wirkung                   | Lösungsweg in der Mission                                    |
| --- | ------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------------ |
| S-1 | Airbag LL mit 10 statt 14 Kanban-Karten                            | **regelmäßige** Fehlteile an ST-040 | Kartenzahl neu dimensionieren oder Routenzugzyklus verkürzen |
| S-2 | entfällt                                                           | –                                   | –                                                            |
| S-3 | entfällt in v1: Stapler und Routenzug fahren auf getrennten Ringen | –                                   | –                                                            |

**Zu S-1:**

- Bei 45 Stk/h werden innerhalb einer Wiederbeschaffungszeit von 60 min ≈ 11,25 KLT leer. Mit 10 Karten fehlen bei voller Taktleistung ≈ 5 Teile je Stunde (≈ 2,5 je 30-min-Zyklus); der Bandstillstand liegt bei ≈ 6–7 min/h. Das ist die Nachrechnung des `logistik-reviewer`.
- Der Regelkreis schafft ≈ 40 Airbags LL je Stunde, das entspricht ≈ 44,4 Einheiten/h. Ab M2 liegt die störungsbedingte Grenze bei ≈ 46,0 Einheiten/h (Abschnitt 4). S-1 bleibt damit der dominierende Engpass.
- 44,4 Einheiten/h ist eine **obere Schranke**: Der Regelkreis liefert höchstens K/2 = 5 KLT je 30-min-Zyklus, also 40 Airbags LL je Stunde. Taktüberschreitungen und andere Regelkreise kosten zusätzlich Zeit. Der `sim-validator` misst 44,11 [43,78; 44,44] Einheiten/h, eine Fehlmenge von 5,20 [5,09; 5,30] Stück/h und einen Fehlteilstillstand von 6,95 [6,57; 7,34] min/h (10 Replikationen, Prüflauf 4).
- Die Kennzahl **Fehlteilereignisse** zählt Stillstandsepisoden (≈ 1,8 je Stunde), nicht fehlende Stück.

**Zu S-2:** Die ursprüngliche Schwachstelle „ungünstige Haltestellenfolge“ entfällt. Bei festem Fahrplan verschiebt die Haltestellenfolge nur den Zeitpunkt im Zyklus. Die Wiederbeschaffungszeit von einem Halt zum nächsten Halt an derselben Haltestelle bleibt gleich. Die Wirkung wäre deshalb zu schwach für eine Vorführung (Hinweis des `logistik-reviewer`).

Alle Wirkungen sind **Erwartungen** aus der Planungsrechnung. Sie werden nach der Umsetzung mit Replikationen überprüft und anschließend dokumentiert.

## 8 Layout (Grobkonzept)

| Merkmal             | Festlegung                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Halle               | 80 m × 50 m, Stützenraster 20 m × 25 m (Annahme); Innenstützen bei (20; 25), (40; 25), (60; 25)                                                                                                                                                                                                                                    |
| Wareneingang        | Nordwand (Nordosten), ein Dock mit 2 Toren; Leergutsammelplatz `EMP-1` mittig nördlich des Supermarkts, angebunden an den Staplerring                                                                                                                                                                                              |
| Lager               | Nordwand (Nordwesten), 48 m × 8 m, Zugang am Westende: Frontstapler-Palettenregal mit 4–5 Ebenen für GLT und KLT-Paletten                                                                                                                                                                                                          |
| Supermarkt          | zentral, mit Bahnhof für den Routenzug                                                                                                                                                                                                                                                                                             |
| Montagelinie        | Südseite, Ost-West-Richtung, 7 Stationen, Stationsteilung 6 m (Annahme)                                                                                                                                                                                                                                                            |
| Bereitstellung      | Linienregale (KLT-Durchlaufregale) auf der Nordseite der Linie, befüllt vom Routenzug; GLT-Bereitstellflächen auf der Südseite der Linie (je Station 6 m × 4 m), versorgt vom Stapler                                                                                                                                              |
| Übergabe Endmontage | Ostwand (Senke, Sequenzpuffer)                                                                                                                                                                                                                                                                                                     |
| Verkehrswege        | Einbahn-Rundkurs 140 m für den Routenzug zwischen Supermarkt und Linie (3 m, W-S an den Linienregalen als Mischverkehr); beidseitig befahrener Staplerring (4 m) um Supermarkt und Linie; Gehwege je 1 m vom Personaleingang an der Ostwand mit Überweg über F-E und entlang der Linie zwischen Linienregalen und Stationen (A-50) |

## 9 Abgrenzung von Version v0 (M1) zur finalen Version (M5)

| Inhalt                                           | v0 (M1)                                                                                        | final (M5)                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Linie, Stationen, Stückliste                     | vollständig im Sinne der verdichteten Demo-Linie                                               | vollständig                                                       |
| Kanban-Kreis KLT mit Routenzug                   | vollständig                                                                                    | vollständig                                                       |
| GLT-Teile und Kabelsatz                          | auf GLT-Bereitstellflächen bzw. JIS-Platzhalter (JIS-010), als unbegrenzt verfügbar angenommen | Stapler bzw. JIS                                                  |
| Supermarkt-Nachschub                             | unbegrenzt (Annahme A-10)                                                                      | Bestellpunktverfahren aus Lager                                   |
| Wareneingang, Schichtmodell, Personal, Störungen | –                                                                                              | vollständig                                                       |
| Leergutsammelplatz                               | ohne Anbindung                                                                                 | nach Tagesmenge, getrennt nach KLT und GLT dimensioniert (US-210) |

## 10 Simulationsergebnisse v0 (M1)

Gerechnet wurden 10 Replikationen à 24 h nach 3 h Einschwingphase. Es gibt weder Schichtmodell noch Pausen, die Werte gelten also je Stunde Betriebszeit. Seed 2026, Replikation r.

| Kennzahl                             | Sollfall (Airbag LL 14 Karten)  | Basisfall mit S-1 (10 Karten)   | Planungsrechnung         |
| ------------------------------------ | ------------------------------- | ------------------------------- | ------------------------ |
| Ausbringung                          | 49,83–49,92 Einheiten/h         | 43,6–44,8 Einheiten/h           | 50 bzw. ≈ 44,4 bei S-1   |
| Fehlteilereignisse je Tag            | 0 (9 von 10 Läufen), 2 (1 Lauf) | 42–48, ausschließlich Airbag LL | regelmäßig bei S-1       |
| Bandstillstand durch Fehlteile       | 0–1,7 min/Tag                   | 147–181 min/Tag                 | ≈ 6–7 min/h bei S-1      |
| Stillstand durch Taktüberschreitung  | 2,7–3,7 min/Tag                 | 2,5–3,3 min/Tag                 | ≈ 0,2–0,3 %              |
| Umlaufzeit Routenzug                 | 18,3 min                        | 16,7 min                        | 18,3 min (Abschnitt 6.2) |
| Fahrerbindung (Auslastung Routenzug) | 61 %                            | 56 %                            | 61 %                     |
| Ladefaktor bei Abfahrt               | 0,57                            | 0,50                            | 0,57                     |

Die Formalprüfung mit Konfidenzintervallen übernimmt der `sim-validator` (`docs/validierung.md`).

**Einordnung der Schwachstelle S-1:** Sie zeigt die Wirkung **ohne Gegensteuerung**. Im Werk würden ≈ 45 Fehlteile pro Tag Sonderfahrten, eine Eskalation und eine Kartenanpassung auslösen. Die Fehlteilereignisse sind deshalb auch ein Maß für den Bedarf an Sonderfahrten (Hinweis des `logistik-reviewer`).

## 11 Version v1 (M2): Wareneingang, Lager, Stapler, Störungen, Schichten, Personal

Mit M2 (US-201 bis US-203) ersetzt das Szenario die bisher unbegrenzten Quellen durch eine geschlossene Versorgungskette. Das M1-Szenario bleibt als Referenz für die Validierung unter `scenarios/reference/demo-cockpit-v0.json` erhalten.

**Kette:** LKW → Wareneingang (Dock) → Stapler → Lager → Stapler → GLT-Bereitstellfläche bzw. Supermarkt → Routenzug → Linienregal.

| Element                | Festlegung v1                                                                                                                                                                                                                                                                                                                                                                                | Status                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Lager `STO-1`          | Nordwand, 48 m × 8 m, Frontstaplerregal bzw. Blocklager; Ein- und Auslagerzuschlag 70 s inkl. Gangfahrt (A-38); Anfangsbestand ≈ 8 h Bedarf je Sachnummer (263 LE, Füllgrad 82 %); Kapazität 320 Lagerplätze (LE), als Grenze wirksam (A-30)                                                                                                                                                 | Annahme                                   |
| Wareneingang `DOCK-1`  | Nordwand, 2 Tore, Heckentladung mit 1 Stapler je Tor; Torzuschlag Dreieck(7; 10; 15) min; Entladen je LE Dreieck(45; 60; 90) s in die WE-Bereitstellzone, danach Einlagerung als eigener Auftrag (A-35)                                                                                                                                                                                      | Annahme                                   |
| Anlieferung            | 24 Zeitfenster je Tag (stündlich, Beginn jeweils xx:30 ab Kalenderbeginn); Verspätung Dreieck(−10; 0; 30) min; je LKW der Bedarf einer Stunde bei 50 Einheiten/h (kumulativ gerundet), im Mittel ≈ 32 Ladeeinheiten (25–41) mit 2-fach-Stapelung; Shuttle aus einem werksnahen Versorgungszentrum                                                                                            | Annahme (A-31)                            |
| Ladeeinheiten          | GLT einzeln; KLT 6147 als Palette mit 24 KLT, KLT 3147 als Gebinde mit 8 KLT                                                                                                                                                                                                                                                                                                                 | Annahme                                   |
| Staplerring            | 4 m breit, beidseitig (F-N, F-E, F-S, F-W), getrennt vom Routenzug-Rundkurs; nach ASR-Rechnung 2 · 1,2 + 2 · 0,5 + 0,4 = 3,8 m für Begegnungsverkehr ausreichend `[Quelle prüfen: ASR A1.8]`                                                                                                                                                                                                 | Annahme                                   |
| Stapler                | 6 Fahrzeuge, 2,0 / 1,7 m/s, Lastaufnahme und -abgabe je 20 s, 1 LE je Fahrt; Pool mit Vorrang Linie vor Supermarkt vor Wareneingang, innerhalb der Klasse FCFS, an das nächstgelegene freie Fahrzeug (A-32); Segmentreservierung auf dem Ring (A-34)                                                                                                                                         | Annahme                                   |
| GLT-Bereitstellung     | Bestellpunktverfahren mit Q = 1; s = 1, wenn die Reichweite je GLT ≥ 15 min ist, sonst s = 2 (Querträger LL, Klimagerät, Instrumententafel LL). Doppelspiel: Leergut zum Leergutplatz `EMP-1`                                                                                                                                                                                                | Annahme (Hinweis des `logistik-reviewer`) |
| Supermarkt             | Bestand je Sachnummer; Nachschub (s, Q) aus dem Lager mit s = ⌈0,5 h Bedarf⌉ + 2 KLT; Q = 24 KLT (Bedarf ≥ 6 KLT/h), 12 KLT (übrige 6147) bzw. 8 KLT (3147)                                                                                                                                                                                                                                  | Annahme                                   |
| Störungen (US-205)     | alle Stationen MTBF 4 h / MTTR 3 min, Routenzug und Stapler 150 h / 45 min, jeweils exponentiell und in Betriebszeit; Bergung und Ersatzauftrag nach A-40                                                                                                                                                                                                                                    | Annahme                                   |
| Abruf (A-31)           | Abruf nach Verbrauch (`callOff: consumption`): je LKW die Auslagerungen seit dem letzten Abruf je Sachnummer, aufgerundet auf volle LE; die `load`-Listen der Zeitfenster dienen nur noch als Planwert. Außerhalb der Schichten fährt kein LKW (A-44)                                                                                                                                        | Annahme                                   |
| Leergut (US-210)       | Leer-GLT im Doppelspiel zu `EMP-1`, nach jeder Entladung Rückverladung auf den Shuttle bis zur entladenen Menge, je Spiel ein Zweierstapel (`emptiesPerTrip`: 2) mit Beladezeit im Auflieger Dreieck(35; 45; 70) s (`emptiesLoadTimeS`); verlängert die Standzeit am Tor um ≈ 25–30 min (A-36, A-57)                                                                                         | Annahme                                   |
| Schichtmodell (US-206) | Früh 06–14, Spät 14–22, Nacht 22–06 Uhr an Mo–Fr; je Schicht 2 × 15 min Pause; t = 0 entspricht Montag 06:00 (A-08, A-09)                                                                                                                                                                                                                                                                    | Annahme                                   |
| Personal (US-211)      | je Schicht 7 Werker:innen, 1 Routenzugfahrer:in, 6 Staplerfahrer:innen, 1 Kommissionierkraft, 1 Person Wareneingang; Kostensätze 60 / 48 / 45 €/h, Zuschläge Nacht 25 %, Sa 25 %, So 50 % (A-42, A-43)                                                                                                                                                                                       | Annahme                                   |
| Kabelsatz (US-208)     | JIS vom Lieferanten: Abruf 130 min vor Verbau, Gestell mit 10 je Einheit gekennzeichneten Positionen, Transfer Dreieck(80; 90; 110) min Betriebszeit bis zum Dock in Abrufreihenfolge, Stapler mit Linienvorrang zu `JIS-010` (direkt südlich von ST-010); Vertauschung 0,5 ‰ mit Sequenzkorrektur am Verbauort (≈ 1 min), Falschteil 0,1 ‰ mit Notversorgung Dreieck(10; 20; 40) min (A-47) | Annahme                                   |

**Probelauf** (10 Replikationen, Seed 2026; Kalenderbeginn Montag 06:00, 3,5 h Einschwingphase, Auswertung 24 h mit 22,5 h Betriebszeit; mit Störungen, Pausen, JIS und Leergut-Rückverladung; Mittelwert ± Halbbreite des 95-%-Konfidenzintervalls):

| Kennzahl                                                  | Sollfall                  | Basisfall S-1              |
| --------------------------------------------------------- | ------------------------- | -------------------------- |
| Ausbringung je Betriebsstunde                             | 46,3 ± 0,6                | 42,5 ± 0,4                 |
| Ausbringung je Kalenderstunde                             | 43,4 ± 0,6                | 39,9 ± 0,4                 |
| Bandstillstand (Anteil Betriebszeit)                      | 7,3 ± 1,3 %               | 15,0 ± 0,9 %               |
| davon Störung / Fehlteile je Tag                          | 86 ± 14 min / 10 ± 13 min | 79 ± 10 min / 120 ± 16 min |
| Fehlteile außer Airbag LL und Kabelsatz                   | 0                         | 0                          |
| JIS: Gestelle je Tag / Sequenzkorrekturen / Falschteile   | 104 ± 2 / 0,7 / 0,1       | 95 ± 1 / 0,7 / 0,1         |
| JIS: Gestelle am Verbauort (voll und leer, Laufende)      | 3,5 ± 0,6                 | 4,1 ± 0,5                  |
| Staplerauslastung (6 Stapler, verfügbare Zeit)            | 79 ± 1,5 %                | 72 ± 1 %                   |
| Nachschubzeit GLT an die Linie, Mittel / Maximum          | 2,9 / 18,7 min            | 2,9 / 18,5 min             |
| LKW je Tag / Standzeit am Tor (Entladung + Rückverladung) | 23,8 / 73 ± 2 min         | 23,8 / 66 ± 2 min          |
| Wartezeit vor dem Tor, Mittel je LKW                      | 0,4 min                   | 0,1 min                    |
| Leer-GLT auf Shuttles zurückverladen je Tag               | 647 ± 14                  | 587 ± 11                   |
| Bestand Leergutplatz EMP-1, Mittel / Maximum              | 28 / 58 ± 4 LT            | 23 / 52 ± 3 LT             |
| Lagerfüllgrad, Mittel                                     | 73 %                      | 75 %                       |
| Wartezeit vor belegten Segmenten, Summe je Tag            | 2,2 ± 0,3 min             | 2,3 ± 0,2 min              |
| Auslastung Werker:innen / Kommissionierung / WE           | 85 % / 19 % / 21 %        | 78 % / 17 % / 21 %         |
| Ausbringung je Personalstunde                             | 2,90                      | 2,66                       |
| Personalkosten je Einheit, gesamt / davon Logistik        | 19,8 / 10,0 €             | 21,6 / 10,9 €              |

Die Ausbringung je Betriebsstunde entspricht im Sollfall der in Abschnitt 4 erwarteten störungsbedingten Grenze von ≈ 46,0 Einheiten/h. Die Pausen (6 × 15 min je Tag) senken die Ausbringung je Kalenderstunde um 6,25 %; je Betriebsstunde sind sie neutral, weil Linie, Routenzug-Fahrplan und JIS-Lieferant in Betriebszeit takten (A-48, A-47). Der Rückgang von S-1 gegenüber v0 (44,1 Einheiten/h) folgt aus den Störungen seit US-205. Vertauschungen im JIS-Gestell werden am Verbauort korrigiert; Kabelsatz-Fehlteile entstehen nur durch Falschteile (≈ 0,1 je Tag) mit 10–40 min Notversorgung. Die Leergut-Rückverladung (US-210) in Zweierstapeln mit Beladung im Auflieger (A-57) verlängert die Standzeit am Tor um ≈ 25–30 min und hebt die Staplerauslastung im Sollfall auf ≈ 79 %. Die Standzeit von ≈ 73 min liegt über den praxisüblichen ≈ 30–60 min; im Werk würde ein Auflieger-Pendel (Zugmaschine fährt weiter, Auflieger bleibt am Tor) die LKW-Standzeit entkoppeln (Missionshebel); zusammen mit fehlenden Batteriewechseln und Verteilzeiten liegt der Pool damit nahe an seiner Kapazitätsgrenze. Der Leergutplatz überschreitet in Spitzen seine nominale Kapazität von 50 LT (A-36). Die Maxima der Nachschubzeit entstehen, wenn eine Bestellung kurz vor einer Pause ausgelöst wird. **Hinweis zu den Personalkennzahlen:** Wegen der verdichteten Linie mit 7 Stationen (A-17) und der vollen Zurechnung von Wareneingang und Lager zu einer Linie stehen 9 Logistikkräfte 7 Werker:innen gegenüber; die Personalkosten je Einheit sind daher nicht auf reale Werke übertragbar (A-12). Die formale Prüfung übernimmt der `sim-validator`.
