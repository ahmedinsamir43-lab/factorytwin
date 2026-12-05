import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel, Snapshot } from '../../src/sim/model/factory-model';
import {
  kanbanLoops,
  kpi,
  lineOnly,
  loadDemo,
  must,
  newModel,
  setCards,
} from './support/factory-reference';

/**
 * Prüflauf 5: Konsistenz der Snapshot-Erweiterung (Stillstandsursache für die Oberfläche).
 *
 * Nach jedem einzelnen Ereignis gilt:
 *  (a) waitingFor ist genau dann nicht leer, wenn die Linie steht. Bei stehender synchroner Linie
 *      enthält waitingFor genau die Stationen, die weder fertig noch leer sind, mit deren Zustand
 *      (working oder missingPart) und deren fehlenden Sachnummern.
 *  (b) Station im Zustand missingPart ⇔ missingParts nicht leer.
 *  (c) missingParts ist genau die Menge der Sachnummern, deren Bestand am Verbauort (aus dem
 *      Snapshot, unabhängig vom Modell aus Stückliste und Layout hergeleitet) für die Einheit auf
 *      der Station nicht reicht.
 *  (d) missingCount zählt die Fehlteil-Episoden der Station im Auswertungszeitraum: +1 genau beim
 *      Übergang in missingPart; am Ende der Einschwingphase Rücksetzen auf 1 (Episode dauert an)
 *      bzw. 0. Vor dem Ende der Einschwingphase zählt er ab t = 0 (wie alle Kennzahlen). Die Summe über alle Stationen entspricht den Episoden; bei je einer fehlenden
 *      Sachnummer je Episode gilt Σ missingCount = missingPartEvents.
 */

/** Bedarf je Station und Variante: Sachnummer → (Platzschlüssel, Menge), aus Stückliste und Layout. */
function requirements(s: Scenario) {
  const out = new Map<string, Map<string, Map<string, { key: string; qty: number }>>>();
  for (const st of s.lines.flatMap((l) => l.stations)) {
    const byVariant = new Map<string, Map<string, { key: string; qty: number }>>();
    for (const v of s.products) {
      const req = new Map<string, { key: string; qty: number }>();
      for (const b of s.bom) {
        if (b.stationId !== st.id) continue;
        if (b.productVariantId !== '*' && b.productVariantId !== v.id) continue;
        const obj = must(
          s.layout.objects.find(
            (o) =>
              (o.type === 'lineRack' || o.type === 'stagingArea') &&
              o.stationId === st.id &&
              o.slots.some((x) => x.partNo === b.partNo),
          ),
          `Verbauort ${b.partNo}@${st.id}`,
        );
        const prev = req.get(b.partNo);
        req.set(b.partNo, { key: `${obj.id}/${b.partNo}`, qty: (prev?.qty ?? 0) + b.qtyPerUnit });
      }
      byVariant.set(v.id, req);
    }
    out.set(st.id, byVariant);
  }
  return out;
}

interface Stats {
  steps: number;
  stoppedSteps: number;
  missingSteps: number;
  transitions: number;
  multiPartEpisodes: number;
  /** Σ über Episoden im Auswertungszeitraum: Anzahl fehlender Sachnummern bei Beginn bzw. bei W. */
  partsInWindow: number;
}

function checkRun(s: Scenario, seed: number): { stats: Stats; m: FactoryModel } {
  const req = requirements(s);
  const qty = new Map(s.parts.map((p) => [p.partNo, p.qtyPerContainer]));
  const sync = new Map(s.lines.map((l) => [l.id, l.mode === 'synchronous']));
  const lineOf = new Map(s.lines.flatMap((l) => l.stations.map((st) => [st.id, l.id])));
  const m = newModel(s, seed, 0);
  const W = s.experiment.warmUpS;
  const stats: Stats = {
    steps: 0,
    stoppedSteps: 0,
    missingSteps: 0,
    transitions: 0,
    multiPartEpisodes: 0,
    partsInWindow: 0,
  };
  let prev: Snapshot = m.snapshot();
  let count = new Map(prev.stations.map((x) => [x.id, 0]));
  let warm = W === 0;
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    const snap = m.snapshot();
    stats.steps++;
    const slots = new Map(snap.slots.map((x) => [x.key, x]));
    const prevState = new Map(prev.stations.map((x) => [x.id, x.state]));
    if (!warm && snap.time >= W) {
      // Ende der Einschwingphase (erstes Ereignis bei t = W): Rücksetzen, andauernde Episoden zählen 1
      warm = true;
      count = new Map(prev.stations.map((x) => [x.id, x.state === 'missingPart' ? 1 : 0]));
      stats.partsInWindow = prev.stations.reduce((a, x) => a + x.missingParts.length, 0);
    }
    for (const st of snap.stations) {
      // (b)
      expect(st.state === 'missingPart').toBe(st.missingParts.length > 0);
      // (c)
      if (st.state === 'missingPart') {
        stats.missingSteps++;
        const need = must(req.get(st.id)?.get(must(st.unit, 'Einheit')), 'Bedarf');
        const short: string[] = [];
        for (const [partNo, r] of need) {
          const slot = slots.get(r.key);
          const avail = slot
            ? slot.openPcs + slot.fullLT * (qty.get(partNo) ?? Number.NaN)
            : Infinity;
          if (avail < r.qty) short.push(partNo);
        }
        expect([...st.missingParts].sort()).toEqual(short.sort());
      }
      // (d)
      if (st.state === 'missingPart' && prevState.get(st.id) !== 'missingPart') {
        stats.transitions++;
        if (st.missingParts.length > 1) stats.multiPartEpisodes++;
        // vor dem Ende der Einschwingphase zählt der Snapshot ab t = 0 (wie alle Kennzahlen)
        count.set(st.id, (count.get(st.id) ?? 0) + 1);
        if (warm) stats.partsInWindow += st.missingParts.length;
      }
      expect(st.missingCount).toBe(count.get(st.id));
    }
    // (a)
    for (const line of snap.lines) {
      const stations = snap.stations.filter((x) => lineOf.get(x.id) === line.id);
      expect(line.waitingFor.length > 0).toBe(line.stopped);
      if (line.stopped) {
        stats.stoppedSteps++;
        expect(sync.get(line.id)).toBe(true);
        const expected = stations
          .filter((x) => x.state !== 'done' && x.state !== 'empty')
          .map((x) => ({ station: x.id, state: x.state, parts: x.missingParts }));
        expect(line.waitingFor).toEqual(expected);
        for (const w of line.waitingFor) {
          expect(['working', 'missingPart']).toContain(w.state);
          expect(w.parts.length > 0).toBe(w.state === 'missingPart');
        }
      }
    }
    prev = snap;
  }
  // Summe über Stationen = Episoden im Auswertungszeitraum; je eine Sachnummer ⇒ = missingPartEvents
  const sum = prev.stations.reduce((a, x) => a + x.missingCount, 0);
  const events = kpi(m.results(), 'missingPartEvents');
  expect(events).toBe(stats.partsInWindow);
  expect(Object.values(m.results().missingPartEvents).reduce((a, b) => a + b, 0)).toBe(events);
  if (stats.multiPartEpisodes === 0) expect(events).toBe(sum);
  else expect(events).toBeGreaterThan(sum);
  return { stats, m };
}

function variants(): { name: string; s: Scenario; seed: number }[] {
  const demo = structuredClone(loadDemo());
  demo.experiment.warmUpS = 3 * 3600;
  demo.experiment.runLengthS = 9 * 3600;
  // Mangel in mehreren Regelkreisen gleichzeitig: alle Varianten-Kreise auf ⌈K/2⌉ Karten
  const scarce = structuredClone(demo);
  for (const loop of kanbanLoops(scarce))
    if (loop.qtyPerContainer < 100) setCards(loop, Math.max(2, Math.ceil(loop.policy.cards / 2)));
  // Zwei Regelkreise mit identischem Verbrauch (Kombi analog und Head Unit Basis gehen in genau
  // dieselben Basisvarianten) und gleicher Füllmenge und Kartenzahl: Sie laufen gleichzeitig leer,
  // die Episoden haben zwei fehlende Sachnummern.
  const twin = structuredClone(demo);
  must(
    twin.parts.find((p) => p.partNo === '81-6001'),
    '81-6001',
  ).qtyPerContainer = 4;
  for (const loop of kanbanLoops(twin))
    if (loop.partNo === '81-6001' || loop.partNo === '81-6101') setCards(loop, 2);
  const async = structuredClone(demo);
  const line = must(async.lines[0], 'Linie');
  line.mode = 'asynchronous';
  line.release = { kind: 'arrival', interArrivalS: { kind: 'exponential', mean: 80 } };
  line.buffersBetween = line.stations.slice(1).map(() => 1);
  const overrun = lineOnly([60, 80, 65], 'synchronous', {
    processTimes: [
      { kind: 'triangular', min: 50, mode: 65, max: 80 },
      { kind: 'triangular', min: 60, mode: 70, max: 85 },
      { kind: 'triangular', min: 50, mode: 65, max: 80 },
    ],
    warmUpS: 1800,
    runLengthS: 4 * 3600,
  });
  return [
    { name: 'Demo Basisfall S-1', s: demo, seed: 2026 },
    { name: 'Demo mit knappen Variantenkreisen', s: scarce, seed: 7 },
    { name: 'Demo mit zwei gleichzeitig leerlaufenden Kreisen', s: twin, seed: 10 },
    { name: 'Demo asynchron', s: async, seed: 8 },
    { name: 'Linie ohne Material, nur Überzug', s: overrun, seed: 9 },
  ];
}

describe('Snapshot-Erweiterung: waitingFor, missingParts, missingCount', () => {
  it.each(variants())('$name: Invarianten nach jedem Ereignis', ({ name, s, seed }) => {
    const { stats } = checkRun(s, seed);
    console.info(
      `[Snapshot] ${name}: ${String(stats.steps)} Ereignisse, davon ${String(stats.stoppedSteps)} mit ` +
        `stehender Linie, ${String(stats.missingSteps)} Stationszustände missingPart, ` +
        `${String(stats.transitions)} Episoden (${String(stats.multiPartEpisodes)} mit mehreren Sachnummern)`,
    );
    expect(stats.steps).toBeGreaterThan(1000);
    if (name.startsWith('Demo') && !name.includes('asynchron')) {
      expect(stats.stoppedSteps).toBeGreaterThan(0);
      expect(stats.transitions).toBeGreaterThan(0);
    }
    if (name.includes('gleichzeitig')) expect(stats.multiPartEpisodes).toBeGreaterThan(0);
    if (name.includes('asynchron')) expect(stats.stoppedSteps).toBe(0);
    if (name.includes('Überzug')) {
      expect(stats.stoppedSteps).toBeGreaterThan(0);
      expect(stats.missingSteps).toBe(0);
    }
  });
});
