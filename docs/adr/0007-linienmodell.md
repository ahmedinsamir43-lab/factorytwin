# ADR-0007: Linienmodell – synchron getaktet mit asynchronem Validierungsmodus

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Vormontagelinien in der Automobilindustrie werden überwiegend getaktet betrieben. Bandstillstände durch Fehlteile sind eine zentrale Kennzahl. Für die Validierung werden zudem klassische Warteschlangenmodelle (M/M/1, Tandem) benötigt.

## Entscheidung

- **Modus `synchronous` (Standard):** Ein Linienabschnitt taktet weiter bei t = max(t_letzter Takt + Taktzeit, Zeitpunkt, zu dem alle Stationen fertig sind und der Folgepuffer frei ist). Die Differenz zum nominalen Taktzeitpunkt wird als Stillstand gezählt und der verursachenden Station mit ihrem Zustand zugeordnet. Mögliche Ursachen sind Fehlteil, Störung, Taktüberschreitung, Blockiert und Unterversorgt. Bei mehreren Verursachern gilt die Station, die zuletzt fertig wird.
- **Modus `asynchronous`:** Jede Station bedient aus ihrem Eingangspuffer mit Blockierung nach der Bearbeitung (blocking after service). Die Einlastung erfolgt über eine Zwischenankunftszeit-Verteilung.
- Zwischen Linienabschnitten können Puffer mit begrenzter Kapazität liegen. Sie entkoppeln die Abschnitte.

## Alternativen

- _Nur asynchrone Linie:_ einfacher, bildet die Taktbindung realer Montagelinien aber nicht ab. Verworfen.
- _Kontinuierlich bewegtes Band mit Stationsgrenzen:_ realistischer (Arbeiten in die Folgestation), aber deutlich aufwendiger. Notiert als Limitation A-03.

## Konsequenzen

- Die Stillstandsursachenzuordnung muss eindeutig und getestet sein.
- Die Validierung „deterministische Fließlinie: TH = 1 / max(t_i)“ gilt im asynchronen Modus mit unbegrenzter Einlastung. Im synchronen Modus gilt TH = 1 / max(Taktzeit, max t_i).
