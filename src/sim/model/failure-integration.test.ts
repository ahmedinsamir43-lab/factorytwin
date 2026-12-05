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

  describe('gestörte Fahrzeuge auf dem Wegenetz (A-40)', () => {
    /** Häufige, lange Staplerausfälle, damit der Effekt in einem Tag sicher auftritt. */
    function frequentForkliftFailures(s: Scenario): Scenario {
      const c = structuredClone(s);
      const vt = c.catalog.vehicleTypes.find((t) => t.kind === 'forklift');
      if (vt)
        vt.failure = {
          mtbfS: { kind: 'exponential', mean: 3600 },
          mttrS: { kind: 'const', value: 3600 },
        };
      return c;
    }

    it('auf dem 4-m-Ring mit Begegnungsverkehr fahren Nachfolger vorbei; Linienaufträge erhalten Ersatz', () => {
      const r = run(frequentForkliftFailures(demo));
      // Ohne Vorbeifahren entstünden Wartezeiten in der Größenordnung der MTTR (60 min je Ausfall).
      expect(r.kpis['traffic.waitTotalMin'] ?? 99).toBeLessThan(30);
      expect(r.kpis['forklift.replacementOrders'] ?? 0).toBeGreaterThan(0);
      for (const c of r.conservation)
        expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
    });

    it('auf schmalem Ring gibt das gestörte Fahrzeug die Spur erst nach der Bergezeit frei', () => {
      const s = frequentForkliftFailures(demo);
      s.layout.ways = s.layout.ways.map((w) =>
        w.allowedVehicleKinds.includes('forklift') ? { ...w, widthM: 3 } : w,
      );
      s.control = { ...s.control, recoveryS: { kind: 'const', value: 600 } };
      const wideS = frequentForkliftFailures(demo);
      let narrow = 0;
      let wide = 0;
      let maxMean = 0;
      for (const rep of [0, 1, 2]) {
        const r = run(s, rep);
        narrow += r.kpis['traffic.waitTotalMin'] ?? 0;
        wide += run(wideS, rep).kpis['traffic.waitTotalMin'] ?? 0;
        maxMean = Math.max(maxMean, r.kpis['traffic.waitMeanS'] ?? 0);
      }
      expect(narrow).toBeGreaterThan(wide);
      // je Ausfall höchstens Bergezeit (10 min) je wartendem Fahrzeug, nie die volle MTTR (60 min)
      expect(maxMean).toBeLessThan(600);
    });
  });

  it('angezeigte Stillstandsursache entspricht der verbuchten Ursache (Befund K1)', () => {
    const m = new FactoryModel(demo, new RngStreams(7, 0));
    let lastCause: string | undefined;
    let prev = { failure: 0, missingPart: 0 };
    let checked = 0;
    // Raster 1 s, damit auch sehr kurze Reparaturen (exponentiell) erfasst werden
    for (let t = 0; t < 12 * 3600; t += 1) {
      m.advance(t);
      const line = m.snapshot().lines[0];
      const k = m.kpis();
      const now = { failure: k['stopsFailure'] ?? 0, missingPart: k['stopsMissingPart'] ?? 0 };
      if (now.failure < prev.failure || now.missingPart < prev.missingPart) prev = now; // Warm-up-Reset
      if (now.failure > prev.failure) {
        expect(lastCause).toBe('failure');
        checked++;
      }
      if (now.missingPart > prev.missingPart) {
        expect(lastCause).toBe('missingPart');
        checked++;
      }
      prev = now;
      lastCause = line?.stopped ? line.stop?.cause : lastCause;
    }
    expect(checked).toBeGreaterThan(5);
  });
});
