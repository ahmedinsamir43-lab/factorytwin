/**
 * Prioritätswarteschlange für Ereignisse als binärer Min-Heap (ADR-0004).
 *
 * Ordnung: (time, priority, seq). `seq` ist ein monoton steigender Einfügezähler, sodass
 * gleichzeitige Ereignisse gleicher Priorität deterministisch in Einfügereihenfolge (FIFO)
 * abgearbeitet werden. Stornierung erfolgt verzögert: stornierte Einträge bleiben im Heap
 * und werden beim Entnehmen übersprungen.
 */

export interface ScheduledEvent<E> {
  readonly time: number;
  readonly priority: number;
  readonly seq: number;
  readonly payload: E;
}

/** Griff auf ein geplantes Ereignis, z. B. für die Stornierung. */
export interface EventHandle {
  readonly seq: number;
}

function precedes<E>(a: ScheduledEvent<E>, b: ScheduledEvent<E>): boolean {
  if (a.time !== b.time) return a.time < b.time;
  if (a.priority !== b.priority) return a.priority < b.priority;
  return a.seq < b.seq;
}

export class EventQueue<E> {
  private readonly heap: ScheduledEvent<E>[] = [];
  private readonly pending = new Set<number>();
  private nextSeq = 0;

  /** Anzahl geplanter, nicht stornierter Ereignisse. */
  get size(): number {
    return this.pending.size;
  }

  push(time: number, priority: number, payload: E): EventHandle {
    if (!Number.isFinite(time)) throw new RangeError(`Ereigniszeit muss endlich sein: ${time}`);
    if (!Number.isFinite(priority))
      throw new RangeError(`Priorität muss endlich sein: ${priority}`);
    const event: ScheduledEvent<E> = { time, priority, seq: this.nextSeq++, payload };
    this.heap.push(event);
    this.pending.add(event.seq);
    this.siftUp(this.heap.length - 1);
    return { seq: event.seq };
  }

  /** Storniert ein geplantes Ereignis. Liefert `false`, wenn es bereits verarbeitet oder storniert war. */
  cancel(handle: EventHandle): boolean {
    return this.pending.delete(handle.seq);
  }

  isPending(handle: EventHandle): boolean {
    return this.pending.has(handle.seq);
  }

  /** Zeitpunkt des nächsten gültigen Ereignisses, ohne es zu entnehmen. */
  peekTime(): number | undefined {
    this.discardCancelledTop();
    return this.heap[0]?.time;
  }

  pop(): ScheduledEvent<E> | undefined {
    this.discardCancelledTop();
    const top = this.removeTop();
    if (top) this.pending.delete(top.seq);
    return top;
  }

  private discardCancelledTop(): void {
    let top = this.heap[0];
    while (top && !this.pending.has(top.seq)) {
      this.removeTop();
      top = this.heap[0];
    }
  }

  private removeTop(): ScheduledEvent<E> | undefined {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop();
    if (top === undefined || last === undefined) return undefined;
    if (heap.length > 0) {
      heap[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(index: number): void {
    const heap = this.heap;
    const item = heap[index];
    if (item === undefined) return;
    let i = index;
    while (i > 0) {
      const parentIndex = (i - 1) >> 1;
      const parent = heap[parentIndex];
      if (parent === undefined || !precedes(item, parent)) break;
      heap[i] = parent;
      i = parentIndex;
    }
    heap[i] = item;
  }

  private siftDown(index: number): void {
    const heap = this.heap;
    const n = heap.length;
    const item = heap[index];
    if (item === undefined) return;
    let i = index;
    for (;;) {
      const left = 2 * i + 1;
      if (left >= n) break;
      const right = left + 1;
      const leftItem = heap[left];
      const rightItem = heap[right];
      if (leftItem === undefined) break;
      const child = rightItem !== undefined && precedes(rightItem, leftItem) ? rightItem : leftItem;
      const childIndex = child === leftItem ? left : right;
      if (!precedes(child, item)) break;
      heap[i] = child;
      i = childIndex;
    }
    heap[i] = item;
  }
}
