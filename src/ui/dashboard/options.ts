import type { EChartsCoreOption } from 'echarts/core';
import type { LayoutObject } from '../../domain/schema/scenario';
import {
  cssHex,
  stationStateChartColor,
  stopCauseChartColor,
  vehicleStateChartColor,
} from '../../render/palette';
import type { StopRecord } from '../../sim/model/factory-model';
import type { TimeSeriesResult } from '../../sim/model/series';
import { REACH_LEVELS, type ReachLevel } from '../../domain/planning/slot-planning';

/** Farben des Diagrammrahmens aus den CSS-Tokens des aktiven Schemas (ADR-0015). */
export interface ChartTheme {
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly surface: string;
  /** Kategoriale Farben in fester Reihenfolge (8 Plätze). */
  readonly series: readonly string[];
  /** Reichweitenstufen der Heatmap mit geordneter Helligkeit (Tokens `--reach-*`). */
  readonly reach: Readonly<Record<ReachLevel, string>>;
}

export type InventoryGroup = 'wip' | 'lineRack' | 'supermarket' | 'staging' | 'storage' | 'empties';

export const INVENTORY_GROUPS: readonly InventoryGroup[] = [
  'lineRack',
  'supermarket',
  'staging',
  'storage',
  'empties',
  'wip',
];

/** Einheit je Gruppe: Stück, volle Ladungsträger, Ladeeinheiten bzw. Leergut-Ladungsträger. */
export const INVENTORY_UNIT: Record<InventoryGroup, 'pcs' | 'fullLT' | 'le' | 'emptyLT'> = {
  wip: 'pcs',
  lineRack: 'fullLT',
  supermarket: 'fullLT',
  staging: 'fullLT',
  storage: 'le',
  empties: 'emptyLT',
};

/** Höchstzahl der Reihen je Diagramm: so viele kategoriale Farben stehen zur Verfügung. */
export const MAX_SERIES = 8;

/**
 * Ordnet die Zeitreihen den Bereichen zu. `slots:` an Lagerobjekten entfällt, weil das Lager in
 * Ladeeinheiten (`storage:`) dargestellt wird.
 */
export function groupSeries(
  series: TimeSeriesResult,
  objects: readonly Pick<LayoutObject, 'id' | 'type'>[],
): Map<InventoryGroup, string[]> {
  const typeOf = new Map(objects.map((o) => [o.id, o.type]));
  const out = new Map<InventoryGroup, string[]>();
  const add = (g: InventoryGroup, key: string) => {
    out.set(g, [...(out.get(g) ?? []), key]);
  };
  for (const key of Object.keys(series.values).sort()) {
    const [kind, id = ''] = key.split(':');
    if (kind === 'wip') add('wip', key);
    else if (kind === 'storage') add('storage', key);
    else if (kind === 'empties') add('empties', key);
    else if (kind === 'slots') {
      const type = typeOf.get(id);
      if (type === 'lineRack') add('lineRack', key);
      else if (type === 'supermarket') add('supermarket', key);
      else if (type === 'stagingArea' || type === 'buffer') add('staging', key);
    }
  }
  return out;
}

const axisCommon = (th: ChartTheme) => ({
  axisLine: { lineStyle: { color: th.border } },
  axisTick: { lineStyle: { color: th.border } },
  axisLabel: { color: th.muted },
  splitLine: { lineStyle: { color: th.border, opacity: 0.6 } },
  nameTextStyle: { color: th.muted },
});

const tooltipCommon = (th: ChartTheme) => ({
  backgroundColor: th.surface,
  borderColor: th.border,
  textStyle: { color: th.text },
});

/** Zeitachsenteilung in vollen Stunden (1, 2, 3, 4, 6, 8, 12, 24 h), etwa 4–8 Teilstriche. */
export function timeAxisInterval(spanS: number): number {
  const steps = [1, 2, 3, 4, 6, 8, 12, 24, 48, 168].map((h) => h * 3600);
  return steps.find((st) => spanS / st <= 8) ?? 168 * 3600;
}

export interface InventoryInput {
  readonly series: TimeSeriesResult;
  readonly keys: readonly string[];
  readonly name: (key: string) => string;
  readonly unit: string;
  readonly timeAxis: string;
  readonly warmUpS: number;
  readonly warmUpLabel: string;
  readonly formatTime: (s: number) => string;
  readonly formatValue: (v: number) => string;
}

/**
 * Bestandsverlauf als Treppenlinie (Bestände ändern sich sprunghaft an Ereignissen). Eine Achse;
 * die Einschwingphase ist als Fläche hinterlegt. Farben folgen der Entität in fester Reihenfolge.
 */
export function inventoryOption(th: ChartTheme, inp: InventoryInput): EChartsCoreOption {
  const { t, values } = inp.series;
  const keys = inp.keys.slice(0, MAX_SERIES);
  const end = t[t.length - 1] ?? 0;
  return {
    animation: false,
    aria: { enabled: false },
    color: keys.map((_k, i) => th.series[i % th.series.length] ?? th.text),
    textStyle: { color: th.text },
    grid: {
      left: 8,
      right: 16,
      top: 48,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'all',
    },
    legend: { type: 'plain', top: 0, textStyle: { color: th.text }, show: keys.length > 1 },
    tooltip: {
      trigger: 'axis',
      ...tooltipCommon(th),
      axisPointer: { type: 'line', lineStyle: { color: th.muted } },
      valueFormatter: (v: unknown) =>
        typeof v === 'number' ? `${inp.formatValue(v)} ${inp.unit}` : '–',
    },
    xAxis: {
      type: 'value',
      min: t[0] ?? 0,
      max: end,
      interval: timeAxisInterval(end - (t[0] ?? 0)),
      name: inp.timeAxis,
      nameLocation: 'middle',
      nameGap: 28,
      ...axisCommon(th),
      splitLine: { show: false },
      axisLabel: {
        color: th.muted,
        formatter: (v: number) => inp.formatTime(v),
        hideOverlap: true,
      },
      axisPointer: { label: { formatter: (p: { value: number }) => inp.formatTime(p.value) } },
    },
    yAxis: { type: 'value', name: inp.unit, min: 0, ...axisCommon(th) },
    series: keys.map((key, i) => ({
      type: 'line',
      name: inp.name(key),
      step: 'end',
      showSymbol: false,
      lineStyle: { width: 2 },
      // Hervorheben beim Überfahren von Linie oder Legende, übrige Reihen treten zurück (H4)
      emphasis: { focus: 'series' },
      blur: { lineStyle: { opacity: 0.15 } },
      data: t.map((x, j) => [x, values[key]?.[j] ?? null]),
      ...(i === 0 && inp.warmUpS > 0
        ? {
            markArea: {
              silent: true,
              itemStyle: { color: th.muted, opacity: 0.12 },
              label: { color: th.muted, position: 'insideTopLeft', fontSize: 11 },
              data: [[{ xAxis: t[0] ?? 0, name: inp.warmUpLabel }, { xAxis: inp.warmUpS }]],
            },
          }
        : {}),
    })),
  };
}

export interface StateShareInput {
  readonly kind: 'station' | 'vehicle';
  /** Zustandsdauern in s je Ressource. */
  readonly states: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly stateLabel: (state: string) => string;
  readonly formatPct: (v: number) => string;
  readonly formatH: (h: number) => string;
}

/** Gestapelte Zustandsanteile je Ressource in % (100-%-Balken), Reihenfolge der Zustände fest. */
export function stateShareOption(th: ChartTheme, inp: StateShareInput): EChartsCoreOption {
  const colors: Record<string, number> =
    inp.kind === 'station' ? stationStateChartColor : vehicleStateChartColor;
  const resources = Object.keys(inp.states).sort();
  const totals = resources.map((r) =>
    Object.values(inp.states[r] ?? {}).reduce((a, b) => a + b, 0),
  );
  const present = Object.keys(colors).filter((s) =>
    resources.some((r) => (inp.states[r]?.[s] ?? 0) > 0),
  );
  return {
    animation: false,
    aria: { enabled: false },
    textStyle: { color: th.text },
    grid: {
      left: 8,
      right: 16,
      top: 48,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'all',
    },
    legend: { type: 'plain', top: 0, textStyle: { color: th.text } },
    tooltip: {
      trigger: 'item',
      ...tooltipCommon(th),
      formatter: (p: { seriesName: string; name: string; value: number; dataIndex: number }) =>
        `${p.name} · ${p.seriesName}<br/>${inp.formatPct(p.value)} % · ${inp.formatH(
          ((totals[p.dataIndex] ?? 0) * p.value) / 100 / 3600,
        )} h`,
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: 100,
      name: '%',
      ...axisCommon(th),
    },
    yAxis: {
      type: 'category',
      data: resources,
      inverse: true,
      ...axisCommon(th),
      splitLine: { show: false },
    },
    series: present.map((s) => ({
      type: 'bar',
      name: inp.stateLabel(s),
      stack: 'share',
      barMaxWidth: 22,
      itemStyle: { color: cssHex(colors[s] ?? 0), borderColor: th.surface, borderWidth: 1 },
      emphasis: { focus: 'series' },
      data: resources.map((r, i) => {
        const tot = totals[i] ?? 0;
        return tot > 0 ? ((inp.states[r]?.[s] ?? 0) / tot) * 100 : 0;
      }),
    })),
  };
}

export interface ParetoRow {
  readonly label: string;
  readonly station: string;
  readonly cause: StopRecord['cause'] | 'other';
  readonly minutes: number;
  readonly count: number;
  /** Kumulierter Anteil am gesamten Bandstillstand in %. */
  readonly cumulativePct: number;
}

/** Pareto-Reihenfolge: absteigend nach Dauer, ab Rang `top` zu „übrige“ zusammengefasst. */
export function paretoRows(
  records: readonly StopRecord[],
  causeLabel: (c: StopRecord['cause']) => string,
  otherLabel: string,
  top = 10,
): ParetoRow[] {
  const sorted = records.filter((r) => r.seconds > 0).sort((a, b) => b.seconds - a.seconds);
  const total = sorted.reduce((a, r) => a + r.seconds, 0);
  const head = sorted.slice(0, top);
  const tail = sorted.slice(top);
  const rows: Omit<ParetoRow, 'cumulativePct'>[] = head.map((r) => ({
    label: `${r.station} · ${causeLabel(r.cause)}`,
    station: r.station,
    cause: r.cause,
    minutes: r.seconds / 60,
    count: r.count,
  }));
  if (tail.length > 0)
    rows.push({
      label: otherLabel,
      station: '',
      cause: 'other',
      minutes: tail.reduce((a, r) => a + r.seconds, 0) / 60,
      count: tail.reduce((a, r) => a + r.count, 0),
    });
  let cum = 0;
  return rows.map((r) => {
    cum += r.minutes * 60;
    return { ...r, cumulativePct: total > 0 ? (cum / total) * 100 : 0 };
  });
}

/**
 * Stillstands-Pareto mit einer Achse (Minuten). Der kumulierte Anteil steht als Beschriftung über
 * den Balken statt auf einer zweiten Skala; die Farbe codiert die Ursache wie die Banner.
 */
export function paretoOption(
  th: ChartTheme,
  rows: readonly ParetoRow[],
  fmt: {
    readonly minutes: (v: number) => string;
    readonly pct: (v: number) => string;
    readonly unit: string;
    readonly stopsLabel: string;
  },
): EChartsCoreOption {
  return {
    animation: false,
    aria: { enabled: false },
    textStyle: { color: th.text },
    grid: {
      left: 8,
      right: 16,
      top: 32,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'all',
    },
    tooltip: {
      trigger: 'item',
      ...tooltipCommon(th),
      formatter: (p: { dataIndex: number }) => {
        const r = rows[p.dataIndex];
        return r
          ? `${r.label}<br/>${fmt.minutes(r.minutes)} ${fmt.unit} · ${String(r.count)} ${fmt.stopsLabel}<br/>Σ ${fmt.pct(r.cumulativePct)} %`
          : '';
      },
    },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.label),
      ...axisCommon(th),
      axisLabel: { color: th.muted, rotate: 30, interval: 0, fontSize: 11 },
    },
    yAxis: { type: 'value', name: fmt.unit, min: 0, ...axisCommon(th) },
    series: [
      {
        type: 'bar',
        barMaxWidth: 36,
        data: rows.map((r) => ({
          value: r.minutes,
          itemStyle: {
            color: r.cause === 'other' ? th.muted : cssHex(stopCauseChartColor[r.cause]),
            borderRadius: [4, 4, 0, 0],
          },
        })),
        label: {
          show: true,
          position: 'top',
          color: th.text,
          fontSize: 11,
          formatter: (p: { dataIndex: number }) =>
            `Σ ${fmt.pct(rows[p.dataIndex]?.cumulativePct ?? 0)} %`,
        },
      },
    ],
  };
}

/** Reihen je Sachnummer am Linienregal: `slot:<Regal>/<Sachnummer>` (K2). */
export function partSeriesKeys(
  series: TimeSeriesResult,
  objects: readonly Pick<LayoutObject, 'id' | 'type'>[],
): string[] {
  const lineRacks = new Set(objects.filter((o) => o.type === 'lineRack').map((o) => o.id));
  return Object.keys(series.values)
    .filter((k) => {
      if (!k.startsWith('slot:')) return false;
      const slot = k.slice(5);
      return lineRacks.has(slot.slice(0, slot.indexOf('/')));
    })
    .sort();
}

export interface PartHeatmapInput {
  readonly series: TimeSeriesResult;
  readonly keys: readonly string[];
  readonly name: (key: string) => string;
  /** Reichweitenstufe einer Zelle aus dem Rasterwert (LT-Äquivalente) des Platzes. */
  readonly levelOf: (key: string, ltEq: number) => ReachLevel;
  readonly levelLabel: (l: ReachLevel) => string;
  /** Tooltiptext einer Zelle (Stück, LT-Äquivalente, Reichweite). */
  readonly describe: (key: string, ltEq: number) => string;
  readonly timeAxis: string;
  readonly formatTime: (s: number) => string;
  /** Ende der Einschwingphase in s; gezeigt wird nur der Auswertungszeitraum (UI-Review H-neu-1). */
  readonly warmUpS: number;
}

/**
 * Reichweite je Sachnummer als Heatmap (Zeile = Regalplatz, Spalte = Rasterpunkt). „Leer“ und
 * „kritisch“ tragen die reservierten Zustandsfarben mit Beschriftung in der Legende; „knapp“ und
 * „ausreichend“ sind zwei Stufen desselben Farbtons (UI-Review US-301, K2/H4; A-61).
 */
export function partHeatmapOption(th: ChartTheme, inp: PartHeatmapInput): EChartsCoreOption {
  const { t, values, intervalS } = inp.series;
  // nur der Auswertungszeitraum, wie Tabelle und Kopfzeile (UI-Review H-neu-1)
  const cols = t.flatMap((x, i) => (x >= inp.warmUpS ? [i] : []));
  const start = t[cols[0] ?? 0] ?? 0;
  const end = t[t.length - 1] ?? 0;
  const labelEvery = Math.max(1, Math.round(timeAxisInterval(end - start) / intervalS));
  const color = th.reach;
  // Wert der Zelle = Index der Stufe; die Stufe hängt über T_Z und WBZ vom Platz ab (A-61)
  const data: [number, number, number][] = [];
  inp.keys.forEach((k, row) => {
    const v = values[k] ?? [];
    cols.forEach((src, col) => {
      const x = v[src];
      if (x !== undefined && Number.isFinite(x))
        data.push([col, row, REACH_LEVELS.indexOf(inp.levelOf(k, x))]);
    });
  });
  return {
    animation: false,
    aria: { enabled: false },
    textStyle: { color: th.text },
    grid: {
      left: 8,
      right: 16,
      top: 40,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'all',
    },
    tooltip: {
      trigger: 'item',
      ...tooltipCommon(th),
      formatter: (p: { value: [number, number, number] }) => {
        const [col, row, level] = p.value;
        const k = inp.keys[row] ?? '';
        const src = cols[col] ?? 0;
        const x = values[k]?.[src] ?? Number.NaN;
        return `${inp.name(k)} · ${inp.formatTime(t[src] ?? 0)}<br/>${inp.describe(k, x)}<br/>${inp.levelLabel(REACH_LEVELS[level] ?? 'ok')}`;
      },
    },
    visualMap: {
      type: 'piecewise',
      dimension: 2,
      orient: 'horizontal',
      top: 0,
      left: 'center',
      itemSymbol: 'rect',
      textStyle: { color: th.text },
      // kein Ausblenden per Klick: ausgeblendete Zellen sähen wie fehlende Daten aus
      selectedMode: false,
      pieces: REACH_LEVELS.map((l, i) => ({ value: i, label: inp.levelLabel(l), color: color[l] })),
    },
    xAxis: {
      type: 'category',
      data: cols.map((i) => inp.formatTime(t[i] ?? 0)),
      name: inp.timeAxis,
      nameLocation: 'middle',
      nameGap: 28,
      ...axisCommon(th),
      splitLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: th.muted, interval: labelEvery - 1, hideOverlap: true },
    },
    yAxis: {
      type: 'category',
      data: inp.keys.map((k) => inp.name(k)),
      inverse: true,
      ...axisCommon(th),
      splitLine: { show: false },
      axisLabel: { color: th.text, fontSize: 11 },
    },
    series: [
      {
        type: 'heatmap',
        data,
        progressive: 0,
        itemStyle: { borderColor: th.surface, borderWidth: 0 },
        emphasis: { itemStyle: { borderColor: th.text, borderWidth: 1 } },
      },
    ],
  };
}

export interface WelchInput {
  readonly t: readonly number[];
  readonly mean: readonly number[];
  readonly smooth: readonly number[];
  readonly meanLabel: string;
  readonly smoothLabel: string;
  readonly unit: string;
  readonly timeAxis: string;
  readonly warmUpS: number;
  readonly warmUpLabel: string;
  /** Abgelesenes Ende der Einschwingphase (Lesehilfe) als beschriftete Linie (UI-Review H3). */
  readonly settleT?: number;
  readonly settleLabel?: string;
  readonly formatTime: (s: number) => string;
  readonly formatValue: (v: number) => string;
}

/**
 * Welch-Diagramm (US-307): Mittel über die Replikationen je Intervall als zurücktretende Linie,
 * gleitender Mittelwert hervorgehoben; die im Versuch verwendete Einschwingphase als Fläche.
 */
export function welchOption(th: ChartTheme, inp: WelchInput): EChartsCoreOption {
  const t0 = 0;
  const end = inp.t[inp.t.length - 1] ?? 0;
  return {
    animation: false,
    aria: { enabled: false },
    color: [th.muted, th.series[0] ?? th.text],
    textStyle: { color: th.text },
    grid: {
      left: 8,
      right: 16,
      top: 48,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'all',
    },
    legend: { type: 'plain', top: 0, textStyle: { color: th.text } },
    tooltip: {
      trigger: 'axis',
      ...tooltipCommon(th),
      axisPointer: { type: 'line', lineStyle: { color: th.muted } },
      valueFormatter: (v: unknown) =>
        typeof v === 'number' ? `${inp.formatValue(v)} ${inp.unit}` : '–',
    },
    xAxis: {
      type: 'value',
      min: t0,
      max: end,
      interval: timeAxisInterval(end - t0),
      name: inp.timeAxis,
      nameLocation: 'middle',
      nameGap: 28,
      ...axisCommon(th),
      splitLine: { show: false },
      axisLabel: {
        color: th.muted,
        formatter: (v: number) => inp.formatTime(v),
        hideOverlap: true,
        // Beginn des Kalenders bleibt sichtbar, damit das Band einen Zeitbezug hat (H3)
        showMinLabel: true,
      },
      axisPointer: { label: { formatter: (p: { value: number }) => inp.formatTime(p.value) } },
    },
    yAxis: { type: 'value', name: inp.unit, min: 0, ...axisCommon(th) },
    series: [
      {
        type: 'line',
        name: inp.meanLabel,
        showSymbol: false,
        // volle Deckkraft für ≥ 3 : 1; Hervorhebung des gleitenden Mittels über die Breite (M1)
        lineStyle: { width: 1 },
        data: inp.t.map((x, i) => [x, inp.mean[i] ?? null]),
      },
      {
        type: 'line',
        name: inp.smoothLabel,
        showSymbol: false,
        lineStyle: { width: 3 },
        data: inp.smooth.map((v, i) => [inp.t[i] ?? 0, v]),
        ...(inp.settleT !== undefined
          ? {
              markLine: {
                silent: true,
                symbol: 'none',
                lineStyle: { color: th.text, type: 'dashed', width: 1 },
                label: {
                  color: th.text,
                  formatter: inp.settleLabel ?? '',
                  position: 'insideEndTop',
                },
                data: [{ xAxis: inp.settleT }],
              },
            }
          : {}),
        ...(inp.warmUpS > 0
          ? {
              markArea: {
                silent: true,
                itemStyle: { color: th.muted, opacity: 0.12 },
                label: { color: th.muted, position: 'insideTopLeft', fontSize: 11 },
                data: [[{ xAxis: t0, name: inp.warmUpLabel }, { xAxis: inp.warmUpS }]],
              },
            }
          : {}),
      },
    ],
  };
}

export interface SankeyInput {
  readonly nodes: readonly {
    readonly id: string;
    readonly label: string;
    readonly depth: number;
  }[];
  readonly links: readonly {
    readonly source: string;
    readonly target: string;
    readonly value: number;
    readonly full: number;
    readonly empty: number;
  }[];
  readonly unit: string;
  readonly fullLabel: string;
  readonly emptyLabel: string;
  readonly formatValue: (v: number) => string;
  /** Knotentooltip mit Zu- und Abfluss (UI-Review US-308 M4). */
  readonly nodeText: (id: string, inflow: string, outflow: string) => string;
  /**
   * Schmale Ansicht: Spalten von oben nach unten, Beschriftung über den Knoten, damit sie sich
   * bei geringer Breite nicht überlagern.
   */
  readonly vertical?: boolean;
  /** Platz rechts für die Beschriftung der letzten Spalte in px (waagerechte Ansicht). */
  readonly labelSpace?: number;
}

/**
 * Sankey-Diagramm der Mengenströme (US-308): neutrale Knoten je Bereichstyp, Verbindungen nach
 * Ladungsart gefärbt (Vollgut Reihe 1, Leergut Reihe 2, gemischt zurücktretend). Die Breite trägt
 * die Menge; Werte stehen im Tooltip und in der Von-Nach-Matrix als Tabellenansicht.
 */
export function sankeyOption(th: ChartTheme, inp: SankeyInput): EChartsCoreOption {
  const fullColor = th.series[0] ?? th.text;
  const emptyColor = th.series[1] ?? th.muted;
  const labelOf = new Map(inp.nodes.map((n) => [n.id, n.label] as const));
  const name = (id: string) => labelOf.get(id) ?? id;
  return {
    animation: false,
    aria: { enabled: false },
    textStyle: { color: th.text },
    tooltip: {
      trigger: 'item',
      ...tooltipCommon(th),
      formatter: (p: {
        dataType?: string;
        name?: string;
        value?: number;
        data?: { source?: string; target?: string; full?: number; empty?: number };
      }) => {
        const v = (x: number) => `${inp.formatValue(x)} ${inp.unit}`;
        if (p.dataType === 'edge' && p.data?.source !== undefined && p.data.target !== undefined) {
          const parts = [
            `${name(p.data.source)} → ${name(p.data.target)}: <b>${v(p.value ?? 0)}</b>`,
          ];
          if ((p.data.full ?? 0) > 0) parts.push(`${inp.fullLabel}: ${v(p.data.full ?? 0)}`);
          if ((p.data.empty ?? 0) > 0) parts.push(`${inp.emptyLabel}: ${v(p.data.empty ?? 0)}`);
          return parts.join('<br/>');
        }
        const id = (p.data as { id?: string } | undefined)?.id ?? '';
        const inflow = inp.links.filter((l) => l.target === id).reduce((a, l) => a + l.value, 0);
        const outflow = inp.links.filter((l) => l.source === id).reduce((a, l) => a + l.value, 0);
        return inp.nodeText(id, v(inflow), v(outflow));
      },
    },
    series: [
      {
        type: 'sankey',
        ...(inp.vertical
          ? { orient: 'vertical', left: 8, right: 8, top: 24, bottom: 8, nodeGap: 24 }
          : { left: 8, right: inp.labelSpace ?? 160, top: 8, bottom: 8, nodeGap: 14 }),
        nodeWidth: 12,
        // feste Spalten über `depth`; ohne Ausrichtung nach rechts (UI-Review US-308 H1)
        nodeAlign: 'left',
        layoutIterations: 64,
        draggable: false,
        emphasis: { focus: 'adjacency' },
        itemStyle: { color: th.muted, borderColor: th.surface, borderWidth: 1 },
        label: {
          color: th.text,
          fontSize: inp.vertical ? 11 : 12,
          // lange Bezeichnungen kürzen; der volle Name steht im Tooltip und in der Tabelle (M2)
          width: inp.vertical ? 110 : 150,
          overflow: 'truncate',
          ...(inp.vertical ? { position: 'top', distance: 4 } : {}),
          formatter: (p: { name: string }) => p.name,
        },
        // Deckkraft 0,8 für ≥ 3 : 1 gegen die Fläche (M1); Werte im Tooltip und in der Tabelle,
        // Strombeschriftungen überdeckten die Knotennamen
        lineStyle: { curveness: 0.5, opacity: 0.8 },
        data: inp.nodes.map((n) => ({ name: n.label, id: n.id, depth: n.depth })),
        // Verbindungen verweisen auf die Knoten-ID (ECharts schlüsselt Knoten mit `id` danach)
        links: inp.links.map((l) => ({
          source: l.source,
          target: l.target,
          value: l.value,
          full: l.full,
          empty: l.empty,
          lineStyle: {
            color: l.empty === 0 ? fullColor : l.full === 0 ? emptyColor : th.muted,
          },
        })),
      },
    ],
  };
}
