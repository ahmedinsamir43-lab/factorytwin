# ADR-0012: JIS-Sequenzmodell mit Perlenkette, Sequenzgestellen und Sequenzfehlern

Status: angenommen (M2) · Datum: 2026-12-04

## Kontext

Der Kabelsatz der Cockpit-Vormontage ist variantenspezifisch und wird aus Sicht eines OEM typischerweise Just-in-Sequence (JIS) angeliefert: Der Lieferant fertigt die Teile in der Reihenfolge der Montagelinie. Die Steuerungsprinzipien Kanban und Bestellpunkt bilden Sequenzen nicht ab, weil sie Mengen je Sachnummer und nicht Positionen je Einheit führen. Für M2 (US-208) war ein Modell nötig, das Abrufvorlauf, Reihenfolge, Gestellbildung, Transport und Sequenzfehler abbildet, ohne die Fertigung des Lieferanten zu simulieren.

## Entscheidung

- **Perlenkette:** Die Folge der Einheiten wird `lookahead = ⌈callOffLeadTimeS / Takt⌉` Takte vor dem Einsteuern festgelegt. Jede Einheit löst bei Festlegung den Sequenzabruf aus. Das Einsteuern folgt der Folge.
- **Sequenzgestell:** Der Lieferant füllt Gestelle mit `slotsPerCarrier` Positionen in Abrufreihenfolge. Ab vollständigem Gestell vergeht die Transferzeit `supplierTransitS` (in Betriebszeit des Werkskalenders, ADR-0014) bis zur Ankunft am Dock; die Anlieferung erfolgt in Abrufreihenfolge (FIFO). JIS-Lieferungen belegen kein Tor und erhalten keinen Torzuschlag.
- **Transport:** Ein Stapler bzw. FTS bringt das Gestell als Auftrag `jisRack` mit Linienvorrang (ADR-0011) vom Dock zur GLT-Bereitstellfläche am Verbauort. Das Leergestell wird im Doppelspiel mit der nächsten Zustellung zum Dock zurückgebracht, sonst mit einem eigenen Abholauftrag `jisEmpty` (Befund V-20).
- **Verbau:** Jede Entnahme nimmt genau die Position der Einheit nach Sequenznummer. Positionen sind je Einheit gekennzeichnet. Fehlt das nächste Gestell, entsteht ein Fehlteil (fehlende Sequenzposition).
- **Sequenzfehler:**
  - Vertauschung benachbarter Positionen (`swapProbability`): Sequenzkorrektur am Verbauort mit Zeitzuschlag `correctionS` (Standard Dreieck(30; 60; 120) s); übersprungene Positionen werden für die Folgeeinheiten zurückgelegt, kein Fehlteil. Überlappende Vertauschungen werden aufgelöst (Befund V-19).
  - Falschteil (`wrongPartProbability`): Fehlteil mit Notversorgung nach `emergencyS`.
- **Durchlaufzeit** zählt ab dem Einsteuern in die Linie, nicht ab dem Sequenzabruf (Befund K-neu-1, A-54).
- **Kennzahlen:** `jis.racksDelivered`, `jis.racksArrived`, `jis.racksAtLine`, `jis.positionsAtLine`, `jis.sequenceErrors`, `jis.corrections`, `jis.wrongParts`, `jis.missingPositionEvents`, `jis.emergencyDeliveries`.
- **Schemaregeln:** `pointOfUseId` muss eine GLT-Bereitstellfläche sein, `dockId` ein Dock, alle `partNos` Teile des Teilestamms; die Flotte benötigt einen Stapler oder ein FTS.

## Alternativen

- _Abruf als Bedarf je Sachnummer (Mengenmodell):_ einfacher, kann aber weder Reihenfolge noch Vertauschung noch fehlende Positionen abbilden. Verworfen.
- _Kanban mit Variantenkarten:_ bildet die Sequenz nicht ab und führt zu hohen Beständen bei vielen Varianten. Verworfen.
- _Fertigungssimulation des Lieferanten:_ genauer für Transferzeit und Sequenzfehler, aber nicht Gegenstand des Projekts. Die Fertigung wird durch eine Zeitverteilung ersetzt.
- _Rücktransport der Leergestelle zum Lieferanten:_ nicht abgebildet; Leergestelle verlassen das System am Dock (A-47).

## Konsequenzen

- Die Werte für Abrufvorlauf (130 min), Gestellgröße (10), Transferzeit, Vertauschungs- und Falschteilquote sind Annahmen (A-47, Abschnitt 2 der Modellannahmen); Fehlerquoten sind mit `[Quelle prüfen]` gekennzeichnet.
- Die Sequenztreue und die Positionserhaltung sind durch Validierungstests belegt (Prüflauf 8, `tests/validation/jis-sequence.test.ts`).
- Der Gestellbestand am Verbauort ist nicht durch eine Platzgrenze begrenzt, sondern ergibt sich aus Abruf und Entnahme (im Mittel ≈ 3, bei längerem Bandstillstand bis ≈ 10, A-47).
- Eine Losbildung beim Transport (mehrere Gestelle je Fahrt) ist nicht abgebildet.
