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

/** Art einer kalendergesteuerten Unterbrechung (US-206). */
export type PauseKind = 'break' | 'offShift';

export interface BreakdownHooks {
  /** Die Ressource wird angehalten (Störung oder Pause); die laufende Aufgabe ist bereits angehalten. */
  onSuspend?(): void;
  /** Die Ressource läuft wieder; die Aufgabe wird danach mit der Restdauer `restS` fortgesetzt. */
  onResume?(restS: number | undefined): void;
  /** Angezeigter Zustand hat sich geändert (Störung bzw. Pause begonnen oder beendet). */
  onStatus(): void;
}

/**
 * Unterbrechungsmodell einer Ressource: Störungen (US-205, A-07, Law 2015, Kap. 14.4) und
 * Pausen bzw. schichtfreie Zeit (US-206, A-08).
 *
 * - Die Zeit bis zum Ausfall wird in **Betriebszeit** gezählt: Die Ausfalluhr läuft nur, solange
 *   die Ressource arbeitet (`setOperating(true)`) und weder gestört noch pausiert ist.
 * - Störung und Pause halten die laufende Aufgabe an (preempt-resume): Deren Abschlussereignis
 *   wird storniert und nach Ende aller Haltegründe mit der Restdauer neu eingeplant. Eine während
 *   des Haltens begonnene Aufgabe startet erst danach.
 * - Eine Reparatur läuft in Kalenderzeit weiter, auch während einer Pause (Annahme A-41).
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
  /** Ende des laufenden Ausfalls; frühere Reparaturereignisse werden ignoriert (US-209). */
  private downUntil = 0;
  private downByFailure = false;
  /** Geplante Ausfälle (Störereignisse, US-209). */
  forced = 0;
  down = false;
  pause: PauseKind | undefined;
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

  /** Angehalten durch Störung oder Pause. */
  get held(): boolean {
    return this.down || this.pause !== undefined;
  }

  /** Angezeigter Zustand: Störung vor Pause vor fachlichem Zustand. */
  display<S extends string>(base: S): S | 'down' | PauseKind {
    return this.down ? 'down' : (this.pause ?? base);
  }

  private drawTtf(): number {
    return this.spec ? Math.max(0, sample(this.spec.mtbfS, this.rng)) : Number.POSITIVE_INFINITY;
  }

  /** Plant das Abschlussereignis der laufenden Aufgabe ein, damit Störung oder Pause es anhalten können. */
  task(delay: number, payload: ModelEvent): void {
    this.taskPayload = payload;
    if (this.held) {
      this.taskHandle = undefined;
      this.suspendedS = delay;
      return;
    }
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
    const run = this.wantOperating && !this.held;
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

  private suspendTask(): void {
    if (this.taskHandle && this.sim.cancel(this.taskHandle)) {
      this.suspendedS = Math.max(0, this.taskDue - this.sim.now);
    }
    this.taskHandle = undefined;
    this.hooks.onSuspend?.();
  }

  private resumeTask(): void {
    const rest = this.suspendedS;
    this.hooks.onResume?.(rest);
    this.suspendedS = undefined;
    if (rest !== undefined && this.taskPayload) this.task(rest, this.taskPayload);
  }

  /** Ereignis `breakdown`: Ausfall beginnt. */
  onBreakdown(): void {
    if (!this.spec || this.down) return;
    const now = this.sim.now;
    // Die Uhr ist abgelaufen; sie wird erst nach der Reparatur neu gestartet.
    this.runningSince = undefined;
    this.failHandle = undefined;
    const wasHeld = this.held;
    this.down = true;
    this.downByFailure = true;
    this.downSince = now;
    this.failures++;
    if (!wasHeld) this.suspendTask();
    this.hooks.onStatus();
    const mttr = Math.max(0, sample(this.spec.mttrS, this.rng));
    this.downUntil = now + mttr;
    this.sim.schedule(mttr, { k: 'repaired', res: this.resource });
  }

  /**
   * Geplanter Ausfall für `durationS` (Störereignis, US-209). Die Ausfalluhr der Betriebszeit wird
   * angehalten, nicht neu gezogen; ein bereits laufender Ausfall wird bei Bedarf verlängert.
   */
  forceDown(durationS: number): void {
    const now = this.sim.now;
    const until = now + Math.max(0, durationS);
    this.forced++;
    if (this.down) {
      if (until > this.downUntil) {
        this.downUntil = until;
        this.sim.scheduleAt(until, { k: 'repaired', res: this.resource });
      }
      return;
    }
    const wasHeld = this.held;
    this.down = true;
    this.downByFailure = false;
    this.downSince = now;
    if (!wasHeld) this.suspendTask();
    this.hooks.onStatus();
    this.sync();
    this.downUntil = until;
    this.sim.scheduleAt(until, { k: 'repaired', res: this.resource });
  }

  /** Ereignis `repaired`: Reparatur beendet, Aufgabe mit Restdauer fortsetzen (sofern keine Pause). */
  onRepaired(): void {
    if (!this.down || this.sim.now < this.downUntil - 1e-9) return;
    this.down = false;
    this.downS += this.sim.now - this.downSince;
    if (this.downByFailure) this.remainingS = this.drawTtf();
    this.downByFailure = false;
    this.hooks.onStatus();
    if (!this.held) this.resumeTask();
    this.sync();
  }

  /** Beginn bzw. Ende einer Pause oder schichtfreien Zeit (US-206). */
  setPause(kind: PauseKind | undefined): void {
    if (this.pause === kind) return;
    const wasHeld = this.held;
    this.pause = kind;
    const isHeld = this.down || kind !== undefined;
    if (!wasHeld && isHeld) this.suspendTask();
    this.hooks.onStatus();
    if (wasHeld && !isHeld) this.resumeTask();
    this.sync();
  }

  /** Restdauer der angehaltenen Aufgabe. */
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

/** Fahrzeug mit darstellbarer Bewegung, das durch Störung oder Pause angehalten werden kann. */
export interface MovingResource {
  motion: Motion | undefined;
  position: { x: number; y: number };
  frozenEnd: { x: number; y: number } | undefined;
}

/** Hält eine laufende Fahrbewegung an der aktuellen Position an. */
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

/** Zustände ohne Verfügbarkeit: Pause, schichtfreie Zeit, ohne Fahrer:in (US-206, US-211). */
const UNAVAILABLE = new Set<string>(['break', 'offShift', 'unstaffed']);

/** Belegte Zeit eines Fahrzeugs: alle Zustände außer Leerlauf und Nichtverfügbarkeit. */
export function vehicleBusy(d: ReadonlyMap<string, number>): number {
  let busy = 0;
  for (const [k, v] of d) if (k !== 'idle' && !UNAVAILABLE.has(k)) busy += v;
  return busy;
}

/** Auslastung bezogen auf die verfügbare Zeit (ohne Pause, schichtfreie Zeit, unbesetzt; A-11). */
export function vehicleUtilization(d: ReadonlyMap<string, number>): number {
  let avail = 0;
  for (const [k, v] of d) if (!UNAVAILABLE.has(k)) avail += v;
  return avail > 0 ? vehicleBusy(d) / avail : 0;
}
