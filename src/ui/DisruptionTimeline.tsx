import { useId, useState } from 'react';
import { formatCalendarClock, formatSimClock } from '../render/interpolation';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { clusterMarks, disruptionMarks } from './disruption-marks';
import { useT } from './useT';

/**
 * Laufzeitleiste mit Einschwingphase und geplanten Störereignissen (Befund H-neu-2): Marken sind
 * fokussierbare Schaltflächen, vergangene Ereignisse werden abgedimmt, die Liste aller Ereignisse
 * steht darunter.
 */
export function DisruptionTimeline({ endTime }: { endTime: number }) {
  const t = useT();
  const time = useRunStore((s) => s.snapshot?.time ?? 0);
  const warmUp = useRunStore((s) => s.warmUpS);
  const scenario = useScenarioStore((s) => s.scenario);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const calendar = scenario?.calendar;
  const weekdays = t('run.weekdays').split(',');
  const when = (s: number) =>
    calendar
      ? formatCalendarClock(s, calendar.startWeekday, calendar.startTime ?? '00:00', weekdays)
      : formatSimClock(s, 6, t('run.day'));
  const marks = disruptionMarks(scenario, t).filter((m) => m.at >= 0 && m.at <= endTime);
  const groups = clusterMarks(marks, endTime);
  const pct = (s: number) => `${String((Math.min(s, endTime) / endTime) * 100)}%`;
  return (
    <span className="timeline-wrap">
      <span className="timeline">
        <progress max={endTime} value={time} aria-label={t('run.clock')} />
        {warmUp > 0 && (
          <span
            className="timeline-warmup"
            style={{ width: pct(warmUp) }}
            title={t('run.warmUpUntil', { t: when(warmUp) })}
            aria-hidden="true"
          />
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
                  onClick={() => {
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
            {marks.map((m, i) => (
              <li key={i} className={m.at <= time ? 'past' : undefined}>
                <time>{when(m.at)}</time> {m.text}
                {m.at <= time && <span className="muted"> · {t('run.disruptionPast')}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </span>
  );
}
