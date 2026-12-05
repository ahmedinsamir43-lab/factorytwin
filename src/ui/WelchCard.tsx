import { useId, useMemo } from 'react';
import type { Scenario } from '../domain/schema/scenario';
import type { ReplicationResult } from '../sim/experiment/batch';
import { useChartTheme } from './dashboard/chart-theme';
import { EChart } from './dashboard/EChart';
import { welchOption } from './dashboard/options';
import { MIN_SENSIBLE_WARM_UP_H, formatHours } from './experiment-input';
import { useUiStore } from '../store/ui-store';
import { useFormatWhen, useNumberFormat, useT } from './useT';
import {
  availableMeasures,
  settleTime,
  welch,
  type SettleReading,
  type WelchMeasure,
} from './welch';

/** Empfohlene Mindestzahl an Replikationen für das Welch-Verfahren (Law 2015: n ≥ 5). */
const WELCH_MIN_REPLICATIONS = 5;
const WINDOWS = [1, 2, 3, 5, 10, 20, 30, 50];
/** Sprungziel des Verweises am Feld „Einschwingphase“ (UI-Review H2). */
export const WELCH_CARD_ID = 'welch-card';

/**
 * Welch-Diagramm zur grafischen Bestimmung der Einschwingphase (US-307) aus den Verläufen der
 * Replikationen eines Versuchs. Rein darstellend; die Einschwingphase wird im Versuch eingestellt.
 * Das Urteil gegenüber der eingestellten Einschwingphase stützt sich auf das späteste abgelesene
 * Ende über alle Merkmale, weil die Bestände der Kanban-Kreise langsamer einschwingen als die Linie
 * (UI-Review US-307 K1).
 */
export function WelchCard({
  runs,
  warmUpS,
  scenario,
  stale,
  currentWarmUpS,
}: {
  runs: readonly ReplicationResult[];
  warmUpS: number;
  /** Szenario des Versuchs: Kalender für die Uhrzeiten, Name der Hauptlinie. */
  scenario: Scenario;
  stale: boolean;
  /** Aktuell eingegebene Einschwingphase (für den Hinweis bei veraltetem Versuch). */
  currentWarmUpS: number;
}) {
  const t = useT();
  const num = useNumberFormat();
  const when = useFormatWhen(scenario.calendar);
  const theme = useChartTheme();
  const locale = useUiStore((s) => s.locale);
  const ui = useUiStore((s) => s.welch);
  const setUi = (patch: Parameters<ReturnType<typeof useUiStore.getState>['setWelch']>[0]) => {
    useUiStore.getState().setWelch(patch);
  };
  const id = useId();
  const traces = useMemo(() => runs.map((r) => r.trace), [runs]);
  const measures = useMemo(() => availableMeasures(traces), [traces]);
  // Lesehilfe je Merkmal mit voreingestelltem Fenster; Grundlage für Urteil und Voreinstellung
  const readings = useMemo(
    () =>
      measures.map((m) => {
        const s = welch(traces, m);
        const reading: SettleReading = s ? settleTime(s) : { kind: 'none' };
        return { measure: m, reading };
      }),
    [traces, measures],
  );
  const latestOf = (rs: typeof readings) =>
    rs.reduce<{ measure: WelchMeasure; t: number } | undefined>(
      (acc, r) =>
        r.reading.kind === 'settled' && (acc === undefined || r.reading.t > acc.t)
          ? { measure: r.measure, t: r.reading.t }
          : acc,
      undefined,
    );
  const measure: WelchMeasure =
    measures.find((m) => m === ui.measure) ??
    latestOf(readings)?.measure ??
    measures[0] ??
    'throughput';
  // Ohne manuelles useMemo: der React Compiler memoisiert anhand der abgeleiteten Werte
  const series = welch(traces, measure, ui.window);
  const reading = series ? settleTime(series) : undefined;
  const settled = reading?.kind === 'settled' ? reading : undefined;
  // Urteil: für das angezeigte Merkmal mit dem gewählten Fenster (UI-Nachprüfung US-307 H1)
  const judged = readings.map((r) => (r.measure === measure && reading ? { measure, reading } : r));
  const latest = latestOf(judged);
  const unread = judged.filter((r) => r.reading.kind !== 'settled').map((r) => r.measure);
  const verdict =
    latest === undefined
      ? undefined
      : latest.t > warmUpS
        ? 'short'
        : unread.length > 0
          ? 'partial'
          : 'ok';
  const unit = t(`welch.unit.${measure}`);
  const option =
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
      ...(settled ? { settleT: settled.t, settleLabel: t('welch.mark') } : {}),
      formatTime: when,
      formatValue: (v) => num(v, 1),
    });
  if (!series || !option) return null;
  const m = series.mean.length;
  const windows = WINDOWS.filter((w) => w <= Math.floor(m / 4));
  if (!windows.includes(series.window)) windows.push(series.window);
  windows.sort((a, b) => a - b);
  const intervalMin = (runs.find((r) => r.trace)?.trace?.intervalS ?? 0) / 60;
  const hours = (s: number) => formatHours(s / 3600, locale);
  const warm = hours(warmUpS);
  const lineName = scenario.lines[0]?.name ?? scenario.lines[0]?.id ?? '–';

  return (
    <details
      className="welch"
      id={WELCH_CARD_ID}
      open={ui.open}
      onToggle={(e) => {
        const open = e.currentTarget.open;
        if (open !== ui.open) setUi({ open });
      }}
    >
      <summary>{t('welch.title')}</summary>
      {stale && (
        <p className="warn-note small">
          <span aria-hidden="true">⚠ </span>
          {t('welch.stale', { warm, now: hours(currentWarmUpS) })}
        </p>
      )}
      <p className="muted small">{t('welch.intro')}</p>
      {latest && verdict && (
        <p
          className={
            verdict === 'ok' ? 'small welch-ok' : verdict === 'short' ? 'warn-note small' : 'small'
          }
          role="status"
        >
          <span aria-hidden="true">
            {verdict === 'ok' ? '✓ ' : verdict === 'short' ? '⚠ ' : 'ℹ '}
          </span>
          {t(verdict === 'short' ? 'welch.verdict.short' : 'welch.verdict.ok', {
            warm,
            h: hours(latest.t),
            measure: t(`welch.measure.${latest.measure}`),
            k: judged.length - unread.length,
            n: judged.length,
          })}
          {unread.length > 0 &&
            ` ${t('welch.verdict.unread', {
              list: unread.map((m) => t(`welch.measure.${m}`)).join(', '),
            })}`}
          {latest.t < MIN_SENSIBLE_WARM_UP_H * 3600 &&
            ` ${t('welch.verdict.min', {
              n: series.replications,
              h: formatHours(MIN_SENSIBLE_WARM_UP_H, locale),
            })}`}
        </p>
      )}
      <div className="welch-controls">
        <label htmlFor={`${id}-m`}>{t('welch.measure')}</label>
        <select
          id={`${id}-m`}
          value={measure}
          onChange={(e) => {
            // Fenster gehört zum Merkmal: beim Wechsel auf die Voreinstellung zurück
            setUi({ measure: e.target.value, window: undefined });
          }}
        >
          {measures.map((k) => (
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
            setUi({ window: Number(e.target.value) });
          }}
        >
          {windows.map((w) => (
            <option key={w} value={w}>
              {t('welch.window.option', { w, min: num((2 * w + 1) * intervalMin, 0) })}
            </option>
          ))}
        </select>
      </div>
      {/* Nur erreichbar, wenn Verläufe fehlen; die Eingabe verlangt ohnehin ≥ 5 Replikationen (N2) */}
      {series.replications < WELCH_MIN_REPLICATIONS && (
        <p className="warn-note small">
          {t('welch.fewReps', { n: series.replications, min: WELCH_MIN_REPLICATIONS })}
        </p>
      )}
      <EChart
        option={option}
        height={260}
        label={t(warmUpS > 0 ? 'welch.aria' : 'welch.aria.noWarm', {
          n: series.replications,
          measure: t(`welch.measure.${measure}`),
        })}
      />
      <p className="small" role="status">
        {reading?.kind === 'settled'
          ? t('welch.settle', {
              h: hours(reading.t),
              when: when(reading.t),
              lo: num(reading.lo, 1),
              hi: num(reading.hi, 1),
              unit,
            })
          : reading?.kind === 'tooNoisy'
            ? t('welch.settle.noisy')
            : t('welch.settle.none')}
      </p>
      <p className="muted small">
        {t('welch.note', { n: series.replications, m, min: num(intervalMin, 0), line: lineName })}
      </p>
    </details>
  );
}
