# ADR-0006: Wegenetz als Segmentgraph mit Reservierung

Status: vorgeschlagen (M0) · Datum: 2026-11-27

## Kontext

Fördermittel sollen auf Verkehrswegen fahren, sich gegenseitig blockieren können und Fahrwege für Heatmap und Von-Nach-Matrix liefern. Wegbreiten sind nach ASR A1.8 zu prüfen.

## Entscheidung

- Verkehrswege sind **achsparallele Segmente** mit Mittellinie, ganzzahliger Breite, Richtung, zulässigen Fahrzeugtypen, Geschwindigkeitsgrenze und Kapazität. Die Grundfläche für die Kollisionsprüfung wird daraus abgeleitet.
- Die Kompilierung erzeugt einen gerichteten Graphen. Knoten liegen an Enden, Kreuzungen und Andienpunkt-Projektionen.
- Statische kürzeste Wege werden per Dijkstra als Distanzmatrix berechnet, Umplanungen zur Laufzeit per A* mit Manhattan-Heuristik.
- **Blockierung:** Jede Kante hat eine Kapazität je Richtung, standardmäßig ⌊Länge / (Fahrzeuglänge + 1 m)⌋, mindestens 1 (**Annahme**). Ein Fahrzeug reserviert vor der Einfahrt und wartet sonst in einer FIFO-Warteschlange.
- **Deadlock-Behandlung:** Erkennung über Zyklen im Wartegraphen, Auflösung durch Umplanung des Fahrzeugs mit der niedrigsten Priorität, sonst Protokollierung als Kennzahl.

## Alternativen

- _Zellbasiertes Wegenetz (jede Wegzelle ein Knoten):_ einfach zu zeichnen, aber mehrspurige Wege erzeugen parallele Pfade, die Breitenprüfung ist uneindeutig und der Graph wird groß. Verworfen.
- _Kontinuierliche Kollisionsvermeidung (Agentenbewegung):_ realistischer, aber nicht ereignisdiskret und deutlich aufwendiger. Verworfen.
- _Zeitfensterreservierung der gesamten Route_ (konfliktfreie Routenplanung, wie in FTS-Leitsteuerungen): vermeidet Deadlocks, ist aber für das Projekt zu komplex. Als Erweiterung notiert.

## Konsequenzen

- Gegenverkehr auf schmalen beidseitigen Wegen kann zu Deadlocks führen. Das Demo-Szenario verwendet Einbahn-Ringe.
- Fahrdynamik ist vereinfacht (Modellannahme A-02).

## Umsetzung (M2, US-204)

- Modul `src/sim/routing/traffic.ts` (`TrafficControl`), gemeinsam genutzt von Routenzügen und Staplern. Kapazitätsregel und Vereinfachungen: Modellannahme A-34.
- Die Kapazität wird für gemischte Flotten als Belegungslänge geführt: Σ(Fahrzeuglänge + 1 m) ≤ Kantenlänge. Für eine homogene Flotte entspricht das der Regel ⌊Länge / (Fahrzeuglänge + 1 m)⌋.
- Ein Deadlock wird beim Beginn jeder Wartephase per Tiefensuche im Wartegraphen erkannt; Kanten des Wartegraphen führen zu allen Belegenden der gewünschten Kante und zu den vorausfahrenden Wartenden. Die Auflösung durch Umplanung folgt mit US-213.
- Kennzahlen: `traffic.waitEvents`, `traffic.waitTotalMin`, `traffic.waitMeanS`, `traffic.deadlocks`, `traffic.waitingAtEnd`; je Kante `edgeWaitS`, Protokoll `deadlocks` im Laufergebnis.
