import { useEffect, useId, useRef, useState } from 'react';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { clusterMarks, disruptionMarks } from './disruption-marks';
import { useFormatWhen, useT } from './useT';

/** Breite einer Marke in px (WCAG 2.2, 2.5.8: Zielgröße 24 px) zuzüglich Mindestabstand. */
const MARK_PX = 24;
const GAP_PX = 4;

/**
 * Laufzeitleiste mit Einschwingphase und geplanten Störereignissen (Befunde H-neu-2, H-1, M-1, M-4):
 * Marken sind fokussierbare Schaltflächen, nach Bildschirmabstand gruppiert; vergangene Ereignisse
 * werden abgedimmt; die Ereignisliste öffnet sich als Popover über der Fußleiste und schließt mit
 * Escape, der Fokus kehrt dann zur auslösenden Marke zurück.
 */
export function DisruptionTimeline({ endTime }: { endTime: number }) {
  const t = useT();
  const when = useFormatWhen();
  const time = useRunStore((s) => s.snapshot?.time ?? 0);
  const warmUp = useRunStore((s) => s.warmUpS);
  const scenario = useScenarioStore((s) => s.scenario);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number | undefined>(undefined);
  const [widthPx, setWidthPx] = useState(320);
  const barRef = useRef<HTMLSpanElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const listId = useId();
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidthPx(entry.contentRect.width);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, []);
  const wrapRef = useRef<HTMLSpanElement>(null);
  // Klick außerhalb schließt die Liste, ohne den Fokus zu verschieben (N-a)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && e.target instanceof Node && !wrapRef.current.contains(e.target))
        setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);
  const marks = disruptionMarks(scenario, t).filter((m) => m.at >= 0 && m.at <= endTime);
  const groups = clusterMarks(marks, endTime, (MARK_PX + GAP_PX) / widthPx);
  const pct = (s: number) => `${String((Math.min(s, endTime) / endTime) * 100)}%`;
  const warmUpText = warmUp > 0 ? t('run.warmUpUntil', { t: when(warmUp) }) : '';
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <span
      className="timeline-wrap"
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <span className={groups.length > 0 ? 'timeline has-marks' : 'timeline'} ref={barRef}>
        <progress
          max={endTime}
          value={time}
          aria-label={warmUpText ? `${t('run.clock')} – ${warmUpText}` : t('run.clock')}
        />
        {warmUp > 0 && (
          <span className="timeline-warmup" style={{ width: pct(warmUp) }} aria-hidden="true" />
        )}
        {groups.length > 0 && (
          <span className="disruption-marks">
            {groups.map((g) => {
              const first = g[0];
              if (!first) return null;
              const past = (g[g.length - 1]?.at ?? 0) <= time;
              const label = g.map((m) => `${when(m.at)}: ${m.text}`).join('; ');
              return (
                <button
                  key={first.at}
                  type="button"
                  className={past ? 'disruption-mark past' : 'disruption-mark'}
                  style={{ left: pct(first.at) }}
                  title={label}
                  aria-label={label}
                  aria-controls={listId}
                  aria-expanded={open}
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    setSelected(first.at);
                    setOpen(true);
                  }}
                >
                  ▲{g.length > 1 ? <span className="count">{g.length}</span> : null}
                </button>
              );
            })}
          </span>
        )}
      </span>
      {warmUp > 0 && (
        <span className="timeline-legend muted" aria-hidden="true">
          <span className="swatch-warmup" /> {warmUpText}
        </span>
      )}
      {marks.length > 0 && (
        <details
          className="disruption-list"
          open={open}
          onToggle={(e) => {
            setOpen(e.currentTarget.open);
          }}
        >
          <summary>{t('run.disruptionsCount', { n: marks.length })}</summary>
          <ol id={listId}>
            {marks.map((m, i) => {
              const cls = [
                m.at <= time ? 'past' : '',
                selected !== undefined && groupOf(groups, m.at) === selected ? 'selected' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <li key={i} className={cls || undefined}>
                  <time>{when(m.at)}</time> {m.text}
                  {m.at <= time && <span className="muted"> · {t('run.disruptionPast')}</span>}
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </span>
  );
}

/** Zeitpunkt der ersten Marke der Gruppe, zu der ein Ereignis gehört. */
function groupOf(groups: readonly { at: number }[][], at: number): number | undefined {
  return groups.find((g) => g.some((m) => m.at === at))?.[0]?.at;
}
