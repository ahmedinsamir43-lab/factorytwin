import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { buildWayGraph } from '../../domain/layout/way-graph';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const load = (rel: string): Scenario =>
  scenarioSchema.parse(JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf-8')));
const demo = load('../../../scenarios/demo-cockpit.json');
const v0 = load('../../../scenarios/reference/demo-cockpit-v0.json');
const run = (s: Scenario, rep = 0) => new FactoryModel(s, new RngStreams(7, rep)).run();

describe('Segmentreservierung im Fabrikmodell (US-204)', () => {
  const r = run(demo);

  it('Stapler behindern sich auf dem Ring; kein Deadlock, kein Fahrzeug wartet am Laufende', () => {
    expect(r.kpis['traffic.waitEvents'] ?? 0).toBeGreaterThan(0);
    expect(r.kpis['traffic.deadlocks']).toBe(0);
    expect(r.deadlocks).toEqual([]);
    expect(r.kpis['traffic.waitingAtEnd']).toBe(0);
    // Wartezeiten fallen nur auf Kanten an, die tatsächlich befahren werden.
    for (const e of Object.keys(r.edgeWaitS)) expect(r.edgePasses[e] ?? 0).toBeGreaterThan(0);
    const sum = Object.values(r.edgeWaitS).reduce((a, b) => a + b, 0);
    expect(sum / 60).toBeCloseTo(r.kpis['traffic.waitTotalMin'] ?? 0, 6);
  });

  it('Wartezeit erscheint als Zustand „blocked“ der Fahrzeuge', () => {
    const blocked = Object.values(r.tuggerStates).reduce((a, s) => a + (s['blocked'] ?? 0), 0);
    expect(blocked).toBeGreaterThan(0);
  });

  it('geringere Segmentkapazität erhöht die Wartezeit (Monotonie)', () => {
    const s = structuredClone(demo);
    s.layout.ways = s.layout.ways.map((w) =>
      w.allowedVehicleKinds.includes('forklift') ? { ...w, capacityVehicles: 1 } : w,
    );
    const tight = run(s);
    expect(tight.kpis['traffic.waitTotalMin'] ?? 0).toBeGreaterThan(
      r.kpis['traffic.waitTotalMin'] ?? 0,
    );
    for (const c of tight.conservation)
      expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
  });

  it('ein einzelnes Fahrzeug (Referenz v0) wartet nie', () => {
    const g = buildWayGraph(v0);
    expect(g.edges.length).toBeGreaterThan(0);
    const res = run(v0);
    expect(res.kpis['traffic.waitEvents']).toBe(0);
    expect(res.kpis['traffic.deadlocks']).toBe(0);
  });

  it('Reproduzierbarkeit bleibt erhalten', () => {
    expect(run(demo).eventLogHash).toBe(r.eventLogHash);
  });
});
