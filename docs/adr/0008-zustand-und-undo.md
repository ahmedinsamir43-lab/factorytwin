# ADR-0008: Zustand-Stores mit Immer-Patches für Undo/Redo

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Der Layout-Editor benötigt Undo/Redo. Szenario, Laufzustand und UI-Zustand ändern sich mit sehr unterschiedlicher Frequenz: selten, 30 Hz und interaktiv.

## Entscheidung

- Getrennte Zustand-Stores (`scenarioStore`, `runStore`, `resultsStore`, `uiStore`), damit Snapshot-Updates mit 30 Hz keine Editor-Komponenten neu rendern.
- Editoränderungen laufen ausschließlich über Befehle, die mit Immer `produceWithPatches` angewendet werden. Patches und inverse Patches bilden die Historie, die auf 200 Schritte begrenzt ist (**Annahme**).
- Die PixiJS-Szene abonniert Stores selektiv und aktualisiert Objekte imperativ, nicht über React-Rendering.

## Alternativen

- _zundo (Zustand-Middleware):_ speichert vollständige Zustände. Bei großen Szenarien speicherintensiver und weniger präzise steuerbar. Verworfen.
- _Redux Toolkit:_ gleichwertig, aber Zustand ist Vorgabe und schlanker.

## Konsequenzen

- Alle Änderungen am Szenario sind nachvollziehbar und lassen sich bei Bedarf auch protokollieren, z. B. für einen Missionsverlauf.
