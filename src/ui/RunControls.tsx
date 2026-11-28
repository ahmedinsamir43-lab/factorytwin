import { formatSimClock } from '../render/interpolation';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useT } from './useT';

/** Zeitraffer logarithmisch von 1x bis 1000x. */
const toSlider = (speed: number) => Math.round((Math.log10(speed) / 3) * 100);
const fromSlider = (v: number) => Math.round(10 ** ((v / 100) * 3));

export function RunControls() {
  const t = useT();
  const status = useRunStore((s) => s.status);
  const speed = useRunStore((s) => s.speed);
  const actual = useRunStore((s) => s.actualSpeed);
  const time = useRunStore((s) => s.snapshot?.time ?? 0);
  const endTime = useRunStore((s) => s.endTime);
  const warmUp = useRunStore((s) => s.warmUpS);
  const error = useRunStore((s) => s.error);
  const run = useRunStore.getState;
  const active = status !== 'idle';
  const start = () => {
    const sc = useScenarioStore.getState().scenario;
    if (!sc) return;
    run().start(sc);
    run().play();
  };
  return (
    <div className="run-controls" aria-label="Simulationssteuerung">
      {!active || status === 'finished' ? (
        <button className="primary" onClick={start}>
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
      <label className="speed">
        {t('run.speed')} <strong>{speed}×</strong>
        <input
          type="range"
          min={0}
          max={100}
          value={toSlider(speed)}
          aria-valuetext={`${String(speed)}-fach`}
          onChange={(e) => {
            run().setSpeed(fromSlider(Number(e.target.value)));
          }}
        />
        {status === 'running' && (
          <span className="muted">
            {t('run.actual')} {Math.round(actual)}×
          </span>
        )}
      </label>
      <div className="clock" aria-live="polite">
        <span className="muted">{t('run.clock')}</span> <strong>{formatSimClock(time)}</strong>
        {endTime > 0 && <progress max={endTime} value={time} aria-label={t('run.clock')} />}
        <span className="muted">{t(`run.status.${status}`)}</span>
        {active && time < warmUp && <span className="badge">{t('run.warmUp')}</span>}
      </div>
      {error && <pre className="error">{error}</pre>}
    </div>
  );
}
