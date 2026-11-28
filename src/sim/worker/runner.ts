import { scenarioSchema } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from '../model/factory-model';
import { clampSpeed, type FromWorker, type RunStatus, type ToWorker } from './protocol';

/** Wanduhr und Zeitgeber, injiziert für Tests ohne Browser. */
export interface Clock {
  now(): number;
  setTimer(callback: () => void, ms: number): void;
}

/** Bildwiederholung der Snapshots (≈ 30 Hz). */
export const FRAME_MS = 33;
/** Höchstzahl Ereignisse je Zeitscheibe, damit der Worker ansprechbar bleibt. */
export const EVENT_BUDGET = 200_000;

/**
 * Laufsteuerung im Worker: koppelt die Simulationszeit an die Wanduhr
 * (t_ziel = t_sim + Zeitraffer · Δt_Wand) und versendet Snapshots.
 */
export class SimRunner {
  private model: FactoryModel | undefined;
  private status: RunStatus = 'ready';
  private speed = 1;
  private lastWall = 0;
  private ticking = false;

  constructor(
    private readonly post: (msg: FromWorker) => void,
    private readonly clock: Clock,
  ) {}

  handle(msg: ToWorker): void {
    try {
      this.dispatch(msg);
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(e: unknown): void {
    this.status = 'finished';
    this.post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }

  private dispatch(msg: ToWorker): void {
    switch (msg.type) {
      case 'init': {
        const parsed = scenarioSchema.safeParse(msg.scenario);
        if (!parsed.success) {
          this.post({
            type: 'error',
            message: 'Szenario ungültig',
            issues: parsed.error.issues.map((i) => ({
              path: i.path.map(String).join('.'),
              message: i.message,
            })),
          });
          return;
        }
        const scenario = parsed.data;
        try {
          this.model = new FactoryModel(
            scenario,
            new RngStreams(msg.seed ?? scenario.experiment.seed, msg.replication ?? 0),
          );
        } catch (e) {
          this.post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
          return;
        }
        this.status = 'ready';
        this.post({
          type: 'ready',
          endTime: this.model.endTime,
          warmUpS: scenario.experiment.warmUpS,
        });
        this.emitSnapshot(0);
        return;
      }
      case 'run':
        this.speed = clampSpeed(msg.speed);
        if (!this.model || this.status === 'finished') return;
        this.status = 'running';
        this.lastWall = this.clock.now();
        this.schedule();
        return;
      case 'setSpeed':
        this.speed = clampSpeed(msg.speed);
        return;
      case 'pause':
        if (this.status === 'running') this.status = 'paused';
        this.emitSnapshot(0);
        return;
      case 'step':
        if (!this.model || this.status === 'finished') return;
        this.status = 'paused';
        this.model.advance(Number.POSITIVE_INFINITY, 1);
        this.afterAdvance(0);
        return;
      case 'runToEnd':
        if (!this.model || this.status === 'finished') return;
        this.model.advance();
        this.afterAdvance(0);
        return;
    }
  }

  private schedule(): void {
    if (this.ticking) return;
    this.ticking = true;
    this.clock.setTimer(() => {
      this.ticking = false;
      try {
        this.tick();
      } catch (e) {
        this.fail(e);
      }
    }, FRAME_MS);
  }

  private tick(): void {
    const model = this.model;
    if (!model || this.status !== 'running') return;
    const wall = this.clock.now();
    const dtWall = Math.max(0, wall - this.lastWall) / 1000;
    this.lastWall = wall;
    const before = model.sim.now;
    model.advance(before + this.speed * dtWall, EVENT_BUDGET);
    const actual = dtWall > 0 ? (model.sim.now - before) / dtWall : 0;
    this.afterAdvance(actual);
    if (this.isRunning()) this.schedule();
  }

  /** Liest den Status neu ein (afterAdvance kann ihn auf 'finished' setzen). */
  private isRunning(): boolean {
    return this.status === 'running';
  }

  private afterAdvance(actualSpeed: number): void {
    const model = this.model;
    if (!model) return;
    if (model.finished) this.status = 'finished';
    this.emitSnapshot(actualSpeed);
    if (model.finished) this.post({ type: 'finished', result: model.results() });
  }

  private emitSnapshot(actualSpeed: number): void {
    if (!this.model) return;
    this.post({
      type: 'snapshot',
      snapshot: this.model.snapshot(),
      status: this.status,
      actualSpeed,
    });
  }
}
