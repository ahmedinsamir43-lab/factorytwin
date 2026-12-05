/**
 * Bestand je Sachnummer an einem Verbauort (Linienregal oder GLT-Bereitstellfläche).
 * Geführt werden volle Ladungsträger, der angebrochene Ladungsträger (Reststück) und Leergut.
 * Alle Mengen in Stück bzw. Ladungsträgern; jede Bewegung wird gezählt (Erhaltungsprüfung).
 */
export interface SlotState {
  readonly partNo: string;
  readonly qtyPerContainer: number;
  readonly maxFullLT: number;
  readonly unlimited: boolean;
  fullLT: number;
  /** Reststück im angebrochenen Ladungsträger (0 = kein angebrochener Ladungsträger). */
  openPcs: number;
  emptyLT: number;
  /** Kumulierte Zugänge (Stück) und Entnahmen (Stück) seit Simulationsbeginn. */
  receivedPcs: number;
  consumedPcs: number;
  readonly initialPcs: number;
}

export type ContainerEvent = { kind: 'opened' | 'emptied'; partNo: string };

export function createSlot(
  partNo: string,
  qtyPerContainer: number,
  maxFullLT: number,
  initialFullLT: number,
  unlimited: boolean,
): SlotState {
  return {
    partNo,
    qtyPerContainer,
    maxFullLT,
    unlimited,
    fullLT: initialFullLT,
    openPcs: 0,
    emptyLT: 0,
    receivedPcs: 0,
    consumedPcs: 0,
    initialPcs: initialFullLT * qtyPerContainer,
  };
}

/** Verfügbare Stückzahl am Verbauort. */
export function availablePcs(slot: SlotState): number {
  return slot.unlimited
    ? Number.POSITIVE_INFINITY
    : slot.openPcs + slot.fullLT * slot.qtyPerContainer;
}

/**
 * Entnimmt `qty` Stück. Angebrochene Ladungsträger werden zuerst geleert; volle Ladungsträger werden
 * bei Bedarf angebrochen. Liefert die dabei auftretenden Ladungsträgerereignisse in Reihenfolge.
 * Voraussetzung: availablePcs(slot) ≥ qty.
 */
export function consume(slot: SlotState, qty: number): ContainerEvent[] {
  if (qty > availablePcs(slot))
    throw new RangeError(`Fehlteil ${slot.partNo}: Entnahme ${qty} > Bestand`);
  slot.consumedPcs += qty;
  if (slot.unlimited) {
    // Unbegrenzte Verfügbarkeit (Annahme): Zugang aus der Systemgrenze in Höhe der Entnahme buchen.
    slot.receivedPcs += qty;
    return [];
  }
  const events: ContainerEvent[] = [];
  let need = qty;
  while (need > 0) {
    if (slot.openPcs === 0) {
      slot.fullLT -= 1;
      slot.openPcs = slot.qtyPerContainer;
      events.push({ kind: 'opened', partNo: slot.partNo });
    }
    const take = Math.min(need, slot.openPcs);
    slot.openPcs -= take;
    need -= take;
    if (slot.openPcs === 0) {
      slot.emptyLT += 1;
      events.push({ kind: 'emptied', partNo: slot.partNo });
    }
  }
  return events;
}

/** Anlieferung voller Ladungsträger. */
export function receiveFull(slot: SlotState, containers: number): void {
  if (slot.unlimited) return;
  slot.fullLT += containers;
  slot.receivedPcs += containers * slot.qtyPerContainer;
}

/** Abholung von Leergut; liefert die tatsächlich abgeholte Anzahl. */
export function takeEmpties(slot: SlotState, max: number): number {
  const n = Math.min(max, slot.emptyLT);
  slot.emptyLT -= n;
  return n;
}

/** Aktueller Bestand in Stück (für die Erhaltungsprüfung). */
export function onHandPcs(slot: SlotState): number {
  return slot.openPcs + slot.fullLT * slot.qtyPerContainer;
}

/**
 * Entnimmt bis zu `n` volle Ladungsträger (Auslagerung, Kommissionierung, Abholung).
 * Der Abgang zählt als Verbrauch des Platzes (Erhaltungsprüfung). Liefert die entnommene Anzahl.
 */
export function dispatchFull(slot: SlotState, n: number): number {
  if (slot.unlimited) {
    slot.consumedPcs += n * slot.qtyPerContainer;
    slot.receivedPcs += n * slot.qtyPerContainer;
    return n;
  }
  const k = Math.min(n, slot.fullLT);
  slot.fullLT -= k;
  slot.consumedPcs += k * slot.qtyPerContainer;
  return k;
}

/** Bucht leere Ladungsträger am Platz zu (z. B. Leergutplatz). */
export function receiveEmpties(slot: SlotState, n: number): void {
  slot.emptyLT += n;
}
