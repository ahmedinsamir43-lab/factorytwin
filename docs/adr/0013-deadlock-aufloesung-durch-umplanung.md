# ADR-0013: Deadlock-Auflösung durch Umplanung des Fahrzeugs mit dem geringsten Vorrang

Status: angenommen (M2) · Datum: 2026-12-04

## Kontext

ADR-0006 legt die Segmentreservierung mit FIFO-Warteschlange fest und sieht vor, Deadlocks zu erkennen und durch Umplanung zu lösen. Die Erkennung (US-204) arbeitet über Zyklen im Wartegraphen. Mit US-213 war die Auflösung umzusetzen. Der erste Entwurf löste die Umplanung innerhalb des Aufrufs der Wegeanfrage aus. Der Prüflauf 8 des `sim-validator` zeigte, dass das Fahrzeug danach dieselbe gesperrte Kante erneut anforderte: Der angefragte Schritt war bereits aus dem Plan genommen, die Umplanung begann hinter der gesperrten Kante, und der Aufrufer setzte den gesperrten Schritt wieder vorn ein (Befund V-22, hoch).

## Entscheidung

- **Erkennung** beim Beginn jeder Wartephase; markiert werden alle Fahrzeuge der stark zusammenhängenden Komponente (Befund V-17).
- **Auflösung als eigenes Ereignis zum selben Zeitpunkt** (`resolveDeadlock`), das nach der Rückkehr der Wegeanfrage verarbeitet wird. Der Fahrschritt bleibt damit während der Anfrage im Plan.
- **Wahl des Fahrzeugs:** Kandidaten sind Zyklusmitglieder, die noch auf die protokollierte Kante warten. Der Vorrang bestimmt die Reihenfolge: leeres Flurförderzeug (0) vor beladenem (1) vor Routenzug (2); bei Gleichstand das im Fuhrpark später aufgeführte Fahrzeug.
- **Umplanung** per A\* ab dem aktuellen Standort des Fahrzeugs auf dem Wegegraphen, bei Ausschluss der gesperrten Kante (`src/sim/routing/astar.ts`). Gelingt sie, verlässt das Fahrzeug die Warteschlange (`withdraw`), der Eintrag im Protokoll erhält `resolvedBy`, und `traffic.deadlocksResolved` zählt die Auflösung.
- **Ohne Ausweichweg** (z. B. Einbahnring) bleibt das Fahrzeug wartend, das Protokoll enthält keinen Eintrag `resolvedBy`, und `traffic.deadlocksOpen` zählt den Fall. Als ungelöst gilt eine Verklemmung, wenn keine Umplanung möglich war (Befund H-neu-1, A-56).
- **Oberfläche:** Der Verklemmungshinweis erscheint nur für ungelöste Fälle; gelöste Fälle sind als Kennzahl sichtbar.

## Alternativen

- _Umplanung innerhalb der Wegeanfrage:_ umgesetzt und wegen V-22 verworfen.
- _Zeitfensterreservierung der gesamten Route (konfliktfreie Planung):_ vermeidet Deadlocks, ist für das Projekt zu aufwendig (ADR-0006, als Erweiterung notiert).
- _Zurückrollen der Reservierung (Rücksetzen auf die vorige Kante):_ erfordert Rückwärtsfahrt und Fahrdynamik, die das Modell nicht enthält (A-02).
- _Erkennen und nur Protokollieren (Stand US-204):_ Fahrzeuge blockieren bis Laufende, die Kennzahlen werden unbrauchbar. Als Rückfall für den Fall ohne Ausweichweg beibehalten.

## Konsequenzen

- Der Verkehrsfluss nach einer Umplanung kann zu einem Umweg führen; die Wartezeitbilanz bleibt erhalten (Test `deadlock-replanning.test.ts`).
- Ein ungelöster Deadlock macht ein Ergebnis unbelastbar, weil die beteiligten Fahrzeuge bis Laufende stehen; die Kachel `traffic.deadlocksOpen` ist deshalb als Warnung hervorgehoben.
- Im Demo-Layout entsteht auch bei Sättigung (Kapazität 1, Einbahnring, bis 40 Stapler) kein Deadlock, weil Fahrzeuge an jedem Andienpunkt das Netz verlassen (Hinweis Prüflauf 8). Die Auflösung ist daher an synthetischen Layouts validiert, nicht am Demo-Szenario.
- Die Umplanung ist nur für Fahrschritte vorgesehen; ein Fahrzeug, das zwischen zwei Aufträgen steht, wird wie jedes andere behandelt.
