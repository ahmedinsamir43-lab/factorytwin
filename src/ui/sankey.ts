import type { TransportRecord } from '../sim/model/factory-model';
import { cellKey, flowMatrix, type FlowLoad, type FlowMeasure } from './flow-matrix';

/** Mengenmaße des Sankey-Diagramms (US-308); Aufwandsmaße bleiben der Von-Nach-Matrix vorbehalten. */
export type SankeyMeasure = Extract<FlowMeasure, 'lt' | 'te'>;
/**
 * LT voreingestellt: nur in LT ist das Diagramm an den Knoten mengenerhaltend (Zufluss = Abfluss
 * bis auf Bestandsänderung, Schmidt 2008, Teil II). In TE gibt ein Knoten mit Vereinzelung
 * (Supermarkt: Paletten herein, einzelne KLT hinaus) mehr ab, als er aufnimmt. Lastspiele bzw.
 * Halte beschreiben keinen Materialfluss und bleiben der Matrix vorbehalten (Logistik-Review US-308).
 */
export const SANKEY_MEASURES: readonly SankeyMeasure[] = ['lt', 'te'];

/**
 * Spalte je Bereichstyp entlang des Materialflusses für das Sankey-Diagramm: Vollgut vom
 * Wareneingang über Lager, Supermarkt und Bereitstellung zur Linie, Leergut von der Linie zum
 * Leergutplatz. Anders als in der Matrix (Leergutplatz vor dem Lager, damit Rückflüsse unter der
 * Diagonale stehen) liegt der Leergutplatz hier hinter der Linie, damit der Leergutstrom vorwärts
 * läuft und nur die Rückgabe an Wareneingang bzw. Supermarkt als Rückfluss erscheint.
 */
const SANKEY_RANK: Readonly<Record<string, number>> = {
  dock: 0,
  storage: 1,
  supermarket: 2,
  buffer: 3,
  // Bereitstellfläche und Linienregal sind parallele Senken am Verbauort, keine Folgestufen
  stagingArea: 5,
  lineRack: 5,
  station: 6,
  shipping: 7,
  emptiesArea: 8,
  parking: 9,
};
const rank = (type: string) => SANKEY_RANK[type] ?? 50;

/** Knoten: Bereichstyp; `back` kennzeichnet die Senke eines Rückflusses (eigener Knoten). */
export interface SankeyNode {
  readonly id: string;
  readonly type: string;
  readonly back: boolean;
  /**
   * Spalte: fortlaufend nach dem Rang der vorhandenen Bereichstypen, Rückflussknoten in der
   * letzten Spalte. Ohne feste Spalte ordnete ECharts nach der Graphentiefe, nicht nach dem
   * Materialfluss (Logistik-Review US-308).
   */
  readonly depth: number;
}

export interface SankeyLink {
  readonly source: string;
  readonly target: string;
  /** Summe über Voll- und Leergut, gleich der Zelle der Von-Nach-Matrix nach Bereichstyp. */
  readonly value: number;
  readonly full: number;
  readonly empty: number;
}

export interface SankeyFlows {
  readonly nodes: readonly SankeyNode[];
  readonly links: readonly SankeyLink[];
  /** Gesamtsumme; gleich `flowMatrix(…, byType: true).total` bei gleichen Filtern. */
  readonly total: number;
  readonly full: number;
  readonly empty: number;
}

export interface SankeyOptions {
  readonly measure: SankeyMeasure;
  readonly load: FlowLoad;
  readonly vehicle: string;
  readonly typeOf: (id: string) => string | undefined;
}

export const backId = (type: string) => `${type}↩`;

/**
 * Verdichtet das Transportjournal zu Mengenströmen zwischen Bereichstypen (US-308). Grundlage ist
 * die Von-Nach-Matrix nach Bereichstyp (A-66) je Ladungsart, damit jede Verbindung genau der
 * Matrixzelle entspricht und die Summen identisch sind. Ströme gegen die Flussrichtung oder
 * innerhalb eines Bereichstyps enden in einem eigenen Rückflussknoten; so bleibt der Graph
 * azyklisch, wie es die spaltenweise Anordnung verlangt (zum Diagrammtyp: Schmidt 2008, J. Ind.
 * Ecol. 12(1), S. 82–94).
 */
export function sankeyFlows(records: readonly TransportRecord[], o: SankeyOptions): SankeyFlows {
  const base = { measure: o.measure, vehicle: o.vehicle, typeOf: o.typeOf, byType: true };
  const loads = o.load === 'all' ? (['full', 'empty'] as const) : [o.load];
  const links = new Map<string, { source: string; target: string; full: number; empty: number }>();
  const nodes = new Map<string, Omit<SankeyNode, 'depth'>>();
  const node = (type: string, back: boolean) => {
    const id = back ? backId(type) : type;
    if (!nodes.has(id)) nodes.set(id, { id, type, back });
    return id;
  };
  let full = 0;
  let empty = 0;
  for (const load of loads) {
    const m = flowMatrix(records, { ...base, load });
    for (const from of m.rows)
      for (const to of m.cols) {
        const v = m.cells.get(cellKey(from, to)) ?? 0;
        if (v <= 0) continue;
        const source = node(from, false);
        const target = node(to, rank(to) <= rank(from));
        const k = cellKey(source, target);
        const l = links.get(k) ?? { source, target, full: 0, empty: 0 };
        l[load] += v;
        links.set(k, l);
        if (load === 'full') full += v;
        else empty += v;
      }
  }
  const ranks = [
    ...new Set([...nodes.values()].filter((n) => !n.back).map((n) => rank(n.type))),
  ].sort((a, b) => a - b);
  const depthOf = (n: Omit<SankeyNode, 'depth'>) =>
    n.back ? ranks.length : ranks.indexOf(rank(n.type));
  const order = (n: Omit<SankeyNode, 'depth'>) => depthOf(n) * 100 + rank(n.type);
  return {
    nodes: [...nodes.values()]
      .sort((a, b) => order(a) - order(b) || (a.id < b.id ? -1 : 1))
      .map((n) => ({ ...n, depth: depthOf(n) })),
    links: [...links.values()].map((l) => ({ ...l, value: l.full + l.empty })),
    total: full + empty,
    full,
    empty,
  };
}
