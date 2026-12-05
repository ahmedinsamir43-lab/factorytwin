import { describe, expect, it } from 'vitest';
import { localizeCallOffSource } from './call-off-format';

describe('localizeCallOffSource', () => {
  it('zeigt das Abrufdatum im lokalen Format', () => {
    expect(localizeCallOffSource('LAB-1 · LIEF-4711 · 2026-12-04', 'de')).toBe(
      'LAB-1 · LIEF-4711 · 04.12.2026',
    );
    expect(localizeCallOffSource('LAB-1 · LIEF-4711 · 2026-12-04', 'en')).toBe(
      'LAB-1 · LIEF-4711 · 04/12/2026',
    );
  });

  it('lässt Abruf- und Lieferantennummern sowie ungültige Daten unverändert', () => {
    expect(localizeCallOffSource('LAB-2026-12-04 · LIEF-1 · 2026-12-04', 'de')).toBe(
      'LAB-2026-12-04 · LIEF-1 · 04.12.2026',
    );
    expect(localizeCallOffSource('LAB-1 · 1234-56-78', 'de')).toBe('LAB-1 · 1234-56-78');
    expect(localizeCallOffSource('2026-12-04', 'de')).toBe('2026-12-04');
    expect(localizeCallOffSource('', 'de')).toBe('');
  });
});
