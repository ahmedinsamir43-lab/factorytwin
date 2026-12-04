import { describe, expect, it } from 'vitest';
import type { TransportRecord } from '../sim/model/factory-model';
import { cellKey, flowMatrix, type FlowLoad } from './flow-matrix';
import { SANKEY_MEASURES, backId, sankeyFlows } from './sankey';

const rec = (
  from: string,
  to: string,
  load: 'full' | 'empty',
  lt: number,
  vehicleKind = 'tugger',
  trips = 1,
): TransportRecord => ({ from, to, load, vehicleKind, lt, trips, distanceM: 10 });

const TYPES: Record<string, string> = {
  WE: 'dock',
  LAGER: 'storage',
  SM: 'supermarket',
  'LR-1': 'lineRack',
  'LR-2': 'lineRack',
  LG: 'emptiesArea',
  'SM-2': 'supermarket',
};
const typeOf = (id: string) => TYPES[id];

const journal: TransportRecord[] = [
  rec('WE', 'LAGER', 'full', 48, 'forklift', 2),
  rec('LAGER', 'SM', 'full', 24, 'forklift', 1),
  rec('SM', 'LR-1', 'full', 10, 'tugger', 5),
  rec('SM', 'LR-2', 'full', 4, 'tugger', 2),
  rec('LR-1', 'SM', 'empty', 8, 'tugger', 4),
  rec('LR-2', 'LG', 'empty', 3, 'forklift', 1),
  rec('LG', 'WE', 'empty', 30, 'forklift', 1),
  // Umlagerung zwischen zwei Supermärkten: gleicher Bereichstyp
  rec('SM', 'SM-2', 'full', 2, 'forklift', 1),
];

describe('Sankey-Diagramm (US-308)', () => {
  it('Summen identisch mit der Von-Nach-Matrix nach Bereichstyp, je Maß, Ladung und Fördermittel', () => {
    for (const measure of SANKEY_MEASURES)
      for (const load of ['all', 'full', 'empty'] as FlowLoad[])
        for (const vehicle of ['all', 'tugger', 'forklift']) {
          const s = sankeyFlows(journal, { measure, load, vehicle, typeOf });
          const m = flowMatrix(journal, { measure, load, vehicle, typeOf, byType: true });
          expect(s.total).toBeCloseTo(m.total, 9);
          expect(s.links.reduce((a, l) => a + l.value, 0)).toBeCloseTo(m.total, 9);
          // jede Verbindung entspricht genau einer Matrixzelle (Rückflussknoten auf den Typ abgebildet)
          for (const l of s.links) {
            const from = l.source;
            const to = l.target.endsWith('↩') ? l.target.slice(0, -1) : l.target;
            expect(l.value).toBeCloseTo(m.cells.get(cellKey(from, to)) ?? 0, 9);
          }
          expect(s.links.length).toBe([...m.cells.values()].filter((v) => v > 0).length);
        }
  });

  it('Leergut eingeschlossen und getrennt ausgewiesen', () => {
    const s = sankeyFlows(journal, { measure: 'lt', load: 'all', vehicle: 'all', typeOf });
    expect(s.full).toBe(48 + 24 + 10 + 4 + 2);
    expect(s.empty).toBe(8 + 3 + 30);
    const toEmpties = s.links.find((l) => l.source === 'lineRack' && l.target === 'emptiesArea');
    expect(toEmpties).toMatchObject({ full: 0, empty: 3, value: 3 });
  });

  it('Flussrichtung: Leergutplatz hinter der Linie, Rückflüsse und Umlagerungen als eigene Senke', () => {
    const s = sankeyFlows(journal, { measure: 'lt', load: 'all', vehicle: 'all', typeOf });
    const ids = s.nodes.map((n) => n.id);
    expect(ids.indexOf('emptiesArea')).toBeGreaterThan(ids.indexOf('lineRack'));
    // feste Spalten nach dem Materialfluss; Rückflüsse in der letzten Spalte
    const depth = new Map(s.nodes.map((n) => [n.id, n.depth] as const));
    expect(depth.get('dock')).toBe(0);
    expect(depth.get('storage')).toBe(1);
    expect(depth.get('supermarket')).toBe(2);
    expect(depth.get('lineRack')).toBe(3);
    expect(depth.get('emptiesArea')).toBe(4);
    expect(depth.get(backId('dock'))).toBe(5);
    expect(depth.get(backId('supermarket'))).toBe(5);
    // Leergut vom Leergutplatz zum Wareneingang und von der Linie zum Supermarkt: Rückfluss
    expect(s.links.some((l) => l.source === 'emptiesArea' && l.target === backId('dock'))).toBe(
      true,
    );
    expect(s.links.some((l) => l.source === 'lineRack' && l.target === backId('supermarket'))).toBe(
      true,
    );
    expect(
      s.links.some((l) => l.source === 'supermarket' && l.target === backId('supermarket')),
    ).toBe(true);
    // Rückflussknoten sind reine Senken: der Graph ist azyklisch
    for (const n of s.nodes.filter((x) => x.back))
      expect(s.links.some((l) => l.source === n.id)).toBe(false);
    const pos = new Map(s.nodes.map((n, i) => [n.id, i] as const));
    for (const l of s.links) {
      if (!l.target.endsWith('↩'))
        expect(pos.get(l.target) ?? -1).toBeGreaterThan(pos.get(l.source) ?? 99);
      expect(depth.get(l.target) ?? -1).toBeGreaterThan(depth.get(l.source) ?? 99);
    }
  });

  it('Bereitstellfläche und Linienregal teilen sich die Spalte am Verbauort', () => {
    const types = { ...TYPES, BF: 'stagingArea' };
    const s = sankeyFlows([...journal, rec('LAGER', 'BF', 'full', 6, 'forklift', 6)], {
      measure: 'lt',
      load: 'all',
      vehicle: 'all',
      typeOf: (id) => types[id as keyof typeof types],
    });
    const depth = new Map(s.nodes.map((n) => [n.id, n.depth] as const));
    expect(depth.get('stagingArea')).toBe(depth.get('lineRack'));
  });

  it('leeres Journal ergibt keinen Strom', () => {
    const s = sankeyFlows([], { measure: 'te', load: 'all', vehicle: 'all', typeOf });
    expect(s).toEqual({ nodes: [], links: [], total: 0, full: 0, empty: 0 });
  });
});
