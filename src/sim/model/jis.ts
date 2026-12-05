import type { JisPolicy } from '../../domain/schema/scenario';
import { sample } from '../core/distributions';
import type { Xoshiro128ss } from '../core/rng';
import type { Simulator } from '../core/simulator';
import type { ModelEvent } from './events';

/** Gestellposition: gekennzeichnet mit der Einheit (Sequenznummer), für die sie bestimmt ist. */
export interface JisPosition {
  readonly unitId: number;
  readonly partNo: string;
}

/** Sequenzgestell mit Positionen in Verbaureihenfolge. */
export interface JisRack {
  readonly id: number;
  readonly positions: JisPosition[];
}

/** Ergebnis der Entnahme für eine Einheit. */
export type JisTake =
  | { readonly kind: 'ok'; readonly extraS: number }
  | { readonly kind: 'missingPosition' }
  | { readonly kind: 'wrongPart' };

/**
 * Just-in-Sequence-Versorgung einer Teilefamilie (US-208, A-47).
 *
 * - Jede in die Perlenkette eingesteuerte Einheit erzeugt einen Abruf ihrer Variante.
 * - Der Lieferant füllt die Abrufe in Gestelle mit `slotsPerCarrier` Positionen. Jede Position ist
 *   mit der Einheit gekennzeichnet. Beim Füllen wird je Position mit `swapProbability` mit der
 *   Nachbarposition vertauscht (Sequenzfehler) und mit `wrongPartProbability` eine falsche Variante
 *   eingelegt (Falschteil).
 * - Volle Gestelle erreichen das Dock nach `supplierTransitS` Betriebszeit, in Abrufreihenfolge (FIFO).
 * - Am Verbauort entnimmt die Station die Position ihrer Einheit. Liegt sie im angebrochenen Gestell
 *   weiter hinten (Vertauschung), korrigiert die Werkerin die Sequenz: Die übersprungenen Positionen
 *   werden für die Folgeeinheiten zurückgelegt, die Korrektur kostet `correctionS`. Ein Falschteil
 *   löst eine Notversorgung aus.
 */
export class JisSupply {
  private filling: JisPosition[] = [];
  private nextRackId = 0;
  private lastArrival = 0;
  /** Gestelle unterwegs bzw. in der WE-Zone, nach ID. */
  readonly inTransit = new Map<number, JisRack>();
  /** Gestelle am Verbauort, nach Sequenznummer (ID) sortiert; das erste kann angebrochen sein. */
  readonly atLine: JisRack[] = [];
  private ptr = 0;
  /** Sequenznummer des Gestells, aus dem als Nächstes entnommen wird. */
  private nextToUse = 0;
  /** Bei einer Sequenzkorrektur zurückgelegte Positionen für Folgeeinheiten. */
  readonly spares: JisPosition[] = [];
  emptyRacks = 0;
  // Kennzahlen (Auswertungszeitraum)
  racksDelivered = 0;
  sequenceErrors = 0;
  corrections = 0;
  wrongParts = 0;
  missingPositionEvents = 0;
  emergencyDeliveries = 0;

  constructor(
    readonly policy: JisPolicy,
    readonly index: number,
    private readonly sim: Simulator<ModelEvent>,
    private readonly rng: Xoshiro128ss,
    /** Zeitpunkt nach Ablauf einer Dauer in Betriebszeit (Lieferant im Kalender des Werks, A-47). */
    private readonly afterOperating: (start: number, durationS: number) => number = (a, d) => a + d,
  ) {}

  /**
   * Anfangszustand der Perlenkette: Die ersten `atLineRacks` Gestelle stehen am Verbauort, die übrigen
   * vollen Gestelle treffen eingeschwungen ein, jeweils `atLineRacks` Gestelle vor ihrem Verbau
   * (Verbau von Einheit u ≈ u · Takt); unvollständige Positionen füllt der nächste Abruf auf.
   */
  seed(positions: readonly JisPosition[], taktS: number, atLineRacks = 2): void {
    const n = this.policy.slotsPerCarrier;
    const full = Math.floor(positions.length / n) * n;
    for (let i = 0, j = 0; i < full; i += n, j++) {
      const rack: JisRack = { id: this.nextRackId++, positions: positions.slice(i, i + n) };
      if (j < atLineRacks) {
        this.atLine.push(rack);
        continue;
      }
      this.inTransit.set(rack.id, rack);
      const at = this.afterOperating(0, (j - atLineRacks) * n * taktS);
      this.lastArrival = Math.max(this.lastArrival, at);
      this.sim.scheduleAt(at, { k: 'jisArrival', supply: this.index, rack: rack.id });
    }
    this.filling = positions.slice(full);
  }

  /** Abruf einer Position bei Sequenzfreigabe der Einheit. */
  callOff(partNo: string, unitId: number): void {
    const wrongP = this.policy.wrongPartProbability ?? 0;
    let pn = partNo;
    if (wrongP > 0 && this.rng.nextFloat() < wrongP && this.policy.partNos.length > 1) {
      const i = this.policy.partNos.indexOf(partNo);
      pn = this.policy.partNos[(i + 1) % this.policy.partNos.length] ?? partNo;
    }
    this.filling.push({ unitId, partNo: pn });
    if (this.filling.length < this.policy.slotsPerCarrier) return;
    const positions = this.filling;
    this.filling = [];
    for (let i = 0; i + 1 < positions.length; i++) {
      if (this.rng.nextFloat() < this.policy.swapProbability) {
        const a = positions[i];
        const b = positions[i + 1];
        if (a && b) {
          positions[i] = b;
          positions[i + 1] = a;
        }
      }
    }
    const rack: JisRack = { id: this.nextRackId++, positions };
    this.inTransit.set(rack.id, rack);
    const transit = Math.max(0, sample(this.policy.supplierTransitS, this.rng));
    // Anlieferung in Abrufreihenfolge: kein Gestell überholt seinen Vorgänger (Sammeltransport, FIFO).
    const at = Math.max(this.afterOperating(this.sim.now, transit), this.lastArrival);
    this.lastArrival = at;
    this.sim.scheduleAt(at, { k: 'jisArrival', supply: this.index, rack: rack.id });
  }

  /** Gestell am Verbauort bereitgestellt. */
  delivered(rackId: number): void {
    const rack = this.inTransit.get(rackId);
    if (!rack) return;
    this.inTransit.delete(rackId);
    // Bereitstellung nach Sequenznummer, unabhängig von der Ankunftsreihenfolge (A-47).
    const i = this.atLine.findIndex((r) => r.id > rack.id);
    if (i < 0) this.atLine.push(rack);
    else this.atLine.splice(i, 0, rack);
    this.racksDelivered++;
  }

  /** Das angebrochene Gestell, sofern es das nächste in der Sequenz ist. */
  private current(): JisRack | undefined {
    const rack = this.atLine[0];
    return rack?.id === this.nextToUse ? rack : undefined;
  }

  /** Nächste Position oder `undefined`, wenn das nächste Gestell nicht bereitsteht. */
  peek(): JisPosition | undefined {
    return this.current()?.positions[this.ptr];
  }

  private advance(): void {
    const rack = this.current();
    if (!rack) return;
    this.ptr++;
    if (this.ptr >= rack.positions.length) {
      this.atLine.shift();
      this.ptr = 0;
      this.nextToUse++;
      this.emptyRacks++;
    }
  }

  /**
   * Entnahme der Position für Einheit `unitId` mit Sachnummer `need`: zuerst aus den zurückgelegten
   * Positionen, dann aus dem angebrochenen Gestell; bei Vertauschung mit Sequenzkorrektur.
   */
  take(unitId: number, need: string): JisTake {
    const si = this.spares.findIndex((p) => p.unitId === unitId);
    if (si >= 0) {
      const p = this.spares.splice(si, 1)[0];
      return p?.partNo === need ? { kind: 'ok', extraS: 0 } : this.wrong();
    }
    const rack = this.current();
    if (!rack) return { kind: 'missingPosition' };
    const off = rack.positions.slice(this.ptr).findIndex((p) => p.unitId === unitId);
    if (off < 0) return { kind: 'missingPosition' };
    let extraS = 0;
    if (off > 0) {
      // Sequenzkorrektur: übersprungene Positionen für die Folgeeinheiten zurücklegen.
      this.sequenceErrors++;
      this.corrections++;
      for (let i = 0; i < off; i++) {
        const p = this.peek();
        if (p) this.spares.push(p);
        this.advance();
      }
      extraS = Math.max(
        0,
        sample(
          this.policy.correctionS ?? { kind: 'triangular', min: 30, mode: 60, max: 120 },
          this.rng,
        ),
      );
    }
    const p = this.peek();
    this.advance();
    return p?.partNo === need ? { kind: 'ok', extraS } : this.wrong();
  }

  private wrong(): JisTake {
    this.wrongParts++;
    this.emergencyDeliveries++;
    return { kind: 'wrongPart' };
  }

  /** Notversorgung eines Falschteils: Zeit bis zum Eintreffen des richtigen Teils. */
  emergencyDelay(): number {
    return Math.max(0, sample(this.policy.emergencyS, this.rng));
  }

  /** Volle Positionen am Verbauort einschließlich zurückgelegter Positionen. */
  get positionsAtLine(): number {
    let n = -this.ptr + this.spares.length;
    for (const r of this.atLine) n += r.positions.length;
    return n;
  }

  /** Gestelle am Verbauort, voll bzw. angebrochen und leer (Platzbedarf). */
  get racksAtLine(): number {
    return this.atLine.length + this.emptyRacks;
  }

  resetStats(): void {
    this.racksDelivered = 0;
    this.sequenceErrors = 0;
    this.corrections = 0;
    this.wrongParts = 0;
    this.missingPositionEvents = 0;
    this.emergencyDeliveries = 0;
  }
}
