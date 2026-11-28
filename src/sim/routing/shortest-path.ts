import type { VehicleKind, WayGraph } from '../../domain/layout/way-graph';

/** Ergebnis eines Dijkstra-Laufs (Dijkstra 1959) von einem Startknoten. */
export interface ShortestPathTree {
  readonly source: number;
  readonly dist: Float64Array;
  /** Vorgängerkante je Knoten, −1 = keiner. */
  readonly prevEdge: Int32Array;
}

/** Binärer Min-Heap über (Distanz, Knoten); deterministisch durch Knotenindex als Zweitschlüssel. */
class NodeHeap {
  private readonly items: { d: number; n: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(d: number, n: number) {
    const a = this.items;
    a.push({ d, n });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pi = a[p];
      const ii = a[i];
      if (!pi || !ii || pi.d < ii.d || (pi.d === ii.d && pi.n <= ii.n)) break;
      a[p] = ii;
      a[i] = pi;
      i = p;
    }
  }
  pop(): { d: number; n: number } | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (!top || !last || a.length === 0) return top;
    a[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      const less = (x: number, y: number) => {
        const ax = a[x];
        const ay = a[y];
        return !!ax && !!ay && (ax.d < ay.d || (ax.d === ay.d && ax.n < ay.n));
      };
      if (l < a.length && less(l, m)) m = l;
      if (r < a.length && less(r, m)) m = r;
      if (m === i) break;
      const am = a[m];
      const ai = a[i];
      if (!am || !ai) break;
      a[m] = ai;
      a[i] = am;
      i = m;
    }
    return top;
  }
}

export function dijkstra(graph: WayGraph, source: number, kind: VehicleKind): ShortestPathTree {
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const prevEdge = new Int32Array(n).fill(-1);
  dist[source] = 0;
  const heap = new NodeHeap();
  heap.push(0, source);
  while (heap.size > 0) {
    const top = heap.pop();
    if (!top) break;
    if (top.d > (dist[top.n] ?? Number.POSITIVE_INFINITY)) continue;
    for (const ei of graph.outgoing[top.n] ?? []) {
      const e = graph.edges[ei];
      if (!e?.allowed.includes(kind)) continue;
      const nd = top.d + e.lengthM;
      if (nd < (dist[e.to] ?? Number.POSITIVE_INFINITY)) {
        dist[e.to] = nd;
        prevEdge[e.to] = ei;
        heap.push(nd, e.to);
      }
    }
  }
  return { source, dist, prevEdge };
}

/** Kantenfolge vom Startknoten des Baums zum Zielknoten oder `undefined`, wenn unerreichbar. */
export function pathTo(
  graph: WayGraph,
  tree: ShortestPathTree,
  target: number,
): number[] | undefined {
  if (target === tree.source) return [];
  if (!Number.isFinite(tree.dist[target] ?? Number.POSITIVE_INFINITY)) return undefined;
  const path: number[] = [];
  let node = target;
  while (node !== tree.source) {
    const ei = tree.prevEdge[node] ?? -1;
    const e = graph.edges[ei];
    if (!e) return undefined;
    path.push(ei);
    node = e.from;
  }
  return path.reverse();
}

/** Wegeauskunft zwischen Andienpunkten mit zwischengespeicherten Dijkstra-Bäumen. */
export class RouteTable {
  private readonly trees = new Map<string, ShortestPathTree>();

  constructor(
    readonly graph: WayGraph,
    readonly kind: VehicleKind,
  ) {}

  private nodeOf(accessPointId: string): number {
    const node = this.graph.accessPoints.get(accessPointId)?.node;
    if (node === undefined)
      throw new Error(`Andienpunkt ${accessPointId} ist nicht an das Wegenetz angebunden.`);
    return node;
  }

  private tree(node: number): ShortestPathTree {
    const key = String(node);
    let t = this.trees.get(key);
    if (!t) {
      t = dijkstra(this.graph, node, this.kind);
      this.trees.set(key, t);
    }
    return t;
  }

  /** Kürzeste Weglänge in m; `Infinity`, wenn unerreichbar. */
  distance(fromAp: string, toAp: string): number {
    return this.tree(this.nodeOf(fromAp)).dist[this.nodeOf(toAp)] ?? Number.POSITIVE_INFINITY;
  }

  /** Kantenfolge des kürzesten Wegs; `undefined`, wenn unerreichbar. */
  path(fromAp: string, toAp: string): number[] | undefined {
    return pathTo(this.graph, this.tree(this.nodeOf(fromAp)), this.nodeOf(toAp));
  }
}
