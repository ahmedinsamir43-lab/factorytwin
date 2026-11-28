import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../schema/scenario';
import { checkLayout } from './collisions';
import { checkReachability, checkWayWidths, designWidth, requiredWidth } from './way-width';

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  ),
);
const way = (id: string) => {
  const w = demo.layout.ways.find((x) => x.id === id);
  if (!w) throw new Error(id);
  return w;
};

describe('Wegbreiten nach ASR A1.8 (US-207)', () => {
  it('Bemessungsbreite: Fahrzeug bzw. GLT an der Schmalseite', () => {
    expect(designWidth(demo, ['tugger'])).toBe(1.2);
    // Stapler 1,2 m; Sondergestell 1,6 × 1,2 m an der Schmalseite aufgenommen ⇒ 1,2 m
    expect(designWidth(demo, ['forklift'])).toBe(1.2);
  });

  it('Einrichtungsverkehr: b + 2 · Randzuschlag; Begegnungsverkehr zusätzlich b + Begegnungszuschlag', () => {
    expect(requiredWidth(demo, way('W-N'))).toMatchObject({ lanes: 1, requiredM: 2.2 });
    expect(requiredWidth(demo, way('F-N'))).toMatchObject({ lanes: 2, requiredM: 3.8 });
  });

  it('Demo v1 hält alle Sollbreiten ein', () => {
    expect(checkWayWidths(demo)).toEqual([]);
    expect(checkLayout(demo).filter((v) => v.kind === 'wayTooNarrow')).toEqual([]);
  });

  it('zu schmaler Begegnungsweg wird mit Ist- und Sollbreite gemeldet', () => {
    const s = structuredClone(demo);
    s.layout.ways = s.layout.ways.map((w) => (w.id === 'F-N' ? { ...w, widthM: 3 } : w));
    const v = checkLayout(s).find((x) => x.kind === 'wayTooNarrow');
    expect(v?.ids).toEqual(['F-N']);
    expect(v?.detail).toMatchObject({ actualM: 3, requiredM: 3.8 });
    expect(v?.message).toMatch(/3 m breit, erforderlich sind 3,8 m/);
  });

  it('Mischverkehr: erhöhter Randzuschlag; Gehweg: Mindestbreite', () => {
    const mixed = { ...way('W-N'), usage: 'mixed' as const };
    expect(requiredWidth(demo, mixed).requiredM).toBe(2.7); // 1,2 + 2 · 0,75
    const s = structuredClone(demo);
    s.rules.sideClearanceMixedM = 1;
    expect(requiredWidth(s, mixed).requiredM).toBe(3.2);
    const walk = { ...way('W-N'), usage: 'pedestrian' as const, allowedVehicleKinds: [] };
    expect(requiredWidth(demo, walk)).toMatchObject({ pedestrian: true, requiredM: 0.875 });
  });
});

describe('Erreichbarkeit je Fahrzeugart (A-20)', () => {
  it('Demo v1: alle Routenzug-, Bestellpunkt- und Wareneingangsfahrten möglich', () => {
    expect(checkReachability(demo)).toEqual([]);
  });

  it('meldet Bestellpunkte und Wareneingang ohne Staplerweg', () => {
    const s: Scenario = structuredClone(demo);
    s.layout.ways = s.layout.ways.map((w) =>
      w.id === 'F-W' || w.id === 'F-E' ? { ...w, allowedVehicleKinds: ['tugger'] } : w,
    );
    const issues = checkReachability(s);
    expect(issues.some((i) => i.purpose === 'reorderPoint' && i.kind === 'forklift')).toBe(true);
    const v = checkLayout(s).filter((x) => x.kind === 'unreachableForVehicle');
    expect(v.length).toBe(issues.length);
    expect(v[0]?.message).toMatch(/^Stapler: kein freigegebener Fahrweg/);
  });

  it('meldet Routenzughaltestellen auf Wegen ohne Routenzugfreigabe', () => {
    const s: Scenario = structuredClone(demo);
    s.layout.ways = s.layout.ways.map((w) =>
      w.id === 'W-S' ? { ...w, allowedVehicleKinds: ['forklift'] } : w,
    );
    expect(checkReachability(s).some((i) => i.purpose === 'tuggerRoute')).toBe(true);
  });
});
