# ADR-0011: Gemeinsamer Transportpool für Stapler und FTS mit Vorrangklassen und Auftragsarten

Status: angenommen (M2) · Datum: 2026-12-04

## Kontext

Mit M2 transportieren Stapler und fahrerlose Transportsysteme (FTS) Großladungsträger (GLT) und Ladeeinheiten (LE) zwischen Wareneingang, Lager, Supermarkt, Bereitstellflächen, Leergutplatz und Dock (US-201 bis US-203, US-208, US-210, US-212). Die Aufträge konkurrieren um dieselben Fahrzeuge und dieselben Wege. Drei Fragen waren zu entscheiden:

- Welcher Auftrag wird zuerst bedient, wenn Torspitzen und Linienversorgung gleichzeitig Fahrzeuge verlangen?
- Welches freie Fahrzeug erhält den Auftrag?
- Welche Fahrzeugart darf welche Tätigkeit ausführen? Ein FTS kann in der Regel am Boden übergeben, aber keinen Auflieger be- und entladen und nicht im Regal ein- und auslagern (Hinweis `logistik-reviewer`, Durchlauf 5).

## Entscheidung

- **Ein Pool, eine Auftragswarteschlange** (`src/sim/model/intralogistics.ts`): Stapler und FTS (`kind: 'forklift' | 'agv'`) werden aus derselben Warteschlange bedient. Ein Fahrzeug ohne Fahrerpflicht (`requiresDriver: false`) ist unabhängig von der Besetzung einsatzfähig; ein Stapler benötigt eine zugeordnete Fahrerin bzw. einen zugeordneten Fahrer (ADR-0009).
- **Auftragsarten des Modells:** `replenish` (Nachschub Lager → Supermarkt bzw. Bereitstellfläche), `truckUnload`, `unload` (Einlagerung), `jisRack`, `jisEmpty`, `emptiesOut` (Leergut-Rückverladung).
- **Vorrangklassen:** Klasse 0 Linienversorgung (Nachschub an Bereitstellfläche bzw. Linienregal, JIS-Gestell), Klasse 1 Nachschub an den Supermarkt, Klasse 2 Entladung, Einlagerung, Leergut. Innerhalb einer Klasse gilt FCFS. Mit `control.forkliftDispatch: fcfs` ist der Vorrang abgeschaltet (alle Aufträge Klasse 0). Annahme A-32.
- **Disposition:** Ein freier Auftrag geht an das nächstgelegene freie Fahrzeug, das den gesamten Auftrag (Anfahrt zur Lastaufnahme und beladene Fahrt) auf freigegebenen Wegen fahren kann **und** darf. Begonnene Aufträge werden nicht verdrängt.
- **Zulässige Auftragsarten je Fahrzeugtyp** (`vehicleType.jobKinds`, A-51): `truck` (Auflieger be- und entladen; `truckUnload`, `emptiesOut`), `storageRack` (Regal ein- und auslagern; `unload` und `replenish` aus dem Lager), `floor` (Übergabe am Boden; übrige Aufträge). Standard: Stapler alle drei, FTS nur `floor`.
- **Schemaregeln:** Gibt es Anlieferungen, muss mindestens ein Fahrzeug im Pool `truck` ausführen dürfen; gibt es ein Bestellpunktverfahren, muss mindestens eines `storageRack` ausführen dürfen. Findet die Laufzeit für einen Auftrag kein geeignetes Fahrzeug, bricht sie mit einer Meldung ab, die Erreichbarkeit bzw. fehlende Auftragsart nennt.
- **Kennzahlen:** `forklift.utilization` bezieht sich nur auf bemannte Stapler, `agv.utilization` getrennt auf FTS (Befund H-neu-3, A-55).

## Alternativen

- _Getrennte Pools je Fahrzeugart:_ einfacher zu verstehen, verhindert aber die Aussage, ob ein zusätzliches FTS einen Stapler entlastet. Verworfen.
- _Vorrang durch Verdrängung laufender Aufträge:_ würde Torspitzen schneller auflösen, widerspricht aber der Praxis, einen begonnenen Transport zu beenden, und erzeugt Zwischenlagerungen. Nicht umgesetzt.
- _Globale Optimierung der Zuordnung (z. B. Tourenplanung):_ würde die Fahrstrecke senken, ist für den Planungszweck des Projekts zu aufwendig und weniger nachvollziehbar. Nicht umgesetzt.
- _Auftragsarten implizit aus der Fahrzeugart ableiten:_ verhindert Szenarien mit einem FTS, das Regalbedienung beherrscht. Verworfen zugunsten eines überschreibbaren Standards.

## Konsequenzen

- Ohne Vorrang verdrängen Torspitzen die Linienversorgung (Test `inbound.test.ts`); die Kennzahl `forklift.lineLeadTimeMeanMin` macht das sichtbar.
- Das Modell enthält keine FTS-Leitsteuerung und keine Schutzfelder. Zweistufige Versorgung mit Übergabeplatz vor dem Lager ist nicht abgebildet (A-51).
- Ein FTS im Fuhrpark benötigt freigegebene Wege (`allowedVehicleKinds` der Verkehrswege); im Demo-Szenario ist `VT-FTS` Katalogtyp, aber nicht im Fuhrpark.
- Die Zuordnung nach kürzester Anfahrt kann Fahrzeuge in ungünstigen Positionen zurücklassen; das gilt als Eigenschaft der Disposition, nicht als Fehler.
