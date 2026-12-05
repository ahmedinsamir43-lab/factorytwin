import fc from 'fast-check';
import { describe, expect, inject, it } from 'vitest';
import { Simulator } from './simulator';

interface Ev {
  type: string;
  id: string;
}
const describeEv = (e: Ev) => ({ type: e.type, entityId: e.id });

describe('Simulator', () => {
  it('Simulationszeit ist monoton, auch wenn Handler Folgeereignisse planen (Kausalität)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 100, noNaN: true }), { minLength: 1, maxLength: 50 }),
        fc.array(fc.double({ min: 0, max: 10, noNaN: true }), { maxLength: 200 }),
        (starts, followUpDelays) => {
          const sim = new Simulator<Ev>({ describe: describeEv });
          const times: number[] = [];
          let k = 0;
          sim.setHandler((ev, s) => {
            times.push(s.now);
            expect(s.now).toBe(ev.time);
            const d = followUpDelays[k++];
            if (d !== undefined) s.schedule(d, { type: 'folge', id: String(k) });
          });
          starts.forEach((t, i) => sim.scheduleAt(t, { type: 'start', id: String(i) }));
          sim.run();
          for (let i = 1; i < times.length; i++) {
            expect(times[i]).toBeGreaterThanOrEqual(times[i - 1] ?? 0);
          }
          expect(sim.eventCount).toBe(times.length);
        },
      ),
    );
  });

  it('verhindert Ereignisse in der Vergangenheit', () => {
    const sim = new Simulator<Ev>({ describe: describeEv });
    sim.setHandler((_ev, s) => {
      expect(() => s.scheduleAt(s.now - 1, { type: 'x', id: '1' })).toThrow(/Kausalität/);
      expect(() => s.schedule(-0.5, { type: 'x', id: '1' })).toThrow(RangeError);
      expect(() => s.schedule(Number.NaN, { type: 'x', id: '1' })).toThrow(RangeError);
    });
    sim.scheduleAt(10, { type: 'a', id: '1' });
    sim.run();
  });

  it('run(until) verarbeitet Ereignisse bis einschließlich until und stellt die Uhr auf until', () => {
    const sim = new Simulator<Ev>({ describe: describeEv });
    const seen: number[] = [];
    sim.setHandler((ev) => seen.push(ev.time));
    [1, 2, 5, 5.0000001, 8].forEach((t, i) => sim.scheduleAt(t, { type: 'e', id: String(i) }));
    expect(sim.run(5)).toBe('reachedTime');
    expect(seen).toEqual([1, 2, 5]);
    expect(sim.now).toBe(5);
    expect(sim.nextEventTime()).toBe(5.0000001);
    expect(sim.run(20)).toBe('reachedTime');
    expect(sim.now).toBe(20);
    expect(sim.run()).toBe('queueEmpty');
    expect(() => sim.run(10)).toThrow(RangeError);
  });

  it('beachtet Ereignisbudget und stop()', () => {
    const sim = new Simulator<Ev>({ describe: describeEv });
    sim.setHandler((ev, s) => {
      if (ev.payload.type === 'halt') s.stop();
    });
    for (let i = 0; i < 10; i++) sim.scheduleAt(i, { type: i === 6 ? 'halt' : 'e', id: String(i) });
    expect(sim.run(100, 3)).toBe('eventBudget');
    expect(sim.eventCount).toBe(3);
    expect(sim.now).toBe(2);
    expect(sim.run(100)).toBe('stopped');
    expect(sim.now).toBe(6);
    expect(sim.step()).toBe(true);
    expect(sim.pendingCount).toBe(2);
  });

  it('stornierte Ereignisse werden nicht verarbeitet', () => {
    const sim = new Simulator<Ev>({ describe: describeEv });
    const seen: string[] = [];
    sim.setHandler((ev) => seen.push(ev.payload.id));
    sim.scheduleAt(1, { type: 'e', id: 'a' });
    const h = sim.scheduleAt(2, { type: 'e', id: 'b' });
    sim.scheduleAt(3, { type: 'e', id: 'c' });
    expect(sim.isPending(h)).toBe(true);
    expect(sim.cancel(h)).toBe(true);
    sim.run();
    expect(seen).toEqual(['a', 'c']);
  });

  it('gleiche Ereignisfolge ⇒ gleicher Protokoll-Hash, andere Folge ⇒ anderer Hash', () => {
    const runOnce = (order: number[]) => {
      const sim = new Simulator<Ev>({ describe: describeEv });
      sim.setHandler(() => undefined);
      order.forEach((t, i) => sim.scheduleAt(t, { type: 'e', id: String(i) }));
      sim.run();
      return sim.logHash;
    };
    expect(runOnce([1, 2, 3])).toBe(runOnce([1, 2, 3]));
    expect(runOnce([1, 2, 3])).not.toBe(runOnce([1, 2, 4]));
    expect(runOnce([1, 2, 3])).toMatch(/^[0-9a-f]{8}$/);
  });

  it('ohne Handler schlägt die Verarbeitung fehl', () => {
    const sim = new Simulator<Ev>({ describe: describeEv, startTime: 3 });
    expect(sim.now).toBe(3);
    sim.schedule(1, { type: 'e', id: '1' });
    expect(() => sim.step()).toThrow(/Ereignishandler/);
    expect(() => sim.run()).toThrow(/Ereignishandler/);
    expect(sim.pendingCount).toBe(1);
    sim.setHandler(() => undefined);
    expect(sim.step()).toBe(true);
    expect(sim.step()).toBe(false);
  });

  it('Leistung: 10^6 Ereignisse im Hold-Modell (Regressionsschranke)', () => {
    const sim = new Simulator<Ev>({ describe: describeEv });
    const ev: Ev = { type: 'hold', id: 'h' };
    let remaining = 1_000_000 - 1000;
    let x = 0.5;
    sim.setHandler((_e, s) => {
      if (remaining > 0) {
        remaining--;
        x = (x * 9301 + 0.49297) % 1; // deterministische Pseudo-Verzögerung, nur für den Lasttest
        s.schedule(x * 10, ev);
      }
    });
    for (let i = 0; i < 1000; i++) sim.scheduleAt(i / 100, ev);
    const t0 = performance.now();
    sim.run();
    const ms = performance.now() - t0;
    console.info(`Hold-Modell: ${sim.eventCount} Ereignisse in ${ms.toFixed(0)} ms`);
    expect(sim.eventCount).toBe(1_000_000);
    // US-102: Zielwert < 1 s ohne Instrumentierung. Die Schranke ist eine Regressionsschranke
    // mit Puffer für geteilte CI-Runner und parallele Worker; unter v8-Coverage läuft der Kern
    // etwa um den Faktor 2,5 langsamer, im CI mit parallelen Workern wurden 5,1 s gemessen.
    // Eine algorithmische Regression (z. B. O(n²) statt O(n log n)) überschreitet beide Werte deutlich.
    expect(ms).toBeLessThan(inject('coverage') ? 15_000 : 3_000);
  });

  it('Vorrückbeobachter: vor jedem Uhrsprung mit altem Zeitstand, nie bei gleicher Zeit', () => {
    const sim = new Simulator<Ev>({ describe: describeEv });
    const calls: [number, number][] = [];
    sim.setHandler(() => undefined);
    sim.setAdvanceListener((to) => calls.push([sim.now, to]));
    sim.scheduleAt(0, { type: 'a', id: '1' });
    sim.scheduleAt(5, { type: 'a', id: '2' });
    sim.scheduleAt(5, { type: 'a', id: '3' });
    sim.scheduleAt(9, { type: 'a', id: '4' });
    sim.run(7);
    expect(calls).toEqual([
      [0, 5],
      [5, 7],
    ]);
    sim.run(Number.POSITIVE_INFINITY);
    expect(calls[calls.length - 1]).toEqual([7, 9]);
    expect(sim.now).toBe(9);
  });
});
