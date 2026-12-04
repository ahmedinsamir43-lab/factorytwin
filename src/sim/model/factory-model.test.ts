import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dist } from '../../domain/schema/dist';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../scenarios/reference/demo-cockpit-v0.json', import.meta.url),
      'utf-8',
    ),
  ),
);
const c = (value: number): Dist => ({ kind: 'const', value });

/** Demo ohne Stückliste: reine Linienlogik, Routenzug fährt leer. */
function lineOnly(times: number[], mode: 'synchronous' | 'asynchronous', release?: Dist): Scenario {
  const s = structuredClone(demo);
  s.bom = [];
  const line = s.lines[0];
  if (!line) throw new Error('Linie fehlt');
  line.mode = mode;
  line.stations = line.stations
    .slice(0, times.length)
    .map((st, i) => ({ ...st, processTimeS: c(times[i] ?? 0) }));
  line.release = release ? { kind: 'arrival', interArrivalS: release } : { kind: 'takt' };
  if (mode === 'asynchronous') line.buffersBetween = times.slice(1).map(() => 0);
  s.experiment = { ...s.experiment, warmUpS: 3600, runLengthS: 36_000 };
  return s;
}

const run = (s: Scenario, seed = 1, rep = 0) =>
  new FactoryModel(s, new RngStreams(seed, rep)).run();

describe('Getaktete Linie (synchron)', () => {
  it('ohne Engpass: Ausbringung = 1/Takt, keine Stillstände, WIP = Stationszahl, DLZ = n · Takt', () => {
    const r = run(lineOnly([60, 70, 65], 'synchronous'));
    expect(r.kpis.throughputPerH).toBeCloseTo(50, 9);
    expect(r.kpis.stopShare).toBe(0);
    expect(r.kpis.wipMean).toBeCloseTo(3, 9);
    expect(r.kpis.leadTimeMeanMin).toBeCloseTo((3 * 72) / 60, 9);
  });

  it('kumulierte Ausbringung (US-307): Zuwachs im Auswertungszeitraum = finishedUnits', () => {
    // W auf einem Rasterpunkt (120 s), aber nicht auf einem Taktende (72 s): Eine Einheit genau bei W
    // zählt im halboffenen Zeitraum [W, E) und stünde bereits im Rasterwert bei W.
    const s = lineOnly([60, 70, 65], 'synchronous');
    s.experiment = { ...s.experiment, warmUpS: 3720 };
    const r = run(s);
    const done = r.series.values[`done:${s.lines[0]?.id ?? ''}`] ?? [];
    const iW = r.series.t.indexOf(s.experiment.warmUpS);
    expect(iW).toBeGreaterThan(0);
    expect((done[done.length - 1] ?? 0) - (done[iW] ?? 0)).toBe(r.kpis.finishedUnits);
    for (let i = 1; i < done.length; i++)
      expect(done[i] ?? 0).toBeGreaterThanOrEqual(done[i - 1] ?? 0);
  });

  it('Stationsauslastung = Mittel von t_i / Takt über die Stationen', () => {
    const r = run(lineOnly([60, 70, 65], 'synchronous'));
    expect(r.kpis.stationUtilization).toBeCloseTo((60 + 70 + 65) / (3 * 72), 6);
  });

  it('Taktüberschreitung: Ausbringung = 1/max(Takt, t_i), Stillstand als Taktüberschreitung', () => {
    const r = run(lineOnly([60, 80, 65], 'synchronous'));
    expect(r.kpis.throughputPerH).toBeCloseTo(3600 / 80, 6);
    // je Zyklus 8 s Taktüberschreitung: Anteil 8/80 = 10 % der Auswertungszeit
    expect((r.kpis.stopOverrunMin ?? 0) + (r.kpis.stopOngoingMin ?? 0)).toBeCloseTo(
      (36_000 * 0.1) / 60,
      6,
    );
    expect(r.kpis.stopMissingPartMin).toBe(0);
    expect(r.kpis.littleDeviation ?? 1).toBeLessThan(1e-3);
  });
});

describe('Fließlinie (asynchron, Blockierung nach Bearbeitung)', () => {
  it('Überlast am Eingang: Ausbringung = 1/max(t_i)', () => {
    const s = lineOnly([50, 70, 60], 'asynchronous', c(10));
    s.experiment.runLengthS = 7_000;
    const r = run(s);
    expect(r.kpis.throughputPerH).toBeCloseTo(3600 / 70, 0);
    expect(r.stationStates['ST-020']?.working).toBeCloseTo(7_000, 6);
  });

  it('Unterlast: Ausbringung = Ankunftsrate, Puffer zwischen den Stationen', () => {
    const s = lineOnly([50, 70, 60], 'asynchronous', c(100));
    const line = s.lines[0];
    if (line) line.buffersBetween = [2, 2];
    const r = run(s);
    expect(r.kpis.throughputPerH).toBeCloseTo(36, 6);
    expect(r.kpis.leadTimeMeanMin).toBeCloseTo((50 + 70 + 60) / 60, 9);
  });
});

describe('Demo-Szenario v0 (Stückliste, Kanban, Routenzug)', () => {
  const r = run(demo, 2026);

  it('Erhaltung je Bereitstellplatz: Anfang + Zugang − Verbrauch = Bestand', () => {
    for (const rec of r.conservation) {
      expect(rec.initialPcs + rec.receivedPcs - rec.consumedPcs).toBe(rec.onHandPcs);
    }
    expect(r.conservation.length).toBeGreaterThan(20);
  });

  it('Verbrauch entspricht Stückliste × Ausbringung (Clips: 20 je Einheit)', () => {
    const clips = r.conservation.find((x) => x.slotKey === 'LR-010/07-0950');
    // Einschwingphase eingeschlossen: Verbrauch seit t = 0 und WIP-Anteile an ST-010
    expect((clips?.consumedPcs ?? 0) % 20).toBe(0);
  });

  it('gleicher Seed ⇒ identischer Protokoll-Hash; anderer Seed ⇒ anderer', () => {
    expect(run(demo, 2026).eventLogHash).toBe(r.eventLogHash);
    expect(run(demo, 2027).eventLogHash).not.toBe(r.eventLogHash);
  });

  it('Schwachstelle S-1 erzeugt Fehlteile beim Airbag LL; Stillstand mit Ursache Fehlteil', () => {
    expect(r.missingPartEvents['81-5001-L'] ?? 0).toBeGreaterThan(0);
    expect(r.kpis.stopMissingPartMin ?? 0).toBeGreaterThan(0);
    expect(r.kpis.throughputPerH ?? 50).toBeLessThan(50);
  });

  it('Routenzug fährt nach Fahrplan: 48 Umläufe je 24 h, keine verspätete Abfahrt', () => {
    expect(r.kpis['tugger.tours']).toBe(48);
    expect(r.kpis['tugger.lateDepartures']).toBe(0);
    expect(r.kpis['tugger.distanceKm']).toBeCloseTo((48 * 140) / 1000, 9);
  });
});

describe('Routenzug-Umlauf ohne Ladung (deterministisch)', () => {
  it('Umlaufzeit = L / v_leer + n_Halte · t_Halt', () => {
    const r = run(lineOnly([60], 'synchronous'));
    expect(r.kpis['tugger.tourTimeMeanMin']).toBeCloseTo((140 / 1.7 + 6 * 30) / 60, 9);
    expect(r.kpis['tugger.emptyRunShare']).toBe(1);
  });
});

describe('Weitere Modellpfade', () => {
  it('Snapshot enthält Stationen, Linie, Routenzug mit Bewegung und Bereitstellplätze', () => {
    const m = new FactoryModel(demo, new RngStreams(3, 0));
    m.advance(demo.experiment.warmUpS + 120);
    const snap = m.snapshot();
    expect(snap.time).toBe(demo.experiment.warmUpS + 120);
    expect(snap.stations).toHaveLength(7);
    expect(snap.lines[0]?.id).toBe('L-CP');
    expect(snap.vehicles[0]?.id).toBe('RZ-1');
    expect(snap.slots.every((s) => s.fullLT <= s.maxFullLT)).toBe(true);
    expect(m.finished).toBe(false);
    m.advance();
    expect(m.finished).toBe(true);
    expect(m.advance()).toBe('stopped');
  });

  it('Auslöser onFirstPick gibt Karten früher frei und hält die Erhaltung ein', () => {
    const s = structuredClone(demo);
    for (const p of s.supply) if (p.kind === 'kanban') p.trigger = 'onFirstPick';
    const r = run(s, 5);
    for (const rec of r.conservation) {
      expect(rec.initialPcs + rec.receivedPcs - rec.consumedPcs).toBe(rec.onHandPcs);
    }
    expect(r.kpis['tugger.loadFactorMean'] ?? 0).toBeGreaterThan(0);
  });

  it('Kapazitätsgrenze des Routenzugs: Ladefaktor ≤ 1, Rest wartet auf den nächsten Umlauf', () => {
    const s = structuredClone(demo);
    const vt = s.catalog.vehicleTypes[0];
    if (vt) vt.capacity.amount = 5;
    const r = run(s, 5);
    expect(r.kpis['tugger.loadFactorMean'] ?? 2).toBeLessThanOrEqual(1);
    expect(r.kpis['tugger.loadFactorMean'] ?? 0).toBeGreaterThan(0.9);
    expect(r.kpis.stopShare ?? 0).toBeGreaterThan(0.2);
  });

  it('Verspätete Abfahrt, wenn der Umlauf länger als der Fahrplantakt dauert', () => {
    const s = structuredClone(demo);
    const route = s.tuggerRoutes[0];
    if (route) route.cycle.intervalS = 300;
    const r = run(s, 5);
    expect(r.kpis['tugger.lateDepartures'] ?? 0).toBeGreaterThan(0);
  });
});

describe('Snapshot: Ursachen eines Bandstillstands', () => {
  it('nennt wartende Station und fehlende Sachnummer, solange die Linie steht', () => {
    const m = new FactoryModel(demo, new RngStreams(2026, 0));
    let found = false;
    for (let t = demo.experiment.warmUpS; t < m.endTime && !found; t += 30) {
      m.advance(t);
      const snap = m.snapshot();
      const line = snap.lines[0];
      const waiting = line?.waitingFor.find((w) => w.state === 'missingPart');
      if (line?.stopped && waiting) {
        expect(waiting.parts).toContain('81-5001-L');
        expect(waiting.station).toBe('ST-040');
        const st = snap.stations.find((s) => s.id === 'ST-040');
        expect(st?.missingParts).toContain('81-5001-L');
        expect(st?.missingCount ?? 0).toBeGreaterThan(0);
        found = true;
      }
    }
    expect(found).toBe(true);
  });
});
