# ADR-0019: Vereinfachter Lieferabruf als Abrufmengen je Zeitfensterwiederholung

Status: angenommen (M6) · Datum: 2026-12-05

## Kontext

US-405 (Could) verlangt, einen vereinfachten Lieferabruf einzulesen und daraus Anlieferbedarfe zu erzeugen; Abnahmekriterien sind ein Format in Anlehnung an VDA 4905, die Abbildung auf Zeitfenster und die ausdrückliche Kennzeichnung als vereinfacht. Ein Lieferabruf nennt je Sachnummer Liefertermine und Mengen; das Modell kennt dagegen nur täglich wiederkehrende Anlieferzeitfenster (US-201) mit fester Ladung oder Abruf nach Verbrauch (A-31) und kein Lieferantenmodell. In M4 war die Story zurückgestellt worden, weil ein Lieferantenmodell mit Abrufhorizont gefehlt hätte.

## Entscheidung

- **Kein Lieferantenmodell:** Der Lieferabruf wird beim Einlesen auf die vorhandenen Zeitfenster abgebildet. Das Ergebnis sind Abrufmengen je Zeitfensterwiederholung in einem neuen, optionalen Feld `inbound.callOffSchedule`. Bestehende Szenarien und Dateien bleiben gültig (`schemaVersion` 1).
- **Format:** Satzstruktur der VDA-Empfehlung (511 Vorsatz, 512 Sachnummer mit optionaler Abladestelle, 513/514 bis zu fünf Paare aus Termin und Menge, 519 Nachsatz) als Textdatei mit Trennzeichen statt fester Feldlängen; Termine als ISO-Datum, VDA-Kurzdatum JJMMTT oder mit Uhrzeit (`src/io/vda4905.ts`).
- **Bezug auf den Kalender:** Der Nutzer gibt als Bezugsdatum den Montag der Simulationswoche 1 an; andere Wochentage werden abgewiesen, der Dialog zeigt den daraus folgenden Simulationsbeginn (vorbelegt mit dem Montag der Woche des frühesten Termins); daraus und aus `calendar.startWeekday`/`startTime` ergibt sich die Simulationszeit eines Termins.
- **Abbildung (A-80):** Tagesmengen gleichmäßig auf die Wiederholungen innerhalb der Schichten am selben Tag, Termine mit Uhrzeit auf die späteste Wiederholung davor; kumulierte Rundung auf volle LE. Abweichungen erscheinen als Hinweise mit Menge. Eine Menge 0 ist ein Abruftermin ohne Lieferung und verlängert die Wirkung des Abrufs bis zu diesem Termin.
- **Wirkung im Modell (je Sachnummer):** Für jede abgerufene Sachnummer ersetzt der Abruf deren Anlieferung bis zu ihrem letzten Abruftermin (geplante Zeit der letzten Abrufzeile über alle Zeitfenster); alle übrigen Sachnummern werden unverändert angeliefert, nach fester Ladung oder nach Verbrauch. Eine Zeitfensterwiederholung fährt nur dann nicht an, wenn ihre Ladung erst durch den Abruf leer wird. Die Anlieferart `callOff` bleibt bei der Übernahme unverändert; beim Abruf nach Verbrauch gilt eine abgerufene Sachnummer im Abrufzeitraum als angeliefert, sodass sie nicht doppelt bestellt wird. Diese Festlegung ersetzt den ersten Entwurf (Ersetzung der gesamten Fensterladung), den der `logistik-reviewer` als unrealistisch bewertet hatte, weil nicht abgerufene Sachnummern ausgeblieben wären.
- **Schichtfreie Zeit:** Fällt eine Wiederholung mit Abrufmenge in schichtfreie Zeit (auch durch Lieferverzug), wird die Menge auf die nächste Wiederholung desselben Zeitfensters innerhalb der Schicht übertragen (H-40). Nicht angefahrene Wiederholungen und übertragene LE werden als Kennzahlen ausgewiesen (H-41).
- **Entfernen:** Ein aktiver Abruf wird im Menü gekennzeichnet und lässt sich im Dialog als eigener Bearbeitungsschritt entfernen.
- **Übernahme als Bearbeitungsschritt** mit `EditAction` `import`, rückgängig zu machen; in Missionen gesperrt wie der Stammdatenimport (ADR-0018).

## Alternativen

- _Lieferantenmodell mit Abrufhorizont und eigenen LKW je Termin:_ fachlich näher an der Praxis, aber deutlich aufwendiger als die geschätzten 3 h und ohne Gegenstück im übrigen Modell (Torbelegung, Auflieger-Pendel).
- _Mittelwert je Fenster in `load.units` schreiben:_ keine Datenmodelländerung, verliert aber die zeitliche Verteilung des Abrufs und damit den Zweck der Story.
- _Normgerechter Leser mit festen Feldlängen:_ ohne Zugriff auf die Originalspezifikation nicht belastbar umsetzbar; das vereinfachte Format ist in der Oberfläche als solches gekennzeichnet.

## Folgen

- Ohne Lieferantenmodell gelten Termine als Ankunftstermine; Transportzeiten, Fortschrittszahlen, Rückstände und Freigaben (Satzart 515) werden nicht abgebildet. Termine vor dem Simulationsbeginn entsprächen in der Praxis einem sofort zu liefernden Rückstand; das Modell verwirft sie mit Hinweis.
- Die Uhrzeit im Termin ist eine Erweiterung in Anlehnung an den Feinabruf nach VDA 4915; der Lieferabruf selbst kennt nur Tages-, Wochen- und Monatstermine.
