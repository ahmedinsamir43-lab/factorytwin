import { useMemo, useState } from 'react';
import type { MessageKey } from '../i18n';
import { canvasTheme } from '../render/palette';
import {
  breakDigits,
  heatBreaks,
  heatClass,
  heatColorIndex,
  VEHICLE_KINDS,
} from '../render/traffic';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import {
  FLOW_MEASURES,
  cellKey,
  flowMatrix,
  isDistanceMeasure,
  isKnownType,
  shortLabel,
  textOn,
  type FlowLoad,
  type FlowMeasure,
} from './flow-matrix';
import { useResolvedTheme } from './theme';
import { useNumberFormat, useT } from './useT';

const LOADS: readonly FlowLoad[] = ['all', 'full', 'empty'];
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
/** Ab diesem Höchstwert zeigt die Matrix Aufwandswerte in Tausend (UI-Review B-M4). */
const THOUSANDS_FROM = 10_000;

/**
 * Von-Nach-Matrix (US-305): Ladungsträger, Transporteinheiten, Fahrten bzw. Transportaufwand je
 * Quelle und Senke im Auswertungszeitraum eines Laufs. Zeilen und Spalten folgen derselben
 * Reihenfolge entlang des Materialflusses. Zellen sind nach fünf Klassen schattiert; der Wert steht
 * immer als Zahl in der Zelle, die Schattierung ist nur Zusatz.
 */
export function FlowMatrixCard() {
  const t = useT();
  const num = useNumberFormat();
  const result = useRunStore((s) => s.result);
  const scenario = useScenarioStore((s) => s.scenario);
  const theme = canvasTheme(useResolvedTheme() === 'dark');
  const [load, setLoad] = useState<FlowLoad>('all');
  const [measure, setMeasure] = useState<FlowMeasure>('te');
  const [vehicle, setVehicle] = useState('all');
  const [byType, setByType] = useState(false);

  const objects = useMemo(
    () => new Map((scenario?.layout.objects ?? []).map((o) => [o.id, o] as const)),
    [scenario],
  );
  const m = useMemo(
    () =>
      result
        ? flowMatrix(result.transports, {
            load,
            measure,
            vehicle,
            byType,
            typeOf: (id) => objects.get(id)?.type,
          })
        : undefined,
    [result, load, measure, vehicle, byType, objects],
  );
  if (!result || !m || !scenario) return null;

  const kinds = VEHICLE_KINDS.filter((k) => result.transports.some((r) => r.vehicleKind === k));
  const max = Math.max(0, ...m.cells.values());
  const k = isDistanceMeasure(measure) && max >= THOUSANDS_FROM ? 1000 : 1;
  const baseUnit = t(`flow.unit.${measure}`);
  const unit = k === 1 ? baseUnit : t('flow.unit.k', { unit: baseUnit });
  const breaks = heatBreaks(max / k);
  const digits = k === 1 ? 0 : 1;
  const legendDigits = breakDigits(breaks[0] ?? 0);
  const fmt = (v: number) => num(v / k, digits);
  const hours = scenario.experiment.runLengthS / 3600;

  /** Kurzbezeichner wie in der Zeichenfläche, voller Name für Bildschirmleser und Tooltip. */
  const head = (id: string) => {
    if (byType) {
      // Unbekannter Typ (Objekt ohne Layouteintrag): Kennung statt rohem Textschlüssel (N8)
      const name = isKnownType(id) ? t(`type.${id}` as MessageKey) : id;
      return { short: name, full: name };
    }
    const o = objects.get(id);
    if (!o) return { short: id, full: id };
    return {
      short: shortLabel(o),
      full: `${t(`type.${o.type}` as MessageKey)} ${o.id}: ${o.name}`,
    };
  };
  const label = (id: string) => {
    const h = head(id);
    return h.short === h.full ? (
      h.short
    ) : (
      <>
        <span aria-hidden="true">{h.short}</span>
        <span className="sr-only">{h.full}</span>
      </>
    );
  };

  const select = <V extends string>(
    labelKey: MessageKey,
    value: V,
    options: readonly V[],
    text: (v: V) => string,
    set: (v: V) => void,
  ) => (
    <label>
      {t(labelKey)}{' '}
      <select
        value={value}
        onChange={(e) => {
          set(e.target.value as V);
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {text(o)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <article className="dash-card" aria-labelledby="flow-title">
      <div className="dash-card-head">
        <h3 id="flow-title">{t('flow.title')}</h3>
        <div className="flow-controls">
          {select(
            'flow.measure',
            measure,
            FLOW_MEASURES,
            (x) => t(`flow.measure.${x}`),
            setMeasure,
          )}
          {select('flow.load', load, LOADS, (l) => t(`flow.load.${l}`), setLoad)}
          {select(
            'flow.vehicle',
            vehicle,
            ['all', ...kinds],
            (v) => t(v === 'all' ? 'flow.vehicle.all' : (`vehicle.${v}` as MessageKey)),
            setVehicle,
          )}
          {select(
            'flow.group',
            byType ? 'type' : 'object',
            ['object', 'type'] as const,
            (g) => t(`flow.group.${g}`),
            (g) => {
              setByType(g === 'type');
            },
          )}
        </div>
      </div>
      {m.rows.length === 0 ? (
        <p className="muted">{t('flow.none')}</p>
      ) : (
        <>
          <p className="small">
            {t('flow.summary', {
              lt: num(m.totals.lt, 0),
              te: num(m.totals.te, 0),
              trips: num(m.totals.trips, 0),
              tem: num(m.totals.tem / 1000, 1),
              d: num(m.totals.teWithPath > 0 ? m.totals.tem / m.totals.teWithPath : 0, 0),
              h: num(hours, 1),
            })}
            {m.totals.withoutPath > 0 && ` ${t('flow.withoutPath', { n: m.totals.withoutPath })}`}
          </p>
          <ul className="traffic-legend flow-legend" aria-label={t('flow.legend', { unit })}>
            {breaks.map((b, i) => {
              const lo = i === 0 ? 0 : (breaks[i - 1] ?? 0);
              return (
                <li key={b}>
                  <span
                    className="flow-swatch"
                    style={{ background: hex(theme.heat[heatColorIndex(i, breaks.length)] ?? 0) }}
                    aria-hidden="true"
                  />
                  {i === 0
                    ? t('traffic.range.first', { hi: num(b, legendDigits) })
                    : t('traffic.range', { lo: num(lo, legendDigits), hi: num(b, legendDigits) })}
                </li>
              );
            })}
            <li>
              <span className="flow-swatch flow-swatch-empty" aria-hidden="true">
                ·
              </span>
              {t('flow.legend.zero')}
            </li>
            <li className="muted">{unit}</li>
          </ul>
          {/* Beschriftung außerhalb des Scrollbereichs, damit sie nicht mitrollt (UI-Nachprüfung M1) */}
          <p id="flow-caption" className="muted small">
            {t('flow.caption', { unit, h: num(hours, 1) })}
          </p>
          <div className="flow-wrap" role="region" aria-labelledby="flow-caption" tabIndex={0}>
            <table className="dash-table flow-table" aria-describedby="flow-caption">
              <caption className="sr-only">{t('flow.caption.sr')}</caption>
              <thead>
                <tr>
                  <th scope="col">
                    <span aria-hidden="true">{t('flow.corner')}</span>
                    <span className="sr-only">{t('flow.corner.sr')}</span>
                  </th>
                  {m.cols.map((c) => (
                    <th key={c} scope="col" title={head(c).full}>
                      {label(c)}
                    </th>
                  ))}
                  <th scope="col" className="flow-sum-col">
                    {t('flow.sum')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {m.rows.map((r) => (
                  <tr key={r}>
                    <th scope="row" title={head(r).full}>
                      {label(r)}
                    </th>
                    {m.cols.map((c) => {
                      const v = m.cells.get(cellKey(r, c)) ?? 0;
                      const cls = heatClass(v / k, breaks);
                      const bg =
                        v > 0 && cls >= 0
                          ? theme.heat[heatColorIndex(cls, breaks.length)]
                          : undefined;
                      return (
                        <td
                          key={c}
                          className={
                            bg === undefined ? 'flow-empty' : `flow-cell flow-${textOn(bg)}`
                          }
                          style={bg === undefined ? undefined : { background: hex(bg) }}
                        >
                          {v > 0 ? (
                            fmt(v)
                          ) : (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="sr-only">0</span>
                            </>
                          )}
                        </td>
                      );
                    })}
                    <td className="flow-total flow-sum-col">{fmt(m.rowTotals.get(r) ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t('flow.sum')}</th>
                  {m.cols.map((c) => (
                    <td key={c} className="flow-total">
                      {fmt(m.colTotals.get(c) ?? 0)}
                    </td>
                  ))}
                  <td className="flow-total flow-sum-col">{fmt(m.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <details className="traffic-note">
            <summary className="small">{t('traffic.noteTitle')}</summary>
            <p className="muted small">{t('flow.note')}</p>
          </details>
        </>
      )}
    </article>
  );
}
