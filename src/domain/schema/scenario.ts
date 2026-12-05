import { z } from 'zod';
import { CalendarError, compileCalendar } from '../calendar/calendar';
import { distSchema } from './dist';

/**
 * Szenario-Schema, Version 1 (docs/datenmodell.md, Abschn. 1; ADR-0005).
 * Umfang bis M2: Layout, Teilestamm, Stückliste, getaktete Linie, Kanban mit Routenzug,
 * Wareneingang, Lager, Stapler und FTS, Bestellpunktverfahren, JIS, Leergut, Störungen,
 * Schichtkalender, Personal, Wirtschaftlichkeit und Experiment. Spätere Meilensteine ergänzen
 * Teilmodelle innerhalb von schemaVersion 1, solange keine Veröffentlichung erfolgt ist.
 */

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'ID: Buchstaben, Ziffern, . _ -');
const finite = z.number().refine(Number.isFinite, 'muss eine endliche Zahl sein');
const positive = finite.refine((v) => v > 0, 'muss > 0 sein');
const nonNegative = finite.refine((v) => v >= 0, 'muss ≥ 0 sein');
const posInt = z.number().int().positive();
const nonNegInt = z.number().int().nonnegative();
const halfMetre = finite.refine((v) => Number.isInteger(v * 2), 'Raster 0,5 m');

export const rectSchema = z.object({
  x: nonNegInt,
  y: nonNegInt,
  w: posInt,
  h: posInt,
});
export const rotationSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);

export const accessPointSchema = z.object({
  id,
  /** Lage relativ zur linken oberen Ecke des Objekts vor Rotation, in m. */
  local: z.object({ x: halfMetre, y: halfMetre }),
  role: z.enum(['load', 'unload', 'both']),
});

const objectBase = {
  id,
  name: z.string().min(1),
  rect: rectSchema,
  rotation: rotationSchema,
  accessPoints: z.array(accessPointSchema),
};

export const slotSchema = z.object({
  partNo: z.string().min(1),
  maxFullLT: posInt,
  initialFullLT: nonNegInt,
});

export const layoutObjectSchema = z.discriminatedUnion('type', [
  z.object({ ...objectBase, type: z.literal('station'), lineId: id }),
  z.object({
    ...objectBase,
    type: z.literal('lineRack'),
    stationId: id,
    slots: z.array(slotSchema),
  }),
  /** GLT-Bereitstellfläche (Bodenstellplätze) am Verbauort, Annahme A-19. */
  z.object({
    ...objectBase,
    type: z.literal('stagingArea'),
    stationId: id,
    slots: z.array(slotSchema),
  }),
  /** Supermarkt; ohne `slots` gilt er als unbegrenzt nachversorgt (Annahme A-10). */
  z.object({
    ...objectBase,
    type: z.literal('supermarket'),
    pickTimePerLtS: distSchema,
    slots: z.array(slotSchema).optional(),
  }),
  /** Lager (Hochregal oder Blocklager) mit Bestand je Sachnummer (US-201). */
  z.object({
    ...objectBase,
    type: z.literal('storage'),
    storageKind: z.enum(['highBay', 'block']),
    /** Anzahl Lagerplätze in Ladeeinheiten (LE), nicht in einzelnen Ladungsträgern (A-30). */
    capacityLT: posInt,
    /** Zuschlag je Ein- bzw. Auslagerung, z. B. Hubzeit im Hochregal. */
    handlingTimeS: distSchema,
    slots: z.array(slotSchema),
  }),
  /** Wareneingang mit Toren (US-201). */
  z.object({
    ...objectBase,
    type: z.literal('dock'),
    doors: posInt,
    /** Entladezeit je Ladeeinheit an der Rampe; Standard 60 s (A-35). */
    unloadTimePerUnitS: distSchema.optional(),
    /** Gleichzeitig entladende Stapler je Tor; Standard 1 (Heckentladung), 2 bei Seitenentladung. */
    forkliftsPerDoor: posInt.optional(),
    /** Torzuschlag je LKW vor Entladebeginn (Andocken, Papiere, Öffnen); Standard 600 s. */
    truckOverheadS: distSchema.optional(),
    /** Leergut-Rückverladung aus diesem Leergutplatz auf die Shuttles (US-210). */
    emptiesFromId: id.optional(),
    /**
     * Leer-LT je Staplerspiel bei der Rückverladung (gestapelt, eine Lastaufnahme je Stapel);
     * Standard 1. Für die Verladung begrenzt die Innenhöhe des Aufliegers (≈ 2,6–2,7 m) den Stapel
     * praktisch auf 2 GLT (A-57).
     */
    emptiesPerTrip: posInt.optional(),
    /**
     * Beladezeit je Spiel auf der LKW-Seite (Fahrt über die Überladebrücke in den Auflieger,
     * Absetzen, Rückfahrt); Standard wie `unloadTimePerUnitS` (A-57).
     */
    emptiesLoadTimeS: distSchema.optional(),
  }),
  z.object({ ...objectBase, type: z.literal('buffer'), capacityUnits: posInt }),
  z.object({ ...objectBase, type: z.literal('emptiesArea'), capacityLT: posInt }),
  z.object({ ...objectBase, type: z.literal('shipping') }),
  z.object({ ...objectBase, type: z.literal('parking') }),
]);

export const vehicleKindSchema = z.enum(['tugger', 'forklift', 'agv']);

export const trafficWaySchema = z
  .object({
    id,
    from: z.object({ x: halfMetre, y: halfMetre }),
    to: z.object({ x: halfMetre, y: halfMetre }),
    widthM: posInt,
    usage: z.enum(['vehicle', 'pedestrian', 'mixed']),
    direction: z.enum(['both', 'forward']),
    allowedVehicleKinds: z.array(vehicleKindSchema),
    speedLimitMps: positive.optional(),
    capacityVehicles: posInt.optional(),
  })
  .refine((w) => w.from.x === w.to.x || w.from.y === w.to.y, {
    error: 'Verkehrsweg muss achsparallel sein',
    path: ['to'],
  })
  .refine((w) => w.from.x !== w.to.x || w.from.y !== w.to.y, {
    error: 'Verkehrsweg muss eine Länge > 0 haben',
    path: ['to'],
  });

export const layoutSchema = z.object({
  widthM: posInt,
  depthM: posInt,
  objects: z.array(layoutObjectSchema),
  ways: z.array(trafficWaySchema),
  obstacles: z.array(z.object({ id, kind: z.enum(['column', 'wall']), rect: rectSchema })),
});

export const containerTypeSchema = z.object({
  id,
  class: z.enum(['KLT', 'GLT']),
  designation: z.string().min(1),
  outerMm: z.object({ l: posInt, w: posInt, h: posInt }),
  foldable: z.boolean(),
});

export const vehicleTypeSchema = z.object({
  id,
  kind: vehicleKindSchema,
  name: z.string().min(1),
  speedEmptyMps: positive,
  speedLoadedMps: positive,
  capacity: z.object({ unit: z.enum(['KLT', 'GLT']), amount: posInt }),
  lengthM: positive,
  widthM: positive,
  loadTimePerLtS: distSchema,
  unloadTimePerLtS: distSchema,
  stopOverheadS: distSchema,
  failure: z.object({ mtbfS: distSchema, mttrS: distSchema }).optional(),
  costs: z.object({ investEur: nonNegative, operatingEurPerH: nonNegative }),
  requiresDriver: z.boolean(),
  /**
   * Zulässige Auftragsarten (A-51): truck = Be- und Entladung im Auflieger, storageRack = Ein- und
   * Auslagerung im Regal, floor = Übergabe am Boden (Bereitstellfläche, Leergut, JIS-Gestell).
   * Standard: Stapler alle, FTS nur floor.
   */
  jobKinds: z.array(z.enum(['truck', 'storageRack', 'floor'])).optional(),
});

export const partSchema = z.object({
  partNo: z.string().min(1),
  description: z.string().min(1),
  containerTypeId: id,
  qtyPerContainer: posInt,
  variantSpecific: z.boolean(),
});

export const productVariantSchema = z.object({ id, name: z.string().min(1), mixShare: positive });

export const bomLineSchema = z.object({
  productVariantId: z.union([id, z.literal('*')]),
  stationId: id,
  partNo: z.string().min(1),
  qtyPerUnit: posInt,
});

export const stationSpecSchema = z.object({
  id,
  name: z.string().min(1),
  processTimeS: distSchema,
  failure: z.object({ mtbfS: distSchema, mttrS: distSchema }).optional(),
  /** Werker:innen je Schicht (US-211); Standard 1. */
  requiredWorkers: nonNegInt.optional(),
});

export const assemblyLineSchema = z
  .object({
    id,
    name: z.string().min(1),
    mode: z.enum(['synchronous', 'asynchronous']),
    taktTimeS: positive,
    stations: z.array(stationSpecSchema).min(1),
    /** Puffer zwischen Station i und i+1 (nur asynchron), Länge = Stationen − 1; 0 = Blockierung. */
    buffersBetween: z.array(nonNegInt).optional(),
    release: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('takt') }),
      z.object({ kind: z.literal('arrival'), interArrivalS: distSchema }),
    ]),
    outputBufferUnits: nonNegInt,
  })
  .refine((l) => !l.buffersBetween || l.buffersBetween.length === l.stations.length - 1, {
    error: 'buffersBetween muss genau Stationen − 1 Einträge haben',
    path: ['buffersBetween'],
  });

export const kanbanPolicySchema = z.object({
  kind: z.literal('kanban'),
  partNo: z.string().min(1),
  pointOfUseId: id,
  sourceId: id,
  cards: posInt,
  trigger: z.enum(['onEmpty', 'onFirstPick']),
  tuggerRouteId: id,
});
/**
 * Bestellpunktverfahren (s, Q) mit Stapler aus dem Lager (US-202/US-203): Unterschreitet der
 * Disponible Bestand (volle LT + offene Aufträge) den Bestellpunkt s, wird Q nachgefordert.
 * Für GLT am Verbauort entspricht s = 1, Q = 1 dem Zweibehälterprinzip.
 */
export const reorderPointPolicySchema = z.object({
  kind: z.literal('reorderPoint'),
  partNo: z.string().min(1),
  /** GLT-Bereitstellfläche oder Supermarkt */
  pointOfUseId: id,
  /** Lager */
  sourceId: id,
  /** Bestellpunkt s ≥ 1: Auslösung, wenn die Bestandsposition s unterschreitet. */
  reorderPointLT: posInt,
  orderQtyLT: posInt,
  /** Leergut im Doppelspiel zu diesem Leergutplatz bringen (nur GLT-Bereitstellung). */
  emptiesToId: id.optional(),
});

/**
 * Just-in-Sequence vom Lieferanten (US-208): Abruf je eingesteuerter Einheit `callOffLeadTimeS` vor
 * dem Verbau (Perlenkette), Gestell mit `slotsPerCarrier` Positionen, Anlieferung per LKW an das
 * Dock, Stapler mit Linienvorrang zum Verbauort, Leergestell im Doppelspiel zurück zum Dock.
 */
export const jisPolicySchema = z.object({
  kind: z.literal('jis'),
  /** Varianten der Teilefamilie; ein Gestell enthält sie gemischt in Sequenz. */
  partNos: z.array(z.string().min(1)).min(1),
  /** GLT-Bereitstellfläche am Verbauort. */
  pointOfUseId: id,
  dockId: id,
  callOffLeadTimeS: positive,
  slotsPerCarrier: posInt,
  /** Fertigung und Transport beim Lieferanten ab vollständigem Gestell bis zur Ankunft am Dock. */
  supplierTransitS: distSchema,
  /** Wahrscheinlichkeit je Position, mit der Nachbarposition vertauscht zu sein. */
  swapProbability: z.number().min(0).max(1),
  /** Wahrscheinlichkeit je Position für ein Falschteil (falsche Variante); Standard 0. */
  wrongPartProbability: z.number().min(0).max(1).optional(),
  /** Zeitzuschlag für die Sequenzkorrektur am Verbauort; Standard Dreieck(30; 60; 120) s. */
  correctionS: distSchema.optional(),
  /** Notversorgung bei Falschteil bis zum Eintreffen des richtigen Teils. */
  emergencyS: distSchema,
});

export const supplyPolicySchema = z.discriminatedUnion('kind', [
  kanbanPolicySchema,
  reorderPointPolicySchema,
  jisPolicySchema,
  /** Teil gilt als unbegrenzt verfügbar (Annahme, z. B. GLT-Teile in Demo v0). */
  z.object({ kind: z.literal('unlimited'), partNo: z.string().min(1), pointOfUseId: id }),
]);

/** Geplante Störereignisse (US-209, Datenmodell Abschn. 1.8). */
export const disruptionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('supplierDelay'),
    inboundWindowId: id,
    /** Betroffene Wiederholung des Zeitfensters (1 = erste Anlieferung). */
    occurrence: posInt,
    extraDelayS: positive,
  }),
  z.object({
    kind: z.literal('vehicleDown'),
    vehicleId: id,
    atS: nonNegative,
    durationS: positive,
  }),
  z.object({
    kind: z.literal('stationDown'),
    stationId: id,
    atS: nonNegative,
    durationS: positive,
  }),
]);

export const vehicleSchema = z.object({
  id,
  typeId: id,
  homeAccessPointId: id,
  /** Reihenfolge der Fahrerzuordnung je Schicht (kleiner = zuerst); Standard: Reihenfolge im Fuhrpark. */
  staffingPriority: z.number().int().optional(),
});

// ------------------------------------------------------------------ Schichtmodell und Personal

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit hh:mm');
const weekday = z.number().int().min(1).max(7);

/** Schichtart (US-206): Beginn und Ende als Uhrzeit; Ende ≤ Beginn bedeutet Folgetag. */
export const shiftTypeSchema = z.object({
  id,
  name: z.string().min(1),
  start: clock,
  end: clock,
  breaks: z.array(
    z.object({
      start: clock,
      durationS: positive,
      /** all: alle Ressourcen pausieren; line: nur die Montagelinie (versetzte Pausen). */
      scope: z.enum(['all', 'line']).optional(),
    }),
  ),
});

const shiftRefSchema = z.object({ week: posInt, weekday, shiftTypeId: id });

/** Kalender (ADR-0009): Wochenplan mit Schichtarten, Zusatz- und Ausfallschichten je Woche. */
export const calendarSchema = z.object({
  /** Wochentag und Uhrzeit zum Zeitpunkt t = 0 (ISO 8601, 1 = Montag). */
  startWeekday: weekday,
  startTime: clock.optional(),
  shiftTypes: z.array(shiftTypeSchema).min(1),
  weekPlan: z.array(z.object({ weekday, shiftTypeIds: z.array(id) })),
  extraShifts: z.array(shiftRefSchema).optional(),
  cancelledShifts: z.array(shiftRefSchema).optional(),
});

export const personnelRoleIds = [
  'assembler',
  'tuggerDriver',
  'forkliftDriver',
  'picker',
  'receiving',
] as const;
export const personnelRoleIdSchema = z.enum(personnelRoleIds);

export const personnelSchema = z.object({
  roles: z.array(
    z.object({
      id: personnelRoleIdSchema,
      name: z.string().min(1),
      costEurPerH: nonNegative,
    }),
  ),
  /** Besetzungsregeln; je Rolle gilt die spezifischste passende (Woche > Wochentag > Schichtart > '*'). */
  staffing: z.array(
    z.object({
      shiftTypeId: z.union([id, z.literal('*')]),
      weekday: z.union([weekday, z.literal('*')]),
      week: posInt.optional(),
      headcount: z.partialRecord(personnelRoleIdSchema, nonNegInt),
    }),
  ),
});

export const economicsSchema = z.object({
  /** Zuschläge auf Personalkosten in %; Nacht nach ArbZG § 2 (mehr als 2 h zwischen 23 und 6 Uhr). */
  shiftSurcharges: z.object({
    nightPct: nonNegative,
    saturdayPct: nonNegative,
    sundayPct: nonNegative,
  }),
});

/** Täglich wiederkehrendes Anlieferzeitfenster eines LKW (US-201). */
export const inboundWindowSchema = z.object({
  id,
  dockId: id,
  storageId: id,
  /** Beginn des Zeitfensters in s ab Kalenderbeginn (t = 0) und Wiederholabstand in s. */
  startS: nonNegative,
  periodS: positive,
  /** Abweichung der Ankunft vom Fensterbeginn in s (negativ = früher). */
  delayS: distSchema.optional(),
  /** Ladung in Ladeeinheiten (LE): je LE `containersPerUnit` Ladungsträger einer Sachnummer. */
  load: z
    .array(z.object({ partNo: z.string().min(1), units: nonNegInt, containersPerUnit: posInt }))
    .min(1),
});

/**
 * Aus einem Lieferabruf erzeugte Anliefermengen je Zeitfensterwiederholung (US-405, ADR-0019).
 * Vereinfachte Abbildung eines Lieferabrufs in Anlehnung an VDA 4905; kein Ersatz für eine
 * normgerechte Verarbeitung.
 */
export const callOffScheduleSchema = z.object({
  /** Herkunft, z. B. Abrufnummer und Lieferant; nur zur Information. */
  source: z.string(),
  /** Kalenderdatum (ISO 8601) des Montags der Kalenderwoche 1, auf die die Termine bezogen sind. */
  referenceMonday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum JJJJ-MM-TT'),
  lines: z.array(
    z.object({
      windowId: id,
      /** Wiederholung des Zeitfensters (1 = erste Anlieferung), wie bei `supplierDelay`. */
      occurrence: posInt,
      partNo: z.string().min(1),
      units: nonNegInt,
      containersPerUnit: posInt,
    }),
  ),
});

export const tuggerRouteSchema = z.object({
  id,
  vehicleId: id,
  startAccessPointId: id,
  stops: z.array(z.object({ accessPointId: id })).min(1),
  cycle: z.object({ kind: z.literal('fixedInterval'), intervalS: positive, offsetS: nonNegative }),
});

export const programSchema = z.object({
  kind: z.literal('mix'),
});

export const experimentSchema = z.object({
  seed: z.number().int(),
  warmUpS: nonNegative,
  runLengthS: positive,
  replications: posInt,
});

export const scenarioMetaSchema = z.object({
  id,
  name: z.string().min(1),
  description: z.string(),
  perspective: z.enum(['OEM', 'TIER1']),
  synthetic: z.boolean(),
  assumptionsNote: z.string().optional(),
});

export const layoutRulesSchema = z.object({
  sideClearanceM: nonNegative,
  /** Randzuschlag bei Mischverkehr mit Fußgängern (ASR A1.8); Standard 0,75 m (A-46). */
  sideClearanceMixedM: nonNegative.optional(),
  passingClearanceM: nonNegative,
  pedestrianMinWidthM: positive,
  enforce: z.enum(['warn', 'block']),
});

const scenarioObject = z.object({
  schemaVersion: z.literal(1),
  meta: scenarioMetaSchema,
  layout: layoutSchema,
  catalog: z.object({
    containerTypes: z.array(containerTypeSchema),
    vehicleTypes: z.array(vehicleTypeSchema),
  }),
  parts: z.array(partSchema),
  products: z.array(productVariantSchema).min(1),
  bom: z.array(bomLineSchema),
  lines: z.array(assemblyLineSchema),
  supply: z.array(supplyPolicySchema),
  fleet: z.array(vehicleSchema),
  tuggerRoutes: z.array(tuggerRouteSchema),
  inbound: z
    .object({
      windows: z.array(inboundWindowSchema),
      /**
       * fixed: Ladung wie in `load` angegeben; consumption: Abruf nach Verbrauch, d. h. je
       * Sachnummer die seit dem letzten Abruf ausgelagerten Ladungsträger, aufgerundet auf volle LE; `load.units`
       * ist dann nur Planwert. Standard fixed (A-31).
       */
      callOff: z.enum(['fixed', 'consumption']).optional(),
      /**
       * Lieferabruf (US-405): bis zur letzten belegten Wiederholung eines Zeitfensters ersetzt er
       * dessen `load`; danach gilt wieder `load`. Nur zusammen mit `callOff` fixed zulässig.
       */
      callOffSchedule: callOffScheduleSchema.optional(),
    })
    .optional(),
  calendar: calendarSchema.optional(),
  disruptions: z.array(disruptionSchema).optional(),
  personnel: personnelSchema.optional(),
  economics: economicsSchema.optional(),
  /** Steuerungsregeln der Intralogistik; Standard: Linienversorgung vor Supermarkt vor Einlagerung (A-32). */
  control: z
    .object({
      forkliftDispatch: z.enum(['linePriority', 'fcfs']).optional(),
      /** Bergezeit eines gestörten Fahrzeugs, bis das Wegsegment frei ist; Standard Dreieck(3; 5; 10) min (A-40). */
      recoveryS: distSchema.optional(),
      /** Meldezeit bis zum Ersatzauftrag für einen gestörten Linienauftrag; Standard Dreieck(5; 8; 15) min. */
      replacementDelayS: distSchema.optional(),
    })
    .optional(),
  program: programSchema,
  rules: layoutRulesSchema,
  experiment: experimentSchema,
});

export type Scenario = z.infer<typeof scenarioObject>;
export type LayoutObject = z.infer<typeof layoutObjectSchema>;
export type TrafficWay = z.infer<typeof trafficWaySchema>;
export type AssemblyLine = z.infer<typeof assemblyLineSchema>;
export type SupplyPolicy = z.infer<typeof supplyPolicySchema>;
export type Disruption = z.infer<typeof disruptionSchema>;
export type JisPolicy = z.infer<typeof jisPolicySchema>;
export type ReorderPointPolicy = z.infer<typeof reorderPointPolicySchema>;
export type InboundWindow = z.infer<typeof inboundWindowSchema>;
export type CallOffSchedule = z.infer<typeof callOffScheduleSchema>;
export type VehicleType = z.infer<typeof vehicleTypeSchema>;

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) dup.add(v);
    seen.add(v);
  }
  return [...dup];
}

/** Fachliche Konsistenzregeln über Teilmodelle hinweg (referenzielle Integrität, Summen). */
export const scenarioSchema = scenarioObject.superRefine((s, ctx) => {
  const issue = (path: (string | number)[], message: string) => {
    ctx.addIssue({ code: 'custom', path, message });
  };

  const objectIds = s.layout.objects.map((o) => o.id);
  const stationIds = s.lines.flatMap((l) => l.stations.map((st) => st.id));
  const apIds = s.layout.objects.flatMap((o) => o.accessPoints.map((ap) => ap.id));
  const allIds = [
    ...objectIds,
    ...s.layout.ways.map((w) => w.id),
    ...s.lines.map((l) => l.id),
    ...stationIds,
  ];
  for (const d of duplicates(allIds)) issue(['layout'], `ID mehrfach vergeben: ${d}`);
  for (const d of duplicates(apIds)) issue(['layout'], `Andienpunkt-ID mehrfach vergeben: ${d}`);
  for (const d of duplicates(s.parts.map((p) => p.partNo)))
    issue(['parts'], `Sachnummer mehrfach: ${d}`);
  // Zufallszahlenströme und Ergebnisschlüssel werden aus diesen IDs gebildet (V-15).
  for (const d of duplicates(s.fleet.map((v) => v.id)))
    issue(['fleet'], `Fahrzeug-ID mehrfach vergeben: ${d}`);
  for (const d of duplicates(s.tuggerRoutes.map((r) => r.id)))
    issue(['tuggerRoutes'], `Routen-ID mehrfach vergeben: ${d}`);
  for (const d of duplicates((s.inbound?.windows ?? []).map((w) => w.id)))
    issue(['inbound', 'windows'], `Zeitfenster-ID mehrfach vergeben: ${d}`);

  if (s.calendar) {
    const types = new Set(s.calendar.shiftTypes.map((t) => t.id));
    for (const d of duplicates([...types])) issue(['calendar'], `Schichtart mehrfach: ${d}`);
    s.calendar.shiftTypes.forEach((t, i) => {
      if (t.start === t.end)
        issue(['calendar', 'shiftTypes', i, 'end'], `Schicht ${t.id}: Beginn und Ende gleich`);
    });
    const refs = [
      ...s.calendar.weekPlan.flatMap((p) => p.shiftTypeIds),
      ...(s.calendar.extraShifts ?? []).map((e) => e.shiftTypeId),
      ...(s.calendar.cancelledShifts ?? []).map((e) => e.shiftTypeId),
      ...(s.personnel?.staffing ?? []).map((r) => r.shiftTypeId).filter((x) => x !== '*'),
    ];
    for (const r of refs)
      if (!types.has(r)) issue(['calendar'], `Schichtart ${r} ist nicht definiert`);
    if (refs.every((r) => types.has(r))) {
      try {
        // Zwei Wochen genügen für die Überlappungsprüfung des Wochenplans; Zusatzschichten bis zur
        // spätesten referenzierten Woche.
        const maxWeek = Math.max(2, ...(s.calendar.extraShifts ?? []).map((e) => e.week + 1));
        compileCalendar(s.calendar, maxWeek * 7 * 86_400);
      } catch (e) {
        if (e instanceof CalendarError) issue(['calendar'], e.message);
        else throw e;
      }
    }
  }
  s.layout.objects.forEach((o, i) => {
    if (o.type !== 'dock' || !o.emptiesFromId) return;
    const target = s.layout.objects.find((x) => x.id === o.emptiesFromId);
    if (target?.type !== 'emptiesArea')
      issue(['layout', 'objects', i, 'emptiesFromId'], `${o.emptiesFromId} ist kein Leergutplatz`);
  });
  (s.disruptions ?? []).forEach((d, i) => {
    if (
      d.kind === 'supplierDelay' &&
      !(s.inbound?.windows ?? []).some((w) => w.id === d.inboundWindowId)
    )
      issue(['disruptions', i, 'inboundWindowId'], `unbekanntes Zeitfenster ${d.inboundWindowId}`);
    if (d.kind === 'vehicleDown' && !s.fleet.some((v) => v.id === d.vehicleId))
      issue(['disruptions', i, 'vehicleId'], `unbekanntes Fahrzeug ${d.vehicleId}`);
    if (
      d.kind === 'stationDown' &&
      !s.lines.some((l) => l.stations.some((st) => st.id === d.stationId))
    )
      issue(['disruptions', i, 'stationId'], `unbekannte Station ${d.stationId}`);
  });
  if (s.personnel) {
    for (const d of duplicates(s.personnel.roles.map((r) => r.id)))
      issue(['personnel', 'roles'], `Rolle mehrfach: ${d}`);
  }

  const objects = new Map(s.layout.objects.map((o) => [o.id, o]));
  const parts = new Set(s.parts.map((p) => p.partNo));
  const containers = new Set(s.catalog.containerTypes.map((c) => c.id));
  const variants = new Set(s.products.map((p) => p.id));
  const vehicleTypes = new Set(s.catalog.vehicleTypes.map((v) => v.id));
  const vehicles = new Set(s.fleet.map((v) => v.id));
  const routes = new Set(s.tuggerRoutes.map((r) => r.id));
  const aps = new Set(apIds);
  const stations = new Set(stationIds);
  const forkliftTypes = new Set(
    // Transportpool: Stapler und FTS (US-212)
    s.catalog.vehicleTypes
      .filter((t) => t.kind === 'forklift' || t.kind === 'agv')
      .map((t) => t.id),
  );
  const hasForklift = s.fleet.some((v) => forkliftTypes.has(v.typeId));
  // Auftragsarten (A-51): Wareneingang und Lager brauchen ein Fahrzeug, das Auflieger bzw. Regal bedienen darf.
  const poolJobs = new Set(
    s.fleet.flatMap((v) => {
      const t = s.catalog.vehicleTypes.find((x) => x.id === v.typeId);
      if (!t || (t.kind !== 'forklift' && t.kind !== 'agv')) return [];
      return t.jobKinds ?? (t.kind === 'agv' ? ['floor'] : ['truck', 'storageRack', 'floor']);
    }),
  );
  if (hasForklift && (s.inbound?.windows.length ?? 0) > 0 && !poolJobs.has('truck'))
    issue(
      ['fleet'],
      'Kein Fahrzeug im Transportpool darf Auflieger be- und entladen (jobKinds truck)',
    );
  if (
    hasForklift &&
    s.supply.some((p) => p.kind === 'reorderPoint') &&
    !poolJobs.has('storageRack')
  )
    issue(
      ['fleet'],
      'Kein Fahrzeug im Transportpool darf im Regal ein- und auslagern (jobKinds storageRack)',
    );
  const lineIds = new Set(s.lines.map((l) => l.id));

  const mixSum = s.products.reduce((a, p) => a + p.mixShare, 0);
  if (Math.abs(mixSum - 1) > 1e-9)
    issue(['products'], `Summe der Mixanteile muss 1 sein (ist ${mixSum})`);

  s.parts.forEach((p, i) => {
    if (!containers.has(p.containerTypeId))
      issue(['parts', i, 'containerTypeId'], `unbekannter Ladungsträger ${p.containerTypeId}`);
  });
  s.bom.forEach((b, i) => {
    if (b.productVariantId !== '*' && !variants.has(b.productVariantId))
      issue(['bom', i, 'productVariantId'], `unbekannte Variante ${b.productVariantId}`);
    if (!stations.has(b.stationId))
      issue(['bom', i, 'stationId'], `unbekannte Station ${b.stationId}`);
    if (!parts.has(b.partNo)) issue(['bom', i, 'partNo'], `unbekannte Sachnummer ${b.partNo}`);
  });
  s.layout.objects.forEach((o, i) => {
    if (o.rect.x + o.rect.w > s.layout.widthM || o.rect.y + o.rect.h > s.layout.depthM) {
      issue(['layout', 'objects', i, 'rect'], `Objekt ${o.id} liegt außerhalb der Halle`);
    }
    if (o.type === 'station' && !lineIds.has(o.lineId))
      issue(['layout', 'objects', i, 'lineId'], `unbekannte Linie ${o.lineId}`);
    if ((o.type === 'lineRack' || o.type === 'stagingArea') && !stations.has(o.stationId))
      issue(['layout', 'objects', i, 'stationId'], `unbekannte Station ${o.stationId}`);
    const slotsOf =
      o.type === 'lineRack' || o.type === 'stagingArea' || o.type === 'storage'
        ? o.slots
        : o.type === 'supermarket'
          ? (o.slots ?? [])
          : [];
    {
      slotsOf.forEach((sl, j) => {
        if (!parts.has(sl.partNo))
          issue(
            ['layout', 'objects', i, 'slots', j, 'partNo'],
            `unbekannte Sachnummer ${sl.partNo}`,
          );
        if (sl.initialFullLT > sl.maxFullLT)
          issue(
            ['layout', 'objects', i, 'slots', j, 'initialFullLT'],
            'Anfangsbestand übersteigt Kapazität',
          );
      });
    }
  });
  s.supply.forEach((p, i) => {
    const pou = objects.get(p.pointOfUseId);
    if (p.kind === 'jis') {
      p.partNos.forEach((pn, j) => {
        if (!parts.has(pn)) issue(['supply', i, 'partNos', j], `unbekannte Sachnummer ${pn}`);
      });
      if (pou?.type !== 'stagingArea')
        issue(
          ['supply', i, 'pointOfUseId'],
          `Verbauort ${p.pointOfUseId} ist keine GLT-Bereitstellfläche`,
        );
      if (objects.get(p.dockId)?.type !== 'dock')
        issue(['supply', i, 'dockId'], `${p.dockId} ist kein Dock`);
      if (!hasForklift) issue(['supply', i], 'JIS-Anlieferung benötigt einen Stapler oder ein FTS');
      return;
    }
    if (!parts.has(p.partNo)) issue(['supply', i, 'partNo'], `unbekannte Sachnummer ${p.partNo}`);
    if (p.kind === 'kanban' && pou?.type !== 'lineRack')
      issue(['supply', i, 'pointOfUseId'], `Verbauort ${p.pointOfUseId} ist kein Linienregal`);
    if (p.kind === 'unlimited' && pou?.type !== 'lineRack' && pou?.type !== 'stagingArea')
      issue(
        ['supply', i, 'pointOfUseId'],
        `Verbauort ${p.pointOfUseId} ist weder Linienregal noch GLT-Bereitstellfläche`,
      );
    if (p.kind === 'reorderPoint') {
      const target = pou?.type === 'stagingArea' || pou?.type === 'supermarket' ? pou : undefined;
      if (!target)
        issue(
          ['supply', i, 'pointOfUseId'],
          `Ziel ${p.pointOfUseId} ist weder GLT-Bereitstellfläche noch Supermarkt`,
        );
      const tSlot = (target?.slots ?? []).find((sl) => sl.partNo === p.partNo);
      if (target && !tSlot)
        issue(['supply', i], `${p.pointOfUseId} hat keinen Platz für ${p.partNo}`);
      else if (tSlot && p.reorderPointLT + p.orderQtyLT > tSlot.maxFullLT)
        issue(
          ['supply', i, 'orderQtyLT'],
          `Bestellpunkt + Bestellmenge (${String(p.reorderPointLT + p.orderQtyLT)}) übersteigen die Platzkapazität ${String(tSlot.maxFullLT)}`,
        );
      const src = objects.get(p.sourceId);
      if (src?.type !== 'storage')
        issue(['supply', i, 'sourceId'], `Quelle ${p.sourceId} ist kein Lager`);
      else if (!src.slots.some((sl) => sl.partNo === p.partNo))
        issue(['supply', i, 'sourceId'], `Lager ${p.sourceId} führt ${p.partNo} nicht`);
      if (p.emptiesToId !== undefined && objects.get(p.emptiesToId)?.type !== 'emptiesArea')
        issue(['supply', i, 'emptiesToId'], `${p.emptiesToId} ist kein Leergutplatz`);
      if (!hasForklift)
        issue(
          ['supply', i],
          'Bestellpunktverfahren erfordert mindestens einen Stapler oder ein FTS in der Flotte',
        );
    }
    if (p.kind === 'kanban') {
      if (objects.get(p.sourceId)?.type !== 'supermarket')
        issue(['supply', i, 'sourceId'], `Quelle ${p.sourceId} ist kein Supermarkt`);
      const stopAp = pou?.accessPoints[0]?.id;
      const route = s.tuggerRoutes.find((r) => r.id === p.tuggerRouteId);
      if (route && (!stopAp || !route.stops.some((st) => st.accessPointId === stopAp)))
        issue(
          ['supply', i, 'pointOfUseId'],
          `Haltestelle von ${p.pointOfUseId} liegt nicht auf Route ${p.tuggerRouteId}`,
        );
      if (!routes.has(p.tuggerRouteId))
        issue(['supply', i, 'tuggerRouteId'], `unbekannte Route ${p.tuggerRouteId}`);
      const slot =
        pou?.type === 'lineRack' ? pou.slots.find((sl) => sl.partNo === p.partNo) : undefined;
      if (!slot)
        issue(['supply', i], `Linienregal ${p.pointOfUseId} hat keinen Platz für ${p.partNo}`);
      else if (p.trigger === 'onEmpty' && p.cards < 2)
        issue(
          ['supply', i, 'cards'],
          'Bei Auslöser onEmpty sind mindestens 2 Karten nötig (Zweibehälterprinzip); mit 1 Karte kann der Regelkreis dauerhaft blockieren',
        );
      else if (slot.initialFullLT > p.cards)
        issue(
          ['supply', i, 'cards'],
          `Anfangsbestand ${String(slot.initialFullLT)} LT übersteigt die Kartenzahl ${String(p.cards)}`,
        );
      else if (slot.maxFullLT < p.cards)
        issue(
          ['supply', i, 'cards'],
          `Kartenanzahl ${p.cards} übersteigt Regalkapazität ${slot.maxFullLT}`,
        );
    }
  });
  (s.inbound?.windows ?? []).forEach((w, i) => {
    if (objects.get(w.dockId)?.type !== 'dock')
      issue(['inbound', 'windows', i, 'dockId'], `${w.dockId} ist kein Dock`);
    const st = objects.get(w.storageId);
    if (st?.type !== 'storage')
      issue(['inbound', 'windows', i, 'storageId'], `${w.storageId} ist kein Lager`);
    w.load.forEach((l, j) => {
      if (!parts.has(l.partNo))
        issue(['inbound', 'windows', i, 'load', j, 'partNo'], `unbekannte Sachnummer ${l.partNo}`);
      else if (st?.type === 'storage' && !st.slots.some((sl) => sl.partNo === l.partNo))
        issue(
          ['inbound', 'windows', i, 'load', j, 'partNo'],
          `Lager ${w.storageId} führt ${l.partNo} nicht`,
        );
    });
    if (!hasForklift)
      issue(
        ['inbound', 'windows', i],
        'Anlieferung erfordert mindestens einen Stapler oder ein FTS in der Flotte',
      );
  });
  const sched = s.inbound?.callOffSchedule;
  if (sched) {
    if (s.inbound?.callOff === 'consumption')
      issue(
        ['inbound', 'callOffSchedule'],
        'Lieferabruf erfordert callOff „fixed“ (Abruf nach Verbrauch ersetzt die Abrufmengen)',
      );
    const windows = new Map((s.inbound?.windows ?? []).map((w) => [w.id, w]));
    const seen = new Set<string>();
    sched.lines.forEach((l, i) => {
      const w = windows.get(l.windowId);
      if (!w) {
        issue(
          ['inbound', 'callOffSchedule', 'lines', i, 'windowId'],
          `unbekanntes Zeitfenster ${l.windowId}`,
        );
        return;
      }
      const st = objects.get(w.storageId);
      if (!parts.has(l.partNo))
        issue(
          ['inbound', 'callOffSchedule', 'lines', i, 'partNo'],
          `unbekannte Sachnummer ${l.partNo}`,
        );
      else if (st?.type === 'storage' && !st.slots.some((sl) => sl.partNo === l.partNo))
        issue(
          ['inbound', 'callOffSchedule', 'lines', i, 'partNo'],
          `Lager ${w.storageId} führt ${l.partNo} nicht`,
        );
      const k = `${l.windowId}|${String(l.occurrence)}|${l.partNo}`;
      if (seen.has(k))
        issue(
          ['inbound', 'callOffSchedule', 'lines', i],
          `Abrufzeile mehrfach: ${l.windowId}, Wiederholung ${String(l.occurrence)}, ${l.partNo}`,
        );
      seen.add(k);
    });
  }
  s.fleet.forEach((v, i) => {
    if (!vehicleTypes.has(v.typeId))
      issue(['fleet', i, 'typeId'], `unbekannter Fahrzeugtyp ${v.typeId}`);
    if (!aps.has(v.homeAccessPointId))
      issue(['fleet', i, 'homeAccessPointId'], `unbekannter Andienpunkt ${v.homeAccessPointId}`);
  });
  s.tuggerRoutes.forEach((r, i) => {
    if (!vehicles.has(r.vehicleId))
      issue(['tuggerRoutes', i, 'vehicleId'], `unbekanntes Fahrzeug ${r.vehicleId}`);
    if (!aps.has(r.startAccessPointId))
      issue(
        ['tuggerRoutes', i, 'startAccessPointId'],
        `unbekannter Andienpunkt ${r.startAccessPointId}`,
      );
    r.stops.forEach((st, j) => {
      if (!aps.has(st.accessPointId))
        issue(['tuggerRoutes', i, 'stops', j], `unbekannter Andienpunkt ${st.accessPointId}`);
    });
  });
});
