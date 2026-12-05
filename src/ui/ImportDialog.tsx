import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CsvTable } from '../io/csv-read';
import {
  IMPORT_FIELDS,
  applyRecords,
  autoMapping,
  decodeText,
  importImpact,
  importTemplate,
  parseRecords,
  readTable,
  type ColumnMapping,
  type ImportField,
  type ImportKind,
  type ImportMode,
} from '../io/master-data';
import type { ValidationIssue } from '../io/scenario-json';
import type { MessageKey } from '../i18n';
import { useMissionStore } from '../store/mission-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { downloadText } from './download';
import { useT } from './useT';

const PREVIEW_ROWS = 5;
const MAX_ERRORS = 50;

const fieldLabel = (f: ImportField): MessageKey => `import.field.${f}`;

/**
 * Importdialog für Teilestamm und Stückliste (US-404, A-76): Datei wählen, Spalten zuordnen,
 * Vorschau und Fehlerbericht mit Zeile, Feld und Ursache prüfen, dann übernehmen. Die Übernahme
 * ist ein gewöhnlicher Bearbeitungsschritt und damit rückgängig zu machen.
 */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const scenario = useScenarioStore((s) => s.scenario);
  const runIdle = useRunStore((s) => s.status === 'idle');
  // Stammdaten sind in Missionen fest, sonst verlöre der Score seine Aussage (UI-Review H2)
  const inMission = useMissionStore((s) => s.mission !== undefined);
  const ref = useRef<HTMLDialogElement>(null);
  const kindSelect = useRef<HTMLSelectElement>(null);
  const id = useId();
  const [kind, setKind] = useState<ImportKind>('parts');
  const [mode, setMode] = useState<ImportMode>('merge');
  const [file, setFile] = useState<{ name: string; table: CsvTable; encoding: string }>();
  const [rejected, setRejected] = useState(false);
  const [readError, setReadError] = useState<string>();
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [issues, setIssues] = useState<readonly ValidationIssue[]>();
  const [done, setDone] = useState<string>();

  useEffect(() => {
    const d = ref.current;
    // Fokus nach dem Schließen an den auslösenden Knopf zurückgeben (UI-Review H5)
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (d && !d.open) d.showModal();
    // autoFocus greift vor showModal nicht; Fokus gezielt auf das erste Feld (UI-Review M7)
    kindSelect.current?.focus();
    return () => {
      opener?.focus();
    };
  }, []);

  const result = useMemo(
    () => (file && scenario ? parseRecords(kind, file.table, mapping, scenario) : undefined),
    [file, kind, mapping, scenario],
  );

  const resetOutcome = () => {
    setIssues(undefined);
    setDone(undefined);
    setRejected(false);
  };

  const chooseKind = (k: ImportKind) => {
    setKind(k);
    resetOutcome();
    if (file) setMapping(autoMapping(k, file.table.header));
  };

  const readFile = async (f: File) => {
    resetOutcome();
    // Excel speichert CSV in Windows-1252 (UI-Review H4)
    const { text, encoding } = decodeText(await f.arrayBuffer());
    const table = readTable(text, f.name);
    if ('error' in table) {
      setFile(undefined);
      setReadError(t(`import.err.${table.error}`, { detail: table.detail ?? '' }));
      return;
    }
    setReadError(undefined);
    setFile({ name: f.name, table, encoding: encoding === 'utf-8' ? 'UTF-8' : 'Windows-1252' });
    setMapping(autoMapping(kind, table.header));
  };

  const errors = result?.errors ?? [];
  const records = result?.records ?? [];
  // Wirkung vor der Übernahme zeigen: was überschrieben wird oder entfällt (UI-Review US-404 M2/M3)
  const impact = useMemo(
    () =>
      scenario && result && result.records.length > 0
        ? importImpact(scenario, kind, result.records)
        : undefined,
    [scenario, kind, result],
  );
  // Ersetzen nur mit fehlerfreier Datei: sonst fielen die fehlerhaften Zeilen stillschweigend weg
  const blocked = mode === 'replace' && errors.length > 0;
  const canApply = runIdle && !inMission && !!scenario && records.length > 0 && !blocked && !done;

  const take = () => {
    if (!scenario || !canApply) return;
    const r = applyRecords(scenario, kind, records, mode);
    if (!r.ok) {
      setIssues(r.issues);
      return;
    }
    setIssues(undefined);
    const label = t(kind === 'parts' ? 'import.kind.parts' : 'import.kind.bom');
    const accepted = useScenarioStore
      .getState()
      .apply({ text: `Import ${label}`, action: { kind: 'import' } }, (d) => {
        d.parts = r.scenario.parts;
        d.bom = r.scenario.bom;
      });
    // Ablehnung nicht als Erfolg melden (UI-Review K1)
    if (!accepted) {
      setRejected(true);
      return;
    }
    const skipped = new Set(errors.filter((e) => e.line > 0).map((e) => e.line)).size;
    setDone(t('import.done', { n: records.length, skipped }));
  };

  const fields = IMPORT_FIELDS[kind];
  const header = file?.table.header ?? [];

  return (
    <dialog
      ref={ref}
      className="import-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-intro`}
      onClose={onClose}
    >
      <form method="dialog" className="import-head">
        <h2 id={`${id}-title`}>{t('import.title')}</h2>
        <button aria-label={t('import.close')} title={t('import.close')}>
          ×
        </button>
      </form>
      <p className="muted small" id={`${id}-intro`}>
        {t('import.intro')}
      </p>
      {inMission && (
        <p className="warn-note small" id={`${id}-mission`}>
          {t('import.missionLocked')}
        </p>
      )}
      {!runIdle && (
        <p className="muted small" id={`${id}-run`}>
          {t('lever.locked')}
        </p>
      )}

      <div className="import-row">
        <label>
          <span>{t('import.kind')}</span>
          <select
            ref={kindSelect}
            value={kind}
            onChange={(e) => {
              chooseKind(e.target.value as ImportKind);
            }}
          >
            <option value="parts">{t('import.kind.parts')}</option>
            <option value="bom">{t('import.kind.bom')}</option>
          </select>
        </label>
        <label>
          <span>{t('import.file')}</span>
          <input
            type="file"
            accept=".csv,.txt,.json,text/csv,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void readFile(f);
              // dieselbe Datei nach Korrektur erneut einlesbar (UI-Review M1)
              e.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          className="link"
          onClick={() => {
            downloadText(
              kind === 'parts' ? 'teilestamm-vorlage.csv' : 'bedarfe-vorlage.csv',
              importTemplate(kind),
              'text/csv;charset=utf-8',
            );
          }}
        >
          {t('import.template')}
        </button>
      </div>
      {readError && (
        <p className="error" role="alert">
          {readError}
        </p>
      )}

      {file && (
        <>
          <p className="muted small">
            {t('import.fileInfo', {
              name: file.name,
              rows: file.table.rows.length,
              cols: header.length,
              enc: file.encoding,
            })}
          </p>
          <fieldset className="import-mapping">
            <legend>{t('import.mapping')}</legend>
            {fields.map((f) => (
              <label key={f}>
                <span>{t(fieldLabel(f))}</span>
                <select
                  value={mapping[f] ?? ''}
                  aria-invalid={mapping[f] === undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    resetOutcome();
                    setMapping((m) => ({ ...m, [f]: v === '' ? undefined : Number(v) }));
                  }}
                >
                  <option value="">{t('import.unmapped')}</option>
                  {header.map((h, i) => (
                    <option key={i} value={i}>
                      {h || t('import.column', { n: i + 1 })}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>

          {records.length > 0 && (
            <div className="import-preview">
              <h3>{t('import.preview', { n: PREVIEW_ROWS })}</h3>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {fields.map((f) => (
                        <th key={f} scope="col">
                          {t(fieldLabel(f))}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {records.slice(0, PREVIEW_ROWS).map((r, i) => (
                      <tr key={i}>
                        {fields.map((f) => {
                          const v = (r as Record<string, unknown>)[f];
                          return (
                            <td key={f}>
                              {typeof v === 'boolean'
                                ? t(v ? 'import.yes' : 'import.no')
                                : String(v)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="import-report">
            {/* nur die Zusammenfassung ansagen, nicht die ganze Fehlertabelle (UI-Review M6) */}
            <p className={records.length === 0 ? 'error' : 'small'} aria-live="polite">
              {t('import.summary', { ok: records.length, errors: errors.length })}
            </p>
            {errors.length > 0 && (
              <div className="table-scroll">
                <table>
                  <caption>{t('import.errors')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('import.col.line')}</th>
                      <th scope="col">{t('import.col.field')}</th>
                      <th scope="col">{t('import.col.cause')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {errors.slice(0, MAX_ERRORS).map((e, i) => (
                      <tr key={i}>
                        <td className="num">{e.line > 0 ? e.line : '–'}</td>
                        <td>{e.field ? t(fieldLabel(e.field)) : '–'}</td>
                        <td>{t(`import.err.${e.code}`, { value: e.value })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {errors.length > MAX_ERRORS && (
                  <p className="muted small">
                    {t('import.moreErrors', { n: errors.length - MAX_ERRORS })}
                  </p>
                )}
              </div>
            )}
          </div>

          <fieldset className="import-mode">
            <legend>{t('import.mode')}</legend>
            <label>
              <input
                type="radio"
                name={`${id}-mode`}
                checked={mode === 'merge'}
                onChange={() => {
                  resetOutcome();
                  setMode('merge');
                }}
              />
              {t('import.mode.merge')}
            </label>
            <label>
              <input
                type="radio"
                name={`${id}-mode`}
                checked={mode === 'replace'}
                onChange={() => {
                  resetOutcome();
                  setMode('replace');
                }}
              />
              {t(kind === 'parts' ? 'import.mode.replace.parts' : 'import.mode.replace.bom')}
            </label>
          </fieldset>
          {impact && !done && (
            // Entfallende Datensätze beim Ersetzen als Warnung; Änderung wird angesagt (Nachprüfung M2)
            <p
              className={mode === 'replace' && impact.removed > 0 ? 'warn-note small' : 'small'}
              aria-live="polite"
            >
              {t(mode === 'replace' ? 'import.impact.replace' : 'import.impact.merge', {
                added: impact.added,
                changed: impact.changed,
                unchanged: impact.unchanged,
                removed: impact.removed,
              })}
            </p>
          )}
          {blocked && <p className="error">{t('import.replaceBlocked')}</p>}
          {mode === 'replace' && <p className="muted small">{t('import.replaceOrder')}</p>}
          {issues && (
            <div className="error" role="alert">
              <p>{t('import.schemaError', { n: issues.length })}</p>
              <details>
                <summary>{t('import.schemaDetails')}</summary>
                <ul>
                  {issues.slice(0, MAX_ERRORS).map((i, k) => (
                    <li key={k}>
                      {i.path}: {i.message}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          {rejected && (
            <p className="error" role="alert">
              {t('import.rejected')}
            </p>
          )}
          {done && (
            <p className="ok" role="status">
              {done}
            </p>
          )}
          <div className="import-actions">
            <button
              type="button"
              className="primary"
              disabled={!canApply}
              // Grund der Sperre am Knopf verknüpfen (UI-Review M5)
              aria-describedby={
                [inMission && `${id}-mission`, !runIdle && `${id}-run`].filter(Boolean).join(' ') ||
                undefined
              }
              onClick={take}
            >
              {errors.length > 0 && records.length > 0
                ? t('import.applyValid', { n: records.length })
                : t('import.apply')}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
