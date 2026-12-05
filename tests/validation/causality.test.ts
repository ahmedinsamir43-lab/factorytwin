import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sample } from '../../src/sim/core/distributions';
import type { EventHandle } from '../../src/sim/core/event-queue';
import { RngStreams } from '../../src/sim/core/rng';
import { Simulator } from '../../src/sim/core/simulator';
import { simulateGg1 } from './support/gg1-model';

/**
 * Kausalität: Die Simulationszeit ist monoton nicht fallend, kein Ereignis wird vor seinem
 * Auslöser verarbeitet, die Uhr steht beim Verarbeiten auf der Ereigniszeit, gleichzeitige
 * Ereignisse werden nach (Priorität, Einfügereihenfolge) abgearbeitet und stornierte Ereignisse
 * nie verarbeitet.
 */

describe('Kausalität im stochastischen M/M/1-Lauf', () => {
  it.each([0, 1, 2])('Replikation %i: monotone Uhr, Folgeereignis-Zeit ≥ Auslösezeit', (rep) => {
    let lastTime = Number.NEGATIVE_INFINITY;
    let last: { time: number; priority: number; seq: number } | undefined;
    let violations = 0;
    let count = 0;
    simulateGg1(
      new RngStreams(55, rep),
      {
        interarrival: { kind: 'exponential', mean: 1.25 },
        service: { kind: 'exponential', mean: 1 },
        warmUp: 500,
        runLength: 5_000,
      },
      (ev, sim) => {
        count++;
        if (sim.now !== ev.time) violations++;
        if (ev.time < lastTime) violations++;
        if (ev.time < ev.payload.causeTime) violations++;
        if (last && last.time === ev.time && last.priority === ev.priority && ev.seq < last.seq)
          violations++;
        lastTime = ev.time;
        last = { time: ev.time, priority: ev.priority, seq: ev.seq };
      },
    );
    expect(count).toBeGreaterThan(5_000);
    expect(violations).toBe(0);
  });
});

/**
 * Modellbasierter Test: Der Simulator wird gegen eine naive Referenz (lineare Suche des Minimums
 * nach (time, priority, seq)) mit identischem Skript aus Planungen und Stornierungen verglichen.
 */
interface Action {
  readonly delay: number;
  readonly priority: number;
  readonly cancel: number | null;
}
interface RefEvent {
  readonly time: number;
  readonly priority: number;
  readonly seq: number;
  readonly cause: number;
  state: 'pending' | 'cancelled' | 'done';
}

function reference(initial: readonly { time: number; priority: number }[], actions: Action[]) {
  const events: RefEvent[] = [];
  const order: number[] = [];
  const cancelResults: boolean[] = [];
  let k = 0;
  initial.forEach((e) => events.push({ ...e, seq: events.length, cause: 0, state: 'pending' }));
  for (;;) {
    let best: RefEvent | undefined;
    for (const e of events) {
      if (e.state !== 'pending') continue;
      if (
        !best ||
        e.time < best.time ||
        (e.time === best.time &&
          (e.priority < best.priority || (e.priority === best.priority && e.seq < best.seq)))
      )
        best = e;
    }
    if (!best) break;
    best.state = 'done';
    const now = best.time;
    order.push(best.seq);
    const a = actions[k++];
    if (a) {
      events.push({
        time: now + a.delay,
        priority: a.priority,
        seq: events.length,
        cause: now,
        state: 'pending',
      });
      if (a.cancel !== null) {
        const target = events[a.cancel % events.length];
        const ok = target?.state === 'pending';
        if (target && ok) target.state = 'cancelled';
        cancelResults.push(ok);
      }
    }
  }
  return { order, cancelResults };
}

describe('Event-Queue gegen naive Referenz (fast-check)', () => {
  it('gleiche Verarbeitungsreihenfolge, Stornierung wirksam, Kausalität eingehalten', () => {
    const delay = fc.oneof(
      fc.constant(0),
      fc.integer({ min: 0, max: 3 }),
      fc.double({ min: 0, max: 5, noNaN: true }),
    );
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            time: fc.integer({ min: 0, max: 5 }),
            priority: fc.integer({ min: -2, max: 2 }),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        fc.array(
          fc.record({
            delay,
            priority: fc.integer({ min: -2, max: 2 }),
            cancel: fc.option(fc.nat({ max: 1000 }), { nil: null }),
          }),
          { maxLength: 150 },
        ),
        (initial, actions) => {
          const ref = reference(initial, actions);
          const sim = new Simulator<{ cause: number }>({
            describe: () => ({ type: 'e', entityId: 'x' }),
          });
          const handles: EventHandle[] = [];
          const cancelled = new Set<number>();
          const order: number[] = [];
          const cancelResults: boolean[] = [];
          let lastTime = Number.NEGATIVE_INFINITY;
          let k = 0;
          sim.setHandler((ev, s) => {
            expect(s.now).toBe(ev.time);
            expect(ev.time).toBeGreaterThanOrEqual(lastTime);
            expect(ev.time).toBeGreaterThanOrEqual(ev.payload.cause);
            expect(cancelled.has(ev.seq)).toBe(false);
            lastTime = ev.time;
            order.push(ev.seq);
            const a = actions[k++];
            if (a) {
              handles.push(s.schedule(a.delay, { cause: s.now }, a.priority));
              if (a.cancel !== null) {
                const h = handles[a.cancel % handles.length];
                if (!h) throw new Error('Griff fehlt');
                const ok = s.cancel(h);
                if (ok) cancelled.add(h.seq);
                cancelResults.push(ok);
              }
            }
          });
          for (const e of initial) handles.push(sim.scheduleAt(e.time, { cause: 0 }, e.priority));
          expect(sim.run()).toBe('queueEmpty');
          expect(order).toEqual(ref.order);
          expect(cancelResults).toEqual(ref.cancelResults);
          expect(sim.pendingCount).toBe(0);
        },
      ),
      { numRuns: 300, seed: 20261128 },
    );
  });
});

describe('Stornierung im stochastischen Modell (M/M/1 mit Abbruch nach Geduldszeit)', () => {
  type Ev =
    | { kind: 'arrival'; cause: number }
    | { kind: 'departure'; cause: number }
    | { kind: 'renege'; id: number; cause: number };

  it('stornierte Abbrüche werden nie verarbeitet; Zugang = Bedient + Abbruch + Bestand', () => {
    const streams = new RngStreams(99);
    const ia = streams.stream('arrivals');
    const sv = streams.stream('service');
    const pt = streams.stream('patience');
    const sim = new Simulator<Ev>({
      describe: (e) => ({ type: e.kind, entityId: e.kind === 'renege' ? String(e.id) : 'S1' }),
    });
    const waiting = new Map<number, EventHandle>();
    const queue: number[] = [];
    const cancelledSeqs = new Set<number>();
    let inService: number | undefined;
    let nextId = 0;
    let arrivals = 0;
    let served = 0;
    let reneged = 0;
    let violations = 0;
    let last = Number.NEGATIVE_INFINITY;
    const startNext = (s: Simulator<Ev>) => {
      const id = queue.shift();
      if (id === undefined) return;
      const h = waiting.get(id);
      if (h) {
        if (!s.cancel(h)) violations++;
        cancelledSeqs.add(h.seq);
        waiting.delete(id);
      }
      inService = id;
      s.schedule(sample({ kind: 'exponential', mean: 1 }, sv), { kind: 'departure', cause: s.now });
    };
    sim.setHandler((ev, s) => {
      if (ev.time < last || ev.time < ev.payload.cause || cancelledSeqs.has(ev.seq)) violations++;
      last = ev.time;
      const p = ev.payload;
      switch (p.kind) {
        case 'arrival': {
          arrivals++;
          const id = nextId++;
          queue.push(id);
          const patience = sample({ kind: 'exponential', mean: 3 }, pt);
          waiting.set(id, s.schedule(patience, { kind: 'renege', id, cause: s.now }));
          if (inService === undefined) startNext(s);
          s.schedule(sample({ kind: 'exponential', mean: 1 / 1.2 }, ia), {
            kind: 'arrival',
            cause: s.now,
          });
          break;
        }
        case 'departure':
          served++;
          inService = undefined;
          startNext(s);
          break;
        case 'renege': {
          const idx = queue.indexOf(p.id);
          if (idx < 0 || !waiting.has(p.id)) violations++;
          queue.splice(idx, 1);
          waiting.delete(p.id);
          reneged++;
          break;
        }
      }
    });
    sim.scheduleAt(0, { kind: 'arrival', cause: 0 });
    sim.run(20_000);
    const inSystem = queue.length + (inService === undefined ? 0 : 1);
    console.info(
      `[Kausalität/Storno] Zugang ${arrivals}, bedient ${served}, Abbruch ${reneged}, ` +
        `Bestand ${inSystem}, storniert ${cancelledSeqs.size}`,
    );
    expect(cancelledSeqs.size).toBeGreaterThan(1_000);
    expect(reneged).toBeGreaterThan(1_000);
    expect(violations).toBe(0);
    expect(arrivals).toBe(served + reneged + inSystem);
  });
});

describe('Uhrführung: Segmentierte Läufe entsprechen einem Gesamtlauf', () => {
  type Ev = { kind: 'arrival' } | { kind: 'departure' };
  function build(seed: number) {
    const streams = new RngStreams(seed);
    const ia = streams.stream('arrivals');
    const sv = streams.stream('service');
    const sim = new Simulator<Ev>({ describe: (e) => ({ type: e.kind, entityId: 'S1' }) });
    let n = 0;
    sim.setHandler((ev, s) => {
      if (ev.payload.kind === 'arrival') {
        n++;
        if (n === 1)
          s.schedule(sample({ kind: 'exponential', mean: 1 }, sv), { kind: 'departure' });
        s.schedule(sample({ kind: 'exponential', mean: 1.25 }, ia), { kind: 'arrival' });
      } else {
        n--;
        if (n > 0) s.schedule(sample({ kind: 'exponential', mean: 1 }, sv), { kind: 'departure' });
      }
    });
    sim.scheduleAt(0, { kind: 'arrival' });
    return sim;
  }

  it('run(T) ≡ run(T/3), run(2T/3), run(T) ≡ step() bis T', () => {
    const T = 3_000;
    const whole = build(8);
    whole.run(T);
    const segmented = build(8);
    segmented.run(T / 3);
    segmented.run((2 * T) / 3);
    segmented.run(T);
    const stepped = build(8);
    for (;;) {
      const t = stepped.nextEventTime();
      if (t === undefined || t > T) break;
      stepped.step();
    }
    expect(segmented.logHash).toBe(whole.logHash);
    expect(segmented.eventCount).toBe(whole.eventCount);
    expect(stepped.logHash).toBe(whole.logHash);
    expect(stepped.eventCount).toBe(whole.eventCount);
    expect(whole.now).toBe(T);
  });
});
