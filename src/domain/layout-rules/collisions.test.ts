import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type TrafficWay } from '../schema/scenario';
import { checkLayout, overlaps, wayFootprint } from './collisions';

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  ),
);

describe('Layout-Regelprüfung', () => {
  it('das Demo-Szenario ist kollisionsfrei und vollständig angebunden', () => {
    expect(checkLayout(demo)).toEqual([]);
  });

  it('Berühren ist zulässig, Überlappen nicht', () => {
    expect(overlaps({ x: 0, y: 0, w: 2, h: 2 }, { x: 2, y: 0, w: 2, h: 2 })).toBe(false);
    expect(overlaps({ x: 0, y: 0, w: 2, h: 2 }, { x: 1.5, y: 1, w: 2, h: 2 })).toBe(true);
  });

  it('Grundfläche eines Wegs aus Mittellinie und Breite', () => {
    const base: Omit<TrafficWay, 'from' | 'to'> = {
      id: 'W',
      widthM: 3,
      usage: 'vehicle',
      direction: 'both',
      allowedVehicleKinds: [],
    };
    expect(wayFootprint({ ...base, from: { x: 10, y: 5 }, to: { x: 0, y: 5 } })).toEqual({
      x: 0,
      y: 3.5,
      w: 10,
      h: 3,
    });
    expect(wayFootprint({ ...base, from: { x: 4, y: 0 }, to: { x: 4, y: 6 } })).toEqual({
      x: 2.5,
      y: 0,
      w: 3,
      h: 6,
    });
  });

  it('meldet Überschneidung, verstellten Weg, Objekt außerhalb und nicht angebundenen Andienpunkt', () => {
    const s = structuredClone(demo);
    const sm = s.layout.objects.find((o) => o.id === 'SM-1');
    const rack = s.layout.objects.find((o) => o.id === 'LR-010');
    const st = s.layout.objects.find((o) => o.id === 'OBJ-ST-010');
    if (!sm || !rack || !st) throw new Error('Demo unvollständig');
    rack.rect = { ...rack.rect, y: 33 }; // ragt in den Rundkurs
    st.rect = { ...st.rect, x: 78 }; // außerhalb der Halle (80 m)
    sm.rect = { x: 20, y: 2, w: 20, h: 10 };
    const kinds = checkLayout(s).map((v) => v.kind);
    expect(kinds).toContain('wayBlocked');
    expect(kinds).toContain('outsideHall');
    expect(kinds).toContain('unreachableAccessPoint');
    st.rect = { x: 26, y: 38, w: 6, h: 4 }; // überlappt ST-020
    expect(checkLayout(s).some((v) => v.kind === 'objectOverlap')).toBe(true);
  });
});
