import { formatCalendarClock } from '../render/interpolation';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useT } from './useT';

/**
 * Hinweise über der Zeichenfläche: Verklemmung im Wegenetz (Befund H4), Pause bzw. schichtfreie Zeit
 * (Befund H5) und Bandstillstand mit Ursache aus der Simulation (Befunde H4 aus M1, K1).
 */
export function StopBanner() {
  return (
    <div className="banners">
      <DeadlockBanner />
      <PauseBanner />
      <StopCauseBanner />
    </div>
  );
}

function DeadlockBanner() {
  const t = useT();
  const deadlocks = useRunStore((s) => s.snapshot?.deadlocks);
  const first = deadlocks?.[0];
  if (!first) return null;
  const agents = [...new Set(deadlocks.flatMap((d) => d.agents))].join(', ');
  const h = Math.floor(first.timeS / 3600);
  const m = Math.floor((first.timeS % 3600) / 60);
  return (
    <p className="stop-banner deadlock" role="alert">
      ⚠ {t('run.deadlockBanner', { agents, t: `${String(h)}:${String(m).padStart(2, '0')} h` })}
    </p>
  );
}

function PauseBanner() {
  const t = useT();
  const cal = useRunStore((s) => s.snapshot?.calendar);
  const calendar = useScenarioStore((s) => s.scenario?.calendar);
  if (!cal?.pause || !calendar) return null;
  const until =
    cal.pauseUntil === undefined
      ? '–'
      : formatCalendarClock(
          cal.pauseUntil,
          calendar.startWeekday,
          calendar.startTime ?? '00:00',
          t('run.weekdays').split(','),
        );
  return (
    <p className="stop-banner pause" role="status">
      ‖ {t(cal.pause === 'break' ? 'run.pauseBanner.break' : 'run.pauseBanner.offShift', { until })}
    </p>
  );
}

function StopCauseBanner() {
  const t = useT();
  const info = useRunStore((s) => s.stopInfo);
  const paused = useRunStore((s) => s.snapshot?.calendar?.pause !== undefined);
  const parts = useScenarioStore((s) => s.scenario?.parts);
  if (!info || paused) return null;
  const text =
    info.cause === 'missingPart'
      ? t('run.stopBanner.missing', {
          station: info.station,
          parts: info.parts
            .map((p) => `${p} ${parts?.find((x) => x.partNo === p)?.description ?? ''}`.trim())
            .join(', '),
        })
      : info.cause === 'failure'
        ? t('run.stopBanner.failure', { station: info.station })
        : info.cause === 'staffing'
          ? t('run.stopBanner.staffing', { station: info.station })
          : t('run.stopBanner.overrun', { station: info.station });
  const icon = { missingPart: '!', failure: '✕', staffing: '∅', overrun: '⏱' }[info.cause];
  return (
    <p className={`stop-banner ${info.cause}`} role="status">
      {icon} {text}
    </p>
  );
}
