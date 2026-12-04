import { useId, useState } from 'react';
import type { MessageKey } from '../i18n';
import type { Scenario } from '../domain/schema/scenario';
import {
  CSV_DECIMALS,
  CSV_DELIMITERS,
  defaultCsvFormat,
  toCsv,
  type CsvDecimal,
  type CsvDelimiter,
  type CsvDocument,
} from '../io/csv';
import { scenarioHash } from '../io/scenario-hash';
import { useUiStore } from '../store/ui-store';
import { downloadText } from './download';
import { additionalUnit, type ExportContext, type KpiColumn } from './kpi-csv';
import { useT } from './useT';

export interface CsvAction {
  readonly id: string;
  readonly label: string;
  readonly fileName: string;
  readonly build: (ctx: ExportContext) => CsvDocument;
}

const DELIMITER_KEY: Record<CsvDelimiter, MessageKey> = {
  ';': 'csv.delimiter.semicolon',
  ',': 'csv.delimiter.comma',
  '\t': 'csv.delimiter.tab',
};
const DECIMAL_KEY: Record<CsvDecimal, MessageKey> = {
  ',': 'csv.decimal.comma',
  '.': 'csv.decimal.point',
};

/**
 * Export der Kennzahlen als CSV (US-306) mit wählbarem Trennzeichen und Dezimalzeichen; die Datei
 * trägt Szenario-Hash, Seed und Replikationsanzahl als Metadaten (A-67).
 */
export function CsvExport({
  scenario,
  actions,
}: {
  scenario: Scenario;
  actions: readonly CsvAction[];
}) {
  const t = useT();
  const locale = useUiStore((s) => s.locale);
  const format = useUiStore((s) => s.csvFormat) ?? defaultCsvFormat(locale);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const id = useId();

  const ctxBase = {
    label: (c: KpiColumn) => (c.def ? t(`kpi.${c.key}` as MessageKey) : ''),
    unit: (c: KpiColumn) => {
      if (!c.def) return additionalUnit(c.key);
      if (c.def.unit === '' || c.def.unit === '%') return c.def.unit;
      return t(c.def.unit);
    },
  };

  const run = async (a: CsvAction) => {
    if (busy) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const doc = a.build({
        ...ctxBase,
        scenario,
        scenarioHash: await scenarioHash(scenario),
        exportedAt: new Date().toISOString(),
      });
      downloadText(a.fileName, toCsv(doc, format), 'text/csv;charset=utf-8');
      setStatus({ ok: true, text: t('csv.done', { file: a.fileName, n: doc.rows.length }) });
    } catch (e) {
      setStatus({
        ok: false,
        text: t('csv.error', { message: e instanceof Error ? e.message : String(e) }),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="csv-export">
      <summary className="small">{t('csv.title')}</summary>
      <div className="csv-fields">
        <label htmlFor={`${id}-delim`}>{t('csv.delimiter')}</label>
        <select
          id={`${id}-delim`}
          value={format.delimiter}
          onChange={(e) => {
            useUiStore
              .getState()
              .setCsvFormat({ ...format, delimiter: e.target.value as CsvDelimiter });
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
            useUiStore
              .getState()
              .setCsvFormat({ ...format, decimal: e.target.value as CsvDecimal });
          }}
        >
          {CSV_DECIMALS.map((d) => (
            <option key={d} value={d}>
              {t(DECIMAL_KEY[d])}
            </option>
          ))}
        </select>
      </div>
      {format.delimiter === format.decimal && <p className="muted small">{t('csv.sameChar')}</p>}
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
