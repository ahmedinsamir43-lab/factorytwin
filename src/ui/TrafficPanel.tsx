import { useEffect, useMemo } from 'react';
import { buildWayGraph } from '../domain/layout/way-graph';
import { canvasTheme } from '../render/palette';
import {
  TRAFFIC_OVERLAYS,
  VEHICLE_KINDS,
  heatBreaks,
  overlayValue,
  topSegments,
  trafficSegments,
  type TrafficOverlay,
} from '../render/traffic';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { sceneRegistry } from './scene-registry';
import { useResolvedTheme } from './theme';
import { useNumberFormat, useT } from './useT';

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Anzahl der Abschnitte in der Textliste (Zugang ohne Zeichenfläche). */
const TOP_N = 5;

/**
 * Verkehrsauswertung nach einem abgeschlossenen Lauf (US-304): Heatmap der Durchfahrten bzw.
 * Wartezeiten je Wegabschnitt und Spaghetti-Diagramm je Fahrzeugart, ein- und ausblendbar, mit
 * Legende und Textliste der am stärksten belasteten Abschnitte.
 */
export function TrafficPanel() {
  const t = useT();
  const num = useNumberFormat();
  const scenario = useScenarioStore((s) => s.scenario);
  const result = useRunStore((s) => (s.status === 'finished' ? s.result : undefined));
  const overlay = useUiStore((s) => s.trafficOverlay);
  const view = useUiStore((s) => s.view);
  const theme = canvasTheme(useResolvedTheme() === 'dark');

  const hours = scenario ? scenario.experiment.runLengthS / 3600 : 0;
  const segments = useMemo(
    () => (scenario && result ? trafficSegments(buildWayGraph(scenario), result, hours) : []),
    [scenario, result, hours],
  );
  const breaks = useMemo(
    () =>
      overlay === 'off' || overlay === 'spaghetti'
        ? []
        : heatBreaks(Math.max(0, ...segments.map((s) => overlayValue(s, overlay)))),
    [segments, overlay],
  );

  const shown = result !== undefined;
  useEffect(() => {
    sceneRegistry
      .get()
      ?.setTraffic(shown && overlay !== 'off' ? { overlay, segments, breaks } : undefined);
  }, [shown, overlay, segments, breaks]);
  // Beim Verlassen (Reset, neues Szenario) Überlagerung entfernen
  useEffect(
    () => () => {
      sceneRegistry.get()?.setTraffic(undefined);
    },
    [],
  );

  if (!scenario || !result || view !== 'layout') return null;

  const unit = overlay === 'wait' ? t('traffic.unit.wait') : t('traffic.unit.passes');
  const digits = (v: number) => (v >= 10 ? 0 : 1);
  const top = overlay === 'off' ? [] : topSegments(segments, overlay, TOP_N);
  const empty = overlay !== 'off' && top.length === 0;

  return (
    <section className="traffic-panel" aria-labelledby="traffic-title">
      <fieldset>
        <legend id="traffic-title">{t('traffic.title')}</legend>
        <div className="traffic-options">
          {TRAFFIC_OVERLAYS.map((o: TrafficOverlay) => (
            <label key={o}>
              <input
                type="radio"
                name="traffic-overlay"
                value={o}
                checked={overlay === o}
                onChange={() => {
                  useUiStore.getState().setTrafficOverlay(o);
                }}
              />
              {t(`traffic.overlay.${o}`)}
            </label>
          ))}
        </div>
      </fieldset>

      {overlay !== 'off' && (
        <>
          {empty ? (
            <p className="muted small">
              {overlay === 'wait' ? t('traffic.noWait') : t('traffic.noPasses')}
            </p>
          ) : overlay === 'spaghetti' ? (
            <ul className="traffic-legend" aria-label={t('traffic.legend')}>
              {VEHICLE_KINDS.filter((k) => segments.some((s) => s.byKind[k] > 0)).map((k) => (
                <li key={k}>
                  <span
                    className="traffic-swatch line"
                    style={{ background: hex(theme.spaghetti[k]) }}
                    aria-hidden="true"
                  />
                  {t(`vehicle.${k}`)}
                </li>
              ))}
              <li className="muted">{t('traffic.spaghetti.width')}</li>
            </ul>
          ) : (
            <ul className="traffic-legend" aria-label={t('traffic.legend')}>
              {breaks.map((b, i) => {
                const lo = i === 0 ? 0 : (breaks[i - 1] ?? 0);
                return (
                  <li key={b}>
                    <span
                      className="traffic-swatch"
                      style={{ background: hex(theme.heat[i] ?? 0), height: `${4 + 3 * i}px` }}
                      aria-hidden="true"
                    />
                    {i === 0
                      ? t('traffic.range.first', { hi: num(b, digits(b)) })
                      : t('traffic.range', { lo: num(lo, digits(lo)), hi: num(b, digits(b)) })}
                  </li>
                );
              })}
              <li className="muted">{unit}</li>
            </ul>
          )}
          {!empty && (
            <details className="traffic-top">
              <summary className="small">{t('traffic.top', { n: top.length })}</summary>
              <ol className="small">
                {top.map((s) => (
                  <li key={s.key}>
                    {t('traffic.segment', {
                      way: s.wayId,
                      x1: num(s.from.x, 0),
                      y1: num(s.from.y, 0),
                      x2: num(s.to.x, 0),
                      y2: num(s.to.y, 0),
                    })}
                    : {num(s.passesPerH, 1)} {t('traffic.unit.passes')}
                    {s.waitMinPerH > 0 && ` · ${num(s.waitMinPerH, 1)} ${t('traffic.unit.wait')}`}
                  </li>
                ))}
              </ol>
            </details>
          )}
          <p className="muted small">{t('traffic.note', { h: num(hours, 1) })}</p>
        </>
      )}
    </section>
  );
}
