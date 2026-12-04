import { useEffect, useId, useRef } from 'react';
import demoJson from '../../scenarios/demo-cockpit.json';
import { validateScenario } from '../io/scenario-json';
import { useComparisonStore } from '../store/comparison-store';
import { useExperimentStore } from '../store/experiment-store';
import { useMissionStore } from '../store/mission-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { TOUR_STEPS, stepAfter, type TourAction } from './tour';
import { useT } from './useT';

function runAction(kind: TourAction): void {
  const ui = useUiStore.getState();
  switch (kind) {
    case 'loadDemo': {
      const r = validateScenario(demoJson);
      if (!r.ok) return;
      useRunStore.getState().reset();
      useExperimentStore.getState().reset();
      useComparisonStore.getState().reset();
      useMissionStore.getState().abort();
      useScenarioStore.getState().load(r.scenario);
      ui.select(undefined);
      ui.setView('layout');
      return;
    }
    case 'startRun': {
      const sc = useScenarioStore.getState().scenario;
      if (!sc) return;
      ui.setView('layout');
      ui.setTool('select');
      const run = useRunStore.getState();
      if (run.status === 'idle') run.start(sc);
      useRunStore.getState().play();
      return;
    }
    case 'openMissions': {
      const list = document.querySelector('.mission-list');
      if (list instanceof HTMLDetailsElement) list.open = true;
      return;
    }
    case 'showAnalysis':
      ui.setView('analysis');
      return;
    case 'showLayout':
      ui.setView('layout');
      return;
  }
}

/**
 * Geführte Einführung (US-406): nicht modale Karte mit fünf Schritten entlang des
 * Demo-Drehbuchs. Der beschriebene Bereich wird hervorgehoben; die Oberfläche bleibt bedienbar.
 * Escape oder „Überspringen“ beendet die Einführung.
 */
export function GuidedTour({
  step,
  onStep,
  onClose,
}: {
  step: number;
  onStep: (step: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const s = TOUR_STEPS[step];

  // Hervorhebung des Zielbereichs; das Ziel kann erst nach einer Aktion erscheinen
  useEffect(() => {
    if (!s) return;
    let el: Element | null = null;
    const mark = () => {
      const next = document.querySelector(s.target);
      if (next === el) return;
      el?.classList.remove('tour-target');
      el = next;
      el?.classList.add('tour-target');
    };
    mark();
    const timer = window.setInterval(mark, 400);
    return () => {
      window.clearInterval(timer);
      el?.classList.remove('tour-target');
    };
  }, [s]);

  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  if (!s) return null;
  const next = stepAfter(step, 1);
  return (
    <section
      className="tour-card"
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
    >
      <p className="tour-progress small muted">
        {t('tour.progress', { n: step + 1, total: TOUR_STEPS.length })}
      </p>
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>
        {t(s.title)}
      </h2>
      <p id={`${id}-text`} className="small">
        {t(s.text)}
      </p>
      {s.action && (
        <p>
          <button
            type="button"
            onClick={() => {
              if (s.action) runAction(s.action.kind);
            }}
          >
            {t(s.action.label)}
          </button>
        </p>
      )}
      <div className="tour-nav">
        <button type="button" className="link" onClick={onClose}>
          {t('tour.skip')}
        </button>
        <span className="tour-steps">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => {
              onStep(stepAfter(step, -1) ?? 0);
            }}
          >
            {t('tour.back')}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              if (next === undefined) onClose();
              else onStep(next);
            }}
          >
            {t(next === undefined ? 'tour.finish' : 'tour.next')}
          </button>
        </span>
      </div>
    </section>
  );
}
