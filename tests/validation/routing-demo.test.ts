import { describe, expect, it } from 'vitest';
import { buildWayGraph } from '../../src/domain/layout/way-graph';
import { RouteTable } from '../../src/sim/routing/shortest-path';
import { ROUTING_TOL, checkPath, loadDemo, relErr } from './support/routing-reference';

/**
 * Referenzfall Demo-Szenario (US-107): Einbahn-Rundkurs im Uhrzeigersinn, Rechteck
 * x 10–70 m, y 23,5–33,5 m ⇒ Länge L = 2 · 60 + 2 · 10 = 140 m.
 *
 * Handrechnung der Andienpunkte (Rotation 0, Lage = Objektecke + lokale Lage):
 * - AP-SM-1: (20 + 10 | 12 + 10) = (30 | 22), Projektion auf W-N (y = 23,5), Abstand 1,5 m
 * - AP-LR-0k0: (21 + 6(k−1) + 2 | 35) = (23, 29, 35, 41, 47, 53 | 35), Projektion auf W-S
 *   (y = 33,5), Abstand 1,5 m; Reichweite 3/2 + 1 = 2,5 m
 *
 * Bogenlänge s entlang des Rundkurses ab der Ecke (10 | 23,5):
 * - W-N (Osten): s = x − 10, W-E (Süden): s = 60 + (y − 23,5)
 * - W-S (Westen): s = 70 + (70 − x), W-W (Norden): s = 130 + (33,5 − y)
 * Distanz d(a, b) = (s_b − s_a) mod 140.
 */
const L = 140;
const arc: Readonly<Record<string, number>> = {
  'AP-SM-1': 20,
  'AP-LR-010': 117,
  'AP-LR-020': 111,
  'AP-LR-030': 105,
  'AP-LR-040': 99,
  'AP-LR-050': 93,
  'AP-LR-060': 87,
};
const position: Readonly<Record<string, { x: number; y: number }>> = {
  'AP-SM-1': { x: 30, y: 22 },
  'AP-LR-010': { x: 23, y: 35 },
  'AP-LR-020': { x: 29, y: 35 },
  'AP-LR-030': { x: 35, y: 35 },
  'AP-LR-040': { x: 41, y: 35 },
  'AP-LR-050': { x: 47, y: 35 },
  'AP-LR-060': { x: 53, y: 35 },
};
const ids = Object.keys(arc);
const handDistance = (a: string, b: string): number =>
  ((((arc[b] ?? Number.NaN) - (arc[a] ?? Number.NaN)) % L) + L) % L;

const demo = loadDemo();
const graph = buildWayGraph(demo);
const rt = new RouteTable(graph, 'tugger');
const route = demo.tuggerRoutes[0];

describe('Wegfindung Demo-Szenario: Einbahn-Rundkurs', () => {
  it('Rundkurs: 140 m, ein einziger gerichteter Zyklus über alle Knoten', () => {
    const total = graph.edges.reduce((a, e) => a + e.lengthM, 0);
    expect(relErr(total, L)).toBeLessThanOrEqual(ROUTING_TOL);
    const perWay = new Map<string, number>();
    for (const e of graph.edges) perWay.set(e.wayId, (perWay.get(e.wayId) ?? 0) + e.lengthM);
    expect(Object.fromEntries(perWay)).toEqual({ 'W-N': 60, 'W-E': 10, 'W-S': 60, 'W-W': 10 });
    // 4 Ecken + 7 Andienpunkt-Projektionen; je Knoten genau eine Zu- und eine Abfahrt
    expect(graph.nodes).toHaveLength(11);
    expect(graph.edges).toHaveLength(11);
    const indeg = new Array<number>(graph.nodes.length).fill(0);
    for (const e of graph.edges) indeg[e.to] = (indeg[e.to] ?? 0) + 1;
    expect(indeg.every((d) => d === 1)).toBe(true);
    expect(graph.outgoing.every((o) => o.length === 1)).toBe(true);
  });

  it('Andienpunkte liegen wie von Hand gerechnet und sind 1,5 m neben der Mittellinie angebunden', () => {
    expect(new Set(graph.accessPoints.keys())).toEqual(new Set(ids));
    for (const id of ids) {
      const b = graph.accessPoints.get(id);
      const p = position[id];
      expect(b?.position).toEqual(p);
      expect(b?.offsetM).toBe(1.5);
      const node = graph.nodes[b?.node ?? -1];
      expect(node?.pos).toEqual({ x: p?.x, y: id === 'AP-SM-1' ? 23.5 : 33.5 });
    }
  });

  it('Distanzmatrix aller 49 Andienpunkt-Paare = Handrechnung (rel. 1e-9)', () => {
    const worst = { err: 0, pair: '' };
    for (const a of ids) {
      for (const b of ids) {
        const err = relErr(rt.distance(a, b), handDistance(a, b));
        if (err > worst.err) Object.assign(worst, { err, pair: `${a}→${b}` });
      }
    }
    expect(worst.err).toBeLessThanOrEqual(ROUTING_TOL);
    // Stichproben ausdrücklich
    expect(rt.distance('AP-SM-1', 'AP-LR-060')).toBe(67);
    expect(rt.distance('AP-LR-010', 'AP-SM-1')).toBe(43);
    expect(rt.distance('AP-LR-050', 'AP-LR-060')).toBe(134);
  });

  it('vollständiger Umlauf Start → Halte in Routenreihenfolge → Start = 140 m', () => {
    expect(route?.startAccessPointId).toBe('AP-SM-1');
    const seq = [
      route?.startAccessPointId ?? '',
      ...(route?.stops ?? []).map((s) => s.accessPointId),
      route?.startAccessPointId ?? '',
    ];
    expect(seq).toEqual([
      'AP-SM-1',
      'AP-LR-060',
      'AP-LR-050',
      'AP-LR-040',
      'AP-LR-030',
      'AP-LR-020',
      'AP-LR-010',
      'AP-SM-1',
    ]);
    const legs = seq.slice(1).map((to, i) => rt.distance(seq[i] ?? '', to));
    expect(legs).toEqual([67, 6, 6, 6, 6, 6, 43]);
    const tour = legs.reduce((a, d) => a + d, 0);
    expect(relErr(tour, L)).toBeLessThanOrEqual(ROUTING_TOL);
    // Ein Umlauf befährt jede Kante des Rundkurses genau einmal
    const used = seq.slice(1).flatMap((to, i) => rt.path(seq[i] ?? '', to) ?? []);
    expect([...used].sort((a, b) => a - b)).toEqual(graph.edges.map((e) => e.index));
  });

  it('Dreiecksungleichung für alle 343 Tripel; Pfade konsistent, zulässig, Einbahn eingehalten', () => {
    let triples = 0;
    for (const a of ids) {
      for (const b of ids) {
        for (const c of ids) {
          expect(rt.distance(a, c)).toBeLessThanOrEqual(rt.distance(a, b) + rt.distance(b, c));
          triples++;
        }
        const path = rt.path(a, b);
        expect(path).toBeDefined();
        const issues = checkPath(
          demo.layout,
          graph,
          'tugger',
          path ?? [],
          graph.accessPoints.get(a)?.node ?? -1,
          graph.accessPoints.get(b)?.node ?? -1,
          rt.distance(a, b),
        );
        expect(issues).toEqual([]);
      }
    }
    expect(triples).toBe(343);
  });
});

/**
 * Routenzug-Umlaufzeit (deterministisch): T = L/v + n · t_Halt + Σ t_Umschlag.
 * Noch nicht prüfbar, weil das Fahrzeugmodell erst mit US-110 entsteht. Hier wird nur der
 * erwartete Wert aus der RouteTable-Länge und den Fahrzeugparametern dokumentiert.
 */
describe('Routenzug-Umlaufzeit (erwarteter Wert, Prüfung ab US-110)', () => {
  const vt = demo.catalog.vehicleTypes.find((t) => t.id === 'VT-RZ');

  it('Fahr- und Halteanteil aus RouteTable-Länge und Fahrzeugtyp', () => {
    const seq = ['AP-SM-1', ...(route?.stops ?? []).map((s) => s.accessPointId), 'AP-SM-1'];
    const length = seq.slice(1).reduce((a, to, i) => a + rt.distance(seq[i] ?? '', to), 0);
    const nStops = route?.stops.length ?? 0;
    const tHalt = vt?.stopOverheadS.kind === 'const' ? vt.stopOverheadS.value : Number.NaN;
    expect(length).toBe(140);
    expect(nStops).toBe(6);
    expect(tHalt).toBe(30);
    // beladen 1,4 m/s ⇒ 100 s; leer 1,7 m/s ⇒ 82,35 s
    expect(relErr(length / (vt?.speedLoadedMps ?? Number.NaN), 100)).toBeLessThanOrEqual(
      ROUTING_TOL,
    );
    expect(relErr(length / (vt?.speedEmptyMps ?? Number.NaN), 140 / 1.7)).toBeLessThanOrEqual(
      ROUTING_TOL,
    );
    expect(nStops * tHalt).toBe(180);
    // Erwartung für US-110 bei n_LT umgeschlagenen Ladungsträgern à 10 s:
    // T_Umlauf = 100 s + 180 s + 10 s · n_LT (bei v = 1,4 m/s auf dem gesamten Umlauf)
  });

  it.todo('simulierte Umlaufzeit = L/v + n · t_Halt + Σ t_Umschlag (Fahrzeugmodell US-110)');
});
