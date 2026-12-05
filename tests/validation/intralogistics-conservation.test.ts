import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import { kpi, must, newModel } from './support/factory-reference';
import {
  cardsInPipeline,
  forkliftType,
  inboundPipeline,
  internals,
  loadDemoV1,
  recordArrivals,
  tuggerGoods,
  type ModelView,
} from './support/logistics-reference';

/**
 * Erhaltungssätze und Bestellpunktlogik der Intralogistik (Prüflauf 7, Commit f045278).
 *
 * 1. Mengenerhaltung über die ganze Kette je Sachnummer, exakt zu jedem Prüfzeitpunkt:
 *      Anfangsbestand (alle Plätze) + Ladung angekommener LKW
 *        = Bestand (alle Plätze) + WE-Pipeline (LKW, Entladung, WE-Zone, Einlagerung)
 *          + unterwegs ab Lager (Stapler inkl. Rücklagerung) + unterwegs ab Supermarkt
 *          + Verbrauch an der Linie
 * 2. Abruf nach Verbrauch (A-31): Lagerbestand + WE-Pipeline + Abrufkonto = Anfangsbestand.
 * 3. Kartenerhaltung je Kanban-Regelkreis: Karten am Platz + unterwegs = K, konstant.
 * 4. (s, Q) mit IP = volle LT + offene Bestellmenge, Auslösung bei IP < s (V-13):
 *    danach s ≤ IP ≤ s − 1 + Q; volle LT am Ziel ≤ s − 1 + Q; Zweibehälterprinzip bei s = Q = 1.
 * 5. Bestellmenge (V-11, A-40): bestellt = am Ziel geliefert + offen, und offen = Summe der
 *    Rückstands-, Ersatz- und laufenden Aufträge.
 */

function shortageScenario(): Scenario {
  // Head Unit Komfort 81-6102 ohne Supermarkt-Nachschub (vgl. src/sim/model/intralogistics.test.ts)
  const s = structuredClone(loadDemoV1());
  s.supply = s.supply.filter(
    (p) => !(p.kind === 'reorderPoint' && p.pointOfUseId === 'SM-1' && p.partNo === '81-6102'),
  );
  const sm = must(
    s.layout.objects.find((o) => o.id === 'SM-1'),
    'SM-1',
  );
  if (sm.type === 'supermarket')
    for (const sl of sm.slots ?? []) if (sl.partNo === '81-6102') sl.initialFullLT = 2;
  return s;
}

/** Häufige Staplerstörungen: Ersatzaufträge, Rücklagerung und Bergung kommen sicher vor. */
function failureStress(): Scenario {
  const s = structuredClone(loadDemoV1());
  forkliftType(s).failure = {
    mtbfS: { kind: 'exponential', mean: 3600 },
    mttrS: { kind: 'exponential', mean: 2700 },
  };
  return s;
}

const cases = (): { name: string; s: Scenario; rep: number }[] => [
  { name: 'Demo v1, Rep. 0', s: loadDemoV1(), rep: 0 },
  { name: 'Demo v1, Rep. 1', s: loadDemoV1(), rep: 1 },
  { name: 'Demo v1, Rep. 2', s: loadDemoV1(), rep: 2 },
  { name: 'Supermarkt-Fehlbestand 81-6102', s: shortageScenario(), rep: 0 },
  { name: 'Staplerstörungen MTBF 1 h', s: failureStress(), rep: 0 },
];

/** Läuft das Modell in Schritten von `step` Ereignissen und prüft nach jedem Schritt. */
function stepAll(m: FactoryModel, step: number, check: () => void): number {
  let n = 0;
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, step);
    check();
    n++;
  }
  return n;
}

const partOf = (key: string) => key.slice(key.indexOf('/') + 1);

function chainBalance(
  s: Scenario,
  v: ModelView,
  arrived: Map<string, number>,
): Map<string, number> {
  const type = new Map(s.layout.objects.map((o) => [o.id, o.type]));
  const qty = new Map(s.parts.map((p) => [p.partNo, p.qtyPerContainer]));
  const q = (pn: string) => must(qty.get(pn), pn);
  const b = new Map<string, number>();
  const add = (pn: string, x: number) => b.set(pn, (b.get(pn) ?? 0) + x);
  for (const [key, sl] of v.slots) {
    if (sl.unlimited) continue;
    const t = type.get(key.slice(0, key.indexOf('/')));
    add(sl.partNo, sl.initialPcs - (sl.openPcs + sl.fullLT * sl.qtyPerContainer));
    if (t === 'lineRack' || t === 'stagingArea') add(sl.partNo, -sl.consumedPcs);
  }
  for (const [pn, lt] of arrived) add(pn, lt * q(pn));
  for (const [pn, lt] of inboundPipeline(v)) add(pn, -lt * q(pn));
  for (const f of v.logistics.forklifts) {
    if (!f.order?.sourceKey || f.carrying === 0) continue;
    const pn = partOf(f.order.targetKey);
    add(pn, -f.carrying * q(pn));
  }
  for (const c of tuggerGoods(v)) add(c.partNo, -q(c.partNo));
  return b;
}

describe('Mengenerhaltung Lkw → WE-Zone → Lager → Stapler → Supermarkt → Routenzug → Linie', () => {
  it.each(cases())('$name: je Sachnummer exakt, alle 20 Ereignisse', ({ s, rep }) => {
    const m = newModel(s, 2026, rep);
    const v = internals(m);
    const arrived = recordArrivals(v);
    const checks = stepAll(m, 20, () => {
      for (const [pn, rest] of chainBalance(s, v, arrived))
        if (rest !== 0)
          throw new Error(
            `Bilanzrest ${String(rest)} Stück für ${pn} bei t = ${String(m.sim.now)}`,
          );
    });
    expect(checks).toBeGreaterThan(100);
    expect([...arrived.values()].reduce((a, x) => a + x, 0)).toBeGreaterThan(0);
  });

  it('Staplerstörungen: Ersatzaufträge und Rücklagerung kommen im Prüffall vor', () => {
    const r = newModel(failureStress(), 2026, 0).run();
    expect(kpi(r, 'forklift.replacementOrders')).toBeGreaterThan(0);
  });
});

describe('Abruf nach Verbrauch (A-31)', () => {
  it.each(cases())('$name: Lager + WE-Pipeline + Abrufkonto = Anfangsbestand', ({ s, rep }) => {
    expect(s.inbound?.callOff).toBe('consumption');
    const m = newModel(s, 2026, rep);
    const v = internals(m);
    const sto = must(v.logistics.storages.get('STO-1'), 'STO-1');
    const initial = new Map(
      [...sto.perLE.keys()].map((pn) => [pn, must(v.slots.get(`STO-1/${pn}`), pn).fullLT]),
    );
    expect(initial.size).toBeGreaterThan(0);
    stepAll(m, 20, () => {
      const pipe = inboundPipeline(v);
      for (const [pn, i0] of initial) {
        const key = `STO-1/${pn}`;
        const x =
          must(v.slots.get(key), key).fullLT +
          (pipe.get(pn) ?? 0) +
          (v.logistics.consumedSinceCallOff.get(key) ?? 0);
        if (x !== i0)
          throw new Error(`${pn}: ${String(x)} ≠ ${String(i0)} LT bei t = ${String(m.sim.now)}`);
      }
    });
  });
});

describe('Kartenerhaltung mit Kommissionierpool und Überspringen leerer Fächer', () => {
  function cardCounts(s: Scenario, v: ModelView): Map<string, number> {
    const out = new Map<string, number>();
    for (const p of s.supply) {
      if (p.kind !== 'kanban') continue;
      const key = `${p.pointOfUseId}/${p.partNo}`;
      const sl = must(v.slots.get(key), key);
      const bound = sl.fullLT + (p.trigger === 'onEmpty' && sl.openPcs > 0 ? 1 : 0);
      out.set(key, bound + cardsInPipeline(v, key));
    }
    return out;
  }

  it.each(cases())('$name: Kartenzahl je Regelkreis = K, konstant über den Lauf', ({ s, rep }) => {
    const m = newModel(s, 2026, rep);
    const v = internals(m);
    const k = new Map(
      s.supply.flatMap((p) =>
        p.kind === 'kanban' ? [[`${p.pointOfUseId}/${p.partNo}`, p.cards] as const] : [],
      ),
    );
    expect(cardCounts(s, v)).toEqual(k);
    stepAll(m, 20, () => {
      expect(cardCounts(s, v)).toEqual(k);
    });
  });
});

describe('Bestellpunktverfahren (s, Q) mit Rückstands- und Ersatzaufträgen', () => {
  it.each(cases())('$name: Auslösung bei IP < s, danach s ≤ IP ≤ s − 1 + Q', ({ s, rep }) => {
    const m = newModel(s, 2026, rep);
    const v = internals(m);
    const lg = v.logistics;
    const orig = lg.checkReorder;
    let placed = 0;
    const issues: string[] = [];
    lg.checkReorder = (key: string) => {
      const pol = lg.policies.get(key);
      const sl = v.slots.get(key);
      const n0 = lg.nextOrderId;
      const before = pol && sl ? sl.fullLT + pol.onOrder : Number.NaN;
      orig.call(lg, key);
      if (!pol || !sl) return;
      const after = sl.fullLT + pol.onOrder;
      const { reorderPointLT: sp, orderQtyLT: q } = pol.policy;
      if (lg.nextOrderId > n0) {
        placed++;
        if (!(before < sp && after >= sp && after <= sp - 1 + q))
          issues.push(
            `${key}: IP ${String(before)} → ${String(after)} bei t = ${String(m.sim.now)}`,
          );
      } else if (after < sp) issues.push(`${key}: IP ${String(after)} < s ohne Auftrag`);
    };
    m.run();
    expect(issues).toEqual([]);
    expect(placed).toBeGreaterThan(0);
  });

  it.each(cases())(
    '$name: bestellt = geliefert + offen; offen = laufende Aufträge',
    ({ s, rep }) => {
      const m = newModel(s, 2026, rep);
      const v = internals(m);
      const lg = v.logistics;
      const placed = new Map([...lg.policies].map(([k, p]) => [k, p.onOrder]));
      const orig = lg.checkReorder;
      lg.checkReorder = (key: string) => {
        const pol = lg.policies.get(key);
        const before = pol?.onOrder ?? 0;
        orig.call(lg, key);
        if (pol) placed.set(key, (placed.get(key) ?? 0) + pol.onOrder - before);
      };
      const issues: string[] = [];
      stepAll(m, 1, () => {
        const open = new Map<string, number>();
        const add = (k: string, x: number) => open.set(k, (open.get(k) ?? 0) + x);
        for (const o of lg.queue) if (o.kind === 'replenish' && o.policy) add(o.targetKey, o.qtyLT);
        for (const f of lg.forklifts) {
          const o = f.order;
          if (o?.kind !== 'replenish' || o.superseded) continue;
          if (f.plan.some((x) => x.kind === 'load')) add(o.targetKey, o.qtyLT);
          else if (f.plan.some((x) => x.kind === 'unload')) add(o.targetKey, f.carrying);
        }
        for (const [key, pol] of lg.policies) {
          const sl = must(v.slots.get(key), key);
          const delivered = sl.receivedPcs / sl.qtyPerContainer;
          const p = placed.get(key) ?? 0;
          if (p !== delivered + pol.onOrder || pol.onOrder !== (open.get(key) ?? 0))
            issues.push(
              `${key} t = ${String(m.sim.now)}: bestellt ${String(p)}, geliefert ${String(delivered)}, ` +
                `offen ${String(pol.onOrder)}, Aufträge ${String(open.get(key) ?? 0)}`,
            );
        }
        if (issues.length > 5) throw new Error(issues.join('\n'));
      });
      expect(issues).toEqual([]);
    },
  );

  it.each(cases())(
    '$name: keine Doppelbestellung, nach jedem Zugang volle LT ≤ s − 1 + Q',
    ({ s, rep }) => {
      // Der Anfangsbestand darf darüber liegen; jeder Zugang am Ziel muss aber innerhalb bleiben.
      const m = newModel(s, 2026, rep);
      const v = internals(m);
      const over = new Set<string>();
      const lastRecv = new Map([...v.logistics.policies.keys()].map((k) => [k, 0]));
      stepAll(m, 1, () => {
        for (const [key, pol] of v.logistics.policies) {
          const sl = must(v.slots.get(key), key);
          if (sl.receivedPcs === lastRecv.get(key)) continue;
          lastRecv.set(key, sl.receivedPcs);
          if (sl.fullLT > pol.policy.reorderPointLT - 1 + pol.policy.orderQtyLT) over.add(key);
        }
      });
      expect([...over]).toEqual([]);
    },
  );

  it('Zweibehälterprinzip (s = 1, Q = 1): höchstens 2 GLT am Verbauort', () => {
    const s = loadDemoV1();
    const m = newModel(s, 2026, 0);
    const v = internals(m);
    const twoBin = [...v.logistics.policies].filter(
      ([key, p]) =>
        p.policy.reorderPointLT === 1 && p.policy.orderQtyLT === 1 && key.startsWith('BF-'),
    );
    expect(twoBin.length).toBeGreaterThan(0);
    const maxPhys = new Map<string, number>();
    stepAll(m, 1, () => {
      for (const [key] of twoBin) {
        const sl = must(v.slots.get(key), key);
        const phys = sl.fullLT + (sl.openPcs > 0 ? 1 : 0);
        maxPhys.set(key, Math.max(maxPhys.get(key) ?? 0, phys));
      }
    });
    expect([...maxPhys].filter(([, n]) => n > 2)).toEqual([]);
  });
});
