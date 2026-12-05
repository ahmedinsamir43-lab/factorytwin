import { describe, expect, it } from 'vitest';
import type { StopRecord } from '../../sim/model/factory-model';
import {
  MAX_SERIES,
  groupSeries,
  inventoryOption,
  paretoOption,
  paretoRows,
  partHeatmapOption,
  partSeriesKeys,
  stateShareOption,
  timeAxisInterval,
  type ChartTheme,
} from './options';

const th: ChartTheme = {
  text: '#111111',
  muted: '#555555',
  border: '#dddddd',
  surface: '#ffffff',
  reach: { empty: '#8e1b15', critical: '#e08e00', low: '#9cc0ea', ok: '#dde5ee' },
  series: ['#000001', '#000002', '#000003', '#000004', '#000005', '#000006', '#000007', '#000008'],
};

const series = {
  intervalS: 60,
  t: [0, 60, 120],
  values: {
    'wip:L': [0, 3, 4],
    'slots:LR-1': [2, 1, 2],
    'slots:SM-1': [9, 8, 7],
    'slots:BF-1': [1, 1, 0],
    'slots:STO-1': [5, 5, 5],
    'storage:STO-1': [3, 3, 3],
    'empties:EMP-1': [0, 1, 2],
    'slots:UNBEKANNT': [1, 1, 1],
  },
};
const objects = [
  { id: 'LR-1', type: 'lineRack' as const },
  { id: 'SM-1', type: 'supermarket' as const },
  { id: 'BF-1', type: 'stagingArea' as const },
  { id: 'STO-1', type: 'storage' as const },
  { id: 'EMP-1', type: 'emptiesArea' as const },
];

describe('Dashboard: Bestandsverläufe (US-301)', () => {
  it('ordnet Reihen nach Objekttyp; Lager nur in LE, unbekannte Objekte entfallen', () => {
    const g = groupSeries(series, objects);
    expect(Object.fromEntries(g)).toEqual({
      wip: ['wip:L'],
      lineRack: ['slots:LR-1'],
      supermarket: ['slots:SM-1'],
      staging: ['slots:BF-1'],
      storage: ['storage:STO-1'],
      empties: ['empties:EMP-1'],
    });
  });

  it('Treppenlinie je Reihe, Farbe nach fester Reihenfolge, höchstens 8 Reihen, Einschwingphase', () => {
    const keys = Array.from({ length: 10 }, (_x, i) => `slots:R${String(i)}`);
    const opt = inventoryOption(th, {
      series: { ...series, values: Object.fromEntries(keys.map((k) => [k, [1, 2, 3]])) },
      keys,
      name: (k) => k,
      unit: 'LT',
      timeAxis: 'Zeit',
      warmUpS: 60,
      warmUpLabel: 'Einschwingphase',
      formatTime: String,
      formatValue: String,
    }) as {
      series: { step: string; data: number[][]; markArea?: unknown }[];
      color: string[];
      yAxis: { name: string };
    };
    expect(opt.series).toHaveLength(MAX_SERIES);
    expect(opt.color).toEqual(th.series);
    expect(opt.series.every((s) => s.step === 'end')).toBe(true);
    expect(opt.series[0]?.data).toEqual([
      [0, 1],
      [60, 2],
      [120, 3],
    ]);
    expect(opt.series[0]?.markArea).toBeDefined();
    expect(opt.series[1]?.markArea).toBeUndefined();
    expect(opt.yAxis.name).toBe('LT');
  });
});

describe('Dashboard: Zeitachse', () => {
  it('Teilung in vollen Stunden mit höchstens 8 Teilstrichen', () => {
    expect(timeAxisInterval(6 * 3600)).toBe(3600);
    expect(timeAxisInterval(27.5 * 3600)).toBe(4 * 3600);
    expect(timeAxisInterval(7 * 86_400)).toBe(24 * 3600);
  });
});

describe('Dashboard: Zustandsanteile', () => {
  it('Anteile je Ressource summieren sich zu 100 %; nur vorkommende Zustände', () => {
    const opt = stateShareOption(th, {
      kind: 'station',
      states: { 'ST-2': { working: 30, down: 10 }, 'ST-1': { working: 50, missingPart: 50 } },
      stateLabel: (s) => s,
      formatPct: String,
      formatH: String,
    }) as { series: { name: string; data: number[] }[]; yAxis: { data: string[] } };
    expect(opt.yAxis.data).toEqual(['ST-1', 'ST-2']);
    expect(opt.series.map((s) => s.name)).toEqual(['working', 'missingPart', 'down']);
    for (let r = 0; r < 2; r++)
      expect(opt.series.reduce((a, s) => a + (s.data[r] ?? 0), 0)).toBeCloseTo(100, 12);
    expect(opt.series[0]?.data).toEqual([50, 75]);
  });
});

describe('Dashboard: Stillstands-Pareto', () => {
  const rec = (station: string, cause: StopRecord['cause'], seconds: number): StopRecord => ({
    line: 'L',
    station,
    cause,
    count: 1,
    seconds,
  });
  const records = [
    rec('A', 'overrun', 60),
    rec('B', 'missingPart', 600),
    rec('C', 'failure', 300),
    rec('D', 'staffing', 0),
    rec('E', 'overrun', 40),
  ];

  it('absteigend, kumuliert bis 100 %, Nullwerte entfallen, Rest zusammengefasst', () => {
    const rows = paretoRows(records, (c) => c, 'übrige', 2);
    expect(rows.map((r) => r.label)).toEqual(['B · missingPart', 'C · failure', 'übrige']);
    expect(rows.map((r) => r.minutes)).toEqual([10, 5, 100 / 60]);
    expect(rows[rows.length - 1]?.cumulativePct).toBeCloseTo(100, 12);
    expect(rows[0]?.cumulativePct).toBeCloseTo(60, 12);
    expect(rows[2]?.count).toBe(2);
  });

  it('eine Achse; Balkenfarbe nach Ursache; Σ-Beschriftung', () => {
    const rows = paretoRows(records, (c) => c, 'übrige');
    const opt = paretoOption(th, rows, {
      minutes: String,
      pct: (v) => v.toFixed(0),
      unit: 'min',
      stopsLabel: 'Stillstände',
    }) as {
      yAxis: unknown;
      series: {
        data: { itemStyle: { color: string } }[];
        label: { formatter: (p: { dataIndex: number }) => string };
      }[];
    };
    expect(Array.isArray(opt.yAxis)).toBe(false);
    const bars = opt.series[0];
    expect(bars?.data[0]?.itemStyle.color).toBe('#c62828');
    expect(bars?.label.formatter({ dataIndex: rows.length - 1 })).toBe('Σ 100 %');
  });
});

describe('Dashboard: Bestand je Sachnummer (K2/H4)', () => {
  const ps = {
    intervalS: 60,
    t: [0, 60, 120],
    values: {
      'slot:LR-1/A-1': [3, 0, 5],
      'slot:LR-1/A-2': [1, Number.NaN, 2],
      'slot:SM-1/A-1': [9, 9, 9],
      'slots:LR-1': [4, 0, 7],
    },
  };
  it('nur Plätze an Linienregalen, sortiert', () => {
    expect(partSeriesKeys(ps, objects)).toEqual(['slot:LR-1/A-1', 'slot:LR-1/A-2']);
  });
  it('eine Zelle je Platz und Rasterpunkt, Lücken entfallen; Zustandsfarben für leer/kritisch', () => {
    const keys = partSeriesKeys(ps, objects);
    const o = partHeatmapOption(th, {
      series: ps,
      keys,
      name: (k) => k.slice(5),
      levelOf: (_k, x) => (x <= 0 ? 'empty' : x < 2 ? 'critical' : x < 4 ? 'low' : 'ok'),
      levelLabel: (l) => l,
      describe: (_k, x) => String(x),
      timeAxis: 'Zeit',
      formatTime: String,
      warmUpS: 0,
    }) as {
      series: { data: number[][] }[];
      visualMap: { pieces: { color: string; label: string }[] };
      yAxis: { data: string[] };
    };
    expect(o.series[0]?.data).toHaveLength(5);
    // Zellwert = Stufenindex: 3 LT → knapp (2), 0 → leer (0), 5 → ausreichend (3)
    expect(o.series[0]?.data).toEqual([
      [0, 0, 2],
      [1, 0, 0],
      [2, 0, 3],
      [0, 1, 1],
      [2, 1, 2],
    ]);
    expect(o.yAxis.data).toEqual(['LR-1/A-1', 'LR-1/A-2']);
    expect(o.visualMap.pieces.map((p) => p.color)).toEqual([
      th.reach.empty,
      th.reach.critical,
      th.reach.low,
      th.reach.ok,
    ]);
  });
});

describe('Dashboard: Heatmap nur im Auswertungszeitraum (H-neu-1)', () => {
  it('Spalten vor dem Ende der Einschwingphase entfallen', () => {
    const ps = { intervalS: 60, t: [0, 60, 120], values: { 'slot:LR-1/A-1': [0, 3, 5] } };
    const o = partHeatmapOption(th, {
      series: ps,
      keys: ['slot:LR-1/A-1'],
      name: String,
      levelOf: (_k, x) => (x <= 0 ? 'empty' : 'ok'),
      levelLabel: String,
      describe: String,
      timeAxis: 'Zeit',
      formatTime: String,
      warmUpS: 60,
    }) as { series: { data: number[][] }[]; xAxis: { data: string[] } };
    expect(o.xAxis.data).toEqual(['60', '120']);
    expect(o.series[0]?.data).toEqual([
      [0, 0, 3],
      [1, 0, 3],
    ]);
  });
});
