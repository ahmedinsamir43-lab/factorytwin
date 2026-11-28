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
 * Noch nicht prüfbar, weil das Fahrzeugmodell erst mit US-110 entsteht. Hier wird der erwartete
 * Wert nach docs/demo-szenario.md, Abschn. 6.2, aus RouteTable-Länge, Fahrzeugtyp und den
 * Bedarfsdaten des Szenarios hergeleitet:
 * - L = 140 m, v = 1,4 m/s (beladen, auf dem gesamten Umlauf) ⇒ 100 s
 * - 6 Halte à 30 s (je Linienregal einer; ST-070 ohne Linienregal) ⇒ 180 s
 * - KLT-Bedarf 40,933 KLT/h = 614/15 KLT/h (13 Kanban-Regelkreise) ⇒ je 30-min-Umlauf
 *   n = 307/15 ≈ 20,47 Voll- und ebenso viele Leer-KLT
 * - Umschlag an der Linie (Voll ab, Leer auf) und am Supermarkt-Bahnhof (Leer ab, Voll auf)
 *   je 10 s/KLT ⇒ 2 · 2n · 10 s = 12 280/15 s ≈ 818,7 s
 * ⇒ T_Umlauf = 100 + 180 + 818,67 = 3 296/3 s ≈ 1 098,7 s ≈ 18,3 min, Fahrerbindung ≈ 61 %.
 */
describe('Routenzug-Umlaufzeit (erwarteter Wert, Prüfung ab US-110)', () => {
  const vt = demo.catalog.vehicleTypes.find((t) => t.id === 'VT-RZ');
  const cycleS = route?.cycle.kind === 'fixedInterval' ? route.cycle.intervalS : Number.NaN;
  const constant = (d: { kind: string; value?: number } | undefined) =>
    d?.kind === 'const' ? (d.value ?? Number.NaN) : Number.NaN;

  it('Fahr- und Halteanteil aus RouteTable-Länge und Fahrzeugtyp', () => {
    const seq = ['AP-SM-1', ...(route?.stops ?? []).map((s) => s.accessPointId), 'AP-SM-1'];
    const length = seq.slice(1).reduce((a, to, i) => a + rt.distance(seq[i] ?? '', to), 0);
    const nStops = route?.stops.length ?? 0;
    const tHalt = constant(vt?.stopOverheadS);
    expect(length).toBe(140);
    expect(nStops).toBe(6);
    expect(tHalt).toBe(30);
    expect(cycleS).toBe(1800);
    // beladen 1,4 m/s ⇒ 100 s; leer 1,7 m/s ⇒ 82,35 s
    expect(relErr(length / (vt?.speedLoadedMps ?? Number.NaN), 100)).toBeLessThanOrEqual(
      ROUTING_TOL,
    );
    expect(relErr(length / (vt?.speedEmptyMps ?? Number.NaN), 140 / 1.7)).toBeLessThanOrEqual(
      ROUTING_TOL,
    );
    expect(nStops * tHalt).toBe(180);
    // Je Linienregal mit Kanban-Regelkreis genau ein Halt, ST-070 hat kein Linienregal
    const racks = demo.layout.objects.filter((o) => o.type === 'lineRack').map((o) => o.id);
    expect(racks).toEqual(['LR-010', 'LR-020', 'LR-030', 'LR-040', 'LR-050', 'LR-060']);
    expect((route?.stops ?? []).map((s) => s.accessPointId.replace('AP-', '')).sort()).toEqual(
      racks,
    );
  });

  it('Umschlaganteil und erwartete Umlaufzeit aus den Bedarfsdaten (Abschn. 6.2)', () => {
    const rate = 3600 / (demo.lines[0]?.taktTimeS ?? Number.NaN);
    expect(rate).toBe(50);
    const share = (id: string) =>
      id === '*' ? 1 : (demo.products.find((p) => p.id === id)?.mixShare ?? Number.NaN);
    let kltPerH = 0;
    let loops = 0;
    for (const sp of demo.supply) {
      if (sp.kind !== 'kanban') continue;
      loops++;
      expect(sp.tuggerRouteId).toBe(route?.id);
      const station = sp.pointOfUseId.replace('LR-', 'ST-');
      const demand = demo.bom
        .filter((b) => b.partNo === sp.partNo && b.stationId === station)
        .reduce((a, b) => a + rate * share(b.productVariantId) * b.qtyPerUnit, 0);
      const qty = demo.parts.find((p) => p.partNo === sp.partNo)?.qtyPerContainer ?? Number.NaN;
      kltPerH += demand / qty;
    }
    expect(loops).toBe(13);
    // Handrechnung Abschn. 6.1: Σ KLT/h = 40,93 = 614/15
    expect(relErr(kltPerH, 614 / 15)).toBeLessThanOrEqual(ROUTING_TOL);

    const nPerCycle = (kltPerH * cycleS) / 3600; // je Umlauf Voll-KLT = Leer-KLT (Gleichgewicht)
    const tLoad = constant(vt?.loadTimePerLtS);
    const tUnload = constant(vt?.unloadTimePerLtS);
    expect([tLoad, tUnload]).toEqual([10, 10]);
    const handlingLine = nPerCycle * tUnload + nPerCycle * tLoad; // Voll ab, Leer auf
    const handlingSm = nPerCycle * tUnload + nPerCycle * tLoad; // Leer ab, Voll auf
    expect(relErr(handlingLine, 6140 / 15)).toBeLessThanOrEqual(ROUTING_TOL); // ≈ 409,3 s
    const tour = 140 / (vt?.speedLoadedMps ?? Number.NaN) + 6 * 30 + handlingLine + handlingSm;
    expect(relErr(tour, 3296 / 3)).toBeLessThanOrEqual(ROUTING_TOL); // ≈ 1 098,7 s ≈ 18,3 min
    expect(tour / cycleS).toBeCloseTo(0.61, 2); // Fahrerbindung ≈ 61 %
  });

  // Erwartung für US-110 (deterministischer Fall, konstante Zeiten, v = 1,4 m/s auf dem gesamten
  // Umlauf): T_Umlauf = 100 s + 6 · 30 s + 10 s · (n_ab + n_auf)_Linie + 10 s · (n_ab + n_auf)_SM,
  // im Mittel 3 296/3 s ≈ 1 098,7 s (rel. 1e-9 gegen die simulierte Umlaufzeit bei vorgegebenen
  // KLT-Mengen je Umlauf; stochastisch: Mittel über ≥ 10 Replikationen im 95-%-KI).
  it.todo(
    'simulierte Umlaufzeit = 100 s + 180 s + 10 s/KLT · (Linie + Supermarkt-Bahnhof), Mittel ≈ 1 098,7 s (US-110)',
  );
});
