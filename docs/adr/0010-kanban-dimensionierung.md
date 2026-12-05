# ADR-0010: Kanban-Dimensionierung mit streuungsbasiertem Sicherheitsbestand und Anbruchbehälter

Status: angenommen (M1) · Datum: 2026-11-28

## Kontext

Die Zahl der Kanban-Karten je Regelkreis bestimmt, ob die Linie fehlteilfrei läuft. Die erste Fassung der Kartenformel im Demo-Szenario lautete K = max(2; ⌈D · T_WBZ · (1 + α) / C⌉) mit Bedarf D, Wiederbeschaffungszeit T_WBZ, Füllmenge C und pauschalem Sicherheitsfaktor α = 0,15.

Zwei Befunde zeigten, dass diese Formel für das Demo-Szenario nicht trägt:

- **Simulation (US-110):** Bei Varianten mit kleinem Anteil (Airbag RL, Head Unit Premium, Kombiinstrument analog) traten häufig Fehlteile auf, obwohl die Karten „nach Formel“ dimensioniert waren. Der Bandstillstand durch Fehlteile lag bei ≈ 13 bis 19 % (`docs/demo-szenario.md`, Abschn. 6.1). Ursache ist die relative Streuung des Variantenbedarfs: Sie ist bei kleinen Anteilen hoch und wird durch einen pauschalen Zuschlag nicht gedeckt.
- **Logistik-Review (`logistik-reviewer`):** Beim Auslöser `onEmpty` wird die Karte erst frei, wenn der Behälter vollständig leer ist. Der Behälter am Verbauort ist bis dahin angebrochen und zählt nicht zur Reserve. Ohne einen zusätzlichen Behälter hatten Clips und Luftdüsen bei voller Taktleistung keine Reserve.

## Entscheidung

Die Kartenzahl wird so berechnet:

K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1)

SB = max(α · D · T_WBZ; z · σ_WBZ)

- **Anbruchbehälter:** Der Summand +1 berücksichtigt den Behälter, der am Verbauort gerade verbraucht wird. Die übrigen K − 1 Behälter überbrücken die Wiederbeschaffungszeit.
- **Streuungsbasierter Sicherheitsbestand:** σ_WBZ ist die Standardabweichung des Bedarfs innerhalb der Wiederbeschaffungszeit. Bei 50 Einheiten je Stunde, Variantenanteil p und Menge je Einheit q ist der Variantenbedarf binomialverteilt: σ_WBZ = q · √(50 · p · (1 − p)). Das setzt unabhängige Variantenziehung je Einheit voraus (Annahme A-21). Für Gleichteile (p = 1) ist σ = 0, dort wirkt allein α.
- **Parameter (Annahmen):** α = 0,15 (übliche Spanne 0,1 bis 0,3 `[Quelle erforderlich]`), z = 2,33 (Servicegrad 99 % je Wiederbeschaffungszyklus bei Normalapproximation), T_WBZ = 1 h (zwei Fahrplanzyklen à 30 min, A-06; konservative Obergrenze, im Mittel ≈ 45 min).
- **Mindestkartenzahl:** Bei Auslöser `onEmpty` sind mindestens 2 Karten nötig. Das erzwingt die Schemaregel A-28.
- Die Formel ist im Code nicht als Funktion hinterlegt. Das Szenario enthält die berechneten Zahlen; `tests/validation/demo-sollfall.test.ts` rechnet sie unabhängig aus Stückliste und Variantenmix nach und prüft: Sollfall 73 Karten, Basisfall 69 (Airbag LL mit 10 statt 14 Karten, Schwachstelle S-1).

Beispiele: Airbag LL (p = 0,9): α · D = 6,75 > z · σ = 4,94, also K = ⌈(45 + 6,75) / 4⌉ + 1 = 14. Head Unit Premium (p = 0,2): z · σ = 6,59 > α · D = 1,5, also K = ⌈(10 + 6,59) / 4⌉ + 1 = 6; mit α allein und ohne Anbruchbehälter wären es 3.

## Alternativen

- _Pauschaler Zuschlag α allein:_ einfach, deckt die Streuung kleiner Variantenanteile aber nicht (Befund oben). Verworfen.
- _Anbruchbehälter nur beim Auslöser `onEmpty`:_ Beim Auslöser `onFirstPick` wird die Karte beim Anbruch frei, dort gilt die Grundformel unmittelbar. Das Demo-Szenario verwendet durchgängig `onEmpty`, daher ist der Summand +1 in der Formel fest enthalten. Eine Fallunterscheidung im Werkzeug ist für M2 oder später offen.
- _Dynamische Kartenanpassung im Lauf (adaptives Kanban):_ fachlich reizvoll, für den MVP zu aufwendig. Nicht umgesetzt.

## Konsequenzen

- Der Sollfall ist in der Simulation (10 Replikationen à 24 h, Seed 2026) in 9 von 10 Läufen fehlteilfrei; der Reststillstand stammt aus Taktüberschreitungen (`demo-szenario.md`, Abschn. 10). Der `sim-validator` bestätigt in Prüflauf 5 den Servicegrad: Fehlteil-Episoden je Kreis und Wiederbeschaffungszyklus 0,00064 [−0,00081; 0,00209] bei Zielwert ≤ 0,01.
- Der Bedarf an Karten und Linienregalplätzen steigt gegenüber der ersten Fassung (z. B. Airbag LL von 13 auf 14 Karten, laut Kommentar in `tests/validation/demo-s1.test.ts`). Die Linienregale sind auf die Sollkartenzahl ausgelegt. Die Routenzugauslastung bleibt im Rahmen (Ladefaktor ≈ 0,57, Fahrerbindung ≈ 61 % im Sollfall, `demo-szenario.md`, Abschn. 10). Die Gesamtkartenzahl der ersten Fassung ist im Repository nicht dokumentiert.
- Die Formel gilt für binomialverteilte Variantenzuordnung. Werden reale Perlenketten geglättet (Sequenzbildung), ist die Streuung kleiner, und der Sicherheitsbestand ist konservativ (A-21).
- Die Quellenlage ist offen: Grundformel nach Toyota `[Quelle prüfen: Monden 2012]`, σ-basierter Sicherheitsbestand nach üblichem Ansatz `[Quelle prüfen: z. B. Tempelmeier, Material-Logistik]`. Der Servicegrad von 99 % ist ein Planungsziel, kein belegter Branchenwert.
- Wer das Szenario ändert (Mix, Takt, Füllmengen, Zykluszeit), muss die Kartenzahlen neu berechnen. Das Werkzeug tut dies nicht automatisch.
