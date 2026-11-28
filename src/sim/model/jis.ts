import type { JisPolicy } from '../../domain/schema/scenario';
import { sample } from '../core/distributions';
import type { Xoshiro128ss } from '../core/rng';
import type { Simulator } from '../core/simulator';
import type { ModelEvent } from './events';

/** Sequenzgestell mit Positionen in Verbaureihenfolge (Sachnummer je Position). */
export interface JisRack {
  readonly id: number;
  readonly positions: string[];
}

/**
 * Just-in-Sequence-Versorgung einer Teilefamilie (US-208, A-47).
 *
 * - Jede in die Perlenkette eingesteuerte Einheit erzeugt einen Abruf ihrer Variante.
 * - Der Lieferant füllt die Abrufe in Gestelle mit `slotsPerCarrier` Positionen. Beim Füllen wird
 *   je Position mit `swapProbability` mit der Nachbarposition vertauscht (Sequenzfehler).
 * - Ein volles Gestell erreicht das Dock nach `supplierTransitS` (Ereignis `jisArrival`).
 * - Am Verbauort entnimmt die Station die nächste Position; leere Gestelle warten auf Rücktransport.
 */
export class JisSupply {
  private filling: string[] = [];
  private nextRackId = 0;
  /** Gestelle unterwegs bzw. in der WE-Zone, nach ID. */
  readonly inTransit = new Map<number, JisRack>();
  /** Gestelle am Verbauort, nach Sequenznummer (ID) sortiert; das erste kann angebrochen sein. */
  readonly atLine: JisRack[] = [];
  private ptr = 0;
  /** Sequenznummer des Gestells, aus dem als Nächstes entnommen wird. */
  private nextToUse = 0;
  emptyRacks = 0;
  // Kennzahlen (Auswertungszeitraum)
  racksDelivered = 0;
  sequenceErrors = 0;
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
  seed(partNos: readonly string[], taktS: number, atLineRacks = 2): void {
    const n = this.policy.slotsPerCarrier;
    const full = Math.floor(partNos.length / n) * n;
    for (let i = 0, j = 0; i < full; i += n, j++) {
      const rack: JisRack = { id: this.nextRackId++, positions: partNos.slice(i, i + n) };
      if (j < atLineRacks) {
        this.atLine.push(rack);
        continue;
      }
      this.inTransit.set(rack.id, rack);
      this.sim.scheduleAt(this.afterOperating(0, (j - atLineRacks) * n * taktS), {
        k: 'jisArrival',
        supply: this.index,
        rack: rack.id,
      });
    }
    this.filling = partNos.slice(full);
  }

  /** Abruf einer Position bei Sequenzfreigabe der Einheit. */
  callOff(partNo: string): void {
    this.filling.push(partNo);
    if (this.filling.length < this.policy.slotsPerCarrier) return;
    const positions = this.filling;
    this.filling = [];
    for (let i = 0; i + 1 < positions.length; i++) {
      if (this.rng.nextFloat() < this.policy.swapProbability) {
        const a = positions[i];
        const b = positions[i + 1];
        if (a !== undefined && b !== undefined) {
          positions[i] = b;
          positions[i + 1] = a;
        }
      }
    }
    const rack: JisRack = { id: this.nextRackId++, positions };
    this.inTransit.set(rack.id, rack);
    const transit = Math.max(0, sample(this.policy.supplierTransitS, this.rng));
    this.sim.scheduleAt(this.afterOperating(this.sim.now, transit), {
      k: 'jisArrival',
      supply: this.index,
      rack: rack.id,
    });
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

  /**
   * Sachnummer der nächsten Position oder `undefined`, wenn das Gestell mit der nächsten
   * Sequenznummer nicht bereitsteht (fehlende Sequenzposition).
   */
  peek(): string | undefined {
    const rack = this.atLine[0];
    if (rack?.id !== this.nextToUse) return undefined;
    return rack.positions[this.ptr];
  }

  /** Entnahme der nächsten Position; ein leeres Gestell wartet auf den Rücktransport. */
  take(): void {
    const rack = this.atLine[0];
    if (rack?.id !== this.nextToUse) return;
    this.ptr++;
    if (this.ptr >= rack.positions.length) {
      this.atLine.shift();
      this.ptr = 0;
      this.nextToUse++;
      this.emptyRacks++;
    }
  }

  /** Notversorgung eines Fehlteils: Zeit bis zum Eintreffen des richtigen Teils. */
  emergencyDelay(): number {
    return Math.max(0, sample(this.policy.emergencyS, this.rng));
  }

  /** Volle Positionen am Verbauort. */
  get positionsAtLine(): number {
    let n = -this.ptr;
    for (const r of this.atLine) n += r.positions.length;
    return n;
  }

  resetStats(): void {
    this.racksDelivered = 0;
    this.sequenceErrors = 0;
    this.missingPositionEvents = 0;
    this.emergencyDeliveries = 0;
  }
}
