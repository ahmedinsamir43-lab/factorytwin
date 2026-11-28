# FactoryTwin – Datenmodell (M0)

Status: **freigegeben**; umgesetzt in `src/domain/schema/` (M1-Umfang) · Stand: 2026-11-28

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
  calendar: ShiftModel;
  personnel: { roles: PersonnelRole[]; staffing: Staffing[] };
  layout: Layout;
  catalog: {
    containerTypes: ContainerType[];
    vehicleTypes: VehicleType[];
  };
  parts: Part[]; // Teilestamm
  products: ProductVariant[]; // Erzeugnisvarianten mit Mixanteil
  bom: BomLine[]; // Stücklistenbezug je Station
  lines: AssemblyLine[];
  supply: SupplyPolicy[]; // Steuerungsprinzip je (Sachnummer, Verbauort)
  inbound: InboundSchedule; // LKW-Anlieferung
  control?: { forkliftDispatch?: 'linePriority' | 'fcfs' }; // Standard linePriority (A-32)
  outbound: OutboundSchedule; // Warenausgang inkl. Leergutabholung
  fleet: Vehicle[];
  tuggerRoutes: TuggerRoute[];
  program: ProductionProgram; // Bedarfe / Fahrzeugsequenz
  disruptions: Disruption[]; // geplante Störereignisse (Szenario/Mission)
  economics: Economics;
  rules: LayoutRuleConfig;
  experiment: ExperimentConfig;
}

interface ScenarioMeta {
  id: string;
  name: string;
  description: string;
  perspective: 'OEM' | 'TIER1';
  createdAt: string;
  modifiedAt: string; // ISO 8601
  assumptionsNote?: string; // Freitext: szenariospezifische Annahmen
}
```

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
  startWeekday: Weekday; // Kalenderbeginn (t = 0)
  horizonWeeks: number; // Länge des Kalenders
  shiftTypes: ShiftType[]; // Schichtarten
  weekPlan: Array<{ weekday: Weekday; shiftTypeIds: string[] }>; // Regelbetrieb
  extraShifts: Array<{ week: number; weekday: Weekday; shiftTypeId: string }>; // Zusatzschichten
  cancelledShifts: Array<{ week: number; weekday: Weekday; shiftTypeId: string }>; // einzelne Ausfälle
}
interface ShiftType {
  id: string;
  name: string; // „Frühschicht“, „Spätschicht“, „Nachtschicht“
  start: string;
  end: string; // "22:00"–"06:00": endet am Folgetag
  breaks: Array<{ start: string; durationS: number; scope: 'all' | 'line' }>;
}
```

**Standard:** Drei Schichtarten (Früh 06–14, Spät 14–22, Nacht 22–06 Uhr), alle drei an Mo–Fr aktiv. Das ergibt einen 24-h-Betrieb an fünf Tagen.

- **Nachtschicht abschalten:** Die Schichtart wird für einzelne Wochentage aus dem `weekPlan` entfernt. So entsteht ein 2-Schicht-Betrieb für diese Tage.
- **Bei Bedarf zuschalten:**
  - dauerhaft über den `weekPlan`
  - für einzelne Wochen über `extraShifts`, z. B. Sonntag-Nacht als Wochenanlauf oder Samstag-Früh als Sonderschicht
- **Schichten über Mitternacht** zählen zu dem Tag, an dem sie beginnen.
- **Validierung:** Aktive Schichten dürfen sich nicht überlappen. Lücken zwischen Schichten sind zulässig und gelten als betriebsfreie Zeit.
- **Nachtarbeit:** Eine Schicht gilt als Nachtschicht, wenn sie mehr als zwei Stunden der Nachtzeit von 23 bis 6 Uhr umfasst (ArbZG § 2 Abs. 3 und 4). Dieses Merkmal wird abgeleitet und steuert den Kostenzuschlag (s. 1.9).

`scope = 'line'` heißt, dass nur die Montagelinie pausiert und die Logistik weiterarbeitet (versetzte Pausen). Der Standardwert ist `'all'`, eine **Annahme**.

### 1.2a Personal je Schicht

```ts
type PersonnelRoleId = 'assembler' | 'tuggerDriver' | 'forkliftDriver' | 'picker' | 'receiving';
interface PersonnelRole {
  id: PersonnelRoleId;
  name: string;
  costEurPerH: number; // Grundkosten je Personalstunde
  binding: 'shift' | 'task'; // Bindung je Schicht oder je Auftrag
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
  local: { x: number; y: number }; // relativ zum Objekt, vor Rotation
  role: 'load' | 'unload' | 'both';
  handlingTimeS?: Dist; // objektspezifischer Zuschlag
}

type LayoutObject =
  | (LayoutObjectBase & {
      type: 'dock';
      doors: number;
      unloadTimePerUnitS?: Dist; // Standard const 60 s je LE (A-35)
      forkliftsPerDoor?: number; // Standard 1 (Heckentladung)
      truckOverheadS?: Dist; // Torzuschlag je LKW, Standard const 600 s
    })
  | (LayoutObjectBase & {
      type: 'storage';
      storageKind: 'highBay' | 'block';
      capacityLT: number;
      handlingTimeS: Dist;
    })
  | (LayoutObjectBase & { type: 'supermarket'; slots: SupermarketSlot[]; pickTimePerLtS: Dist })
  | (LayoutObjectBase & { type: 'sequencingArea'; pickTimePerSlotS: Dist }) // JIS-Sequenzierung
  | (LayoutObjectBase & { type: 'station'; lineId: string }) // Geometrie der Taktstation
  | (LayoutObjectBase & { type: 'lineRack'; stationId: string; slots: LineRackSlot[] }) // KLT-Linienregal am Verbauort
  | (LayoutObjectBase & { type: 'stagingArea'; stationId: string; slots: LineRackSlot[] }) // GLT-Bereitstellfläche bzw. JIS-Platz (A-19)
  | (LayoutObjectBase & { type: 'buffer'; capacityUnits: number })
  | (LayoutObjectBase & { type: 'emptiesArea'; capacityLT: number })
  | (LayoutObjectBase & { type: 'shipping' })
  | (LayoutObjectBase & { type: 'parking' | 'charging' });

interface SupermarketSlot {
  partNo: string;
  maxFullLT: number;
  initialFullLT: number;
}
interface LineRackSlot {
  partNo: string;
  maxFullLT: number;
  initialFullLT: number;
}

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
  tareKg?: number;
  foldable: boolean; // relevant für Leergutvolumen
}
interface Part {
  partNo: string; // Sachnummer
  description: string;
  containerTypeId: string;
  qtyPerContainer: number; // Füllmenge
  variantSpecific: boolean; // true → variantenabhängiger Verbrauch (JIS-Kandidat)
  unitWeightKg?: number;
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

### 1.5 Montagelinie und Stationen

```ts
interface AssemblyLine {
  id: string;
  name: string;
  mode: 'synchronous' | 'asynchronous';
  taktTimeS: number; // nur synchronous
  segments: LineSegment[]; // Abschnitte, dazwischen Puffer
  release: { kind: 'takt' } | { kind: 'arrival'; interArrivalS: Dist }; // Einlastung
}
interface LineSegment {
  id: string;
  stationIds: string[];
  bufferAfter?: { capacityUnits: number };
}
interface StationSpec {
  id: string;
  name: string;
  processTimeS: Dist; // z. B. Dreieck um Austaktungsgrad · Takt
  requiredWorkers: number; // Werker:innen je Schicht, Standard 1
  failure?: FailureSpec;
  bufferIn?: number; // nur asynchronous
}
interface FailureSpec {
  mtbfS: Dist;
  mttrS: Dist;
  basis: 'operating' | 'calendar';
}
```

`StationSpec` gehört zur `AssemblyLine`. Die Geometrie der Station liegt im Layoutobjekt `type: 'station'`. Beide sind über die ID verknüpft, sodass Logik und Geometrie getrennt bleiben.

### 1.6 Steuerungsprinzipien

```ts
type SupplyPolicy =
  | {
      kind: 'kanban';
      partNo: string;
      pointOfUseId: string; // Linienregal
      sourceId: string; // Supermarkt
      cards: number;
      trigger: 'onEmpty' | 'onFirstPick';
      carrier: { tuggerRouteId: string };
    }
  | {
      kind: 'reorderPoint';
      partNo: string;
      locationId: string; // z. B. Supermarkt-Nachschub aus Lager
      sourceId: string;
      reorderPointLT: number;
      orderQtyLT: number;
      carrier: { vehicleKind: VehicleKind };
    }
  | {
      kind: 'jit';
      partNo: string;
      pointOfUseId: string;
      sourceId: string;
      leadTimeS: number;
      lotUnits: number;
      carrier: { vehicleKind: VehicleKind };
    }
  | {
      kind: 'jis';
      partNo: string;
      pointOfUseId: string;
      sourceId: string; // Sequenzierbereich
      callOffLeadTimeS: number; // Abruf vor Verbauzeitpunkt
      slotsPerCarrier: number; // Sequenzgestell mit n Plätzen
      carrier: { vehicleKind: VehicleKind };
    };
```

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
  requiresDriver: boolean;
  driverRole?: 'tuggerDriver' | 'forkliftDriver';
}
interface Vehicle {
  id: string;
  typeId: string;
  homeAccessPointId: string;
  staffingPriority: number;
}
interface TuggerRoute {
  id: string;
  vehicleId: string;
  stops: Array<{ accessPointId: string }>; // Reihenfolge der Haltestellen
  startAccessPointId: string; // Bahnhof am Supermarkt
  cycle: { kind: 'fixedInterval'; intervalS: number; offsetS: number };
}
```

### 1.8 Anlieferung, Bedarfe, Störungen

```ts
interface InboundSchedule {
  windows: Array<{
    id: string;
    dockId: string;
    weekday: number;
    start: string;
    durationS: number; // Zeitfenster
    delayS?: Dist; // Abweichung von Fensterbeginn
    load: Array<{ partNo: string; containers: number }>;
    unloadTimePerLtS: Dist;
  }>;
}
interface OutboundSchedule {
  pickups: Array<{
    id: string;
    dockId: string;
    weekday: number;
    start: string;
    kind: 'finishedGoods' | 'empties';
  }>;
}
interface ProductionProgram {
  kind: 'mix' | 'sequence';
  sequence?: Array<{ seqNo: number; productVariantId: string }>; // importiert oder generiert
  frozenZoneUnits?: number; // Sequenzvorschau (eingefrorene Perlenkette)
}
type Disruption =
  | { kind: 'supplierDelay'; inboundWindowId: string; extraDelayS: number }
  | { kind: 'vehicleDown'; vehicleId: string; atS: number; durationS: number }
  | { kind: 'stationDown'; stationId: string; atS: number; durationS: number };
```

### 1.9 Wirtschaftlichkeit, Regeln, Experiment

```ts
interface Economics {
  budgetEur: number;
  objectCosts: Partial<Record<LayoutObject['type'], { investEur: number; perM2Eur?: number }>>;
  shiftSurcharges: { nightPct: number; saturdayPct: number; sundayPct: number }; // auf Personalkosten, Annahme
  missingPartStopEurPerMin?: number; // Bewertung Bandstillstand, Annahme
}
interface LayoutRuleConfig {
  sideClearanceM: number; // Randzuschlag
  sideClearanceMixedM?: number; // Randzuschlag bei Mischverkehr, Standard 0,75 m
  passingClearanceM: number; // Begegnungszuschlag
  pedestrianMinWidthM: number;
  enforce: 'warn' | 'block';
}
interface ExperimentConfig {
  seed: number;
  warmUpS: number;
  runLengthS: number; // Auswertungsdauer nach Einschwingphase
  replications: number;
  confidenceLevel: 0.95;
}
```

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
| Von-Nach-Matrix               | Transporte bzw. Ladungsträger je (Quelle, Senke); zusätzlich Transportleistung LT·m                                                                       | LT, LT·m                      | T                                                            |
| Verkehrsdichte                | Durchfahrten je Kante bzw. Zelle; zusätzlich Wartezeit je Kante                                                                                           | 1/h, s                        | T                                                            |
| Sankey                        | Mengenströme zwischen Bereichstypen (Wareneingang → Lager → Supermarkt → Linie; Leergut zurück)                                                           | LT                            | T                                                            |
| Personalauslastung            | belegte Personalzeit / anwesende Personalzeit ohne Pausen, je Rolle und Schicht(art)                                                                      | %                             | Betriebszeit                                                 |
| Arbeitsproduktivität          | fertige Einheiten / Σ Personalstunden                                                                                                                     | Stk/Ph                        | T                                                            |
| Kennzahlen je Schicht         | Ausbringung, Stillstand, Auslastung getrennt nach Früh/Spät/Nacht und Zusatzschichten                                                                     | wie oben                      | je Schicht                                                   |
| Kosten                        | Investition + Σ Betriebskosten Fahrzeuge + Σ Personalstunden · Kostensatz · (1 + Schichtzuschlag) + optional bewerteter Stillstand                        | EUR; EUR/Stk                  | T                                                            |

**Abgrenzung Auslastung:** Die Bezugsgröße ist die Betriebszeit ohne Pausen. Ein Routenzug, der in der Pause steht, gilt also nicht als „unausgelastet“. Diese Festlegung ist eine **Annahme** im Sinne einer Konvention und wird im Dashboard per Tooltip erläutert.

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

## 4 Missionen (M4, Vorschau)

```ts
interface Mission {
  id: string;
  titleKey: string;
  baselineScenarioId: string;
  goals: Array<{ kpi: KpiId; op: '>=' | '<='; target: number; relativeToBaseline: boolean }>;
  constraints: Array<
    | { kind: 'maxVehicles'; vehicleKind: VehicleKind; count: number }
    | { kind: 'maxBudget'; eur: number }
    | { kind: 'maxHeadcount'; role: PersonnelRoleId; shiftTypeId?: string; count: number }
    | { kind: 'shiftPlanFixed' } // Schichtmodell darf nicht verändert werden
    | { kind: 'fixedObjects'; objectIds: string[] }
  >;
  disruptions?: Disruption[];
  scoring: { weights: Partial<Record<KpiId, number>>; costWeight: number };
}
```

Beispiel: „Steigere die Ausbringung um 15 % ohne zusätzlichen Stapler“ entspricht `goals: [{ kpi: 'throughput', op: '>=', target: 1.15, relativeToBaseline: true }]` mit `constraints: [{ kind: 'maxVehicles', vehicleKind: 'forklift', count: <Baseline> }]`. Eine Mission gilt erst als erfüllt, wenn die **untere Grenze** des Konfidenzintervalls das Ziel erreicht. Ein günstiger Einzellauf genügt nicht.

## 5 Importformate (M4, Vorschau)

- **Teilestamm (CSV):** `Sachnummer;Bezeichnung;Ladungsträger;Füllmenge;variantenabhängig`
- **Stückliste/Bedarfe (CSV):** `Variante;Station;Sachnummer;Menge_je_Einheit`
- **Vereinfachter Lieferabruf:** ein JSON- oder Festlängenformat, _angelehnt an_ die Struktur des VDA-4905-Lieferabrufs (Kopf: Lieferant, Werk, Abrufnummer; Positionen: Sachnummer, Abrufmengen je Termin). Es ist **keine** normkonforme Implementierung. VDA 4905 gilt als durch EDIFACT-basierte Empfehlungen (VDA 4984 / Global DELFOR) abgelöst `[Quelle prüfen]`. Die Bedarfe werden aus den Abrufmengen und Terminen in Anlieferzeitfenster überführt.
- Alle Importe werden mit Zod validiert. Der Fehlerbericht nennt Zeile, Feld und Ursache.
