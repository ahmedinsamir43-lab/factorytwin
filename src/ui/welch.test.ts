import { describe, expect, it } from 'vitest';
import type { ReplicationTrace } from '../sim/experiment/batch';
import {
  availableMeasures,
  defaultWindow,
  observations,
  settleTime,
  welch,
  welchMovingAverage,
} from './welch';

const trace = (done: number[], wip: number[], intervalS = 600): ReplicationTrace => ({
  intervalS,
  t: done.map((_d, i) => i * intervalS),
  done,
  wip,
});

describe('Welch-Verfahren (US-307)', () => {
  it('gleitender Mittelwert nach Law (2015), Randbereich mit 2i − 1 Werten', () => {
    const mean = [1, 2, 3, 4, 5, 6, 7];
    // w = 2: i = 1 → Ȳ1; i = 2 → (Ȳ1+Ȳ2+Ȳ3)/3; ab i = 3 Fenster mit 5 Werten
    expect(welchMovingAverage(mean, 2)).toEqual([1, 2, 3, 4, 5]);
    const v = [4, 0, 8, 0, 4, 0];
    expect(welchMovingAverage(v, 1)).toEqual([4, 4, 8 / 3, 4, 4 / 3]);
  });

  it('Beobachtungen: Ausbringung je Stunde aus der kumulierten Menge, Bestand am Intervallende', () => {
    const tr = trace([0, 5, 15, 25], [0, 3, 4, 4]);
    // Intervall bis zum letzten Rasterpunkt entfällt: dessen Wert ist done(E−) (V-29)
    expect(observations(tr, 'throughput')).toEqual({ t: [600, 1200], y: [30, 60] });
    expect(observations(tr, 'wip').y).toEqual([3, 4]);
  });

  it('verkürztes letztes Intervall entfällt', () => {
    const tr: ReplicationTrace = {
      intervalS: 600,
      t: [0, 600, 1200, 1500],
      done: [0, 5, 10, 13],
      wip: [0, 1, 1, 1],
    };
    expect(observations(tr, 'throughput').t).toEqual([600, 1200]);
  });

  it('Mittel über Replikationen; Replikationen ohne Verlauf entfallen', () => {
    const a = trace([0, 10, 20, 30, 40, 50], [0, 0, 0, 0, 0, 0]);
    const b = trace([0, 0, 10, 20, 30, 40], [0, 0, 0, 0, 0, 0]);
    const r = welch([a, undefined, b], 'throughput', 1);
    expect(r?.replications).toBe(2);
    expect(r?.mean).toEqual([30, 60, 60, 60]);
    expect(r?.smooth).toEqual([30, 50, 60]);
    expect(r?.window).toBe(1);
  });

  it('Einschwingvorgang wird geglättet sichtbar: Rampe, danach konstant', () => {
    // Ausbringung steigt über 10 Intervalle linear auf 60/h und bleibt dann konstant
    const done = [0];
    for (let i = 1; i <= 100; i++) done.push((done[i - 1] ?? 0) + (Math.min(i, 10) * 60) / 10 / 6);
    const r = welch(
      [
        trace(
          done,
          done.map(() => 0),
        ),
      ],
      'throughput',
      3,
    );
    expect(r?.smooth[50]).toBeCloseTo(60, 9);
    expect(r?.smooth[0]).toBeLessThan(10);
  });

  it('Lesehilfe: Toleranzband μ ± max(2s; 5 %) der zweiten Hälfte, erster Eintritt', () => {
    const t = Array.from({ length: 20 }, (_x, i) => (i + 1) * 600);
    // Anlauf 0 … 40, danach konstant 60
    const smooth = t.map((_x, i) => (i < 5 ? 10 * i : 60));
    const s = { t, mean: smooth, smooth, replications: 5, window: 1 };
    expect(settleTime(s)).toEqual({ kind: 'settled', t: t[5], lo: 57, hi: 63 });
    expect(settleTime({ ...s, smooth: [1, 2, 3] })).toEqual({ kind: 'none' });
  });

  it('Lesehilfe: abfallender Bestand (Supermarkt) wird von oben erreicht', () => {
    const t = Array.from({ length: 40 }, (_x, i) => (i + 1) * 600);
    const smooth = t.map((_x, i) => Math.max(100, 180 - 4 * i));
    const r = settleTime({ t, mean: smooth, smooth, replications: 5, window: 1 });
    expect(r.kind).toBe('settled');
    // Band 95 … 105: erster Wert ≤ 105 bei 180 − 4i ≤ 105 → i = 19
    if (r.kind === 'settled') expect(r.t).toBe(t[19]);
  });

  it('Lesehilfe: frühes Durchqueren des Bands zählt nicht (Überschwingen)', () => {
    const t = Array.from({ length: 40 }, (_x, i) => (i + 1) * 600);
    // Anlauf schießt über das Ziel 60 hinaus (bis 80) und kehrt erst ab i = 12 in das Band zurück
    const smooth = t.map((_x, i) => (i < 4 ? 20 * i : i < 12 ? 80 : 60));
    const r = settleTime({ t, mean: smooth, smooth, replications: 5, window: 1 });
    expect(r.kind).toBe('settled');
    if (r.kind === 'settled') expect(r.t).toBe(t[12]);
  });

  it('Lesehilfe entfällt, wenn das Fenster Pauseneinbrüche nicht glättet (Band bis 0)', () => {
    const t = Array.from({ length: 40 }, (_x, i) => (i + 1) * 600);
    const smooth = t.map((_x, i) => (i % 4 === 0 ? 0 : 60));
    expect(settleTime({ t, mean: smooth, smooth, replications: 5, window: 1 })).toEqual({
      kind: 'tooNoisy',
    });
  });

  it('Bestandsmerkmale aus dem Verlauf; Merkmale ohne Werte entfallen', () => {
    const tr: ReplicationTrace = {
      ...trace([0, 5, 10], [0, 1, 1]),
      stocks: { supermarket: [180, 150, 120], empties: [0, 0, 0] },
    };
    const longer: ReplicationTrace = {
      ...trace([0, 5, 10, 15], [0, 1, 1, 1]),
      stocks: { supermarket: [180, 150, 120, 110] },
    };
    expect(availableMeasures([tr, undefined])).toEqual(['throughput', 'wip', 'supermarket']);
    expect(observations(longer, 'supermarket').y).toEqual([150, 120]);
    expect(observations(longer, 'lineRack').y).toEqual([]);
  });

  it('Fensterbreite: etwa 2,5 % der Intervalle, höchstens m/4, mindestens 1', () => {
    expect(defaultWindow(400)).toBe(10);
    expect(defaultWindow(8)).toBe(1);
    expect(defaultWindow(3)).toBe(1);
    expect(welch([trace([0, 1], [0, 1])], 'wip')).toBeUndefined();
    // m < 4: keine Glättung mit w ≤ m/4 möglich (H-32)
    expect(welch([trace([0, 1, 2, 3, 4], [0, 1, 1, 1, 1])], 'wip')).toBeUndefined();
  });
});
