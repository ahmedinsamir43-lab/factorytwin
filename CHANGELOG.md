# Changelog

Format in Anlehnung an [Keep a Changelog](https://keepachangelog.com/de/1.1.0/). Gegliedert nach Meilensteinen.

## [Unreleased] – M1 (MVP)

### Neu

- US-101: Projektgerüst mit Vite, React und TypeScript (strict); ESLint mit Abhängigkeitsregel für `src/sim`
  (keine UI-Bibliotheken, keine Wanduhr, kein `Math.random`); Prettier; Vitest mit Abdeckungsschwelle;
  CI (Formatierung, Lint, Typprüfung, Tests, Build) und Deployment auf GitHub Pages; i18n-Grundgerüst (DE/EN).
- US-102: Deterministische Event-Queue (Min-Heap, Ordnung time/priority/seq), Simulator mit
  Kausalitätsprüfung und Ereignisprotokoll-Hash; 10⁶ Ereignisse in ca. 0,9 s.
- US-103: Zufallszahlen xoshiro128\*\* mit SplitMix32, quellenbezogene Ströme (CRN-fähig);
  Verteilungen konstant, gleich, Dreieck, exponentiell, gestutzt normal, (gestutzt) lognormal,
  empirisch; alle per Inversion; analytische Momente; Zod-Schema mit Parameterprüfung.
- US-104: Statistikobjekte (Tally nach Welford, zeitgewichtet, Zustandszeiten) mit Rücksetzung zum
  Ende der Einschwingphase; Replikationen mit t-Konfidenzintervall und gepaarter Differenz (CRN);
  M/M/1-Integrationstest (λ = 0,8/min, μ = 1/min, 20 Replikationen): W = 4,96 min [4,82; 5,10],
  L = 3,97 [3,85; 4,10], analytisch 5 bzw. 4.
- Validierung des Simulationskerns durch `sim-validator` (`tests/validation/`, `docs/validierung.md`):
  M/M/1 bei ρ = 0,5 und 0,8, Little's Law, D/D/1, Reproduzierbarkeit, Kausalität, KI-Überdeckung.
- US-105: Szenario-Schema v1 (Zod) mit referenzieller Integrität und Fehlerbericht mit Pfad;
  JSON-Laden/Speichern mit Round-Trip-Test; Autosave-Logik; Demo-Szenario v0
  `scenarios/demo-cockpit.json` (synthetisch, OEM-Sicht).
- US-107: Wegegraph aus achsparallelen Verkehrswegsegmenten (Kreuzungen, T-Stöße, Einbahn,
  Andienpunkt-Anbindung, Fahrzeugartfreigabe); Dijkstra mit Pfadrekonstruktion und Wegetabelle;
  Property-Test gegen Bellman-Ford.
- US-108 bis US-110: Fabrikmodell mit synchron getakteter Linie (Stillstandsursachen Fehlteil und
  Taktüberschreitung), asynchronem Modus mit Puffern und Blockierung, Materialverbrauch nach Stückliste am
  Verbauort, Kanban-Regelkreisen (Auslöser onEmpty/onFirstPick), Routenzug nach Fahrplan mit
  Haltestellen, Leergutrücknahme und Kapazitätsgrenze, Kommissionierung im Supermarkt;
  Kennzahlen Ausbringung, DLZ, WIP, Little-Prüfung, Stillstand je Ursache, Fehlteilereignisse,
  Routenzugauslastung, Fahrweg, Ladefaktor; Erhaltungsprüfung je Bereitstellplatz.
- US-111: Worker-Protokoll und Laufsteuerung (Zeitraffer 1x–1000x, Pause, Einzelschritt, Lauf bis
  Ende) mit Snapshots; testbar ohne Browser über eine injizierte Uhr.
- Auswertungszeitraum halboffen [Einschwingende, Laufende) (Hinweis V-2).

## M0 – Architektur und Planung

### Neu

- Architektur, Datenmodell, Backlog, Modellannahmen, Demo-Szenario (synthetisch, OEM-Sicht), ADR-0001 bis ADR-0009.
