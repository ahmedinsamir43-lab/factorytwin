import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  ),
);
const run = (s: Scenario, rep = 0) => new FactoryModel(s, new RngStreams(7, rep)).run();

function withoutFailures(s: Scenario): Scenario {
  const c = structuredClone(s);
  for (const l of c.lines) for (const st of l.stations) delete st.failure;
  for (const t of c.catalog.vehicleTypes) delete t.failure;
  return c;
}

describe('Störungen im Fabrikmodell (US-205)', () => {
  const on = run(demo);
  const off = run(withoutFailures(demo));

  it('Störungen erzeugen Bandstillstand mit Ursache „Störung“ und senken die Ausbringung', () => {
    expect(on.kpis['stopsFailure'] ?? 0).toBeGreaterThan(0);
    expect(on.kpis['stopFailureMin'] ?? 0).toBeGreaterThan(0);
    expect(off.kpis['stopsFailure']).toBe(0);
    expect(off.kpis['stopFailureMin']).toBe(0);
    expect(on.kpis['throughputPerH'] ?? 99).toBeLessThan(off.kpis['throughputPerH'] ?? 0);
  });

  it('Zustand „down“ erscheint bei Stationen; Stationsverfügbarkeit in Betriebszeit ≈ 98,8 %', () => {
    let working = 0;
    let down = 0;
    for (const st of Object.values(on.stationStates)) {
      working += st['working'] ?? 0;
      down += st['down'] ?? 0;
    }
    expect(down).toBeGreaterThan(0);
    // A = 240 / 243 ≈ 0,988; Einzellauf mit 7 Stationen à ≈ 24 h Betriebszeit: grobe Schranke
    const a = working / (working + down);
    expect(a).toBeGreaterThan(0.97);
    expect(a).toBeLessThan(0.999);
    for (const st of Object.values(off.stationStates)) expect(st['down'] ?? 0).toBe(0);
  });

  it('Fahrzeugstörungen treten auf und unterbrechen keine Mengenbilanz', () => {
    let down = 0;
    for (const rep of [0, 1, 2]) {
      const r = rep === 0 ? on : run(demo, rep);
      for (const v of Object.values(r.tuggerStates)) down += v['down'] ?? 0;
      for (const c of r.conservation)
        expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
    }
    expect(down).toBeGreaterThan(0);
  });

  it('ohne Störungsangaben bleibt das Ergebnis unverändert reproduzierbar', () => {
    expect(run(withoutFailures(demo)).eventLogHash).toBe(off.eventLogHash);
    expect(run(demo).eventLogHash).toBe(on.eventLogHash);
    expect(on.eventLogHash).not.toBe(off.eventLogHash);
  });
});
