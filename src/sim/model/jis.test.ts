import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type JisPolicy, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { Simulator } from '../core/simulator';
import { describeEvent, type ModelEvent } from './events';
import { FactoryModel } from './factory-model';
import { JisSupply } from './jis';

const policy = (over: Partial<JisPolicy> = {}): JisPolicy => ({
  kind: 'jis',
  partNos: ['A', 'B'],
  pointOfUseId: 'X',
  dockId: 'D',
  callOffLeadTimeS: 3600,
  slotsPerCarrier: 3,
  supplierTransitS: { kind: 'const', value: 100 },
  swapProbability: 0,
  emergencyS: { kind: 'const', value: 60 },
  ...over,
});

function supply(over: Partial<JisPolicy> = {}) {
  const sim = new Simulator<ModelEvent>({ describe: describeEvent });
  const arrivals: number[] = [];
  sim.setHandler((ev) => {
    if (ev.payload.k === 'jisArrival') arrivals.push(ev.payload.rack);
  });
  const j = new JisSupply(policy(over), 0, sim, new RngStreams(1, 0).stream('jis'));
  return { sim, j, arrivals };
}

// Sachnummern als einzelne ASCII-Buchstaben
const pos = (parts: string, base = 0) =>
  parts.split('').map((partNo, i) => ({ unitId: base + i, partNo }));

describe('JisSupply – Sequenzgestelle (US-208)', () => {
  it('füllt Gestelle in Abrufreihenfolge und versendet volle Gestelle nach der Transferzeit', () => {
    const { sim, j, arrivals } = supply();
    ['A', 'B', 'A', 'B'].forEach((p, u) => {
      j.callOff(p, u);
    });
    expect(j.inTransit.size).toBe(1);
    sim.run(99);
    expect(arrivals).toEqual([]);
    sim.run(100);
    expect(arrivals).toEqual([0]);
    expect(j.inTransit.get(0)?.positions).toEqual(pos('ABA'));
  });

  it('Verbau nach Sequenznummer: ein früher eintreffendes späteres Gestell wird nicht angebrochen', () => {
    const { j } = supply();
    ['A', 'A', 'A', 'B', 'B', 'B'].forEach((p, u) => {
      j.callOff(p, u);
    });
    j.delivered(1);
    expect(j.take(0, 'A')).toEqual({ kind: 'missingPosition' });
    j.delivered(0);
    for (let u = 0; u < 3; u++) expect(j.take(u, 'A')).toEqual({ kind: 'ok', extraS: 0 });
    expect(j.peek()).toEqual({ unitId: 3, partNo: 'B' });
    expect(j.emptyRacks).toBe(1);
    expect(j.positionsAtLine).toBe(3);
  });

  it('Gestelle treffen in Abrufreihenfolge ein (FIFO), auch bei kürzerer Transferzeit', () => {
    const { sim, j, arrivals } = supply({
      supplierTransitS: { kind: 'uniform', min: 0, max: 1000 },
    });
    for (let u = 0; u < 30; u++) {
      sim.run(u * 10);
      j.callOff('A', u);
    }
    sim.run(5000);
    expect(arrivals).toEqual([...arrivals].sort((a, b) => a - b));
    expect(arrivals).toHaveLength(10);
  });

  it('Anfangszustand: zwei Gestelle am Verbauort, die übrigen treffen gestaffelt ein', () => {
    const { sim, j, arrivals } = supply();
    j.seed(pos('AAABBBABABABA'), 72);
    expect(j.atLine.map((r) => r.id)).toEqual([0, 1]);
    expect([...j.inTransit.keys()]).toEqual([2, 3]);
    sim.run(3 * 72);
    expect(arrivals).toEqual([2, 3]);
    j.callOff('B', 13);
    j.callOff('A', 14);
    expect(j.inTransit.size).toBe(3);
  });

  it('Vertauschung: Sequenzkorrektur am Verbauort, Rücklage für die Folgeeinheit, kein Fehlteil', () => {
    const { j } = supply({
      swapProbability: 1,
      slotsPerCarrier: 2,
      correctionS: { kind: 'const', value: 60 },
    });
    j.callOff('A', 0);
    j.callOff('B', 1);
    expect(j.inTransit.get(0)?.positions).toEqual([
      { unitId: 1, partNo: 'B' },
      { unitId: 0, partNo: 'A' },
    ]);
    j.delivered(0);
    expect(j.take(0, 'A')).toEqual({ kind: 'ok', extraS: 60 });
    expect(j.spares).toEqual([{ unitId: 1, partNo: 'B' }]);
    expect(j.take(1, 'B')).toEqual({ kind: 'ok', extraS: 0 });
    expect(j.sequenceErrors).toBe(1);
    expect(j.wrongParts).toBe(0);
  });

  it('Falschteil: Position der Einheit mit falscher Variante löst Notversorgung aus', () => {
    const { j } = supply({ wrongPartProbability: 1, slotsPerCarrier: 1 });
    j.callOff('A', 0);
    j.delivered(0);
    expect(j.take(0, 'A')).toEqual({ kind: 'wrongPart' });
    expect(j.emergencyDeliveries).toBe(1);
  });
});

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  ),
);
const run = (s: Scenario, rep = 0) => new FactoryModel(s, new RngStreams(7, rep)).run();
const jisOf = (s: Scenario) => {
  const j = s.supply.find((p) => p.kind === 'jis');
  if (j?.kind !== 'jis') throw new Error('Demo ohne JIS');
  return j;
};

describe('JIS im Fabrikmodell (US-208)', () => {
  it('fehlerfreie Sequenz: kein Kabelsatz-Fehlteil, ≈ ein Gestell je 10 Einheiten', () => {
    const s = structuredClone(demo);
    jisOf(s).swapProbability = 0;
    const r = run(s);
    expect(r.kpis['jis.sequenceErrors']).toBe(0);
    expect(r.kpis['jis.missingPositionEvents']).toBe(0);
    for (const pn of jisOf(s).partNos) expect(r.missingPartEvents[pn] ?? 0).toBe(0);
    const units = r.kpis['finishedUnits'] ?? 0;
    const racks = r.kpis['jis.racksDelivered'] ?? 0;
    // Versatz durch Perlenkette und Gestellbildung: wenige Gestelle (je 10 Einheiten)
    expect(Math.abs(racks * 10 - units)).toBeLessThan(60);
    // am Verbauort stehen nur wenige Gestelle; während Linienpausen treffen weitere ein (A-47)
    expect(r.kpis['jis.positionsAtLine'] ?? 99).toBeLessThanOrEqual(80);
  });

  it('häufige Vertauschungen: Sequenzkorrektur ohne Fehlteil; Falschteile mit Notversorgung', () => {
    const s = structuredClone(demo);
    jisOf(s).swapProbability = 0.02;
    jisOf(s).wrongPartProbability = 0.002;
    const r = run(s);
    expect(r.kpis['jis.corrections'] ?? 0).toBeGreaterThan(5);
    const wrong = r.kpis['jis.wrongParts'] ?? 0;
    expect(r.kpis['jis.emergencyDeliveries']).toBe(wrong);
    const missing = jisOf(s).partNos.reduce((a, pn) => a + (r.missingPartEvents[pn] ?? 0), 0);
    // Fehlteile nur aus Falschteilen und fehlenden Sequenzpositionen, nicht aus Vertauschungen
    expect(missing).toBe(wrong + (r.kpis['jis.missingPositionEvents'] ?? 0));
  });

  it('zu knapper Abrufvorlauf: fehlende Sequenzpositionen und Bandstillstand', () => {
    const s = structuredClone(demo);
    const j = jisOf(s);
    j.swapProbability = 0;
    j.callOffLeadTimeS = 3600; // kürzer als die Transferzeit beim Lieferanten (80–110 min)
    const r = run(s);
    expect(r.kpis['jis.missingPositionEvents'] ?? 0).toBeGreaterThan(0);
    expect(r.kpis['throughputPerOperatingH'] ?? 99).toBeLessThan(40);
  });

  it('Reproduzierbarkeit', () => {
    expect(run(demo).eventLogHash).toBe(run(demo).eventLogHash);
  });

  it('Durchlaufzeit ab Einsteuern in die Linie, nicht ab Sequenzabruf (Little, Befund K-neu-1)', () => {
    const r = run(demo);
    expect(Math.abs(r.kpis['littleDeviation'] ?? 1)).toBeLessThan(0.05);
    // 7 Stationen à 72 s Takt ⇒ ≈ 8,4 min ohne Stillstände; mit Stillständen deutlich unter 30 min
    expect(r.kpis['leadTimeMeanMin'] ?? 999).toBeLessThan(30);
  });
});
