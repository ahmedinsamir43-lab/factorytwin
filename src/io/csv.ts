/** Feldtrennzeichen der CSV-Ausgabe (US-306). */
export type CsvDelimiter = ';' | ',' | '\t';
/** Dezimalzeichen der Zahlen in der CSV-Ausgabe (US-306). */
export type CsvDecimal = ',' | '.';

export interface CsvFormat {
  readonly delimiter: CsvDelimiter;
  readonly decimal: CsvDecimal;
}

export const CSV_DELIMITERS: readonly CsvDelimiter[] = [';', ',', '\t'];
export const CSV_DECIMALS: readonly CsvDecimal[] = [',', '.'];

/** Voreinstellung je Sprache: deutsche Tabellenkalkulation erwartet „;“ und „,“. */
export function defaultCsvFormat(locale: 'de' | 'en'): CsvFormat {
  return locale === 'de' ? { delimiter: ';', decimal: ',' } : { delimiter: ',', decimal: '.' };
}

/**
 * Gleiches Trennzeichen und Dezimalzeichen verhindern (UI-Review US-306 M3): Die jeweils andere
 * Wahl wird angepasst; Rückgabe, ob angepasst wurde.
 */
export function resolveCsvFormat(
  next: CsvFormat,
  changed: 'delimiter' | 'decimal',
): { format: CsvFormat; adjusted: boolean } {
  if (next.delimiter !== next.decimal) return { format: next, adjusted: false };
  return changed === 'delimiter'
    ? { format: { ...next, decimal: '.' }, adjusted: true }
    : { format: { ...next, delimiter: ';' }, adjusted: true };
}

/** Signifikante Stellen der Zahlenausgabe; entfernt Gleitkommarauschen wie 0,30000000000000004. */
const SIGNIFICANT = 12;

/**
 * Zahl ohne Tausendertrennung mit gewähltem Dezimalzeichen; nicht definierte oder nicht endliche
 * Werte werden als leeres Feld ausgegeben (A-67).
 */
export function csvNumber(value: number | undefined, decimal: CsvDecimal): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  const v = Number(value.toPrecision(SIGNIFICANT));
  const s = String(Object.is(v, -0) ? 0 : v);
  return decimal === '.' ? s : s.replace('.', ',');
}

/** Zeichen, mit denen eine Tabellenkalkulation ein Feld als Formel deuten könnte (CSV-Injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Textfeld nach RFC 4180: in Anführungszeichen, wenn es Trennzeichen, Anführungszeichen oder
 * Zeilenumbrüche enthält. Text, der wie eine Formel beginnt, erhält ein vorangestelltes
 * Hochkomma, damit er nicht ausgeführt wird.
 */
export function csvText(value: string, delimiter: CsvDelimiter): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return needsQuotes(safe, delimiter) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function needsQuotes(s: string, delimiter: CsvDelimiter): boolean {
  return s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r');
}

/** Zelle: Text oder Zahl; Zahlen werden nur gequotet, wenn das Dezimalzeichen dem Trennzeichen gleicht. */
export type CsvCell = string | number | undefined;

function cell(v: CsvCell, f: CsvFormat): string {
  if (typeof v === 'string') return csvText(v, f.delimiter);
  const s = csvNumber(v, f.decimal);
  return needsQuotes(s, f.delimiter) ? `"${s}"` : s;
}

/** Byte-Order-Mark für UTF-8. */
const BOM = '\uFEFF';

export interface CsvDocument {
  /** Metadaten als Kommentarzeilen `# schlüssel;wert` vor der Tabelle. */
  readonly meta: readonly (readonly [string, CsvCell])[];
  readonly header: readonly string[];
  readonly rows: readonly (readonly CsvCell[])[];
}

/**
 * CSV mit Byte-Order-Mark (UTF-8, damit Tabellenkalkulationen Umlaute korrekt lesen) und CRLF als
 * Zeilenende (RFC 4180). Metadaten stehen als Kommentarzeilen mit `#` voran, die z. B. pandas mit
 * `comment='#'` und R mit `comment.char = '#'` überspringen.
 */
export function toCsv(doc: CsvDocument, f: CsvFormat): string {
  const line = (cells: readonly CsvCell[]) => cells.map((c) => cell(c, f)).join(f.delimiter);
  const lines = [
    ...doc.meta.map(([k, v]) => line([`# ${k}`, v])),
    line(doc.header),
    ...doc.rows.map(line),
  ];
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
