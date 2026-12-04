import type { Point } from '../domain/layout/geometry';
import type { WayGraph } from '../domain/layout/way-graph';
import type { RunResult } from '../sim/model/factory-model';

/** Darstellungsart der Verkehrsauswertung im Layout (US-304). */
export type TrafficOverlay = 'off' | 'passes' | 'wait' | 'spaghetti';

export const TRAFFIC_OVERLAYS: readonly TrafficOverlay[] = ['off', 'passes', 'wait', 'spaghetti'];

/** Fahrzeugarten in fester Reihenfolge; die Farbe folgt der Art, nie dem Rang. */
export const VEHICLE_KINDS = ['tugger', 'forklift', 'agv'] as const;
export type VehicleKindKey = (typeof VEHICLE_KINDS)[number];

/**
 * Ein Wegabschnitt zwischen zwei benachbarten Graphknoten. Beide Fahrtrichtungen werden
 * zusammengefasst, weil die Belastung des Wegs, nicht die der Richtung, den Verkehrsschwerpunkt
 * ausmacht (A-65).
 */
export interface TrafficSegment {
  readonly key: string;
  /** Verkehrsweg, auf dem der Abschnitt liegt. */
  readonly wayId: string;
  readonly from: Point;
  readonly to: Point;
  readonly lengthM: number;
  /** Durchfahrten je Stunde Auswertungszeitraum, beide Richtungen. */
  readonly passesPerH: number;
  /** Wartezeit vor dem Abschnitt in Minuten je Stunde Auswertungszeitraum. */
  readonly waitMinPerH: number;
  /** Durchfahrten je Stunde nach Fahrzeugart. */
  readonly byKind: Readonly<Record<VehicleKindKey, number>>;
}

type TrafficResult = Pick<RunResult, 'edgePasses' | 'edgeWaitS' | 'edgePassesByKind'>;

/**
 * Fasst die Kantenzählungen eines Laufs zu Wegabschnitten zusammen und normiert sie auf eine
 * Stunde des Auswertungszeitraums (Kalenderzeit einschließlich Pausen, A-65).
 */
export function trafficSegments(
  graph: WayGraph,
  result: TrafficResult,
  hours: number,
): TrafficSegment[] {
  if (!(hours > 0)) return [];
  const acc = new Map<
    string,
    {
      wayId: string;
      from: Point;
      to: Point;
      lengthM: number;
      passes: number;
      waitS: number;
      kind: number[];
    }
  >();
  const entry = (edge: number) => {
    const e = graph.edges[edge];
    if (!e) return undefined;
    const lo = Math.min(e.from, e.to);
    const hi = Math.max(e.from, e.to);
    const key = `${lo}-${hi}`;
    let a = acc.get(key);
    if (!a) {
      const p = graph.nodes[lo];
      const q = graph.nodes[hi];
      if (!p || !q) return undefined;
      a = {
        wayId: e.wayId,
        from: p.pos,
        to: q.pos,
        lengthM: e.lengthM,
        passes: 0,
        waitS: 0,
        kind: [0, 0, 0],
      };
      acc.set(key, a);
    }
    return a;
  };
  for (const [k, n] of Object.entries(result.edgePasses)) {
    const a = entry(Number(k));
    if (a) a.passes += n;
  }
  for (const [k, w] of Object.entries(result.edgeWaitS)) {
    const a = entry(Number(k));
    if (a) a.waitS += w;
  }
  VEHICLE_KINDS.forEach((kind, i) => {
    for (const [k, n] of Object.entries(result.edgePassesByKind[kind] ?? {})) {
      const a = entry(Number(k));
      if (a) a.kind[i] = (a.kind[i] ?? 0) + n;
    }
  });
  return [...acc]
    .map(([key, a]) => ({
      key,
      wayId: a.wayId,
      from: a.from,
      to: a.to,
      lengthM: a.lengthM,
      passesPerH: a.passes / hours,
      waitMinPerH: a.waitS / 60 / hours,
      byKind: {
        tugger: (a.kind[0] ?? 0) / hours,
        forklift: (a.kind[1] ?? 0) / hours,
        agv: (a.kind[2] ?? 0) / hours,
      },
    }))
    .sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
}

/** Anzahl der Klassen der Heatmap; fünf Stufen sind sicher unterscheidbar (A-65). */
export const HEAT_CLASSES = 5;

/** „Schöne“ Schrittweiten je Dekade; fein genug, dass fast immer fünf Klassen belegt sind. */
const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

/**
 * Klassengrenzen 0 < b1 < … < bn ≥ Maximum als „schöne“ Zahlen, n ≤ HEAT_CLASSES. Gleich breite
 * Klassen statt Quantilen, damit die Legende Mengen und keine Ränge zeigt. Leere obere Klassen
 * entfallen, damit der stärkste Abschnitt immer in der obersten Klasse liegt (UI-Review M-1).
 */
export function heatBreaks(max: number): number[] {
  if (!(max > 0)) return [];
  const raw = max / HEAT_CLASSES;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = NICE_STEPS.map((f) => f * mag).find((s) => s >= raw * (1 - 1e-12)) ?? 10 * mag;
  const n = Math.min(HEAT_CLASSES, Math.max(1, Math.ceil(max / step - 1e-9)));
  return Array.from({ length: n }, (_, i) => Number((step * (i + 1)).toPrecision(12)));
}

/**
 * Farbstufe 0 … HEAT_CLASSES − 1 für Klasse `cls` von `n` belegten Klassen: Die oberste belegte
 * Klasse erhält immer die stärkste Stufe.
 */
export function heatColorIndex(cls: number, n: number): number {
  return HEAT_CLASSES - n + cls;
}

/** Linienbreite der Heatmap je Farbstufe in m (auch für die Legende). */
export function heatWidth(colorIndex: number): number {
  return 0.3 + 0.2 * colorIndex;
}

/** Linienbreite im Spaghetti-Diagramm in m: Wurzel der Durchfahrten, mindestens 0,25 m. */
export function spaghettiWidth(value: number, max: number): number {
  return max > 0 ? 0.25 + 0.75 * Math.sqrt(Math.max(0, value) / max) : 0.25;
}

/** Nachkommastellen für Klassengrenzen mit Schrittweite `step`, z. B. 0,25 → 2, 1,5 → 1, 20 → 0. */
export function breakDigits(step: number): number {
  if (!(step > 0)) return 0;
  for (let d = 0; d <= 6; d++)
    if (Math.abs(Math.round(step * 10 ** d) - step * 10 ** d) < 1e-9) return d;
  return 6;
}

/** Klasse 0 … HEAT_CLASSES − 1 für einen Wert > 0; −1 für 0 (nicht befahren bzw. keine Wartezeit). */
export function heatClass(value: number, breaks: readonly number[]): number {
  if (!(value > 0) || breaks.length === 0) return -1;
  const i = breaks.findIndex((b) => value <= b);
  return i < 0 ? breaks.length - 1 : i;
}

/** Wert der gewählten Kennzahl für einen Abschnitt. */
export function overlayValue(seg: TrafficSegment, overlay: TrafficOverlay): number {
  if (overlay === 'wait') return seg.waitMinPerH;
  if (overlay === 'passes' || overlay === 'spaghetti') return seg.passesPerH;
  return 0;
}

/** Die am stärksten belasteten Abschnitte für die Textliste (Tastatur- und Bildschirmleser-Zugang). */
export function topSegments(
  segs: readonly TrafficSegment[],
  overlay: TrafficOverlay,
  n: number,
): TrafficSegment[] {
  return segs
    .filter((s) => overlayValue(s, overlay) > 0)
    .sort((a, b) => overlayValue(b, overlay) - overlayValue(a, overlay))
    .slice(0, n);
}
