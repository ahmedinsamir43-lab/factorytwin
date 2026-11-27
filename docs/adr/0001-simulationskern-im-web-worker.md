# ADR-0001: Simulationskern als UI-unabhängiges Modul im Web Worker

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext
Der Simulationskern muss bei 1000-facher Geschwindigkeit und bei Replikationsläufen rechnen, ohne die Oberfläche zu blockieren. Er muss außerdem vollständig unter Vitest testbar sein und ist der fachlich kritischste Teil des Projekts.

## Entscheidung
- Der Kern liegt unter `src/sim/` als reines TypeScript-Modul ohne Abhängigkeit zu DOM, React, PixiJS oder ECharts. ESLint erzwingt das in CI.
- Er läuft in einem dedizierten Web Worker. Die Kommunikation erfolgt über ein eigenes, typisiertes Nachrichtenprotokoll aus diskriminierten Unions in `src/sim/worker/protocol.ts`.
- Replikationen laufen in einem Worker-Pool.

## Alternativen
- *Kern im Hauptthread:* einfacher, aber die Oberfläche ruckelt bei hoher Last. Verworfen.
- *Comlink (RPC über Proxies):* weniger Boilerplate, verdeckt aber das Nachrichtenmodell und erschwert Streaming und Backpressure. Verworfen zugunsten eines expliziten Protokolls.
- *WebAssembly-Kern (Rust):* schneller, aber höhere Komplexität und zweite Toolchain. Für das Einzelprojekt unverhältnismäßig.

## Konsequenzen
- Szenario und Ergebnisse müssen strukturiert klonbar sein, also ohne Klasseninstanzen im Datenvertrag.
- Die Animation muss vom Simulationstakt entkoppelt werden: Segmentfahrten und Interpolation im Hauptthread (Architektur, Abschn. 5.2).
- Der Kern ist in Node ohne Browser testbar.
