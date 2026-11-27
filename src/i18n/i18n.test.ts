import { describe, expect, it } from 'vitest';
import { messageKeys, translate } from './index';

describe('i18n', () => {
  it('Deutsch und Englisch enthalten dieselben Schlüssel', () => {
    expect(messageKeys('en')).toEqual(messageKeys('de'));
  });

  it('kein Text ist leer', () => {
    for (const locale of ['de', 'en'] as const) {
      for (const key of messageKeys(locale)) {
        expect(translate(locale, key as Parameters<typeof translate>[1]).trim()).not.toBe('');
      }
    }
  });
});
