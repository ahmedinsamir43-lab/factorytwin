# Arbeitsstände des sim-validator

`jis-sequence.test.ts.wip` stammt aus dem durch das Nutzungslimit unterbrochenen Prüflauf 8
(US-208). Der Test liest interne Felder der früheren JIS-Struktur (Positionen als Sachnummern,
Rücklage über `jisSpare`/`jisOrphan`) und ist mit Commit 437dfe7 (gekennzeichnete Positionen,
Sequenzkorrektur am Verbauort) noch nicht abgeglichen. Er ist deshalb nicht Teil der Testsuite.

Im nächsten Prüflauf: auf die neue Struktur umstellen, als `tests/validation/jis-sequence.test.ts`
aktivieren und diesen Ordner entfernen.
