import { formatCalendarClock, formatSimClock } from '../render/interpolation';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { DisruptionTimeline } from './DisruptionTimeline';
import { BLOCKING_KINDS } from './editing';
import { useT } from './useT';

/** Zeitraffer logarithmisch von 1x bis 1000x. */
const toSlider = (speed: number) => Math.round((Math.log10(speed) / 3) * 100);
const fromSlider = (v: number) => Math.round(10 ** ((v / 100) * 3));
const PRESETS = [1, 10, 100, 1000] as const;

export function RunControls() {
  const t = useT();
  const status = useRunStore((s) => s.status);
  const speed = useRunStore((s) => s.speed);
  const actual = useRunStore((s) => s.actualSpeed);
  const time = useRunStore((s) => s.snapshot?.time ?? 0);
  const endTime = useRunStore((s) => s.endTime);
  const calendar = useScenarioStore((s) => s.scenario?.calendar);
  const shiftId = useRunStore((s) => s.snapshot?.calendar?.shiftTypeId);
  const weekdays = t('run.weekdays').split(',');
  const shiftName = calendar?.shiftTypes.find((x) => x.id === shiftId)?.name;
  const clockText = calendar
    ? formatCalendarClock(
        time,
        calendar.startWeekday,
        calendar.startTime ?? '00:00',
        weekdays,
        shiftName,
      )
    : formatSimClock(time, 6, t('run.day'));
  const error = useRunStore((s) => s.error);
  const blocking = useScenarioStore(
    (s) => s.violations.filter((v) => BLOCKING_KINDS.has(v.kind)).length,
  );
  const run = useRunStore.getState;
  const active = status !== 'idle';
  const start = () => {
    const sc = useScenarioStore.getState().scenario;
    if (!sc || blocking > 0) return;
    useUiStore.getState().setTool('select');
    run().start(sc);
    run().play();
  };
  return (
    <div className="run-controls" aria-label={t('aria.run')}>
      {!active || status === 'finished' ? (
        <button
          className="primary"
          onClick={start}
          disabled={blocking > 0}
          aria-describedby="run-blocked"
        >
          ▶ {t('run.start')}
        </button>
      ) : status === 'running' ? (
        <button
          onClick={() => {
            run().pause();
          }}
        >
          ⏸ {t('run.pause')}
        </button>
      ) : (
        <button
          className="primary"
          onClick={() => {
            run().play();
          }}
        >
          ▶ {t('run.play')}
        </button>
      )}
      <button
        disabled={!active || status === 'finished'}
        onClick={() => {
          run().step();
        }}
      >
        ⏭ {t('run.step')}
      </button>
      <button
        disabled={!active || status === 'finished'}
        onClick={() => {
          run().runToEnd();
        }}
      >
        ⏩ {t('run.toEnd')}
      </button>
      <button
        disabled={!active}
        onClick={() => {
          run().reset();
        }}
      >
        ⟲ {t('run.reset')}
      </button>
      <div className="speed">
        <label htmlFor="speed">
          {t('run.speed')} <strong>{speed}×</strong>
        </label>
        <input
          id="speed"
          type="range"
          min={0}
          max={100}
          value={toSlider(speed)}
          aria-valuetext={`${String(speed)}×`}
          onChange={(e) => {
            run().setSpeed(fromSlider(Number(e.target.value)));
          }}
        />
        {PRESETS.map((p) => (
          <button
            key={p}
            className="preset"
            aria-pressed={speed === p}
            onClick={() => {
              run().setSpeed(p);
            }}
          >
            {p}×
          </button>
        ))}
        {status === 'running' && (
          <span className="muted">
            {t('run.actual')} {Math.round(actual)}×
          </span>
        )}
      </div>
      <div className="clock">
        <span className="muted">{t('run.clock')}</span> <strong>{clockText}</strong>
        {endTime > 0 && <DisruptionTimeline endTime={endTime} />}
        <span className="muted" role="status">
          {t(`run.status.${status}`)}
        </span>
      </div>
      {blocking > 0 && (
        <p id="run-blocked" className="error" role="status">
          {t('run.blocked', { n: blocking })}
        </p>
      )}
      {error && (
        <pre className="error" role="alert">
          {error}
        </pre>
      )}
    </div>
  );
}
