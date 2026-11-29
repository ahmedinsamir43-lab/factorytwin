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
const H = 3600;
const base = run(demo);

describe('Geplante Störereignisse (US-209)', () => {
  it('Routenzugausfall 1 h: Zustand down, mehr Fehlteile, Wirkung in den Kennzahlen', () => {
    const s = structuredClone(demo);
    s.disruptions = [{ kind: 'vehicleDown', vehicleId: 'RZ-1', atS: 6 * H, durationS: H }];
    const r = run(s);
    expect(r.kpis['disruptions.applied']).toBe(1);
    expect(r.tuggerStates['RZ-1']?.['down'] ?? 0).toBeGreaterThanOrEqual(H - 1e-6);
    expect(r.kpis['stopMissingPartMin'] ?? 0).toBeGreaterThan(base.kpis['stopMissingPartMin'] ?? 0);
    expect(r.kpis['throughputPerH'] ?? 99).toBeLessThan(base.kpis['throughputPerH'] ?? 0);
  });

  it('Stationsausfall 30 min: Bandstillstand mit Ursache Störung steigt um ≈ 30 min', () => {
    const s = structuredClone(demo);
    s.disruptions = [{ kind: 'stationDown', stationId: 'ST-030', atS: 8 * H, durationS: 1800 }];
    const r = run(s);
    const delta = (r.kpis['stopFailureMin'] ?? 0) - (base.kpis['stopFailureMin'] ?? 0);
    expect(delta).toBeGreaterThan(25);
    expect(delta).toBeLessThan(45);
  });

  it('Lieferverzug: verspätete Shuttles senken den Lagerbestand', () => {
    const s = structuredClone(demo);
    s.disruptions = (s.inbound?.windows ?? []).slice(0, 8).map((w) => ({
      kind: 'supplierDelay' as const,
      inboundWindowId: w.id,
      occurrence: 1,
      extraDelayS: 4 * H,
    }));
    const r = run(s);
    expect(r.kpis['storage.fillMean'] ?? 1).toBeLessThan(base.kpis['storage.fillMean'] ?? 0);
  });

  it('Schema prüft die Bezüge der Störereignisse', () => {
    const s = structuredClone(demo);
    s.disruptions = [
      { kind: 'vehicleDown', vehicleId: 'XX', atS: 0, durationS: 1 },
      { kind: 'stationDown', stationId: 'YY', atS: 0, durationS: 1 },
      { kind: 'supplierDelay', inboundWindowId: 'ZZ', occurrence: 1, extraDelayS: 1 },
    ];
    const res = scenarioSchema.safeParse(s);
    expect(res.success).toBe(false);
    const msgs = res.success ? '' : res.error.issues.map((i) => i.message).join('\\n');
    expect(msgs).toMatch(/unbekanntes Fahrzeug XX/);
    expect(msgs).toMatch(/unbekannte Station YY/);
    expect(msgs).toMatch(/unbekanntes Zeitfenster ZZ/);
  });
});
