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
 *   Ordnung W/T. Bei W ≈ 6,5 h im Supermarkt reicht das Auswertungsfenster des Demos (≈ 20,6 h)
 *   dafür nicht aus (gemessen −2,1 %, KI ohne 0). Der asymptotische Fall läuft daher mit 24 h
 *   Einschwingphase und einer vollen Kalenderwoche Auswertung (T ≥ 20 · W). Die volle Woche ist
 *   nötig, weil der Schichtkalender (Mo–Fr) den Prozess wochenperiodisch macht; ein Fenster mit
 *   angebrochenem Wochenende ist nicht stationär.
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

  const long = loadDemoV1();
  long.experiment.warmUpS = 24 * 3600;
  long.experiment.runLengthS = long.experiment.warmUpS + 7 * 24 * 3600;
  const longRuns = Array.from({ length: 10 }, (_, rep) => runModel(long, 2026, rep));

  it.each(AREAS)('%s: L = λ · W im Konfidenzintervall (eine Woche)', (area) => {
    const dev = longRuns.map((r) => kpi(r, `${area}.littleDeviation`));
    // Horizontbedingung T ≥ 20 · W
    for (const r of longRuns)
      expect((7 * 24 * 60) / kpi(r, `${area}.sojournMeanMin`)).toBeGreaterThanOrEqual(20);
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
