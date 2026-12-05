import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import { isFullWeeks, KPI_DEFS, VALIDATION_DEFS, WEEK_S } from './kpi-defs';

describe('Kennzahldefinitionen', () => {
  it('jede Kennzahl hat Bezeichnung und Definition in DE und EN', () => {
    for (const d of [...KPI_DEFS, ...VALIDATION_DEFS]) {
      for (const dict of [de, en] as Record<string, string>[]) {
        expect(dict[`kpi.${d.key}`], d.key).toBeTruthy();
        expect(dict[`kpi.${d.key}.def`], d.key).toBeTruthy();
      }
    }
  });

  it('Pufferprüfungen (H-39) nur in ganzen Wochen bewertet, alle mit 5 % Warnschwelle', () => {
    const byKey = new Map(VALIDATION_DEFS.map((d) => [d.key, d]));
    expect(byKey.get('littleDeviation')?.warnAbsAbove).toBe(0.05);
    for (const k of ['lineSide.littleDeviation', 'supermarket.littleDeviation']) {
      expect(byKey.get(k)?.warnAbsAbove, k).toBe(0.05);
      expect(byKey.get(k)?.weeksOnly, k).toBe(true);
      expect(byKey.get(k)?.optional, k).toBe(true);
    }
  });
});

describe('isFullWeeks', () => {
  it('erkennt Fenster aus vollen Kalenderwochen mit 1 s Toleranz', () => {
    expect(isFullWeeks(WEEK_S)).toBe(true);
    expect(isFullWeeks(2 * WEEK_S)).toBe(true);
    expect(isFullWeeks(2 * WEEK_S - 0.5)).toBe(true);
    expect(isFullWeeks(2 * WEEK_S + 0.5)).toBe(true);
  });

  it('verneint kurze und gebrochene Fenster', () => {
    expect(isFullWeeks(0)).toBe(false);
    expect(isFullWeeks(86_400)).toBe(false);
    expect(isFullWeeks(8 * 86_400)).toBe(false); // H-38: 8 Tage statt einer Woche
    expect(isFullWeeks(WEEK_S - 2)).toBe(false);
    expect(isFullWeeks(Number.NaN)).toBe(false);
  });
});
