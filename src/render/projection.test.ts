import { describe, expect, it } from 'vitest';
import {
  ISO_VIEW,
  OBJECT_HEIGHT_M,
  TOP_VIEW,
  boxFaces,
  insidePolygon,
  paintOrder,
  project,
  projectedBounds,
  unproject,
} from './projection';

describe('Projektion (US-309)', () => {
  it('Draufsicht ist die Identität, Höhe ohne Wirkung', () => {
    expect(project(TOP_VIEW, 12, 7, 3)).toEqual({ x: 12, y: 7 });
    expect(unproject(TOP_VIEW, 12, 7)).toEqual({ x: 12, y: 7 });
  });

  it('Isometrie 2:1: Bodenachsen unter ±26,57°, Höhe senkrecht nach oben', () => {
    const ex = project(ISO_VIEW, 1, 0);
    const ey = project(ISO_VIEW, 0, 1);
    expect(Math.atan2(ex.y, ex.x)).toBeCloseTo(Math.atan(0.5), 12);
    expect(Math.atan2(ey.y, -ey.x)).toBeCloseTo(Math.atan(0.5), 12);
    const z = project(ISO_VIEW, 0, 0, 1);
    expect(z.x).toBe(0);
    expect(z.y).toBeCloseTo(-Math.sqrt(2 / 3), 12);
  });

  it('Umkehrung auf dem Boden ist exakt', () => {
    for (const [x, y] of [
      [0, 0],
      [80, 0],
      [13.5, 42.25],
      [-3, 9],
    ] as const) {
      const s = project(ISO_VIEW, x, y);
      const back = unproject(ISO_VIEW, s.x, s.y);
      expect(back.x).toBeCloseTo(x, 9);
      expect(back.y).toBeCloseTo(y, 9);
    }
  });

  it('Umschließendes Rechteck enthält Halle und höchste Objekte', () => {
    const b = projectedBounds(ISO_VIEW, 80, 40, 5);
    expect(b.minX).toBeCloseTo(-40 * Math.SQRT1_2, 9);
    expect(b.maxX).toBeCloseTo(80 * Math.SQRT1_2, 9);
    expect(b.minY).toBeCloseTo(-5 * Math.sqrt(2 / 3), 9);
    expect(b.maxY).toBeCloseTo((120 * Math.SQRT1_2) / 2, 9);
    expect(projectedBounds(TOP_VIEW, 80, 40, 5)).toEqual({ minX: 0, minY: 0, maxX: 80, maxY: 40 });
  });

  it('Quaderflächen: Deckfläche um die Höhe angehoben, Seiten stehen auf dem Boden', () => {
    const f = boxFaces(ISO_VIEW, { x: 10, y: 5, w: 4, h: 2 }, 2);
    const base = project(ISO_VIEW, 14, 7);
    const top = project(ISO_VIEW, 14, 7, 2);
    expect(f.right[1]).toEqual(base);
    expect(f.front[2]).toEqual(top);
    expect(f.top).toHaveLength(4);
    // Deckfläche liegt über der Grundfläche
    expect(f.top[2]?.y).toBeLessThan(base.y);
  });

  it('Maleralgorithmus: hintere Objekte zuerst', () => {
    const objs = [
      { id: 'vorn', rect: { x: 20, y: 20, w: 2, h: 2 } },
      { id: 'hinten', rect: { x: 0, y: 0, w: 2, h: 2 } },
      { id: 'mitte', rect: { x: 10, y: 5, w: 2, h: 2 } },
    ];
    expect(paintOrder(objs).map((o) => o.id)).toEqual(['hinten', 'mitte', 'vorn']);
  });

  it('Punkt-in-Polygon für die Auswahl', () => {
    const sq = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ];
    expect(insidePolygon(sq, 1, 1)).toBe(true);
    expect(insidePolygon(sq, 3, 1)).toBe(false);
  });

  it('Darstellungshöhen sind nichtnegativ und für jede Objektart definiert', () => {
    for (const h of Object.values(OBJECT_HEIGHT_M)) expect(h).toBeGreaterThanOrEqual(0);
    expect(OBJECT_HEIGHT_M.storage).toBeGreaterThan(OBJECT_HEIGHT_M.lineRack);
  });
});
