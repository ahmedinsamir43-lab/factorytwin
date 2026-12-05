import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FromWorker } from './protocol';
import { clampSpeed } from './protocol';
import { FRAME_MS, SimRunner, type Clock } from './runner';

const demo: unknown = JSON.parse(
  readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
);

/** Manuelle Uhr: Zeitgeber werden erst durch `advance` ausgelöst. */
class ManualClock implements Clock {
  t = 0;
  private timers: { at: number; cb: () => void }[] = [];
  now() {
    return this.t;
  }
  setTimer(cb: () => void, ms: number) {
    this.timers.push({ at: this.t + ms, cb });
  }
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.cb();
    }
    this.t = end;
  }
}

function setup() {
  const msgs: FromWorker[] = [];
  const clock = new ManualClock();
  const runner = new SimRunner((m) => msgs.push(m), clock);
  return { msgs, clock, runner };
}
const lastSnapshot = (msgs: FromWorker[]) => {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m?.type === 'snapshot') return m;
  }
  return undefined;
};

describe('SimRunner (Worker-Laufsteuerung)', () => {
  it('meldet ungültige Szenarien mit Fehlerbericht', () => {
    const { msgs, runner } = setup();
    runner.handle({ type: 'init', scenario: { schemaVersion: 1 } });
    expect(msgs[0]?.type).toBe('error');
  });

  it('koppelt die Simulationszeit an die Wanduhr (Zeitraffer 100)', () => {
    const { msgs, clock, runner } = setup();
    runner.handle({ type: 'init', scenario: demo });
    expect(msgs[0]?.type).toBe('ready');
    runner.handle({ type: 'run', speed: 100 });
    clock.advance(10 * FRAME_MS);
    const snap = lastSnapshot(msgs);
    expect(snap?.status).toBe('running');
    expect(snap?.snapshot.time).toBeCloseTo((100 * 10 * FRAME_MS) / 1000, 6);
    expect(snap?.actualSpeed).toBeCloseTo(100, 6);
  });

  it('Pause hält die Zeit an, Einzelschritt verarbeitet genau ein Ereignis', () => {
    const { msgs, clock, runner } = setup();
    runner.handle({ type: 'init', scenario: demo });
    runner.handle({ type: 'run', speed: 1000 });
    clock.advance(5 * FRAME_MS);
    runner.handle({ type: 'pause' });
    const t = lastSnapshot(msgs)?.snapshot.time ?? -1;
    clock.advance(20 * FRAME_MS);
    expect(lastSnapshot(msgs)?.snapshot.time).toBe(t);
    runner.handle({ type: 'step' });
    expect(lastSnapshot(msgs)?.snapshot.time).toBeGreaterThanOrEqual(t);
    expect(lastSnapshot(msgs)?.status).toBe('paused');
  });

  it('Lauf bis zum Ende liefert das Ergebnis', () => {
    const { msgs, runner } = setup();
    runner.handle({ type: 'init', scenario: demo });
    runner.handle({ type: 'runToEnd' });
    const fin = msgs.find((m) => m.type === 'finished');
    expect(fin?.type === 'finished' && fin.result.kpis.throughputPerH).toBeGreaterThan(0);
    expect(lastSnapshot(msgs)?.status).toBe('finished');
    runner.handle({ type: 'run', speed: 10 });
    expect(lastSnapshot(msgs)?.status).toBe('finished');
  });

  it('begrenzt den Zeitraffer auf 1x bis 1000x', () => {
    expect(clampSpeed(0)).toBe(1);
    expect(clampSpeed(5000)).toBe(1000);
    expect(clampSpeed(Number.NaN)).toBe(1);
    expect(clampSpeed(250)).toBe(250);
  });
});

describe('SimRunner – Fehlerbehandlung', () => {
  it('meldet Laufzeitfehler des Modells als Fehlernachricht statt stumm zu hängen', () => {
    const { msgs, runner } = setup();
    const s = structuredClone(demo) as {
      layout: { objects: { id: string; rect: { y: number } }[] };
    };
    const rack = s.layout.objects.find((o) => o.id === 'LR-020');
    if (rack) rack.rect.y = 44; // Andienpunkt außer Reichweite des Rundkurses
    runner.handle({ type: 'init', scenario: s });
    runner.handle({ type: 'runToEnd' });
    expect(msgs.some((m) => m.type === 'error' && /nicht an das Wegenetz/.test(m.message))).toBe(
      true,
    );
  });
});
