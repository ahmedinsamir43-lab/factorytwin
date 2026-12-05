# ADR-0015: Farbschema hell/dunkel über Farbtokens und Paletten

Status: angenommen (M3) · Datum: 2026-12-04

## Kontext

Auf Wunsch des Autors soll die Anwendung ein wählbares helles und dunkles Farbschema bieten (US-310). Bisher folgte nur die HTML-Oberfläche über eine Medienabfrage der Systemeinstellung. Die PixiJS-Zeichenfläche las das Schema einmal beim Start, und viele Farben waren direkt in `scene.ts`, `app.css` und `Inspector.tsx` kodiert. Ein Wechsel erforderte deshalb ein Neuladen, und Banner sowie Fahrzeugetiketten blieben im dunklen Schema hell. Die Dashboard-Diagramme aus M3 (ECharts) sollen von Beginn an beide Schemata unterstützen.

## Entscheidung

- **Präferenz:** `system | light | dark` im UI-Store, gespeichert unter `factorytwin.theme` im `localStorage`. Bei `system` wird der Schlüssel entfernt. Speicherfehler führen still auf `system` zurück.
- **Auflösung:** `useResolvedTheme()` verbindet die Präferenz mit `prefers-color-scheme` über `useSyncExternalStore`. Ein Systemwechsel wirkt damit ohne Neuladen.
- **HTML-Oberfläche:** `data-theme` und `color-scheme` am Wurzelelement. Alle Farben stehen als CSS-Tokens in genau zwei Blöcken (`:root` und `:root[data-theme='dark']`). Ein identischer Block in der Medienabfrage fängt nur den Fall ab, dass das Inline-Skript scheitert, etwa bei einer Content-Security-Policy ohne Inline-Skripte. Ein Test sichert die Gleichheit beider Blöcke. Ein Inline-Skript in `index.html` setzt `data-theme` vor dem ersten Zeichnen, damit kein helles Aufblitzen entsteht.
- **Zeichenfläche:** `CanvasTheme` in `src/render/palette.ts` enthält alle schemaabhängigen Farben. Das sind Objektflächen, Umrisse, Beschriftungen, Regalbalken, Fahrzeugteile und Etiketten. `FactoryScene.setTheme()` baut die statischen Ebenen und die Live-Ansichten mit den neuen Farben neu auf.
- **Zustandsfarben** (Station, Fahrzeugalarm, Stillstandsbanner) bleiben in beiden Schemata gleich. Wo Vorder- und Hintergrund gemeinsam festgelegt sind (Banner, Etikettplaketten, Legendenmarken), sind sie unabhängig vom Umfeld lesbar. Die semantische Codierung bleibt zwischen den Schemata gleich, sodass ein Nutzer nach dem Wechsel nichts neu lernen muss.
- **Halos und Plaketten auf der Zeichenfläche** liegen dagegen frei auf Halle oder Weg. Sie erhalten deshalb einen schmalen Außenring bzw. Rahmen in Text- bzw. Plakettenrandfarbe des jeweiligen Schemas. Dieser erreicht gegen Halle und Weg ≥ 3 : 1, während die Zustandsfarbe selbst gleich bleibt (UI-Review US-310, H-310-1). Ebenso hat der Füllstandsbalken bei niedrigem Bestand neben der Farbe einen breiten Rahmen als zweites Merkmal.
- **Objektflächen** haben untereinander und zur Wegfläche einen Farbabstand ΔE76 ≥ 10 und einen Umriss von 1 px in Bildschirmbreite.
- **Diagramme (ab US-301):** Die ECharts-Themen werden aus denselben Tokens abgeleitet und beim Schemawechsel neu gesetzt.
- **Prüfung:** `src/ui/theme-contrast.test.ts` berechnet die Kontraste nach WCAG 2.1 für alle Textpaare der Tokens und der Paletten (≥ 4,5 : 1) sowie für Grafikelemente gegen die Halle (≥ 3 : 1). Er prüft außerdem Grafikelemente gegen Wegfläche und Objektflächen sowie den Farbabstand der Objektflächen. Derselbe Test stellt sicher, dass außerhalb der Tokenblöcke sowie in `src/ui` und `src/render` (außer `palette.ts`) keine Farbwerte stehen.

## Alternativen

- _Nur Medienabfrage:_ kein manueller Wechsel möglich; die Akzeptanzkriterien verlangen einen Umschalter.
- _CSS-Filter (`invert`) für das dunkle Schema:_ verfälscht die semantischen Zustandsfarben und Fotos und erreicht keine kontrollierten Kontraste.
- _Farben der Zeichenfläche aus CSS-Variablen lesen (`getComputedStyle`):_ eine einzige Quelle wäre zwar möglich, koppelt aber den Renderer an das DOM und ist ohne Browser nicht testbar. Die Paletten bleiben deshalb in TypeScript; der Kontrasttest prüft beide Quellen.

## Konsequenzen

- Neue Farben dürfen nur als Token bzw. Palettenwert eingeführt werden. Der Kontrasttest schlägt sonst fehl.
- Der Schemawechsel baut die Zeichenfläche vollständig neu auf. Das dauert bei Demo-Größe nur einen Frame, ist aber kein inkrementelles Umfärben.
- Hell- und Dunkelwerte werden zweifach gepflegt (CSS und Palette). Abweichungen fallen im Kontrasttest nur auf, wenn sie Kontraste verletzen.
