import { describe, expect, it } from 'vitest';
import type { TransportRecord } from '../sim/model/factory-model';
import {
  cellKey,
  flowMatrix,
  flowRank,
  isKnownType,
  relativeLuminance,
  shortLabel,
  textOn,
  transportUnits,
  type FlowOptions,
} from './flow-matrix';

const rec = (
  from: string,
  to: string,
  load: 'full' | 'empty',
  lt: number,
  distanceM: number,
  vehicleKind = 'tugger',
  trips = 1,
): TransportRecord => ({ from, to, load, vehicleKind, lt, trips, distanceM });

const TYPES: Record<string, string> = {
  WE: 'dock',
  LAGER: 'storage',
  SM: 'supermarket',
  'LR-1': 'lineRack',
  'LR-2': 'lineRack',
  LG: 'emptiesArea',
};

const journal: TransportRecord[] = [
  rec('SM', 'LR-1', 'full', 10, 20, 'tugger', 5),
  rec('SM', 'LR-1', 'full', 2, 20, 'forklift', 2),
  rec('SM', 'LR-2', 'full', 4, 50, 'tugger', 2),
  rec('LR-1', 'SM', 'empty', 8, 20, 'tugger', 4),
  // Paletten mit je 24 KLT: 2 Lastspiele, 48 LT
  rec('WE', 'LAGER', 'full', 48, 30, 'forklift', 2),
  rec('LAGER', 'SM', 'full', 6, Number.NaN, 'forklift', 3),
];

const opts = (o: Partial<FlowOptions> = {}): FlowOptions => ({
  load: 'all',
  measure: 'lt',
  vehicle: 'all',
  byType: false,
  typeOf: (id) => TYPES[id],
  ...o,
});

describe('Von-Nach-Matrix (US-305)', () => {
  it('LT: Fahrzeugarten addiert, Randsummen stimmen', () => {
    const m = flowMatrix(journal, opts());
    expect(m.cells.get(cellKey('SM', 'LR-1'))).toBe(12);
    expect(m.rowTotals.get('SM')).toBe(16);
    expect(m.colTotals.get('SM')).toBe(14);
    expect(m.total).toBe(78);
    const sum = (x: ReadonlyMap<string, number>) => [...x.values()].reduce((a, b) => a + b, 0);
    expect(sum(m.rowTotals)).toBe(m.total);
    expect(sum(m.colTotals)).toBe(m.total);
  });

  it('gemeinsame Achse entlang des Materialflusses, unabhängig vom Maß', () => {
    const lt = flowMatrix(journal, opts());
    expect(lt.rows).toEqual(['WE', 'LAGER', 'SM', 'LR-1']);
    expect(lt.cols).toEqual(['LAGER', 'SM', 'LR-1', 'LR-2']);
    const tem = flowMatrix(journal, opts({ measure: 'tem' }));
    expect(tem.rows).toEqual(lt.rows);
    expect(tem.cols).toEqual(lt.cols);
    expect(flowRank('dock')).toBeLessThan(flowRank('emptiesArea'));
  });

  it('TE: Routenzug je LT, Stapler und FTS je Lastspiel eine Ladeeinheit', () => {
    expect(transportUnits(rec('WE', 'LAGER', 'full', 48, 30, 'forklift', 2))).toBe(2);
    expect(transportUnits(rec('SM', 'LR-1', 'full', 10, 20, 'tugger', 5))).toBe(10);
    const m = flowMatrix(journal, opts({ measure: 'te' }));
    expect(m.cells.get(cellKey('WE', 'LAGER'))).toBe(2);
    expect(m.cells.get(cellKey('SM', 'LR-1'))).toBe(12);
  });

  it('Fahrten und Transportaufwand; Beziehung ohne Fahrweg zählt nur in Mengen', () => {
    expect(flowMatrix(journal, opts({ measure: 'trips' })).total).toBe(18);
    const ltm = flowMatrix(journal, opts({ measure: 'ltm' }));
    expect(ltm.cells.get(cellKey('SM', 'LR-2'))).toBe(200);
    expect(ltm.cells.get(cellKey('WE', 'LAGER'))).toBe(48 * 30);
    const tem = flowMatrix(journal, opts({ measure: 'tem' }));
    expect(tem.cells.get(cellKey('WE', 'LAGER'))).toBe(2 * 30);
    expect(tem.cells.get(cellKey('LAGER', 'SM'))).toBe(0);
    // mittlere Entfernung nur über TE mit Fahrweg (UI-Review B-N4)
    expect(tem.totals.withoutPath).toBe(1);
    expect(tem.totals.te).toBe(10 + 2 + 4 + 8 + 2 + 3);
    expect(tem.totals.teWithPath).toBe(tem.totals.te - 3);
    expect(tem.totals.tem).toBe(10 * 20 + 2 * 20 + 4 * 50 + 8 * 20 + 2 * 30);
  });

  it('Filter Ladung und Fördermittel, Verdichtung nach Bereichstyp', () => {
    expect(flowMatrix(journal, opts({ load: 'empty' })).total).toBe(8);
    expect(flowMatrix(journal, opts({ load: 'full' })).total).toBe(70);
    expect(flowMatrix(journal, opts({ vehicle: 'forklift' })).total).toBe(56);
    expect(flowMatrix([], opts()).rows).toEqual([]);
    const t = flowMatrix(journal, opts({ byType: true }));
    expect(t.cells.get(cellKey('supermarket', 'lineRack'))).toBe(16);
    expect(t.rows).toEqual(['dock', 'storage', 'supermarket', 'lineRack']);
  });

  it('Leergutströme liegen unter der Diagonale (UI-Nachprüfung H2)', () => {
    // Leergutströme des Demo-Szenarios: Linie → Supermarkt, Bereitstellung → Leergutplatz, Leergutplatz → Dock
    const types: Record<string, string | undefined> = { ...TYPES, BS: 'stagingArea' };
    const empties = [
      rec('LR-1', 'SM', 'empty', 8, 20),
      rec('BS', 'LG', 'empty', 5, 40, 'forklift'),
      rec('LG', 'WE', 'empty', 5, 60, 'forklift'),
      rec('BS', 'WE', 'empty', 1, 70, 'forklift'),
    ];
    for (const byType of [false, true]) {
      const m = flowMatrix([...journal, ...empties], {
        ...opts({ byType }),
        typeOf: (id) => types[id],
      });
      const axis = [...new Set([...m.rows, ...m.cols])].sort(
        (x, y) => flowRank(byType ? x : types[x]) - flowRank(byType ? y : types[y]),
      );
      const node = (id: string) => (byType ? (types[id] ?? id) : id);
      for (const r of empties)
        expect(axis.indexOf(node(r.from))).toBeGreaterThan(axis.indexOf(node(r.to)));
    }
    expect(isKnownType('emptiesArea')).toBe(true);
    expect(isKnownType('OBJ-unbekannt')).toBe(false);
  });

  it('Beziehungen ohne Fahrweg werden je Objektpaar gezählt (N7)', () => {
    const m = flowMatrix(
      [
        rec('LAGER', 'SM', 'full', 6, Number.NaN, 'forklift', 3),
        rec('LAGER', 'SM', 'empty', 2, Number.NaN, 'forklift', 1),
        rec('LAGER', 'SM', 'full', 1, Number.NaN, 'agv', 1),
      ],
      opts(),
    );
    expect(m.totals.withoutPath).toBe(1);
  });

  it('Kurzbezeichner wie in der Zeichenfläche', () => {
    expect(shortLabel({ id: 'LR-050', name: 'Linienregal 50', type: 'lineRack' })).toBe('LR-050');
    expect(shortLabel({ id: 'SM-1', name: 'Supermarkt', type: 'supermarket' })).toBe('Supermarkt');
  });

  it('Schriftfarbe nach höherem Kontrast (WCAG 2.1)', () => {
    expect(relativeLuminance(0xffffff)).toBeCloseTo(1, 9);
    expect(relativeLuminance(0x000000)).toBe(0);
    expect(textOn(0x0e3d7e)).toBe('light');
    expect(textOn(0x9dc8f7)).toBe('dark');
    expect(textOn(0xcce3fd)).toBe('dark');
  });
});
