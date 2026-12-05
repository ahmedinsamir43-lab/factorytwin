import { describe, expect, it } from 'vitest';
import { messageKeys } from '../i18n';
import { TOUR_STEPS, stepAfter } from './tour';

describe('Geführte Einführung (US-406)', () => {
  it('fünf Schritte entlang des Demo-Drehbuchs, alle Texte in DE und EN', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(['layout', 'run', 'mission', 'analysis', 'flow']);
    for (const locale of ['de', 'en'] as const) {
      const keys = new Set(messageKeys(locale));
      for (const s of TOUR_STEPS) {
        expect(keys.has(s.title)).toBe(true);
        expect(keys.has(s.text)).toBe(true);
        if (s.action) expect(keys.has(s.action.label)).toBe(true);
      }
    }
  });

  it('Navigation: Zurück bleibt am Anfang, Weiter endet nach dem letzten Schritt', () => {
    expect(stepAfter(0, -1)).toBe(0);
    expect(stepAfter(0, 1)).toBe(1);
    expect(stepAfter(TOUR_STEPS.length - 1, 1)).toBeUndefined();
  });

  it('jeder Schritt hebt einen Bereich hervor, den die Oberfläche bereitstellt', () => {
    const selectors = TOUR_STEPS.map((s) => s.target);
    expect(selectors).toEqual([
      '.stage',
      '.app-footer',
      '.mission',
      '#tab-analysis',
      '.traffic-panel',
    ]);
  });
});
