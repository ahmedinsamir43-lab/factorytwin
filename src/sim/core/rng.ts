/**
 * Pseudozufallszahlen: xoshiro128** (Blackman und Vigna 2021) mit Initialisierung über SplitMix32.
 * Reine 32-Bit-Ganzzahlarithmetik ⇒ in JavaScript exakt und plattformunabhängig (ADR-0004).
 */

const TWO_POW_26 = 67108864;
const TWO_POW_53 = 9007199254740992;

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/** SplitMix32: erzeugt aus einem 32-Bit-Zustand eine Folge gut durchmischter Wörter. */
export function splitMix32(state: number): () => number {
  let a = state | 0;
  return () => {
    a = (a + 0x9e3779b9) | 0;
    let t = a ^ (a >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
}

/** FNV-1a (32 Bit) über eine Zeichenkette, zur Ableitung von Strom-Seeds. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class Xoshiro128ss {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  /** Initialisiert direkt mit vier 32-Bit-Wörtern (nicht alle 0). */
  constructor(s0: number, s1: number, s2: number, s3: number) {
    if ((s0 | s1 | s2 | s3) === 0) throw new RangeError('Zustand darf nicht vollständig 0 sein.');
    this.s0 = s0 >>> 0;
    this.s1 = s1 >>> 0;
    this.s2 = s2 >>> 0;
    this.s3 = s3 >>> 0;
  }

  static fromSeed(seed: number): Xoshiro128ss {
    const next = splitMix32(seed);
    return new Xoshiro128ss(next(), next(), next(), next() || 1);
  }

  /** Nächstes 32-Bit-Wort ohne Vorzeichen. */
  nextUint32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  /** Gleichverteilt in [0, 1) mit 53 Bit Auflösung. */
  nextFloat(): number {
    const hi = this.nextUint32() >>> 5;
    const lo = this.nextUint32() >>> 6;
    return (hi * TWO_POW_26 + lo) / TWO_POW_53;
  }

  /** Gleichverteilt im offenen Intervall (0, 1); geeignet für Inversionsverfahren. */
  nextOpen01(): number {
    const hi = this.nextUint32() >>> 5;
    const lo = this.nextUint32() >>> 6;
    return (hi * TWO_POW_26 + lo + 0.5) / TWO_POW_53;
  }
}

/**
 * Verwaltung unabhängiger Zufallszahlenströme: je stochastischer Quelle ein eigener Strom,
 * abgeleitet aus (Basis-Seed, Replikation, Quellen-ID). Die Reihenfolge der Anlage spielt
 * keine Rolle; das ist Voraussetzung für gemeinsame Zufallszahlen (CRN) im Variantenvergleich.
 */
export class RngStreams {
  private readonly streams = new Map<string, Xoshiro128ss>();

  constructor(
    readonly baseSeed: number,
    readonly replication = 0,
  ) {
    if (!Number.isInteger(baseSeed)) throw new RangeError(`Seed muss ganzzahlig sein: ${baseSeed}`);
    if (!Number.isInteger(replication) || replication < 0) {
      throw new RangeError(`Replikation muss eine ganze Zahl ≥ 0 sein: ${replication}`);
    }
  }

  stream(sourceId: string): Xoshiro128ss {
    let rng = this.streams.get(sourceId);
    if (!rng) {
      const seed = hashString(`${String(this.baseSeed)}|${String(this.replication)}|${sourceId}`);
      rng = Xoshiro128ss.fromSeed(seed);
      this.streams.set(sourceId, rng);
    }
    return rng;
  }
}
