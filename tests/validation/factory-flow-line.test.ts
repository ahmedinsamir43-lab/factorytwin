import { describe, expect, it } from 'vitest';
import {
  DET_TOL,
  ci95,
  contains,
  fmt,
  kpi,
  lineOnly,
  must,
  relErr,
  runModel,
} from './support/factory-reference';

/**
 * Referenzfall deterministische Fließlinie (ADR-0007, Konsequenzen):
 * - asynchron mit unbegrenzter Einlastung (Überlast am Eingang): TH = 1 / max(t_i), die Station
 *   mit der größten Bearbeitungszeit ist Engpass mit Auslastung 100 %;
 * - synchron getaktet: TH = 1 / max(Takt, max t_i); Stillstandsanteil (Überzug)
 *   = (max(Takt, max t_i) − Takt) / max(Takt, max t_i).
 *
 * Auswertungszeitraum halboffen [warmUp, warmUp + T). Mit T als Vielfachem der Zykluszeit und
 * eingeschwungenem periodischem Zustand gilt die Erwartung exakt (rel. 1e-9), auch für die
 * Zustandsanteile: Ein periodischer Verlauf über ganzzahlig viele Perioden integriert sich
 * unabhängig von der Phasenlage zum selben Wert.
 */

const H = 3600;

describe('Asynchrone Fließlinie, Überlast am Eingang (Blockierung nach Bearbeitung)', () => {
  const cases: readonly { name: string; times: number[]; buffers: number[] }[] = [
    { name: 'Engpass in der Mitte, ohne Puffer', times: [50, 70, 60], buffers: [0, 0] },
    { name: 'Engpass vorn, ohne Puffer', times: [70, 50, 60], buffers: [0, 0] },
    { name: 'Engpass hinten, ohne Puffer', times: [50, 60, 70], buffers: [0, 0] },
    { name: 'Engpass in der Mitte, Puffer 2/2', times: [50, 70, 60], buffers: [2, 2] },
    { name: 'fünf Stationen, Puffer 1/0/3/0', times: [41, 55, 63, 38, 59], buffers: [1, 0, 3, 0] },
  ];

  it.each(cases)(
    '$name: TH = 1/max(t_i), Engpass zu 100 % in Bearbeitung',
    ({ times, buffers }) => {
      const tMax = Math.max(...times);
      const periods = 500;
      const s = lineOnly(times, 'asynchronous', {
        interArrival: { kind: 'const', value: 10 },
        buffers,
        warmUpS: 20 * tMax * times.length,
        runLengthS: periods * tMax,
      });
      const r = runModel(s);
      const evalS = s.experiment.runLengthS;
      const th = kpi(r, 'throughputPerH');
      console.info(
        `[Fließlinie async] t = ${times.join('/')} s: TH = ${th} /h (erwartet ${H / tMax}), ` +
          `fertig ${kpi(r, 'finishedUnits')} (erwartet ${periods})`,
      );
      expect(relErr(th, H / tMax)).toBeLessThanOrEqual(DET_TOL);
      expect(kpi(r, 'finishedUnits')).toBe(periods);
      const ids = must(s.lines[0], 'Linie').stations.map((st) => st.id);
      const utilization = ids.map((id) => (r.stationStates[id]?.working ?? 0) / evalS);
      const bottleneck = times.indexOf(tMax);
      expect(relErr(utilization[bottleneck] ?? Number.NaN, 1)).toBeLessThanOrEqual(DET_TOL);
      // Alle Stationen arbeiten im Takt des Engpasses: Auslastung_i = t_i / max t
      times.forEach((t, i) => {
        expect(relErr(utilization[i] ?? Number.NaN, t / tMax)).toBeLessThanOrEqual(DET_TOL);
      });
      // Stationen vor dem Engpass sind blockiert oder arbeiten, nie unterversorgt
      for (let i = 0; i < bottleneck; i++) {
        expect(r.stationStates[ids[i] ?? '']?.starved ?? 0).toBe(0);
      }
    },
  );
});

describe('Synchron getaktete Linie: TH = 1/max(Takt, t_i)', () => {
  const takt = 72;
  const cases: readonly { name: string; times: number[] }[] = [
    { name: 'alle Stationen unter Takt', times: [60, 70, 65] },
    { name: 'eine Station über Takt', times: [60, 80, 65] },
    { name: 'zwei Stationen über Takt', times: [90, 60, 85, 72.5] },
    // Grenzfall: Bearbeitungszeit = Takt. Die Linie läuft ohne Verlust im Takt, ein Stillstand
    // darf nicht entstehen (ADR-0007: Weitertakten bei t = max(letzter Takt + Takt, alle fertig)).
    // Befund V-4: Das Modell meldet hier 100 % Stillstand (veraltetes Taktereignis).
    { name: 'Grenzfall max t_i = Takt', times: [60, 72, 65] },
    { name: 'Grenzfall alle t_i = Takt', times: [72, 72, 72] },
  ];

  it.each(cases)('$name: Ausbringung, Stillstandsanteil, WIP und DLZ', ({ times }) => {
    const cycle = Math.max(takt, ...times);
    const cycles = 500;
    const s = lineOnly(times, 'synchronous', { warmUpS: 10 * cycle, runLengthS: cycles * cycle });
    const r = runModel(s);
    const th = kpi(r, 'throughputPerH');
    const stopShare = kpi(r, 'stopShare');
    const expectedStop = (cycle - takt) / cycle;
    console.info(
      `[Fließlinie sync] t = ${times.join('/')} s: TH = ${th} /h (erwartet ${H / cycle}), ` +
        `Stillstand ${stopShare} (erwartet ${expectedStop})`,
    );
    expect(relErr(th, H / cycle)).toBeLessThanOrEqual(DET_TOL);
    expect(kpi(r, 'finishedUnits')).toBe(cycles);
    // Little exakt: WIP = Stationszahl, DLZ = n · Zykluszeit
    expect(relErr(kpi(r, 'wipMean'), times.length)).toBeLessThanOrEqual(DET_TOL);
    expect(relErr(kpi(r, 'leadTimeMeanMin') * 60, times.length * cycle)).toBeLessThanOrEqual(
      DET_TOL,
    );
    expect(kpi(r, 'stopMissingPartMin')).toBe(0);
    if (expectedStop === 0) expect(stopShare).toBe(0);
    else expect(relErr(stopShare, expectedStop)).toBeLessThanOrEqual(DET_TOL);
    const stopMin = kpi(r, 'stopOverrunMin') + kpi(r, 'stopOngoingMin');
    expect(Math.abs(stopMin - (expectedStop * s.experiment.runLengthS) / 60)).toBeLessThanOrEqual(
      DET_TOL * (s.experiment.runLengthS / 60),
    );
  });

  it('Auswertungszeitraum halboffen: Abgang bei t = warmUp zählt, Abgang bei t = Ende nicht', () => {
    // Takt 72 s, Abgänge bei t = 72 · k (k ≥ 3); warmUp = 72 · 50 und Ende = 72 · 550 fallen
    // genau auf Abgangszeitpunkte. Halboffen ⇒ genau 500 Abgänge, geschlossen wären es 501.
    const s = lineOnly([60, 70, 65], 'synchronous', { warmUpS: 72 * 50, runLengthS: 72 * 500 });
    const r = runModel(s);
    expect(kpi(r, 'finishedUnits')).toBe(500);
    expect(kpi(r, 'throughputPerH')).toBe(50);
  });
});

/**
 * Blockierung nach Bearbeitung mit endlichem Puffer (stochastisch, analytisch):
 * Zwei Stationen mit exponentiellen Bearbeitungszeiten (Raten μ1, μ2), Station 1 nie
 * unterversorgt (Einlastung schneller als die Linie), Puffer B dazwischen. Die Zahl n der Einheiten
 * hinter Station 1 (Station 2, Puffer, blockierte Einheit an Station 1) ist ein Geburts-Todes-
 * Prozess auf {0, …, B + 2} mit π_n ∝ r^n, r = μ1/μ2. Ausbringung TH = μ2 · (1 − π_0); für
 * μ1 = μ2 = μ gilt TH = μ · (B + 2)/(B + 3).
 * 20 Replikationen, Einschwingphase 100 000 s, Lauf 1 000 000 s, Seeds vorab fest; bestanden,
 * wenn der analytische Wert im 95-%-KI liegt (eine Kennzahl je Fall).
 */
describe('Asynchrone Linie mit endlichem Puffer: Ausbringung nach Geburts-Todes-Modell', () => {
  const cases = [
    { name: 'μ1 = μ2 = 1/60 s, B = 0', means: [60, 60], buffer: 0, seed: 20261211 },
    { name: 'μ1 = μ2 = 1/60 s, B = 2', means: [60, 60], buffer: 2, seed: 20261212 },
    { name: 'μ1 = 1/50 s, μ2 = 1/60 s, B = 1', means: [50, 60], buffer: 1, seed: 20261213 },
  ];

  it.each(cases)('$name', ({ means, buffer, seed }) => {
    const [m1, m2] = means.map((m) => 1 / m);
    const r = (m1 ?? Number.NaN) / (m2 ?? Number.NaN);
    const states = buffer + 3;
    const pi0 = r === 1 ? 1 / states : (1 - r) / (1 - r ** states);
    const expected = (m2 ?? Number.NaN) * (1 - pi0) * 3600;
    const s = lineOnly([0, 0], 'asynchronous', {
      interArrival: { kind: 'const', value: 45 },
      processTimes: means.map((mean) => ({ kind: 'exponential', mean })),
      buffers: [buffer],
      warmUpS: 100_000,
      runLengthS: 1_000_000,
    });
    const th: number[] = [];
    for (let rep = 0; rep < 20; rep++) th.push(kpi(runModel(s, seed, rep), 'throughputPerH'));
    const ci = ci95(th);
    console.info(
      `[Blockierung] ${means.join('/')} s, B = ${buffer}: TH = ${fmt(ci)} /h (erw. ${expected})`,
    );
    expect(contains(ci, expected)).toBe(true);
  });
});
