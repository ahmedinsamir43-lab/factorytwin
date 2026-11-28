# ADR-0002: PixiJS (2D-Draufsicht) statt Three.js

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Die Hallendarstellung soll ein Rasterlayout editierbar machen, zahlreiche Objekte und Fahrzeuge flüssig animieren und Overlays wie Heatmap, Spaghetti-Diagramm und Regelverstöße zeigen. Zur Wahl stehen PixiJS und Three.js.

## Entscheidung

PixiJS mit orthogonaler 2D-Draufsicht. Die Projektion ist in `render/projection.ts` gekapselt, damit eine isometrische Darstellung als reine Koordinatentransformation ergänzt werden kann. Sie ist als US-309 in M3 fest eingeplant (Entscheidung des Autors vom 2026-11-28): Umschaltbarer Ansichtsmodus; editiert wird weiterhin in der Draufsicht.

## Begründung

- Die Planungsaufgabe ist zweidimensional: Hallenlayouts werden fachlich als Draufsicht geplant und bewertet, z. B. Spaghetti-Diagramm und Von-Nach-Beziehungen. Eine dritte Dimension liefert für Wegbreiten, Flächen und Fahrwege keinen Erkenntnisgewinn.
- PixiJS bietet Sprite-Batching, eingebaute Trefferprüfung bzw. Event-System und einfache Ebenenverwaltung. Das senkt den Aufwand für den Editor deutlich.
- Three.js erfordert Kamera, Beleuchtung, Raycasting für die Auswahl und 3D-Assets. Das ist Mehraufwand ohne fachlichen Nutzen im gegebenen Zeitrahmen.

## Alternativen

- _Three.js (3D oder isometrisch):_ optisch eindrucksvoller, aber aufwendiger. Verworfen.
- _Canvas 2D / SVG:_ SVG skaliert bei vielen animierten Objekten schlecht, Canvas 2D fehlen Batching und Szenengraph. Verworfen.

## Konsequenzen

- Visuelle Wirkung entsteht über klare Symbolik, Zustandsfarben und Overlays, nicht über 3D.
- Der Viewport (Zoom, Pan) wird selbst implementiert oder über eine zu PixiJS v8 kompatible Bibliothek gelöst. Die Entscheidung fällt in US-106.
