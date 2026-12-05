import { describe, expect, it } from 'vitest';
import { localizeCallOffSource } from './call-off-format';

describe('localizeCallOffSource', () => {
  it('zeigt ISO-Daten im lokalen Format', () => {
    expect(localizeCallOffSource('LAB-1 · LIEF-4711 · 2026-12-04', 'de')).toBe(
      'LAB-1 · LIEF-4711 · 04.12.2026',
    );
    expect(localizeCallOffSource('LAB-1 · 2026-12-04', 'en')).toBe('LAB-1 · 04/12/2026');
    expect(localizeCallOffSource('LAB-1', 'de')).toBe('LAB-1');
  });
});
