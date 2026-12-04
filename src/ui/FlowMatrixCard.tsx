import { useMemo, useState } from 'react';
import { canvasTheme } from '../render/palette';
import { heatBreaks, heatClass, heatColorIndex } from '../render/traffic';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { cellKey, flowMatrix, textOn, type FlowLoad, type FlowMeasure } from './flow-matrix';
import { useResolvedTheme } from './theme';
import { useNumberFormat, useT } from './useT';

const LOADS: readonly FlowLoad[] = ['all', 'full', 'empty'];
const MEASURES: readonly FlowMeasure[] = ['lt', 'ltm'];
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/**
 * Von-Nach-Matrix (US-305): bewegte Ladungsträger bzw. Transportleistung je Quelle und Senke im
 * Auswertungszeitraum eines Laufs. Zellen sind nach fünf Klassen schattiert; der Wert steht immer
 * als Zahl in der Zelle, die Schattierung ist nur Zusatz.
 */
export function FlowMatrixCard() {
  const t = useT();
  const num = useNumberFormat();
  const result = useRunStore((s) => s.result);
  const scenario = useScenarioStore((s) => s.scenario);
  const theme = canvasTheme(useResolvedTheme() === 'dark');
  const [load, setLoad] = useState<FlowLoad>('all');
  const [measure, setMeasure] = useState<FlowMeasure>('lt');

  const m = useMemo(
    () => (result ? flowMatrix(result.transports, load, measure) : undefined),
    [result, load, measure],
  );
  const names = useMemo(
    () => new Map((scenario?.layout.objects ?? []).map((o) => [o.id, o.name] as const)),
    [scenario],
  );
  if (!result || !m || !scenario) return null;

  const breaks = heatBreaks(Math.max(0, ...m.cells.values()));
  const digits = 0;
  const hours = scenario.experiment.runLengthS / 3600;
  const name = (id: string) => names.get(id) ?? id;
  const unit = t(`flow.unit.${measure}`);

  return (
    <article className="dash-card" aria-labelledby="flow-title">
      <div className="dash-card-head">
        <h3 id="flow-title">{t('flow.title')}</h3>
        <div className="flow-controls">
          <label>
            {t('flow.load')}{' '}
            <select
              value={load}
              onChange={(e) => {
                setLoad(e.target.value as FlowLoad);
              }}
            >
              {LOADS.map((l) => (
                <option key={l} value={l}>
                  {t(`flow.load.${l}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('flow.measure')}{' '}
            <select
              value={measure}
              onChange={(e) => {
                setMeasure(e.target.value as FlowMeasure);
              }}
            >
              {MEASURES.map((x) => (
                <option key={x} value={x}>
                  {t(`flow.unit.${x}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {m.rows.length === 0 ? (
        <p className="muted">{t('flow.none')}</p>
      ) : (
        <>
          <p className="small">
            {t('flow.summary', {
              lt: num(m.totalLt, 0),
              ltm: num(m.totalLtm / 1000, 1),
              d: num(m.totalLt > 0 ? m.totalLtm / m.totalLt : 0, 0),
              h: num(hours, 1),
            })}
          </p>
          <p id="flow-caption" className="muted small">
            {t('flow.caption', { unit })}
          </p>
          <div className="exp-table-wrap" role="region" aria-labelledby="flow-caption" tabIndex={0}>
            <table className="dash-table flow-table">
              <thead>
                <tr>
                  <th scope="col">{t('flow.corner')}</th>
                  {m.cols.map((c) => (
                    <th key={c} scope="col">
                      {name(c)}
                    </th>
                  ))}
                  <th scope="col">{t('flow.sum')}</th>
                </tr>
              </thead>
              <tbody>
                {m.rows.map((r) => (
                  <tr key={r}>
                    <th scope="row">{name(r)}</th>
                    {m.cols.map((c) => {
                      const v = m.cells.get(cellKey(r, c)) ?? 0;
                      const k = heatClass(v, breaks);
                      const bg = k >= 0 ? theme.heat[heatColorIndex(k, breaks.length)] : undefined;
                      return (
                        <td
                          key={c}
                          className={
                            bg === undefined ? 'flow-empty' : `flow-cell flow-${textOn(bg)}`
                          }
                          style={bg === undefined ? undefined : { background: hex(bg) }}
                        >
                          {v > 0 ? num(v, digits) : '·'}
                        </td>
                      );
                    })}
                    <td className="flow-total">{num(m.rowTotals.get(r) ?? 0, digits)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">{t('flow.sum')}</th>
                  {m.cols.map((c) => (
                    <td key={c} className="flow-total">
                      {num(m.colTotals.get(c) ?? 0, digits)}
                    </td>
                  ))}
                  <td className="flow-total">{num(m.total, digits)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted small">{t('flow.note')}</p>
        </>
      )}
    </article>
  );
}
