# ADR-0017: Missionen als Programmbestandteil mit Restriktionssperre und gepaarter Zielprüfung

Status: angenommen (M4) · Datum: 2026-12-04

## Kontext

US-402 verlangt Missionen mit Zielen, Restriktionen und Budget, eine Zielprüfung über die untere Grenze des Konfidenzintervalls, im Editor erzwungene Restriktionen und einen Score mit Aufschlüsselung. Das Datenmodell (Abschn. 4) skizziert eine `Mission` mit Zielen, Restriktionen und Bewertung. Bisher fehlten Bedienelemente für Kartenzahl, Routenzugzyklus, Fahrzeuganzahl und Personal, also gerade die Hebel, auf die sich Restriktionen beziehen. Das Szenarioschema soll unverändert bleiben (`schemaVersion` 1).

## Entscheidung

- **Missionen im Programm, nicht in der Szenariodatei:** `src/game/mission.ts` definiert das Missionsschema mit Zod, `src/game/missions.ts` die vier Missionen (Fehlteile, Logistikkosten, Bestand am Verbauort, Routenzugausfall; A-75, A-78). Eine Mission verweist auf das Demo-Szenario als Ausgangslage und setzt Kostensätze der Fahrzeugarten und optional Störereignisse (US-403). Das Szenarioschema bleibt unverändert; gespeicherte Szenarien enthalten keinen Missionszustand.
- **Ausgangslage über `prepareBaseline`:** `prepareBaseline` (`src/game/costs.ts`) kopiert das Demo-Szenario, überschreibt die Kostensätze der Fahrzeugtypen und ersetzt die geplanten Störereignisse der Ausgangslage durch die der Mission (`disruptions`); fehlt das Feld, bleiben die Störereignisse der Ausgangslage erhalten. Die so vorbereitete Ausgangslage dient sowohl als Startstand des Editors als auch als Vergleichsbasis der Zielprüfung.
- **Planungshebel als reine Funktionen:** `src/domain/planning/levers.ts` ändert ein Szenario so, dass es gültig bleibt (A-71). Der Szenario-Store ruft sie über `apply` auf. Damit laufen Hebel durch Undo/Redo und durch dieselbe Prüfung wie Layoutänderungen.
- **Restriktionssperre im Szenario-Store:** Eine Mission hängt beim Start eine Prüfung (`guard`) ein. `apply(label, recipe)` liefert einen Wahrheitswert: `false`, wenn die Prüfung die Änderung ablehnt, sonst `true` (auch bei einer Änderung ohne Wirkung). Abgelehnt wird jede Änderung, die eine Restriktion neu verletzt oder weiter verschärft; der Store hinterlegt dann eine Ablehnung mit Gründen für die Oberfläche. Änderungen, die eine Verletzung abbauen, bleiben zulässig. Die Bezeichnung einer Änderung ist eine strukturierte `EditAction` (Art, betroffenes Objekt bzw. Regelkreis, Rolle, Fahrzeugtyp; auch `import`), optional neben dem Verlaufstext; die Oberfläche übersetzt sie mit Bezeichnungen statt interner IDs (`src/ui/mission-text.ts`). Implizit ist der Versuchsrahmen fest, weil die Zielprüfung gemeinsame Zufallszahlen voraussetzt. `load` entfernt die Prüfung; Laden eines anderen Szenarios beendet die Mission.
- **Gepaarte Zielprüfung:** Der Missions-Store rechnet die Ausgangslage einmal je Mission und jeden Planungsstand mit denselben (seed, r) im Worker-Pool. Relative Ziele werden über die Differenzen Xᵣ − f · Bᵣ geprüft (A-73).
- **Kosten und Score als reine Funktionen auf Kennzahlen:** `src/game/costs.ts` und `src/game/evaluate.ts` leiten die Kostenkennzahlen `game.*` je Replikation ab (A-72) und bewerten Ziele, Restriktionen und Score (A-74). Der Simulationskern bleibt unverändert; `game/` nutzt aus `sim/` nur die Statistikfunktionen und die Typen der Replikationsergebnisse.

## Alternativen

- _Missionen als Teil des Szenarios (`scenario.mission`):_ würde das Schema erweitern und Missionen in geteilte Szenariodateien tragen; Restriktionen ließen sich durch Bearbeiten der Datei umgehen.
- _Restriktionen nur prüfen statt sperren:_ einfacher, widerspricht aber dem Akzeptanzkriterium „im Editor erzwungen“.
- _Unabhängige Läufe für Ausgangslage und Planungsstand:_ breitere Intervalle, sodass knappe Verbesserungen erst mit deutlich mehr Replikationen nachweisbar wären.
- _Kosten im Simulationskern:_ Fahrzeug- und Kapitalkosten hängen nicht vom Ablauf ab und lassen sich aus Betriebsstunden und Investitionen nachträglich berechnen; der Kern bliebe ohne Nutzen komplexer.

## Konsequenzen

- Missionen sind ohne Datenmigration erweiterbar. Neue Restriktionsarten brauchen einen Fall in `checkConstraints` und einen Text in der Oberfläche.
- Die Missionswerte sind an das Demo-Szenario v1 gebunden (A-75) und mit dem finalen Demo in M5 neu zu kalibrieren; `src/game/missions.test.ts` schlägt dann fehl, wenn eine Mission unlösbar oder trivial wird.
- Der Missionszustand ist nicht persistent: Nach einem Neuladen der Seite ist der Planungsstand wiederhergestellt, die Mission aber beendet.
