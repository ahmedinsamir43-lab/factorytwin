# ADR-0016: Isometrische Ansicht als reine Projektion der 2D-Daten

Status: angenommen (M3) · Datum: 2026-12-04

## Kontext

US-309 verlangt einen Umschalter zwischen Draufsicht und isometrischer Ansicht. Die Projektion soll in `render/projection.ts` gekapselt sein, die Daten bleiben zweidimensional. Objekte erhalten eine typabhängige Höhe und werden als Quader dargestellt; Fahrzeuge und Zustände erscheinen wie in der Draufsicht. Bearbeitet wird nur in der Draufsicht, und bei 1000-fachem Zeitraffer sind mindestens 30 Bilder je Sekunde gefordert. Die Zeichenfläche (ADR-0002) bestand bisher aus einem Weltcontainer in Metern, den die Kamera verschiebt und gleichmäßig skaliert.

## Entscheidung

- **Projektion:** Isometrie im 2:1-Format der Spielegrafik, also Drehung um 45° und Stauchung der Tiefe auf die Hälfte. Bodenpunkte werden mit sx = √½·(x − y) und sy = √½/2·(x + y) abgebildet, Höhen mit dem Faktor √(2/3) senkrecht nach oben. Die Draufsicht ist die Identität. `projection.ts` stellt Projektion, Umkehrung für Bodenpunkte, umschließendes Rechteck, Quaderflächen, Zeichenreihenfolge und Punkt-in-Polygon-Test als reine Funktionen bereit und ist ohne Browser getestet.
- **Bodenebenen als lineare Abbildung:** Raster, Wege, Verkehrsauswertung, Objektgrundrisse, Fahrzeuge und Vorschau liegen in zwei Bodencontainern. Diese erhalten die Projektionsmatrix als Pixi-Transformation. Die vorhandenen Zeichenroutinen bleiben dadurch unverändert, und die Draufsicht ist pixelgleich zum bisherigen Stand.
- **Quader und Beschriftungen im Kameraraum:** Quader, Objektbeschriftungen, Stationssymbole, Füllstandsbalken und Fahrzeugetiketten werden an projizierten Ankerpunkten gezeichnet. So bleibt Text aufrecht und unverzerrt. Die Quader zeigen Deckfläche, rechte Seite und Vorderseite mit abgestufter Helligkeit der Objektfarbe (Faktor 0,78 bzw. 0,62). Die Zeichenreihenfolge folgt einer topologischen Sortierung: Für überlappungsfreie, achsparallele Grundrisse liegt A hinter B, wenn A in x oder y vollständig vor B endet. Unter den jeweils freien Objekten und bei Zyklen (überlappende Grundrisse) entscheidet die Summe der Mittelpunktkoordinaten. Ein Test prüft 300 zufällige Layouts mit je 12 Objekten (UI-Review US-309 H2).
- **Höhen:** Die Darstellungshöhen je Objektart sind ein reines Darstellungsmerkmal (A-68) ohne Einfluss auf die Simulation.
- **Ansichtsmodus:** `viewMode` im UI-Store (nicht im Szenario, nicht gespeichert). In der Isometrie sind „Verkehrsweg zeichnen“, „Platzieren“ und das Verschieben auf der Zeichenfläche gesperrt, und das Werkzeug fällt auf „Auswählen“ zurück. Ein Klick auf einen Quader wählt das Objekt; Eigenschaften lassen sich weiter im Inspektor ändern. Auch Pfeiltasten, Drehen (R) und Löschen sind in der Isometrie gesperrt; Rückgängig und Wiederholen bleiben möglich. Regelverstöße erscheinen in beiden Ansichten: der gestrichelte Umriss auf dem Boden, das nummerierte Warnzeichen aufrecht an der hinteren Ecke der Deckfläche (UI-Review US-309 H1).
- **Beschriftung und Zustände:** Die Objektbeschriftung steht mittig auf der Deckfläche. Passt der Name nicht in die Raute (Breite (w + h)·√½ abzüglich zweier Texthöhen), wird die Kennung verwendet. Gleichartige Objekte werden einheitlich beschriftet oder nicht. Die Zustandsplakette einer Station steht links neben der Deckfläche, der Fehlteilzähler darunter. Der Füllstandsbalken eines Linienregals liegt auf halber Höhe der Vorderseite (UI-Review US-309 H3, H4). Statt des Maßstabsbalkens wird nur das Raster ausgewiesen (1 □ = 1 m), weil der Maßstab in der Isometrie richtungsabhängig ist.

## Alternativen

- _Echte 3D-Darstellung (three.js, WebGL-Kamera):_ zusätzliche Abhängigkeit und eine zweite Darstellungsschicht, deutlich über dem Aufwand von 5 h; für einen räumlichen Eindruck nicht erforderlich.
- _Vollständige Neuzeichnung aller Ebenen in projizierten Koordinaten:_ jede Zeichenroutine müsste die Projektion kennen, und die Draufsicht wäre nicht mehr unverändert. Die Matrix der Bodencontainer erreicht dasselbe mit einer Zeile.
- _Bearbeiten in der Isometrie:_ Ziehen und Rastern in einer gestauchten Ansicht ist fehleranfällig, und die Akzeptanzkriterien schließen es aus.

## Konsequenzen

- Neue Bodenelemente können ohne Kenntnis der Projektion gezeichnet werden. Elemente mit Text oder Höhe müssen dagegen im Kameraraum über `pt(x, y, z)` verankert werden.
- Überlappende Grundrisse (Regelverstoß) können falsch verdeckt dargestellt werden.
- Stützen und andere Hindernisse bleiben flache Bodenmarkierungen.
- Ansichtswechsel setzt den Ausschnitt auf „Ganze Halle“ zurück.
- Heatmap-Linien erscheinen in der Isometrie verkürzt (Projektion); die Klassen bleiben vergleichbar, die Linienbreiten der Legende gelten für die Draufsicht.
- Fahrzeuge werden auf dem Boden gezeichnet und von höheren Quadern nicht verdeckt. Das ist bewusst so, damit sie wie in der Draufsicht sichtbar bleiben.
- Gemessen im kopflosen Chromium mit Software-Rendering bei 1000-fachem Zeitraffer (Demo-Szenario): bei „Ganze Halle“ 47–53 Bilder/s in der Isometrie gegenüber 41–42 Bilder/s in der Draufsicht (1440 × 900 px). Gezoomt (etwa 2,3-fach) sinkt der Wert in der Isometrie auf 27–30 Bilder/s, in der Draufsicht auf 36 Bilder/s. Mit Grafikbeschleunigung ist ein höherer Wert zu erwarten; eine Messung auf Zielhardware steht aus. Bei Bedarf lässt sich die Quaderebene als Textur zwischenspeichern.
