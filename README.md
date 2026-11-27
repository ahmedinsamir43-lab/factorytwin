# FactoryTwin

Browserbasierte, spielerisch bedienbare Simulationsumgebung für die Layoutplanung und die ereignisdiskrete Materialflusssimulation eines automobilen Vormontagebereichs (Arbeitstitel).

**Stand:** Meilenstein M0 – Architektur, Datenmodell und Backlog zur Abstimmung. Noch kein Anwendungscode.

| Dokument                                         | Inhalt                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| [docs/architektur.md](docs/architektur.md)       | Bausteine, Laufzeitsicht, Simulationskern, Wegfindung, Ordnerstruktur, Risiken |
| [docs/datenmodell.md](docs/datenmodell.md)       | Szenario-Schema, Laufzeit-Entitäten, Ereignisse, Kennzahlendefinitionen        |
| [docs/backlog.md](docs/backlog.md)               | User Stories M1–M5, Aufwand, Zeitplan, Demo-Drehbuch                           |
| [docs/demo-szenario.md](docs/demo-szenario.md)   | Synthetischer Referenzdatensatz Cockpit-Vormontage (OEM) mit Planungsrechnung  |
| [docs/modellannahmen.md](docs/modellannahmen.md) | Standardparameter mit Quelle und Status                                        |
| [docs/adr/](docs/adr/)                           | Architekturentscheidungen (ADR-0001 bis ADR-0009)                              |
| [docs/quellen.md](docs/quellen.md)               | Literatur, Normen, Richtlinien                                                 |

## Entwicklung

Voraussetzung: Node.js ≥ 22.

```bash
npm ci
```

```bash
npm run dev
```

```bash
npm run check
```

`npm run check` führt Formatierungsprüfung, Lint, Typprüfung und Tests mit Abdeckung aus. Den Produktions-Build erzeugt `npm run build`.

Hinweis: Neue Abhängigkeiten werden mit npm ≥ 11 installiert (`npx npm@11 install …`). Bei npm 10.9 tritt beim Auflösen der Peer-Abhängigkeiten von Vitest 5 ein interner Fehler auf; `npm ci` ist davon nicht betroffen.
