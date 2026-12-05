import type { CsvDelimiter } from './csv';

/** Eine Datenzeile mit der Zeilennummer in der Datei (1-basiert, Beginn des Datensatzes). */
export interface CsvRow {
  readonly line: number;
  readonly cells: readonly string[];
}

export interface CsvTable {
  readonly delimiter: CsvDelimiter;
  readonly header: readonly string[];
  readonly rows: readonly CsvRow[];
  /** Zeile, in der ein nicht geschlossenes Anführungszeichen beginnt (Rest der Datei verschluckt). */
  readonly unclosedQuoteLine?: number;
}

/**
 * Trennzeichen aus der Kopfzeile erkennen: das häufigste von „;“, Tabulator und „,“ außerhalb
 * von Anführungszeichen. Bei Gleichstand gewinnt „;“ (deutsche Tabellenkalkulation).
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const first =
    text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .find((l) => l.trim() && !l.startsWith('#')) ?? '';
  const count = (d: string) => {
    let n = 0;
    let quoted = false;
    for (const ch of first) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === d) n++;
    }
    return n;
  };
  const candidates: CsvDelimiter[] = [';', '\t', ','];
  return candidates.reduce((best, d) => (count(d) > count(best) ? d : best), ';');
}

/**
 * Liest CSV nach RFC 4180 (Felder in Anführungszeichen dürfen Trennzeichen, verdoppelte
 * Anführungszeichen und Zeilenumbrüche enthalten). Ein UTF-8-BOM, Kommentarzeilen mit „#“ am
 * Zeilenanfang (wie im CSV-Export, A-67) und leere Zeilen werden übersprungen. Die erste
 * verbleibende Zeile ist die Kopfzeile.
 */
export function readCsv(text: string, delimiter: CsvDelimiter = detectDelimiter(text)): CsvTable {
  const src = text.replace(/^\uFEFF/, '');
  const records: CsvRow[] = [];
  let cells: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  let atRecordStart = true;
  let comment = false;
  let quoteLine = 0;
  const endField = () => {
    cells.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    if (!comment && cells.some((c) => c.trim() !== '')) records.push({ line: start, cells });
    cells = [];
    comment = false;
    atRecordStart = true;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] ?? '';
    if (atRecordStart) {
      start = line;
      atRecordStart = false;
      comment = ch === '#';
    }
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
      quoteLine = line;
    } else if (ch === delimiter) endField();
    else if (ch === '\r' && src[i + 1] === '\n') continue;
    else if (ch === '\n' || ch === '\r') {
      endRecord();
      line++;
    } else field += ch;
  }
  const open = quoted;
  if (!atRecordStart || field !== '' || cells.length > 0) endRecord();
  const [head, ...rows] = records;
  const header = (head?.cells ?? []).map((h) => h.trim());
  return open
    ? { delimiter, header, rows, unclosedQuoteLine: quoteLine }
    : { delimiter, header, rows };
}
