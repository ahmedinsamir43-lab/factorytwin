# ADR-0016: Isometrische Ansicht als reine Projektion der 2D-Daten

Status: angenommen (M3) · Datum: 2026-12-04

## Kontext

US-309 verlangt einen Umschalter zwischen Draufsicht und isometrischer Ansicht. Die Projektion soll in `render/projection.ts` gekapselt sein, die Daten bleiben zweidimensional. Objekte erhalten eine typabhängige Höhe und werden als Quader dargestellt; Fahrzeuge und Zustände erscheinen wie in der Draufsicht. Bearbeitet wird nur in der Draufsicht, und bei 1000-fachem Zeitraffer sind mindestens 30 Bilder je Sekunde gefordert. Die Zeichenfläche (ADR-0002) bestand bisher aus einem Weltcontainer in Metern, den die Kamera verschiebt und gleichmäßig skaliert.

## Entscheidung

- **Projektion:** Isometrie im 2:1-Format der Spielegrafik, also Drehung um 45° und Stauchung der Tiefe auf die Hälfte. Bodenpunkte werden mit sx = √½·(x − y) und sy = √½/2·(x + y) abgebildet, Höhen mit dem Faktor √(2/3) senkrecht nach oben. Die Draufsicht ist die Identität. `projection.ts` stellt Projektion, Umkehrung für Bodenpunkte, umschließendes Rechteck, Quaderflächen, Zeichenreihenfolge und Punkt-in-Polygon-Test als reine Funktionen bereit und ist ohne Browser getestet.
- **Bodenebenen als lineare Abbildung:** Raster, Wege, Verkehrsauswertung, Objektgrundrisse, Fahrzeuge und Vorschau liegen in zwei Bodencontainern. Diese erhalten die Projektionsmatrix als Pixi-Transformation. Die vorhandenen Zeichenroutinen bleiben dadurch unverändert, und die Draufsicht ist pixelgleich zum bisherigen Stand.
- **Quader und Beschriftungen im Kameraraum:** Quader, Objektbeschriftungen, Stationssymbole, Füllstandsbalken und Fahrzeugetiketten werden an projizierten Ankerpunkten gezeichnet. So bleibt Text aufrecht und unverzerrt. Die Quader zeigen Deckfläche, rechte Seite und Vorderseite mit abgestufter Helligkeit der Objektfarbe (Faktor 0,78 bzw. 0,62). Sie werden nach dem Maleralgorithmus über die Summe der Mittelpunktkoordinaten sortiert; für sich nicht überlappende, achsparallele Grundrisse ergibt das eine verdeckungsrichtige Reihenfolge.
- **Höhen:** Die Darstellungshöhen je Objektart sind ein reines Darstellungsmerkmal (A-68) ohne Einfluss auf die Simulation.
- **Ansichtsmodus:** `viewMode` im UI-Store (nicht im Szenario, nicht gespeichert). In der Isometrie sind „Verkehrsweg zeichnen“, „Platzieren“ und das Verschieben auf der Zeichenfläche gesperrt, und das Werkzeug fällt auf „Auswählen“ zurück. Ein Klick auf einen Quader wählt das Objekt; Eigenschaften lassen sich weiter im Inspektor ändern. Regelverstoßmarken werden nur in der Draufsicht gezeigt, da sie dem Bearbeiten dienen.

## Alternativen

- _Echte 3D-Darstellung (three.js, WebGL-Kamera):_ zusätzliche Abhängigkeit und eine zweite Darstellungsschicht, deutlich über dem Aufwand von 5 h; für einen räumlichen Eindruck nicht erforderlich.
- _Vollständige Neuzeichnung aller Ebenen in projizierten Koordinaten:_ jede Zeichenroutine müsste die Projektion kennen, und die Draufsicht wäre nicht mehr unverändert. Die Matrix der Bodencontainer erreicht dasselbe mit einer Zeile.
- _Bearbeiten in der Isometrie:_ Ziehen und Rastern in einer gestauchten Ansicht ist fehleranfällig, und die Akzeptanzkriterien schließen es aus.

## Konsequenzen

- Neue Bodenelemente können ohne Kenntnis der Projektion gezeichnet werden. Elemente mit Text oder Höhe müssen dagegen im Kameraraum über `pt(x, y, z)` verankert werden.
- Der Maleralgorithmus über Mittelpunkte kann bei stark unterschiedlich großen, eng benachbarten Quadern in Einzelfällen falsch verdecken. Bei den Demo-Layouts tritt das nicht auf.
- Fahrzeuge werden auf dem Boden gezeichnet und von höheren Quadern nicht verdeckt. Das ist bewusst so, damit sie wie in der Draufsicht sichtbar bleiben.
- Gemessen im kopflosen Chromium mit Software-Rendering bei 1000-fachem Zeitraffer: 52 Bilder/s in der Isometrie gegenüber 42 Bilder/s in der Draufsicht (Demo-Szenario, 1440 × 900 px).
