import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../domain/schema/scenario';
import { detectDelimiter, readCsv } from './csv-read';
import {
  applyRecords,
  autoMapping,
  decodeText,
  importImpact,
  importTemplate,
  parseRecords,
  readTable,
} from './master-data';

const demo = (): Scenario =>
  scenarioSchema.parse(
    JSON.parse(
      readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
    ),
  );

describe('CSV lesen (US-404)', () => {
  it('RFC 4180: Anführungszeichen, Trennzeichen und Zeilenumbruch im Feld, BOM, Kommentare', () => {
    const text =
      '\uFEFF# Export FactoryTwin\nA;B;C\n1;"x;y";"Zeile\nzwei"\n\n2;"sagt ""ja""";3\r\n';
    const t = readCsv(text);
    expect(t.delimiter).toBe(';');
    expect(t.header).toEqual(['A', 'B', 'C']);
    expect(t.rows).toEqual([
      { line: 3, cells: ['1', 'x;y', 'Zeile\nzwei'] },
      { line: 6, cells: ['2', 'sagt "ja"', '3'] },
    ]);
  });

  it('Trennzeichen aus der Kopfzeile erkennen', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('"a;x",b,c')).toBe(',');
    expect(detectDelimiter('nur')).toBe(';');
  });
});

describe('Teilestamm importieren (US-404)', () => {
  const csv = [
    'Sachnummer;Bezeichnung;Ladungsträger;Füllmenge;variantenabhängig',
    '81-9001;Halter Kombiinstrument;KLT-4147;24;nein',
    '81-9002;Zierblende;VDA-KLT 6147;12;ja',
    '81-9003;;KLT-9999;0;vielleicht',
    '81-9001;Halter doppelt;KLT-4147;24;nein',
  ].join('\n');

  it('Spalten aus der Kopfzeile zuordnen, Bezeichnung des Ladungsträgers auf ID abbilden', () => {
    const table = readCsv(csv);
    const mapping = autoMapping('parts', table.header);
    expect(mapping).toEqual({
      partNo: 0,
      description: 1,
      containerTypeId: 2,
      qtyPerContainer: 3,
      variantSpecific: 4,
    });
    const r = parseRecords('parts', table, mapping, demo());
    expect(r.records).toEqual([
      {
        partNo: '81-9001',
        description: 'Halter Kombiinstrument',
        containerTypeId: 'KLT-4147',
        qtyPerContainer: 24,
        variantSpecific: false,
      },
      {
        partNo: '81-9002',
        description: 'Zierblende',
        containerTypeId: 'KLT-6147',
        qtyPerContainer: 12,
        variantSpecific: true,
      },
    ]);
  });

  it('Fehlerbericht mit Zeile, Feld und Ursache', () => {
    const table = readCsv(csv);
    const r = parseRecords('parts', table, autoMapping('parts', table.header), demo());
    const at = (line: number) => r.errors.filter((e) => e.line === line).map((e) => e.field);
    expect(at(4).sort()).toEqual(['description', 'qtyPerContainer', 'variantSpecific'].sort());
    expect(r.errors.find((e) => e.line === 5)).toMatchObject({
      field: 'partNo',
      code: 'duplicate',
      value: '2',
    });
    expect(r.errors.find((e) => e.line === 4 && e.field === 'variantSpecific')).toMatchObject({
      code: 'notBool',
      value: 'vielleicht',
    });
  });

  it('nicht zugeordnete Spalte wird gemeldet, ohne Zeilen zu lesen', () => {
    const table = readCsv('Sachnummer;Bezeichnung\nA;B');
    const r = parseRecords('parts', table, autoMapping('parts', table.header), demo());
    expect(r.records).toEqual([]);
    expect(r.errors.map((e) => e.field)).toEqual([
      'containerTypeId',
      'qtyPerContainer',
      'variantSpecific',
    ]);
    expect(r.errors.every((e) => e.line === 0)).toBe(true);
  });

  it('Ergänzen behält den Teilestamm, Ersetzen prüft Bezüge aus Stückliste und Versorgung', () => {
    const s = demo();
    const table = readCsv(csv.split('\n').slice(0, 3).join('\n'));
    const r = parseRecords('parts', table, autoMapping('parts', table.header), s);
    const merged = applyRecords(s, 'parts', r.records, 'merge');
    expect(merged.ok).toBe(true);
    if (merged.ok) expect(merged.scenario.parts).toHaveLength(s.parts.length + 2);
    const replaced = applyRecords(s, 'parts', r.records, 'replace');
    expect(replaced.ok).toBe(false);
    if (!replaced.ok)
      expect(replaced.issues.some((i) => i.message.includes('unbekannte Sachnummer'))).toBe(true);
  });
});

describe('Bedarfe importieren (US-404)', () => {
  it('Variante und Station über Bezeichnung, Platzhalter * für alle Varianten', () => {
    const s = demo();
    const table = readCsv(
      [
        'Variante,Station,Sachnummer,Menge_je_Einheit',
        'LL Basis,ST-050,81-6001,2',
        '*,Elektrische Prüfung und Sichtkontrolle,07-0812,1',
        'V-XX,ST-010,81-1001-L,1',
        'V-LL-B,ST-010,99-0000,1',
      ].join('\n'),
    );
    expect(table.delimiter).toBe(',');
    const r = parseRecords('bom', table, autoMapping('bom', table.header), s);
    expect(r.records).toEqual([
      { productVariantId: 'V-LL-B', stationId: 'ST-050', partNo: '81-6001', qtyPerUnit: 2 },
      { productVariantId: '*', stationId: 'ST-070', partNo: '07-0812', qtyPerUnit: 1 },
    ]);
    expect(r.errors.map((e) => [e.line, e.field])).toEqual([
      [4, 'productVariantId'],
      [5, 'partNo'],
    ]);
    const next = applyRecords(s, 'bom', r.records, 'merge');
    expect(next.ok).toBe(true);
    if (next.ok) {
      const line = next.scenario.bom.find(
        (b) =>
          b.productVariantId === 'V-LL-B' && b.stationId === 'ST-050' && b.partNo === '81-6001',
      );
      expect(line?.qtyPerUnit).toBe(2);
    }
  });

  it('JSON: Feld von Objekten mit Schlüsseln des Schemas', () => {
    const s = demo();
    const table = readTable(
      JSON.stringify([
        { productVariantId: 'V-LL-K', stationId: 'ST-020', partNo: '81-3001', qtyPerUnit: 1 },
      ]),
      'bedarfe.json',
    );
    if ('error' in table) throw new Error(table.error);
    const r = parseRecords('bom', table, autoMapping('bom', table.header), s);
    expect(r.errors).toEqual([]);
    expect(r.records).toHaveLength(1);
    expect(readTable('{kaputt', 'x.json')).toHaveProperty('error');
    expect(readTable('[1,2]', 'x.json')).toHaveProperty('error');
  });
});

describe('Importvorlage (US-404)', () => {
  it('Vorlage wird ohne Fehler eingelesen und zugeordnet', () => {
    for (const kind of ['parts', 'bom'] as const) {
      const table = readCsv(importTemplate(kind));
      const mapping = autoMapping(kind, table.header);
      expect(Object.keys(mapping)).toHaveLength(table.header.length);
    }
    const t = readCsv(importTemplate('parts'));
    const r = parseRecords('parts', t, autoMapping('parts', t.header), demo());
    expect(r.errors).toEqual([]);
  });
});

describe('Zeichenkodierung (US-404)', () => {
  it('UTF-8 bleibt, Windows-1252 aus Excel wird erkannt', () => {
    const header = 'Sachnummer;Ladungsträger;Füllmenge';
    const utf8 = new TextEncoder().encode(header).buffer;
    expect(decodeText(utf8)).toEqual({ text: header, encoding: 'utf-8' });
    // „ä“ = 0xE4 und „ü“ = 0xFC in Windows-1252
    const ansi = Uint8Array.from(
      Array.from({ length: header.length }, (_, i) => header.charCodeAt(i)),
    ).buffer;
    expect(decodeText(ansi)).toEqual({ text: header, encoding: 'windows-1252' });
  });
});

describe('Wirkung der Übernahme (UI-Review US-404 M2/M3)', () => {
  it('zählt neue, geänderte, unveränderte und beim Ersetzen entfallende Datensätze', () => {
    const s = demo();
    const [a, b] = s.parts;
    if (!a || !b) throw new Error('Demo ohne Teile');
    // Feldreihenfolge vertauscht: gilt dennoch als unverändert
    const same = Object.fromEntries(Object.entries(a).reverse()) as typeof a;
    const changed = { ...b, description: `${b.description} (neu)` };
    const added = { ...a, partNo: '99-0001' };
    const impact = importImpact(s, 'parts', [same, changed, added]);
    expect(impact).toEqual({
      added: 1,
      changed: 1,
      unchanged: 1,
      removed: s.parts.length - 2,
    });
  });
});

describe('Offene Anführungszeichen (UI-Review US-404 N5)', () => {
  it('meldet die Zeile statt den Rest der Datei in eine Zelle zu übernehmen', () => {
    const text = 'Sachnummer;Bezeichnung\n81-9001;Halter\n81-9002;"Blende;x\n81-9003;Clip\n';
    expect(readTable(text, 'teile.csv')).toEqual({ error: 'csvQuote', detail: '3' });
  });

  it('akzeptiert geschlossene Anführungszeichen über Zeilenumbrüche', () => {
    const text = 'Sachnummer;Bezeichnung\n81-9002;"Blende\nzweizeilig"\n';
    const table = readTable(text, 'teile.csv');
    expect('error' in table).toBe(false);
  });
});
