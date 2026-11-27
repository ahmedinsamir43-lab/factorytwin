# ADR-0004: Zeitdarstellung, Ereignisordnung und Zufallszahlenströme

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Läufe müssen über einen Seed bitgenau reproduzierbar sein. Varianten sollen mit gemeinsamen Zufallszahlen (CRN) vergleichbar sein. Deterministische Referenzfälle werden mit einer relativen Toleranz von 10⁻⁹ geprüft.

## Entscheidung

- **Zeit:** `float64` in Sekunden. Für die Anzeige wird die Uhrzeit aus dem Kalender abgeleitet.
- **Ereignisordnung:** binärer Min-Heap mit dem Schlüssel `(t, priority, seq)`. `seq` ist ein globaler, monoton steigender Einfügezähler.
- **Zufallszahlen:** xoshiro128\*\* (32-Bit-Arithmetik, exakt in JavaScript) mit Initialisierung über SplitMix32. Für jede stochastische Quelle gibt es einen eigenen Strom mit dem Seed `hash(baseSeed, replikation, quellenId)`.
- `Math.random()` und Wanduhrzeit sind im Kern verboten. Eine ESLint-Regel erzwingt das.

## Alternativen

- _Ganzzahlige Millisekunden:_ exakte Gleichheit, aber Rundungsfehler bei Fahrzeiten (Strecke/Geschwindigkeit) verletzen die 10⁻⁹-Toleranz der analytischen Gegenrechnung. Verworfen.
- _Ein globaler Zufallsstrom:_ einfacher, aber jede Modelländerung verschiebt alle Zufallszahlen, und CRN wird damit unwirksam. Verworfen.
- _Mersenne Twister:_ großer Zustand, in JS langsamer, keine Vorteile für diesen Zweck.

## Konsequenzen

- IEEE-754-Arithmetik ist in JavaScript deterministisch. Reproduzierbarkeit gilt daher über Plattformen hinweg, solange die Operationsreihenfolge gleich bleibt. `Math.exp` und `Math.log` sind nicht über alle Engines bitgleich spezifiziert. Reproduzierbarkeit wird deshalb je Browser-Engine zugesichert und ist geräteübergreifend als Limitation dokumentiert.
- Die Quellen-IDs müssen über Varianten hinweg stabil sein, da sie von Objekt-IDs abgeleitet werden.
