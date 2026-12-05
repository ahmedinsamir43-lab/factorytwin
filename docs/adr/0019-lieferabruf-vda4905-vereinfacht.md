# ADR-0019: Vereinfachter Lieferabruf als Abrufmengen je Zeitfensterwiederholung

Status: angenommen (M6) · Datum: 2026-12-05

## Kontext

US-405 (Could) verlangt, einen vereinfachten Lieferabruf einzulesen und daraus Anlieferbedarfe zu erzeugen; Abnahmekriterien sind ein Format in Anlehnung an VDA 4905, die Abbildung auf Zeitfenster und die ausdrückliche Kennzeichnung als vereinfacht. Ein Lieferabruf nennt je Sachnummer Liefertermine und Mengen; das Modell kennt dagegen nur täglich wiederkehrende Anlieferzeitfenster (US-201) mit fester Ladung oder Abruf nach Verbrauch (A-31) und kein Lieferantenmodell. In M4 war die Story zurückgestellt worden, weil ein Lieferantenmodell mit Abrufhorizont gefehlt hätte.

## Entscheidung

- **Kein Lieferantenmodell:** Der Lieferabruf wird beim Einlesen auf die vorhandenen Zeitfenster abgebildet. Das Ergebnis sind Abrufmengen je Zeitfensterwiederholung in einem neuen, optionalen Feld `inbound.callOffSchedule`. Bestehende Szenarien und Dateien bleiben gültig (`schemaVersion` 1).
- **Format:** Satzstruktur der VDA-Empfehlung (511 Vorsatz, 512 Sachnummer mit optionaler Abladestelle, 513/514 bis zu fünf Paare aus Termin und Menge, 519 Nachsatz) als Textdatei mit Trennzeichen statt fester Feldlängen; Termine als ISO-Datum, VDA-Kurzdatum JJMMTT oder mit Uhrzeit (`src/io/vda4905.ts`).
- **Bezug auf den Kalender:** Der Nutzer gibt das Datum des Montags der Kalenderwoche 1 an (vorbelegt mit dem Montag der Woche des frühesten Termins); daraus und aus `calendar.startWeekday`/`startTime` ergibt sich die Simulationszeit eines Termins.
- **Abbildung (A-80):** Tagesmengen gleichmäßig auf die Wiederholungen innerhalb der Schichten am selben Tag, Termine mit Uhrzeit auf die späteste Wiederholung davor; kumulierte Rundung auf volle LE. Abweichungen erscheinen als Hinweise mit Menge.
- **Wirkung im Modell:** Bis zur letzten belegten Wiederholung eines Zeitfensters ersetzt der Abruf dessen Ladung; Wiederholungen ohne Menge fahren nicht an. Danach gilt die feste Ladung. Abruf nach Verbrauch und Lieferabruf schließen sich aus (Schemaregel); die Übernahme stellt `callOff` auf `fixed`.
- **Übernahme als Bearbeitungsschritt** mit `EditAction` `import`, rückgängig zu machen; in Missionen gesperrt wie der Stammdatenimport (ADR-0018).

## Alternativen

- _Lieferantenmodell mit Abrufhorizont und eigenen LKW je Termin:_ fachlich näher an der Praxis, aber deutlich aufwendiger als die geschätzten 3 h und ohne Gegenstück im übrigen Modell (Torbelegung, Auflieger-Pendel).
- _Mittelwert je Fenster in `load.units` schreiben:_ keine Datenmodelländerung, verliert aber die zeitliche Verteilung des Abrufs und damit den Zweck der Story.
- _Normgerechter Leser mit festen Feldlängen:_ ohne Zugriff auf die Originalspezifikation nicht belastbar umsetzbar; das vereinfachte Format ist in der Oberfläche als solches gekennzeichnet.

## Folgen

- Die Satzstruktur ist am Original der VDA-Empfehlung 4905 zu prüfen **[Quelle prüfen]**.
- Ohne Lieferantenmodell gelten Termine als Ankunftstermine; Transportzeiten, Fortschrittszahlen und Rückstände werden nicht abgebildet.
