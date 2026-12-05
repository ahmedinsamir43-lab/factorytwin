import { describe, expect, it } from 'vitest';
import demoJson from '../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../domain/schema/scenario';
import { formatCallOffTime, localizeCallOffSource } from './call-off-format';

describe('localizeCallOffSource', () => {
  it('zeigt das Abrufdatum im lokalen Format', () => {
    expect(localizeCallOffSource('LAB-1 · LIEF-4711 · 2026-12-04', 'de')).toBe(
      'LAB-1 · LIEF-4711 · vom 04.12.2026',
    );
    // Englisch mit ausgeschriebenem Monat (eindeutig auch für US-Lesart)
    expect(localizeCallOffSource('LAB-1 · LIEF-4711 · 2026-12-04', 'en')).toMatch(
      /^LAB-1 · LIEF-4711 · dated 4 Dec\.? 2026$/,
    );
  });

  it('lässt Abruf- und Lieferantennummern sowie ungültige Daten unverändert', () => {
    expect(localizeCallOffSource('LAB-2026-12-04 · LIEF-1 · 2026-12-04', 'de')).toBe(
      'LAB-2026-12-04 · LIEF-1 · vom 04.12.2026',
    );
    expect(localizeCallOffSource('LAB-1 · 1234-56-78', 'de')).toBe('LAB-1 · 1234-56-78');
    expect(localizeCallOffSource('2026-12-04', 'de')).toBe('2026-12-04');
    expect(localizeCallOffSource('', 'de')).toBe('');
  });
});

describe('formatCallOffTime', () => {
  const demo = scenarioSchema.parse(demoJson);
  it('rechnet Simulationszeit über Bezugsmontag und Kalenderbeginn in Datum und Uhrzeit um', () => {
    // Demo: Kalenderbeginn Mo 06:00; t = 1 d + 7,5 h → Di 13:30
    const s = formatCallOffTime('2026-12-07', 86_400 + 7.5 * 3600, demo.calendar, 'de');
    expect(s).toContain('08.12.2026');
    expect(s).toContain('13:30');
    const en = formatCallOffTime('2026-12-07', 0, demo.calendar, 'en');
    expect(en).toMatch(/7 Dec/);
    expect(en).toContain('06:00');
    expect(formatCallOffTime('kein Datum', 0, demo.calendar, 'de')).toBe('–');
  });
});
