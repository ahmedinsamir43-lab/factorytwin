import { useMemo, useState } from 'react';
import type { MessageKey } from '../i18n';
import type { StopRecord } from '../sim/model/factory-model';
import { reachLevel, reachMin, slotPlanning } from '../domain/planning/slot-planning';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useChartTheme } from './dashboard/chart-theme';
import { EChart } from './dashboard/EChart';
import { FlowMatrixCard } from './FlowMatrixCard';
import { SankeyCard } from './SankeyCard';
import ComparisonPanel from './ComparisonPanel';
import ExperimentPanel from './ExperimentPanel';
import {
  INVENTORY_GROUPS,
  INVENTORY_UNIT,
  MAX_SERIES,
  groupSeries,
  inventoryOption,
  paretoOption,
  partHeatmapOption,
  partSeriesKeys,
  paretoRows,
  stateShareOption,
  type InventoryGroup,
} from './dashboard/options';
import { useFormatWhen, useNumberFormat, useT } from './useT';

/**
 * Auswertung mit Einzellauf-Diagrammen und Replikationsversuch. Die Versuchskarte hängt an genau
 * einer Stelle, damit Eingaben und Fokus beim Eintreffen des Einzellaufergebnisses erhalten bleiben.
 */
export default function Dashboard() {
  return (
    <section className="dashboard" aria-labelledby="dash-title">
      <RunAnalysis />
      <FlowMatrixCard />
      <SankeyCard />
      <ExperimentPanel />
      <ComparisonPanel />
    </section>
  );
}

/**
 * Kennzahlen-Dashboard (US-301): Bestandsverläufe, gestapelte Zustandsanteile und
 * Stillstands-Pareto. Jedes Diagramm nennt Einheit und Zeitbezug und hat eine Tabellenansicht
 * (Barrierefreiheit, Entlastung für Farben unter 3 : 1 im hellen Schema).
 */
function RunAnalysis() {
  const t = useT();
  const when = useFormatWhen();
  const num = useNumberFormat();
  const theme = useChartTheme();
  const result = useRunStore((s) => s.result);
  const warmUpS = useRunStore((s) => s.warmUpS);
  const endTime = useRunStore((s) => s.endTime);
  const scenario = useScenarioStore((s) => s.scenario);
  const objects = scenario?.layout.objects;
  const planning = useMemo(
    () => (scenario ? slotPlanning(scenario) : new Map<string, never>()),
    [scenario],
  );
  const [group, setGroup] = useState<InventoryGroup>('lineRack');
  const [kind, setKind] = useState<'station' | 'vehicle'>('station');

  const groups = useMemo(
    () =>
      result ? groupSeries(result.series, objects ?? []) : new Map<InventoryGroup, string[]>(),
    [result, objects],
  );
  const available = INVENTORY_GROUPS.filter((g) => (groups.get(g)?.length ?? 0) > 0);
  const activeGroup = available.includes(group) ? group : available[0];
  const keys = activeGroup ? (groups.get(activeGroup) ?? []) : [];
  const unit = activeGroup ? t(`dash.unit.${INVENTORY_UNIT[activeGroup]}`) : '';
  const seriesName = (key: string) => key.slice(key.indexOf(':') + 1);
  const causeLabel = (c: StopRecord['cause']) => t(`dash.cause.${c}`);
  const stateLabel = (s: string) =>
    t((kind === 'station' ? `legend.${s}` : `legend.vehicle.${s}`) as MessageKey);

  if (!result) {
    return (
      <>
        <h2 id="dash-title">{t('dash.title')}</h2>
        <p className="muted">{t('dash.empty')}</p>
      </>
    );
  }

  const inventory = inventoryOption(theme, {
    series: result.series,
    keys,
    name: seriesName,
    unit,
    timeAxis: t('dash.time'),
    warmUpS,
    warmUpLabel: t('dash.warmUp'),
    formatTime: when,
    formatValue: (v) => num(v, Number.isInteger(v) ? 0 : 1),
  });
  // Kennwerte je Reihe über den Auswertungszeitraum (aus den Rasterwerten)
  const evalIdx = result.series.t.flatMap((x, i) => (x >= warmUpS ? [i] : []));
  const slotOf = (key: string) => key.slice(key.indexOf(':') + 1);
  const describePart = new Map(scenario?.parts.map((p) => [p.partNo, p.description]) ?? []);
  // Plätze nach Kritikalität: Leerzeit absteigend, dann minimale Reichweite aufsteigend (M3)
  const partStats = partSeriesKeys(result.series, objects ?? [])
    .map((k) => {
      const slot = slotOf(k);
      const pl = planning.get(slot);
      const minPcs = result.stockMin[slot];
      const partNo = slot.slice(slot.indexOf('/') + 1);
      return {
        key: k,
        slot,
        partNo,
        description: describePart.get(partNo) ?? '',
        plan: pl,
        minPcs,
        minReach: pl && minPcs !== undefined ? reachMin(minPcs, pl) : undefined,
        worst: pl && minPcs !== undefined ? reachLevel(minPcs, pl) : undefined,
        emptyMin: (result.stockEmptyS[slot] ?? 0) / 60,
      };
    })
    .sort(
      (a, b) =>
        b.emptyMin - a.emptyMin ||
        (a.minReach ?? Number.POSITIVE_INFINITY) - (b.minReach ?? Number.POSITIVE_INFINITY) ||
        a.slot.localeCompare(b.slot),
    );
  const partKeys = partStats.map((p) => p.key);
  const slotLabel = (slot: string) => slot.replace('/', ' · ');
  // Fehlteilereignisse zählen je Sachnummer: Wert nur in der ersten Zeile, sonst Verweis (M4)
  const firstSlotOfPart = new Map<string, string>();
  for (const p of partStats)
    if (!firstSlotOfPart.has(p.partNo)) firstSlotOfPart.set(p.partNo, p.slot);
  const emptied = partStats.filter((p) => p.emptyMin > 0);
  const belowCycle = partStats.filter((p) => p.worst === 'critical').length;
  const partsSummary =
    emptied.length > 0
      ? t('dash.parts.summaryEmpty', {
          n: emptied.length,
          total: partStats.length,
          list: emptied
            .map((p) => `${slotLabel(p.slot)} (${p.description}) ${num(p.emptyMin, 0)} min`)
            .join('; '),
        })
      : t('dash.parts.summaryNone', { n: belowCycle, total: partStats.length });
  const levelOf = (k: string, ltEq: number) => {
    const pl = planning.get(slotOf(k));
    if (!pl) return ltEq <= 0 ? 'empty' : 'ok';
    return reachLevel(ltEq * pl.qtyPerContainer, pl);
  };
  const heat = partHeatmapOption(theme, {
    series: result.series,
    keys: partKeys,
    name: (k) => slotLabel(slotOf(k)),
    levelOf,
    levelLabel: (l) => t(`dash.reach.${l}`),
    describe: (k, ltEq) => {
      const slot = slotOf(k);
      const pl = planning.get(slot);
      const pcs = ltEq * (pl?.qtyPerContainer ?? 1);
      const desc = describePart.get(slot.slice(slot.indexOf('/') + 1)) ?? '';
      return `${desc}<br/>${t('dash.parts.cell', {
        pcs: num(pcs, 0),
        lt: num(ltEq, 1),
        reach: pl ? num(reachMin(pcs, pl), 0) : '–',
      })}${
        pl
          ? `<br/>${t('dash.parts.limits', { cycle: num(pl.cycleMin, 0), wbz: num(pl.wbzMin, 0) })}`
          : ''
      }`;
    },
    timeAxis: t('dash.time'),
    formatTime: when,
    warmUpS,
  });
  const states = kind === 'station' ? result.stationStates : result.tuggerStates;
  const stateOpt = stateShareOption(theme, {
    kind,
    states,
    stateLabel,
    formatPct: (v) => num(v, 1),
    formatH: (h) => num(h, 1),
  });
  const ongoingMin = Object.entries(result.kpis)
    .filter(([k]) => k.endsWith('stopOngoingMin'))
    .reduce((acc, [, v]) => acc + v, 0);
  const rows = paretoRows(result.stopsByStation, causeLabel, t('dash.pareto.other'));
  const pareto = paretoOption(theme, rows, {
    minutes: (v) => num(v, 1),
    // abgerundet: 100 % erst beim letzten Balken (UI-Review M4)
    pct: (v) => num(v >= 100 - 1e-9 ? 100 : Math.floor(v), 0),
    unit: t('dash.unit.min'),
    stopsLabel: t('dash.pareto.stops'),
  });

  // Tabelle mit allen Reihen, auch über die im Diagramm gezeigten hinaus (N2)
  const stats = keys.map((k) => {
    const v = evalIdx
      .map((i) => result.series.values[k]?.[i] ?? Number.NaN)
      .filter(Number.isFinite);
    const mean = v.length > 0 ? v.reduce((a, b) => a + b, 0) / v.length : Number.NaN;
    return { key: k, min: Math.min(...v), mean, max: Math.max(...v) };
  });

  return (
    <>
      <header className="dash-head">
        <h2 id="dash-title">{t('dash.title')}</h2>
        <p className="muted">{t('dash.period', { from: when(warmUpS), to: when(endTime) })}</p>
      </header>

      <article className="dash-card" aria-labelledby="dash-inv">
        <div className="dash-card-head">
          <h3 id="dash-inv">
            {t('dash.inventory.title')}: {activeGroup ? t(`dash.group.${activeGroup}`) : ''}
          </h3>
          <label>
            {t('dash.area')}{' '}
            <select
              value={activeGroup}
              onChange={(e) => {
                setGroup(e.target.value as InventoryGroup);
              }}
            >
              {available.map((g) => (
                <option key={g} value={g}>
                  {t(`dash.group.${g}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <EChart
          option={inventory}
          height={300}
          label={`${t('dash.inventory.title')} – ${activeGroup ? t(`dash.group.${activeGroup}`) : ''}, ${unit}`}
        />
        <p className="muted small">
          {t('dash.inventory.note', { m: result.series.intervalS / 60 })}
          {keys.length > MAX_SERIES &&
            ` ${t('dash.inventory.more', { n: MAX_SERIES, total: keys.length })}`}
        </p>
        <details>
          <summary>{t('dash.table')}</summary>
          <table className="dash-table">
            <caption className="muted small">
              {t('dash.tableNote')} ({unit})
            </caption>
            <thead>
              <tr>
                <th scope="col">{t('dash.col.series')}</th>
                <th scope="col">{t('dash.col.min')}</th>
                <th scope="col">{t('dash.col.mean')}</th>
                <th scope="col">{t('dash.col.max')}</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.key}>
                  <th scope="row">{seriesName(s.key)}</th>
                  <td>{num(s.min, 0)}</td>
                  <td>{num(s.mean, 1)}</td>
                  <td>{num(s.max, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </article>

      {partKeys.length > 0 && (
        <article className="dash-card" aria-labelledby="dash-parts">
          <div className="dash-card-head">
            <h3 id="dash-parts">{t('dash.parts.title')}</h3>
          </div>
          <p className="small" role="status">
            {partsSummary}
          </p>
          <EChart
            option={heat}
            height={90 + 18 * partKeys.length}
            label={`${t('dash.parts.title')}: ${partsSummary}`}
          />
          <p className="muted small">{t('dash.parts.note', { m: result.series.intervalS / 60 })}</p>
          <details>
            <summary>{t('dash.table')}</summary>
            <table className="dash-table">
              <caption className="muted small">{t('dash.parts.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('dash.col.slot')}</th>
                  <th scope="col" className="text">
                    {t('dash.col.part')}
                  </th>
                  <th scope="col" className="text">
                    {t('dash.col.worst')}
                  </th>
                  <th scope="col">{t('dash.col.planRate')}</th>
                  <th scope="col">{t('dash.col.limits')}</th>
                  <th scope="col">{t('dash.col.minPcs')}</th>
                  <th scope="col">{t('dash.col.minReach')}</th>
                  <th scope="col">{t('dash.col.emptyMin')}</th>
                  <th scope="col">{t('dash.col.missingEvents')}</th>
                </tr>
              </thead>
              <tbody>
                {partStats.map((p) => (
                  <tr key={p.key}>
                    <th scope="row">{slotLabel(p.slot)}</th>
                    <td className="text">{p.description}</td>
                    <td className="text">{p.worst ? t(`dash.reach.${p.worst}`) : '–'}</td>
                    <td>{p.plan ? num(p.plan.planPcsPerMin * 60, 0) : '–'}</td>
                    <td>
                      {p.plan ? `${num(p.plan.cycleMin, 0)} / ${num(p.plan.wbzMin, 0)}` : '–'}
                    </td>
                    <td>{p.minPcs === undefined ? '–' : num(p.minPcs, 0)}</td>
                    <td>{p.minReach === undefined ? '–' : num(p.minReach, 0)}</td>
                    <td>{num(p.emptyMin, 1)}</td>
                    <td>
                      {firstSlotOfPart.get(p.partNo) === p.slot
                        ? (result.missingPartEvents[p.partNo] ?? 0)
                        : t('dash.parts.seeRow', {
                            slot: slotLabel(firstSlotOfPart.get(p.partNo) ?? ''),
                          })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </article>
      )}

      <article className="dash-card" aria-labelledby="dash-states">
        <div className="dash-card-head">
          <h3 id="dash-states">{t('dash.states.title')}</h3>
          <label>
            {t('dash.states.kind')}{' '}
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as 'station' | 'vehicle');
              }}
            >
              <option value="station">{t('dash.states.stations')}</option>
              <option value="vehicle">{t('dash.states.vehicles')}</option>
            </select>
          </label>
        </div>
        <EChart
          option={stateOpt}
          height={Math.max(220, 60 + 30 * Object.keys(states).length)}
          label={`${t('dash.states.title')} – ${t(kind === 'station' ? 'dash.states.stations' : 'dash.states.vehicles')}, %`}
        />
        <p className="muted small">{t('dash.states.note')}</p>
        <details>
          <summary>{t('dash.table')}</summary>
          <table className="dash-table">
            <thead>
              <tr>
                <th scope="col">{t('dash.col.resource')}</th>
                <th scope="col">{t('dash.col.state')}</th>
                <th scope="col">{t('dash.col.share')} (%)</th>
              </tr>
            </thead>
            <tbody>
              {Object.keys(states)
                .sort()
                .flatMap((r) => {
                  const st = states[r] ?? {};
                  const tot = Object.values(st).reduce((a, b) => a + b, 0);
                  return Object.entries(st)
                    .filter(([, v]) => v > 0)
                    .map(([s, v]) => (
                      <tr key={`${r}/${s}`}>
                        <th scope="row">{r}</th>
                        <td>{stateLabel(s)}</td>
                        <td>{num(tot > 0 ? (v / tot) * 100 : 0, 1)}</td>
                      </tr>
                    ));
                })}
            </tbody>
          </table>
        </details>
      </article>

      <article className="dash-card" aria-labelledby="dash-pareto">
        <div className="dash-card-head">
          <h3 id="dash-pareto">{t('dash.pareto.title')}</h3>
        </div>
        {rows.length === 0 ? (
          <p className="muted">{t('dash.pareto.none')}</p>
        ) : (
          <EChart
            option={pareto}
            height={320}
            label={`${t('dash.pareto.title')}, ${t('dash.unit.min')}`}
          />
        )}
        {rows.length > 0 && (
          <p className="small">
            {t('dash.pareto.sum', {
              sum: num(
                rows.reduce((acc, r) => acc + r.minutes, 0),
                1,
              ),
            })}
            {ongoingMin > 0 && ` ${t('dash.pareto.ongoing', { ongoing: num(ongoingMin, 1) })}`}
          </p>
        )}
        <p className="muted small">{t('dash.pareto.note')}</p>
        {rows.length > 0 && (
          <details>
            <summary>{t('dash.table')}</summary>
            <table className="dash-table">
              <thead>
                <tr>
                  <th scope="col">{t('dash.col.rank')}</th>
                  <th scope="col">{t('dash.col.station')}</th>
                  <th scope="col">{t('dash.col.cause')}</th>
                  <th scope="col">
                    {t('dash.col.minutes')} ({t('dash.unit.min')})
                  </th>
                  <th scope="col">{t('dash.col.count')}</th>
                  <th scope="col">{t('dash.col.cumulative')} (%)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.label}>
                    <td>{i + 1}</td>
                    <th scope="row">{r.station || r.label}</th>
                    <td>{r.cause === 'other' ? '–' : causeLabel(r.cause)}</td>
                    <td>{num(r.minutes, 1)}</td>
                    <td>{r.count}</td>
                    <td>{num(r.cumulativePct, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </article>
    </>
  );
}
