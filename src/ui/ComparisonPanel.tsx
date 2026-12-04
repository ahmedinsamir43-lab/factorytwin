import { useEffect, useMemo, useRef } from 'react';
import type { MessageKey } from '../i18n';
import { describeChanges } from '../domain/compare/scenario-diff';
import { useComparisonStore } from '../store/comparison-store';
import { EXPERIMENT_CONFIDENCE, useExperimentStore } from '../store/experiment-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import {
  MINOR_PP,
  MINOR_REL,
  isMinor,
  medianVarianceRatio,
  resourcesOf,
  sectionKey,
  verdictOf,
  type Verdict,
} from './comparison-view';
import { ciDigits, formatHours } from './experiment-input';
import { KPI_DEFS, type KpiDef } from './kpi-defs';
import { useNumberFormat, useT } from './useT';

const VERDICT_ICON: Record<Verdict, string> = {
  better: '▲',
  worse: '▼',
  different: '◆',
  none: '≈',
};

/**
 * Variantenvergleich (US-303): Variante A festhalten, Szenario ändern (Variante B), beide mit
 * gemeinsamen Zufallszahlen rechnen und je Kennzahl die Differenz mit gepaartem KI und
 * Signifikanzurteil ablesen.
 */
export default function ComparisonPanel() {
  const t = useT();
  const num = useNumberFormat();
  const locale = useUiStore((s) => s.locale);
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const runStatus = useRunStore((s) => s.status);
  const expRunning = useExperimentStore((s) => s.status === 'running');
  const cmp = useComparisonStore();
  const startRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const focusCancel = useRef(false);
  const cancelHadFocus = useRef(false);
  const running = cmp.status === 'running';

  useEffect(() => {
    if (running && focusCancel.current) {
      focusCancel.current = false;
      cancelRef.current?.focus();
    } else if (!running && cancelHadFocus.current) {
      cancelHadFocus.current = false;
      startRef.current?.focus();
    }
  }, [running]);

  const baseline = cmp.baseline;
  const changes = useMemo(
    () => (baseline && scenario ? describeChanges(baseline.scenario, scenario) : []),
    [baseline, scenario],
  );

  if (!scenario) return null;
  const busy = expRunning || runStatus !== 'idle';
  const canStart = baseline !== undefined && changes.length > 0 && !busy && !running;
  const level = num(EXPERIMENT_CONFIDENCE * 100, 0);
  const cfg = cmp.config;
  const done = cmp.status === 'done' && cfg !== undefined;
  const stale = done && (cfg.revision !== revision || cfg.baselineAt !== baseline?.at);
  const rows = KPI_DEFS.filter((d) => cmp.result[d.key] !== undefined);
  const verdicts = rows.map((d) => {
    const k = cmp.result[d.key];
    return k ? verdictOf(k, d) : 'none';
  });
  const identical =
    done &&
    cmp.runsA.length > 0 &&
    cmp.runsA.every((r, i) => r.eventLogHash === cmp.runsB[i]?.eventLogHash);
  // Teilzeilen zählen nicht mit, sonst zählt eine Wirkung mehrfach (Logistik-Review US-303)
  const count = (v: Verdict) => verdicts.filter((x, i) => x === v && !rows[i]?.sub).length;
  const deadA = cmp.runsA.filter((r) => (r.kpis['traffic.deadlocksOpen'] ?? 0) > 0).length;
  const deadB = cmp.runsB.filter((r) => (r.kpis['traffic.deadlocksOpen'] ?? 0) > 0).length;
  const onlyIn = KPI_DEFS.filter(
    (d) =>
      cmp.result[d.key] === undefined &&
      cmp.runsA.some((r) => r.kpis[d.key] !== undefined) !==
        cmp.runsB.some((r) => r.kpis[d.key] !== undefined),
  ).map((d) => t(`kpi.${d.key}` as MessageKey));
  const crn = medianVarianceRatio(cmp.result);
  const resA = baseline ? resourcesOf(baseline.scenario) : undefined;
  const resB = resourcesOf(scenario);
  const vehicleTypes = [...new Set([...(resA?.vehicles.keys() ?? []), ...resB.vehicles.keys()])];
  const warnP = (def: KpiDef) => num((def.warnHigh ?? 0) * 100, 0);
  const unitOf = (def: KpiDef) =>
    def.unit === '' ? t('exp.count') : def.unit === '%' ? '%' : t(def.unit);
  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString(locale === 'de' ? 'de-DE' : 'en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  const start = () => {
    if (!canStart) return;
    focusCancel.current = true;
    const st = useScenarioStore.getState();
    if (st.scenario) useComparisonStore.getState().start(st.scenario, st.revision);
  };

  return (
    <article className="dash-card" aria-labelledby="cmp-title">
      <h3 id="cmp-title">{t('cmp.title')}</h3>
      <p className="muted small">{t('cmp.note')}</p>
      <details className="exp-method">
        <summary className="small">{t('cmp.method')}</summary>
        <p className="muted small">{t('cmp.method.text')}</p>
      </details>

      <p className="small">
        {baseline ? t('cmp.baseline', { time: time(baseline.at) }) : t('cmp.noBaseline')}
      </p>
      {baseline &&
        (changes.length > 0 ? (
          <>
            <p className="small">{t('cmp.changes')}</p>
            <ul className="small cmp-changes">
              {changes.map((c) => {
                const key = sectionKey(c.section);
                const ids = [...c.added, ...c.removed, ...c.changed];
                return (
                  <li key={c.section}>
                    <strong>{key ? t(key) : c.section}</strong>:{' '}
                    {ids.length > 0
                      ? t('cmp.change.counts', {
                          added: c.added.length,
                          removed: c.removed.length,
                          changed: c.changed.length,
                        })
                      : t('cmp.change.whole')}
                    {ids.length > 0 && ids.length <= 6 && (
                      <span className="muted"> ({ids.join(', ')})</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="muted small">{t('cmp.noChanges')}</p>
        ))}
      <p className="muted small">
        {t('cmp.frame', {
          n: scenario.experiment.replications,
          warmUp: formatHours(scenario.experiment.warmUpS / 3600, locale),
        })}
      </p>

      <div className="exp-actions cmp-actions" role="group" aria-labelledby="cmp-title">
        <button
          type="button"
          className={baseline ? undefined : 'primary'}
          aria-disabled={running}
          onClick={() => {
            if (!running) useComparisonStore.getState().capture(scenario);
          }}
        >
          {baseline ? t('cmp.recapture') : t('cmp.capture')}
        </button>
        {baseline && (
          <>
            <button
              key="start"
              ref={startRef}
              type="button"
              className="primary"
              aria-disabled={!canStart}
              onClick={start}
            >
              {t('cmp.start')}
            </button>
            {running && (
              <button
                key="cancel"
                ref={cancelRef}
                type="button"
                onFocus={() => {
                  cancelHadFocus.current = true;
                }}
                onBlur={() => {
                  cancelHadFocus.current = false;
                }}
                onClick={(e) => {
                  e.preventDefault();
                  cancelHadFocus.current = true;
                  cmp.cancel();
                }}
              >
                {t('cmp.cancel')}
              </button>
            )}
            <button
              type="button"
              aria-disabled={running}
              onClick={() => {
                if (!running) useComparisonStore.getState().clearBaseline();
              }}
            >
              {t('cmp.clear')}
            </button>
          </>
        )}
      </div>
      {busy && baseline && !running && <p className="muted small">{t('cmp.busy')}</p>}

      {running && (
        <div className="exp-progress">
          <progress
            max={cmp.total}
            value={cmp.done}
            aria-label={t('cmp.progress')}
            aria-valuetext={t('cmp.progress.text', { done: cmp.done, total: cmp.total })}
          />
          <span className="small" aria-hidden="true">
            {t('cmp.progress.text', { done: cmp.done, total: cmp.total })}
          </span>
        </div>
      )}
      <p className="small" role="status">
        {running && t('cmp.running', { n: cmp.total / 2, workers: cmp.workers })}
        {done && t('cmp.done', { n: cfg.replications, s: num(cmp.elapsedMs / 1000, 1) })}
        {cmp.status === 'cancelled' && t('cmp.cancelled')}
      </p>
      {cmp.status === 'error' && (
        <p className="error" role="alert">
          {t('cmp.error', { message: cmp.error ?? '' })}
        </p>
      )}

      {done && rows.length > 0 && (
        <div className={stale ? 'exp-result stale' : 'exp-result'}>
          {stale && (
            <p className="warn-note small" role="status">
              <span aria-hidden="true">⚠ </span>
              {t('cmp.stale')}
            </p>
          )}
          {(deadA > 0 || deadB > 0) && (
            <p className="error small" role="alert">
              {t('cmp.deadlock', { a: deadA, b: deadB, n: cfg.replications })}
            </p>
          )}
          {identical && <p className="small">{t('cmp.identical')}</p>}
          <p className="small">
            {t('cmp.summary', {
              better: count('better'),
              worse: count('worse'),
              other: count('different'),
              none: count('none'),
            })}
          </p>
          <div className="exp-table-wrap" role="region" aria-labelledby="cmp-title" tabIndex={0}>
            <table className="dash-table exp-table">
              <caption className="muted small">
                {t('cmp.caption', { n: cfg.replications, level })}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t('cmp.col.kpi')}</th>
                  <th scope="col">{t('cmp.col.a')}</th>
                  <th scope="col">{t('cmp.col.b')}</th>
                  <th scope="col">{t('cmp.col.diff')}</th>
                  <th scope="col">{t('cmp.col.ci')}</th>
                  <th scope="col">{t('cmp.col.rel')}</th>
                  <th scope="col" className="text">
                    {t('cmp.col.verdict')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((def, i) => {
                  const k = cmp.result[def.key];
                  if (!k) return null;
                  const pct = def.format === 'pct';
                  const sc = pct ? 100 : 1;
                  const digits = ciDigits(k.diff.halfWidth * sc, def.digits, k.meanA * sc);
                  const f = (v: number) => num(v * sc, digits);
                  const signed = (v: number) =>
                    `${v > 0 ? '+' : v < 0 ? '−' : '±'}${f(Math.abs(v))}`;
                  const v = verdicts[i] ?? 'none';
                  const direction = t(
                    def.better ? `cmp.direction.${def.better}` : 'cmp.direction.neutral',
                  );
                  return (
                    <tr key={def.key} className={def.sub ? 'sub' : undefined}>
                      <th scope="row">
                        {t(`kpi.${def.key}` as MessageKey)}{' '}
                        <span className="muted">[{unitOf(def)}]</span>
                      </th>
                      {([k.meanA, k.meanB] as const).map((m, j) => {
                        const runs = j === 0 ? cmp.runsA : cmp.runsB;
                        const high = def.warnHigh !== undefined && m > def.warnHigh;
                        return (
                          <td key={j}>
                            {high && (
                              <span
                                className="exp-rel-high"
                                title={t('cmp.warnHigh', { p: warnP(def) })}
                              >
                                <span aria-hidden="true">⚠ </span>
                                <span className="sr-only">
                                  {t('cmp.warnHigh', { p: warnP(def) })}:{' '}
                                </span>
                              </span>
                            )}
                            {f(m)}
                            {def.rare && (
                              <span className="muted exp-positive">
                                {t('cmp.positive', {
                                  k: runs.filter((r) => (r.kpis[def.key] ?? 0) > 0).length,
                                  n: runs.length,
                                })}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td>
                        {signed(k.diff.mean)}
                        {pct && ` ${t('exp.pp')}`}
                      </td>
                      <td>
                        [{f(k.diff.low)}; {f(k.diff.high)}]
                      </td>
                      <td>
                        {/* relativ nur für Mengen und Zeiten; nicht für Anteile (Pp.) und seltene Ereignisse */}
                        {pct || def.rare || k.rel === undefined || k.relHalfWidth === undefined
                          ? '–'
                          : `${k.rel > 0 ? '+' : k.rel < 0 ? '−' : '±'}${num(Math.abs(k.rel) * 100, 1)} % ± ${num(k.relHalfWidth * 100, 1)} %`}
                      </td>
                      <td className={`text cmp-verdict ${v}`} title={direction}>
                        <span aria-hidden="true">{VERDICT_ICON[v]} </span>
                        {t(`cmp.verdict.${v}`)}
                        {(v === 'better' || v === 'worse' || v === 'different') &&
                          isMinor(k, def) &&
                          ` (${t('cmp.minor')})`}
                        <span className="sr-only"> ({direction})</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            {t('cmp.minor.note', { rel: num(MINOR_REL * 100, 0), pp: num(MINOR_PP * 100, 1) })}
          </p>
          <p className="muted small">{t('cmp.none.note')}</p>
          {rows.some((d) => d.rare) && <p className="muted small">{t('cmp.rare.note')}</p>}
          {crn !== undefined && <p className="muted small">{t('cmp.crn', { r: num(crn, 2) })}</p>}
          <p className="muted small">{t('cmp.warmUpNote')}</p>
          {onlyIn.length > 0 && (
            <p className="muted small">{t('cmp.onlyIn', { keys: onlyIn.join(', ') })}</p>
          )}
          {resA && (
            <table className="dash-table exp-table cmp-resources">
              <caption className="muted small">{t('cmp.resources')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('cmp.col.kpi')}</th>
                  <th scope="col">A</th>
                  <th scope="col">B</th>
                </tr>
              </thead>
              <tbody>
                {vehicleTypes.map((name) => (
                  <tr key={name}>
                    <th scope="row">{t('cmp.resources.vehicles', { name })}</th>
                    <td>{resA.vehicles.get(name) ?? 0}</td>
                    <td>{resB.vehicles.get(name) ?? 0}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">{t('cmp.resources.area')}</th>
                  <td>{num(resA.occupiedM2, 0)}</td>
                  <td>{num(resB.occupiedM2, 0)}</td>
                </tr>
              </tbody>
            </table>
          )}
          <p className="muted small">{t('cmp.resources.costs')}</p>
        </div>
      )}
    </article>
  );
}
