import { useEffect, useMemo, useState } from 'react';
import { buildWayGraph } from '../domain/layout/way-graph';
import { canvasTheme } from '../render/palette';
import {
  TRAFFIC_OVERLAYS,
  VEHICLE_KINDS,
  breakDigits,
  heatBreaks,
  heatColorIndex,
  heatWidth,
  overlayValue,
  spaghettiWidth,
  topSegments,
  trafficSegments,
  type TrafficOverlay,
  type TrafficSegment,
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
/** Darstellungsmaßstab der Legendenstriche: Pixel je Meter Linienbreite. */
const LEGEND_PX_PER_M = 8;
/** Unter dieser Breite startet das Panel eingeklappt (UI-Review H-3). */
const COMPACT_BELOW_PX = 900;

const initiallyCollapsed = () =>
  typeof window !== 'undefined' && window.innerWidth < COMPACT_BELOW_PX;

/**
 * Verkehrsauswertung nach einem abgeschlossenen Lauf (US-304): Heatmap der Durchfahrten bzw.
 * Wartezeiten je Wegabschnitt und Verkehrsfluss nach Fahrzeugart (Spaghetti-Diagramm), ein- und
 * ausblendbar, mit Legende und Textliste der am stärksten belasteten Abschnitte.
 */
export function TrafficPanel() {
  const t = useT();
  const num = useNumberFormat();
  const scenario = useScenarioStore((s) => s.scenario);
  const result = useRunStore((s) => (s.status === 'finished' ? s.result : undefined));
  const overlay = useUiStore((s) => s.trafficOverlay);
  const view = useUiStore((s) => s.view);
  const theme = canvasTheme(useResolvedTheme() === 'dark');
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);

  const hours = scenario ? scenario.experiment.runLengthS / 3600 : 0;
  const segments = useMemo(
    () => (scenario && result ? trafficSegments(buildWayGraph(scenario), result, hours) : []),
    [scenario, result, hours],
  );
  const max = useMemo(
    () => (overlay === 'off' ? 0 : Math.max(0, ...segments.map((s) => overlayValue(s, overlay)))),
    [segments, overlay],
  );
  // Wartezeiten unter 1 min/h in Sekunden je Stunde zeigen, sonst steht überall „0,0“ (UI-Review H-1);
  // die Klassengrenzen werden in der angezeigten Einheit „schön“ gewählt
  const waitInSeconds = overlay === 'wait' && max < 1;
  const scale = waitInSeconds ? 60 : 1;
  const shownBreaks = useMemo(
    () => (overlay === 'passes' || overlay === 'wait' ? heatBreaks(max * scale) : []),
    [overlay, max, scale],
  );
  const breaks = useMemo(() => shownBreaks.map((b) => b / scale), [shownBreaks, scale]);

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

  const unit =
    overlay === 'wait'
      ? t(waitInSeconds ? 'traffic.unit.waitS' : 'traffic.unit.wait')
      : t('traffic.unit.passes');
  const digits = breakDigits(shownBreaks[0] ?? 0);
  // unter 10 s eine Nachkommastelle, damit die Rangliste zur Legende passt (UI-Review A-M2)
  // Werte, die auf 0,0 s runden, als „< 0,1 s“, da die Legende „ohne Strich“ für 0 nutzt (N2)
  const waitText = (minPerH: number) =>
    minPerH * 60 < 0.05
      ? `< ${num(0.1, 1)} ${t('traffic.unit.waitS')}`
      : minPerH < 1
        ? `${num(minPerH * 60, minPerH * 60 < 10 ? 1 : 0)} ${t('traffic.unit.waitS')}`
        : `${num(minPerH, 1)} ${t('traffic.unit.wait')}`;
  const top = overlay === 'off' ? [] : topSegments(segments, overlay, TOP_N);
  const empty = overlay !== 'off' && top.length === 0;
  const kindsPresent = VEHICLE_KINDS.filter((k) => segments.some((s) => s.byKind[k] > 0));
  const coord = (v: number) => num(v, Number.isInteger(v) ? 0 : 1);
  const label = (s: TrafficSegment) => {
    // aufsteigend ordnen, damit die Richtung nicht vom Knotenindex abhängt (UI-Review M-2)
    const [a, b] =
      s.from.x < s.to.x || (s.from.x === s.to.x && s.from.y <= s.to.y)
        ? [s.from, s.to]
        : [s.to, s.from];
    return t('traffic.segment', {
      way: s.wayId,
      x1: coord(a.x),
      y1: coord(a.y),
      x2: coord(b.x),
      y2: coord(b.y),
      len: num(s.lengthM, 0),
    });
  };
  const detail = (s: TrafficSegment) => {
    const passes = `${num(s.passesPerH, 1)} ${t('traffic.unit.passes')}`;
    if (overlay === 'wait') return `${waitText(s.waitMinPerH)} · ${passes}`;
    if (overlay === 'spaghetti')
      return `${passes} (${VEHICLE_KINDS.filter((k) => s.byKind[k] > 0)
        .map((k) => `${t(`vehicle.${k}`)} ${num(s.byKind[k], 1)}`)
        .join(', ')})`;
    // Wartezeit nur nennen, wenn sie nicht auf 0 gerundet würde
    return s.waitMinPerH * 60 >= 0.5 ? `${passes} · ${waitText(s.waitMinPerH)}` : passes;
  };
  // Spaghetti: Breite bezieht sich auf die stärkste Fahrzeugart je Abschnitt wie in der Szene
  const maxKind = Math.max(0, ...segments.flatMap((s) => VEHICLE_KINDS.map((k) => s.byKind[k])));
  const refs = maxKind > 0 ? [maxKind, maxKind / 4].map((v) => Number(v.toPrecision(2))) : [];

  return (
    <section
      className={collapsed ? 'traffic-panel collapsed' : 'traffic-panel'}
      aria-labelledby="traffic-title"
    >
      <div className="traffic-head">
        <h2 id="traffic-title" className="traffic-title">
          {t('traffic.title')}
        </h2>
        <button
          type="button"
          className="link small"
          aria-expanded={!collapsed}
          aria-controls="traffic-body"
          onClick={() => {
            setCollapsed((c) => !c);
          }}
        >
          {collapsed ? t('traffic.expand') : t('traffic.collapse')}
        </button>
      </div>
      <fieldset>
        <legend className="sr-only">{t('traffic.mode')}</legend>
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

      {/* Container immer vorhanden, damit aria-controls auf ein Element zeigt (UI-Review A-N1) */}
      <div id="traffic-body" hidden={overlay === 'off' || collapsed}>
        {overlay !== 'off' && !collapsed && (
          <>
            {empty ? (
              <p className="muted small">
                {overlay === 'wait' ? t('traffic.noWait') : t('traffic.noPasses')}
              </p>
            ) : overlay === 'spaghetti' ? (
              <ul
                className="traffic-legend"
                aria-label={t('traffic.legendOf', { what: t('traffic.unit.passes') })}
              >
                {kindsPresent.map((k) => (
                  <li key={k}>
                    <span
                      className="traffic-swatch"
                      style={{
                        background: hex(theme.spaghetti[k]),
                        height: `${Math.round(spaghettiWidth(maxKind, maxKind) * LEGEND_PX_PER_M)}px`,
                      }}
                      aria-hidden="true"
                    />
                    {t(`vehicle.${k}`)}
                  </li>
                ))}
                {refs.map((v) => (
                  <li key={v} className="muted">
                    <span
                      className="traffic-swatch neutral"
                      style={{
                        height: `${Math.max(2, Math.round(spaghettiWidth(v, maxKind) * LEGEND_PX_PER_M))}px`,
                      }}
                      aria-hidden="true"
                    />
                    {num(v, v >= 10 ? 0 : 1)} {t('traffic.unit.passes')}
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="traffic-legend" aria-label={t('traffic.legendOf', { what: unit })}>
                {shownBreaks.map((b, i) => {
                  const lo = i === 0 ? 0 : (shownBreaks[i - 1] ?? 0);
                  const ci = heatColorIndex(i, shownBreaks.length);
                  return (
                    <li key={b}>
                      <span
                        className="traffic-swatch"
                        style={{
                          background: hex(theme.heat[ci] ?? 0),
                          height: `${Math.round(heatWidth(ci) * LEGEND_PX_PER_M)}px`,
                        }}
                        aria-hidden="true"
                      />
                      {i === 0
                        ? t('traffic.range.first', { hi: num(b, digits) })
                        : t('traffic.range', {
                            lo: num(lo, digits),
                            hi: num(b, digits),
                          })}
                    </li>
                  );
                })}
                <li className="muted">{unit}</li>
                <li className="muted">
                  {overlay === 'wait' ? t('traffic.noLine.wait') : t('traffic.noLine.passes')}
                </li>
                {/* Kleinstwerte nicht als Engpass lesen lassen (UI-Review A-M1) */}
                {waitInSeconds && (
                  <li className="muted">
                    {t('traffic.lowWait', { max: num(max * 60, max * 60 < 10 ? 1 : 0) })}
                  </li>
                )}
              </ul>
            )}
            {!empty && (
              <details className="traffic-top">
                <summary className="small">
                  {t(`traffic.top.${overlay}`, { n: top.length })}
                </summary>
                <ol className="small">
                  {top.map((s) => (
                    <li key={s.key}>
                      {label(s)}: {detail(s)}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            <details className="traffic-note">
              <summary className="small">{t('traffic.noteTitle')}</summary>
              <p className="muted small">{t('traffic.note', { h: num(hours, 1) })}</p>
            </details>
          </>
        )}
      </div>
    </section>
  );
}
