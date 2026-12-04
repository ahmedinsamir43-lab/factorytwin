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

/** Farben des Diagrammrahmens aus den CSS-Tokens des aktiven Schemas (ADR-0015). */
export interface ChartTheme {
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly surface: string;
  /** Kategoriale Farben in fester Reihenfolge (8 Plätze). */
  readonly series: readonly string[];
  /** Zustandsfarben (reserviert, nur mit Beschriftung): Fehlteil bzw. Warnung. */
  readonly critical: string;
  readonly warn: string;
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

/**
 * Bestandsstufen der Heatmap in Ladungsträger-Äquivalenten einschließlich Anbruch. Die Grenzen
 * folgen dem Zweibehälterprinzip am Verbauort: ≤ 1 heißt, der Reservebehälter ist angebrochen.
 */
export type ReachLevel = 'empty' | 'last' | 'low' | 'ok';

export function reachLevel(lt: number): ReachLevel {
  if (lt <= 0) return 'empty';
  if (lt <= 1) return 'last';
  if (lt <= 2) return 'low';
  return 'ok';
}

export interface PartHeatmapInput {
  readonly series: TimeSeriesResult;
  readonly keys: readonly string[];
  readonly name: (key: string) => string;
  readonly levelLabel: (l: ReachLevel) => string;
  readonly unit: string;
  readonly timeAxis: string;
  readonly formatTime: (s: number) => string;
  readonly formatValue: (v: number) => string;
}

/** Hängt einen Deckkraftwert (0–1) als Hex-Alpha an eine Tokenfarbe `#rrggbb` an. */
function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return hex.length === 7 ? `${hex}${a}` : hex;
}

/**
 * Bestand je Sachnummer als Heatmap (Zeile = Regalplatz, Spalte = Rasterpunkt). Leere Plätze und
 * der letzte Ladungsträger tragen die reservierten Zustandsfarben mit Beschriftung in der
 * Legende; ausreichende Bestände sind eine Stufe desselben Farbtons (UI-Review US-301, K2/H4).
 */
export function partHeatmapOption(th: ChartTheme, inp: PartHeatmapInput): EChartsCoreOption {
  const { t, values, intervalS } = inp.series;
  const start = t[0] ?? 0;
  const end = t[t.length - 1] ?? 0;
  const labelEvery = Math.max(1, Math.round(timeAxisInterval(end - start) / intervalS));
  const levels: readonly ReachLevel[] = ['empty', 'last', 'low', 'ok'];
  const base = th.series[0] ?? th.text;
  const color: Record<ReachLevel, string> = {
    empty: th.critical,
    last: th.warn,
    low: withAlpha(base, 0.45),
    ok: base,
  };
  const data: [number, number, number][] = [];
  inp.keys.forEach((k, row) => {
    const v = values[k] ?? [];
    t.forEach((_x, col) => {
      const x = v[col];
      if (x !== undefined && Number.isFinite(x)) data.push([col, row, x]);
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
        const [col, row, x] = p.value;
        const k = inp.keys[row] ?? '';
        return `${inp.name(k)}<br/>${inp.formatTime(t[col] ?? 0)}: ${inp.formatValue(x)} ${inp.unit} · ${inp.levelLabel(reachLevel(x))}`;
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
      pieces: levels.map((l) => ({
        label: inp.levelLabel(l),
        color: color[l],
        ...(l === 'empty'
          ? { lte: 0 }
          : l === 'last'
            ? { gt: 0, lte: 1 }
            : l === 'low'
              ? { gt: 1, lte: 2 }
              : { gt: 2 }),
      })),
    },
    xAxis: {
      type: 'category',
      data: t.map((x) => inp.formatTime(x)),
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
