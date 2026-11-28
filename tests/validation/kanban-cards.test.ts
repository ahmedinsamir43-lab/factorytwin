import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import {
  deterministicScenario,
  kanbanLoops,
  kpi,
  must,
  runModel,
  setCards,
  type KanbanLoop,
} from './support/factory-reference';

/**
 * Referenzfall Kanban-Kartenformel (Grundformel nach Toyota):
 *   K = D · (T_W + T_S) · (1 + α) / C.
 * Routenzug nach festem Fahrplan mit Zyklus Z (A-06): Eine Karte wartet bis zum nächsten Halt
 * (T_W ≤ Z) und wird nach Kommissionierung mit dem folgenden Umlauf geliefert (T_S = Z), also
 * T_W + T_S ≤ 2 Z = 1 h im Demo.
 *
 * Auslöser 'onFirstPick': Die Karte wird beim Anbruch frei; die Grundformel gilt unmittelbar.
 * Auslöser 'onEmpty': Die Karte wird erst nach dem Leeren frei. Zur Wartezeit kommt die
 * Reichweite des angebrochenen Behälters C/D hinzu: K = D · (2 Z + C/D) · (1 + α) / C.
 *
 * Deterministischer Fall (nur Gleichteile bzw. genau ein Produkt, konstante Zeiten < Takt):
 * Mit K = ⌈Formel⌉ bei α = 0 dürfen keine Fehlteile auftreten; mit K − 1 Karten müssen
 * Fehlteile auftreten (Trennschärfe: die Formel ist dann scharf). Mit deutlich zu wenig Karten
 * (⌈K/2⌉) treten ebenfalls Fehlteile auf.
 *
 * Fehlteilkriterium: keine Fehlteilereignisse, kein Stillstand (auch kein andauernder) und
 * Ausbringung exakt 3600/Takt. Ein Stillstand, der vor dem Ende der Einschwingphase beginnt,
 * zählt nicht als Fehlteilereignis im Auswertungszeitraum (Befund V-7); daher die drei Kriterien.
 */

const CYCLE_H = 0.5;
const R_H = 2 * CYCLE_H;

function cardsFormula(loop: KanbanLoop, trigger: 'onEmpty' | 'onFirstPick', alpha = 0): number {
  const D = loop.demandPerH;
  const C = loop.qtyPerContainer;
  const tw = trigger === 'onEmpty' ? R_H + C / D : R_H;
  // −1e-12 gegen Rundungsfehler bei ganzzahligen Werten (z. B. 50 · 1 / 10 = 5)
  return Math.ceil((D * tw * (1 + alpha)) / C - 1e-12);
}

function lineIsClean(s: Scenario, partNo?: string) {
  const r = runModel(s);
  const takt = must(s.lines[0], 'Linie').taktTimeS;
  const events = partNo ? (r.missingPartEvents[partNo] ?? 0) : kpi(r, 'missingPartEvents');
  return {
    clean: events === 0 && kpi(r, 'stopShare') === 0 && kpi(r, 'throughputPerH') === 3600 / takt,
    events,
    stopShare: kpi(r, 'stopShare'),
    throughput: kpi(r, 'throughputPerH'),
  };
}

/** Ziel-Regelkreis mit K Karten, alle übrigen großzügig (3 · ⌈Formel⌉), Rest wie Szenario. */
function withCards(base: Scenario, key: string, k: number, trigger: 'onEmpty' | 'onFirstPick') {
  const s = structuredClone(base);
  for (const loop of kanbanLoops(s)) {
    if (loop.demandPerH === 0) continue;
    setCards(loop, loop.key === key ? k : 3 * cardsFormula(loop, trigger) + 2);
  }
  return s;
}

describe('Kanban-Kartenformel, deterministisch: Formel scharf (α = 0)', () => {
  const cases: { trigger: 'onEmpty' | 'onFirstPick'; qty: number; offsetS: number }[] = [];
  for (const trigger of ['onEmpty', 'onFirstPick'] as const)
    for (const qty of [4, 10, 12, 20])
      for (const offsetS of [0, 777]) cases.push({ trigger, qty, offsetS });

  it.each(cases)(
    'Luftdüsen C = $qty, $trigger, Fahrplanversatz $offsetS s: K ohne Fehlteile, K − 1 mit',
    ({ trigger, qty, offsetS }) => {
      const base = deterministicScenario({
        qtyPerContainer: { '81-7001': qty },
        offsetS,
        trigger,
        runLengthS: 2 * 86_400,
      });
      const key = 'LR-060/81-7001';
      const loop = must(
        kanbanLoops(base).find((l) => l.key === key),
        key,
      );
      expect(loop.demandPerH).toBe(50);
      const k = cardsFormula(loop, trigger);
      const ok = lineIsClean(withCards(base, key, k, trigger), loop.partNo);
      const short = lineIsClean(withCards(base, key, k - 1, trigger), loop.partNo);
      console.info(
        `[Kanban] C = ${qty}, ${trigger}, Versatz ${offsetS}: K = ${k} ⇒ ${ok.events} Fehlteile; ` +
          `K − 1 ⇒ ${short.events} Fehlteile, Stillstand ${(100 * short.stopShare).toFixed(2)} %`,
      );
      expect(ok.clean).toBe(true);
      expect(short.clean).toBe(false);
      expect(short.events).toBeGreaterThan(0);
    },
  );
});

describe('Kanban-Kartenformel, deterministisch: alle Regelkreise des Szenarios', () => {
  const scenarios: { name: string; variant?: string }[] = [
    { name: 'nur Gleichteile' },
    { name: 'ein Produkt (LL Basis)', variant: 'V-LL-B' },
  ];

  it.each(scenarios)('$name: K nach Formel (α = 0,15) ohne Fehlteile', ({ variant }) => {
    for (const trigger of ['onEmpty', 'onFirstPick'] as const) {
      const s = deterministicScenario({ ...(variant ? { variant } : {}), trigger });
      const ks: string[] = [];
      for (const loop of kanbanLoops(s)) {
        if (loop.demandPerH === 0) continue;
        const k = cardsFormula(loop, trigger, 0.15);
        setCards(loop, k);
        ks.push(`${loop.key}: ${k}`);
      }
      const res = lineIsClean(s);
      console.info(`[Kanban ${trigger}] ${ks.join(', ')} ⇒ ${res.events} Fehlteile`);
      expect(res.clean).toBe(true);
    }
  });

  it.each(scenarios)('$name: deutlich zu wenig Karten (⌈K/2⌉) ⇒ Fehlteile', ({ variant }) => {
    const s = deterministicScenario({ ...(variant ? { variant } : {}) });
    for (const loop of kanbanLoops(s)) {
      if (loop.demandPerH === 0) continue;
      setCards(loop, Math.max(2, Math.ceil(cardsFormula(loop, 'onEmpty', 0.15) / 2)));
    }
    const res = lineIsClean(s);
    expect(res.events).toBeGreaterThan(0);
    expect(res.throughput).toBeLessThan(50);
  });

  it('Demo-Gleichteile mit Kartenzahlen aus demo-szenario.md, Abschn. 6.1: keine Fehlteile', () => {
    // K = max(2; ⌈(D · T_WBZ + SB) / C⌉ + 1), SB = α · D · T_WBZ (σ = 0 für Gleichteile).
    // Seit der Überarbeitung nach Logistik-Review und V-6 enthält die Doku-Formel den
    // Anbruchbehälter (+1) für den Auslöser onEmpty; Referenzdaten an das Szenario angepasst.
    const s = deterministicScenario();
    const fromDoc: Record<string, number> = {};
    for (const loop of kanbanLoops(s)) {
      if (loop.demandPerH === 0) continue;
      fromDoc[loop.key] = loop.policy.cards;
      const doc = Math.max(2, Math.ceil((loop.demandPerH * R_H * 1.15) / loop.qtyPerContainer) + 1);
      expect(loop.policy.cards).toBe(doc);
    }
    expect(fromDoc).toEqual({
      'LR-010/07-0950': 3,
      'LR-020/07-0812': 2,
      'LR-030/07-0812': 2,
      'LR-040/07-0812': 2,
      'LR-060/81-7001': 7,
      'LR-060/07-0812': 2,
    });
    expect(lineIsClean(s).clean).toBe(true);
  });

  it('Doku-Formel ohne Behälterreichweite unterdimensioniert onEmpty-Kreise mit α · D · T / C < 1', () => {
    // Luftdüsen mit C = 20: D · T / C = 2,5 ⇒ Doku K = max(2; ⌈2,875⌉) = 3; nötig sind
    // ⌈D · (T + C/D) / C⌉ = ⌈3,5⌉ = 4 (Hinweis V-6, keine Modellabweichung).
    const base = deterministicScenario({ qtyPerContainer: { '81-7001': 20 } });
    const key = 'LR-060/81-7001';
    const loop = must(
      kanbanLoops(base).find((l) => l.key === key),
      key,
    );
    const docK = Math.max(2, Math.ceil((loop.demandPerH * R_H * 1.15) / loop.qtyPerContainer));
    expect(docK).toBe(3);
    expect(cardsFormula(loop, 'onEmpty')).toBe(4);
    expect(lineIsClean(withCards(base, key, docK, 'onEmpty'), loop.partNo).clean).toBe(false);
    expect(lineIsClean(withCards(base, key, 4, 'onEmpty'), loop.partNo).clean).toBe(true);
  });
});
