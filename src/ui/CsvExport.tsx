import { useId, useState } from 'react';
import type { MessageKey } from '../i18n';
import type { Scenario } from '../domain/schema/scenario';
import {
  CSV_DECIMALS,
  CSV_DELIMITERS,
  defaultCsvFormat,
  resolveCsvFormat,
  toCsv,
  type CsvDecimal,
  type CsvDelimiter,
  type CsvDocument,
  type CsvFormat,
} from '../io/csv';
import { modelHash, scenarioHash } from '../io/scenario-hash';
import { useUiStore } from '../store/ui-store';
import { downloadText } from './download';
import type { ExportContext, KpiColumn } from './kpi-csv';
import { useT } from './useT';

export interface CsvAction {
  readonly id: string;
  readonly label: string;
  /** Dateiname; erhält den Kontext, damit der Modell-Hash darin stehen kann. */
  readonly fileName: (ctx: ExportContext) => string;
  readonly build: (ctx: ExportContext) => CsvDocument;
}

const DELIMITER_KEY: Record<CsvDelimiter, MessageKey> = {
  ';': 'csv.delimiter.semicolon',
  ',': 'csv.delimiter.comma',
  '\t': 'csv.delimiter.tab',
};
/** „davon“-Kennzahlen erhalten im Export eine eigenständige Bezeichnung (UI-Nachprüfung N6). */
const CSV_LABEL: Readonly<Partial<Record<string, MessageKey>>> = {
  stopMissingPartMin: 'csv.label.stopMissingPartMin',
  stopFailureMin: 'csv.label.stopFailureMin',
  stopOverrunMin: 'csv.label.stopOverrunMin',
};

const DECIMAL_KEY: Record<CsvDecimal, MessageKey> = {
  ',': 'csv.decimal.comma',
  '.': 'csv.decimal.point',
};

/**
 * Export der Kennzahlen als CSV (US-306) mit wählbarem Trennzeichen und Dezimalzeichen; die Datei
 * trägt Modell- und Szenario-Hash, Startwert und Replikationsanzahl als Metadaten (A-67).
 */
export function CsvExport({
  scenario,
  actions,
  note,
}: {
  scenario: Scenario;
  actions: readonly CsvAction[];
  /** Zusätzlicher Hinweis, z. B. bei veraltetem Ergebnis. */
  note?: string;
}) {
  const t = useT();
  const locale = useUiStore((s) => s.locale);
  const format = useUiStore((s) => s.csvFormat) ?? defaultCsvFormat(locale);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const id = useId();

  const setFormat = (next: CsvFormat, changed: 'delimiter' | 'decimal') => {
    const r = resolveCsvFormat(next, changed);
    useUiStore.getState().setCsvFormat(r.format);
    setStatus(r.adjusted ? { ok: true, text: t('csv.adjusted') } : undefined);
  };

  const run = async (a: CsvAction) => {
    if (busy) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const ctx: ExportContext = {
        scenario,
        all,
        modelHash: await modelHash(scenario),
        scenarioHash: await scenarioHash(scenario),
        exportedAt: new Date().toISOString(),
        label: (c: KpiColumn) =>
          c.def ? t(CSV_LABEL[c.key] ?? (`kpi.${c.key}` as MessageKey)) : '',
        unit: (c: KpiColumn) => t(`csv.unit.${c.unit}`),
      };
      const doc = a.build(ctx);
      const file = a.fileName(ctx);
      downloadText(file, toCsv(doc, format), 'text/csv;charset=utf-8');
      setStatus({ ok: true, text: t('csv.done', { file, n: doc.rows.length }) });
    } catch (e) {
      // crypto.subtle (SHA-256) gibt es nur in sicherer Umgebung (HTTPS, localhost; M6)
      const insecure = !(globalThis.crypto as Crypto | undefined)?.subtle;
      setStatus({
        ok: false,
        text: insecure
          ? t('csv.insecure')
          : t('csv.error', { message: e instanceof Error ? e.message : String(e) }),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="csv-export">
      <summary>
        <span aria-hidden="true">⤓ </span>
        {t('csv.title')}
      </summary>
      {note && <p className="warn-note small">{note}</p>}
      <div className="csv-fields">
        <label htmlFor={`${id}-delim`}>{t('csv.delimiter')}</label>
        <select
          id={`${id}-delim`}
          value={format.delimiter}
          onChange={(e) => {
            setFormat({ ...format, delimiter: e.target.value as CsvDelimiter }, 'delimiter');
          }}
        >
          {CSV_DELIMITERS.map((d) => (
            <option key={d} value={d}>
              {t(DELIMITER_KEY[d])}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-dec`}>{t('csv.decimal')}</label>
        <select
          id={`${id}-dec`}
          value={format.decimal}
          onChange={(e) => {
            setFormat({ ...format, decimal: e.target.value as CsvDecimal }, 'decimal');
          }}
        >
          {CSV_DECIMALS.map((d) => (
            <option key={d} value={d}>
              {t(DECIMAL_KEY[d])}
            </option>
          ))}
        </select>
      </div>
      <label className="csv-check">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => {
            setAll(e.target.checked);
            setStatus(undefined);
          }}
        />
        {t('csv.all')}
      </label>
      <div className="csv-actions">
        {actions.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-disabled={busy}
            onClick={() => {
              void run(a);
            }}
          >
            {a.label}
          </button>
        ))}
      </div>
      <p className={status?.ok === false ? 'error small' : 'muted small'} role="status">
        {status?.text ?? ''}
      </p>
      <p className="muted small">{t('csv.note')}</p>
    </details>
  );
}
