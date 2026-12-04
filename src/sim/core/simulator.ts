import { EventLogHash } from './event-log-hash';
import { EventQueue, type EventHandle, type ScheduledEvent } from './event-queue';

/** Beschreibung eines Ereignisses für das Protokoll (Typ und betroffene Entität). */
export interface EventDescriptor {
  readonly type: string;
  readonly entityId: string;
}

export type EventHandler<E> = (event: ScheduledEvent<E>, sim: Simulator<E>) => void;

export interface SimulatorOptions<E> {
  readonly describe: (payload: E) => EventDescriptor;
  /** Startzeit der Simulationsuhr in s (Standard 0). */
  readonly startTime?: number;
}

export type RunOutcome = 'reachedTime' | 'queueEmpty' | 'eventBudget' | 'stopped';

/**
 * Ereignisorientierter Simulator mit Simulationsuhr (ADR-0003, ADR-0004).
 * Die Uhr springt von Ereignis zu Ereignis und ist monoton nicht fallend.
 */
export class Simulator<E> {
  private readonly queue = new EventQueue<E>();
  private readonly hash = new EventLogHash();
  private readonly describe: (payload: E) => EventDescriptor;
  private handler: EventHandler<E> | undefined;
  private clock: number;
  private processed = 0;
  private stopRequested = false;
  private advanceListener: ((to: number) => void) | undefined;

  constructor(options: SimulatorOptions<E>) {
    this.describe = options.describe;
    this.clock = options.startTime ?? 0;
  }

  /** Aktuelle Simulationszeit in s. */
  get now(): number {
    return this.clock;
  }

  /** Anzahl verarbeiteter Ereignisse. */
  get eventCount(): number {
    return this.processed;
  }

  /** Anzahl geplanter, nicht stornierter Ereignisse. */
  get pendingCount(): number {
    return this.queue.size;
  }

  /** Hash über das bisherige Ereignisprotokoll. */
  get logHash(): string {
    return this.hash.digest();
  }

  setHandler(handler: EventHandler<E>): void {
    this.handler = handler;
  }

  /**
   * Beobachter, der unmittelbar vor jedem Vorrücken der Uhr auf `to` aufgerufen wird; die Uhr
   * und der Modellzustand stehen dann noch auf dem alten Zeitpunkt, alle Ereignisse mit t ≤ now
   * sind verarbeitet. Dient der ereignisfreien Abtastung von Zeitreihen (US-301); der Beobachter
   * darf keine Ereignisse planen.
   */
  setAdvanceListener(listener: ((to: number) => void) | undefined): void {
    this.advanceListener = listener;
  }

  /** Plant ein Ereignis nach `delay` Sekunden relativ zur aktuellen Zeit. */
  schedule(delay: number, payload: E, priority = 0): EventHandle {
    if (!(delay >= 0)) throw new RangeError(`Verzögerung muss ≥ 0 sein: ${delay}`);
    return this.scheduleAt(this.clock + delay, payload, priority);
  }

  /** Plant ein Ereignis zum absoluten Zeitpunkt `time`. Zeitpunkte in der Vergangenheit sind unzulässig. */
  scheduleAt(time: number, payload: E, priority = 0): EventHandle {
    if (time < this.clock) {
      throw new RangeError(
        `Kausalitätsverletzung: Ereignis bei t=${time} vor aktueller Zeit t=${this.clock}`,
      );
    }
    return this.queue.push(time, priority, payload);
  }

  cancel(handle: EventHandle): boolean {
    return this.queue.cancel(handle);
  }

  isPending(handle: EventHandle): boolean {
    return this.queue.isPending(handle);
  }

  /** Beendet den laufenden `run`-Aufruf nach dem aktuellen Ereignis. */
  stop(): void {
    this.stopRequested = true;
  }

  /** Zeitpunkt des nächsten Ereignisses oder `undefined`. */
  nextEventTime(): number | undefined {
    return this.queue.peekTime();
  }

  /** Verarbeitet genau ein Ereignis. Liefert `false`, wenn keines geplant ist. */
  step(): boolean {
    this.assertHandler();
    const event = this.queue.pop();
    if (!event) return false;
    this.dispatch(event);
    return true;
  }

  /**
   * Verarbeitet alle Ereignisse mit Zeitpunkt ≤ `until`, höchstens `maxEvents`.
   * Ist `until` erreicht, steht die Uhr anschließend auf `until`.
   */
  run(until = Number.POSITIVE_INFINITY, maxEvents = Number.POSITIVE_INFINITY): RunOutcome {
    if (until < this.clock) throw new RangeError(`Zielzeit t=${until} liegt vor t=${this.clock}`);
    this.assertHandler();
    this.stopRequested = false;
    let budget = maxEvents;
    for (;;) {
      const next = this.queue.peekTime();
      if (next === undefined || next > until) {
        if (Number.isFinite(until)) {
          if (until > this.clock) this.advanceListener?.(until);
          this.clock = until;
        }
        return next === undefined && !Number.isFinite(until) ? 'queueEmpty' : 'reachedTime';
      }
      if (budget <= 0) return 'eventBudget';
      const event = this.queue.pop();
      if (!event) continue;
      this.dispatch(event);
      budget--;
      if (this.consumeStopRequest()) return 'stopped';
    }
  }

  private dispatch(event: ScheduledEvent<E>): void {
    if (event.time > this.clock) this.advanceListener?.(event.time);
    this.clock = event.time;
    this.processed++;
    const { type, entityId } = this.describe(event.payload);
    this.hash.add(event.time, type, entityId);
    (this.handler as EventHandler<E>)(event, this);
  }

  private consumeStopRequest(): boolean {
    const requested = this.stopRequested;
    this.stopRequested = false;
    return requested;
  }

  private assertHandler(): void {
    if (!this.handler) throw new Error('Kein Ereignishandler gesetzt.');
  }
}
