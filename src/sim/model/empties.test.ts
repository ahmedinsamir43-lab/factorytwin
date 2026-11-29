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

function withoutReturn(s: Scenario): Scenario {
  const c = structuredClone(s);
  for (const o of c.layout.objects) if (o.type === 'dock') delete o.emptiesFromId;
  return c;
}

describe('Leergut bis zum Warenausgang (US-210)', () => {
  const r = run(demo);

  it('Leer-GLT werden vom Leergutplatz auf die Shuttles zurückverladen; Bestand bleibt beschränkt', () => {
    expect(r.kpis['empties.loadedOutLT'] ?? 0).toBeGreaterThan(400);
    expect(r.kpis['empties.stockMeanLT'] ?? 999).toBeLessThan(60);
  });

  it('Erhaltung der Ladungsträger am Leergutplatz: Zugang − Abgang = Bestandsänderung', () => {
    // Zählung im Auswertungszeitraum: Anfangsbestand am Ende der Einschwingphase unbekannt,
    // deshalb über den ganzen Lauf ohne Einschwingphase prüfen.
    const s = structuredClone(demo);
    s.experiment = { ...s.experiment, warmUpS: 0 };
    const all = run(s);
    // nur Abgaben am Leergutplatz (JIS-Leergestelle gehen direkt zum Dock)
    const delivered = all.kpis['empties.toAreaLT'] ?? 0;
    const loaded = all.kpis['empties.loadedOutLT'] ?? 0;
    const stock = all.kpis['empties.stockLT'] ?? 0;
    // Differenz: Leergut, das gerade auf einem Stapler zum Tor unterwegs ist (höchstens ein Stapler je Tor)
    const inFlight = delivered - loaded - stock;
    expect(inFlight).toBeGreaterThanOrEqual(0);
    expect(inFlight).toBeLessThanOrEqual(2);
  });

  it('Rückverladung verlängert die Standzeit am Tor und erhöht die Staplerauslastung', () => {
    const off = run(withoutReturn(demo));
    expect(off.kpis['empties.loadedOutLT']).toBe(0);
    expect(r.kpis['inbound.dwellMeanMin'] ?? 0).toBeGreaterThan(
      (off.kpis['inbound.dwellMeanMin'] ?? 0) + 10,
    );
    expect(r.kpis['forklift.utilization'] ?? 0).toBeGreaterThan(
      off.kpis['forklift.utilization'] ?? 1,
    );
  });

  it('Schema: Rückverladung nur aus einem Leergutplatz', () => {
    const s = structuredClone(demo);
    for (const o of s.layout.objects) if (o.type === 'dock') o.emptiesFromId = 'STO-1';
    const res = scenarioSchema.safeParse(s);
    expect(res.success).toBe(false);
  });
});
