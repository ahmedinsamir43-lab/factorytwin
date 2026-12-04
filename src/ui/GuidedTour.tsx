import { useEffect, useId, useRef } from 'react';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { TOUR_STEPS, stepAfter, type TourAction } from './tour';
import { useT } from './useT';

function runAction(kind: TourAction, loadDemo: () => void): void {
  const ui = useUiStore.getState();
  switch (kind) {
    case 'loadDemo':
      // dieselbe Funktion wie im Kopf, mit Rückfrage vor Verlust des Bearbeitungsstands (UI-Review H1)
      loadDemo();
      ui.setView('layout');
      return;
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
  onLoadDemo,
}: {
  step: number;
  onStep: (step: number) => void;
  onClose: () => void;
  onLoadDemo: () => void;
}) {
  const t = useT();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLElement>(null);
  const hasScenario = useScenarioStore((st) => st.scenario !== undefined);
  const s = TOUR_STEPS[step];

  // Zielbereich sichtbar machen, z. B. die Layoutansicht für den Materialfluss (UI-Review M3)
  useEffect(() => {
    if (s?.view) useUiStore.getState().setView(s.view);
  }, [s]);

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
      // Escape nur in der Karte selbst: sonst schlösse es Dialoge und Platzierung mit (UI-Review H2)
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (e.target instanceof Node && card.current?.contains(e.target)) onClose();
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
      ref={card}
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
            disabled={s.action.kind === 'startRun' && !hasScenario}
            onClick={() => {
              if (s.action) runAction(s.action.kind, onLoadDemo);
            }}
          >
            {t(s.action.label)}
          </button>
          {s.action.kind === 'startRun' && !hasScenario && (
            <span className="muted small"> {t('tour.needDemo')}</span>
          )}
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
