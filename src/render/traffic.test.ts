import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WayGraph } from '../domain/layout/way-graph';
import { buildWayGraph } from '../domain/layout/way-graph';
import { scenarioSchema, type Scenario } from '../domain/schema/scenario';
import { RngStreams } from '../sim/core/rng';
import { FactoryModel } from '../sim/model/factory-model';
import {
  HEAT_CLASSES,
  breakDigits,
  heatBreaks,
  heatClass,
  heatColorIndex,
  heatWidth,
  spaghettiWidth,
  overlayValue,
  topSegments,
  trafficSegments,
} from './traffic';

// Ein Weg 0 → 1 → 2 in beiden Richtungen: Kanten 0/1 auf Abschnitt 0-1, 2/3 auf Abschnitt 1-2
const graph: WayGraph = {
  nodes: [
    { index: 0, pos: { x: 0, y: 0 } },
    { index: 1, pos: { x: 10, y: 0 } },
    { index: 2, pos: { x: 10, y: 5 } },
  ],
  edges: [
    {
      index: 0,
      from: 0,
      to: 1,
      lengthM: 10,
      wayId: 'W1',
      allowed: ['tugger'],
      speedLimitMps: undefined,
    },
    {
      index: 1,
      from: 1,
      to: 0,
      lengthM: 10,
      wayId: 'W1',
      allowed: ['tugger'],
      speedLimitMps: undefined,
    },
    {
      index: 2,
      from: 1,
      to: 2,
      lengthM: 5,
      wayId: 'W2',
      allowed: ['tugger'],
      speedLimitMps: undefined,
    },
    {
      index: 3,
      from: 2,
      to: 1,
      lengthM: 5,
      wayId: 'W2',
      allowed: ['tugger'],
      speedLimitMps: undefined,
    },
  ],
  outgoing: [[0], [1, 2], [3]],
  accessPoints: new Map(),
};

describe('Verkehrsauswertung je Wegabschnitt (US-304)', () => {
  it('fasst beide Fahrtrichtungen zusammen und normiert auf eine Stunde', () => {
    const segs = trafficSegments(
      graph,
      {
        edgePasses: { '0': 6, '1': 2, '2': 4 },
        edgeWaitS: { '1': 120 },
        edgePassesByKind: { tugger: { '0': 4, '1': 2, '2': 4 }, forklift: { '0': 2 } },
      },
      2,
    );
    expect(segs).toHaveLength(2);
    const [a, b] = segs;
    expect(a?.wayId).toBe('W1');
    expect(a?.passesPerH).toBe(4);
    expect(a?.waitMinPerH).toBe(1);
    expect(a?.byKind).toEqual({ tugger: 3, forklift: 1, agv: 0 });
    expect(b?.passesPerH).toBe(2);
    expect(b?.waitMinPerH).toBe(0);
  });

  it('ohne Auswertungszeitraum oder mit unbekannten Kanten entsteht nichts Falsches', () => {
    expect(
      trafficSegments(graph, { edgePasses: { '0': 1 }, edgeWaitS: {}, edgePassesByKind: {} }, 0),
    ).toEqual([]);
    const segs = trafficSegments(
      graph,
      { edgePasses: { '99': 5 }, edgeWaitS: {}, edgePassesByKind: {} },
      1,
    );
    expect(segs).toEqual([]);
  });

  it('Klassengrenzen: gleich breit, „schöne“ Schrittweite, oberste Klasse belegt', () => {
    expect(heatBreaks(0)).toEqual([]);
    expect(heatBreaks(37)).toEqual([8, 16, 24, 32, 40]);
    expect(heatBreaks(4.2)).toEqual([1, 2, 3, 4, 5]);
    // gröbere Stufung ließe Klassen leer; hier sind alle belegt bzw. leere obere entfallen
    expect(heatBreaks(26)).toEqual([6, 12, 18, 24, 30]);
    expect(heatBreaks(0.1)).toEqual([0.02, 0.04, 0.06, 0.08, 0.1]);
    expect(heatBreaks(10)).toEqual([2, 4, 6, 8, 10]);
    for (const max of [0.37, 1, 7.7, 26, 51, 86.4, 123, 260, 999]) {
      const br = heatBreaks(max);
      expect(br.length).toBeGreaterThanOrEqual(1);
      expect(br.length).toBeLessThanOrEqual(HEAT_CLASSES);
      expect(br[br.length - 1]).toBeGreaterThanOrEqual(max);
      // das Maximum liegt in der obersten Klasse, diese erhält die stärkste Farbstufe
      expect(heatClass(max, br)).toBe(br.length - 1);
      expect(heatColorIndex(br.length - 1, br.length)).toBe(HEAT_CLASSES - 1);
    }
    expect(heatClass(0, [10, 20])).toBe(-1);
    expect(heatClass(1e9, [10, 20])).toBe(1);
    expect(heatClass(10, [10, 20, 30])).toBe(0);
    expect(heatClass(10.01, [10, 20, 30])).toBe(1);
  });

  it('Nachkommastellen der Klassengrenzen und Linienbreiten', () => {
    expect(breakDigits(20)).toBe(0);
    expect(breakDigits(1.5)).toBe(1);
    expect(breakDigits(0.25)).toBe(2);
    expect(breakDigits(0.02)).toBe(2);
    expect(heatWidth(4)).toBeGreaterThan(heatWidth(0));
    expect(spaghettiWidth(0, 10)).toBe(0.25);
    expect(spaghettiWidth(10, 10)).toBe(1);
    expect(spaghettiWidth(2.5, 10)).toBeCloseTo(0.625, 9);
  });

  it('Rangliste nach gewählter Kennzahl ohne unbelastete Abschnitte', () => {
    const segs = trafficSegments(
      graph,
      { edgePasses: { '0': 1, '2': 9 }, edgeWaitS: { '0': 60 }, edgePassesByKind: {} },
      1,
    );
    expect(topSegments(segs, 'passes', 5).map((s) => s.wayId)).toEqual(['W2', 'W1']);
    expect(topSegments(segs, 'wait', 5).map((s) => s.wayId)).toEqual(['W1']);
    const first = segs[0];
    expect(first && overlayValue(first, 'off')).toBe(0);
  });

  it('Demo: Summen je Fahrzeugart ergeben die Gesamtdurchfahrten; Wartezeit nur auf befahrenen Abschnitten', () => {
    const demo: Scenario = scenarioSchema.parse(
      JSON.parse(
        readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
      ),
    );
    const s: Scenario = { ...demo, experiment: { ...demo.experiment, runLengthS: 4 * 3600 } };
    const r = new FactoryModel(s, new RngStreams(7, 0)).run();
    const total = Object.values(r.edgePasses).reduce((x, n) => x + n, 0);
    const byKind = Object.values(r.edgePassesByKind)
      .flatMap((m) => Object.values(m))
      .reduce((x, n) => x + n, 0);
    expect(total).toBeGreaterThan(0);
    expect(byKind).toBe(total);
    const segs = trafficSegments(buildWayGraph(s), r, 4);
    const perH = segs.reduce((x, g) => x + g.passesPerH, 0);
    expect(perH * 4).toBeCloseTo(total, 6);
    for (const g of segs) {
      const kinds = g.byKind.tugger + g.byKind.forklift + g.byKind.agv;
      expect(kinds).toBeCloseTo(g.passesPerH, 9);
      if (g.waitMinPerH > 0) expect(g.passesPerH).toBeGreaterThan(0);
    }
    expect(r.edgePassesByKind['tugger']).toBeDefined();
  });
});
