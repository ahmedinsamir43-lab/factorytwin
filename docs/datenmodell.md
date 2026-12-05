# FactoryTwin – Datenmodell

Status: **freigegeben (M0), nachgeführt auf den Stand M2**; umgesetzt in `src/domain/schema/scenario.ts` (Schema, `schemaVersion: 1`) · Stand: 2026-12-04

**Umsetzungsstand:** Die Typdarstellungen in Abschnitt 1 geben den tatsächlichen Stand des Zod-Schemas wieder. Felder und Typen des ursprünglichen Entwurfs (M0), die das Schema nicht enthält, sind unter „Nicht umgesetzt (Entwurf)“ am Ende des jeweiligen Abschnitts aufgeführt. Bei Abweichungen gilt das Schema.

Das Datenmodell gliedert sich in drei Ebenen:

1. **Szenario** (`Scenario`): persistierbare Eingabe, als Zod-Schema in `src/domain/schema/` definiert (ADR-0005). Aus dem Schema werden die TypeScript-Typen abgeleitet.
2. **Simulationsmodell** (`SimModel`): aus dem Szenario kompilierte Laufzeitstruktur im Worker. Es wird nicht persistiert.
3. **Ergebnisse** (`RunResult`, `ExperimentResult`): Kennzahlen, Zeitreihen und Matrizen, exportierbar als JSON und CSV.

Die Typen werden hier in TypeScript-Notation dargestellt. Dies dient der Abstimmung und ist noch kein Anwendungscode.

## 0 Konventionen

| Größe              | Einheit                                 | Bemerkung                               |
| ------------------ | --------------------------------------- | --------------------------------------- |
| Länge, Koordinaten | m                                       | 1 Rasterzelle = 1 m × 1 m               |
| Zeit, Dauer        | s                                       | Simulationszeit ab Kalenderbeginn       |
| Geschwindigkeit    | m/s                                     | Anzeige zusätzlich in km/h              |
| Menge              | Stück (`pcs`) bzw. Ladungsträger (`LT`) | Teile werden in Stück gebucht           |
| Kosten             | EUR                                     | Investition einmalig, Betrieb je Stunde |
| Rate               | 1/h in der Anzeige, 1/s intern          |                                         |

- **IDs** sind sprechende Strings mit Präfix, eindeutig je Szenario, z. B. `ST-030`, `RZ-1`, `SM-1`, `P-4711`.
- **Sachnummern** werden als String geführt, da sie in der Praxis führende Nullen, Leerzeichen und Indizes enthalten können.
- **Wahrscheinlichkeitsverteilungen** werden einheitlich über `Dist` beschrieben (s. 1.1).

## 1 Szenario (persistiert)

```ts
interface Scenario {
  schemaVersion: 1;
  meta: ScenarioMeta;
  layout: Layout;
  catalog: {
    containerTypes: ContainerType[];
    vehicleTypes: VehicleType[];
  };
  parts: Part[]; // Teilestamm
  products: ProductVariant[]; // Erzeugnisvarianten mit Mixanteil (mindestens eine)
  bom: BomLine[]; // Stücklistenbezug je Station
  lines: AssemblyLine[];
  supply: SupplyPolicy[]; // Steuerungsprinzip je (Sachnummer, Verbauort)
  fleet: Vehicle[];
  tuggerRoutes: TuggerRoute[];
  inbound?: {
    windows: InboundWindow[];
    callOff?: 'fixed' | 'consumption'; // Standard fixed (A-31)
    callOffSchedule?: CallOffSchedule; // Lieferabruf (US-405, A-80); wirkt je Sachnummer
  };
  calendar?: ShiftModel; // ohne Kalender: Dauerbetrieb
  personnel?: { roles: PersonnelRole[]; staffing: Staffing[] }; // ohne Personal: unbegrenzt besetzt
  disruptions?: Disruption[]; // geplante Störereignisse (US-209)
  economics?: Economics;
  control?: {
    forkliftDispatch?: 'linePriority' | 'fcfs'; // Standard linePriority (A-32)
    recoveryS?: Dist; // Bergezeit eines gestörten Fahrzeugs, Standard Dreieck(3; 5; 10) min (A-40)
    replacementDelayS?: Dist; // Meldezeit bis zum Ersatzauftrag, Standard Dreieck(5; 8; 15) min (A-40)
  };
  program: { kind: 'mix' };
  rules: LayoutRuleConfig;
  experiment: ExperimentConfig;
}

interface ScenarioMeta {
  id: string;
  name: string;
  description: string;
  perspective: 'OEM' | 'TIER1';
  synthetic: boolean; // true: Datensatz vollständig synthetisch
  assumptionsNote?: string; // Freitext: szenariospezifische Annahmen
}
```

**Nicht umgesetzt (Entwurf):** `meta.createdAt` und `meta.modifiedAt`; `outbound` (Warenausgang mit Abholterminen; die Leergut-Rückverladung ist stattdessen über `dock.emptiesFromId` abgebildet); `program.kind: 'sequence'` mit `sequence` und `frozenZoneUnits`. `calendar`, `personnel`, `economics`, `inbound`, `disruptions` und `control` sind optional; fehlen sie, gilt Dauerbetrieb ohne Personalbindung, ohne Anlieferung und ohne Störereignisse.

### 1.1 Verteilungen

```ts
type Dist =
  | { kind: 'const'; value: number }
  | { kind: 'uniform'; min: number; max: number }
  | { kind: 'triangular'; min: number; mode: number; max: number }
  | { kind: 'exponential'; mean: number }
  | { kind: 'normalTrunc'; mean: number; sd: number; min: number; max: number }
  | { kind: 'lognormal'; mean: number; cv: number; min?: number; max?: number }
  | { kind: 'empirical'; points: Array<{ value: number; cumProb: number }> };
```

### 1.2 Kalender und Schichtmodell

```ts
type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7; // ISO 8601, 1 = Montag
interface ShiftModel {
  startWeekday: Weekday; // Wochentag bei t = 0
  startTime?: string; // Uhrzeit bei t = 0 ("hh:mm")
  shiftTypes: ShiftType[]; // Schichtarten (mindestens eine)
  weekPlan: Array<{ weekday: Weekday; shiftTypeIds: string[] }>; // Regelbetrieb
  extraShifts?: Array<{ week: number; weekday: Weekday; shiftTypeId: string }>; // Zusatzschichten
  cancelledShifts?: Array<{ week: number; weekday: Weekday; shiftTypeId: string }>; // einzelne Ausfälle
}
interface ShiftType {
  id: string;
  name: string; // „Frühschicht“, „Spätschicht“, „Nachtschicht“
  start: string;
  end: string; // "22:00"–"06:00": Ende ≤ Beginn bedeutet Folgetag
  breaks: Array<{ start: string; durationS: number; scope?: 'all' | 'line' }>; // Standard 'all'
}
```

**Nicht umgesetzt (Entwurf):** `horizonWeeks`. Der Kalender wird für die Laufdauer des Experiments kompiliert; die Überlappungsprüfung im Schema umfasst mindestens zwei Wochen und alle Wochen mit Zusatzschichten.

**Standard:** Drei Schichtarten (Früh 06–14, Spät 14–22, Nacht 22–06 Uhr), alle drei an Mo–Fr aktiv. Das ergibt einen 24-h-Betrieb an fünf Tagen.

- **Nachtschicht abschalten:** Die Schichtart wird für einzelne Wochentage aus dem `weekPlan` entfernt. So entsteht ein 2-Schicht-Betrieb für diese Tage.
- **Bei Bedarf zuschalten:**
  - dauerhaft über den `weekPlan`
  - für einzelne Wochen über `extraShifts`, z. B. Sonntag-Nacht als Wochenanlauf oder Samstag-Früh als Sonderschicht
- **Schichten über Mitternacht** zählen zu dem Tag, an dem sie beginnen.
- **Validierung:** Aktive Schichten dürfen sich nicht überlappen. Lücken zwischen Schichten sind zulässig und gelten als betriebsfreie Zeit. Schichtarten müssen eindeutig sein, Beginn und Ende dürfen nicht gleich sein, und alle in Wochenplan, Zusatz- und Ausfallschichten sowie Besetzungsregeln referenzierten Schichtarten müssen definiert sein.
- **Nachtarbeit:** Eine Schicht gilt als Nachtschicht, wenn sie mehr als zwei Stunden der Nachtzeit von 23 bis 6 Uhr umfasst (ArbZG § 2 Abs. 3 und 4). Dieses Merkmal wird abgeleitet und steuert den Kostenzuschlag (s. 1.9).

`scope = 'line'` heißt, dass nur die Montagelinie pausiert und die Logistik weiterarbeitet (versetzte Pausen). Der Standardwert ist `'all'`, eine **Annahme**.

### 1.2a Personal je Schicht

```ts
type PersonnelRoleId = 'assembler' | 'tuggerDriver' | 'forkliftDriver' | 'picker' | 'receiving';
interface PersonnelRole {
  id: PersonnelRoleId; // je Rolle höchstens ein Eintrag
  name: string;
  costEurPerH: number; // Grundkosten je Personalstunde
}
interface Staffing {
  shiftTypeId: string | '*';
  weekday: Weekday | '*';
  week?: number; // gesetzt = gilt nur in dieser Woche
  headcount: Partial<Record<PersonnelRoleId, number>>;
}
```

**Auflösung der Kopfzahl:** Für jede konkrete Schicht (Woche, Wochentag, Schichtart) gilt je Rolle der _spezifischste_ passende `Staffing`-Eintrag. Die Rangfolge ist Woche vor Wochentag vor Schichtart vor `'*'`.

- Die Grundbesetzung wird mit `'*'` definiert.
- **Zusätzliches Personal je Schicht** entsteht durch einen spezifischeren Eintrag. Beispiel: `{ shiftTypeId: 'N', weekday: '*', headcount: { picker: 2 } }` setzt in allen Nachtschichten zwei statt einer Kommissionierkraft ein.
- Zusatzschichten aus `extraShifts` übernehmen die Besetzung ihrer Schichtart, sofern kein eigener Eintrag existiert.

**Bindung an Ressourcen:**

| Rolle                            | Bindung    | Wirkung                                                                                                                                                                                                                                                |
| -------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `assembler`                      | je Schicht | Jede Station benötigt `requiredWorkers` Werker:innen (Standard 1). Stationen werden in Linienreihenfolge besetzt. Eine unbesetzte Station hat den Zustand `unstaffed`; die synchrone Linie steht dann mit der Ursache _Personalmangel_.                |
| `tuggerDriver`, `forkliftDriver` | je Schicht | Ein Fahrzeug mit `requiresDriver` ist nur mit zugeordneter Fahrerin oder zugeordnetem Fahrer einsatzfähig. Die Zuordnung erfolgt nach der Prioritätsliste der Fahrzeuge. Ein zusätzlicher Fahrer macht ein weiteres vorhandenes Fahrzeug einsatzfähig. |
| `picker`                         | je Auftrag | Kommissionieraufträge im Supermarkt bzw. Sequenzierbereich laufen parallel bis zur Kopfzahl, weitere warten in einer FIFO-Warteschlange.                                                                                                               |
| `receiving`                      | je Auftrag | Entladung am Wareneingang parallel bis zur Kopfzahl                                                                                                                                                                                                    |

Die Bindungsart ist je Rolle im Modell festgelegt (Tabelle oben) und kein Feld des Schemas. Besetzungsregeln, die ohne Eintrag für eine Rolle bleiben, führen zu den Standards aus A-45 (eine Kommissionierkraft je Routenzug, eine Wareneingangskraft je Tor).

Beim Schichtwechsel werden Aufträge von Rollen mit Bindung je Auftrag zu Ende geführt. Erst danach wird die neue Kopfzahl wirksam (**Annahme**). Mehrfachqualifikation, etwa Fahrerinnen und Fahrer, die auch kommissionieren, sowie Springer:innen an der Linie gehören nicht zum Umfang (Backlog: Could).

### 1.3 Layout

```ts
interface Layout {
  widthM: number;
  depthM: number; // Hallenabmessung, ganzzahlig
  objects: LayoutObject[];
  ways: TrafficWay[];
  obstacles: Array<{ id: string; kind: 'column' | 'wall'; rect: Rect }>;
}
// Alle Rect-Werte: x, y ≥ 0 und w, h ≥ 1, jeweils ganzzahlig
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
} // in Zellen = m
type Rotation = 0 | 90 | 180 | 270;

interface LayoutObjectBase {
  id: string;
  name: string;
  rect: Rect;
  rotation: Rotation;
  accessPoints: AccessPoint[]; // Andienpunkte (Übergabe zu Fördermitteln)
}
interface AccessPoint {
  id: string;
  local: { x: number; y: number }; // relativ zur linken oberen Ecke, vor Rotation; Raster 0,5 m
  role: 'load' | 'unload' | 'both';
}

type LayoutObject =
  | (LayoutObjectBase & {
      type: 'dock'; // Wareneingang (US-201)
      doors: number;
      unloadTimePerUnitS?: Dist; // Entladezeit je LE, Standard const 60 s (A-35)
      forkliftsPerDoor?: number; // gleichzeitig entladende Stapler je Tor, Standard 1 (Heckentladung)
      truckOverheadS?: Dist; // Torzuschlag je LKW vor Entladebeginn, Standard const 600 s
      emptiesFromId?: string; // Leergutplatz, aus dem nach der Entladung zurückverladen wird (US-210)
      emptiesPerTrip?: number; // Leer-LT je Spiel bei der Rückverladung (Stapel), Standard 1 (A-57)
      emptiesLoadTimeS?: Dist; // Beladezeit je Leergutspiel im Auflieger, Standard wie unloadTimePerUnitS (A-57)
    })
  | (LayoutObjectBase & {
      type: 'storage'; // Lager (US-201)
      storageKind: 'highBay' | 'block';
      capacityLT: number; // Kapazität in Lagerplätzen (Ladeeinheiten), trotz Feldname nicht in LT (A-30)
      handlingTimeS: Dist; // Zuschlag je Ein- bzw. Auslagerung
      slots: Slot[]; // Bestand je Sachnummer
    })
  | (LayoutObjectBase & { type: 'supermarket'; pickTimePerLtS: Dist; slots?: Slot[] }) // ohne slots: unbegrenzt nachversorgt (A-10)
  | (LayoutObjectBase & { type: 'station'; lineId: string }) // Geometrie der Taktstation
  | (LayoutObjectBase & { type: 'lineRack'; stationId: string; slots: Slot[] }) // KLT-Linienregal am Verbauort
  | (LayoutObjectBase & { type: 'stagingArea'; stationId: string; slots: Slot[] }) // GLT-Bereitstellfläche bzw. JIS-Platz (A-19)
  | (LayoutObjectBase & { type: 'buffer'; capacityUnits: number })
  | (LayoutObjectBase & { type: 'emptiesArea'; capacityLT: number })
  | (LayoutObjectBase & { type: 'shipping' })
  | (LayoutObjectBase & { type: 'parking' });

interface Slot {
  partNo: string;
  maxFullLT: number; // ≥ 1
  initialFullLT: number; // ≤ maxFullLT
}
```

**Nicht umgesetzt (Entwurf):** `accessPoint.handlingTimeS`; Objekttyp `sequencingArea` (die JIS-Sequenzierung findet beim Lieferanten statt und wird über `jisPolicy.supplierTransitS` abgebildet, ADR-0012); Objekttyp `charging`.

```ts
// Fortsetzung Layout

interface TrafficWay {
  id: string;
  from: { x: number; y: number }; // Mittellinie, achsparallel, Raster 0,5 m
  to: { x: number; y: number };
  widthM: number; // ganzzahlig ≥ 1
  usage: 'vehicle' | 'pedestrian' | 'mixed';
  direction: 'both' | 'forward'; // forward = Einbahn von → nach
  allowedVehicleKinds: VehicleKind[];
  speedLimitMps?: number;
  capacityVehicles?: number; // je Richtung und Teilsegment; Standard: Belegungslänge (A-34)
}
```

**Begründung für die Wegdarstellung:** Ein Verkehrsweg ist ein Segment aus Mittellinie und Breite, keine Menge von Rasterzellen. Diese Darstellung erlaubt eine eindeutige Graphableitung und eine direkte Breitenprüfung nach ASR A1.8. Die belegte Grundfläche wird für die Kollisionsprüfung abgeleitet (ADR-0006).

### 1.4 Teilestamm, Ladungsträger, Stückliste

```ts
interface ContainerType {
  id: string; // z. B. "KLT-4147"
  class: 'KLT' | 'GLT'; // Klein- bzw. Großladungsträger
  designation: string; // z. B. "VDA-KLT 4147"
  outerMm: { l: number; w: number; h: number };
  foldable: boolean; // relevant für Leergutvolumen
}
// outerMm: l, w, h ganzzahlig und > 0
interface Part {
  partNo: string; // Sachnummer
  description: string;
  containerTypeId: string;
  qtyPerContainer: number; // Füllmenge
  variantSpecific: boolean; // true → variantenabhängiger Verbrauch (JIS-Kandidat)
}
interface ProductVariant {
  id: string;
  name: string;
  mixShare: number;
} // Σ mixShare = 1
interface BomLine {
  productVariantId: string | '*'; // '*' = alle Varianten
  stationId: string;
  partNo: string;
  qtyPerUnit: number; // Verbrauch je Fahrzeug/Modul
}
```

**Nicht umgesetzt (Entwurf):** `containerType.tareKg`, `part.unitWeightKg`. Sachnummern sind eindeutig; Ladungsträgertyp, Variante, Station und Sachnummer einer Stücklistenzeile müssen existieren; die Summe der Mixanteile ist 1 (Toleranz 10⁻⁹).

### 1.5 Montagelinie und Stationen

```ts
interface AssemblyLine {
  id: string;
  name: string;
  mode: 'synchronous' | 'asynchronous';
  taktTimeS: number; // > 0; nur bei synchronous wirksam
  stations: StationSpec[]; // mindestens eine, in Linienreihenfolge
  buffersBetween?: number[]; // nur asynchron: Puffer zwischen Station i und i+1, Länge = Stationen − 1; 0 = Blockierung
  release: { kind: 'takt' } | { kind: 'arrival'; interArrivalS: Dist }; // Einlastung
  outputBufferUnits: number; // Ausgangspuffer, ≥ 0
}
interface StationSpec {
  id: string;
  name: string;
  processTimeS: Dist; // z. B. Dreieck um Austaktungsgrad · Takt
  requiredWorkers?: number; // Werker:innen je Schicht, Standard 1 (≥ 0)
  failure?: FailureSpec;
}
interface FailureSpec {
  mtbfS: Dist;
  mttrS: Dist;
}
```

**Nicht umgesetzt (Entwurf):** `LineSegment` mit Abschnittspuffern (ersetzt durch `buffersBetween`), `StationSpec.bufferIn` und `FailureSpec.basis`. Die Ausfalluhr zählt immer in Betriebszeit (A-07, ADR-0014).

`StationSpec` gehört zur `AssemblyLine`. Die Geometrie der Station liegt im Layoutobjekt `type: 'station'`. Beide sind über die ID verknüpft, sodass Logik und Geometrie getrennt bleiben.

### 1.6 Steuerungsprinzipien

```ts
type SupplyPolicy =
  | {
      kind: 'kanban';
      partNo: string;
      pointOfUseId: string; // Linienregal (lineRack)
      sourceId: string; // Supermarkt
      cards: number; // ≥ 1; bei onEmpty ≥ 2 (A-28); ≤ Regalkapazität
      trigger: 'onEmpty' | 'onFirstPick';
      tuggerRouteId: string;
    }
  | {
      kind: 'reorderPoint'; // Bestellpunktverfahren (s, Q), US-202/US-203
      partNo: string;
      pointOfUseId: string; // GLT-Bereitstellfläche oder Supermarkt
      sourceId: string; // Lager, das die Sachnummer führt
      reorderPointLT: number; // s ≥ 1: Auslösung, wenn die Bestandsposition s unterschreitet (IP < s, A-53)
      orderQtyLT: number; // Q ≥ 1; s + Q ≤ Platzkapazität maxFullLT
      emptiesToId?: string; // Leergutplatz für das Leergut im Doppelspiel (nur GLT)
    }
  | {
      kind: 'jis'; // Just-in-Sequence vom Lieferanten, US-208 (ADR-0012)
      partNos: string[]; // Varianten der Teilefamilie, gemischt in Sequenz auf einem Gestell
      pointOfUseId: string; // GLT-Bereitstellfläche (stagingArea)
      dockId: string; // Dock, an dem die Gestelle ankommen
      callOffLeadTimeS: number; // Abruf je Einheit vor dem Verbau, > 0
      slotsPerCarrier: number; // Sequenzgestell mit n Plätzen
      supplierTransitS: Dist; // vom vollständigen Gestell bis zur Ankunft am Dock (Betriebszeit)
      swapProbability: number; // je Position, 0 bis 1: Vertauschung mit der Nachbarposition
      wrongPartProbability?: number; // je Position, 0 bis 1: Falschteil, Standard 0
      correctionS?: Dist; // Zeitzuschlag Sequenzkorrektur, Standard Dreieck(30; 60; 120) s
      emergencyS: Dist; // Notversorgung bei Falschteil
    }
  | { kind: 'unlimited'; partNo: string; pointOfUseId: string }; // Teil unbegrenzt verfügbar (Platzhalter, A-19)
```

**Nicht umgesetzt (Entwurf):** `kind: 'jit'`; `carrier` an den Steuerungsprinzipien (Fahrzeugwahl ergibt sich aus dem Transportpool, ADR-0011, bzw. aus `tuggerRouteId`); `reorderPoint.locationId` (ersetzt durch `pointOfUseId`); `jis.partNo`, `jis.sourceId`. Der Verbauort einer `unlimited`-Versorgung ist ein Linienregal oder eine Bereitstellfläche.

### 1.7 Fördermittel

```ts
type VehicleKind = 'tugger' | 'forklift' | 'agv';
interface VehicleType {
  id: string;
  kind: VehicleKind;
  name: string;
  speedEmptyMps: number;
  speedLoadedMps: number;
  capacity: { unit: 'KLT' | 'GLT'; amount: number }; // Routenzug: Anhänger × Plätze
  lengthM: number;
  widthM: number; // für Kapazität/ASR-Prüfung
  loadTimePerLtS: Dist;
  unloadTimePerLtS: Dist;
  stopOverheadS: Dist; // Halt: An-/Abkuppeln, Absteigen
  failure?: FailureSpec;
  costs: { investEur: number; operatingEurPerH: number };
  requiresDriver: boolean; // false: fahrerlos (FTS), unabhängig von der Besetzung einsatzfähig
  // Zulässige Auftragsarten im Transportpool (A-51, ADR-0011):
  // truck = Auflieger be-/entladen, storageRack = Regal ein-/auslagern, floor = Übergabe am Boden.
  // Standard: Stapler alle drei, FTS nur floor.
  jobKinds?: Array<'truck' | 'storageRack' | 'floor'>;
}
interface Vehicle {
  id: string;
  typeId: string;
  homeAccessPointId: string;
  staffingPriority?: number; // kleiner = zuerst besetzt; Standard: Reihenfolge im Fuhrpark
}
interface TuggerRoute {
  id: string;
  vehicleId: string;
  stops: Array<{ accessPointId: string }>; // Reihenfolge der Haltestellen
  startAccessPointId: string; // Bahnhof am Supermarkt
  cycle: { kind: 'fixedInterval'; intervalS: number; offsetS: number };
}
```

**Nicht umgesetzt (Entwurf):** `vehicleType.driverRole` (die Fahrerrolle folgt aus der Fahrzeugart: Routenzug `tuggerDriver`, Stapler `forkliftDriver`); `failure.basis` (siehe 1.5). Das FTS ist Teil des Transportpools mit den Staplern (`kind: 'agv'`, US-212).

### 1.8 Anlieferung, Bedarfe, Störungen

```ts
// Täglich wiederkehrendes Anlieferzeitfenster eines LKW (US-201); Teil von `Scenario.inbound.windows`
interface InboundWindow {
  id: string; // eindeutig
  dockId: string;
  storageId: string; // Lager, in das eingelagert wird
  startS: number; // Beginn in s ab t = 0
  periodS: number; // Wiederholabstand in s, > 0
  delayS?: Dist; // Abweichung der Ankunft vom Fensterbeginn in s (negativ = früher)
  // Ladung in Ladeeinheiten (LE): je LE `containersPerUnit` Ladungsträger einer Sachnummer
  load: Array<{ partNo: string; units: number; containersPerUnit: number }>; // mindestens eine Zeile
}
// inbound.callOff = 'fixed': Ladung wie in `load`; 'consumption': je Sachnummer die seit dem letzten Abruf
// ausgelagerten Ladungsträger, aufgerundet auf volle LE; `load.units` ist dann nur Planwert (A-31).

// Lieferabruf (US-405, ADR-0019, A-80): Anliefermengen je Zeitfensterwiederholung, erzeugt aus einem
// vereinfachten Lieferabruf in Anlehnung an VDA 4905. Für jede abgerufene Sachnummer ersetzt er deren
// Anlieferung bis zu ihrem letzten Abruftermin; übrige Sachnummern nach `callOff` unverändert. Eine
// Wiederholung fährt nicht an, wenn ihre Ladung erst durch den Abruf leer wird.
interface CallOffSchedule {
  source: string; // Abrufnummer, Lieferant, Abrufdatum (nur Information)
  referenceMonday: string; // ISO-Datum des Montags der Simulationswoche 1
  lines: Array<{
    windowId: string;
    occurrence: number; // 1 = erste Anlieferung, wie bei supplierDelay
    partNo: string;
    units: number; // LE, ≥ 0
    containersPerUnit: number;
  }>; // je (windowId, occurrence, partNo) höchstens eine Zeile
}

// Geplante Störereignisse (US-209, A-52)
type Disruption =
  | { kind: 'supplierDelay'; inboundWindowId: string; occurrence: number; extraDelayS: number } // occurrence: 1 = erste Anlieferung
  | { kind: 'vehicleDown'; vehicleId: string; atS: number; durationS: number }
  | { kind: 'stationDown'; stationId: string; atS: number; durationS: number };
```

**Nicht umgesetzt (Entwurf):** `InboundSchedule` mit Wochentag, Beginn als Uhrzeit, `durationS` und `unloadTimePerLtS` (ersetzt durch `startS`/`periodS` und die Entladezeit am Dock, `dock.unloadTimePerUnitS`); `OutboundSchedule` mit Abholterminen für Fertigwaren und Leergut; `ProductionProgram` mit Fahrzeugsequenz (derzeit nur `{ kind: 'mix' }`). Zeiten der Störereignisse sind Sekunden ab Kalenderbeginn (Kalenderzeit, ADR-0014); bei `supplierDelay` ist `extraDelayS` die zusätzliche Verspätung, die nur für die gewählte Wiederholung gilt.

### 1.9 Wirtschaftlichkeit, Regeln, Experiment

```ts
interface Economics {
  // Zuschläge auf Personalkosten in %; Nacht nach ArbZG § 2 (A-43)
  shiftSurcharges: { nightPct: number; saturdayPct: number; sundayPct: number };
}
interface LayoutRuleConfig {
  sideClearanceM: number; // Randzuschlag
  sideClearanceMixedM?: number; // Randzuschlag bei Mischverkehr, Standard 0,75 m (A-46)
  passingClearanceM: number; // Begegnungszuschlag
  pedestrianMinWidthM: number;
  enforce: 'warn' | 'block';
}
interface ExperimentConfig {
  seed: number; // ganzzahlig
  warmUpS: number; // ≥ 0
  runLengthS: number; // Auswertungsdauer nach Einschwingphase, > 0
  replications: number; // ≥ 1
}
```

**Nicht umgesetzt (Entwurf):** `economics.budgetEur`, `economics.objectCosts`, `economics.missingPartStopEurPerMin` (folgen mit M4); `experiment.confidenceLevel` (fest 95 %).

### 1.10 Konsistenzregeln des Schemas

Das Schema prüft über die Einzelfelder hinaus (`src/domain/schema/scenario.ts`, `scenarioSchema`):

- **Eindeutige IDs:** Layoutobjekte, Wege, Linien und Stationen teilen einen Namensraum; Andienpunkte, Sachnummern, Fahrzeuge, Routen, Anlieferzeitfenster, Schichtarten und Personalrollen sind je für sich eindeutig. Zufallszahlenströme und Ergebnisschlüssel werden aus diesen IDs gebildet; doppelte IDs würden Ströme koppeln (Befund V-15).
- **Referenzielle Integrität:** Sachnummern, Ladungsträgertypen, Varianten, Stationen, Fahrzeuge, Andienpunkte, Linien, Schichtarten und Docks müssen existieren; Objekte liegen innerhalb der Halle; `initialFullLT ≤ maxFullLT`.
- **Kanban:** Verbauort ist ein Linienregal, Quelle ein Supermarkt; die Haltestelle (erster Andienpunkt des Regals) liegt auf der Route (A-27); bei `onEmpty` mindestens 2 Karten (A-28); Anfangsbestand ≤ Kartenzahl ≤ Regalkapazität.
- **Bestellpunkt:** Ziel ist eine Bereitstellfläche oder ein Supermarkt mit Platz für die Sachnummer; Quelle ist ein Lager, das die Sachnummer führt; `s + Q ≤ maxFullLT`; `emptiesToId` ist ein Leergutplatz.
- **JIS:** Verbauort ist eine Bereitstellfläche, `dockId` ein Dock, `partNos` stammen aus dem Teilestamm.
- **Transportpool:** Anlieferung, Bestellpunkt und JIS erfordern mindestens einen Stapler oder ein FTS in der Flotte. Gibt es Anlieferungen, muss ein Fahrzeug im Pool `jobKinds: truck` ausführen dürfen; gibt es ein Bestellpunktverfahren, muss eines `storageRack` ausführen dürfen (A-51, ADR-0011). Der Standard für Stapler enthält alle Arten, für FTS nur `floor`.
- **Anlieferung:** `dockId` ist ein Dock, `storageId` ein Lager, das jede Sachnummer der Ladung führt.
- **Leergut:** `dock.emptiesFromId` verweist auf einen Leergutplatz.
- **Störereignisse:** Zeitfenster, Fahrzeug bzw. Station der Ereignisse müssen existieren.
- **Kalender:** siehe 1.2 (keine Überlappung, definierte Schichtarten).

## 2 Simulationsmodell (Laufzeit, Worker)

```ts
interface SimModel {
  graph: WayGraph; // Knoten, gerichtete Kanten, Länge, Kapazität
  apNode: Map<string, NodeId>; // Andienpunkt → Graphknoten
  dist: Float64Array; // Distanzmatrix |AP| × |AP| (Dijkstra)
  components: ComponentRegistry; // Stationen, Linien, Lager, Fahrzeuge …
  streams: RngStreamRegistry; // je stochastischer Quelle ein Strom
  calendar: CompiledCalendar; // Schicht- und Pausenintervalle in s
}
```

### 2.1 Laufzeit-Entitäten

| Entität                                  | Wesentliche Attribute                                                         | Zustände                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `WorkUnit` (Fahrzeug/Modul in der Linie) | id, variantId, seqNo, tReleased, tFinished                                    | in Station _i_, im Puffer, fertig                                                                                         |
| `KanbanCard`                             | id, partNo, pointOfUseId                                                      | `attached` → `released` → `collected` → `picking` → `inDelivery` → `attached`                                             |
| `TransportOrder`                         | id, kind, from, to, partNo, qtyLT, tCreated, tAssigned, tPickedUp, tDelivered | `open` → `assigned` → `pickedUp` → `delivered`                                                                            |
| `JisCarrier`                             | id, partNo, seqFrom, seqTo, slots[]                                           | `picking` → `inTransit` → `atLine` → `empty`                                                                              |
| Fahrzeug                                 | id, position (Knoten/Kante), load[], route                                    | `idle`, `travelEmpty`, `travelLoaded`, `loading`, `unloading`, `waitingSegment`, `down`, `break`, `unstaffed`, `offShift` |
| Station                                  | id, unit?, remainingS                                                         | `working`, `starved`, `blocked`, `missingPart`, `down`, `break`, `overrun`, `unstaffed`, `offShift`                       |
| Linie (synchron)                         | nextTransferS                                                                 | `running`, `stopped(cause, stationId)`                                                                                    |
| Personalpool je Rolle                    | headcount (aktuelle Schicht), busy, Warteschlange                             | – (Auslastung = Σ belegte Personalzeit / Σ Personalzeit)                                                                  |

### 2.2 Ereignistypen (Auszug)

```ts
type SimEvent =
  | { type: 'CalendarBreakStart' | 'CalendarBreakEnd' | 'ShiftStart' | 'ShiftEnd' }
  | { type: 'StaffingApplied'; shiftKey: string } // Kopfzahl der neuen Schicht wirksam
  | { type: 'LineTransfer'; lineId: string }
  | { type: 'StationProcessEnd'; stationId: string }
  | { type: 'ContainerEmptied'; pointOfUseId: string; partNo: string }
  | { type: 'TuggerDeparture'; routeId: string }
  | { type: 'VehicleSegmentEnter' | 'VehicleSegmentExit'; vehicleId: string; edgeId: string }
  | { type: 'VehicleArrive'; vehicleId: string; nodeId: string }
  | { type: 'HandlingDone'; vehicleId: string } // Laden/Entladen fertig
  | { type: 'OrderCreated' | 'OrderDelivered'; orderId: string }
  | { type: 'TruckArrival' | 'TruckUnloaded'; windowId: string }
  | { type: 'Failure' | 'RepairDone'; resourceId: string }
  | { type: 'JisCallOff'; partNo: string; seqNo: number }
  | { type: 'DisruptionStart' | 'DisruptionEnd'; disruptionIdx: number }
  | { type: 'WarmUpEnd' | 'EndOfRun' };
```

Die Ereignisnamen sind eine Auswahl des Entwurfs; im Code heißen sie teils anders (z. B. `trafficGrant`, `resolveDeadlock`, `forkliftTaskDone`, `truckArrival`, `jisArrival`, `breakdown`, `repaired`, `warmUpEnd`, `endOfRun`). Maßgeblich ist `src/sim/model/events.ts`.

Das Protokoll speichert je Ereignis `(t, seq, type, entityId)`. Der Hash über diese Folge ist der Reproduzierbarkeitsnachweis.

### 2.3 Buchungsjournal

```ts
interface Booking {
  t: number;
  from: LocationId | 'SOURCE';
  to: LocationId | 'SINK' | 'CONSUMED';
  partNo: string;
  qtyPcs: number;
  reason: BookingReason;
}
```

**Invariante:** Für jede Sachnummer und jeden Ort gilt Anfangsbestand + Σ Zugänge − Σ Abgänge = Endbestand. Für das Gesamtsystem gilt Σ SOURCE − Σ CONSUMED − Σ SINK = Bestandsänderung. Beides prüft `sim-validator`.

## 3 Ergebnisse und Kennzahlen

Alle Kennzahlen beziehen sich auf den **Auswertungszeitraum** T = [warmUpS, warmUpS + runLengthS], sofern nicht anders angegeben. Pausen zählen zur Kalenderzeit. Die Bezugsbasis wird je Kennzahl angegeben.

| Kennzahl                      | Definition                                                                                                                                                | Einheit                       | Bezug                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------ |
| Ausbringung _TH_              | Anzahl fertiger Einheiten / T                                                                                                                             | Stk/h; zusätzlich Stk/Schicht | Kalenderzeit; zusätzlich je Betriebszeit (ohne Pausen)       |
| Durchlaufzeit _W_             | t_fertig − t_Einlastung je Einheit; Mittelwert, P95                                                                                                       | min                           | Einheiten mit t_fertig ∈ T                                   |
| Umlaufbestand _L_ (WIP)       | zeitgewichteter Mittelwert der Einheiten in der Linie                                                                                                     | Stk                           | T                                                            |
| Little-Prüfung                | Abweichung (L − TH·W) / L                                                                                                                                 | %                             | T; Hinweis bei Randeffekten (Hopp und Spearman 2008, Kap. 7) |
| Bestand je Sachnummer und Ort | zeitgewichteter Mittelwert, Minimum, Maximum                                                                                                              | Stk, LT                       | T                                                            |
| Reichweite                    | Bestand / mittlerer Verbrauch je Stunde                                                                                                                   | h                             | T                                                            |
| Auslastung je Ressource       | Zeitanteil je Zustand; Auslastung = Σ produktive Zustände / (T − Pausen − geplante Stillstände)                                                           | %                             | Betriebszeit                                                 |
| Bandstillstand                | Σ Stillstandsdauer je Ursache (Fehlteil, Störung, Taktüberschreitung, Blockiert, Unterversorgt, Personalmangel), Anzahl, Pareto je Station und Sachnummer | min, % der Betriebszeit       | Betriebszeit                                                 |
| Fehlteilereignisse            | Anzahl Zustandswechsel `missingPart`                                                                                                                      | –                             | T                                                            |
| Fahrweg                       | Σ gefahrene Strecke je Fahrzeug, beladen/leer, Leerfahrtanteil                                                                                            | km, %                         | T                                                            |
| Von-Nach-Matrix               | Ladungsträger, Transporteinheiten und Fahrten je (Quelle, Senke); zusätzlich Transportaufwand LT·m bzw. TE·m (A-66)                                       | LT, TE, Fahrten, LT·m, TE·m   | T                                                            |
| Verkehrsstärke                | Durchfahrten je Wegabschnitt und Stunde (Verkehrsstärke, nicht Verkehrsdichte = Fahrzeuge je Länge); zusätzlich Wartezeit je Abschnitt                    | 1/h, s                        | T                                                            |
| Sankey                        | Mengenströme zwischen Bereichstypen (Wareneingang → Lager → Supermarkt → Linie; Leergut zurück)                                                           | LT                            | T                                                            |
| Personalauslastung            | belegte Personalzeit / anwesende Personalzeit ohne Pausen, je Rolle und Schicht(art)                                                                      | %                             | Betriebszeit                                                 |
| Arbeitsproduktivität          | fertige Einheiten / Σ Personalstunden                                                                                                                     | Stk/Ph                        | T                                                            |
| Kennzahlen je Schicht         | Ausbringung, Stillstand, Auslastung getrennt nach Früh/Spät/Nacht und Zusatzschichten                                                                     | wie oben                      | je Schicht                                                   |
| Kosten                        | Investition + Σ Betriebskosten Fahrzeuge + Σ Personalstunden · Kostensatz · (1 + Schichtzuschlag) + optional bewerteter Stillstand                        | EUR; EUR/Stk                  | T                                                            |

**Abgrenzung Auslastung:** Die Bezugsgröße ist die Betriebszeit ohne Pausen. Ein Routenzug, der in der Pause steht, gilt also nicht als „unausgelastet“. Diese Festlegung ist eine **Annahme** im Sinne einer Konvention und wird im Dashboard per Tooltip erläutert.

**Einlastung bei JIS:** Die Durchlaufzeit zählt ab dem Einsteuern der Einheit in die Linie, nicht ab dem Sequenzabruf der Perlenkette (A-54, Befund K-neu-1).

### 3.1 Kennzahlen im Ergebnis (Schlüssel, Stand M2)

Die Kennzahlen stehen als `kpis: Record<string, number>` im Laufergebnis. Bei mehreren Linien erhalten die Schlüssel der Linienkennzahlen das Präfix `<lineId>.` (die erste Linie ohne Präfix); bei mehreren Routenzügen bzw. JIS-Versorgungen entsprechend `tugger.<routeId>.` bzw. `jis.<n>.`.

| Schlüssel                                                                                                                                                     | Definition                                                                                                                                                                                                                                     | Einheit                | Bezug                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------- |
| `throughputPerH`, `finishedUnits`                                                                                                                             | fertige Einheiten je Kalenderstunde bzw. insgesamt                                                                                                                                                                                             | Stk/h, Stk             | Auswertungszeitraum                                                         |
| `throughputPerOperatingH`, `operatingH`                                                                                                                       | Ausbringung je Betriebsstunde, Betriebszeit; nur mit Kalender                                                                                                                                                                                  | Stk/h, h               | Betriebszeit                                                                |
| `leadTimeMeanMin`                                                                                                                                             | mittlere Durchlaufzeit ab Einsteuern in die Linie                                                                                                                                                                                              | min                    | Einheiten mit Fertigstellung im Zeitraum                                    |
| `wipMean`, `littleDeviation`                                                                                                                                  | mittlerer Umlaufbestand; (L − λ·W) / L                                                                                                                                                                                                         | Stk; Anteil            | Auswertungszeitraum                                                         |
| `stopShare`                                                                                                                                                   | Bandstillstand je Ursache (einschließlich eines laufenden Stillstands), geteilt durch die Betriebszeit der Linie, höchstens 1                                                                                                                  | Anteil                 | Betriebszeit                                                                |
| `stopMissingPartMin`, `stopOverrunMin`, `stopFailureMin`, `stopStaffingMin`, `stopOngoingMin`                                                                 | Stillstandsdauer je Ursache: Fehlteil, Taktüberschreitung, Störung, Personalmangel, laufender Stillstand                                                                                                                                       | min                    | Betriebszeit                                                                |
| `stopsMissingPart`, `stopsFailure`, `stopsStaffing`                                                                                                           | Anzahl der Stillstände je Ursache                                                                                                                                                                                                              | –                      | Auswertungszeitraum                                                         |
| `missingPartEvents`, `supermarket.shortageEvents`                                                                                                             | Fehlteile je Sachnummer (Summe); Fehlbestände im Supermarkt                                                                                                                                                                                    | –                      | Auswertungszeitraum                                                         |
| `tugger.utilization`, `tugger.tourTimeMeanMin`, `tugger.loadFactorMean`, `tugger.distanceKm`, `tugger.emptyRunShare`, `tugger.tours`, `tugger.lateDepartures` | Routenzug: Auslastung, mittlere Umlaufzeit, Ladefaktor, Fahrweg, Leerfahrtanteil, Umläufe, verspätete Abfahrten                                                                                                                                | %, min, %, km, %, –, – | Betriebszeit bzw. Auswertungszeitraum                                       |
| `forklift.utilization`                                                                                                                                        | Auslastung der **bemannten** Stapler (ohne FTS); Hinweis: Wert fehlt, wenn der Fuhrpark keinen Stapler enthält                                                                                                                                 | Anteil                 | Betriebszeit (A-11, A-55)                                                   |
| `agv.utilization`                                                                                                                                             | Auslastung der FTS, nur mit FTS im Fuhrpark                                                                                                                                                                                                    | Anteil                 | Betriebszeit                                                                |
| `forklift.ordersPerH`, `forklift.distanceKm`                                                                                                                  | abgeschlossene Aufträge je Stunde; Fahrweg aller Stapler und FTS                                                                                                                                                                               | 1/h, km                | Auswertungszeitraum                                                         |
| `forklift.orderLeadTimeMeanMin`                                                                                                                               | mittlere Auftragsdurchlaufzeit bis zum Beginn der Abgabe                                                                                                                                                                                       | min                    | Auswertungszeitraum                                                         |
| `forklift.lineLeadTimeMeanMin`, `forklift.lineLeadTimeMaxMin`                                                                                                 | mittlere und maximale Durchlaufzeit der Nachschubaufträge an die Linie (Vorrangklasse 0)                                                                                                                                                       | min                    | Auswertungszeitraum                                                         |
| `forklift.queueLength`                                                                                                                                        | Länge der Auftragswarteschlange **am Laufende** (Momentwert, kein Zeitmittel)                                                                                                                                                                  | Aufträge               | Laufende                                                                    |
| `forklift.backorders`, `forklift.replacementOrders`                                                                                                           | Rückstandsaufträge nach Teillieferung (V-11); Ersatzaufträge nach Fahrzeugausfall (A-40)                                                                                                                                                       | –                      | Auswertungszeitraum                                                         |
| `inbound.trucks`, `inbound.trucksSkipped`                                                                                                                     | angekommene LKW; ausgefallene LKW außerhalb der Schichten (A-44)                                                                                                                                                                               | –                      | Auswertungszeitraum                                                         |
| `inbound.trucksCancelledCallOff`, `inbound.callOffCarriedUnits`                                                                                               | nur mit Lieferabruf: Wiederholungen, die nicht anfahren, weil der Abruf ihre Ladung leert (H-41); aus schichtfreier Zeit auf die nächste Wiederholung übertragene Abrufmengen (H-40), gezählt beim Ausfall, nicht zwingend im Lauf angeliefert | –; LE                  | Auswertungszeitraum                                                         |
| `inbound.dockWaitMeanMin`, `inbound.dwellMeanMin`                                                                                                             | mittlere Wartezeit vor dem Tor; mittlere Standzeit am Tor                                                                                                                                                                                      | min                    | Auswertungszeitraum                                                         |
| `inbound.stagingMeanLE`, `inbound.stagingMaxLE`                                                                                                               | Bestand in der WE-Zone (zeitgewichtetes Mittel, Maximum)                                                                                                                                                                                       | LE                     | Auswertungszeitraum                                                         |
| `storage.fillMean`, `storage.fillMax`                                                                                                                         | Füllgrad der Lager in Lagerplätzen (A-30)                                                                                                                                                                                                      | Anteil                 | Auswertungszeitraum                                                         |
| `empties.deliveredLT`, `empties.toAreaLT`, `empties.loadedOutLT`                                                                                              | im Doppelspiel abgegebenes Leergut insgesamt; davon an einem Leergutplatz mit Bestandsführung abgelegt; auf Shuttles zurückverladen (A-36)                                                                                                     | LT                     | Auswertungszeitraum                                                         |
| `empties.stockLT`, `empties.stockMeanLT`, `empties.stockMaxLT`                                                                                                | Bestand am Leergutplatz (Ende, Mittel, Maximum)                                                                                                                                                                                                | LT                     | Auswertungszeitraum                                                         |
| `jis.racksDelivered`, `jis.racksArrived`, `jis.racksAtLine`, `jis.positionsAtLine`                                                                            | am Verbauort bereitgestellte Gestelle; am Dock angekommene Gestelle (`jis.racksArrived`); Gestelle und Positionen am Verbauort zum Laufende                                                                                                    | Gestelle, Positionen   | Auswertungszeitraum bzw. Laufende                                           |
| `jis.sequenceErrors`, `jis.corrections`, `jis.wrongParts`, `jis.missingPositionEvents`, `jis.emergencyDeliveries`                                             | Vertauschungen; Sequenzkorrekturen; Falschteile; Fehlteile durch fehlende Sequenzposition; Notversorgungen                                                                                                                                     | –                      | Auswertungszeitraum                                                         |
| `traffic.waitEvents`, `traffic.waitTotalMin`, `traffic.waitMeanS`                                                                                             | Wartephasen vor belegten Wegkanten: Anzahl, Summe, Mittel; ohne Zeit in Pause oder Störung (A-58)                                                                                                                                              | –, min, s              | Auswertungszeitraum                                                         |
| `traffic.deadlocks`, `traffic.deadlocksResolved`, `traffic.deadlocksOpen`                                                                                     | erkannte Verklemmungen; durch Umplanung gelöst; **ungelöst**, weil keine Umplanung möglich war (A-56, ADR-0013)                                                                                                                                | –                      | Lauf (erkannte Verklemmungen bleiben über die Einschwingphase im Protokoll) |
| `traffic.waitingAtEnd`                                                                                                                                        | am Laufende wartende Fahrzeuge                                                                                                                                                                                                                 | Fahrzeuge              | Laufende                                                                    |
| `disruptions.applied`                                                                                                                                         | wirksam gewordene geplante Störereignisse                                                                                                                                                                                                      | –                      | Auswertungszeitraum                                                         |
| `shift.<Schichtart>.operatingH`, `shift.<Schichtart>.throughputPerH`                                                                                          | Betriebsstunden und Ausbringung je Betriebsstunde je Schichtart                                                                                                                                                                                | h, Stk/h               | je Schichtart                                                               |
| `personnel.<Rolle>.paidH`, `personnel.<Rolle>.utilization`, `personnel.<Rolle>.<Schichtart>.utilization`                                                      | bezahlte Stunden und Auslastung je Rolle (belegte / bezahlte Zeit)                                                                                                                                                                             | h, Anteil              | Betriebszeit                                                                |
| `personnel.paidH`, `personnel.outputPerPersonH`                                                                                                               | bezahlte Personalstunden gesamt; fertige Einheiten je Personalstunde                                                                                                                                                                           | h, Stk/Ph              | Auswertungszeitraum                                                         |
| `personnel.costEur`, `personnel.costEurPerUnit`, `personnel.logisticsCostEurPerUnit`                                                                          | Personalkosten mit Schichtzuschlägen (A-43); je Einheit; nur Logistikrollen je Einheit                                                                                                                                                         | EUR, EUR/Stk           | Auswertungszeitraum                                                         |

**Flusskennzahlen je Bereich (V-9, Prüflauf 22).** Für den Verbauort (`lineSide.*`) und den Supermarkt (`supermarket.*`) liefert das Laufergebnis fünf Kennzahlen aus einer stückgenauen FIFO-Buchung (A-79). Bezug ist der Auswertungszeitraum; Bestand und Stück zählen Einzelteile, nicht Ladungsträger.

- `stockPcsMean` (Stk): zeitgewichteter Mittelwert des Bestands im Bereich, L.
- `departedPcsPerH` (Stk/h): abgegangene Stücke je Kalenderstunde, λ.
- `sojournMeanMin` (min): mittlere Verweildauer der im Zeitraum abgegangenen Stücke, W.
- `littleDeviation` (Anteil): (L − λ·W) / L. **Hinweis H-39:** Der Wert wird vom Randterm (R_E − R_A) / T bestimmt, solange das Fenster nicht viele W lang ist und nicht in derselben Wochenphase beginnt und endet. Im 24-h-Fenster des Demos (W ≈ 6,5–8 h im Supermarkt) ergibt sich so −2,1 % für den Supermarkt, ohne Rechenfehler. Aussagekräftig ist die Kennzahl erst über volle Kalenderwochen (T ≥ 20 · W). Die Warnschwelle von 5 % der Linienkennzahl `littleDeviation` ist nicht ohne diesen Hinweis zu übertragen; die Oberfläche bewertet die beiden Bereichskennzahlen deshalb nur über volle Kalenderwochen und zeigt sie sonst als „nicht bewertet“ (M6).
- `flowIdentityError` (Anteil): relative Abweichung der exakten Identität ∫N dt = Σ Verweildauern im Fenster (abgegangene und am Ende vorhandene Stücke); soll rechnerisch bei 0 liegen (Prüfung mit 10⁻⁹).

`forklift.queueLength` ist ein Momentwert und kein Zeitmittel (Hinweis `sim-validator`, Prüflauf 6); eine Umstellung auf ein Zeitmittel ist nicht erfolgt. Zusätzlich liefert das Laufergebnis `edgeWaitS` (Wartezeit je Kante), `deadlocks` (Protokoll mit Agenten, Kanten und `resolvedBy`), `conservation` (Erhaltungsbilanz je Platz), `stockMean`, `stationStates` und `tuggerStates` (Zustandszeiten; enthält auch Stapler und FTS) sowie `missingPartEvents` je Sachnummer. Der tatsächliche Aufbau von `RunResult` steht in `src/sim/model/factory-model.ts`; die folgende Darstellung ist der ursprüngliche Entwurf.

```ts
interface RunResult {
  scenarioHash: string;
  seed: number;
  replication: number;
  eventLogHash: string;
  eventCount: number;
  kpis: Record<KpiId, number>;
  states: Record<ResourceId, Record<StateId, number>>; // Sekunden je Zustand
  timeSeries: Record<SeriesId, Array<[t: number, v: number]>>;
  fromTo: { ids: string[]; lt: number[][]; ltMeters: number[][] };
  edgeTraffic: Record<EdgeId, { passes: number; waitS: number }>;
  stops: Array<{
    lineId: string;
    tStart: number;
    tEnd: number;
    cause: StopCause;
    stationId: string;
    partNo?: string;
  }>;
}
interface ExperimentResult {
  config: ExperimentConfig;
  runs: RunResult[];
  summary: Record<KpiId, { mean: number; ciLow: number; ciHigh: number; sd: number; n: number }>;
}
interface Comparison {
  // A/B mit CRN, gepaarte Differenz
  a: ExperimentResult;
  b: ExperimentResult;
  diff: Record<
    KpiId,
    { abs: number; rel: number; ciLow: number; ciHigh: number; significant: boolean }
  >;
}
```

## 4 Missionen (M4)

Missionen sind Programmbestandteil (`src/game/mission.ts`, ADR-0017) und nicht Teil der Szenariodatei; das Szenarioschema bleibt bei `schemaVersion` 1.

```ts
interface Mission {
  id: string; // i18n-Schlüssel mission.<id>.title / .brief
  baselineScenarioId: string; // Ausgangslage, z. B. 'demo-cockpit'
  vehicleCosts?: Partial<Record<VehicleKind, { investEur: number; operatingEurPerH: number }>>;
  goals: Array<{
    kpi: KpiId | GameKpiId;
    op: '>=' | '<=';
    target: number;
    relativeToBaseline: boolean;
  }>;
  constraints: Array<
    | { kind: 'maxVehicles'; vehicleKind: VehicleKind; count: number }
    | { kind: 'maxBudget'; eur: number } // Investitionen gegenüber der Ausgangslage (A-72)
    | { kind: 'maxHeadcount'; role: PersonnelRoleId; shiftTypeId?: string; count: number }
    | { kind: 'shiftPlanFixed' } // Schichtkalender darf nicht verändert werden
    | { kind: 'fixedObjects'; objectIds: string[] } // weder verschieben, drehen noch löschen
  >;
  disruptions?: Disruption[]; // US-403; ersetzen die Störereignisse der Ausgangslage (prepareBaseline, ADR-0017)
  scoring: { goalPoints: number; costPoints: number; costSpan: number; budgetPoints: number };
}
// abgeleitete Kostenkennzahlen je Replikation (A-72)
type GameKpiId =
  | 'game.costEurPerUnit'
  | 'game.logisticsCostEurPerUnit'
  | 'game.personnelCostEur'
  | 'game.vehicleCostEur'
  | 'game.capitalCostEur';
```

Implizit gilt in jeder Mission ein fester Versuchsrahmen (Startwert, Replikationen, Einschwingphase, Auswertungszeitraum), weil die Zielprüfung gemeinsame Zufallszahlen mit der Ausgangslage voraussetzt.

Beispiel: „Steigere die Ausbringung um 5 % ohne zweiten Routenzug“ entspricht `goals: [{ kpi: 'throughputPerH', op: '>=', target: 1.05, relativeToBaseline: true }]` mit `constraints: [{ kind: 'maxVehicles', vehicleKind: 'tugger', count: 1 }]`. Eine Mission gilt erst als erfüllt, wenn die **untere Grenze** des Konfidenzintervalls das Ziel erreicht (bei relativen Zielen das gepaarte Intervall der Differenz zur Ausgangslage, A-73). Ein günstiger Einzellauf genügt nicht.

## 5 Importformate (M4)

Teilestamm und Stückliste sind mit US-404 umgesetzt (A-76, ADR-0018); der vereinfachte Lieferabruf ist mit US-405 umgesetzt (A-80, ADR-0019). CSV nach RFC 4180 mit „;“, „,“ oder Tabulator (aus der Kopfzeile erkannt), UTF-8 oder Windows-1252; JSON als Feld von Objekten mit den Feldnamen des Szenarios (`partNo`, `description`, `containerTypeId`, `qtyPerContainer`, `variantSpecific` bzw. `productVariantId`, `stationId`, `partNo`, `qtyPerUnit`). Spaltenüberschriften werden über Synonyme zugeordnet, die Kopfzeilen unten sind die Standardnamen.

- **Teilestamm (CSV):** `Sachnummer;Bezeichnung;Ladungsträger;Füllmenge;variantenabhängig`
- **Stückliste/Bedarfe (CSV):** `Variante;Station;Sachnummer;Menge_je_Einheit`
- **Vereinfachter Lieferabruf (US-405, ADR-0019):** Textdatei mit Trennzeichen, _angelehnt an_ die Satzarten des VDA-4905-Lieferabrufs (511 Vorsatz: Abrufnummer, Lieferant, Abrufdatum; 512 Sachnummer mit optionaler Abladestelle bzw. Lagerort; 513/514 bis zu fünf Paare aus Termin und Menge in Stück; 519 Nachsatz). Es ist **keine** normkonforme Implementierung. VDA 4905 gilt als durch EDIFACT-basierte Empfehlungen (VDA 4984 / Global DELFOR) abgelöst. Die Abrufmengen werden nach A-80 auf Zeitfensterwiederholungen abgebildet und als `inbound.callOffSchedule` gespeichert.
- Alle Importe werden mit Zod validiert. Der Fehlerbericht nennt Zeile, Feld und Ursache als Fehlercode (`RowErrorCode`), den die Oberfläche übersetzt.
