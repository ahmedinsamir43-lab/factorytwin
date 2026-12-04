import { describe, expect, it } from 'vitest';
import { DET_TOL, ci95, contains, fmt, kpi, runModel } from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Little's Law für Verbauort und Supermarkt (V-9). Die Verweildauer stammt aus einer stückgenauen
 * FIFO-Flussbuchung über die kumulierten Zu- und Abgangszähler, unabhängig von der
 * zeitgewichteten Bestandsstatistik.
 *
 * - Exakte Identität: ∫N dt über das Auswertungsfenster = Summe der Verweildauern im Fenster
 *   (abgegangene und am Ende vorhandene Stücke); deterministische Toleranz.
 * - Asymptotisch: L = λ · W; das 95-%-Konfidenzintervall der relativen Abweichung (L − λW)/L über
 *   10 Replikationen enthält 0. Little gilt für T → ∞; der Randfehler des Fensters ist von der
 *   Ordnung W/T. Bei W ≈ 6,5 h im Supermarkt reicht das Auswertungsfenster des Demos (24 h)
 *   dafür nicht aus (gemessen −2,1 %, KI ohne 0). Der asymptotische Fall läuft daher mit 24 h
 *   Einschwingphase und zwei vollen Kalenderwochen Auswertung (T ≥ 20 · W). Volle Wochen sind
 *   nötig, weil der Schichtkalender (Mo–Fr) den Prozess wochenperiodisch macht: Anfang und Ende des
 *   Fensters liegen in derselben Wochenphase, die Randterme heben sich im Erwartungswert auf.
 */
const AREAS = ['lineSide', 'supermarket'] as const;

describe('Little für Puffer und Supermarkt (V-9)', () => {
  const s = loadDemoV1();
  const runs = Array.from({ length: 10 }, (_, rep) => runModel(s, 2026, rep));

  it.each(AREAS)('%s: Bestandsintegral gleich Summe der Verweildauern (exakt)', (area) => {
    for (const r of runs) {
      expect(Math.abs(kpi(r, `${area}.flowIdentityError`))).toBeLessThan(DET_TOL);
      expect(kpi(r, `${area}.departedPcsPerH`)).toBeGreaterThan(0);
    }
  });

  // `runLengthS` ist die Länge des Auswertungsfensters (Ende = warmUpS + runLengthS). Prüflauf 22:
  // vorher warmUpS + 7 d, also 8 Tage mit ungleicher Wochenphase an Anfang und Ende. Eine Woche
  // verfehlt die Horizontbedingung T ≥ 20 · W knapp (W bis ≈ 504 min); daher zwei volle Wochen.
  const WEEKS = 2;
  const WINDOW_S = WEEKS * 7 * 24 * 3600;
  const long = loadDemoV1();
  long.experiment.warmUpS = 24 * 3600;
  long.experiment.runLengthS = WINDOW_S;
  const longRuns = Array.from({ length: 10 }, (_, rep) => runModel(long, 2026, rep));

  it.each(AREAS)('%s: L = λ · W im Konfidenzintervall (zwei Kalenderwochen)', (area) => {
    const dev = longRuns.map((r) => kpi(r, `${area}.littleDeviation`));
    for (const r of longRuns) {
      // Fenster aus vollen Kalenderwochen: je Woche 5 Tage × 3 Schichten × 7,5 h Betriebszeit
      expect(kpi(r, 'operatingH')).toBe(WEEKS * 5 * 3 * 7.5);
      // Horizontbedingung T ≥ 20 · W
      expect(WINDOW_S / 60 / kpi(r, `${area}.sojournMeanMin`)).toBeGreaterThanOrEqual(20);
    }
    const ci = ci95(dev);
    console.info(
      `[V-9 ${area}] (L − λW)/L = ${fmt(ci, 4)}; L = ${fmt(ci95(longRuns.map((r) => kpi(r, `${area}.stockPcsMean`))))} Stk; ` +
        `W = ${fmt(ci95(longRuns.map((r) => kpi(r, `${area}.sojournMeanMin`))))} min`,
    );
    expect(contains(ci, 0)).toBe(true);
  });

  it('Supermarktbestand in Stück passt zur bestehenden LT-Kennzahl', () => {
    for (const r of runs) {
      const lt = kpi(r, 'stock.supermarketLtMean');
      const pcs = kpi(r, 'supermarket.stockPcsMean');
      // Stück je LT liegt zwischen kleinster und größter Füllmenge des Demos
      const fills = s.parts.map((p) => p.qtyPerContainer);
      expect(pcs / lt).toBeGreaterThanOrEqual(Math.min(...fills));
      expect(pcs / lt).toBeLessThanOrEqual(Math.max(...fills));
    }
  });
});
