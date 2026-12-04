import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '../i18n';
import {
  EXPERIMENT_CONFIDENCE,
  MAX_REPLICATIONS,
  MIN_REPLICATIONS,
  RECOMMENDED_REPLICATIONS,
  useExperimentStore,
} from '../store/experiment-store';
import { useComparisonStore } from '../store/comparison-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import {
  MAX_WARM_UP_H,
  MIN_SENSIBLE_WARM_UP_H,
  REL_HALF_WIDTH_TARGET,
  ciDigits,
  formatHours,
  parseReplications,
  parseWarmUpH,
  spread,
} from './experiment-input';
import { CsvExport } from './CsvExport';
import { WELCH_CARD_ID, WelchCard } from './WelchCard';
import { experimentRunsCsv, experimentSummaryCsv, kpiCsvFileName } from './kpi-csv';
import { KPI_DEFS, type KpiDef } from './kpi-defs';
import { useNumberFormat, useT } from './useT';

function TextField(props: {
  id: string;
  label: string;
  unit?: string;
  hint: string;
  warning?: string | undefined;
  value: string;
  valid: boolean;
  invalidText: string;
  locked: boolean;
  inputMode: 'numeric' | 'decimal';
  onChange: (v: string) => void;
  onCommit: () => void;
}) {
  const hintId = `${props.id}-hint`;
  const warnId = `${props.id}-warn`;
  return (
    <div className="exp-field">
      <label htmlFor={props.id}>{props.label}</label>
      <span className="exp-input">
        {/* Text statt number: Dezimalkomma bleibt erhalten, nur der eigene Parser entscheidet (H1) */}
        <input
          id={props.id}
          type="text"
          inputMode={props.inputMode}
          autoComplete="off"
          value={props.value}
          readOnly={props.locked}
          aria-disabled={props.locked}
          aria-invalid={!props.valid}
          aria-describedby={props.warning ? `${hintId} ${warnId}` : hintId}
          onChange={(e) => {
            props.onChange(e.target.value);
          }}
          onBlur={props.onCommit}
          onKeyDown={(e) => {
            // Enter übernimmt nur den Wert; gestartet wird ausschließlich über die Schaltfläche (H2)
            if (e.key === 'Enter') props.onCommit();
          }}
        />
        {props.unit && <span className="unit">{props.unit}</span>}
      </span>
      <span id={hintId} className={props.valid ? 'muted small' : 'error small'}>
        {props.valid ? props.hint : props.invalidText}
      </span>
      {props.valid && props.warning && (
        <span id={warnId} className="small exp-hint-warn">
          {props.warning}
        </span>
      )}
    </div>
  );
}

/**
 * Replikationsversuch (US-302): Anzahl der Replikationen und Einschwingphase einstellen,
 * Versuch im Worker-Pool starten, Fortschritt verfolgen und je Kennzahl Mittelwert und
 * Konfidenzintervall ablesen.
 */
export default function ExperimentPanel() {
  const t = useT();
  const num = useNumberFormat();
  const locale = useUiStore((s) => s.locale);
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const runStatus = useRunStore((s) => s.status);
  const cmpRunning = useComparisonStore((s) => s.status === 'running');
  const exp = useExperimentStore();
  const reps = scenario?.experiment.replications ?? RECOMMENDED_REPLICATIONS;
  const warmUpS = scenario?.experiment.warmUpS ?? 0;
  // Entwurf gilt nur, solange der Szenariowert unverändert ist (z. B. nach Rückgängig)
  const [repDraft, setRepDraft] = useState<{ base: number; text: string }>();
  const [warmDraft, setWarmDraft] = useState<{ base: number; text: string }>();
  const startRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const focusCancel = useRef(false);
  const cancelHadFocus = useRef(false);
  const running = exp.status === 'running';

  // Fokus gezielt führen: nach Start auf „Abbrechen“, nach Ende zurück auf „Versuch starten“ (H2)
  useEffect(() => {
    if (running && focusCancel.current) {
      focusCancel.current = false;
      cancelRef.current?.focus();
    } else if (!running && cancelHadFocus.current) {
      cancelHadFocus.current = false;
      startRef.current?.focus();
    }
  }, [running]);

  if (!scenario) return null;
  const repText = repDraft?.base === reps ? repDraft.text : String(reps);
  const warmText =
    warmDraft?.base === warmUpS ? warmDraft.text : formatHours(warmUpS / 3600, locale);
  const locked = running || cmpRunning || runStatus !== 'idle';
  const repValue = parseReplications(repText);
  const warmValue = parseWarmUpH(warmText);
  const level = num(EXPERIMENT_CONFIDENCE * 100, 0);
  const relTarget = num(REL_HALF_WIDTH_TARGET * 100, 0);
  const repRange = t('exp.replications.hint', { min: MIN_REPLICATIONS, max: MAX_REPLICATIONS });
  const warmRange = t('exp.warmUp.hint', { max: MAX_WARM_UP_H });

  const commitReps = () => {
    if (!locked && repValue !== undefined && repValue !== reps)
      useScenarioStore.getState().apply('Replikationen ändern', (d) => {
        d.experiment.replications = repValue;
      });
  };
  const commitWarm = () => {
    if (!locked && warmValue !== undefined && warmValue !== warmUpS)
      useScenarioStore.getState().apply('Einschwingphase ändern', (d) => {
        d.experiment.warmUpS = warmValue;
      });
  };
  const canStart = !locked && repValue !== undefined && warmValue !== undefined;
  const start = () => {
    if (!canStart) return;
    commitReps();
    commitWarm();
    const st = useScenarioStore.getState();
    if (!st.scenario) return;
    focusCancel.current = true;
    useExperimentStore.getState().start(st.scenario, st.revision);
  };

  const cfg = exp.config;
  const done = exp.status === 'done' && cfg !== undefined;
  const stale = done && cfg.revision !== revision;
  const rows = KPI_DEFS.filter((d) => exp.summary[d.key] !== undefined);
  const missing = KPI_DEFS.filter(
    (d) => exp.summary[d.key] === undefined && exp.runs.some((r) => r.kpis[d.key] !== undefined),
  ).map((d) => t(`kpi.${d.key}` as MessageKey));
  const deadlockRuns = exp.runs.filter((r) => (r.kpis['traffic.deadlocksOpen'] ?? 0) > 0).length;
  const scale = (def: KpiDef) => (def.format === 'pct' ? 100 : 1);
  const unitOf = (def: KpiDef) =>
    def.unit === '' ? t('exp.count') : def.unit === '%' ? '%' : t(def.unit);
  const anyClipped = rows.some((d) => (exp.summary[d.key]?.low ?? 0) < 0);

  return (
    <article className="dash-card" aria-labelledby="exp-title">
      <h3 id="exp-title">{t('exp.title')}</h3>
      <p className="muted small">{t('exp.note', { level })}</p>
      <details className="exp-method">
        <summary className="small">{t('exp.method')}</summary>
        <p className="muted small">{t('exp.method.text', { seed: scenario.experiment.seed })}</p>
      </details>
      <div className="exp-form" role="group" aria-labelledby="exp-title">
        <TextField
          id="exp-reps"
          label={t('exp.replications')}
          hint={repRange}
          warning={
            repValue !== undefined && repValue < RECOMMENDED_REPLICATIONS
              ? t('exp.replications.few', { n: RECOMMENDED_REPLICATIONS })
              : undefined
          }
          value={repText}
          valid={repValue !== undefined}
          invalidText={t('exp.invalid', { range: repRange })}
          locked={locked}
          inputMode="numeric"
          onChange={(text) => {
            setRepDraft({ base: reps, text });
          }}
          onCommit={commitReps}
        />
        <TextField
          id="exp-warmup"
          label={t('exp.warmUp')}
          unit="h"
          hint={warmRange}
          warning={
            warmValue !== undefined && warmValue < MIN_SENSIBLE_WARM_UP_H * 3600
              ? t('exp.warmUp.short', { h: formatHours(MIN_SENSIBLE_WARM_UP_H, locale) })
              : undefined
          }
          value={warmText}
          valid={warmValue !== undefined}
          invalidText={t('exp.invalid', { range: warmRange })}
          locked={locked}
          inputMode="decimal"
          onChange={(text) => {
            setWarmDraft({ base: warmUpS, text });
          }}
          onCommit={commitWarm}
        />
        <p className="muted small exp-runlength">
          {t('exp.runLength', {
            h: formatHours(scenario.experiment.runLengthS / 3600, locale),
          })}
          {done && exp.runs.some((r) => r.trace) && (
            <>
              {' · '}
              {/* Sprung zur Welch-Karte: öffnet sie und setzt den Fokus (UI-Review US-307 H2) */}
              <button
                type="button"
                className="link"
                onClick={() => {
                  useUiStore.getState().setWelch({ open: true });
                  requestAnimationFrame(() => {
                    const el = document.getElementById(WELCH_CARD_ID);
                    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    el?.querySelector('summary')?.focus();
                  });
                }}
              >
                {t('welch.jump')}
              </button>
            </>
          )}
        </p>
        <div className="exp-actions">
          {/* Getrennte, stabile Schaltflächen ohne Formular-Submit (K1) */}
          <button
            key="start"
            ref={startRef}
            type="button"
            className="primary"
            aria-disabled={!canStart}
            onClick={start}
          >
            {t('exp.start')}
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
                exp.cancel();
              }}
            >
              {t('exp.cancel')}
            </button>
          )}
        </div>
      </div>
      <p className="muted small">
        {cmpRunning
          ? t('exp.lockedCmp')
          : runStatus !== 'idle' && !running
            ? t('exp.locked')
            : t('exp.settingsNote')}
      </p>

      {running && (
        <div className="exp-progress">
          <progress
            max={exp.total}
            value={exp.done}
            aria-label={t('exp.progress')}
            aria-valuetext={t('exp.progress.text', { done: exp.done, total: exp.total })}
          />
          <span className="small" aria-hidden="true">
            {t('exp.progress.text', { done: exp.done, total: exp.total })}
          </span>
        </div>
      )}
      <p className="small" role="status">
        {running && t('exp.running', { n: exp.total, workers: exp.workers })}
        {exp.status === 'done' &&
          t('exp.done', { n: exp.runs.length, s: num(exp.elapsedMs / 1000, 1) })}
        {exp.status === 'cancelled' && t('exp.cancelled', { done: exp.done, total: exp.total })}
      </p>
      {exp.status === 'error' && (
        <p className="error" role="alert">
          {t('exp.error', { message: exp.error ?? '' })}
        </p>
      )}

      {done && rows.length > 0 && (
        <div className={stale ? 'exp-result stale' : 'exp-result'}>
          {stale && (
            <p className="warn-note small" role="status">
              <span aria-hidden="true">⚠ </span>
              {t('exp.stale')}
            </p>
          )}
          {deadlockRuns > 0 && (
            <p className="error small" role="alert">
              {t('exp.deadlock', { k: deadlockRuns, n: exp.runs.length })}
            </p>
          )}
          <p className="muted small">
            {t('exp.config', {
              n: cfg.replications,
              warmUp: formatHours(cfg.warmUpS / 3600, locale),
              runLength: formatHours(cfg.runLengthS / 3600, locale),
              seed: cfg.seed,
            })}
          </p>
          <div className="exp-table-wrap" role="region" aria-labelledby="exp-title" tabIndex={0}>
            <table className="dash-table exp-table">
              <caption className="muted small">
                {t('exp.caption', { n: cfg.replications, level })}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t('exp.col.kpi')}</th>
                  <th scope="col">{t('exp.col.mean')}</th>
                  <th scope="col">{t('exp.col.half')}</th>
                  <th scope="col">{t('exp.col.low')}</th>
                  <th scope="col">{t('exp.col.high')}</th>
                  <th scope="col">{t('exp.col.rel')}</th>
                  <th scope="col">{t('exp.col.spread')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((def) => {
                  const ci = exp.summary[def.key];
                  if (!ci) return null;
                  const k = scale(def);
                  const digits = ciDigits(ci.halfWidth * k, def.digits, ci.mean * k);
                  const f = (v: number) => num(v * k, digits);
                  const rel = ci.mean !== 0 ? ci.halfWidth / Math.abs(ci.mean) : undefined;
                  const relHigh =
                    rel !== undefined &&
                    rel > REL_HALF_WIDTH_TARGET &&
                    def.format === 'num' &&
                    !def.rare;
                  const clipped = ci.low < 0;
                  const sp = spread(exp.runs, def.key);
                  return (
                    <tr key={def.key} className={def.sub ? 'sub' : undefined}>
                      <th scope="row">
                        {t(`kpi.${def.key}` as MessageKey)}{' '}
                        <span className="muted">[{unitOf(def)}]</span>
                      </th>
                      <td>{f(ci.mean)}</td>
                      <td>
                        {f(ci.halfWidth)}
                        {def.format === 'pct' && ` ${t('exp.pp')}`}
                      </td>
                      <td>
                        {clipped ? (
                          <span title={t('exp.clipped')}>
                            {f(0)}
                            <span aria-hidden="true">*</span>
                            <span className="sr-only"> ({t('exp.clipped')})</span>
                          </span>
                        ) : (
                          f(ci.low)
                        )}
                      </td>
                      <td>{f(ci.high)}</td>
                      <td>
                        {rel === undefined ? (
                          '–'
                        ) : relHigh ? (
                          <span className="exp-rel-high" title={t('exp.relHigh', { p: relTarget })}>
                            <span aria-hidden="true">⚠ </span>
                            {num(rel * 100, 1)} %
                            <span className="sr-only"> ({t('exp.relHigh', { p: relTarget })})</span>
                          </span>
                        ) : (
                          `${num(rel * 100, 1)} %`
                        )}
                      </td>
                      <td>
                        {f(sp.min)} – {f(sp.max)}
                        {def.rare && (
                          <span className="muted exp-positive">
                            {t('exp.positive', { k: sp.positive, n: sp.n })}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">{t('exp.rel.note', { p: relTarget })}</p>
          {(anyClipped || rows.some((d) => d.rare)) && (
            <p className="muted small">{t('exp.rare.note')}</p>
          )}
          {missing.length > 0 && (
            <p className="muted small">{t('exp.notShown', { keys: missing.join(', ') })}</p>
          )}
          {/* Welch-Karte direkt nach dem Ergebnis, vor dem Export (UI-Review US-307 H2) */}
          <WelchCard
            runs={exp.runs}
            warmUpS={cfg.warmUpS}
            scenario={cfg.scenario}
            stale={stale}
            currentWarmUpS={warmUpS}
          />
          <CsvExport
            scenario={cfg.scenario}
            {...(stale ? { note: t('csv.stale') } : {})}
            actions={[
              {
                id: 'summary',
                label: t('csv.summary'),
                fileName: (ctx) =>
                  kpiCsvFileName(
                    cfg.scenario,
                    'experiment_summary',
                    cfg.seed,
                    exp.runs.length,
                    ctx.modelHash,
                  ),
                build: (ctx) =>
                  experimentSummaryCsv(ctx, cfg, exp.runs, exp.summary, EXPERIMENT_CONFIDENCE),
              },
              {
                id: 'runs',
                label: t('csv.runs'),
                fileName: (ctx) =>
                  kpiCsvFileName(
                    cfg.scenario,
                    'experiment_replications',
                    cfg.seed,
                    exp.runs.length,
                    ctx.modelHash,
                  ),
                build: (ctx) => experimentRunsCsv(ctx, cfg, exp.runs),
              },
            ]}
          />
        </div>
      )}
    </article>
  );
}
