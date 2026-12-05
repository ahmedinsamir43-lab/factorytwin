import type { Dist } from '../../../src/domain/schema/dist';
import { sample } from '../../../src/sim/core/distributions';
import type { RngStreams } from '../../../src/sim/core/rng';
import type { ScheduledEvent } from '../../../src/sim/core/event-queue';
import { Simulator } from '../../../src/sim/core/simulator';
import { StateTimer, StatsRegistry, Tally, TimeWeighted } from '../../../src/sim/core/stats';

/**
 * Einstationen-Bediensystem G/G/1 (FIFO, unbegrenzter Warteraum) auf Basis der Kernbausteine
 * Simulator, RngStreams, sample() und Statistikobjekte. Dient als Referenzmodell für die
 * Validierung (M/M/1, D/D/1, Little's Law, Reproduzierbarkeit, Kausalität).
 *
 * Jedes Ereignis trägt den Zeitpunkt seines Auslösers (`causeTime`), damit die Kausalität
 * (Folgeereignis-Zeit ≥ Auslösezeit) beim Verarbeiten geprüft werden kann.
 */
export type Gg1EventKind = 'arrival' | 'departure' | 'warmUpEnd';

export interface Gg1Event {
  readonly kind: Gg1EventKind;
  readonly causeTime: number;
}

export interface Gg1Params {
  readonly interarrival: Dist;
  readonly service: Dist;
  /** Länge der verworfenen Einschwingphase. */
  readonly warmUp: number;
  /** Länge des Beobachtungszeitraums nach der Einschwingphase. */
  readonly runLength: number;
  /**
   * Leerlaufmodus: Nach warmUp + runLength werden keine Ankünfte mehr erzeugt, und das System
   * läuft leer (run() bis zur leeren Ereignisliste). Der Beobachtungszeitraum endet dann mit
   * der letzten Abfertigung.
   */
  readonly drain?: boolean;
}

export interface Gg1Result {
  /** Auslastung der Station (Anteil Zustand busy). */
  readonly rho: number;
  /** Zeitgewichtete mittlere Anzahl im System. */
  readonly L: number;
  /** Zeitgewichtete mittlere Warteschlangenlänge (ohne Kunde in Bedienung). */
  readonly Lq: number;
  /** Mittlere Verweilzeit der im Beobachtungszeitraum abgefertigten Kunden. */
  readonly W: number;
  /** Mittlere Wartezeit der im Beobachtungszeitraum in Bedienung gegangenen Kunden. */
  readonly Wq: number;
  /** Mittlere Bedienzeit der im Beobachtungszeitraum begonnenen Bedienungen. */
  readonly S: number;
  /** Geschätzte Ankunftsrate (Ankünfte im Beobachtungszeitraum / Dauer). */
  readonly lambdaHat: number;
  /** Ausbringung (Abfertigungen im Beobachtungszeitraum / Dauer). */
  readonly throughput: number;
  /** Anzahl im System am Ende. */
  readonly finalInSystem: number;
  readonly arrivals: number;
  readonly departures: number;
  /** Dauer des Beobachtungszeitraums. */
  readonly duration: number;
  /** Ereignisprotokoll-Hash als Zahl (für runReplications). */
  readonly hash: number;
  readonly eventCount: number;
}

export type Gg1Observer = (event: ScheduledEvent<Gg1Event>, sim: Simulator<Gg1Event>) => void;

export function simulateGg1(
  streams: RngStreams,
  params: Gg1Params,
  observer?: Gg1Observer,
): Gg1Result & { readonly logHash: string } {
  const sim = new Simulator<Gg1Event>({ describe: (e) => ({ type: e.kind, entityId: 'S1' }) });
  const stats = new StatsRegistry();
  const inSystem = stats.register(new TimeWeighted(0, 0));
  const inQueue = stats.register(new TimeWeighted(0, 0));
  const server = stats.register(new StateTimer<'idle' | 'busy'>(0, 'idle'));
  const sojourn = stats.register(new Tally());
  const wait = stats.register(new Tally());
  const serviceTimes = stats.register(new Tally());
  const arrivalRng = streams.stream('arrivals');
  const serviceRng = streams.stream('service');
  const closeTime = params.warmUp + params.runLength;

  /** Ankunftszeiten der Kunden im System; Index 0 ist in Bedienung. */
  const fifo: number[] = [];
  let arrivals = 0;
  let departures = 0;

  const startService = (s: Simulator<Gg1Event>): void => {
    const tIn = fifo[0];
    if (tIn === undefined) throw new Error('Bedienstart ohne Kunde');
    wait.add(s.now - tIn);
    const d = sample(params.service, serviceRng);
    serviceTimes.add(d);
    server.set(s.now, 'busy');
    s.schedule(d, { kind: 'departure', causeTime: s.now });
  };

  sim.setHandler((ev, s) => {
    observer?.(ev, s);
    switch (ev.payload.kind) {
      case 'arrival': {
        arrivals++;
        fifo.push(s.now);
        inSystem.add(s.now, 1);
        if (fifo.length === 1) startService(s);
        else inQueue.add(s.now, 1);
        const ia = sample(params.interarrival, arrivalRng);
        if (!params.drain || s.now + ia <= closeTime) {
          s.schedule(ia, { kind: 'arrival', causeTime: s.now });
        }
        break;
      }
      case 'departure': {
        const tIn = fifo.shift();
        if (tIn === undefined) throw new Error('Abgang ohne Kunde');
        departures++;
        sojourn.add(s.now - tIn);
        inSystem.add(s.now, -1);
        server.set(s.now, 'idle');
        if (fifo.length > 0) {
          inQueue.add(s.now, -1);
          startService(s);
        }
        break;
      }
      case 'warmUpEnd':
        stats.resetAll(s.now);
        arrivals = 0;
        departures = 0;
        break;
    }
  });

  sim.scheduleAt(0, { kind: 'arrival', causeTime: 0 });
  // Priorität −1: Rücksetzen vor gleichzeitigen Ankünften/Abgängen.
  if (params.warmUp > 0) sim.scheduleAt(params.warmUp, { kind: 'warmUpEnd', causeTime: 0 }, -1);
  if (params.drain) sim.run();
  else sim.run(closeTime);

  const end = sim.now;
  const duration = end - params.warmUp;
  const busy = server.durations(end).get('busy') ?? 0;
  return {
    rho: busy / duration,
    L: inSystem.mean(end),
    Lq: inQueue.mean(end),
    W: sojourn.mean,
    Wq: wait.mean,
    S: serviceTimes.mean,
    lambdaHat: arrivals / duration,
    throughput: departures / duration,
    finalInSystem: inSystem.current,
    arrivals,
    departures,
    duration,
    hash: Number.parseInt(sim.logHash, 16),
    eventCount: sim.eventCount,
    logHash: sim.logHash,
  };
}

/** Prüft |actual − expected| ≤ tol · |expected|; für expected = 0 wird Gleichheit verlangt. */
export function relErr(actual: number, expected: number): number {
  if (expected === 0) return Math.abs(actual);
  return Math.abs(actual - expected) / Math.abs(expected);
}

export const formatCi = (ci: { mean: number; low: number; high: number }, digits = 4): string =>
  `${ci.mean.toFixed(digits)} [${ci.low.toFixed(digits)}; ${ci.high.toFixed(digits)}]`;
