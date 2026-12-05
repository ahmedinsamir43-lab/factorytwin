import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const v0 = scenarioSchema.parse(
  JSON.parse(
    readFileSync(
      new URL('../../../scenarios/reference/demo-cockpit-v0.json', import.meta.url),
      'utf-8',
    ),
  ),
);
const run = (s: Scenario, rep = 0) => new FactoryModel(s, new RngStreams(7, rep)).run();

type Cal = NonNullable<Scenario['calendar']>;
const WEEKDAYS = [1, 2, 3, 4, 5];

function threeShift(breaks = true): Cal {
  const b = (start: string) => (breaks ? [{ start, durationS: 1800 }] : []);
  return {
    startWeekday: 1,
    startTime: '06:00',
    shiftTypes: [
      { id: 'F', name: 'Früh', start: '06:00', end: '14:00', breaks: b('10:00') },
      { id: 'S', name: 'Spät', start: '14:00', end: '22:00', breaks: b('18:00') },
      { id: 'N', name: 'Nacht', start: '22:00', end: '06:00', breaks: b('02:00') },
    ],
    weekPlan: WEEKDAYS.map((weekday) => ({ weekday, shiftTypeIds: ['F', 'S', 'N'] })),
  };
}

function withCalendar(cal: Cal, personnel?: Scenario['personnel']): Scenario {
  const s = structuredClone(v0);
  s.calendar = cal;
  if (personnel) s.personnel = personnel;
  return s;
}

const base = run(v0);

describe('Schichtmodell im Fabrikmodell (US-206)', () => {
  it('lückenloser 3-Schicht-Betrieb ohne Pausen verhält sich wie der Dauerbetrieb', () => {
    const r = run(withCalendar(threeShift(false)));
    expect(r.kpis['throughputPerH']).toBeCloseTo(base.kpis['throughputPerH'] ?? 0, 6);
    expect(r.kpis['operatingH']).toBeCloseTo(24, 6);
  });

  it('Pausen: Ausbringung je Kalenderstunde sinkt um den Pausenanteil, je Betriebsstunde nicht', () => {
    const r = run(withCalendar(threeShift()));
    // 3 × 30 min Pause je 24 h ⇒ Betriebszeit 22,5 h
    expect(r.kpis['operatingH']).toBeCloseTo(22.5, 6);
    const perOp = r.kpis['throughputPerOperatingH'] ?? 0;
    expect(perOp).toBeGreaterThan((base.kpis['throughputPerH'] ?? 0) - 1.5);
    expect(r.kpis['throughputPerH'] ?? 99).toBeLessThan(base.kpis['throughputPerH'] ?? 0);
    // Pausen zählen nicht als Bandstillstand
    expect(r.kpis['stopShare'] ?? 1).toBeLessThan((base.kpis['stopShare'] ?? 0) + 0.03);
    const st = r.stationStates['ST-010'] ?? {};
    expect(st['break'] ?? 0).toBeCloseTo(3 * 1800, 0);
  });

  it('2-Schicht-Betrieb: schichtfreie Nacht, Ausbringung je Kalenderstunde ≈ zwei Drittel', () => {
    const cal = threeShift(false);
    cal.weekPlan = WEEKDAYS.map((weekday) => ({ weekday, shiftTypeIds: ['F', 'S'] }));
    const r = run(withCalendar(cal));
    expect(r.kpis['operatingH']).toBeCloseTo(16, 6);
    const ratio = (r.kpis['throughputPerH'] ?? 0) / (base.kpis['throughputPerH'] ?? 1);
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(0.72);
    expect(r.stationStates['ST-010']?.['offShift'] ?? 0).toBeCloseTo(8 * 3600, 0);
    expect(r.tuggerStates['RZ-1']?.['offShift'] ?? 0).toBeCloseTo(8 * 3600, 0);
  });

  it('Kennzahlen je Schichtart', () => {
    const r = run(withCalendar(threeShift()));
    for (const k of ['F', 'S', 'N']) {
      expect(r.kpis[`shift.${k}.operatingH`] ?? 0).toBeGreaterThan(0);
      expect(r.kpis[`shift.${k}.throughputPerH`] ?? 0).toBeGreaterThan(30);
    }
  });
});

describe('Personal je Schicht (US-211)', () => {
  const roles: NonNullable<Scenario['personnel']>['roles'] = [
    { id: 'assembler', name: 'Werker:in', costEurPerH: 50 },
    { id: 'tuggerDriver', name: 'Routenzugfahrer:in', costEurPerH: 40 },
    { id: 'picker', name: 'Kommissionierer:in', costEurPerH: 40 },
  ];

  it('eine Werkerin zu wenig: letzte Station unbesetzt, Bandstillstand mit Ursache Personalmangel', () => {
    const r = run(
      withCalendar(threeShift(false), {
        roles,
        staffing: [
          {
            shiftTypeId: '*',
            weekday: '*',
            headcount: { assembler: 6, tuggerDriver: 1, picker: 1 },
          },
        ],
      }),
    );
    expect(r.kpis['finishedUnits']).toBe(0);
    expect(r.stationStates['ST-070']?.['unstaffed'] ?? 0).toBeGreaterThan(0);
    expect(r.kpis['stopShare'] ?? 0).toBeGreaterThan(0.99);
  });

  it('zusätzliche Werkerin nur in der Spätschicht: Früh- und Nachtschicht stehen', () => {
    const r = run(
      withCalendar(threeShift(false), {
        roles,
        staffing: [
          {
            shiftTypeId: '*',
            weekday: '*',
            headcount: { assembler: 6, tuggerDriver: 1, picker: 1 },
          },
          { shiftTypeId: 'S', weekday: '*', headcount: { assembler: 7 } },
        ],
      }),
    );
    expect(r.kpis['shift.S.throughputPerH'] ?? 0).toBeGreaterThan(40);
    expect(r.kpis['shift.N.throughputPerH'] ?? 99).toBeLessThan(2);
  });

  it('ohne Routenzugfahrer:in keine Touren, die Linie läuft in Fehlteile', () => {
    const r = run(
      withCalendar(threeShift(false), {
        roles,
        staffing: [
          {
            shiftTypeId: '*',
            weekday: '*',
            headcount: { assembler: 7, tuggerDriver: 0, picker: 1 },
          },
        ],
      }),
    );
    expect(r.kpis['tugger.tours']).toBe(0);
    expect(r.kpis['missingPartEvents'] ?? 0).toBeGreaterThan(0);
    expect(r.tuggerStates['RZ-1']?.['unstaffed'] ?? 0).toBeGreaterThan(0);
  });

  it('Personalstunden, Auslastung und Kosten mit Nachtzuschlag', () => {
    const s = withCalendar(threeShift(false), {
      roles,
      staffing: [
        { shiftTypeId: '*', weekday: '*', headcount: { assembler: 7, tuggerDriver: 1, picker: 1 } },
        { shiftTypeId: 'N', weekday: '*', headcount: { picker: 2 } },
      ],
    });
    s.economics = { shiftSurcharges: { nightPct: 25, saturdayPct: 25, sundayPct: 50 } };
    const r = run(s);
    // 24 h Auswertung: je Schicht 8 h; Kommissionierung 8 + 8 + 16 = 32 Personenstunden
    expect(r.kpis['personnel.assembler.paidH']).toBeCloseTo(7 * 24, 6);
    expect(r.kpis['personnel.picker.paidH']).toBeCloseTo(32, 6);
    expect(r.kpis['personnel.tuggerDriver.paidH']).toBeCloseTo(24, 6);
    // Kosten: Tag 16 h, Nacht 8 h mit 25 % Zuschlag
    const costDay = 16 * (7 * 50 + 40 + 40);
    const costNight = 8 * (7 * 50 + 40 + 2 * 40) * 1.25;
    expect(r.kpis['personnel.costEur']).toBeCloseTo(costDay + costNight, 6);
    // Logistikanteil: Routenzug und Kommissionierung (ohne Werker:innen)
    const logDay = 16 * (40 + 40);
    const logNight = 8 * (40 + 2 * 40) * 1.25;
    const units = r.kpis['finishedUnits'] ?? 1;
    expect(r.kpis['personnel.logisticsCostEurPerUnit']).toBeCloseTo((logDay + logNight) / units, 6);
    // Zwei Kommissionierkräfte in der Nacht halbieren deren Auslastung ungefähr
    const day = r.kpis['personnel.picker.F.utilization'] ?? 0;
    const night = r.kpis['personnel.picker.N.utilization'] ?? 1;
    expect(night).toBeLessThan(day * 0.7);
    expect(r.kpis['personnel.assembler.utilization'] ?? 0).toBeGreaterThan(0.5);
    expect(r.kpis['personnel.outputPerPersonH'] ?? 0).toBeGreaterThan(0);
  });

  it('Reproduzierbarkeit mit Kalender und Personal', () => {
    const s = withCalendar(threeShift(), {
      roles,
      staffing: [
        { shiftTypeId: '*', weekday: '*', headcount: { assembler: 7, tuggerDriver: 1, picker: 1 } },
      ],
    });
    expect(run(s).eventLogHash).toBe(run(s).eventLogHash);
  });
});
