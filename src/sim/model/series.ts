/**
 * Zeitreihen für das Dashboard (US-301): Bestände und Umlaufbestand werden auf einem festen
 * Zeitraster abgetastet. Die Abtastung erzeugt keine Ereignisse und verändert die Uhr nicht: Bevor
 * die Uhr über einen Rasterpunkt g vorrückt, sind alle Ereignisse mit t ≤ g verarbeitet, und der
 * Zustand gilt bis zum nächsten Ereignis (rechtsstetige Treppenfunktion). Ereignisprotokoll und
 * Kennzahlen bleiben dadurch unverändert (A-59).
 */
export interface TimeSeriesResult {
  /** Rasterweite in s. */
  readonly intervalS: number;
  /** Abtastzeitpunkte in s ab Kalenderbeginn, einschließlich Einschwingphase. */
  readonly t: readonly number[];
  /**
   * Werte je Reihe, Schlüssel `art:Objekt`: `wip:` Einheiten in der Linie, `slots:` volle
   * Ladungsträger an einem Bereitstell- oder Supermarktobjekt, `storage:` belegte Ladeeinheiten im
   * Lager, `empties:` Leergut-Ladungsträger am Leergutplatz, `done:` kumulierte Ausbringung einer
   * Linie ab Kalenderbeginn (einschließlich Einschwingphase, US-307).
   */
  readonly values: Readonly<Record<string, readonly number[]>>;
}

/** Höchstens ≈ 600 Punkte je Reihe, Rasterweite ganzzahlige Minuten, mindestens 60 s. */
export function seriesInterval(runLengthS: number): number {
  return Math.max(60, Math.ceil(runLengthS / 600 / 60) * 60);
}

export class SeriesRecorder {
  private readonly t: number[] = [];
  private readonly values = new Map<string, number[]>();
  private next = 0;

  constructor(
    readonly intervalS: number,
    private readonly read: () => Iterable<readonly [string, number]>,
  ) {}

  /** Uhr rückt auf `to` vor: alle Rasterpunkte g < to mit dem aktuellen Zustand belegen. */
  advanceTo(to: number): void {
    while (this.next < to) this.push(this.next);
  }

  /** Laufende: Rasterpunkte g ≤ now sowie den Endzeitpunkt selbst belegen. */
  finish(now: number): void {
    while (this.next <= now) this.push(this.next);
    if ((this.t[this.t.length - 1] ?? -1) < now) this.push(now);
  }

  private push(time: number): void {
    const n = this.t.length;
    this.t.push(time);
    for (const [key, v] of this.read()) {
      let arr = this.values.get(key);
      if (!arr) {
        arr = new Array<number>(n).fill(Number.NaN);
        this.values.set(key, arr);
      }
      arr.push(v);
    }
    for (const arr of this.values.values()) if (arr.length === n) arr.push(Number.NaN);
    if (time >= this.next) this.next = (Math.floor(time / this.intervalS) + 1) * this.intervalS;
  }

  result(): TimeSeriesResult {
    return {
      intervalS: this.intervalS,
      t: [...this.t],
      values: Object.fromEntries([...this.values].map(([k, v]) => [k, [...v]])),
    };
  }
}
