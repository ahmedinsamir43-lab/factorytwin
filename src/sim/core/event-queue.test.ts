import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EventQueue } from './event-queue';

const entryArb = fc.record({
  time: fc.integer({ min: 0, max: 50 }).map((t) => t / 2),
  priority: fc.integer({ min: -2, max: 2 }),
});

function drain<E>(q: EventQueue<E>) {
  const out = [];
  for (let e = q.pop(); e; e = q.pop()) out.push(e);
  return out;
}

describe('EventQueue', () => {
  it('liefert Ereignisse in der Ordnung (time, priority, seq)', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 300 }), (entries) => {
        const q = new EventQueue<number>();
        entries.forEach((e, i) => q.push(e.time, e.priority, i));
        const out = drain(q);
        expect(out).toHaveLength(entries.length);
        for (let i = 1; i < out.length; i++) {
          const a = out[i - 1];
          const b = out[i];
          if (!a || !b) throw new Error('unreachable');
          const ordered =
            a.time < b.time ||
            (a.time === b.time &&
              (a.priority < b.priority || (a.priority === b.priority && a.seq < b.seq)));
          expect(ordered).toBe(true);
        }
      }),
    );
  });

  it('bearbeitet gleichzeitige Ereignisse gleicher Priorität in Einfügereihenfolge (FIFO)', () => {
    const q = new EventQueue<string>();
    ['a', 'b', 'c', 'd'].forEach((p) => q.push(5, 0, p));
    q.push(1, 0, 'früh');
    expect(drain(q).map((e) => e.payload)).toEqual(['früh', 'a', 'b', 'c', 'd']);
  });

  it('überspringt stornierte Ereignisse und zählt nur gültige', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(entryArb, fc.boolean()), { maxLength: 200 }), (entries) => {
        const q = new EventQueue<number>();
        const kept = new Set<number>();
        entries.forEach(([e, cancel], i) => {
          const h = q.push(e.time, e.priority, i);
          if (cancel) expect(q.cancel(h)).toBe(true);
          else kept.add(i);
        });
        expect(q.size).toBe(kept.size);
        expect(new Set(drain(q).map((e) => e.payload))).toEqual(kept);
        expect(q.size).toBe(0);
      }),
    );
  });

  it('meldet doppelte bzw. nachträgliche Stornierung als wirkungslos', () => {
    const q = new EventQueue<string>();
    const h = q.push(1, 0, 'x');
    expect(q.isPending(h)).toBe(true);
    expect(q.cancel(h)).toBe(true);
    expect(q.cancel(h)).toBe(false);
    const h2 = q.push(2, 0, 'y');
    q.pop();
    expect(q.cancel(h2)).toBe(false);
  });

  it('peekTime ignoriert stornierte Spitzenelemente', () => {
    const q = new EventQueue<string>();
    const h = q.push(1, 0, 'a');
    q.push(3, 0, 'b');
    q.cancel(h);
    expect(q.peekTime()).toBe(3);
    expect(new EventQueue().peekTime()).toBeUndefined();
  });

  it('weist nicht endliche Zeiten und Prioritäten zurück', () => {
    const q = new EventQueue<string>();
    expect(() => q.push(Number.NaN, 0, 'x')).toThrow(RangeError);
    expect(() => q.push(Number.POSITIVE_INFINITY, 0, 'x')).toThrow(RangeError);
    expect(() => q.push(1, Number.NaN, 'x')).toThrow(RangeError);
  });
});
