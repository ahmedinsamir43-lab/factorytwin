import type { Dist } from '../../domain/schema/dist';
import { sample } from '../core/distributions';
import type { EventHandle } from '../core/event-queue';
import type { Xoshiro128ss } from '../core/rng';
import type { Simulator } from '../core/simulator';
import type { ModelEvent, Motion } from './events';

export interface FailureSpec {
  readonly mtbfS: Dist;
  readonly mttrS: Dist;
}

export interface BreakdownHooks {
  /** Ausfall beginnt; die laufende Aufgabe ist bereits angehalten. */
  onDown(): void;
  /** Reparatur beendet; die Aufgabe läuft anschließend mit ihrer Restdauer weiter. */
  onUp(): void;
}

/**
 * Störungsmodell einer Ressource (US-205, A-07, Law 2015, Kap. 14.4).
 *
 * - Die Zeit bis zum Ausfall wird in **Betriebszeit** gezählt: Die Ausfalluhr läuft nur, solange
 *   die Ressource arbeitet (`setOperating(true)`), z. B. eine Station in Bearbeitung oder ein
 *   Fahrzeug in Fahrt oder Lastwechsel. Warten, Leerlauf und Blockierung zählen nicht.
 * - Ein Ausfall unterbricht die laufende Aufgabe (preempt-resume): Deren Abschlussereignis wird
 *   storniert und nach der Reparatur mit der Restdauer neu eingeplant.
 * - Nach jeder Reparatur wird eine neue Zeit bis zum Ausfall gezogen. Damit ergibt sich die
 *   technische Verfügbarkeit bezogen auf die Betriebszeit zu A = MTBF / (MTBF + MTTR).
 */
export class Breakdown {
  private remainingS: number;
  private runningSince: number | undefined;
  private failHandle: EventHandle | undefined;
  private wantOperating = false;
  private taskHandle: EventHandle | undefined;
  private taskPayload: ModelEvent | undefined;
  private taskDue = 0;
  private suspendedS: number | undefined;
  private downSince = 0;
  down = false;
  failures = 0;
  downS = 0;

  constructor(
    private readonly sim: Simulator<ModelEvent>,
    private readonly spec: FailureSpec | undefined,
    private readonly rng: Xoshiro128ss,
    private readonly resource: string,
    private readonly hooks: BreakdownHooks,
  ) {
    this.remainingS = this.drawTtf();
  }

  get enabled(): boolean {
    return this.spec !== undefined;
  }

  private drawTtf(): number {
    return this.spec ? Math.max(0, sample(this.spec.mtbfS, this.rng)) : Number.POSITIVE_INFINITY;
  }

  /** Plant das Abschlussereignis der laufenden Aufgabe ein, damit ein Ausfall es anhalten kann. */
  task(delay: number, payload: ModelEvent): void {
    this.taskPayload = payload;
    this.taskDue = this.sim.now + delay;
    this.taskHandle = this.sim.schedule(delay, payload);
  }

  /** Schaltet die Ausfalluhr ein oder aus (Betriebszeit). */
  setOperating(on: boolean): void {
    this.wantOperating = on;
    this.sync();
  }

  private sync(): void {
    if (!this.spec) return;
    const run = this.wantOperating && !this.down;
    const now = this.sim.now;
    if (run && this.runningSince === undefined) {
      this.runningSince = now;
      this.failHandle = this.sim.schedule(this.remainingS, {
        k: 'breakdown',
        res: this.resource,
      });
    } else if (!run && this.runningSince !== undefined) {
      this.remainingS = Math.max(0, this.remainingS - (now - this.runningSince));
      this.runningSince = undefined;
      if (this.failHandle) this.sim.cancel(this.failHandle);
      this.failHandle = undefined;
    }
  }

  /** Ereignis `breakdown`: Ausfall beginnt. */
  onBreakdown(): void {
    if (!this.spec || this.down) return;
    const now = this.sim.now;
    this.runningSince = undefined;
    this.failHandle = undefined;
    this.down = true;
    this.downSince = now;
    this.failures++;
    if (this.taskHandle && this.sim.cancel(this.taskHandle)) {
      this.suspendedS = Math.max(0, this.taskDue - now);
    }
    this.taskHandle = undefined;
    this.hooks.onDown();
    this.sim.schedule(Math.max(0, sample(this.spec.mttrS, this.rng)), {
      k: 'repaired',
      res: this.resource,
    });
  }

  /** Ereignis `repaired`: Reparatur beendet, Aufgabe mit Restdauer fortsetzen. */
  onRepaired(): void {
    if (!this.down) return;
    const now = this.sim.now;
    this.down = false;
    this.downS += now - this.downSince;
    this.remainingS = this.drawTtf();
    this.hooks.onUp();
    const rest = this.suspendedS;
    this.suspendedS = undefined;
    if (rest !== undefined && this.taskPayload) this.task(rest, this.taskPayload);
    this.sync();
  }

  /** Restdauer der angehaltenen Aufgabe (für Darstellung der Fahrbewegung). */
  get suspendedTaskS(): number | undefined {
    return this.suspendedS;
  }

  /** Zurücksetzen der Zähler zum Ende der Einschwingphase; ein laufender Ausfall zählt ab dann. */
  resetStats(): void {
    this.failures = this.down ? 1 : 0;
    this.downS = 0;
    if (this.down) this.downSince = this.sim.now;
  }

  /** Ausfallzeit im Auswertungszeitraum einschließlich eines laufenden Ausfalls. */
  downTime(now: number): number {
    return this.downS + (this.down ? now - this.downSince : 0);
  }
}

/** Fahrzeug mit darstellbarer Bewegung, das durch eine Störung angehalten werden kann. */
export interface MovingResource {
  motion: Motion | undefined;
  position: { x: number; y: number };
  frozenEnd: { x: number; y: number } | undefined;
}

/** Hält eine laufende Fahrbewegung an der aktuellen Position an (Ausfall während der Fahrt). */
export function freezeMotion(v: MovingResource, now: number): void {
  const m = v.motion;
  if (m && m.t1 > m.t0) {
    const f = Math.min(1, Math.max(0, (now - m.t0) / (m.t1 - m.t0)));
    v.position = { x: m.x0 + f * (m.x1 - m.x0), y: m.y0 + f * (m.y1 - m.y0) };
    v.frozenEnd = { x: m.x1, y: m.y1 };
  }
  v.motion = undefined;
}

/** Setzt eine angehaltene Fahrbewegung mit der Restdauer fort. */
export function resumeMotion(v: MovingResource, now: number, restS: number | undefined): void {
  const end = v.frozenEnd;
  v.frozenEnd = undefined;
  if (!end || restS === undefined) return;
  v.motion = { x0: v.position.x, y0: v.position.y, x1: end.x, y1: end.y, t0: now, t1: now + restS };
  v.position = { ...end };
}
