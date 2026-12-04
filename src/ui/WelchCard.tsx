import { useId, useMemo, useState } from 'react';
import type { ReplicationResult } from '../sim/experiment/batch';
import { useChartTheme } from './dashboard/chart-theme';
import { EChart } from './dashboard/EChart';
import { welchOption } from './dashboard/options';
import { formatHours } from './experiment-input';
import { useUiStore } from '../store/ui-store';
import { useFormatWhen, useNumberFormat, useT } from './useT';
import { WELCH_MEASURES, settleTime, welch, type WelchMeasure } from './welch';

/** Empfohlene Mindestzahl an Replikationen für das Welch-Verfahren (Law 2015: n ≥ 5). */
const WELCH_MIN_REPLICATIONS = 5;
const WINDOWS = [1, 2, 3, 5, 10, 20, 30, 50];

/**
 * Welch-Diagramm zur grafischen Bestimmung der Einschwingphase (US-307) aus den Verläufen der
 * Replikationen eines Versuchs. Rein darstellend; die Einschwingphase wird im Versuch eingestellt.
 */
export function WelchCard({
  runs,
  warmUpS,
}: {
  runs: readonly ReplicationResult[];
  warmUpS: number;
}) {
  const t = useT();
  const num = useNumberFormat();
  const when = useFormatWhen();
  const theme = useChartTheme();
  const locale = useUiStore((s) => s.locale);
  const id = useId();
  const [measure, setMeasure] = useState<WelchMeasure>('throughput');
  const [window, setWindow] = useState<number | undefined>(undefined);
  const traces = useMemo(() => runs.map((r) => r.trace), [runs]);
  const series = useMemo(() => welch(traces, measure, window), [traces, measure, window]);
  const unit = t(measure === 'throughput' ? 'welch.unit.throughput' : 'welch.unit.wip');
  const option = useMemo(
    () =>
      series &&
      welchOption(theme, {
        t: series.t,
        mean: series.mean,
        smooth: series.smooth,
        meanLabel: t('welch.mean'),
        smoothLabel: t('welch.smooth', { w: series.window }),
        unit,
        timeAxis: t('dash.time'),
        warmUpS,
        warmUpLabel: t('dash.warmUp'),
        formatTime: when,
        formatValue: (v) => num(v, 1),
      }),
    [series, theme, t, unit, warmUpS, when, num],
  );
  if (!series || !option) return null;
  const m = series.mean.length;
  const windows = WINDOWS.filter((w) => w <= Math.floor(m / 4));
  if (!windows.includes(series.window)) windows.push(series.window);
  windows.sort((a, b) => a - b);
  const settle = settleTime(series);
  const intervalMin = (runs.find((r) => r.trace)?.trace?.intervalS ?? 0) / 60;

  return (
    <details className="welch">
      <summary>{t('welch.title')}</summary>
      <p className="muted small">{t('welch.intro')}</p>
      <div className="welch-controls">
        <label htmlFor={`${id}-m`}>{t('welch.measure')}</label>
        <select
          id={`${id}-m`}
          value={measure}
          onChange={(e) => {
            setMeasure(e.target.value as WelchMeasure);
          }}
        >
          {WELCH_MEASURES.map((k) => (
            <option key={k} value={k}>
              {t(`welch.measure.${k}`)}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-w`}>{t('welch.window')}</label>
        <select
          id={`${id}-w`}
          value={series.window}
          onChange={(e) => {
            setWindow(Number(e.target.value));
          }}
        >
          {windows.map((w) => (
            <option key={w} value={w}>
              {t('welch.window.option', { w, min: num((2 * w + 1) * intervalMin, 0) })}
            </option>
          ))}
        </select>
      </div>
      {series.replications < WELCH_MIN_REPLICATIONS && (
        <p className="warn-note small">
          {t('welch.fewReps', { n: series.replications, min: WELCH_MIN_REPLICATIONS })}
        </p>
      )}
      <EChart
        option={option}
        height={260}
        label={t('welch.aria', { n: series.replications, measure: t(`welch.measure.${measure}`) })}
      />
      <p className="small" role="status">
        {settle === undefined
          ? t('welch.settle.none')
          : t('welch.settle', {
              h: formatHours(settle.t / 3600, locale),
              lo: num(settle.lo, 1),
              hi: num(settle.hi, 1),
              unit,
              warm: formatHours(warmUpS / 3600, locale),
            })}
      </p>
      <p className="muted small">
        {t('welch.note', { n: series.replications, m, min: num(intervalMin, 0) })}
      </p>
    </details>
  );
}
