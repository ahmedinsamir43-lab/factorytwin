import type { VehicleKind, WayGraph } from '../../domain/layout/way-graph';

/**
 * A*-Suche auf dem Wegegraphen (US-213, ADR-0006) mit Manhattan-Heuristik. Die Heuristik ist
 * zulässig, weil alle Verkehrswege achsparallel sind und die Kantenlänge der Manhattan-Distanz
 * der Endknoten entspricht. Gesperrte Kanten werden ausgelassen.
 *
 * @returns Kantenfolge von `from` nach `to` oder `undefined`, wenn kein Weg existiert.
 */
export function astar(
  graph: WayGraph,
  from: number,
  to: number,
  kind: VehicleKind,
  blocked: ReadonlySet<number> = new Set(),
): number[] | undefined {
  if (from === to) return [];
  const goal = graph.nodes[to]?.pos;
  if (!goal) return undefined;
  const h = (n: number) => {
    const p = graph.nodes[n]?.pos;
    return p ? Math.abs(p.x - goal.x) + Math.abs(p.y - goal.y) : Number.POSITIVE_INFINITY;
  };
  const g = new Map<number, number>([[from, 0]]);
  const via = new Map<number, number>();
  const closed = new Set<number>();
  // Offene Liste als einfache Prioritätsliste; Graphen im Projekt haben < 1 000 Knoten.
  const open: { n: number; f: number }[] = [{ n: from, f: h(from) }];
  while (open.length > 0) {
    let best = 0;
    for (let i = 1; i < open.length; i++) {
      const a = open[i];
      const b = open[best];
      if (a && b && (a.f < b.f || (a.f === b.f && a.n < b.n))) best = i;
    }
    const cur = open.splice(best, 1)[0];
    if (!cur) break;
    if (cur.n === to) {
      const path: number[] = [];
      for (let n = to; n !== from;) {
        const e = via.get(n);
        const edge = e === undefined ? undefined : graph.edges[e];
        if (e === undefined || !edge) return undefined;
        path.push(e);
        n = edge.from;
      }
      return path.reverse();
    }
    if (closed.has(cur.n)) continue;
    closed.add(cur.n);
    for (const ei of graph.outgoing[cur.n] ?? []) {
      const e = graph.edges[ei];
      if (!e || blocked.has(ei) || !e.allowed.includes(kind) || closed.has(e.to)) continue;
      const cand = (g.get(cur.n) ?? Number.POSITIVE_INFINITY) + e.lengthM;
      if (cand < (g.get(e.to) ?? Number.POSITIVE_INFINITY)) {
        g.set(e.to, cand);
        via.set(e.to, ei);
        open.push({ n: e.to, f: cand + h(e.to) });
      }
    }
  }
  return undefined;
}

/**
 * Ersetzt die zusammenhängenden Fahrschritte am Anfang eines Plans durch einen Umweg ohne die
 * gesperrte Kante (US-213). Liefert `false`, wenn kein Ausweichweg existiert; der Plan bleibt dann
 * unverändert.
 */
export function replanDrives<S extends { readonly kind: string }>(
  plan: S[],
  edgeOf: (step: S) => number | undefined,
  makeDrive: (edge: number) => S,
  graph: WayGraph,
  kind: VehicleKind,
  blockedEdge: number,
): boolean {
  let k = 0;
  while (k < plan.length && plan[k]?.kind === 'drive') k++;
  const first = plan[0] ? edgeOf(plan[0]) : undefined;
  const lastStep = plan[k - 1];
  const last = lastStep ? edgeOf(lastStep) : undefined;
  if (first === undefined || last === undefined) return false;
  const start = graph.edges[first]?.from;
  const end = graph.edges[last]?.to;
  if (start === undefined || end === undefined) return false;
  const path = astar(graph, start, end, kind, new Set([blockedEdge]));
  if (!path) return false;
  plan.splice(0, k, ...path.map(makeDrive));
  return true;
}
