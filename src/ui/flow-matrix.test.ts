import { describe, expect, it } from 'vitest';
import type { TransportRecord } from '../sim/model/factory-model';
import { cellKey, flowMatrix, relativeLuminance, textOn } from './flow-matrix';

const rec = (
  from: string,
  to: string,
  load: 'full' | 'empty',
  lt: number,
  distanceM: number,
  vehicleKind = 'tugger',
): TransportRecord => ({ from, to, load, vehicleKind, lt, trips: 1, distanceM });

const journal: TransportRecord[] = [
  rec('SM', 'LR-1', 'full', 10, 20),
  rec('SM', 'LR-1', 'full', 2, 20, 'forklift'),
  rec('SM', 'LR-2', 'full', 4, 50),
  rec('LR-1', 'SM', 'empty', 8, 20),
  rec('LAGER', 'SM', 'full', 6, Number.NaN, 'forklift'),
];

describe('Von-Nach-Matrix (US-305)', () => {
  it('LT: Fahrzeugarten addiert, Zeilen und Spalten nach Summe geordnet, Randsummen stimmen', () => {
    const m = flowMatrix(journal, 'all', 'lt');
    expect(m.cells.get(cellKey('SM', 'LR-1'))).toBe(12);
    expect(m.rows).toEqual(['SM', 'LR-1', 'LAGER']);
    expect(m.rowTotals.get('SM')).toBe(16);
    expect(m.colTotals.get('SM')).toBe(14);
    expect(m.total).toBe(30);
    const sumRows = [...m.rowTotals.values()].reduce((a, b) => a + b, 0);
    const sumCols = [...m.colTotals.values()].reduce((a, b) => a + b, 0);
    expect(sumRows).toBe(m.total);
    expect(sumCols).toBe(m.total);
  });

  it('LT·m: Menge × Entfernung; Beziehung ohne Fahrweg zählt nicht', () => {
    const m = flowMatrix(journal, 'all', 'ltm');
    expect(m.cells.get(cellKey('SM', 'LR-2'))).toBe(200);
    expect(m.cells.get(cellKey('LAGER', 'SM'))).toBe(0);
    expect(m.totalLtm).toBe(12 * 20 + 4 * 50 + 8 * 20);
    expect(m.totalLt).toBe(30);
  });

  it('Filter Voll- bzw. Leergut', () => {
    expect(flowMatrix(journal, 'empty', 'lt').total).toBe(8);
    expect(flowMatrix(journal, 'full', 'lt').total).toBe(22);
    expect(flowMatrix([], 'all', 'lt').rows).toEqual([]);
  });

  it('Schriftfarbe nach höherem Kontrast (WCAG 2.1)', () => {
    expect(relativeLuminance(0xffffff)).toBeCloseTo(1, 9);
    expect(relativeLuminance(0x000000)).toBe(0);
    expect(textOn(0x0e3d7e)).toBe('light');
    expect(textOn(0x9dc8f7)).toBe('dark');
    expect(textOn(0xcce3fd)).toBe('dark');
  });
});
