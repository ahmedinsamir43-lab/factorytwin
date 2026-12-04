import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import { kpi, must, newModel } from './support/factory-reference';
import { loadDemoV1 } from './support/logistics-reference';

/**
 * Wartezeit im Wegenetz ohne Pause und Störung (A-58, `TrafficControl.setHeld`), Prüflauf 11.
 *
 * Unabhängige Bilanz je Ereignis: Für jedes Fahrzeug wird die Zeit summiert, in der es auf eine
 * Kante wartet und weder pausiert noch gestört ist (`bd.held`), nur im Auswertungszeitraum. Dann
 * muss gelten:
 *   Σ Zustandszeit „blocked“ = Σ beobachtete Wartezeit ohne Halt
 *   Σ Wartezeit je Kante (edgeWaitS) = Σ beobachtete Wartezeit ohne Halt − laufende Wartephasen
 * Zusätzlich FIFO je Kante (wie traffic-segments.test.ts) und mindestens eine Wartephase, die von
 * einer Pause bzw. Störung überlagert wird (sonst wäre der Fall ungeprüft).
 *
 * Fälle: Demo v1 mit Kapazität 1 je Kante (Pausen, Kalender, Störungen, Stapelfaktor 2) und
 * geplante Fahrzeugausfälle (US-209) mitten in einer Wartephase – vor der ersten Kante
 * (Fahrzeug noch ohne Kante) und auf einer Kante (Befund V-24).
 *
 * Prüflauf 12 (nach Behebung V-24): Ausfall während des Wartens auf einer Kante mit Zuteilung
 * während der Störung bzw. erst nach der Reparatur. Erwartet: Das Fahrzeug behält seinen Platz
 * (FIFO), fährt nach der Reparatur weiter (der Auftrag zum Ausfallzeitpunkt wird nach Reparaturende
 * abgeschlossen, danach übernimmt es neue Aufträge), keine Wartephase hängt (längste Wartephase
 * ohne Halt < 1800 s = 3 × Ausfalldauer), am Laufende kein Fahrzeug gestört, Erhaltung je Platz.
 */

interface BdView {
  readonly held: boolean;
}
interface HeldView {
  readonly traffic: {
    waitingFor(agentId: string): number | undefined;
    edgeOf(agentId: string): number | undefined;
  };
  readonly tuggers: readonly { readonly vehicleId: string; readonly bd: BdView }[];
  readonly logistics: {
    readonly forklifts: readonly { readonly id: string; readonly bd: BdView }[];
  };
}

function heldView(m: FactoryModel): { v: HeldView; bd: Map<string, BdView> } {
  const v = m as unknown as Partial<HeldView>;
  if (!v.traffic || !v.tuggers || !v.logistics)
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  const bd = new Map<string, BdView>();
  for (const t of v.tuggers) bd.set(t.vehicleId, t.bd);
  for (const f of v.logistics.forklifts) bd.set(f.id, f.bd);
  return { v: v as HeldView, bd };
}

function cap1(): Scenario {
  const s = structuredClone(loadDemoV1());
  for (const w of s.layout.ways) w.capacityVehicles = 1;
  return s;
}

interface Wait {
  readonly id: string;
  readonly t0: number;
  readonly t1: number;
  readonly onEdge: boolean;
}

/** Wartephasen eines Laufs (Vorlauf zur Auswahl des Ausfallzeitpunkts). */
function waitsOf(s: Scenario, rep: number, untilS: number): Wait[] {
  const m = newModel(s, 2026, rep);
  const { v } = heldView(m);
  const open = new Map<string, { t0: number; onEdge: boolean }>();
  const out: Wait[] = [];
  while (!m.finished && m.sim.now < untilS) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    for (const { id } of s.fleet) {
      const w = v.traffic.waitingFor(id);
      const o = open.get(id);
      if (w !== undefined && !o)
        open.set(id, { t0: m.sim.now, onEdge: v.traffic.edgeOf(id) !== undefined });
      else if (w === undefined && o) {
        out.push({ id, t0: o.t0, t1: m.sim.now, onEdge: o.onEdge });
        open.delete(id);
      }
    }
  }
  return out;
}

type StepHook = (m: FactoryModel, v: HeldView, bd: ReadonlyMap<string, BdView>) => void;

function balance(s: Scenario, rep: number, onStep?: StepHook) {
  const ids = s.fleet.map((x) => x.id);
  const m = newModel(s, 2026, rep);
  const { v, bd } = heldView(m);
  const warm = s.experiment.warmUpS;
  const acc = new Map<string, number>();
  const ongoing = new Map<string, number>();
  const waitStart = new Map<string, { edge: number; step: number }>();
  let heldWhileWaiting = 0;
  let fifoViolations = 0;
  let step = 0;
  let prev = m.sim.now;
  let state = ids.map((id) => ({
    id,
    waiting: false,
    held: must(bd.get(id), id).held,
  }));
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    onStep?.(m, v, bd);
    step++;
    const now = m.sim.now;
    const dt = Math.max(0, now - Math.max(prev, warm));
    for (const x of state) {
      if (!x.waiting || dt === 0) continue;
      if (x.held) heldWhileWaiting += dt;
      else {
        acc.set(x.id, (acc.get(x.id) ?? 0) + dt);
        ongoing.set(x.id, (ongoing.get(x.id) ?? 0) + dt);
      }
    }
    state = ids.map((id) => ({
      id,
      waiting: v.traffic.waitingFor(id) !== undefined,
      held: must(bd.get(id), id).held,
    }));
    const granted: string[] = [];
    for (const id of ids) {
      const w = v.traffic.waitingFor(id);
      const ws = waitStart.get(id);
      if (w !== undefined && !ws) waitStart.set(id, { edge: w, step });
      else if (w === undefined && ws) granted.push(id);
    }
    for (const id of granted) {
      const mine = must(waitStart.get(id), id);
      for (const [other, o] of waitStart)
        if (other !== id && !granted.includes(other) && o.edge === mine.edge && o.step < mine.step)
          fifoViolations++;
    }
    for (const id of granted) {
      waitStart.delete(id);
      ongoing.delete(id);
    }
    prev = now;
  }
  const r = m.results();
  let blocked = 0;
  for (const id of ids) blocked += r.tuggerStates[id]?.['blocked'] ?? 0;
  const observed = [...acc.values()].reduce((a, x) => a + x, 0);
  const running = [...ongoing.values()].reduce((a, x) => a + x, 0);
  const edgeSum = Object.values(r.edgeWaitS).reduce((a, x) => a + x, 0);
  return { r, blocked, observed, running, edgeSum, heldWhileWaiting, fifoViolations };
}

function expectBalanced(b: ReturnType<typeof balance>): void {
  expect(b.fifoViolations).toBe(0);
  expect(Math.abs(b.blocked - b.observed)).toBeLessThan(1e-6);
  expect(Math.abs(b.edgeSum - (b.observed - b.running))).toBeLessThan(1e-6);
  expect(Math.abs(kpi(b.r, 'traffic.waitTotalMin') * 60 - b.edgeSum)).toBeLessThan(1e-6);
}

describe('Wartezeitbilanz mit Pausen und Störungen (A-58)', () => {
  it.each([0, 1, 2])('Demo v1, Kapazität 1, Rep. %i: blocked = Warten ohne Halt; FIFO', (rep) => {
    const b = balance(cap1(), rep);
    console.info(
      `[Halt beim Warten] Rep. ${String(rep)}: blocked ${b.blocked.toFixed(3)} s, beobachtet ` +
        `${b.observed.toFixed(3)} s, je Kante ${b.edgeSum.toFixed(3)} s, laufend ${b.running.toFixed(3)} s, ` +
        `überlagert ${b.heldWhileWaiting.toFixed(3)} s`,
    );
    expectBalanced(b);
  });

  it('Pause während des Wartens: erster Lauf aus Rep. 0–9 mit Überlagerung, Bilanz exakt', () => {
    // Auswahl des Laufs nur nach dem Vorhandensein des Phänomens, nicht nach dem Ergebnis
    let found: number | undefined;
    for (let rep = 0; rep < 10 && found === undefined; rep++) {
      const b = balance(cap1(), rep);
      if (b.heldWhileWaiting <= 0) continue;
      found = rep;
      expectBalanced(b);
    }
    expect(found).toBeDefined();
  });

  it('geplanter Fahrzeugausfall während des Wartens vor der ersten Kante', () => {
    const s0 = cap1();
    const w = must(
      waitsOf(s0, 0, 40_000).find(
        (x) => !x.onEdge && x.t1 - x.t0 > 2 && x.t0 > s0.experiment.warmUpS,
      ),
      'Wartephase ohne Kante',
    );
    const s = cap1();
    s.disruptions = [
      ...(s.disruptions ?? []),
      { kind: 'vehicleDown', vehicleId: w.id, atS: (w.t0 + w.t1) / 2, durationS: 600 },
    ];
    const b = balance(s, 0);
    expect(kpi(b.r, 'disruptions.applied')).toBeGreaterThanOrEqual(1);
    expect(b.heldWhileWaiting).toBeGreaterThan(0);
    expectBalanced(b);
  });

  it('Befund V-24: geplanter Fahrzeugausfall während des Wartens auf einer Kante bricht den Lauf nicht ab', () => {
    const s0 = cap1();
    const w = must(
      waitsOf(s0, 0, 40_000).find(
        (x) => x.onEdge && x.t1 - x.t0 > 2 && x.t0 > s0.experiment.warmUpS,
      ),
      'Wartephase auf einer Kante',
    );
    const s = cap1();
    s.disruptions = [
      ...(s.disruptions ?? []),
      { kind: 'vehicleDown', vehicleId: w.id, atS: (w.t0 + w.t1) / 2, durationS: 600 },
    ];
    // derzeit: Error „Fahrzeug … wartet noch“ aus TrafficControl.leave (onVehicleFailed)
    const b = balance(s, 0);
    expect(b.heldWhileWaiting).toBeGreaterThan(0);
    expectBalanced(b);
  });

  describe('Ausfall während des Wartens auf einer Kante: Zuteilung und Wiederanlauf (V-24)', () => {
    interface OrderedView {
      readonly logistics: {
        readonly forklifts: readonly { readonly id: string; readonly order: unknown }[];
      };
    }

    it.each([
      { name: 'Zuteilung während der Störung', down: 600, grantWhileDown: true },
      { name: 'Zuteilung erst nach der Reparatur', down: undefined, grantWhileDown: false },
    ])('$name', ({ down, grantWhileDown }) => {
      const s0 = cap1();
      const w = must(
        waitsOf(s0, 0, 40_000).find(
          (x) =>
            x.onEdge && x.id.startsWith('STA') && x.t1 - x.t0 > 2 && x.t0 > s0.experiment.warmUpS,
        ),
        'Wartephase eines Staplers auf einer Kante',
      );
      const atS = (w.t0 + w.t1) / 2;
      // ohne Vorgabe: Reparatur nach einem Viertel der Restwartezeit, also vor der Zuteilung
      const durationS = down ?? (w.t1 - atS) / 4;
      const s = cap1();
      s.disruptions = [
        ...(s.disruptions ?? []),
        { kind: 'vehicleDown', vehicleId: w.id, atS, durationS },
      ];
      const repaired = atS + durationS;
      let orderAtFailure: unknown;
      let orderDoneAt: number | undefined;
      let ordersAfter = 0;
      let lastOrder: unknown;
      let grantedDown: boolean | undefined;
      let wasWaiting = false;
      let longest = 0;
      const since = new Map<string, number>();
      const b = balance(s, 0, (m, v, bd) => {
        const now = m.sim.now;
        const f = must(
          (m as unknown as OrderedView).logistics.forklifts.find((x) => x.id === w.id),
          w.id,
        );
        if (orderAtFailure === undefined && now >= atS) orderAtFailure = f.order;
        if (orderAtFailure !== undefined && orderDoneAt === undefined && f.order !== orderAtFailure)
          orderDoneAt = now;
        if (orderDoneAt !== undefined && f.order !== undefined && f.order !== lastOrder)
          ordersAfter++;
        lastOrder = f.order;
        const waiting = v.traffic.waitingFor(w.id) !== undefined;
        if (now >= atS && grantedDown === undefined && wasWaiting && !waiting)
          grantedDown = must(bd.get(w.id), w.id).held;
        wasWaiting = waiting;
        for (const id of s.fleet.map((x) => x.id)) {
          const held = must(bd.get(id), id).held;
          if (v.traffic.waitingFor(id) === undefined || held) since.delete(id);
          else if (!since.has(id)) since.set(id, now);
          else longest = Math.max(longest, now - must(since.get(id), id));
        }
      });
      console.info(
        `[V-24 ${w.id}] Ausfall ${atS.toFixed(1)} + ${durationS.toFixed(1)} s, Zuteilung gestört: ` +
          `${String(grantedDown)}, Auftrag fertig ${String(orderDoneAt?.toFixed(1))}, ` +
          `neue Aufträge ${String(ordersAfter)}, längste Wartephase ${longest.toFixed(1)} s`,
      );
      expect(kpi(b.r, 'disruptions.applied')).toBeGreaterThanOrEqual(1);
      expect(grantedDown).toBe(grantWhileDown);
      expect(orderAtFailure).toBeDefined();
      expect(must(orderDoneAt, 'Auftragsende')).toBeGreaterThan(repaired);
      expect(ordersAfter).toBeGreaterThan(0);
      expect(longest).toBeLessThan(1800);
      expect(must(b.r.tuggerStates[w.id], w.id)['down'] ?? 0).toBeGreaterThanOrEqual(
        durationS - 1e-9,
      );
      expectBalanced(b);
      for (const x of b.r.conservation)
        expect(x.initialPcs + x.receivedPcs - x.consumedPcs).toBe(x.onHandPcs);
    });
  });
});
