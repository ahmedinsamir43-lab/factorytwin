# ADR-0014: Betriebszeit als Bezugsgröße für Takt, Fahrplan, Ausfälle und Auslastung

Status: angenommen (M2) · Datum: 2026-12-04

## Kontext

Mit dem Schichtkalender (US-206, ADR-0009) gibt es Pausen und schichtfreie Zeit. Für jede zeitabhängige Größe des Modells war festzulegen, ob sie in Kalenderzeit oder in Betriebszeit (Kalenderzeit ohne Pausen und schichtfreie Zeit) läuft. Eine uneinheitliche Wahl erzeugte im Prüflauf 7 einen Fehler: Der Routenzug-Fahrplan lief in Kalenderzeit, der Linientakt in Betriebszeit. Fiel eine Abfahrt in eine Pause, wurde sie verspätet nachgeholt; im Demo-Szenario ergaben sich 2,13 statt 2,00 Umläufe je Betriebsstunde und eine um 2,11 Einheiten/h niedrigere Ausbringung gegenüber dem Dauerbetrieb (Befund V-18).

## Entscheidung

- **Betriebszeit** gilt für: Linientakt, Bearbeitung an Stationen, Routenzug-Fahrplan (A-48), Ausfalluhren von Stationen und Fahrzeugen (A-07), JIS-Transferzeit des Lieferanten (A-47), Stillstandsanteil `stopShare` und Auslastung (A-11).
- **Kalenderzeit** gilt für: Reparaturen (sie laufen in Pausen und schichtfreier Zeit weiter, A-41), geplante Störereignisse (`atS` in Sekunden ab Kalenderbeginn), LKW-Zeitfenster und Kennzahlen „je Stunde“. Zusätzlich gibt es `throughputPerOperatingH` je Betriebsstunde.
- **Unterbrechung:** Pausen und schichtfreie Zeit unterbrechen laufende Aufgaben mit preempt-resume (A-08); Pausen mit `scope: line` betreffen nur die Montagelinie (A-09).
- Ressourcen werden über ein gemeinsames Unterbrechungsmodell (`Breakdown`) angehalten, das Störung, Pause, schichtfreie Zeit und fehlende Besetzung als Haltegründe führt; die Aufgabe wird erst nach Ende aller Haltegründe fortgesetzt.

## Alternativen

- _Alles in Kalenderzeit:_ bildet einen festen Uhrzeitfahrplan ab, verschiebt aber den Linientakt gegen den Fahrplan und verfälscht Vergleiche von Betriebszeiten. Im Prüflauf 7 als Ursache von V-18 identifiziert.
- _Fahrplan in Kalenderzeit mit Verschiebung bei Pausen nach dem Muster `line.due`:_ gleichwertig zur gewählten Lösung für Pausen mit Scope `all`; die Betriebszeit-Variante ist einfacher und nicht von der Pausenlage abhängig.
- _Ein Kalender je Ressource:_ erlaubt versetzte Pausen je Rolle, ist aber deutlich aufwendiger. Als Erweiterung notiert (A-09).

## Konsequenzen

- Fahrplan und Linie bleiben synchron; ein fester Uhrzeitfahrplan ist nicht abbildbar (A-48).
- Kennzahlen müssen ihre Bezugsbasis nennen (Kalender- oder Betriebszeit); das Dashboard erläutert sie per Definition.
- Ausfälle treten in Pausen nicht auf, laufende Reparaturen enden aber unabhängig von der Pause (A-07, A-41).
- Bei Pausen mit `scope: line` hat die Logistik im Modell keine Pause, während die Pausenzeit von der bezahlten Zeit abgezogen wird (A-09, A-42).
