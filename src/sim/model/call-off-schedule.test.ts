import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(demoJson);
const windows = demo.inbound?.windows ?? [];

/** Demo ohne Einschwingphase über 20 h: 20 Shuttle-Ankünfte (06:30 … 01:30). */
function run(inbound: Scenario['inbound']) {
  const s = scenarioSchema.parse({
    ...demo,
    inbound,
    experiment: { ...demo.experiment, warmUpS: 0, runLengthS: 20 * 3600 },
  });
  return new FactoryModel(s, new RngStreams(2026, 0)).run();
}

describe('Lieferabruf im Modell (US-405)', () => {
  it('im Abrufhorizont fährt nur an, wer eine Abrufmenge hat; danach gilt die feste Ladung', () => {
    const fixed = run({ windows, callOff: 'fixed' });
    expect(fixed.kpis['inbound.trucks']).toBe(20);
    // Horizont: erste Wiederholung aller Fenster; Menge nur für LKW-02 (08:30) und LKW-10 (16:30)
    const lines = windows.map((w) => ({
      windowId: w.id,
      occurrence: 1,
      partNo: '81-3001',
      units: w.id === 'LKW-02' || w.id === 'LKW-10' ? 4 : 0,
      containersPerUnit: 1,
    }));
    const r = run({
      windows,
      callOff: 'fixed',
      callOffSchedule: { source: 'Test', referenceMonday: '2026-12-07', lines },
    });
    expect(r.kpis['inbound.trucks']).toBe(2);
    expect(r.eventLogHash).not.toBe(fixed.eventLogHash);
  });

  it('Horizont je Fenster: nach der letzten belegten Wiederholung wieder feste Ladung', () => {
    // Nur LKW-00 im Abruf (Wiederholung 1 ohne Menge) → 19 statt 20 Ankünfte
    const r = run({
      windows,
      callOff: 'fixed',
      callOffSchedule: {
        source: 'Test',
        referenceMonday: '2026-12-07',
        lines: [
          { windowId: 'LKW-00', occurrence: 1, partNo: '81-3001', units: 0, containersPerUnit: 1 },
        ],
      },
    });
    expect(r.kpis['inbound.trucks']).toBe(19);
  });

  it('ohne Lieferabruf unverändert (gleicher Ereignis-Hash)', () => {
    const a = run({ windows, callOff: 'fixed' });
    const b = run({ windows, callOff: 'fixed', callOffSchedule: undefined });
    expect(b.eventLogHash).toBe(a.eventLogHash);
  });

  it('bei Abruf nach Verbrauch wird kein Lieferabruf angewandt (Schemaregel verhindert die Kombination)', () => {
    const r = scenarioSchema.safeParse({
      ...demo,
      inbound: {
        windows,
        callOff: 'consumption',
        callOffSchedule: { source: 'Test', referenceMonday: '2026-12-07', lines: [] },
      },
    });
    expect(r.success).toBe(false);
  });
});
