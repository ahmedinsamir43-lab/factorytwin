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

## M0 – Architektur und Planung

### Neu

- Architektur, Datenmodell, Backlog, Modellannahmen, Demo-Szenario (synthetisch, OEM-Sicht), ADR-0001 bis ADR-0009.
