import { useEffect, useRef } from 'react';
import demoJson from '../../scenarios/demo-cockpit.json';
import { checkConstraints } from '../game/constraints';
import { investmentTotal, investments } from '../game/costs';
import { MISSIONS } from '../game/missions';
import { messageKeys, type MessageKey } from '../i18n';
import { validateScenario } from '../io/scenario-json';
import { useComparisonStore } from '../store/comparison-store';
import { useExperimentStore } from '../store/experiment-store';
import { useMissionStore } from '../store/mission-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import {
  actionText,
  briefParams,
  constraintActual,
  constraintText,
  deltaText,
  disruptionText,
  eur,
  formatGoalValue,
  goalFormat,
  goalText,
  investmentText,
  opText,
} from './mission-text';

const KNOWN_KEYS = new Set(messageKeys('de'));

/** Basisszenario aller Missionen (Demo-Szenario). */
const DEMO_BASE = (() => {
  const r = validateScenario(demoJson);
  return r.ok ? r.scenario : undefined;
})();

/** Definition einer Zielkennzahl für den Tooltip (Kernkennzahl oder Kostenkennzahl). */
function goalDefKey(kpi: string): MessageKey | undefined {
  if (kpi.startsWith('game.')) return 'mission.cost.def';
  const key = `kpi.${kpi}.def`;
  return KNOWN_KEYS.has(key) ? (key as MessageKey) : undefined;
}

/** Öffnet das Panel der Planungsparameter und setzt den Fokus darauf (UI-Review US-402 H2). */
function focusLevers() {
  const el = document.getElementById('lever-panel');
  if (!(el instanceof HTMLDetailsElement)) return;
  el.open = true;
  el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  el.querySelector('summary')?.focus();
}
import { useNumberFormat, useT } from './useT';

function startMission(id: string, confirmText: string) {
  if (useScenarioStore.getState().past.length > 0 && !window.confirm(confirmText)) return;
  const r = validateScenario(demoJson);
  if (!r.ok) return;
  useRunStore.getState().reset();
  useExperimentStore.getState().reset();
  useComparisonStore.getState().reset();
  useUiStore.getState().select(undefined);
  useMissionStore.getState().start(id, r.scenario);
}

/**
 * Missionen (US-402): Auswahl, Auftrag mit Zielen, Restriktionen und Investitionsbudget, Prüfung
 * des Planungsstands über Replikationen mit gemeinsamen Zufallszahlen und Score mit
 * Aufschlüsselung. Die Restriktionen erzwingt der Szenario-Store; abgelehnte Änderungen
 * erscheinen hier als Meldung.
 */
export function MissionPanel() {
  const t = useT();
  const num = useNumberFormat();
  const m = useMissionStore();
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const runIdle = useRunStore((s) => s.status === 'idle');
  const heading = useRef<HTMLHeadingElement>(null);
  const chooser = useRef<HTMLElement>(null);
  const activeId = m.mission?.id;
  const prevId = useRef(activeId);
  // Fokus nach Start auf den Auftrag, nach dem Beenden auf die Auswahl (UI-Review US-402 H6)
  useEffect(() => {
    if (prevId.current === activeId) return;
    if (activeId) heading.current?.focus();
    else if (prevId.current) chooser.current?.focus();
    prevId.current = activeId;
  }, [activeId]);

  if (!m.mission || !m.baseline) {
    return (
      <section className="panel mission" aria-labelledby="mission-title">
        <h2 id="mission-title">{t('mission.title')}</h2>
        <details className="mission-list">
          <summary ref={chooser}>{t('mission.choose', { n: MISSIONS.length })}</summary>
          <p className="muted small">
            {t('mission.intro', { n: demoJson.experiment.replications })}
          </p>
          <ul>
            {MISSIONS.map((ms) => {
              const title = t(`mission.${ms.id}.title` as MessageKey);
              const best = m.best[ms.id];
              return (
                <li key={ms.id}>
                  <strong>{title}</strong>
                  <p className="small">
                    {t(
                      `mission.${ms.id}.brief` as MessageKey,
                      // Basisszenario der Mission, nicht das geladene (UI-Review Nachprüfung H1)
                      briefParams(t, num, ms, DEMO_BASE),
                    )}
                  </p>
                  <div className="mission-start">
                    <button
                      aria-label={t('mission.start.aria', { title })}
                      onClick={() => {
                        startMission(ms.id, t('mission.confirmStart'));
                      }}
                    >
                      {t('mission.start')}
                    </button>
                    {best !== undefined && (
                      <span className="small muted">{t('mission.best', { score: best })}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="muted small">{t('mission.startNote')}</p>
        </details>
      </section>
    );
  }

  const { mission, baseline, evaluation } = m;
  const live = scenario ? checkConstraints(mission, baseline, scenario) : [];
  const items = scenario ? investments(baseline, scenario) : [];
  const invest = investmentTotal(items);
  const budget = mission.constraints.find((c) => c.kind === 'maxBudget');
  const budgetEur = budget?.kind === 'maxBudget' ? budget.eur : undefined;
  const stale = evaluation !== undefined && m.evaluatedRevision !== revision;
  const running = m.status === 'running';
  const resultOf = (i: number) => (stale ? undefined : evaluation?.goals[i]);
  const reps = baseline.experiment.replications;

  return (
    <section className="panel mission" aria-labelledby="mission-title">
      <h2 id="mission-title" ref={heading} tabIndex={-1}>
        {t('mission.title')}: {t(`mission.${mission.id}.title` as MessageKey)}
      </h2>
      <p className="small">
        {t(`mission.${mission.id}.brief` as MessageKey, briefParams(t, num, mission, baseline))}
      </p>
      <p className="small">
        <button type="button" className="link" onClick={focusLevers}>
          {t('mission.levers')}
        </button>
      </p>

      <h3 className="mission-h">{t('mission.goals')}</h3>
      <ul className="mission-goals">
        {mission.goals.map((g, i) => {
          const r = resultOf(i);
          const fmt = (v: number) => formatGoalValue(t, num, g.kpi, v);
          const f = goalFormat(g.kpi);
          const def = goalDefKey(g.kpi);
          return (
            <li
              key={g.kpi}
              className={r ? (r.met ? 'is-ok' : 'is-bad') : undefined}
              title={def ? t(def) : undefined}
            >
              {r && (
                <span aria-hidden="true" className="mission-mark">
                  {r.met ? '✓' : '✕'}{' '}
                </span>
              )}
              {goalText(t, num, g)}
              {r && (
                <>
                  <span className="sr-only">
                    {' '}
                    – {t(r.met ? 'mission.result.met' : 'mission.result.notMet')}
                  </span>
                  <span className="small muted mission-value">
                    {t('mission.result.value', {
                      base: fmt(r.baselineMean).value,
                      delta: f.pct
                        ? deltaText(num, r.baselineMean * 100, r.mean * 100, f.digits, 'Pp.')
                        : deltaText(num, r.baselineMean, r.mean, f.digits),
                      mean: fmt(r.mean).value,
                      low: fmt(Math.max(0, r.low)).value,
                      high: fmt(r.high).value,
                      unit: fmt(r.mean).unit,
                      op: opText(g.op),
                      target: `${fmt(r.targetValue).value} ${fmt(r.targetValue).unit}`.trim(),
                    })}
                  </span>
                  {r.meanOnly && (
                    <span className="small mission-value">{t('mission.result.meanOnly')}</span>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="small muted">
        {t('mission.goals.period', {
          h: num(baseline.experiment.runLengthS / 3600, 0),
          n: reps,
        })}
      </p>

      {mission.disruptions && mission.disruptions.length > 0 && scenario && (
        <>
          <h3 className="mission-h">{t('mission.disruptions')}</h3>
          <ul className="small mission-disruptions">
            {mission.disruptions.map((d, i) => (
              <li key={i}>
                <span aria-hidden="true">⚡ </span>
                {disruptionText(t, num, d, scenario)}
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="mission-h">{t('mission.constraints')}</h3>
      <ul className="mission-constraints">
        {live.map((c, i) => {
          const actual = constraintActual(num, c);
          return (
            <li key={i} className={c.ok ? 'is-ok' : 'is-bad'}>
              <span aria-hidden="true" className="mission-mark">
                {c.ok ? '✓' : '✕'}{' '}
              </span>
              {scenario ? constraintText(t, num, c, scenario) : c.constraint.kind}
              <span className="sr-only"> – {t(c.ok ? 'mission.c.ok' : 'mission.c.violated')}</span>
              {!c.ok && actual && (
                <span className="small muted"> ({t('mission.c.actual', { actual })})</span>
              )}
            </li>
          );
        })}
      </ul>

      <h3 className="mission-h">{t('mission.budget')}</h3>
      {budgetEur !== undefined && budgetEur > 0 && (
        <meter
          className="mission-meter"
          min={0}
          max={budgetEur}
          value={Math.min(invest, budgetEur)}
          aria-label={t('mission.budget')}
        />
      )}
      {budgetEur === 0 && items.length === 0 ? (
        <p className="small muted">{t('mission.budget.zero')}</p>
      ) : (
        <p className="small">
          {budgetEur !== undefined
            ? t('mission.budget.used', { eur: eur(num, invest), budget: eur(num, budgetEur) })
            : eur(num, invest)}
        </p>
      )}
      {items.length === 0 ? (
        budgetEur !== 0 && <p className="small muted">{t('mission.budget.none')}</p>
      ) : (
        <ul className="small mission-invest">
          {items.map((it) => (
            <li key={`${it.kind}:${it.ref}`}>
              {scenario ? investmentText(t, it, scenario) : it.ref}: {eur(num, it.eur)}
            </li>
          ))}
        </ul>
      )}

      <div className="mission-actions">
        {running ? (
          <>
            <p className="small" role="status">
              {t('mission.checking', {
                done: m.done,
                total: m.total,
                phase: t(
                  m.phase === 'baseline' ? 'mission.phase.baseline' : 'mission.phase.candidate',
                ),
              })}
            </p>
            <progress max={m.total} value={m.done} aria-label={t('mission.check')} />
            <button
              onClick={() => {
                useMissionStore.getState().cancel();
              }}
            >
              {t('mission.cancel')}
            </button>
          </>
        ) : (
          <button
            className="primary"
            disabled={!scenario || !runIdle}
            aria-describedby={runIdle ? undefined : 'mission-run-loaded'}
            onClick={() => {
              if (scenario) useMissionStore.getState().check(scenario, revision);
            }}
          >
            {t('mission.check')}
          </button>
        )}
        {!running && !runIdle && (
          <p className="small" id="mission-run-loaded">
            {t('mission.runLoaded')}{' '}
            <button
              type="button"
              onClick={() => {
                useRunStore.getState().reset();
              }}
            >
              {t('mission.resetRun')}
            </button>
          </p>
        )}
        {!running && <p className="muted small">{t('mission.check.hint', { n: reps })}</p>}
        {m.status === 'cancelled' && <p className="small muted">{t('mission.cancelled')}</p>}
        {m.status === 'error' && (
          <p className="error small" role="alert">
            {t('mission.error', { message: m.error ?? '' })}
          </p>
        )}
      </div>

      {evaluation && (
        <div className={stale ? 'mission-result is-stale' : 'mission-result'}>
          {stale && (
            <p className="warn-note small">
              <span aria-hidden="true">⚠ </span>
              {t('mission.stale')}
            </p>
          )}
          <p
            className={evaluation.passed ? 'welch-ok mission-verdict' : 'mission-verdict'}
            role="status"
          >
            <span aria-hidden="true">{evaluation.passed ? '✓ ' : 'ℹ '}</span>
            {t(evaluation.passed ? 'mission.passed' : 'mission.failed')} –{' '}
            {t('mission.score', { total: evaluation.score.total, max: evaluation.score.max })}
            {stale && <> {t('mission.staleTag')}</>}
          </p>
          <p className="small">
            {t('mission.score.goals', {
              pts: evaluation.score.goals,
              max: mission.scoring.goalPoints,
            })}{' '}
            ·{' '}
            {t('mission.score.cost', {
              pts: evaluation.score.cost,
              max: mission.scoring.costPoints,
            })}{' '}
            ·{' '}
            {t('mission.score.budget', {
              pts: evaluation.score.budget,
              max: mission.scoring.budgetPoints,
            })}
          </p>
          <p className="small" title={t('mission.cost.def')}>
            {t('mission.cost', {
              cand: `${num(evaluation.costPerUnit.candidate, 2)} ${t('unit.eurPerUnit')}`,
              base: num(evaluation.costPerUnit.baseline, 2),
              delta: deltaText(
                num,
                evaluation.costPerUnit.baseline,
                evaluation.costPerUnit.candidate,
                2,
                '€',
              ),
            })}
          </p>
          <details className="small">
            <summary>{t('mission.howScored')}</summary>
            <p className="muted">{t('mission.cost.def')}</p>
            <p className="muted">
              {t('mission.score.def', { span: `${num(mission.scoring.costSpan * 100, 0)} %` })}
            </p>
          </details>
        </div>
      )}

      <button
        className="mission-abort"
        onClick={() => {
          if (window.confirm(t('mission.confirmAbort'))) useMissionStore.getState().abort();
        }}
      >
        {t('mission.abort')}
      </button>
    </section>
  );
}

/**
 * Meldung zu einer Änderung, die eine Missionsrestriktion verletzt hätte. Sie steht fest oben
 * in der Seitenleiste, damit sie auch beim Bearbeiten der Planungsparameter sichtbar ist.
 */
export function RejectionNotice() {
  const t = useT();
  const num = useNumberFormat();
  const rejection = useScenarioStore((s) => s.rejection);
  const scenario = useScenarioStore((s) => s.scenario);
  if (!rejection) return null;
  return (
    <p key={rejection.seq} className="warn-note small mission-rejected" role="alert">
      {t('mission.rejected', {
        action:
          rejection.action && scenario
            ? actionText(t, rejection.action, scenario)
            : rejection.label,
        reasons: rejection.reasons
          .map((r) => {
            const actual = constraintActual(num, r);
            const text = scenario ? constraintText(t, num, r, scenario) : r.constraint.kind;
            return actual ? `${text} (${t('mission.c.actual', { actual })})` : text;
          })
          .join('; '),
      })}{' '}
      <button
        className="link"
        onClick={() => {
          useScenarioStore.getState().dismissRejection();
        }}
      >
        {t('menu.dismiss')}
      </button>
    </p>
  );
}
