import { describe, expect, it } from 'vitest';
import { buildWayGraph, type GraphEdge, type WayGraph } from '../../src/domain/layout/way-graph';
import type { Scenario } from '../../src/domain/schema/scenario';
import { Xoshiro128ss } from '../../src/sim/core/rng';
import { TrafficControl } from '../../src/sim/routing/traffic';
import { kpi, must, newModel } from './support/factory-reference';
import { loadDemoV1, withoutCalendar } from './support/logistics-reference';

/**
 * Segmentreservierung (US-204, A-34, ADR-0006), Prüflauf 7.
 *
 * Im Fabrikmodell je Ereignis: Belegung jeder gerichteten Kante innerhalb der Kapazität (leere
 * Kante nimmt stets ein Fahrzeug auf; sonst capacityVehicles bzw. Σ (Länge + 1 m) ≤ Kantenlänge),
 * Zuteilung je Kante in Wartereihenfolge (FIFO), Summe der Wartezeiten je Kante = Kennzahl =
 * Summe der Zustandszeiten „blocked“ der Fahrzeuge.
 *
 * Deadlock-Erkennung: randomisierter Gegentest gegen eine unabhängige Zyklensuche im Wartegraphen
 * (Fahrzeug a wartet auf alle Belegenden seiner Wunschkante und alle vor ihm Wartenden).
 */

interface TrafficView {
  edgeOf(agentId: string): number | undefined;
  waitingFor(agentId: string): number | undefined;
  occupancy(edge: number): number;
}

function trafficOf(m: unknown): TrafficView {
  const t = (m as { traffic?: unknown }).traffic;
  if (!(t instanceof TrafficControl)) throw new Error('Verkehrssteuerung nicht gefunden');
  return t;
}

function capacityOk(
  s: Scenario,
  g: WayGraph,
  edge: number,
  agents: readonly string[],
  lengths: ReadonlyMap<string, number>,
): boolean {
  if (agents.length <= 1) return true;
  const e = must(g.edges[edge], 'Kante');
  const cap = s.layout.ways.find((w) => w.id === e.wayId)?.capacityVehicles;
  if (cap !== undefined) return agents.length <= cap;
  const used = agents.reduce((a, id) => a + must(lengths.get(id), id) + 1, 0);
  return used <= e.lengthM + 1e-9;
}

const variants = (): { name: string; s: Scenario; rep: number }[] => {
  const cap1 = structuredClone(loadDemoV1());
  for (const w of cap1.layout.ways) w.capacityVehicles = 1;
  // ohne Kalender und Personal: sonst bleiben Stapler über der Fahrerzahl unbesetzt
  const more = withoutCalendar(structuredClone(loadDemoV1()));
  for (let i = 1; i <= 4; i++)
    more.fleet.push({ id: `STA-X${String(i)}`, typeId: 'VT-STA', homeAccessPointId: 'AP-STO-1' });
  return [
    { name: 'Demo v1', s: loadDemoV1(), rep: 0 },
    { name: 'Demo v1 ohne Kalender', s: withoutCalendar(structuredClone(loadDemoV1())), rep: 1 },
    { name: 'Kapazität 1 je Kante', s: cap1, rep: 0 },
    { name: '4 zusätzliche Stapler', s: more, rep: 0 },
  ];
};

describe('Segmentreservierung im Fabrikmodell', () => {
  it.each(variants())('$name: Kapazität, FIFO und Wartezeitbilanz je Ereignis', ({ s, rep }) => {
    const g = buildWayGraph(s);
    const types = new Map(s.catalog.vehicleTypes.map((t) => [t.id, t]));
    const ids = s.fleet.map((v) => v.id);
    const lengths = new Map(
      s.fleet.map((v) => [v.id, must(types.get(v.typeId), v.typeId).lengthM] as const),
    );
    const m = newModel(s, 2026, rep);
    const tc = trafficOf(m);
    // Wartebeginn je Fahrzeug (Schrittnummer) und Warteliste je Kante in Beobachtungsreihenfolge
    const waitStart = new Map<string, { edge: number; step: number; t: number }>();
    let step = 0;
    let fifoViolations = 0;
    let capViolations = 0;
    let waits = 0;
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      step++;
      const byEdge = new Map<number, string[]>();
      for (const id of ids) {
        const e = tc.edgeOf(id);
        if (e !== undefined) byEdge.set(e, [...(byEdge.get(e) ?? []), id]);
      }
      for (const [e, occ] of byEdge) {
        if (tc.occupancy(e) !== occ.length) capViolations++;
        if (!capacityOk(s, g, e, occ, lengths)) capViolations++;
      }
      const granted: string[] = [];
      for (const id of ids) {
        const w = tc.waitingFor(id);
        const prev = waitStart.get(id);
        if (w !== undefined && prev === undefined) {
          waitStart.set(id, { edge: w, step, t: m.sim.now });
          waits++;
        } else if (w === undefined && prev !== undefined) granted.push(id);
      }
      for (const id of granted) {
        const mine = must(waitStart.get(id), id);
        for (const [other, o] of waitStart) {
          if (other === id || granted.includes(other) || o.edge !== mine.edge) continue;
          if (o.step < mine.step) fifoViolations++;
        }
      }
      for (const id of granted) waitStart.delete(id);
    }
    const r = m.results();
    let blocked = 0;
    for (const id of ids) blocked += r.tuggerStates[id]?.['blocked'] ?? 0;
    const edgeSum = Object.values(r.edgeWaitS).reduce((a, x) => a + x, 0);
    const ongoing = [...waitStart.values()].reduce(
      (a, w) => a + m.sim.now - Math.max(w.t, s.experiment.warmUpS),
      0,
    );
    console.info(
      `[Verkehr] ${String(waits)} Wartephasen, Summe ${edgeSum.toFixed(3)} s, blocked ${blocked.toFixed(3)} s`,
    );
    expect(waits).toBeGreaterThan(0);
    expect(capViolations).toBe(0);
    expect(fifoViolations).toBe(0);
    expect(Math.abs(kpi(r, 'traffic.waitTotalMin') * 60 - edgeSum)).toBeLessThan(1e-6);
    expect(Math.abs(blocked - (edgeSum + ongoing))).toBeLessThan(1e-6);
    expect(kpi(r, 'traffic.deadlocks')).toBe(0);
  });
});

/** Ring aus k gerichteten Kanten 0 → 1 → … → k − 1 → 0. */
function ring(k: number, lengthM: number): WayGraph {
  const edges: GraphEdge[] = Array.from({ length: k }, (_x, i) => ({
    index: i,
    from: i,
    to: (i + 1) % k,
    lengthM,
    wayId: `W${String(i)}`,
    allowed: ['forklift'],
    speedLimitMps: undefined,
  }));
  return {
    nodes: edges.map((_e, i) => ({ index: i, pos: { x: i, y: 0 } })),
    edges,
    outgoing: edges.map((e) => [e.index]),
    accessPoints: new Map(),
  };
}

/** Knoten, die in einem Zyklus des gerichteten Graphen liegen (Tarjan, SCC mit ≥ 2 Knoten). */
function inCycles(adj: ReadonlyMap<string, readonly string[]>): Set<string> {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out = new Set<string>();
  const visit = (v: string): void => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(must(low.get(v), v), must(low.get(w), w)));
      } else if (on.has(w)) low.set(v, Math.min(must(low.get(v), v), must(idx.get(w), w)));
    }
    if (low.get(v) === idx.get(v)) {
      const scc: string[] = [];
      for (;;) {
        const w = must(stack.pop(), 'Stapel');
        on.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1 || (adj.get(v) ?? []).includes(v)) for (const w of scc) out.add(w);
    }
  };
  for (const v of adj.keys()) if (!idx.has(v)) visit(v);
  return out;
}

describe('Deadlock-Erkennung: randomisierter Gegentest', () => {
  it('300 Zufallsabläufe: erkannte Deadlocks = Zyklen im Wartegraphen, FIFO, Kapazität 1', () => {
    let deadlocksSeen = 0;
    let mismatches = 0;
    let falseAlarms = 0;
    let missed = 0;
    let fifo = 0;
    for (let run = 0; run < 300; run++) {
      const rng = Xoshiro128ss.fromSeed(1000 + run);
      const k = 3 + (run % 4);
      const n = 2 + (run % 5);
      const g = ring(k, 5);
      const granted: string[] = [];
      const tc = new TrafficControl(
        g,
        new Map(g.edges.map((e) => [e.wayId, 1])),
        () => 0,
        (id) => granted.push(id),
      );
      const agents = Array.from({ length: n }, (_x, i) => `A${String(i)}`);
      for (const id of agents) tc.register({ id, lengthM: 3.5 });
      // unabhängige Buchführung
      const at = new Map<string, number | undefined>(agents.map((a) => [a, undefined]));
      const want = new Map<string, number | undefined>(agents.map((a) => [a, undefined]));
      const queues = Array.from({ length: k }, () => [] as string[]);
      const occupants = (e: number) => agents.filter((a) => at.get(a) === e);
      for (let op = 0; op < 200; op++) {
        const free = agents.filter((a) => want.get(a) === undefined);
        if (free.length === 0) break;
        const a = must(free[Math.floor(rng.nextFloat() * free.length)], 'Fahrzeug');
        const cur = at.get(a);
        if (cur !== undefined && rng.nextFloat() < 0.15) {
          tc.leave(a);
          at.set(a, undefined);
        } else {
          const target = cur === undefined ? Math.floor(rng.nextFloat() * k) : (cur + 1) % k;
          const q = must(queues[target], 'Warteschlange');
          if (q.length === 0 && occupants(target).length === 0) {
            expect(tc.request(a, target)).toBe(true);
            at.set(a, target);
          } else {
            expect(tc.request(a, target)).toBe(false);
            want.set(a, target);
            q.push(a);
          }
        }
        // Zuteilungen in der gemeldeten Reihenfolge nachvollziehen: Kopf der Warteschlange, Kante frei
        for (const got of granted.splice(0)) {
          const e = want.get(got);
          const q = e === undefined ? undefined : queues[e];
          if (e === undefined || q?.[0] !== got || occupants(e).length > 0) {
            fifo++;
            continue;
          }
          q.shift();
          want.set(got, undefined);
          at.set(got, e);
        }
        // keine zulässige Zuteilung darf ausstehen
        for (let e = 0; e < k; e++)
          if (must(queues[e], 'Warteschlange').length > 0 && occupants(e).length === 0) fifo++;
        for (const x of agents) {
          if (tc.edgeOf(x) !== at.get(x) || tc.waitingFor(x) !== want.get(x)) mismatches++;
        }
        const adj = new Map<string, string[]>();
        for (const x of agents) {
          const e = want.get(x);
          if (e === undefined) continue;
          const q = must(queues[e], 'Warteschlange');
          adj.set(x, [...occupants(e), ...q.slice(0, q.indexOf(x))]);
        }
        const cyc = inCycles(adj);
        if (cyc.size > 0) deadlocksSeen++;
        for (const x of agents) {
          if (tc.isDeadlocked(x) && !cyc.has(x)) falseAlarms++;
          if (!tc.isDeadlocked(x) && cyc.has(x)) missed++;
        }
      }
    }
    console.info(
      `[Deadlock] ${String(deadlocksSeen)} Zustände mit Zyklus; Fehlalarme ${String(falseAlarms)}, ` +
        `nicht markierte Zyklusmitglieder ${String(missed)}`,
    );
    expect(deadlocksSeen).toBeGreaterThan(0);
    expect(fifo).toBe(0);
    expect(mismatches).toBe(0);
    expect(falseAlarms).toBe(0);
    // Jedes Fahrzeug in einem Zyklus des Wartegraphen gilt als verklemmt (auch wenn mehrere Zyklen
    // gleichzeitig entstehen, z. B. über die Warteschlangenreihenfolge).
    expect(missed).toBe(0);
  });
});
