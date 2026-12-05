import { describe, expect, it } from 'vitest';
import { initialThemePref } from '../store/ui-store';
import { applyTheme, resolveTheme } from './theme';

describe('Farbschema (US-310)', () => {
  it('System folgt prefers-color-scheme, explizite Wahl hat Vorrang', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('gespeicherte Wahl wird gelesen; Unbekanntes und Speicherfehler ergeben System', () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(initialThemePref(store('dark'))).toBe('dark');
    expect(initialThemePref(store('light'))).toBe('light');
    expect(initialThemePref(store('violett'))).toBe('system');
    expect(initialThemePref(store(null))).toBe('system');
    expect(initialThemePref(undefined)).toBe('system');
    expect(
      initialThemePref({
        getItem: () => {
          throw new Error('SecurityError');
        },
      }),
    ).toBe('system');
  });

  it('setzt data-theme und color-scheme am Wurzelelement', () => {
    const el = { dataset: {} as Record<string, string>, style: { colorScheme: '' } };
    applyTheme(el as unknown as HTMLElement, 'dark');
    expect(el.dataset.theme).toBe('dark');
    expect(el.style.colorScheme).toBe('dark');
    applyTheme(el as unknown as HTMLElement, 'light');
    expect(el.dataset.theme).toBe('light');
  });
});
