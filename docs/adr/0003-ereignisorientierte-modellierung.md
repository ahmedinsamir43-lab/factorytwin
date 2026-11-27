# ADR-0003: Ereignisorientierte Modellierung mit expliziten Zustandsautomaten

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Ereignisdiskrete Simulationen lassen sich ereignisorientiert (Event Scheduling) oder prozessorientiert (Process Interaction, z. B. SimPy mit Generatoren) formulieren (Law 2015, Kap. 1.3).

## Entscheidung

Ereignisorientiert: Jede Komponente ist ein endlicher Zustandsautomat mit explizitem Zustand, der auf Ereignisse reagiert und Folgeereignisse plant.

## Begründung

- Zustände wie `working`, `missingPart` oder `waitingSegment` sind direkt Gegenstand von Auslastungsstatistik, Stillstandsursachen und Visualisierung. Explizite Zustände machen diese Auswertung trivial und prüfbar.
- Snapshots für die Animation lassen sich ohne Introspektion von Generator-Zuständen erzeugen.
- Unterbrechungen durch Störungen und Pausen werden als gewöhnliche Zustandsübergänge mit Stornierung modelliert.

## Alternativen

- _Prozessorientiert mit Generatoren:_ kompakter für sequenzielle Abläufe wie den Routenzugumlauf, aber Unterbrechungen sind fehleranfällig und der Zustand ist nicht direkt serialisierbar. Verworfen.

## Konsequenzen

- Mehr Code für längere Abläufe. Abhilfe: Routenzug und Stapler bekommen eine gemeinsame „Tour“-Abstraktion aus einer Folge von Aufgaben (fahren, halten, laden, entladen).
- Jeder Zustandsautomat erhält Unit-Tests für alle zulässigen Übergänge.
