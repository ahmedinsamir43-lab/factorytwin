import { describe, expect, it } from 'vitest';
import type { WayGraph } from '../../src/domain/layout/way-graph';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import type { DeadlockRecord } from '../../src/sim/routing/traffic';
import { kpi, must, newModel } from './support/factory-reference';
import { loadDemoV1, withoutCalendar, withoutFailures } from './support/logistics-reference';

/**
 * Deadlock-Auflösung durch A*-Umplanung (US-213), Prüflauf 8.
 *
 * Im Demo-Layout entstehen selbst unter Sättigung (Kapazität 1, Einbahnring, 30 Stapler) keine
 * Verklemmungen, weil Fahrzeuge an jedem Andienpunkt das Wegenetz verlassen. Die Auflösung wird
 * deshalb im echten Modell an der Stelle ausgelöst, an der der Rückruf `onDeadlock` läuft:
 *
 *   (a) innerhalb von `request()` für das gerade anfragende Fahrzeug (es schließt den Zyklus und
 *       kann nach der Vorrangregel ausgewählt werden),
 *   (b) für ein bereits wartendes Fahrzeug.
 *
 * Erwartung: Das umgeplante Fahrzeug verlässt die Warteschlange, sein Plan beginnt an seinem
 * Standort, ist zusammenhängend und enthält die gesperrte Kante nicht als nächsten Schritt; ohne
 * Ausweichweg bleibt das Protokoll ohne `resolvedBy` und das Fahrzeug wartet weiter.
 * Erhaltung und Wartezeitbilanz gelten nach der Umplanung weiter.
 */

interface Step {
  readonly kind: string;
  readonly edge?: number;
}
interface ForkliftView {
  readonly id: string;
  readonly plan: readonly Step[];
}
interface TrafficView {
  request: (agentId: string, edge: number) => boolean;
  waitingFor(agentId: string): number | undefined;
  edgeOf(agentId: string): number | undefined;
}
interface ModelView {
  readonly traffic: TrafficView;
  readonly graph: WayGraph;
  readonly logistics: { readonly forklifts: readonly ForkliftView[] };
  resolveDeadlock: (record: DeadlockRecord) => void;
}

function view(m: FactoryModel): ModelView {
  const v = m as unknown as Partial<ModelView>;
  if (!v.traffic || !v.graph || typeof v.resolveDeadlock !== 'function' || !v.logistics)
    throw new Error('Interne Struktur des Fabrikmodells hat sich geändert (White-box-Zugriff)');
  return v as ModelView;
}

/** Demo ohne Kalender und Störungen, Kapazität 1 je Kante (häufige Wartesituationen). */
function congested(detour: boolean): Scenario {
  const s = withoutFailures(withoutCalendar(structuredClone(loadDemoV1())));
  for (const w of s.layout.ways) w.capacityVehicles = 1;
  if (!detour) {
    // Einbahnring ohne Ausweichweg
    for (const w of s.layout.ways) if (w.id.startsWith('F-')) w.direction = 'forward';
  } else {
    s.layout.ways.push({
      id: 'F-X',
      from: { x: 40, y: 10 },
      to: { x: 40, y: 48 },
      widthM: 4,
      usage: 'vehicle',
      direction: 'both',
      allowedVehicleKinds: ['forklift'],
    });
  }
  return s;
}

function drives(plan: readonly Step[]): number[] {
  const out: number[] = [];
  for (const st of plan) {
    if (st.kind !== 'drive' || st.edge === undefined) break;
    out.push(st.edge);
  }
  return out;
}

function contiguous(g: WayGraph, edges: readonly number[]): boolean {
  for (let i = 0; i + 1 < edges.length; i++)
    if (g.edges[must(edges[i], 'Kante')]?.to !== g.edges[must(edges[i + 1], 'Kante')]?.from)
      return false;
  return true;
}

describe('Deadlock-Auflösung durch Umplanung im Fabrikmodell', () => {
  it('(a) anfragendes Fahrzeug umgeplant: nächster Schritt ist nicht die gesperrte Kante', () => {
    const m = newModel(congested(true), 2026, 0);
    const v = view(m);
    const orig = v.traffic.request;
    let probe: { id: string; edge: number; record: DeadlockRecord } | undefined;
    let nextRequest: number | undefined;
    v.traffic.request = (id: string, edge: number) => {
      if (probe && id === probe.id && nextRequest === undefined) nextRequest = edge;
      const ok = orig.call(v.traffic, id, edge);
      if (!ok && !probe && id.startsWith('STA') && m.sim.now > 3600) {
        const record: DeadlockRecord = { timeS: m.sim.now, agents: [id], edges: [edge] };
        probe = { id, edge, record };
        v.resolveDeadlock(record);
      }
      return ok;
    };
    m.run();
    const p = must(probe, 'Wartesituation');
    expect(p.record.resolvedBy).toBe(p.id);
    expect(nextRequest).toBeDefined();
    expect(nextRequest).not.toBe(p.edge);
  });

  it('(b) wartendes Fahrzeug umgeplant: Umweg ab Standort, zusammenhängend, ohne gesperrte Kante', () => {
    const s = congested(true);
    const m = newModel(s, 2026, 0);
    const v = view(m);
    let done: { id: string; edge: number; record: DeadlockRecord } | undefined;
    while (!m.finished && !done) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      if (m.sim.now < 3600) continue;
      for (const f of v.logistics.forklifts) {
        const edge = v.traffic.waitingFor(f.id);
        if (edge === undefined) continue;
        const record: DeadlockRecord = { timeS: m.sim.now, agents: [f.id], edges: [edge] };
        const held = v.traffic.edgeOf(f.id);
        v.resolveDeadlock(record);
        if (record.resolvedBy !== f.id) continue;
        const d = drives(f.plan);
        expect(v.traffic.waitingFor(f.id)).toBeUndefined();
        expect(d[0]).not.toBe(edge);
        expect(d).not.toContain(edge);
        expect(contiguous(v.graph, d)).toBe(true);
        if (held !== undefined && d[0] !== undefined)
          expect(v.graph.edges[d[0]]?.from).toBe(v.graph.edges[held]?.to);
        done = { id: f.id, edge, record };
        break;
      }
    }
    expect(done).toBeDefined();
    m.run();
    const r = m.results();
    // Erhaltung je Platz und Wartezeitbilanz nach der Umplanung
    for (const x of r.conservation)
      expect(x.initialPcs + x.receivedPcs - x.consumedPcs).toBe(x.onHandPcs);
    let blocked = 0;
    for (const id of s.fleet.map((x) => x.id)) blocked += r.tuggerStates[id]?.['blocked'] ?? 0;
    const sum = Object.values(r.edgeWaitS).reduce((a, x) => a + x, 0);
    expect(Math.abs(kpi(r, 'traffic.waitTotalMin') * 60 - sum)).toBeLessThan(1e-6);
    expect(kpi(r, 'traffic.waitingAtEnd')).toBe(0);
    expect(Math.abs(blocked - sum)).toBeLessThan(1e-6);
  });

  it('ohne Ausweichweg: Protokoll ohne resolvedBy, Fahrzeug wartet weiter', () => {
    const m = newModel(congested(false), 2026, 0);
    const v = view(m);
    let checked = false;
    while (!m.finished && !checked) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      if (m.sim.now < 3600) continue;
      for (const f of v.logistics.forklifts) {
        const edge = v.traffic.waitingFor(f.id);
        if (edge === undefined) continue;
        const record: DeadlockRecord = { timeS: m.sim.now, agents: [f.id], edges: [edge] };
        v.resolveDeadlock(record);
        expect(record.resolvedBy).toBeUndefined();
        expect(v.traffic.waitingFor(f.id)).toBe(edge);
        checked = true;
        break;
      }
    }
    expect(checked).toBe(true);
  });
});
