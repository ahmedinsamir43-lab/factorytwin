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
  rhombusLabelWidth,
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

  it('Maleralgorithmus: langes Objekt hinter kurzem (Gegenbeispiel UI-Review H2)', () => {
    // Supermarkt endet in y vor dem Leergutplatz, hat aber die größere Mittelpunktsumme
    const objs = [
      { id: 'SM', rect: { x: 20, y: 12, w: 20, h: 4 } },
      { id: 'EMP', rect: { x: 20, y: 17, w: 6, h: 3 } },
    ];
    expect(paintOrder(objs).map((o) => o.id)).toEqual(['SM', 'EMP']);
    expect(paintOrder([...objs].reverse()).map((o) => o.id)).toEqual(['SM', 'EMP']);
  });

  it('Maleralgorithmus: zufällige überlappungsfreie Layouts ohne falsche Paare', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const objs: { id: string; rect: { x: number; y: number; w: number; h: number } }[] = [];
      for (let tries = 0; objs.length < 12 && tries < 500; tries++) {
        const r = {
          x: Math.floor(rnd() * 70),
          y: Math.floor(rnd() * 35),
          w: 1 + Math.floor(rnd() * 20),
          h: 1 + Math.floor(rnd() * 6),
        };
        const clash = objs.some(
          (o) =>
            r.x < o.rect.x + o.rect.w &&
            o.rect.x < r.x + r.w &&
            r.y < o.rect.y + o.rect.h &&
            o.rect.y < r.y + r.h,
        );
        if (!clash) objs.push({ id: String(objs.length), rect: r });
      }
      const order = paintOrder(objs).map((o) => o.id);
      for (const a of objs)
        for (const b of objs) {
          const aBehind = a.rect.x + a.rect.w <= b.rect.x || a.rect.y + a.rect.h <= b.rect.y;
          const bBehind = b.rect.x + b.rect.w <= a.rect.x || b.rect.y + b.rect.h <= a.rect.y;
          if (aBehind && !bBehind) expect(order.indexOf(a.id)).toBeLessThan(order.indexOf(b.id));
        }
    }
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

  it('Beschriftungsbreite auf der Deckfläche: √2·min(w, h)', () => {
    // waagerechte Linie durch den Mittelpunkt, Endpunkte auf den Kanten der projizierten Grundfläche
    for (const [w, h] of [
      [4, 2],
      [6, 4],
      [20, 10],
      [3, 3],
    ] as const) {
      const f = boxFaces(ISO_VIEW, { x: 0, y: 0, w, h }, 0);
      const c = project(ISO_VIEW, w / 2, h / 2);
      // Schnitt der Waagerechten y = c.y mit dem Rand des Vierecks
      const xs: number[] = [];
      for (let i = 0; i < 4; i++) {
        const a = f.top[i];
        const b = f.top[(i + 1) % 4];
        if (!a || !b || a.y === b.y) continue;
        const s = (c.y - a.y) / (b.y - a.y);
        if (s >= -1e-12 && s <= 1 + 1e-12) xs.push(a.x + s * (b.x - a.x));
      }
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(rhombusLabelWidth(w, h), 9);
    }
  });

  it('Darstellungshöhen sind nichtnegativ und für jede Objektart definiert', () => {
    for (const h of Object.values(OBJECT_HEIGHT_M)) expect(h).toBeGreaterThanOrEqual(0);
    expect(OBJECT_HEIGHT_M.storage).toBeGreaterThan(OBJECT_HEIGHT_M.lineRack);
  });
});
