import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import { pairedDifference } from '../../src/sim/experiment/confidence';
import {
  ci95,
  contains,
  fmt,
  kanbanLoops,
  kpi,
  loadDemo,
  must,
  runWithEvalConsumption,
  setCards,
} from './support/factory-reference';

/**
 * Schwachstelle S-1 (docs/demo-szenario.md, Abschn. 7): Airbag LL mit 10 statt 14 Karten
 * (Sollkartenzahl seit der Kartenformel mit Anbruchbehälter 14, vorher 13; Prüflauf 5).
 *
 * Erwartung der Doku: ≈ 5 Fehlteile je Stunde (≈ 2,5 je Zyklus), Bandstillstand ≈ 6–7 min/h,
 * Regelkreis schafft ≈ 40 Airbags LL/h ⇒ ≈ 44,4 Einheiten/h.
 *
 * Herleitung als Schranke: Mit Auslöser onEmpty und festem Fahrplan wird eine Karte, die
 * zwischen Halt k−1 und Halt k frei wird, bei Halt k eingesammelt und bei Halt k+1 geliefert.
 * Ist X_k die Zahl der zwischen den Halten k−1 und k geleerten KLT, so kann zwischen k und k+1
 * höchstens der Bestand K − X_k geleert werden: X_{k+1} + X_k ≤ K. Über N Zyklen folgt
 * Σ X ≤ N · K/2 + K, also höchstens K/2 = 5 KLT = 20 Stück je 30 min = 40 Stück/h. Das ist eine
 * obere Schranke für die Regelkreisleistung (und damit 400/9 ≈ 44,4 Einheiten/h bei 90 %
 * LL-Anteil); weitere Verluste (Überzug ST-070, Fehlteile anderer Regelkreise) senken den Wert.
 *
 * Geprüft: (1) die Schranke je Replikation (exakt, mit Randglied), (2) Ausbringung,
 * Fehlteilmenge und Stillstand im 95-%-KI über 10 Replikationen (Seed 2026, vorab fest),
 * (3) Wirkung der Sollkartenzahl 14 als gepaarte Differenz mit gemeinsamen Zufallszahlen.
 */

const KEY = 'LR-040/81-5001-L';
const REPS = 10;
const SEED = 2026;

function scenario(cards: number): Scenario {
  const s = structuredClone(loadDemo());
  setCards(
    must(
      kanbanLoops(s).find((l) => l.key === KEY),
      KEY,
    ),
    cards,
  );
  return s;
}

function replicate(cards: number) {
  const s = scenario(cards);
  const out = {
    throughput: [] as number[],
    llPerH: [] as number[],
    shortPerH: [] as number[],
    stopMissingMinPerH: [] as number[],
    stopShare: [] as number[],
    missingEventsLL: [] as number[],
    bound: [] as { consumed: number; bound: number }[],
  };
  for (let rep = 0; rep < REPS; rep++) {
    const { result, consumed, evalHours } = runWithEvalConsumption(s, SEED, rep);
    const ll = consumed.get(KEY) ?? Number.NaN;
    const cycles = s.experiment.runLengthS / 1800;
    // Schranke im Fenster: (N · K/2 + K) KLT zu je 4 Stück zuzüglich des angebrochenen KLT
    out.bound.push({ consumed: ll, bound: 4 * ((cycles * cards) / 2 + cards + 1) });
    out.throughput.push(kpi(result, 'throughputPerH'));
    out.llPerH.push(ll / evalHours);
    out.shortPerH.push(45 - ll / evalHours);
    out.stopMissingMinPerH.push(kpi(result, 'stopMissingPartMin') / evalHours);
    out.stopShare.push(kpi(result, 'stopShare'));
    out.missingEventsLL.push(result.missingPartEvents['81-5001-L'] ?? 0);
  }
  return out;
}

describe('Schwachstelle S-1: Airbag LL mit 10 statt 14 Karten (10 Replikationen)', () => {
  const base = replicate(10);
  const target = replicate(14);

  it('Regelkreisleistung ≤ K/2 KLT je Zyklus (Schranke je Replikation)', () => {
    for (const b of base.bound) expect(b.consumed).toBeLessThanOrEqual(b.bound);
    const ll = ci95(base.llPerH);
    console.info(`[S-1] Airbag LL verbaut: ${fmt(ll, 3)} Stück/h (Schranke 40)`);
    expect(ll.high).toBeLessThanOrEqual(40 + (4 * (10 + 1)) / 24);
  });

  it('Basisfall: Ausbringung, Fehlteile und Stillstand gegen die Erwartung der Doku', () => {
    const th = ci95(base.throughput);
    const short = ci95(base.shortPerH);
    const stop = ci95(base.stopMissingMinPerH);
    const events = ci95(base.missingEventsLL);
    console.info(
      `[S-1] 10 Karten: Ausbringung ${fmt(th, 3)} /h (Doku ≈ 44,4 = Schranke 400/9 = ` +
        `${(400 / 9).toFixed(3)}; im KI: ${contains(th, 400 / 9) ? 'ja' : 'nein'}); ` +
        `fehlende Airbags LL ${fmt(short, 3)} Stück/h (Doku ≈ 5); ` +
        `Fehlteilstillstand ${fmt(stop, 2)} min/h (Doku ≈ 6–7); ` +
        `Fehlteilereignisse Airbag LL ${fmt(events, 1)} je 24 h`,
    );
    // Schranke: Ausbringung im Mittel nicht über 400/9, deutlich unter 50
    expect(th.mean).toBeLessThanOrEqual(400 / 9);
    expect(th.high).toBeLessThan(50);
    // Fehlmenge je Stunde mindestens 45 − 40 = 5 (abzüglich Randglied)
    expect(short.low).toBeGreaterThanOrEqual(5 - (4 * (10 + 1)) / 24);
    // Stillstand regelmäßig: in jeder Replikation Fehlteile beim Airbag LL
    expect(Math.min(...base.missingEventsLL)).toBeGreaterThan(0);
  });

  it('Sollkartenzahl 14: Fehlteilstillstand sinkt deutlich, Ausbringung steigt (gepaart, CRN)', () => {
    const dStop = pairedDifference(base.stopMissingMinPerH, target.stopMissingMinPerH);
    const dTh = pairedDifference(base.throughput, target.throughput);
    const th14 = ci95(target.throughput);
    const stop14 = ci95(target.stopMissingMinPerH);
    console.info(
      `[S-1] 14 Karten: Ausbringung ${fmt(th14, 3)} /h, Fehlteilstillstand ${fmt(stop14, 3)} min/h; ` +
        `Differenz 14 − 10: Stillstand ${fmt(dStop, 3)} min/h, Ausbringung ${fmt(dTh, 3)} /h`,
    );
    expect(dStop.significant && dStop.high < 0).toBe(true);
    expect(dTh.significant && dTh.low > 0).toBe(true);
    // „deutlich“: Fehlteilstillstand auf weniger als ein Fünftel
    expect(stop14.mean).toBeLessThan(ci95(base.stopMissingMinPerH).mean / 5);
    expect(th14.low).toBeGreaterThan(400 / 9);
  });
});
