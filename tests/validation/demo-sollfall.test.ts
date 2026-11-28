import { describe, expect, it } from 'vitest';
import type { Dist } from '../../src/domain/schema/dist';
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
  runModel,
  setCards,
} from './support/factory-reference';

/**
 * Prüflauf 5: Demo mit den Kartenzahlen nach demo-szenario.md, Abschn. 6.1 (Sollfall 73 Karten,
 * Basisfall S-1 69 Karten) und Abschn. 10.
 *
 * Vorab festgelegte Kriterien (10 Replikationen, Seed 2026, Einschwingphase 3 h, 24 h):
 *  (1) Kartenzahlen: K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1), SB = max(α · D · T_WBZ; z · σ_WBZ),
 *      α = 0,15, z = 2,33, T_WBZ = 1 h, σ_WBZ = Menge je Einheit · √(50 · p · (1 − p)), unabhängig
 *      aus Stückliste und Mix berechnet. Sollfall = Szenario mit Airbag LL 14; Basisfall weicht
 *      nur im Airbag LL ab (10).
 *  (2) Servicegrad (Annahme A-21: 99 % je Wiederbeschaffungszyklus): Fehlteil-Episoden je
 *      Regelkreis und Wiederbeschaffungszyklus (T_WBZ = 1 h, konservativ; je 30-min-Fahrplanzyklus
 *      halbiert sich die Rate) im Sollfall: obere 95-%-KI-Grenze ≤ 0,01.
 *  (3) Fehlteilfreie Vergleichsvariante (alle Kreise 3 K + 2 Karten): keine Fehlteile, und die
 *      Ausbringung entspricht der starr verketteten Linie mit Taktzwang,
 *      TH = 3600 / E[max(Takt, max_i T_i)], E aus den Dreiecksverteilungen numerisch integriert.
 *      Analytischer Wert im 95-%-KI (eine Kennzahl).
 *  Berichtet ohne Prüfkriterium: Ausbringungsverlust Sollfall gegenüber der fehlteilfreien
 *  Variante (gepaart, CRN) und Stillstand durch Taktüberschreitung gegenüber der Erwartung.
 */

const REPS = 10;
const SEED = 2026;
const LL = 'LR-040/81-5001-L';

function triCdf(d: Dist, x: number): number {
  if (d.kind !== 'triangular') throw new Error('Dreiecksverteilung erwartet');
  const { min: a, mode: c, max: b } = d;
  if (x <= a) return 0;
  if (x >= b) return 1;
  if (x <= c) return ((x - a) * (x - a)) / ((b - a) * (c - a));
  return 1 - ((b - x) * (b - x)) / ((b - a) * (b - c));
}

/** E[max(Takt, max_i T_i)] = Takt + ∫_Takt^∞ (1 − Π F_i(x)) dx, Simpson-Regel. */
function expectedCycle(s: Scenario): number {
  const line = must(s.lines[0], 'Linie');
  const takt = line.taktTimeS;
  const dists = line.stations.map((st) => st.processTimeS);
  const hi = Math.max(takt, ...dists.map((d) => (d.kind === 'triangular' ? d.max : Number.NaN)));
  const n = 20_000;
  const h = (hi - takt) / n;
  const f = (x: number) => 1 - dists.reduce((p, d) => p * triCdf(d, x), 1);
  let sum = f(takt) + f(hi);
  for (let i = 1; i < n; i++) sum += (i % 2 === 1 ? 4 : 2) * f(takt + i * h);
  return takt + (h / 3) * sum;
}

function docCards(s: Scenario): Map<string, number> {
  const rate = 50;
  const out = new Map<string, number>();
  for (const loop of kanbanLoops(s)) {
    const rows = s.bom.filter((b) => b.partNo === loop.partNo && b.stationId === loop.stationId);
    const p = rows.reduce(
      (a, b) =>
        a +
        (b.productVariantId === '*'
          ? 1
          : (s.products.find((v) => v.id === b.productVariantId)?.mixShare ?? 0)),
      0,
    );
    const qty = must(rows[0], 'Stücklistenzeile').qtyPerUnit;
    expect(rows.every((b) => b.qtyPerUnit === qty)).toBe(true);
    const D = rate * p * qty; // Stück je Stunde = je T_WBZ
    const sigma = qty * Math.sqrt(rate * Math.min(1, p) * (1 - Math.min(1, p)));
    const sb = Math.max(0.15 * D, 2.33 * sigma);
    out.set(loop.key, Math.max(2, Math.ceil((D + sb) / loop.qtyPerContainer - 1e-12) + 1));
  }
  return out;
}

function sollfall(): Scenario {
  const s = structuredClone(loadDemo());
  setCards(
    must(
      kanbanLoops(s).find((l) => l.key === LL),
      LL,
    ),
    14,
  );
  return s;
}

function generous(): Scenario {
  const s = sollfall();
  for (const loop of kanbanLoops(s)) setCards(loop, 3 * loop.policy.cards + 2);
  return s;
}

function replicate(s: Scenario) {
  const out = {
    th: [] as number[],
    events: [] as number[],
    stopMiss: [] as number[],
    stopOver: [] as number[],
  };
  for (let rep = 0; rep < REPS; rep++) {
    const r = runModel(s, SEED, rep);
    out.th.push(kpi(r, 'throughputPerH'));
    out.events.push(kpi(r, 'missingPartEvents'));
    out.stopMiss.push(kpi(r, 'stopMissingPartMin'));
    out.stopOver.push(kpi(r, 'stopOverrunMin') + kpi(r, 'stopOngoingMin'));
  }
  return out;
}

describe('Demo: Kartenzahlen nach demo-szenario.md, Abschn. 6.1', () => {
  it('Sollfall 73 Karten (Airbag LL 14), Basisfall 69 (Airbag LL 10), alle übrigen Kreise nach Formel', () => {
    const base = loadDemo();
    const ref = docCards(base);
    const actual = new Map(kanbanLoops(base).map((l) => [l.key, l.policy.cards]));
    console.info(`[Karten] Formel: ${[...ref].map(([k, v]) => `${k} ${String(v)}`).join(', ')}`);
    expect(ref.size).toBe(13);
    expect(ref.get(LL)).toBe(14);
    expect([...ref.values()].reduce((a, b) => a + b, 0)).toBe(73);
    for (const [key, k] of ref) expect(actual.get(key)).toBe(key === LL ? 10 : k);
    expect([...actual.values()].reduce((a, b) => a + b, 0)).toBe(69);
    // Regal für die Sollkartenzahl ausgelegt
    expect(
      must(
        kanbanLoops(base).find((l) => l.key === LL),
        LL,
      ).slot.maxFullLT,
    ).toBe(14);
  });
});

describe('Demo-Sollfall (Airbag LL 14 Karten), 10 Replikationen', () => {
  const s = sollfall();
  const soll = replicate(s);
  const free = replicate(generous());
  const loops = kanbanLoops(s).length;
  const wbz = s.experiment.runLengthS / 3600;
  const cycles = s.experiment.runLengthS / must(s.tuggerRoutes[0], 'Route').cycle.intervalS;

  it('Servicegrad: Fehlteil-Episoden je Regelkreis und Wiederbeschaffungszyklus ≤ 1 % (KI-Obergrenze)', () => {
    const perWbz = ci95(soll.events.map((e) => e / (loops * wbz)));
    const perCycle = ci95(soll.events.map((e) => e / (loops * cycles)));
    const perDay = ci95(soll.events);
    const clean = soll.events.filter((e) => e === 0).length;
    console.info(
      `[Sollfall] Fehlteil-Episoden je Tag ${fmt(perDay, 2)} (fehlteilfrei: ${String(clean)} von ${String(REPS)} Läufen, ` +
        `je Lauf ${soll.events.join('/')}); je Kreis und WBZ ${fmt(perWbz, 5)}, je Kreis und 30-min-Zyklus ` +
        `${fmt(perCycle, 5)}; Fehlteilstillstand ${fmt(ci95(soll.stopMiss), 2)} min/Tag`,
    );
    expect(perWbz.high).toBeLessThanOrEqual(0.01);
  });

  it('fehlteilfreie Vergleichsvariante: Ausbringung = 3600 / E[max(Takt, max T_i)]', () => {
    const ec = expectedCycle(s);
    const thRef = 3600 / ec;
    const th = ci95(free.th);
    const over = ci95(free.stopOver);
    const overRef = ((ec - 72) / ec) * (s.experiment.runLengthS / 60);
    console.info(
      `[Sollfall] fehlteilfrei: E[Zyklus] = ${ec.toFixed(5)} s ⇒ TH ${thRef.toFixed(4)} /h; ` +
        `simuliert ${fmt(th, 4)} /h (im KI: ${contains(th, thRef) ? 'ja' : 'nein'}); ` +
        `Überzugsstillstand ${fmt(over, 2)} min/Tag, erwartet ${overRef.toFixed(2)}`,
    );
    expect(free.events.every((e) => e === 0)).toBe(true);
    expect(contains(th, thRef)).toBe(true);
  });

  it('Bericht: Ausbringung Sollfall und Verlust gegenüber fehlteilfrei (gepaart, CRN)', () => {
    const th = ci95(soll.th);
    const d = pairedDifference(soll.th, free.th); // b − a = fehlteilfrei − Sollfall
    console.info(
      `[Sollfall] Ausbringung ${fmt(th, 3)} /h (Doku 49,83–49,92), Verlust durch Fehlteile ${fmt(d, 4)} /h, ` +
        `Überzugsstillstand ${fmt(ci95(soll.stopOver), 2)} min/Tag (Doku 2,7–3,7)`,
    );
    expect(Number.isFinite(d.mean)).toBe(true);
  });
});
