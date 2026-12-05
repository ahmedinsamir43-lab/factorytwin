import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLayout } from '../../domain/layout-rules/collisions';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { vehicleUtilization } from './breakdown';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  ),
);
const run = (s: Scenario, rep = 0) => new FactoryModel(s, new RngStreams(7, rep)).run();

/** Zwei Stapler durch FTS ersetzen; Staplerring für FTS freigeben. */
function withAgvs(release = true): Scenario {
  const s = structuredClone(demo);
  s.fleet = [
    ...s.fleet.filter((v) => v.id !== 'STA-5' && v.id !== 'STA-6'),
    { id: 'FTS-1', typeId: 'VT-FTS', homeAccessPointId: 'AP-STO-1' },
    { id: 'FTS-2', typeId: 'VT-FTS', homeAccessPointId: 'AP-STO-1' },
  ];
  if (release)
    s.layout.ways = s.layout.ways.map((w) =>
      w.allowedVehicleKinds.includes('forklift')
        ? { ...w, allowedVehicleKinds: [...w.allowedVehicleKinds, 'agv' as const] }
        : w,
    );
  // nur vier Staplerfahrer:innen: die FTS brauchen keine Besetzung
  for (const r of s.personnel?.staffing ?? []) {
    if (r.headcount.forkliftDriver !== undefined) r.headcount.forkliftDriver = 4;
  }
  return s;
}

describe('FTS als Fördermittel (US-212)', () => {
  it('FTS fahren Aufträge ohne Fahrer:in; Versorgung und Mengenbilanz bleiben erhalten', () => {
    const r = run(withAgvs());
    // Standard: FTS nur Übergabe am Boden (JIS- und Leergestelle), keine Tor- und Regalaufträge (A-51)
    expect(r.kpis['agv.utilization'] ?? 0).toBeGreaterThan(0.05);
    // Staplerauslastung nur über bemannte Stapler, FTS gesondert (Befund H-neu-3)
    const pooled = (prefix: string) =>
      vehicleUtilization(
        new Map(
          Object.entries(r.tuggerStates)
            .filter(([id]) => id.startsWith(prefix))
            .flatMap(([, st]) => Object.entries(st))
            .reduce((m, [k, v]) => m.set(k, (m.get(k) ?? 0) + v), new Map<string, number>()),
        ),
      );
    expect(r.kpis['forklift.utilization']).toBeCloseTo(pooled('STA-'), 6);
    expect(r.kpis['agv.utilization']).toBeCloseTo(pooled('FTS-'), 6);
    const fts = r.tuggerStates['FTS-1'] ?? {};
    expect(fts['unstaffed'] ?? 0).toBe(0);
    expect(fts['travelLoaded'] ?? 0).toBeGreaterThan(0);
    for (const c of r.conservation)
      expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
    expect(r.kpis['throughputPerOperatingH'] ?? 0).toBeGreaterThan(40);
  });

  it('FTS fahren nur auf freigegebenen Wegen: ohne Freigabe bleiben sie unbeschäftigt', () => {
    const r = run(withAgvs(false));
    const fts = r.tuggerStates['FTS-1'] ?? {};
    expect((fts['travelLoaded'] ?? 0) + (fts['travelEmpty'] ?? 0)).toBe(0);
    // Die Erreichbarkeitsprüfung bleibt ohne Befund, weil die Stapler alle Fahrten können.
    expect(checkLayout(withAgvs(false)).filter((v) => v.kind === 'unreachableForVehicle')).toEqual(
      [],
    );
  });

  it('nur FTS im Pool ohne Freigabe: Regelprüfung meldet unerreichbare Fahrten', () => {
    const s = withAgvs(false);
    s.fleet = s.fleet.filter((v) => !v.id.startsWith('STA-'));
    expect(checkLayout(s).some((v) => v.kind === 'unreachableForVehicle')).toBe(true);
  });

  it('reduzierte Geschwindigkeit: FTS-Auftrag dauert länger als ein Staplerauftrag', () => {
    const s = structuredClone(demo);
    const fts = s.catalog.vehicleTypes.find((t) => t.id === 'VT-FTS');
    const sta = s.catalog.vehicleTypes.find((t) => t.id === 'VT-STA');
    expect(fts?.speedLoadedMps ?? 9).toBeLessThan(sta?.speedLoadedMps ?? 0);
    expect(fts?.requiresDriver).toBe(false);
  });

  it('Auftragsarten (A-51): ohne Stapler kann das FTS weder entladen noch einlagern', () => {
    const s = withAgvs();
    s.fleet = s.fleet.filter((v) => !v.id.startsWith('STA-'));
    // Schemaregel: ohne Fahrzeug für Auflieger und Regal ist das Szenario ungültig
    const res = scenarioSchema.safeParse(s);
    expect(res.success).toBe(false);
    const msgs = res.success ? '' : res.error.issues.map((i) => i.message).join('\n');
    expect(msgs).toMatch(/Auflieger/);
    expect(msgs).toMatch(/Regal/);
    // Laufzeit (ohne Schema): Fehlermeldung nennt die Auftragsart
    expect(() => run(s)).toThrow(/darf die Auftragsart/);
  });

  it('Auftragsarten (A-51): mit Freigabe aller Auftragsarten übernimmt das FTS auch Tor und Regal', () => {
    const s = withAgvs();
    const t = s.catalog.vehicleTypes.find((x) => x.id === 'VT-FTS');
    if (t) t.jobKinds = ['truck', 'storageRack', 'floor'];
    const all = run(s);
    const floorOnly = run(withAgvs());
    expect(all.kpis['agv.utilization'] ?? 0).toBeGreaterThan(
      floorOnly.kpis['agv.utilization'] ?? 1,
    );
  });
});
