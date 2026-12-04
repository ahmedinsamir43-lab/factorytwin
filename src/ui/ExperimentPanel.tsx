import { useState } from 'react';
import type { MessageKey } from '../i18n';
import {
  EXPERIMENT_CONFIDENCE,
  MAX_REPLICATIONS,
  MIN_REPLICATIONS,
  useExperimentStore,
} from '../store/experiment-store';
import { useScenarioStore } from '../store/scenario-store';
import { KPI_DEFS, type KpiDef } from './kpi-defs';
import { MAX_WARM_UP_H, WARM_UP_STEP_H, parseReplications, parseWarmUpH } from './experiment-input';
import { useNumberFormat, useT } from './useT';

function NumberField(props: {
  id: string;
  label: string;
  unit?: string;
  hint: string;
  value: string;
  valid: boolean;
  invalidText: string;
  disabled: boolean;
  step: number;
  min: number;
  max: number;
  onChange: (v: string) => void;
  onCommit: () => void;
}) {
  const hintId = `${props.id}-hint`;
  return (
    <div className="exp-field">
      <label htmlFor={props.id}>{props.label}</label>
      <span className="exp-input">
        <input
          id={props.id}
          type="number"
          inputMode="decimal"
          min={props.min}
          max={props.max}
          step={props.step}
          value={props.value}
          disabled={props.disabled}
          aria-invalid={!props.valid}
          aria-describedby={hintId}
          onChange={(e) => {
            props.onChange(e.target.value);
          }}
          onBlur={props.onCommit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') props.onCommit();
          }}
        />
        {props.unit && <span className="unit">{props.unit}</span>}
      </span>
      <span id={hintId} className={props.valid ? 'muted small' : 'error small'}>
        {props.valid ? props.hint : props.invalidText}
      </span>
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
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const exp = useExperimentStore();
  const reps = scenario?.experiment.replications ?? 10;
  const warmUpS = scenario?.experiment.warmUpS ?? 0;
  // Entwurf gilt nur, solange der Szenariowert unverändert ist (z. B. nach Rückgängig)
  const [repDraft, setRepDraft] = useState<{ base: number; text: string }>();
  const [warmDraft, setWarmDraft] = useState<{ base: number; text: string }>();
  const repText = repDraft?.base === reps ? repDraft.text : String(reps);
  const warmText = warmDraft?.base === warmUpS ? warmDraft.text : String(warmUpS / 3600);
  const setRepText = (text: string) => {
    setRepDraft({ base: reps, text });
  };
  const setWarmText = (text: string) => {
    setWarmDraft({ base: warmUpS, text });
  };

  if (!scenario) return null;
  const running = exp.status === 'running';
  const repValue = parseReplications(repText);
  const warmValue = parseWarmUpH(warmText);
  const level = num(EXPERIMENT_CONFIDENCE * 100, 0);

  const commitReps = () => {
    if (repValue !== undefined && repValue !== reps)
      useScenarioStore.getState().apply('Replikationen ändern', (d) => {
        d.experiment.replications = repValue;
      });
  };
  const commitWarm = () => {
    if (warmValue !== undefined && warmValue !== warmUpS)
      useScenarioStore.getState().apply('Einschwingphase ändern', (d) => {
        d.experiment.warmUpS = warmValue;
      });
  };
  const start = () => {
    commitReps();
    commitWarm();
    const st = useScenarioStore.getState();
    if (st.scenario) useExperimentStore.getState().start(st.scenario, st.revision);
  };

  const cfg = exp.config;
  const stale = cfg !== undefined && cfg.revision !== revision && exp.status !== 'running';
  const rows = KPI_DEFS.filter((d) => exp.summary[d.key] !== undefined);
  const missing = KPI_DEFS.filter(
    (d) => exp.summary[d.key] === undefined && exp.runs.some((r) => r.kpis[d.key] !== undefined),
  ).map((d) => t(`kpi.${d.key}` as MessageKey));
  const fmt = (def: KpiDef, v: number) =>
    def.format === 'pct' ? num(v * 100, def.digits + 1) : num(v, def.digits + 1);
  const unitOf = (def: KpiDef) => (def.unit === '' || def.unit === '%' ? def.unit : t(def.unit));

  return (
    <article className="dash-card" aria-labelledby="exp-title">
      <h3 id="exp-title">{t('exp.title')}</h3>
      <p className="muted small">{t('exp.note', { seed: scenario.experiment.seed, level })}</p>
      <form
        className="exp-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!running && repValue !== undefined && warmValue !== undefined) start();
        }}
      >
        <NumberField
          id="exp-reps"
          label={t('exp.replications')}
          hint={t('exp.replications.hint', { min: MIN_REPLICATIONS, max: MAX_REPLICATIONS })}
          value={repText}
          valid={repValue !== undefined}
          invalidText={t('exp.invalid', {
            range: t('exp.replications.hint', { min: MIN_REPLICATIONS, max: MAX_REPLICATIONS }),
          })}
          disabled={running}
          step={1}
          min={MIN_REPLICATIONS}
          max={MAX_REPLICATIONS}
          onChange={setRepText}
          onCommit={commitReps}
        />
        <NumberField
          id="exp-warmup"
          label={t('exp.warmUp')}
          unit="h"
          hint={t('exp.warmUp.hint', { max: MAX_WARM_UP_H })}
          value={warmText}
          valid={warmValue !== undefined}
          invalidText={t('exp.invalid', { range: t('exp.warmUp.hint', { max: MAX_WARM_UP_H }) })}
          disabled={running}
          step={WARM_UP_STEP_H}
          min={0}
          max={MAX_WARM_UP_H}
          onChange={setWarmText}
          onCommit={commitWarm}
        />
        <p className="muted small exp-runlength">
          {t('exp.runLength', { h: num(scenario.experiment.runLengthS / 3600, 1) })}
        </p>
        <div className="exp-actions">
          {running ? (
            <button
              type="button"
              onClick={() => {
                exp.cancel();
              }}
            >
              {t('exp.cancel')}
            </button>
          ) : (
            <button
              type="submit"
              className="primary"
              disabled={repValue === undefined || warmValue === undefined}
            >
              {t('exp.start')}
            </button>
          )}
        </div>
      </form>

      {(running || exp.status === 'done') && (
        <div className="exp-progress">
          <progress
            max={exp.total}
            value={exp.done}
            aria-label={t('exp.progress')}
            aria-valuetext={t('exp.progress.text', {
              done: exp.done,
              total: exp.total,
              workers: exp.workers,
            })}
          />
          <span className="small" aria-hidden="true">
            {t('exp.progress.text', { done: exp.done, total: exp.total, workers: exp.workers })}
          </span>
        </div>
      )}
      <p className="small" role="status">
        {exp.status === 'done' &&
          t('exp.done', { n: exp.runs.length, s: num(exp.elapsedMs / 1000, 1) })}
        {exp.status === 'cancelled' && t('exp.cancelled')}
      </p>
      {exp.status === 'error' && (
        <p className="error" role="alert">
          {t('exp.error', { message: exp.error ?? '' })}
        </p>
      )}
      {stale && <p className="warn-note small">{t('exp.stale')}</p>}

      {exp.status === 'done' && cfg && rows.length > 0 && (
        <>
          <p className="muted small">
            {t('exp.config', {
              n: cfg.replications,
              warmUp: num(cfg.warmUpS / 3600, 2),
              runLength: num(cfg.runLengthS / 3600, 1),
              seed: cfg.seed,
            })}
          </p>
          <div className="exp-table-wrap">
            <table className="dash-table">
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
                  <th scope="col" className="text">
                    {t('exp.col.unit')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((def) => {
                  const ci = exp.summary[def.key];
                  if (!ci) return null;
                  const rel = ci.mean !== 0 ? ci.halfWidth / Math.abs(ci.mean) : undefined;
                  return (
                    <tr key={def.key}>
                      <th scope="row">{t(`kpi.${def.key}` as MessageKey)}</th>
                      <td>{fmt(def, ci.mean)}</td>
                      <td>{fmt(def, ci.halfWidth)}</td>
                      <td>{fmt(def, ci.low)}</td>
                      <td>{fmt(def, ci.high)}</td>
                      <td>{rel === undefined ? '–' : `${num(rel * 100, 1)} %`}</td>
                      <td className="text">{unitOf(def)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">{t('exp.rel.note')}</p>
          {missing.length > 0 && (
            <p className="muted small">{t('exp.notShown', { keys: missing.join(', ') })}</p>
          )}
        </>
      )}
    </article>
  );
}
