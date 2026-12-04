import { describe, expect, it } from 'vitest';
import { csvNumber, csvText, defaultCsvFormat, toCsv } from './csv';

describe('CSV-Ausgabe (US-306)', () => {
  it('formatiert Zahlen mit gewähltem Dezimalzeichen, ohne Tausendertrennung und Rauschen', () => {
    expect(csvNumber(1234.5, ',')).toBe('1234,5');
    expect(csvNumber(1234.5, '.')).toBe('1234.5');
    expect(csvNumber(0.1 + 0.2, '.')).toBe('0.3');
    expect(csvNumber(-0, ',')).toBe('0');
    expect(csvNumber(42, ',')).toBe('42');
  });

  it('gibt nicht definierte und nicht endliche Werte als leeres Feld aus', () => {
    expect(csvNumber(undefined, ',')).toBe('');
    expect(csvNumber(Number.NaN, ',')).toBe('');
    expect(csvNumber(Number.POSITIVE_INFINITY, '.')).toBe('');
  });

  it('quotet Text nach RFC 4180 und entschärft Formelanfänge', () => {
    expect(csvText('Linie 1', ';')).toBe('Linie 1');
    expect(csvText('a;b', ';')).toBe('"a;b"');
    expect(csvText('a;b', ',')).toBe('a;b');
    expect(csvText('sagt "hallo"', ';')).toBe('"sagt ""hallo"""');
    expect(csvText('zwei\nZeilen', ';')).toBe('"zwei\nZeilen"');
    expect(csvText('=SUMME(A1)', ';')).toBe("'=SUMME(A1)");
    expect(csvText('@cmd', ',')).toBe("'@cmd");
  });

  it('setzt BOM, Metadaten als Kommentarzeilen und CRLF', () => {
    const csv = toCsv(
      {
        meta: [['seed', 42]],
        header: ['key', 'value'],
        rows: [
          ['a', 1.5],
          ['b', undefined],
        ],
      },
      { delimiter: ';', decimal: ',' },
    );
    expect(csv).toBe('﻿# seed;42\r\nkey;value\r\na;1,5\r\nb;\r\n');
  });

  it('quotet Zahlen, wenn Dezimal- und Trennzeichen gleich sind', () => {
    const csv = toCsv(
      { meta: [], header: ['v'], rows: [[1.5], [2]] },
      { delimiter: ',', decimal: ',' },
    );
    expect(csv).toBe('﻿v\r\n"1,5"\r\n2\r\n');
  });

  it('wählt die Voreinstellung nach Sprache', () => {
    expect(defaultCsvFormat('de')).toEqual({ delimiter: ';', decimal: ',' });
    expect(defaultCsvFormat('en')).toEqual({ delimiter: ',', decimal: '.' });
  });
});

describe('Formatkonflikt (US-306 M3)', () => {
  it('passt bei gleichem Trenn- und Dezimalzeichen die jeweils andere Wahl an', async () => {
    const { resolveCsvFormat } = await import('./csv');
    expect(resolveCsvFormat({ delimiter: ',', decimal: ',' }, 'delimiter')).toEqual({
      format: { delimiter: ',', decimal: '.' },
      adjusted: true,
    });
    expect(resolveCsvFormat({ delimiter: ',', decimal: ',' }, 'decimal')).toEqual({
      format: { delimiter: ';', decimal: ',' },
      adjusted: true,
    });
    expect(resolveCsvFormat({ delimiter: ';', decimal: ',' }, 'decimal').adjusted).toBe(false);
  });
});
