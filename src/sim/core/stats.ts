/**
 * Statistikobjekte des Simulationskerns (docs/architektur.md, Abschn. 6.4).
 * Alle Objekte lassen sich zum Ende der Einschwingphase zurücksetzen (`Resettable`).
 */

export interface Resettable {
  /** Verwirft gesammelte Beobachtungen; `time` ist der Rücksetzzeitpunkt. */
  reset(time: number): void;
}

/** Beobachtungsbasierte Statistik (z. B. Durchlaufzeit) mit Mittelwert/Varianz nach Welford (1962). */
export class Tally implements Resettable {
  private n = 0;
  private m = 0;
  private s = 0;
  private lo = Number.POSITIVE_INFINITY;
  private hi = Number.NEGATIVE_INFINITY;

  add(x: number): void {
    if (!Number.isFinite(x)) throw new RangeError(`Beobachtung muss endlich sein: ${x}`);
    this.n++;
    const delta = x - this.m;
    this.m += delta / this.n;
    this.s += delta * (x - this.m);
    if (x < this.lo) this.lo = x;
    if (x > this.hi) this.hi = x;
  }

  get count(): number {
    return this.n;
  }
  /** Mittelwert; `NaN` ohne Beobachtung. */
  get mean(): number {
    return this.n > 0 ? this.m : Number.NaN;
  }
  /** Stichprobenvarianz (Divisor n − 1); `NaN` bei weniger als zwei Beobachtungen. */
  get variance(): number {
    return this.n > 1 ? this.s / (this.n - 1) : Number.NaN;
  }
  get sd(): number {
    return Math.sqrt(this.variance);
  }
  get min(): number {
    return this.n > 0 ? this.lo : Number.NaN;
  }
  get max(): number {
    return this.n > 0 ? this.hi : Number.NaN;
  }

  reset(): void {
    this.n = 0;
    this.m = 0;
    this.s = 0;
    this.lo = Number.POSITIVE_INFINITY;
    this.hi = Number.NEGATIVE_INFINITY;
  }
}

/** Zeitgewichtete Statistik einer stückweise konstanten Größe (z. B. Bestand, WIP). */
export class TimeWeighted implements Resettable {
  private value: number;
  private lastTime: number;
  private startTime: number;
  private area = 0;
  private lo: number;
  private hi: number;

  constructor(time: number, initialValue = 0) {
    this.value = initialValue;
    this.lastTime = time;
    this.startTime = time;
    this.lo = initialValue;
    this.hi = initialValue;
  }

  get current(): number {
    return this.value;
  }

  /** Setzt die Größe zum Zeitpunkt `time` auf `value`. */
  update(time: number, value: number): void {
    if (time < this.lastTime) {
      throw new RangeError(`Zeitpunkt t=${time} liegt vor der letzten Änderung t=${this.lastTime}`);
    }
    this.area += this.value * (time - this.lastTime);
    this.lastTime = time;
    this.value = value;
    if (value < this.lo) this.lo = value;
    if (value > this.hi) this.hi = value;
  }

  /** Ändert die Größe um `delta` zum Zeitpunkt `time`. */
  add(time: number, delta: number): void {
    this.update(time, this.value + delta);
  }

  /** Integral ∫ x(t) dt von Beobachtungsbeginn bis `time`. */
  integral(time: number): number {
    if (time < this.lastTime)
      throw new RangeError(`Zeitpunkt t=${time} liegt vor t=${this.lastTime}`);
    return this.area + this.value * (time - this.lastTime);
  }

  /** Zeitgewichteter Mittelwert bis `time`; bei Beobachtungsdauer 0 der aktuelle Wert. */
  mean(time: number): number {
    const duration = time - this.startTime;
    return duration > 0 ? this.integral(time) / duration : this.value;
  }

  get min(): number {
    return this.lo;
  }
  get max(): number {
    return this.hi;
  }

  /** Startet die Beobachtung bei `time` neu; der aktuelle Wert bleibt erhalten. */
  reset(time: number): void {
    if (time < this.lastTime)
      throw new RangeError(`Zeitpunkt t=${time} liegt vor t=${this.lastTime}`);
    this.area = 0;
    this.lastTime = time;
    this.startTime = time;
    this.lo = this.value;
    this.hi = this.value;
  }
}

/** Erfasst die Verweildauer einer Ressource je Zustand (z. B. working, missingPart, down). */
export class StateTimer<S extends string> implements Resettable {
  private state: S;
  private since: number;
  private readonly totals = new Map<S, number>();

  constructor(time: number, initialState: S) {
    this.state = initialState;
    this.since = time;
  }

  get current(): S {
    return this.state;
  }

  set(time: number, state: S): void {
    if (time < this.since) throw new RangeError(`Zeitpunkt t=${time} liegt vor t=${this.since}`);
    this.accumulate(time);
    this.state = state;
  }

  /** Dauer je Zustand bis `time` in s. */
  durations(time: number): Map<S, number> {
    if (time < this.since) throw new RangeError(`Zeitpunkt t=${time} liegt vor t=${this.since}`);
    const out = new Map(this.totals);
    out.set(this.state, (out.get(this.state) ?? 0) + (time - this.since));
    return out;
  }

  reset(time: number): void {
    if (time < this.since) throw new RangeError(`Zeitpunkt t=${time} liegt vor t=${this.since}`);
    this.totals.clear();
    this.since = time;
  }

  private accumulate(time: number): void {
    this.totals.set(this.state, (this.totals.get(this.state) ?? 0) + (time - this.since));
    this.since = time;
  }
}

/** Sammelt alle rücksetzbaren Statistiken eines Modells für das Ende der Einschwingphase. */
export class StatsRegistry {
  private readonly items: Resettable[] = [];

  register<T extends Resettable>(item: T): T {
    this.items.push(item);
    return item;
  }

  resetAll(time: number): void {
    for (const item of this.items) item.reset(time);
  }
}
