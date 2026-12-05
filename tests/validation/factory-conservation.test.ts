import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../src/domain/schema/scenario';
import type { ConservationRecord, FactoryModel } from '../../src/sim/model/factory-model';
import {
  deterministicScenario,
  kanbanLoops,
  loadDemo,
  must,
  newModel,
  runModel,
  setCards,
} from './support/factory-reference';

/**
 * Erhaltungssätze (VDI 3633: kein Teil entsteht oder verschwindet).
 *
 * 1. Je Bereitstellplatz und je Sachnummer: Anfang + Zugang − Verbrauch = Bestand, ganzzahlig
 *    exakt, zu beliebigen Zeitpunkten des Laufs.
 * 2. Verbrauch = Stückliste × begonnene Bearbeitungen (Entnahme bei Bearbeitungsbeginn, A-04).
 *    Begonnene Bearbeitungen an Station s (synchrone Linie, warmUp = 0): fertige Einheiten +
 *    Einheiten auf Stationen hinter s + Einheit auf s, sofern sie in Bearbeitung oder fertig ist.
 * 3. Kartenerhaltung je Kanban-Regelkreis, soweit öffentlich beobachtbar: Die Zahl der
 *    unterwegs befindlichen Karten ergibt sich aus den Zählern als
 *    (freigegebene Karten) − (gelieferte KLT) mit freigegeben = geleerte bzw. angebrochene KLT.
 *    Es muss gelten: 0 ≤ unterwegs ≤ K, Karten am Platz + unterwegs = K und Vollgut an Bord ≤
 *    unterwegs. Briefkasten, Kommissionierwarteschlange und Bereitstellung am Bahnhof sind nicht
 *    einzeln beobachtbar (Befund V-9).
 * 4. Szenariokonsistenz: Die Kartenzahl im Szenario muss wirken (V-5), und Karten dürfen nicht
 *    stillschweigend verschwinden (V-8).
 */

function checkSlots(records: readonly ConservationRecord[]): void {
  for (const rec of records) {
    for (const v of [rec.initialPcs, rec.receivedPcs, rec.consumedPcs, rec.onHandPcs]) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    expect(rec.initialPcs + rec.receivedPcs - rec.consumedPcs).toBe(rec.onHandPcs);
  }
}

function checkPartNumbers(s: Scenario, records: readonly ConservationRecord[]): void {
  const byPart = new Map<string, { init: number; recv: number; cons: number; hand: number }>();
  for (const rec of records) {
    const partNo = must(rec.slotKey.split('/')[1], 'Sachnummer');
    const a = byPart.get(partNo) ?? { init: 0, recv: 0, cons: 0, hand: 0 };
    a.init += rec.initialPcs;
    a.recv += rec.receivedPcs;
    a.cons += rec.consumedPcs;
    a.hand += rec.onHandPcs;
    byPart.set(partNo, a);
  }
  // jede Sachnummer der Stückliste hat genau einen Bilanzkreis
  for (const b of s.bom) expect(byPart.has(b.partNo)).toBe(true);
  for (const a of byPart.values()) expect(a.init + a.recv - a.cons).toBe(a.hand);
}

function scenarios(): { name: string; s: Scenario; seed: number }[] {
  const demo = loadDemo();
  const firstPick = structuredClone(demo);
  for (const p of firstPick.supply) if (p.kind === 'kanban') p.trigger = 'onFirstPick';
  const smallTugger = structuredClone(demo);
  must(smallTugger.catalog.vehicleTypes[0], 'Fahrzeugtyp').capacity.amount = 5;
  const async = structuredClone(demo);
  const line = must(async.lines[0], 'Linie');
  line.mode = 'asynchronous';
  line.release = { kind: 'arrival', interArrivalS: { kind: 'exponential', mean: 80 } };
  line.buffersBetween = line.stations.slice(1).map(() => 1);
  return [
    { name: 'Demo (Basisfall S-1)', s: demo, seed: 11 },
    { name: 'Demo mit onFirstPick', s: firstPick, seed: 12 },
    { name: 'Demo mit Zugkapazität 5', s: smallTugger, seed: 13 },
    { name: 'Demo asynchron mit exponentieller Einlastung', s: async, seed: 14 },
  ];
}

describe('Erhaltung je Bereitstellplatz und je Sachnummer', () => {
  it.each(scenarios())('$name: zu 25 Zeitpunkten exakt', ({ s, seed }) => {
    const m = newModel(s, seed, 0);
    let turnover = 0;
    for (let i = 1; i <= 25; i++) {
      m.advance((m.endTime * i) / 25);
      const rec = m.results().conservation;
      checkSlots(rec);
      checkPartNumbers(s, rec);
      turnover = rec.reduce((a, r) => a + r.receivedPcs, 0);
    }
    expect(m.finished).toBe(true);
    expect(turnover).toBeGreaterThan(0);
  });

  it('unbegrenzt versorgte Plätze: Zugang = Verbrauch, Bestand konstant = Anfangsbestand', () => {
    const s = loadDemo();
    const r = runModel(s, 21);
    const unlimited = new Set(
      s.supply.filter((p) => p.kind === 'unlimited').map((p) => `${p.pointOfUseId}/${p.partNo}`),
    );
    const recs = r.conservation.filter((x) => unlimited.has(x.slotKey));
    expect(recs).toHaveLength(unlimited.size);
    for (const x of recs) {
      expect(x.receivedPcs).toBe(x.consumedPcs);
      expect(x.onHandPcs).toBe(x.initialPcs);
    }
  });
});

describe('Verbrauch = Stückliste × begonnene Bearbeitungen', () => {
  it.each([31, 32, 33])('Demo, warmUp = 0, Seed %i: je Station und Teilefamilie exakt', (seed) => {
    const s = loadDemo();
    s.experiment.warmUpS = 0;
    s.experiment.runLengthS = 8 * 3600;
    const m = newModel(s, seed, 0);
    // Zwischenstand mitten im Lauf und am Ende
    for (const until of [4 * 3600 + 17, m.endTime]) {
      m.advance(until);
      const snap = m.snapshot();
      const finished = must(snap.lines[0], 'Linie').finished;
      const st = snap.stations;
      const started = st.map(
        (x, i) =>
          finished +
          st.slice(i + 1).filter((y) => y.unit !== undefined).length +
          (x.unit !== undefined && (x.state === 'working' || x.state === 'done') ? 1 : 0),
      );
      const cons = new Map(m.results().conservation.map((x) => [x.slotKey, x.consumedPcs]));
      const sum = (keys: string[]) => keys.reduce((a, k) => a + (cons.get(k) ?? Number.NaN), 0);
      const at = (id: string) => started[st.findIndex((x) => x.id === id)] ?? Number.NaN;
      // Gleichteile: Menge je Einheit × begonnene Einheiten
      expect(sum(['LR-010/07-0950'])).toBe(20 * at('ST-010'));
      expect(sum(['BF-020/81-3001'])).toBe(at('ST-020'));
      expect(sum(['LR-020/07-0812'])).toBe(6 * at('ST-020'));
      expect(sum(['LR-030/07-0812'])).toBe(4 * at('ST-030'));
      expect(sum(['LR-040/07-0812'])).toBe(2 * at('ST-040'));
      expect(sum(['LR-060/07-0812'])).toBe(4 * at('ST-060'));
      expect(sum(['LR-060/81-7001'])).toBe(at('ST-060'));
      // Variantenteile: je Einheit genau eine Variante der Teilefamilie
      expect(sum(['BF-010/81-1001-L', 'BF-010/81-1001-R'])).toBe(at('ST-010'));
      expect(
        sum(
          ['81-2001', '81-2002', '81-2003', '81-2004', '81-2005', '81-2006'].map(
            (p) => `JIS-010/${p}`,
          ),
        ),
      ).toBe(at('ST-010'));
      expect(sum(['BF-030/81-4001-L', 'BF-030/81-4001-R'])).toBe(at('ST-030'));
      expect(sum(['LR-040/81-5001-L', 'LR-040/81-5001-R'])).toBe(at('ST-040'));
      expect(sum(['BF-040/81-5101-L', 'BF-040/81-5101-R'])).toBe(at('ST-040'));
      expect(sum(['LR-050/81-6001', 'LR-050/81-6002'])).toBe(at('ST-050'));
      expect(sum(['LR-050/81-6101', 'LR-050/81-6102', 'LR-050/81-6103'])).toBe(at('ST-050'));
      expect(sum(['BF-060/81-8001-L', 'BF-060/81-8001-R'])).toBe(at('ST-060'));
      // Linkslenker-Teile stimmen untereinander überein (gleiche Einheiten)
      expect(cons.get('BF-040/81-5101-L')).toBe(cons.get('LR-040/81-5001-L'));
    }
  });
});

/** Karten am Platz und unterwegs, aus Zählern und Snapshot. */
function cardBalance(
  m: FactoryModel,
  s: Scenario,
  trigger: 'onEmpty' | 'onFirstPick',
): { key: string; k: number; atSlot: number; inTransit: number; onBoard: number }[] {
  const snap = m.snapshot();
  const rec = new Map(m.results().conservation.map((x) => [x.slotKey, x]));
  const onBoard = snap.vehicles.reduce((a, v) => a + v.fullOnBoard, 0);
  return kanbanLoops(s).map((loop) => {
    const r = must(rec.get(loop.key), loop.key);
    const slot = must(
      snap.slots.find((x) => x.key === loop.key),
      loop.key,
    );
    const C = loop.qtyPerContainer;
    // Jede Einheit entnimmt genau 1 Stück (Testszenario), daher: geleert = ⌊Verbrauch/C⌋,
    // angebrochen = ⌈Verbrauch/C⌉.
    const released =
      trigger === 'onEmpty' ? Math.floor(r.consumedPcs / C) : Math.ceil(r.consumedPcs / C);
    const delivered = r.receivedPcs / C;
    const atSlot = slot.fullLT + (trigger === 'onEmpty' && slot.openPcs > 0 ? 1 : 0);
    return {
      key: loop.key,
      k: loop.policy.cards,
      atSlot,
      inTransit: released - delivered,
      onBoard,
    };
  });
}

describe('Kartenerhaltung je Regelkreis (soweit über die Schnittstelle beobachtbar)', () => {
  it.each(['onEmpty', 'onFirstPick'] as const)(
    'ein Produkt, Stückzahl 1 je Einheit, %s: Karten am Platz + unterwegs = K zu 400 Zeitpunkten',
    (trigger) => {
      // Nur Regelkreise mit 1 Stück je Einheit behalten (Airbag LL, Kombi, Head Unit, Luftdüsen)
      const s = deterministicScenario({ variant: 'V-LL-B', trigger, runLengthS: 86_400 });
      s.bom = s.bom.filter((b) => b.qtyPerUnit === 1);
      s.supply = s.supply.filter(
        (p) =>
          p.kind !== 'kanban' ||
          s.bom.some(
            (b) => b.partNo === p.partNo && `LR-${b.stationId.slice(3)}` === p.pointOfUseId,
          ),
      );
      for (const loop of kanbanLoops(s)) setCards(loop, loop.policy.cards);
      // stochastische Bearbeitungszeiten, damit Überzüge und Fehlteile vorkommen
      for (const st of must(s.lines[0], 'Linie').stations)
        st.processTimeS = { kind: 'triangular', min: 57.6, mode: 64.8, max: 80 };
      expect(scenarioSchema.safeParse(s).success).toBe(true);
      const m = newModel(s, 41, 0);
      let maxOnBoard = 0;
      for (let i = 1; i <= 400; i++) {
        m.advance((m.endTime * i) / 400);
        const loops = cardBalance(m, s, trigger);
        let transit = 0;
        for (const l of loops) {
          expect(l.inTransit).toBeGreaterThanOrEqual(0);
          expect(l.inTransit).toBeLessThanOrEqual(l.k);
          expect(l.atSlot + l.inTransit).toBe(l.k);
          transit += l.inTransit;
        }
        const onBoard = loops[0]?.onBoard ?? 0;
        maxOnBoard = Math.max(maxOnBoard, onBoard);
        expect(onBoard).toBeLessThanOrEqual(transit);
      }
      expect(maxOnBoard).toBeGreaterThan(0);
    },
  );
});

describe('Szenariokonsistenz der Kanban-Regelkreise', () => {
  it('Befund V-5: die Kartenzahl supply.cards bestimmt den Regelkreis', () => {
    // Demo: Airbag LL cards = 10. Nur cards auf 13 setzen (Regal hat 14 Plätze, Anfangsbestand 10).
    const demo = loadDemo();
    const changed = structuredClone(demo);
    for (const p of changed.supply)
      if (p.kind === 'kanban' && p.partNo === '81-5001-L') p.cards = 13;
    // Entweder lehnt das Schema widersprüchliche Angaben ab, oder die Kartenzahl wirkt.
    if (scenarioSchema.safeParse(changed).success) {
      expect(runModel(changed, 2026).eventLogHash).not.toBe(runModel(demo, 2026).eventLogHash);
    }
  });

  it('Befund V-8: Karten einer nicht angefahrenen Haltestelle verschwinden nicht stillschweigend', () => {
    const s = loadDemo();
    const route = must(s.tuggerRoutes[0], 'Route');
    route.stops = route.stops.filter((x) => x.accessPointId !== 'AP-LR-060');
    // Entweder Schemafehler oder Modellfehler beim Aufbau, aber kein Lauf mit verlorenen Karten.
    const rejected = !scenarioSchema.safeParse(s).success;
    let thrown = false;
    if (!rejected) {
      try {
        newModel(s);
      } catch {
        thrown = true;
      }
    }
    expect(rejected || thrown).toBe(true);
  });
});
