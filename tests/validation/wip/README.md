# Arbeitsstände des sim-validator

`empties-return.test.ts.wip` stammt aus Prüflauf 9 (US-210). Der Fall „Standzeit = Anfahrt + Entladung +
Rückverladung“ schlägt absichtlich fehl und belegt Befund V-23: Bei der Leergut-Rückverladung wird das Tor zu
Beginn der letzten Leergut-Abgabe frei statt an deren Ende (Abweichung genau 20 s). Nach Behebung von V-23
die Datei als `tests/validation/empties-return.test.ts` aktivieren und diesen Ordner entfernen.
