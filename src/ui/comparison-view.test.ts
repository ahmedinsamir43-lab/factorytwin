import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import type { PairedKpi } from '../sim/experiment/compare';
import demoJson from '../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../domain/schema/scenario';
import {
  isMinor,
  medianVarianceRatio,
  resourcesOf,
  sectionKey,
  verdictOf,
} from './comparison-view';

const kpi = (mean: number, significant: boolean): PairedKpi => ({
  n: 10,
  meanA: 1,
  meanB: 1 + mean,
  diff: {
    n: 10,
    mean,
    sd: 1,
    halfWidth: 0.5,
    low: mean - 0.5,
    high: mean + 0.5,
    level: 0.95,
    significant,
  },
  rel: mean,
  relHalfWidth: 0.5,
  varianceRatio: 0.5,
});

describe('Bewertung im Variantenvergleich (US-303)', () => {
  it('Richtung der günstigen Änderung je Kennzahl', () => {
    expect(verdictOf(kpi(2, true), { better: 'higher' })).toBe('better');
    expect(verdictOf(kpi(-2, true), { better: 'higher' })).toBe('worse');
    expect(verdictOf(kpi(-2, true), { better: 'lower' })).toBe('better');
    expect(verdictOf(kpi(2, true), { better: 'lower' })).toBe('worse');
    expect(verdictOf(kpi(2, true), {})).toBe('different');
    expect(verdictOf(kpi(0.1, false), { better: 'higher' })).toBe('none');
  });

  it('jeder bekannte Abschnitt hat einen Text', () => {
    for (const s of ['layout.objects', 'supply', 'control', 'tuggerRoutes']) {
      const key = sectionKey(s);
      expect(key && de[key]).toBeTruthy();
    }
    expect(sectionKey('unbekannt')).toBeUndefined();
  });

  it('geringe Unterschiede: < 1 % relativ bzw. < 0,5 Pp. bei Anteilen', () => {
    expect(isMinor({ ...kpi(0.005, true), rel: 0.005 }, { format: 'num' })).toBe(true);
    expect(isMinor({ ...kpi(0.05, true), rel: 0.05 }, { format: 'num' })).toBe(false);
    expect(isMinor(kpi(0.004, true), { format: 'pct' })).toBe(true);
    expect(isMinor(kpi(0.02, true), { format: 'pct' })).toBe(false);
  });

  it('Median des Varianzverhältnisses', () => {
    const r = {
      a: { ...kpi(1, true), varianceRatio: 0.2 },
      b: { ...kpi(1, true), varianceRatio: 0.6 },
    };
    expect(medianVarianceRatio(r)).toBeCloseTo(0.4);
    expect(medianVarianceRatio({})).toBeUndefined();
  });

  it('Ressourceneinsatz: Fahrzeuge je Typ und belegte Fläche', () => {
    const demo = scenarioSchema.parse(demoJson);
    const r = resourcesOf(demo);
    expect([...r.vehicles.values()].reduce((a, b) => a + b, 0)).toBe(demo.fleet.length);
    expect(r.occupiedM2).toBeGreaterThan(0);
  });
});
