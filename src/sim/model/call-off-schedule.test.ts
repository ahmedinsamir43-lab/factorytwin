import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(demoJson);
const windows = demo.inbound?.windows ?? [];
const PART = '81-3001';
/** Zeitfenster nur mit 81-3001 (fest), um die Wirkung des Abrufs isoliert zu zählen. */
const onlyPart = windows.map((w) => ({ ...w, load: w.load.filter((l) => l.partNo === PART) }));
const schedule = (lines: { windowId: string; occurrence: number; units: number }[]) => ({
  source: 'Test',
  referenceMonday: '2026-12-07',
  lines: lines.map((l) => ({ ...l, partNo: PART, containersPerUnit: 1 })),
});

/** Demo ohne Einschwingphase über 20 h: 20 Shuttle-Ankünfte (06:30 … 01:30). */
function run(inbound: Scenario['inbound']) {
  const s = scenarioSchema.parse({
    ...demo,
    inbound,
    experiment: { ...demo.experiment, warmUpS: 0, runLengthS: 20 * 3600 },
  });
  return new FactoryModel(s, new RngStreams(2026, 0)).run();
}

describe('Lieferabruf im Modell (US-405, A-80)', () => {
  it('bis zum letzten Abruftermin liefert nur der Abruf die abgerufene Sachnummer', () => {
    expect(onlyPart.every((w) => w.load.length === 1)).toBe(true);
    const fixed = run({ windows: onlyPart, callOff: 'fixed' });
    expect(fixed.kpis['inbound.trucks']).toBe(20);
    // Abruf: LKW-02 (08:30) und LKW-10 (16:30), je Wiederholung 1 → bis 16:30 nur diese beiden,
    // danach (17:30 … 01:30, 9 Ankünfte) wieder die feste Ladung
    const r = run({
      windows: onlyPart,
      callOff: 'fixed',
      callOffSchedule: schedule([
        { windowId: 'LKW-02', occurrence: 1, units: 4 },
        { windowId: 'LKW-10', occurrence: 1, units: 4 },
      ]),
    });
    expect(r.kpis['inbound.trucks']).toBe(2 + 9);
    // H-41: die 9 Wiederholungen bis 16:30 ohne Abrufmenge fahren nicht an
    expect(r.kpis['inbound.trucksCancelledCallOff']).toBe(9);
    expect(fixed.kpis['inbound.trucksCancelledCallOff']).toBeUndefined();
  });

  it('Abrufmenge einer Wiederholung außerhalb der Schicht kommt mit der nächsten (H-40)', () => {
    // LKW-00 (06:30): Wdh. 6 = Sa 06:30 außerhalb der Schicht; nächste in der Schicht: Wdh. 8 = Mo
    // der Woche 2. Abrufende 81-3001 = Sa 06:30, danach wieder feste Ladung plus Übertrag.
    const s = scenarioSchema.parse({
      ...demo,
      inbound: {
        windows: onlyPart,
        callOff: 'fixed',
        callOffSchedule: schedule([{ windowId: 'LKW-00', occurrence: 6, units: 5 }]),
      },
      experiment: { ...demo.experiment, warmUpS: 0, runLengthS: 7 * 86_400 + 3600 },
    });
    const r = new FactoryModel(s, new RngStreams(2026, 0)).run();
    expect(r.kpis['inbound.callOffCarriedUnits']).toBe(5);
    const base = new FactoryModel(
      scenarioSchema.parse({ ...s, inbound: { windows: onlyPart, callOff: 'fixed' } }),
      new RngStreams(2026, 0),
    ).run();
    // Mo–Fr ohne Abruf bis Sa 06:30 keine Anlieferung von 81-3001 außer dem Übertrag am Mo 06:30
    expect(r.kpis['inbound.trucks']).toBe(1);
    // Der Übertrag wirkt auf die Ladung: gleicher Abruf mit 0 LE ergibt einen anderen Ablauf (H-42)
    const zero = new FactoryModel(
      scenarioSchema.parse({
        ...s,
        inbound: {
          windows: onlyPart,
          callOff: 'fixed',
          callOffSchedule: schedule([{ windowId: 'LKW-00', occurrence: 6, units: 0 }]),
        },
      }),
      new RngStreams(2026, 0),
    ).run();
    expect(zero.kpis['inbound.trucks']).toBe(1);
    expect(zero.kpis['inbound.callOffCarriedUnits']).toBe(0);
    expect(r.eventLogHash).not.toBe(zero.eventLogHash);
    expect(base.kpis['inbound.trucks']).toBeGreaterThan(100);
  });

  it('nicht abgerufene Sachnummern werden unverändert angeliefert', () => {
    // Abruf mit Menge 0 für 81-3001 in allen Fenstern: Die übrigen Sachnummern kommen weiter.
    const zero = schedule(windows.map((w) => ({ windowId: w.id, occurrence: 1, units: 0 })));
    const base = run({ windows, callOff: 'fixed' });
    const r = run({ windows, callOff: 'fixed', callOffSchedule: zero });
    expect(r.kpis['inbound.trucks']).toBe(base.kpis['inbound.trucks']);
    expect(r.eventLogHash).not.toBe(base.eventLogHash);
  });

  it('Abruf nach Verbrauch: Übrige Sachnummern kommen weiter, die abgerufene nur per Abruf', () => {
    const lines = windows.map((w) => ({ windowId: w.id, occurrence: 1, units: 0 }));
    const base = run({ windows, callOff: 'consumption' });
    const r = run({ windows, callOff: 'consumption', callOffSchedule: schedule(lines) });
    expect(r.kpis['inbound.trucks']).toBeGreaterThan(0);
    expect(r.kpis['inbound.trucks']).toBeLessThanOrEqual(base.kpis['inbound.trucks'] ?? 0);
    expect(r.eventLogHash).not.toBe(base.eventLogHash);
  });

  it('ohne Lieferabruf unverändert (gleicher Ereignis-Hash)', () => {
    for (const callOff of ['fixed', 'consumption'] as const) {
      const a = run({ windows, callOff });
      const b = run({ windows, callOff, callOffSchedule: undefined });
      expect(b.eventLogHash, callOff).toBe(a.eventLogHash);
    }
  });
});
