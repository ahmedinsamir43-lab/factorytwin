import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../schema/scenario';
import { reachLevel, reachMin, slotPlanning } from './slot-planning';

function demo() {
  return scenarioSchema.parse(demoJson);
}

describe('Planverbrauch und Reichweite je Regalplatz (US-301, A-61)', () => {
  it('Demo: Planverbrauch aus Taktzeit, Mix und Stückliste; T_Z aus dem Fahrplan, WBZ = 2 · T_Z', () => {
    const p = slotPlanning(demo());
    // 50 E/h bei Takt 72 s; Airbag LL 90 % Mix, Schraube M6 je Station 6/4/2/4 Stk
    expect(p.get('LR-040/81-5001-L')?.planPcsPerMin).toBeCloseTo(0.75, 9);
    expect(p.get('LR-040/81-5001-R')?.planPcsPerMin).toBeCloseTo(1 / 12, 9);
    expect(p.get('LR-020/07-0812')?.planPcsPerMin).toBeCloseTo(5, 9);
    expect(p.get('LR-040/07-0812')?.planPcsPerMin).toBeCloseTo(5 / 3, 9);
    expect(p.get('LR-040/81-5001-L')).toMatchObject({
      qtyPerContainer: 4,
      cycleMin: 30,
      wbzMin: 60,
    });
    // größter Bedarf je Einheit: Schraube M6 an ST-020 6 Stk, Airbag 1 Stk
    expect(p.get('LR-020/07-0812')?.maxQtyPerUnit).toBe(6);
    expect(p.get('LR-040/81-5001-L')?.maxQtyPerUnit).toBe(1);
    // JIS-Teile werden über die Sequenz versorgt und haben keinen Regalplatz
    expect([...p.keys()].some((k) => k.includes('81-2001'))).toBe(false);
    for (const v of p.values()) {
      expect(v.planPcsPerMin).toBeGreaterThan(0);
      expect(v.wbzMin).toBe(2 * v.cycleMin);
    }
  });

  it('Stufen: leer, kritisch < T_Z, knapp < WBZ, ausreichend ≥ WBZ', () => {
    const p = { planPcsPerMin: 2, cycleMin: 30, wbzMin: 60 };
    expect(reachMin(30, p)).toBe(15);
    expect([0, 1, 59, 60, 119, 120, 500].map((x) => reachLevel(x, p))).toEqual([
      'empty',
      'critical',
      'critical',
      'low',
      'low',
      'ok',
      'ok',
    ]);
    expect(reachLevel(5, { planPcsPerMin: 0, cycleMin: 30, wbzMin: 60 })).toBe('ok');
    // Rest kleiner als der Bedarf je Einheit: nicht lieferfähig = leer (V-26)
    expect(reachLevel(2, { ...p, maxQtyPerUnit: 6 })).toBe('empty');
    expect(reachLevel(6, { ...p, maxQtyPerUnit: 6 })).toBe('critical');
  });
});
