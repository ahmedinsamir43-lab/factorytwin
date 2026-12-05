import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { decodeText } from '../io/master-data';
import {
  applyCallOff,
  callOffTemplate,
  defaultReferenceMonday,
  mapCallOff,
  parseCallOff,
  type CallOffParseResult,
} from '../io/vda4905';
import { useMissionStore } from '../store/mission-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { downloadText } from './download';
import { useFormatWhen, useNumberFormat, useT } from './useT';

const MAX_ROWS = 50;

/**
 * Lieferabruf einlesen (US-405, ADR-0019): vereinfachtes Format in Anlehnung an VDA 4905, Abbildung
 * der Abrufmengen auf die Anlieferzeitfenster, Vorschau mit Mengen je Sachnummer und Warnungen.
 * Die Übernahme ist ein gewöhnlicher Bearbeitungsschritt und damit rückgängig zu machen.
 */
export function CallOffDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useNumberFormat();
  const when = useFormatWhen();
  const scenario = useScenarioStore((s) => s.scenario);
  const runIdle = useRunStore((s) => s.status === 'idle');
  const inMission = useMissionStore((s) => s.mission !== undefined);
  const ref = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const [file, setFile] = useState<{ name: string; parsed: CallOffParseResult }>();
  const [monday, setMonday] = useState('');
  const [done, setDone] = useState<string>();
  const [rejected, setRejected] = useState(false);

  useEffect(() => {
    const d = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (d && !d.open) d.showModal();
    fileInput.current?.focus();
    return () => {
      opener?.focus();
    };
  }, []);

  const readFile = async (f: File) => {
    setDone(undefined);
    setRejected(false);
    const { text } = decodeText(await f.arrayBuffer());
    const parsed = parseCallOff(text);
    setFile({ name: f.name, parsed });
    if (parsed.ok) setMonday(defaultReferenceMonday(parsed.callOff));
  };

  const callOff = file?.parsed.ok ? file.parsed.callOff : undefined;
  const hasWindows = (scenario?.inbound?.windows.length ?? 0) > 0;
  const mapping = useMemo(
    () =>
      scenario && callOff && hasWindows && /^\d{4}-\d{2}-\d{2}$/.test(monday)
        ? mapCallOff(scenario, callOff, monday)
        : undefined,
    [scenario, callOff, hasWindows, monday],
  );
  const total = mapping?.schedule.lines.reduce((a, l) => a + l.units, 0) ?? 0;
  const canApply = runIdle && !inMission && !!scenario && !!mapping && total > 0 && !done;

  const take = () => {
    if (!scenario || !mapping || !canApply) return;
    const applied = applyCallOff(scenario, mapping.schedule);
    const accepted = useScenarioStore
      .getState()
      .apply({ text: t('callOff.undoLabel'), action: { kind: 'import' } }, (d) => {
        d.inbound = applied.inbound;
      });
    if (!accepted) {
      setRejected(true);
      return;
    }
    setDone(t('callOff.done', { n: mapping.schedule.lines.filter((l) => l.units > 0).length }));
  };

  const errors = file && !file.parsed.ok ? file.parsed.errors : [];
  const warnings = mapping?.warnings ?? [];

  return (
    <dialog
      ref={ref}
      className="import-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-intro`}
      onClose={onClose}
    >
      <form method="dialog" className="import-head">
        <h2 id={`${id}-title`}>{t('callOff.title')}</h2>
        <button aria-label={t('import.close')} title={t('import.close')}>
          ×
        </button>
      </form>
      <p className="muted small" id={`${id}-intro`}>
        {t('callOff.intro')}
      </p>
      <p className="warn-note small">{t('callOff.simplified')}</p>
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
      {!hasWindows && <p className="error small">{t('callOff.noWindows')}</p>}

      <div className="import-row">
        <label>
          <span>{t('import.file')}</span>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void readFile(f);
              e.target.value = '';
            }}
          />
        </label>
        <label>
          <span>{t('callOff.monday')}</span>
          <input
            type="date"
            value={monday}
            aria-describedby={`${id}-monday`}
            onChange={(e) => {
              setDone(undefined);
              setMonday(e.target.value);
            }}
          />
        </label>
        <button
          type="button"
          className="link"
          onClick={() => {
            downloadText('lieferabruf-vorlage.csv', callOffTemplate(), 'text/csv;charset=utf-8');
          }}
        >
          {t('import.template')}
        </button>
      </div>
      <p className="muted small" id={`${id}-monday`}>
        {t('callOff.mondayHint')}
      </p>

      {errors.length > 0 && (
        <div className="import-report">
          <p className="error" aria-live="polite">
            {t('callOff.parseFailed', { name: file?.name ?? '', n: errors.length })}
          </p>
          <div className="table-scroll">
            <table>
              <caption>{t('import.errors')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('import.col.line')}</th>
                  <th scope="col">{t('import.col.cause')}</th>
                </tr>
              </thead>
              <tbody>
                {errors.slice(0, MAX_ROWS).map((e, i) => (
                  <tr key={i}>
                    <td className="num">{e.line}</td>
                    <td>{t(`callOff.err.${e.code}`, { detail: e.detail })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {callOff && mapping && (
        <div className="import-preview">
          <p className="small" aria-live="polite">
            {t('callOff.summary', {
              no: callOff.callOffNo || '–',
              supplier: callOff.supplier || '–',
              parts: mapping.parts.length,
              lt: total,
              until: when(mapping.horizonEndS),
            })}
          </p>
          <div className="table-scroll">
            <table>
              <caption>{t('callOff.tableCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('callOff.col.part')}</th>
                  <th scope="col">{t('callOff.col.pcs')}</th>
                  <th scope="col">{t('callOff.col.units')}</th>
                  <th scope="col">{t('callOff.col.deliveries')}</th>
                  <th scope="col">{t('callOff.col.dropped')}</th>
                </tr>
              </thead>
              <tbody>
                {mapping.parts.map((p) => (
                  <tr key={p.partNo}>
                    <th scope="row">{p.partNo}</th>
                    <td className="num">{fmt(p.pcs, 0)}</td>
                    <td className="num">{fmt(p.units, 0)}</td>
                    <td className="num">{fmt(p.deliveries, 0)}</td>
                    <td className="num">{p.dropped > 0 ? fmt(p.dropped, 0) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {warnings.length > 0 && (
            <>
              <h3>{t('callOff.warnings', { n: warnings.length })}</h3>
              <ul className="small">
                {warnings.slice(0, MAX_ROWS).map((w, i) => (
                  <li key={i}>
                    {t(`callOff.warn.${w.code}`, {
                      part: w.partNo,
                      ref:
                        w.code === 'noWindow'
                          ? w.ref
                            ? ` (${t('callOff.unloadingPoint')} ${w.ref})`
                            : ''
                          : w.ref,
                      qty: w.qty === undefined ? '' : fmt(w.qty, 0),
                    })}
                  </li>
                ))}
              </ul>
              {warnings.length > MAX_ROWS && (
                <p className="muted small">
                  {t('import.moreErrors', { n: warnings.length - MAX_ROWS })}
                </p>
              )}
            </>
          )}
          <p className="warn-note small" aria-live="polite">
            {scenario?.inbound?.callOff === 'consumption'
              ? t('callOff.impactConsumption')
              : t('callOff.impactFixed')}
          </p>
        </div>
      )}

      <div className="import-actions">
        <button
          type="button"
          onClick={take}
          disabled={!canApply}
          aria-describedby={
            [inMission ? `${id}-mission` : '', !runIdle ? `${id}-run` : '']
              .filter(Boolean)
              .join(' ') || undefined
          }
        >
          {t('callOff.apply')}
        </button>
        {done && (
          <p className="ok small" role="status">
            {done}
          </p>
        )}
        {rejected && (
          <p className="error small" role="alert">
            {t('import.rejected')}
          </p>
        )}
      </div>
    </dialog>
  );
}
