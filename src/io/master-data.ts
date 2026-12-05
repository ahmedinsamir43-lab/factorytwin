import { z } from 'zod';
import type { Scenario } from '../domain/schema/scenario';
import { readCsv, type CsvTable } from './csv-read';
import { validateScenario, type ValidationIssue } from './scenario-json';

/**
 * Import von Teilestamm und Bedarfen (US-404, A-76). Formate nach `docs/datenmodell.md`,
 * Abschn. 5: Teilestamm `Sachnummer;Bezeichnung;Ladungsträger;Füllmenge;variantenabhängig`,
 * Stückliste/Bedarfe `Variante;Station;Sachnummer;Menge_je_Einheit`. Spalten werden über die
 * Kopfzeile zugeordnet und sind im Dialog änderbar. Jede Zeile wird mit Zod geprüft; der
 * Fehlerbericht nennt Zeile, Feld und Ursache.
 */

export type ImportKind = 'parts' | 'bom';
export type ImportMode = 'merge' | 'replace';

export const IMPORT_FIELDS = {
  parts: ['partNo', 'description', 'containerTypeId', 'qtyPerContainer', 'variantSpecific'],
  bom: ['productVariantId', 'stationId', 'partNo', 'qtyPerUnit'],
} as const;

export type ImportField = (typeof IMPORT_FIELDS)[ImportKind][number];

/** Spaltenzuordnung: Feld → Spaltenindex (undefined = nicht zugeordnet). */
export type ColumnMapping = Partial<Record<ImportField, number>>;

/** Erkannte Spaltennamen je Feld (Vergleich ohne Groß-/Kleinschreibung, Leer- und Sonderzeichen). */
const SYNONYMS: Readonly<Record<ImportField, readonly string[]>> = {
  partNo: ['sachnummer', 'teilenummer', 'partno', 'partnumber', 'snr', 'materialnummer'],
  description: ['bezeichnung', 'benennung', 'description', 'name'],
  containerTypeId: [
    'ladungsträger',
    'ladungstraeger',
    'behälter',
    'behaelter',
    'containertypeid',
    'container',
    'lt',
  ],
  qtyPerContainer: [
    'füllmenge',
    'fuellmenge',
    'qtypercontainer',
    'quantitypercontainer',
    'stückjelt',
    'stkjelt',
  ],
  variantSpecific: ['variantenabhängig', 'variantenabhaengig', 'variantspecific'],
  productVariantId: ['variante', 'productvariantid', 'productvariant', 'variantid'],
  // „Verbauort“ ist im Modell das Linienregal, nicht die Station (Logistik-Review US-404)
  stationId: ['station', 'stationid', 'arbeitsplatz', 'takt'],
  qtyPerUnit: ['mengejeeinheit', 'menge', 'qtyperunit', 'quantityperunit', 'bedarf'],
};

const norm = (s: string) => s.toLowerCase().replace(/[\s_\-./]/g, '');

/** Zuordnung aus der Kopfzeile; jede Spalte höchstens einem Feld. */
export function autoMapping(kind: ImportKind, header: readonly string[]): ColumnMapping {
  const taken = new Set<number>();
  const out: ColumnMapping = {};
  for (const f of IMPORT_FIELDS[kind]) {
    const names = SYNONYMS[f];
    const i = header.findIndex((h, j) => !taken.has(j) && names.includes(norm(h)));
    if (i >= 0) {
      out[f] = i;
      taken.add(i);
    }
  }
  return out;
}

/** Fehlerart; die Oberfläche übersetzt sie mit `import.err.<code>` (UI-Review US-404 H3). */
export type RowErrorCode =
  | 'unmapped'
  | 'empty'
  | 'notInt'
  | 'notPositive'
  | 'notBool'
  | 'unknownContainer'
  | 'unknownVariant'
  | 'unknownStation'
  | 'notInParts'
  | 'duplicate';

export interface RowError {
  /** Zeilennummer in der Datei (CSV) bzw. Position im Feld (JSON, 1-basiert); 0 = Datei. */
  readonly line: number;
  readonly field: ImportField | undefined;
  readonly code: RowErrorCode;
  /** Eingelesener Wert bzw. Zeile des ersten Vorkommens (`duplicate`). */
  readonly value: string;
}

// Zod-Meldungen sind hier Fehlercodes (RowErrorCode)
const intText = z
  .string()
  .trim()
  .regex(/^\d+$/, 'notInt')
  .transform(Number)
  .pipe(z.number().int().positive('notPositive'));
const text = z.string().trim().min(1, 'empty');
const TRUE = ['ja', 'j', 'x', 'true', 'wahr', '1', 'yes', 'y'];
const FALSE = ['nein', 'n', '', 'false', 'falsch', '0', 'no', '-'];
const bool = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => TRUE.includes(v) || FALSE.includes(v), 'notBool')
  .transform((v) => TRUE.includes(v));

const FIELD_SCHEMA: Readonly<Record<ImportField, z.ZodType>> = {
  partNo: text,
  description: text,
  containerTypeId: text,
  qtyPerContainer: intText,
  variantSpecific: bool,
  productVariantId: text,
  stationId: text,
  qtyPerUnit: intText,
};

export type PartRecord = Scenario['parts'][number];
export type BomRecord = Scenario['bom'][number];

export interface ImportResult<R> {
  readonly records: readonly R[];
  readonly errors: readonly RowError[];
}

/** Datensätze als Tabelle: CSV direkt, JSON als Feld von Objekten (Schlüssel = Kopfzeile). */
export function readTable(
  text: string,
  fileName: string,
): CsvTable | { error: 'jsonSyntax' | 'jsonShape' | 'csvQuote'; detail?: string } {
  const json = /\.json$/i.test(fileName) || /^\s*[[{]/.test(text);
  if (!json) {
    const table = readCsv(text);
    // Ein offenes Anführungszeichen verschluckt den Rest der Datei: nicht still übernehmen (N5)
    if (table.unclosedQuoteLine !== undefined)
      return { error: 'csvQuote', detail: String(table.unclosedQuoteLine) };
    return table;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { error: 'jsonSyntax', detail: e instanceof Error ? e.message : String(e) };
  }
  const list: unknown = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (Object.values(data).find(Array.isArray) ?? [])
      : [];
  if (!Array.isArray(list) || list.some((x) => !x || typeof x !== 'object' || Array.isArray(x)))
    return { error: 'jsonShape' };
  const objects = list as Record<string, unknown>[];
  const header = [...new Set(objects.flatMap((o) => Object.keys(o)))];
  return {
    delimiter: ';',
    header,
    rows: objects.map((o, i) => ({
      line: i + 1,
      cells: header.map((h) => {
        const v = o[h];
        if (typeof v === 'string') return v;
        if (typeof v === 'number' || typeof v === 'boolean') return String(v);
        return v === undefined || v === null ? '' : JSON.stringify(v);
      }),
    })),
  };
}

/**
 * Prüft und wandelt die Zeilen einer Tabelle. Bezüge (Ladungsträger, Variante, Station) dürfen
 * über ID oder Bezeichnung angegeben werden und werden auf die ID abgebildet. Sachnummern der
 * Stückliste müssen im Teilestamm des Szenarios stehen.
 */
export function parseRecords(
  kind: ImportKind,
  table: CsvTable,
  mapping: ColumnMapping,
  scenario: Scenario,
): ImportResult<PartRecord | BomRecord> {
  const errors: RowError[] = [];
  const parsed: { rec: PartRecord | BomRecord; line: number }[] = [];
  const fields = IMPORT_FIELDS[kind];
  for (const f of fields)
    if (mapping[f] === undefined) errors.push({ line: 0, field: f, code: 'unmapped', value: '' });
  if (errors.length > 0) return { records: [], errors };

  const byIdOrName = <T extends { id: string }>(list: readonly T[], name: (x: T) => string) => {
    const m = new Map<string, string>();
    for (const x of list) {
      m.set(norm(name(x)), x.id);
      m.set(norm(x.id), x.id);
    }
    return m;
  };
  const containers = byIdOrName(scenario.catalog.containerTypes, (c) => c.designation);
  const variants = byIdOrName(scenario.products, (p) => p.name);
  const stations = byIdOrName(
    scenario.lines.flatMap((l) => l.stations),
    (s) => s.name,
  );
  const parts = new Set(scenario.parts.map((p) => p.partNo));

  for (const row of table.rows) {
    const values: Record<string, unknown> = {};
    let ok = true;
    for (const f of fields) {
      const raw = row.cells[mapping[f] ?? -1] ?? '';
      const r = FIELD_SCHEMA[f].safeParse(raw);
      if (!r.success) {
        ok = false;
        errors.push({
          line: row.line,
          field: f,
          code: (r.error.issues[0]?.message ?? 'empty') as RowErrorCode,
          value: raw,
        });
      } else values[f] = r.data;
    }
    if (!ok) continue;
    const before = errors.length;
    const ref = (
      f: ImportField,
      map: Map<string, string>,
      code: RowErrorCode,
      wildcard = false,
    ) => {
      const v = String(values[f]);
      if (wildcard && v === '*') return v;
      const id = map.get(norm(v));
      if (id === undefined) errors.push({ line: row.line, field: f, code, value: v });
      return id ?? v;
    };
    if (kind === 'parts') {
      const rec: PartRecord = {
        partNo: String(values.partNo),
        description: String(values.description),
        containerTypeId: ref('containerTypeId', containers, 'unknownContainer'),
        qtyPerContainer: Number(values.qtyPerContainer),
        variantSpecific: Boolean(values.variantSpecific),
      };
      if (errors.length === before) parsed.push({ rec, line: row.line });
    } else {
      const partNo = String(values.partNo);
      if (!parts.has(partNo)) {
        errors.push({ line: row.line, field: 'partNo', code: 'notInParts', value: partNo });
      }
      const rec: BomRecord = {
        productVariantId: ref('productVariantId', variants, 'unknownVariant', true),
        stationId: ref('stationId', stations, 'unknownStation'),
        partNo,
        qtyPerUnit: Number(values.qtyPerUnit),
      };
      if (errors.length === before) parsed.push({ rec, line: row.line });
    }
  }
  // Doppelte Schlüssel innerhalb der Datei
  const keyOf = (r: PartRecord | BomRecord) =>
    'description' in r ? r.partNo : `${r.productVariantId}|${r.stationId}|${r.partNo}`;
  const seen = new Map<string, number>();
  const records: (PartRecord | BomRecord)[] = [];
  for (const { rec, line } of parsed) {
    const first = seen.get(keyOf(rec));
    if (first !== undefined)
      errors.push({
        line,
        field: kind === 'parts' ? 'partNo' : undefined,
        code: 'duplicate',
        value: String(first),
      });
    else {
      seen.set(keyOf(rec), line);
      records.push(rec);
    }
  }
  return { records, errors: errors.sort((a, b) => a.line - b.line) };
}

/**
 * Übernimmt geprüfte Datensätze: „merge“ ersetzt Einträge mit gleichem Schlüssel und ergänzt
 * neue, „replace“ ersetzt Teilestamm bzw. Stückliste vollständig. Das Ergebnis wird gegen das
 * Szenarioschema geprüft (z. B. Regelkreise auf entfernte Sachnummern).
 */
const bomKey = (b: BomRecord) => `${b.productVariantId}|${b.stationId}|${b.partNo}`;

/** Wirkung einer Übernahme auf den Bestand der Stammdaten (UI-Review US-404 M2/M3). */
export interface ImportImpact {
  /** Datensätze mit neuem Schlüssel. */
  readonly added: number;
  /** Vorhandene Schlüssel mit abweichendem Inhalt; werden überschrieben. */
  readonly changed: number;
  /** Vorhandene Schlüssel mit gleichem Inhalt. */
  readonly unchanged: number;
  /** Beim Ersetzen entfallende vorhandene Datensätze (Schlüssel nicht in der Datei). */
  readonly removed: number;
}

export function importImpact(
  scenario: Scenario,
  kind: ImportKind,
  records: readonly (PartRecord | BomRecord)[],
): ImportImpact {
  // Inhaltsvergleich unabhängig von der Feldreihenfolge; die Übernahme ersetzt den Datensatz ganz
  const canon = (o: object) =>
    JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))));
  const existing = new Map<string, string>(
    kind === 'parts'
      ? scenario.parts.map((p) => [p.partNo, canon(p)] as const)
      : scenario.bom.map((b) => [bomKey(b), canon(b)] as const),
  );
  const keys = new Set<string>();
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  for (const r of records) {
    const key = kind === 'parts' ? (r as PartRecord).partNo : bomKey(r as BomRecord);
    keys.add(key);
    const old = existing.get(key);
    if (old === undefined) added++;
    else if (old === canon(r)) unchanged++;
    else changed++;
  }
  const removed = [...existing.keys()].filter((k) => !keys.has(k)).length;
  return { added, changed, unchanged, removed };
}

export function applyRecords(
  scenario: Scenario,
  kind: ImportKind,
  records: readonly (PartRecord | BomRecord)[],
  mode: ImportMode,
): { ok: true; scenario: Scenario } | { ok: false; issues: ValidationIssue[] } {
  const next = structuredClone(scenario);
  if (kind === 'parts') {
    const incoming = records as readonly PartRecord[];
    if (mode === 'replace') next.parts = [...incoming];
    else {
      const map = new Map(next.parts.map((p) => [p.partNo, p] as const));
      for (const r of incoming) map.set(r.partNo, r);
      next.parts = [...map.values()];
    }
  } else {
    const incoming = records as readonly BomRecord[];
    const key = bomKey;
    if (mode === 'replace') next.bom = [...incoming];
    else {
      const map = new Map(next.bom.map((b) => [key(b), b] as const));
      for (const r of incoming) map.set(key(r), r);
      next.bom = [...map.values()];
    }
  }
  return validateScenario(next);
}

/** Vorlage mit deutscher Kopfzeile und einer Beispielzeile (Semikolon, UTF-8 mit BOM). */
export function importTemplate(kind: ImportKind): string {
  const rows =
    kind === 'parts'
      ? [
          ['Sachnummer', 'Bezeichnung', 'Ladungsträger', 'Füllmenge', 'variantenabhängig'],
          ['81-9001', 'Halter Kombiinstrument', 'KLT-4147', '24', 'nein'],
        ]
      : [
          ['Variante', 'Station', 'Sachnummer', 'Menge_je_Einheit'],
          ['*', 'ST-010', '81-9001', '1'],
        ];
  return `\uFEFF${rows.map((r) => r.join(';')).join('\r\n')}\r\n`;
}

/**
 * Text einer Datei: UTF-8 (mit oder ohne BOM), sonst Windows-1252, wie es deutsches Excel als
 * „CSV (Trennzeichen-getrennt)“ speichert (UI-Review US-404 H4).
 */
export function decodeText(bytes: ArrayBuffer): {
  text: string;
  encoding: 'utf-8' | 'windows-1252';
} {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}
