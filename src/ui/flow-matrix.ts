import type { TransportRecord } from '../sim/model/factory-model';

/** Ladungsart der Von-Nach-Matrix (US-305). */
export type FlowLoad = 'full' | 'empty' | 'all';
/**
 * Maß der Matrix (A-66): Ladungsträger (LT), Transporteinheiten (TE), Fahrten sowie
 * Transportaufwand als Menge × kürzester Fahrweg in LT·m bzw. TE·m.
 */
export type FlowMeasure = 'lt' | 'te' | 'trips' | 'ltm' | 'tem';
export const FLOW_MEASURES: readonly FlowMeasure[] = ['lt', 'te', 'trips', 'ltm', 'tem'];
/** Maße mit Entfernung; große Werte werden in Tausend angezeigt. */
export const isDistanceMeasure = (m: FlowMeasure) => m === 'ltm' || m === 'tem';

/**
 * Transporteinheiten einer Beziehung (A-66, Logistik-Review US-305): Der Routenzug handhabt jeden
 * Ladungsträger einzeln; Stapler und FTS bewegen je Lastspiel genau eine Ladeeinheit (Palette mit
 * mehreren KLT, GLT, JIS-Gestell oder Leergutstapel), also eine TE je Fahrt.
 */
export const transportUnits = (r: TransportRecord): number =>
  r.vehicleKind === 'tugger' ? r.lt : r.trips;

/** Rang einer Objektart entlang des Materialflusses für die gemeinsame Achse. */
const FLOW_RANK: Readonly<Record<string, number>> = {
  dock: 0,
  // Leergutplatz vor dem Lager: Leergut fließt von der Linie zum Leergutplatz und weiter zum Dock,
  // beide Ströme liegen damit unter der Diagonale (UI-Nachprüfung H2)
  emptiesArea: 0.5,
  storage: 1,
  supermarket: 2,
  buffer: 3,
  stagingArea: 4,
  lineRack: 5,
  station: 6,
  shipping: 7,
  parking: 9,
};
/** Bekannte Objektart (für die Beschriftung nach Bereichstyp). */
export const isKnownType = (type: string): boolean => Object.hasOwn(FLOW_RANK, type);
export const flowRank = (type: string | undefined): number =>
  type === undefined ? 99 : (FLOW_RANK[type] ?? 50);

export interface FlowOptions {
  readonly load: FlowLoad;
  readonly measure: FlowMeasure;
  /** Fahrzeugart oder alle. */
  readonly vehicle: string;
  /** Objektart je Objekt-ID; bestimmt die Reihenfolge der Achse. */
  readonly typeOf: (id: string) => string | undefined;
  /** Verdichtung nach Bereichstyp statt je Objekt. */
  readonly byType: boolean;
}

export interface FlowMatrix {
  /** Quellen (Zeilen) und Senken (Spalten) in derselben Reihenfolge entlang des Materialflusses. */
  readonly rows: readonly string[];
  readonly cols: readonly string[];
  /** Zellwert je `von|nach`; fehlende Zellen sind 0. */
  readonly cells: ReadonlyMap<string, number>;
  readonly rowTotals: ReadonlyMap<string, number>;
  readonly colTotals: ReadonlyMap<string, number>;
  readonly total: number;
  /** Summen der Grundgrößen unabhängig vom angezeigten Maß. */
  readonly totals: {
    readonly lt: number;
    readonly te: number;
    readonly trips: number;
    /** TE mit definiertem Fahrweg und deren Transportaufwand (mittlere Entfernung je TE). */
    readonly teWithPath: number;
    readonly tem: number;
    /** Beziehungen ohne freigegebenen Fahrweg (gehen in Mengen, nicht in den Aufwand ein). */
    readonly withoutPath: number;
  };
}

export const cellKey = (from: string, to: string) => `${from}|${to}`;

function value(r: TransportRecord, measure: FlowMeasure): number {
  const d = Number.isFinite(r.distanceM) ? r.distanceM : 0;
  switch (measure) {
    case 'lt':
      return r.lt;
    case 'te':
      return transportUnits(r);
    case 'trips':
      return r.trips;
    case 'ltm':
      return r.lt * d;
    case 'tem':
      return transportUnits(r) * d;
  }
}

/**
 * Verdichtet das Transportjournal zur Von-Nach-Matrix (A-66). Zeilen und Spalten teilen eine
 * Reihenfolge entlang des Materialflusses (Wareneingang, Lager, Supermarkt, Bereitstellung,
 * Leergut), damit Rückflüsse unter der Diagonale stehen; leere Zeilen und Spalten entfallen.
 */
export function flowMatrix(records: readonly TransportRecord[], o: FlowOptions): FlowMatrix {
  const cells = new Map<string, number>();
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  const totals = { lt: 0, te: 0, trips: 0, teWithPath: 0, tem: 0, withoutPath: 0 };
  let total = 0;
  // Beziehungen (Objektpaare) ohne Fahrweg, unabhängig von Ladung und Fördermittel (UI-Nachprüfung N7)
  const noPath = new Set<string>();
  const node = (id: string) => (o.byType ? (o.typeOf(id) ?? id) : id);
  for (const r of records) {
    if (o.load !== 'all' && r.load !== o.load) continue;
    if (o.vehicle !== 'all' && r.vehicleKind !== o.vehicle) continue;
    const te = transportUnits(r);
    totals.lt += r.lt;
    totals.te += te;
    totals.trips += r.trips;
    if (Number.isFinite(r.distanceM)) {
      totals.teWithPath += te;
      totals.tem += te * r.distanceM;
    } else noPath.add(cellKey(r.from, r.to));
    const v = value(r, o.measure);
    const from = node(r.from);
    const to = node(r.to);
    const k = cellKey(from, to);
    cells.set(k, (cells.get(k) ?? 0) + v);
    rowTotals.set(from, (rowTotals.get(from) ?? 0) + v);
    colTotals.set(to, (colTotals.get(to) ?? 0) + v);
    total += v;
  }
  totals.withoutPath = noPath.size;
  const rankOf = (n: string) => flowRank(o.byType ? n : o.typeOf(n));
  const axis = [...new Set([...rowTotals.keys(), ...colTotals.keys()])].sort(
    (a, b) => rankOf(a) - rankOf(b) || (a < b ? -1 : a > b ? 1 : 0),
  );
  return {
    rows: axis.filter((n) => rowTotals.has(n)),
    cols: axis.filter((n) => colTotals.has(n)),
    cells,
    rowTotals,
    colTotals,
    total,
    totals,
  };
}

/** Relative Leuchtdichte nach WCAG 2.1 für die Textfarbe auf schattierten Zellen. */
export function relativeLuminance(rgb: number): number {
  const ch = [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

/** Dunkle oder helle Schrift, je nachdem, welche auf der Zellfarbe den höheren Kontrast hat. */
export function textOn(rgb: number): 'dark' | 'light' {
  const l = relativeLuminance(rgb);
  const vsBlack = (l + 0.05) / 0.05;
  const vsWhite = 1.05 / (l + 0.05);
  return vsBlack >= vsWhite ? 'dark' : 'light';
}

/** Kurzbezeichnung wie in der Zeichenfläche: Name bei Station, Supermarkt, Übergabe, Leergut, sonst ID. */
export function shortLabel(o: { id: string; name: string; type: string }): string {
  return o.type === 'station' ||
    o.type === 'supermarket' ||
    o.type === 'shipping' ||
    o.type === 'emptiesArea'
    ? o.name
    : o.id;
}
