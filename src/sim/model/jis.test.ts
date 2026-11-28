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

describe('JisSupply – Sequenzgestelle (US-208)', () => {
  it('füllt Gestelle in Abrufreihenfolge und versendet volle Gestelle nach der Transferzeit', () => {
    const { sim, j, arrivals } = supply();
    for (const p of ['A', 'B', 'A', 'B']) j.callOff(p);
    expect(j.inTransit.size).toBe(1);
    sim.run(99);
    expect(arrivals).toEqual([]);
    sim.run(100);
    expect(arrivals).toEqual([0]);
    expect(j.inTransit.get(0)?.positions).toEqual(['A', 'B', 'A']);
  });

  it('Verbau nach Sequenznummer: ein früher eintreffendes späteres Gestell wird nicht angebrochen', () => {
    const { j } = supply();
    for (const p of ['A', 'A', 'A', 'B', 'B', 'B']) j.callOff(p);
    j.delivered(1);
    expect(j.peek()).toBeUndefined(); // Gestell 0 fehlt: fehlende Sequenzposition
    j.delivered(0);
    expect(j.peek()).toBe('A');
    for (let i = 0; i < 3; i++) j.take();
    expect(j.peek()).toBe('B');
    expect(j.emptyRacks).toBe(1);
    expect(j.positionsAtLine).toBe(3);
  });

  it('Anfangszustand: zwei Gestelle am Verbauort, die übrigen treffen gestaffelt ein', () => {
    const { sim, j, arrivals } = supply();
    j.seed(['A', 'A', 'A', 'B', 'B', 'B', 'A', 'B', 'A', 'B', 'A', 'B', 'A'], 72);
    expect(j.atLine.map((r) => r.id)).toEqual([0, 1]);
    expect([...j.inTransit.keys()]).toEqual([2, 3]);
    sim.run(3 * 72);
    expect(arrivals).toEqual([2, 3]);
    // die angebrochene 13. Position wartet auf weitere Abrufe
    j.callOff('B');
    j.callOff('A');
    expect(j.inTransit.size).toBe(3);
  });

  it('Vertauschung: bei Wahrscheinlichkeit 1 tauschen benachbarte Positionen', () => {
    const { j } = supply({ swapProbability: 1, slotsPerCarrier: 2 });
    j.callOff('A');
    j.callOff('B');
    expect(j.inTransit.get(0)?.positions).toEqual(['B', 'A']);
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

  it('häufige Vertauschungen: je Vertauschung ein Fehlteil mit Notversorgung', () => {
    const s = structuredClone(demo);
    jisOf(s).swapProbability = 0.02;
    const r = run(s);
    const errors = r.kpis['jis.sequenceErrors'] ?? 0;
    expect(errors).toBeGreaterThan(5);
    expect(r.kpis['jis.emergencyDeliveries']).toBe(errors);
    const missing = jisOf(s).partNos.reduce((a, pn) => a + (r.missingPartEvents[pn] ?? 0), 0);
    // Fehlteile = Vertauschungen + fehlende Sequenzpositionen (keine Folgefehler)
    expect(missing).toBe(errors + (r.kpis['jis.missingPositionEvents'] ?? 0));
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
});
