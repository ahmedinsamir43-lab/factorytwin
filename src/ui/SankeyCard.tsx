import { useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '../i18n';
import { VEHICLE_KINDS } from '../render/traffic';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useChartTheme } from './dashboard/chart-theme';
import { EChart } from './dashboard/EChart';
import { sankeyOption } from './dashboard/options';
import { isKnownType, type FlowLoad } from './flow-matrix';
import { SANKEY_MEASURES, sankeyFlows, type SankeyMeasure, type SankeyNode } from './sankey';
import { useNumberFormat, useT } from './useT';

const LOADS: readonly FlowLoad[] = ['all', 'full', 'empty'];
const NARROW_QUERY = '(max-width: 640px)';

/** Schmale Ansicht (Mobilgerät): Sankey von oben nach unten statt von links nach rechts. */
function useNarrow(): boolean {
  const mq = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(NARROW_QUERY)
      : undefined;
  const [narrow, setNarrow] = useState(() => mq()?.matches ?? false);
  useEffect(() => {
    const m = mq();
    if (!m) return;
    const on = () => {
      setNarrow(m.matches);
    };
    m.addEventListener('change', on);
    return () => {
      m.removeEventListener('change', on);
    };
  }, []);
  return narrow;
}

/**
 * Sankey-Diagramm der Mengenströme zwischen Bereichstypen einschließlich Leergut (US-308). Die
 * Werte stammen aus der Von-Nach-Matrix nach Bereichstyp; die Summen sind daher identisch. Die
 * Tabellenansicht listet jede Verbindung mit Voll- und Leergutanteil.
 */
export function SankeyCard() {
  const t = useT();
  const num = useNumberFormat();
  const theme = useChartTheme();
  const result = useRunStore((s) => s.result);
  const scenario = useScenarioStore((s) => s.scenario);
  const [measure, setMeasure] = useState<SankeyMeasure>('lt');
  const [load, setLoad] = useState<FlowLoad>('all');
  const [vehicle, setVehicle] = useState('all');
  const narrow = useNarrow();
  const types = useMemo(
    () => new Map((scenario?.layout.objects ?? []).map((o) => [o.id, o.type] as const)),
    [scenario],
  );
  const flows = useMemo(
    () =>
      result
        ? sankeyFlows(result.transports, { measure, load, vehicle, typeOf: (id) => types.get(id) })
        : undefined,
    [result, measure, load, vehicle, types],
  );
  if (!result || !flows || !scenario) return null;

  const unit = t(`flow.unit.${measure}`);
  const typeName = (type: string) => (isKnownType(type) ? t(`type.${type}` as MessageKey) : type);
  const nodeLabel = (n: SankeyNode) =>
    n.back ? t('sankey.back', { name: typeName(n.type) }) : typeName(n.type);
  const labelOf = new Map(flows.nodes.map((n) => [n.id, nodeLabel(n)] as const));
  const kinds = VEHICLE_KINDS.filter((k) => result.transports.some((r) => r.vehicleKind === k));
  const mixed = flows.links.some((l) => l.full > 0 && l.empty > 0);
  const fmt = (v: number) => num(v, 0);
  const hours = scenario.experiment.runLengthS / 3600;
  /** Tabelle und Screenreader: „(Rückfluss)“ statt des Symbols ↩ (UI-Review US-308 M6). */
  const tableLabel = (id: string) => {
    const n = flows.nodes.find((x) => x.id === id);
    return n?.back ? t('sankey.back.sr', { name: typeName(n.type) }) : (labelOf.get(id) ?? id);
  };
  const option = sankeyOption(theme, {
    nodes: flows.nodes.map((n) => ({
      id: n.id,
      label: labelOf.get(n.id) ?? n.id,
      depth: n.depth,
    })),
    links: flows.links,
    unit,
    fullLabel: t('flow.load.full'),
    emptyLabel: t('flow.load.empty'),
    formatValue: fmt,
    nodeText: (nid, inflow, outflow) =>
      t('sankey.node', { name: labelOf.get(nid) ?? nid, in: inflow, out: outflow }),
    vertical: narrow,
    // Beschriftung der letzten Spalte steht rechts neben dem Knoten (etwa 7 px je Zeichen)
    labelSpace: Math.max(
      80,
      ...flows.nodes
        .filter((n) => !flows.links.some((l) => l.source === n.id))
        .map((n) => 16 + 7 * (labelOf.get(n.id) ?? n.id).length),
    ),
  });
  const columns = new Set(flows.nodes.map((n) => n.depth)).size;
  // schmale Ansicht: Höhe unter dem sichtbaren Auswertungsbereich halten (UI-Review US-308 M3)
  const height = narrow
    ? Math.max(360, Math.min(440, 72 * Math.min(columns, 7)))
    : Math.max(260, Math.min(480, 60 + 36 * flows.nodes.length));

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
    <article className="dash-card" aria-labelledby="sankey-title">
      <div className="dash-card-head">
        <h3 id="sankey-title">{t('sankey.title')}</h3>
        <div className="flow-controls">
          {select(
            'flow.measure',
            measure,
            SANKEY_MEASURES,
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
        </div>
      </div>
      {flows.links.length === 0 ? (
        <p className="muted">{t('flow.none')}</p>
      ) : (
        <>
          <p className="small">
            {load === 'all'
              ? t('sankey.summary', {
                  total: fmt(flows.total),
                  full: fmt(flows.full),
                  empty: fmt(flows.empty),
                  unit,
                  h: num(hours, 1),
                })
              : t('sankey.summary.one', { total: fmt(flows.total), unit, h: num(hours, 1) })}
          </p>
          <ul className="traffic-legend sankey-legend" aria-label={t('sankey.legend')}>
            {load !== 'empty' && (
              <li>
                <span className="sankey-swatch sankey-full" aria-hidden="true" />
                {t('flow.load.full')}
              </li>
            )}
            {load !== 'full' && (
              <li>
                <span className="sankey-swatch sankey-empty" aria-hidden="true" />
                {t('flow.load.empty')}
              </li>
            )}
            {mixed && (
              <li>
                <span className="sankey-swatch sankey-mixed" aria-hidden="true" />
                {t('sankey.mixed')}
              </li>
            )}
            {flows.nodes.some((n) => n.back) && <li className="muted">{t('sankey.backNote')}</li>}
            {measure === 'te' && <li className="muted">{t('sankey.teNote')}</li>}
          </ul>
          <EChart
            option={option}
            height={height}
            label={t('sankey.aria', {
              n: flows.links.length,
              total: fmt(flows.total),
              unit,
            })}
          />
          <details className="traffic-note">
            <summary className="small">{t('sankey.table')}</summary>
            <div className="flow-wrap" role="region" aria-label={t('sankey.table')} tabIndex={0}>
              <table className="dash-table">
                <caption className="sr-only">{t('sankey.table')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('sankey.col.from')}</th>
                    <th scope="col" className="text-cell">
                      {t('sankey.col.to')}
                    </th>
                    <th scope="col">{t('flow.load.full')}</th>
                    <th scope="col">{t('flow.load.empty')}</th>
                    <th scope="col">{t('flow.sum')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...flows.links]
                    .sort((a, b) => b.value - a.value)
                    .map((l) => (
                      <tr key={`${l.source}|${l.target}`}>
                        <th scope="row">{tableLabel(l.source)}</th>
                        <td className="text-cell">{tableLabel(l.target)}</td>
                        <td>{fmt(l.full)}</td>
                        <td>{fmt(l.empty)}</td>
                        <td>{fmt(l.value)}</td>
                      </tr>
                    ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={2}>
                      {t('flow.sum')}
                    </th>
                    <td>{fmt(flows.full)}</td>
                    <td>{fmt(flows.empty)}</td>
                    <td>{fmt(flows.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="muted small">{t('sankey.note')}</p>
          </details>
        </>
      )}
    </article>
  );
}
