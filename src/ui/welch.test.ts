import { describe, expect, it } from 'vitest';
import type { ReplicationTrace } from '../sim/experiment/batch';
import { defaultWindow, observations, settleTime, welch, welchMovingAverage } from './welch';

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
    expect(observations(tr, 'throughput')).toEqual({ t: [600, 1200, 1800], y: [30, 60, 60] });
    expect(observations(tr, 'wip').y).toEqual([3, 4, 4]);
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
    const a = trace([0, 10, 20, 30, 40], [0, 0, 0, 0, 0]);
    const b = trace([0, 0, 10, 20, 30], [0, 0, 0, 0, 0]);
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

  it('Lesehilfe: wann der Verlauf den Schwankungsbereich der zweiten Hälfte erreicht', () => {
    const t = Array.from({ length: 20 }, (_x, i) => (i + 1) * 600);
    // Anlauf 0 … 40, danach 60 mit periodischem Einbruch auf 50 (Pause)
    const smooth = t.map((_x, i) => (i < 5 ? 10 * i : i % 6 === 0 ? 50 : 60));
    const s = { t, mean: smooth, smooth, replications: 5, window: 1 };
    expect(settleTime(s)).toEqual({ t: t[5], lo: 50, hi: 60 });
    expect(settleTime({ ...s, smooth: [1, 2, 3] })).toBeUndefined();
  });

  it('Fensterbreite: etwa 2,5 % der Intervalle, höchstens m/4, mindestens 1', () => {
    expect(defaultWindow(400)).toBe(10);
    expect(defaultWindow(8)).toBe(1);
    expect(defaultWindow(3)).toBe(1);
    expect(welch([trace([0, 1], [0, 1])], 'wip')).toBeUndefined();
  });
});
