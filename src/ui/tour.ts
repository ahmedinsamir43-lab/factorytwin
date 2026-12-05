import type { MessageKey } from '../i18n';
import type { MainView } from '../store/ui-store';

/**
 * Geführte Einführung (US-406, A-77): fünf Schritte entlang des Demo-Drehbuchs
 * (`docs/backlog.md`, Abschn. Demo-Drehbuch). Jeder Schritt hebt einen Bereich der Oberfläche
 * hervor und bietet optional eine Aktion an, die den Schritt vorführt.
 */
export type TourAction = 'loadDemo' | 'startRun' | 'openMissions' | 'showAnalysis' | 'showLayout';

export interface TourStep {
  readonly id: string;
  /** CSS-Selektor des hervorgehobenen Bereichs. */
  readonly target: string;
  readonly title: MessageKey;
  readonly text: MessageKey;
  readonly action?: { readonly kind: TourAction; readonly label: MessageKey };
  /** Ansicht, in der das Ziel sichtbar ist; wird beim Betreten des Schritts gesetzt. */
  readonly view?: MainView;
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'layout',
    target: '.stage',
    title: 'tour.layout.title',
    text: 'tour.layout.text',
    action: { kind: 'loadDemo', label: 'tour.layout.action' },
  },
  {
    id: 'run',
    target: '.app-footer',
    title: 'tour.run.title',
    text: 'tour.run.text',
    action: { kind: 'startRun', label: 'tour.run.action' },
  },
  {
    id: 'mission',
    target: '.mission',
    title: 'tour.mission.title',
    text: 'tour.mission.text',
    action: { kind: 'openMissions', label: 'tour.mission.action' },
  },
  {
    id: 'analysis',
    target: '#tab-analysis',
    title: 'tour.analysis.title',
    text: 'tour.analysis.text',
    action: { kind: 'showAnalysis', label: 'tour.analysis.action' },
  },
  {
    id: 'flow',
    target: '.traffic-panel',
    view: 'layout',
    title: 'tour.flow.title',
    text: 'tour.flow.text',
    action: { kind: 'showLayout', label: 'tour.flow.action' },
  },
];

export const TOUR_SEEN_KEY = 'factorytwin.tourSeen';

/** Nächster Schritt innerhalb der Grenzen; `undefined` beendet die Einführung. */
export function stepAfter(index: number, delta: 1 | -1): number | undefined {
  const next = index + delta;
  if (next < 0) return 0;
  return next < TOUR_STEPS.length ? next : undefined;
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Die Einführung startet beim ersten Besuch von selbst; danach nur über den Kopf. */
export function tourSeen(): boolean {
  try {
    return storage()?.getItem(TOUR_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

export function markTourSeen(): void {
  try {
    storage()?.setItem(TOUR_SEEN_KEY, '1');
  } catch {
    // ohne Speicher erscheint die Einführung beim nächsten Besuch erneut
  }
}
