import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { calendarOffsetS } from '../domain/calendar/calendar';
import type { Scenario } from '../domain/schema/scenario';
import { decodeText } from '../io/master-data';
import {
  applyCallOff,
  callOffLineS,
  callOffTemplate,
  dayNumber,
  defaultReferenceMonday,
  mapCallOff,
  parseCallOff,
  type CallOffParseResult,
  type CallOffWarning,
} from '../io/vda4905';
import { useMissionStore } from '../store/mission-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { localizeCallOffSource } from './call-off-format';
import { downloadText } from './download';
import { useFormatWhen, useNumberFormat, useT } from './useT';

const MAX_ROWS = 50;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const WARN_ORDER: readonly CallOffWarning['code'][] = [
  'unknownPart',
  'noWindow',
  'beforeStart',
  'shifted',
];

/** Montag der aktuellen Woche (lokales Datum) als Vorbelegung ohne Datei. */
function currentMonday(): string {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 1970-01-01 war ein Donnerstag: Tag 4 ≙ Montag. */
const isMonday = (iso: string) => {
  const n = dayNumber(iso);
  return n !== undefined && (((n - 4) % 7) + 7) % 7 === 0;
};

type Status = { kind: 'done' | 'undone' | 'removed'; text: string } | undefined;

/**
 * Lieferabruf einlesen (US-405, ADR-0019): vereinfachtes Format in Anlehnung an VDA 4905, Abbildung
 * der Abrufmengen auf die Anlieferzeitfenster, Vorschau mit Mengen je Sachnummer und Hinweisen.
 * Übernahme und Entfernen sind gewöhnliche Bearbeitungsschritte und damit rückgängig zu machen.
 */
export function CallOffDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useNumberFormat();
  const when = useFormatWhen();
  const locale = useUiStore((s) => s.locale);
  const scenario = useScenarioStore((s) => s.scenario);
  const runIdle = useRunStore((s) => s.status === 'idle');
  const inMission = useMissionStore((s) => s.mission !== undefined);
  const ref = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [file, setFile] = useState<{ name: string; parsed: CallOffParseResult }>();
  const [monday, setMonday] = useState('');
  // von Hand gesetztes Bezugsdatum bleibt beim Laden einer weiteren Datei erhalten (N-N10)
  const [mondayTouched, setMondayTouched] = useState(false);
  const [status, setStatus] = useState<Status>();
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

  useEffect(() => {
    if (status) statusRef.current?.focus();
  }, [status]);

  const readFile = async (f: File) => {
    setStatus(undefined);
    setRejected(false);
    const { text } = decodeText(await f.arrayBuffer());
    const parsed = parseCallOff(text);
    setFile({ name: f.name, parsed });
    if (parsed.ok && !mondayTouched) setMonday(defaultReferenceMonday(parsed.callOff));
  };

  const callOff = file?.parsed.ok ? file.parsed.callOff : undefined;
  const hasWindows = (scenario?.inbound?.windows.length ?? 0) > 0;
  const mondayValid = ISO.test(monday) && isMonday(monday);
  const mondayInvalid = monday !== '' && !mondayValid;
  const mapping = useMemo(
    () =>
      scenario && callOff && hasWindows && mondayValid
        ? mapCallOff(scenario, callOff, monday)
        : undefined,
    [scenario, callOff, hasWindows, mondayValid, monday],
  );
  const total = mapping?.schedule.lines.reduce((a, l) => a + l.units, 0) ?? 0;
  const editable = runIdle && !inMission && !!scenario;
  const canApply = editable && !!mapping && total > 0 && status?.kind !== 'done';
  const active = scenario?.inbound?.callOffSchedule;
  const activeDeliveries = active?.lines.filter((l) => l.units > 0).length ?? 0;

  const simStart = useMemo(() => {
    const n = mondayValid ? dayNumber(monday) : undefined;
    if (n === undefined) return '–';
    const offset = scenario?.calendar ? calendarOffsetS(scenario.calendar) : 0;
    return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }).format(new Date((n * 86_400 + offset) * 1000));
  }, [monday, mondayValid, scenario, locale]);

  const groups = useMemo(() => {
    const by = new Map<CallOffWarning['code'], CallOffWarning[]>();
    for (const w of mapping?.warnings ?? []) by.set(w.code, [...(by.get(w.code) ?? []), w]);
    return WARN_ORDER.flatMap((code) => {
      const list = by.get(code);
      return list ? [{ code, list }] : [];
    });
  }, [mapping]);
  const warnCount = mapping?.warnings.length ?? 0;
  // abbildbare Sachnummern zuerst, nach LE absteigend (N-M3)
  const parts = useMemo(
    () =>
      [...(mapping?.parts ?? [])].sort(
        (a, b) => b.units - a.units || a.partNo.localeCompare(b.partNo),
      ),
    [mapping],
  );
  const mappable = parts.filter((p) => p.units > 0).length;
  // Abrufzeitraum gegen Laufende (N-H1): nur Lieferpositionen bis zum Laufende wirken
  const coverage = useMemo(() => {
    if (!scenario || !mapping) return undefined;
    const end = scenario.experiment.warmUpS + scenario.experiment.runLengthS;
    const positive = mapping.schedule.lines.filter((l) => l.units > 0);
    const k = positive.filter((l) => (callOffLineS(scenario, l) ?? Infinity) <= end).length;
    return k < positive.length ? { end, k, n: positive.length } : undefined;
  }, [scenario, mapping]);

  const take = () => {
    if (!scenario || !mapping || !canApply) return;
    const applied = applyCallOff(scenario, mapping.schedule);
    if (
      !applyEdit(t('callOff.undoLabel'), (d) => {
        d.inbound = applied.inbound;
      })
    ) {
      setRejected(true);
      return;
    }
    setRejected(false);
    setStatus({
      kind: 'done',
      text: t('callOff.done', { n: mapping.schedule.lines.filter((l) => l.units > 0).length }),
    });
  };

  const undo = () => {
    // nur den eigenen Schritt zurücknehmen (Übernahme oder Entfernen)
    useScenarioStore.getState().undo();
    setStatus({ kind: 'undone', text: t('callOff.undone') });
  };

  const remove = () => {
    if (!editable || !active) return;
    if (
      !applyEdit(t('callOff.removeLabel'), (d) => {
        if (d.inbound) delete d.inbound.callOffSchedule;
      })
    ) {
      setRejected(true);
      return;
    }
    setRejected(false);
    setStatus({ kind: 'removed', text: t('callOff.removed') });
  };

  const errors = file && !file.parsed.ok ? file.parsed.errors : [];
  const locks = [inMission ? `${id}-mission` : '', !runIdle ? `${id}-run` : '']
    .filter(Boolean)
    .join(' ');

  const warnText = (w: CallOffWarning) =>
    t(`callOff.warn.${w.code}`, {
      part: w.partNo,
      ref:
        w.code === 'noWindow' ? (w.ref ? ` (${t('callOff.unloadingPoint')} ${w.ref})` : '') : w.ref,
      qty: w.qty === undefined ? '' : fmt(w.qty, 0),
    });

  return (
    <dialog
      ref={ref}
      className="import-dialog calloff-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-steps`}
      onClose={onClose}
    >
      <form method="dialog" className="import-head">
        <h2 id={`${id}-title`}>{t('callOff.title')}</h2>
        <button aria-label={t('import.close')} title={t('import.close')}>
          ×
        </button>
      </form>
      <p className="small calloff-steps" id={`${id}-steps`}>
        {t('callOff.steps')}
      </p>
      <details className="small calloff-method">
        <summary>{t('callOff.method')}</summary>
        <p className="muted">{t('callOff.intro')}</p>
        <p className="warn-note">{t('callOff.simplified')}</p>
      </details>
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
      {active && (
        <div className="calloff-active">
          <p className="small">
            {t('callOff.active', {
              source: localizeCallOffSource(active.source, locale) || '–',
              n: activeDeliveries,
            })}
          </p>
          <button
            type="button"
            onClick={remove}
            disabled={!editable}
            aria-describedby={locks || undefined}
          >
            {t('callOff.remove')}
          </button>
        </div>
      )}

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
            aria-invalid={mondayInvalid || undefined}
            aria-describedby={`${id}-monday${mondayInvalid ? ` ${id}-monday-err` : ''}`}
            onChange={(e) => {
              setStatus(undefined);
              setMondayTouched(true);
              setMonday(e.target.value);
            }}
          />
        </label>
        <button
          type="button"
          className="link"
          onClick={() => {
            downloadText(
              t('callOff.templateFile'),
              callOffTemplate(scenario, mondayValid ? monday : currentMonday()),
              'text/csv;charset=utf-8',
            );
          }}
        >
          {t('import.template')}
        </button>
      </div>
      {file && (
        <p className="small" aria-live="polite">
          {t('callOff.loaded', { name: file.name })}
        </p>
      )}
      <p className="muted small" id={`${id}-monday`}>
        {t('callOff.mondayHint', { start: simStart })}
      </p>
      {mondayInvalid && (
        <p className="error small" id={`${id}-monday-err`}>
          {t('callOff.mondayInvalid')}
        </p>
      )}

      {errors.length > 0 && (
        <div className="import-report">
          <p className="error">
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
          {errors.length > MAX_ROWS && (
            <p className="muted small">{t('import.moreErrors', { n: errors.length - MAX_ROWS })}</p>
          )}
        </div>
      )}

      {callOff && mapping && (
        <div className="import-preview">
          <p className="small">
            {t('callOff.summary', {
              file: file?.name ?? '',
              no: callOff.callOffNo || '–',
              supplier: callOff.supplier || '–',
              ok: mappable,
              parts: parts.length,
              lt: total,
              until: when(mapping.horizonEndS),
            })}
          </p>
          <p className="warn-note small">{t('callOff.impact')}</p>
          {coverage && (
            <p className="warn-note small">
              {t('callOff.runShort', { end: when(coverage.end), k: coverage.k, n: coverage.n })}
            </p>
          )}
          <div className="table-scroll">
            <table>
              <caption>{t('callOff.tableCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('callOff.col.part')}</th>
                  <th scope="col" className="num">
                    {t('callOff.col.pcs')}
                  </th>
                  <th scope="col" className="num">
                    {t('callOff.col.units')}
                  </th>
                  <th scope="col" className="num">
                    {t('callOff.col.deliveries')}
                  </th>
                  <th scope="col" className="num">
                    {t('callOff.col.dropped')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.partNo} className={p.units > 0 ? undefined : 'muted'}>
                    <th scope="row">{p.partNo}</th>
                    <td className="num">{fmt(p.pcs, 0)}</td>
                    <td className="num">{fmt(p.units, 0)}</td>
                    <td className="num">{fmt(p.deliveries, 0)}</td>
                    <td className="num">{fmt(p.dropped, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {warnCount > 0 && (
            <section aria-labelledby={`${id}-warn`}>
              <h3 id={`${id}-warn`}>{t('callOff.warnings', { n: warnCount })}</h3>
              <div className="table-scroll calloff-warnings">
                {groups.map((g) => (
                  <details key={g.code} open={groups.length === 1}>
                    <summary>{t(`callOff.warnGroup.${g.code}`, { n: g.list.length })}</summary>
                    <ul className="small">
                      {g.list.slice(0, MAX_ROWS).map((w, i) => (
                        <li key={i}>{warnText(w)}</li>
                      ))}
                    </ul>
                    {g.list.length > MAX_ROWS && (
                      <p className="muted small">
                        {t('callOff.moreWarnings', { n: g.list.length - MAX_ROWS })}
                      </p>
                    )}
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <div className="import-actions calloff-actions">
        <p ref={statusRef} className={status ? 'ok small' : 'small'} role="status" tabIndex={-1}>
          {status?.text ?? ''}
        </p>
        {rejected && (
          <p className="error small" role="alert">
            {t('import.rejected')}
          </p>
        )}
        {(status?.kind === 'done' || status?.kind === 'removed') && (
          <button type="button" onClick={undo}>
            {t('callOff.undo')}
          </button>
        )}
        <button
          type="button"
          onClick={take}
          disabled={!canApply}
          aria-describedby={locks || undefined}
        >
          {t('callOff.apply')}
        </button>
      </div>
    </dialog>
  );
}

function applyEdit(label: string, recipe: (draft: Scenario) => void): boolean {
  return useScenarioStore.getState().apply({ text: label, action: { kind: 'import' } }, recipe);
}
