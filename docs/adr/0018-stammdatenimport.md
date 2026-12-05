# ADR-0018: Stammdatenimport mit RFC-4180-Leser, Fehlercodes und rückgängig machbarer Übernahme

Status: angenommen (M4) · Datum: 2026-12-04

## Kontext

US-404 verlangt den Import von Teilestamm und Bedarfen (Stückliste je Station) aus CSV oder JSON mit Fehlerbericht. Typische Quellen sind Exporte aus Tabellenkalkulation oder ERP-Systemen: deutsche Excel-Exporte verwenden „;“ als Trennzeichen und häufig Windows-1252 statt UTF-8, Felder können Trennzeichen und Zeilenumbrüche in Anführungszeichen enthalten. Die Oberfläche ist zweisprachig, der Fehlerbericht muss daher unabhängig von der Sprache erzeugt werden. Das Szenarioschema bleibt unverändert (`schemaVersion` 1).

## Entscheidung

- **Kodierung:** `decodeText` (`src/io/master-data.ts`) liest Bytes zunächst strikt als UTF-8 (`fatal: true`) und fällt bei ungültigen Sequenzen auf Windows-1252 zurück. Die erkannte Kodierung wird angezeigt. Ein UTF-8-BOM wird entfernt.
- **Eigener RFC-4180-Leser:** `src/io/csv-read.ts` liest Felder in Anführungszeichen mit Trennzeichen, verdoppelten Anführungszeichen und Zeilenumbrüchen. Leerzeilen und Kommentarzeilen mit „#“ (wie im CSV-Export, A-67) werden übersprungen. Jede Zeile trägt ihre Zeilennummer in der Datei.
- **Trennzeichenerkennung:** `detectDelimiter` zählt „;“, Tabulator und „,“ in der ersten Datenzeile außerhalb von Anführungszeichen; das häufigste gewinnt, bei Gleichstand „;“.
- **Spaltenzuordnung:** Synonyme der Kopfzeile ordnen Spalten Feldern zu (`autoMapping`); die Zuordnung ist im Dialog änderbar.
- **Fehlercodes statt Texten:** Der Import liefert je Fehler Zeile, Feld und einen Code (`RowErrorCode`, etwa `unmapped`, `empty`, `notInt`, `unknownContainer`, `duplicate`). Die Oberfläche übersetzt ihn über `import.err.<code>`. Die Zod-Prüfung der Zeilen gibt ihre Codes als Meldung zurück.
- **Übernahme als Bearbeitungsschritt:** `applyRecords` ergänzt oder ersetzt Teilestamm bzw. Stückliste; die Übernahme läuft über `apply` des Szenario-Stores als ein Schritt mit `EditAction` `import` und ist mit Undo/Redo rückgängig zu machen. Das Ergebnis wird gegen das Szenarioschema geprüft. „Ergänzen“ überschreibt gleiche Schlüssel und überspringt fehlerhafte Zeilen, „Ersetzen“ ist nur mit fehlerfreier Datei möglich (A-76).
- **Sperre in Missionen:** Solange eine Mission läuft, ist die Übernahme gesperrt, weil Teilestamm und Stückliste in Missionen fest sind und der Score sonst seine Aussage verlöre. Der Dialog nennt den Grund.

## Alternativen

- _CSV-Bibliothek:_ zusätzliche Abhängigkeit für einen kleinen Funktionsumfang; der Leser ist mit Tests (`src/io/csv.test.ts`, `src/io/master-data.test.ts`) abgedeckt. Eine Bibliothek wäre bei Bedarf austauschbar.
- _Nur UTF-8:_ einfacher, scheitert aber an deutschen Excel-Exporten (Umlaute würden als Fehlerzeichen übernommen).
- _Dateiendung oder Auswahl für das Trennzeichen:_ fehleranfälliger als Erkennung aus der Kopfzeile; die Erkennung kann bei Dateien mit nur einer Spalte irren.
- _Fehlertexte im Importmodul:_ verhindert die Übersetzung und koppelt Fachlogik an die Sprache.
- _Übernahme außerhalb des Verlaufs:_ ein fehlerhafter Import ließe sich nicht zurücknehmen.

## Konsequenzen

- Neue Fehlerarten brauchen einen Code und je einen Text in beiden Sprachen.
- Die Kodierungserkennung beruht auf der Gültigkeit als UTF-8; andere Kodierungen als UTF-8 und Windows-1252 werden nicht unterstützt.
- Mengen sind ganze Zahlen; Regelkreise, Varianten und Layout sind kein Importgegenstand, Kanban-Kartenzahlen werden nicht neu berechnet (Grenzen in A-76).
- Der vereinfachte Lieferabruf (US-405, `docs/datenmodell.md`, Abschn. 5) ist nicht Teil dieser Entscheidung; er wurde in M6 umgesetzt (ADR-0019).
