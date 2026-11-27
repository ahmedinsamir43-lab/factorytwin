# ADR-0005: Zod-Schemas als einziger Datenvertrag

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Szenarien werden gespeichert, importiert (JSON, CSV, Lieferabruf), zwischen Hauptthread und Worker übertragen und versioniert. Typen und Laufzeitvalidierung dürfen nicht auseinanderlaufen.

## Entscheidung

Alle persistierten und importierten Strukturen werden als Zod-Schemas in `src/domain/schema/` definiert. Die TypeScript-Typen werden mit `z.infer` abgeleitet. Jedes Szenario trägt eine `schemaVersion`, und Migrationen liegen als reine Funktionen in `src/domain/migrations/`.

## Alternativen

- _Handgeschriebene Interfaces + JSON Schema:_ doppelte Pflege. Verworfen.
- _io-ts / Valibot:_ gleichwertig. Zod ist verbreiteter und liefert gute Fehlermeldungen für den Importbericht.

## Konsequenzen

- Fachliche Konsistenzregeln (Σ Mixanteile = 1, referenzierte IDs existieren, Andienpunkt liegt auf einem Weg) werden als `superRefine` bzw. in `domain/layout-rules` geprüft und mit Pfad gemeldet.
- Der Kern erhält ausschließlich validierte Szenarien.
