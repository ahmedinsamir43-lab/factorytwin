# ADR-0009: Schichtmodell mit zuschaltbaren Schichten und Personalpools je Rolle

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Vorgabe des Auftraggebers ist ein 24-h-Betrieb in drei Schichten à 8 h. Nachtschichten sollen bei Bedarf hinzugefügt werden können, und je Schicht soll zusätzliches Personal einsetzbar sein. Schichtmodell und Personal sind zentrale Stellhebel der Kapazitätsplanung in der Automobilproduktion. Für die Bewertung von Varianten und Missionen müssen sie getrennt von Fördermitteln und Layout variierbar sein.

## Entscheidung

- **Schichtarten statt fester Tagespläne:** Ein Wochenplan ordnet jedem Wochentag aktive Schichtarten zu. Standard sind Früh, Spät und Nacht an Mo–Fr.
- **Abweichungen:** `extraShifts` schaltet einzelne Schichten in bestimmten Wochen zu, z. B. Sonntag-Nacht oder Samstag-Früh. `cancelledShifts` schaltet einzelne Schichten ab. Schichten über Mitternacht gehören zum Starttag.
- **Personal als Pools je Rolle:** Rollen sind Werker:in, Routenzugfahrer:in, Staplerfahrer:in, Kommissionierer:in und Wareneingang. Die Kopfzahl je konkreter Schicht ergibt sich aus der spezifischsten passenden Besetzungsregel (Woche > Wochentag > Schichtart > Standard). Zusätzliches Personal ist damit ein Eintrag in der Besetzungstabelle und keine Sonderlogik.
- **Zwei Bindungsarten:**
  - _Je Schicht_ (Werker → Station, Fahrer → Fahrzeug): Kapazität ist an das Betriebsmittel gekoppelt.
  - _Je Auftrag_ (Kommissionierung, Wareneingang): Personal wirkt als parallele Bedienkapazität.
- Fehlendes Personal erzeugt einen eigenen Zustand (`unstaffed`) und eine eigene Stillstandsursache (_Personalmangel_). Personalengpässe sind dadurch in Pareto und Kennzahlen von Fehlteilen und Störungen unterscheidbar.

## Alternativen

- _Personal implizit in Fördermitteln und Stationen:_ einfacher, macht „zusätzliches Personal“ aber nur über zusätzliche Betriebsmittel abbildbar und vermischt Personal- mit Investitionsentscheidungen. Verworfen.
- _Individuelle Mitarbeiter-Agenten mit Qualifikationsmatrix und Wegen:_ realistischer (Springer, Mehrfachqualifikation), aber deutlich aufwendiger. Als Could notiert.
- _Feste Tagespläne je Wochentag:_ das Zuschalten einzelner Nachtschichten erfordert dann Kopien ganzer Tagespläne und ist fehleranfällig. Verworfen.

## Konsequenzen

- Ein 24-h-Betrieb macht das System nicht terminierend. Die Auswertung erfolgt im eingeschwungenen Zustand über ganze Tages- bzw. Wochenperioden (Architektur, Abschn. 6.4).
- Kennzahlen werden je Schicht und Schichtart ausgewiesen. Personalkosten berücksichtigen Zuschläge für Nachtarbeit nach der Definition in ArbZG § 2. Die Zuschlagshöhe ist eine Annahme.
- Missionen können Kopfzahlen begrenzen (`maxHeadcount`) oder das Schichtmodell fixieren (`shiftPlanFixed`).
