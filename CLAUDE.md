# FactoryTwin – Arbeitsregeln für Claude

Diese Regeln gelten für jede Session in diesem Repository.

## Autonomer Arbeitsmodus

- Arbeite die Meilensteine und User Stories aus `docs/backlog.md` selbstständig und in der dort festgelegten Reihenfolge ab.
- Frage nicht nach Bestätigung bei Entscheidungen, die sich später ändern lassen. Triff eine begründete Annahme und dokumentiere sie in `docs/modellannahmen.md` oder als ADR unter `docs/adr/`.
- Halte nur in diesen Fällen an und frage nach:
  - Änderungen am Datenmodell, die bestehende Szenarien oder Dateiformate brechen
  - neue Abhängigkeiten mit unklarer oder einschränkender Lizenz oder kostenpflichtige Dienste
  - alles, was unter dem Namen des Autors veröffentlicht wird (Domain, Impressum, Texte über seine Person)
  - fachliche Widersprüche in `docs/`, die sich nicht durch eine begründete Annahme auflösen lassen

## Qualitätsschleife

Nach jeder abgeschlossenen User Story:

1. Implementierung mit Unit-Tests.
2. Bei Änderungen unter `src/sim/`: Subagent `sim-validator` aufrufen. Befunde selbst beheben und erneut prüfen, bis der Bericht „bestanden“ lautet. Nach drei erfolglosen Durchläufen den Befund im Pull Request offen dokumentieren und weiterarbeiten.
3. Bei neuen oder geänderten Szenarien, Standardparametern, Steuerungsprinzipien oder Fördermittelmodellen: Subagent `logistik-reviewer` aufrufen. Als `unrealistisch` bewertete Werte selbst korrigieren und in `docs/modellannahmen.md` begründen. `grenzwertige` Werte im Pull Request auflisten.
4. Bei Änderungen unter `src/ui/`: Subagent `ui-reviewer` aufrufen. Befunde der Stufen „Kritisch“ und „Hoch“ selbst beheben.
5. `npm run format:check`, `npm run lint`, `npm run typecheck` und `npm run test` müssen fehlerfrei durchlaufen.

Am Ende jedes Meilensteins:

6. Subagent `docs-writer` aufrufen.
7. Einen Pull Request erstellen. Nicht selbst mergen.

## Pull Requests

Je Meilenstein ein Pull Request mit dieser Beschreibung:

- **Umfang:** umgesetzte User Stories
- **Validierung:** Ergebnistabelle des `sim-validator`
- **Logistische Plausibilität:** Gesamturteil und grenzwertige Werte aus dem `logistik-reviewer`
- **UI-Review:** behobene und offene Befunde
- **Annahmen:** neu getroffene Annahmen mit Verweis auf die Dokumentation
- **Offene Punkte:** was nicht gelöst wurde und warum

Danach mit dem nächsten Meilenstein auf einem neuen Branch fortfahren, der auf dem aktuellen Stand aufbaut.

## Commits

Conventional Commits wie bisher, z. B. `feat(sim): …`, `fix(ui): …`, `docs(m2): …`, mit Verweis auf die User Story.
