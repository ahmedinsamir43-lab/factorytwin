import { describe, expect, it } from 'vitest';
import type { GraphEdge, WayGraph } from '../../domain/layout/way-graph';
import { TrafficControl } from './traffic';

function graph(lengths: readonly number[], wayIds?: readonly string[]): WayGraph {
  const edges: GraphEdge[] = lengths.map((lengthM, i) => ({
    index: i,
    from: i,
    to: i + 1,
    lengthM,
    wayId: wayIds?.[i] ?? `W${String(i)}`,
    allowed: ['tugger', 'forklift'],
    speedLimitMps: undefined,
  }));
  return {
    nodes: [...lengths, 0].map((_, i) => ({ index: i, pos: { x: i, y: 0 } })),
    edges,
    outgoing: [],
    accessPoints: new Map(),
  };
}

function setup(lengths: readonly number[], caps = new Map<string, number | undefined>()) {
  let t = 0;
  const granted: string[] = [];
  const tc = new TrafficControl(
    graph(lengths),
    caps,
    () => t,
    (id) => granted.push(id),
  );
  return {
    tc,
    granted,
    at: (s: number) => {
      t = s;
    },
  };
}

describe('TrafficControl – Segmentreservierung (US-204)', () => {
  it('lässt auf einer leeren Kante stets ein Fahrzeug ein (Mindestkapazität 1)', () => {
    const { tc } = setup([2]);
    tc.register({ id: 'A', lengthM: 12 });
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.occupancy(0)).toBe(1);
  });

  it('begrenzt die Belegung über die Länge: ⌊L / (l + 1 m)⌋ Fahrzeuge', () => {
    const { tc } = setup([10]);
    for (const id of ['A', 'B', 'C', 'D']) tc.register({ id, lengthM: 3 });
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.request('B', 0)).toBe(true);
    expect(tc.request('C', 0)).toBe(false); // 3 · 4 m > 10 m
    expect(tc.occupancy(0)).toBe(2);
    expect(tc.waitingFor('C')).toBe(0);
  });

  it('verwendet capacityVehicles des Verkehrswegs, wenn gesetzt', () => {
    const { tc } = setup([100], new Map([['W0', 1]]));
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.request('B', 0)).toBe(false);
  });

  it('gibt die Vorgängerkante erst bei Einfahrt in die nächste frei (hold and wait)', () => {
    const { tc, granted, at } = setup([5, 5]);
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    tc.register({ id: 'C', lengthM: 3 });
    expect(tc.request('B', 1)).toBe(true);
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.request('A', 1)).toBe(false); // B belegt Kante 1, A hält Kante 0
    expect(tc.edgeOf('A')).toBe(0);
    expect(tc.request('C', 0)).toBe(false);
    at(30);
    tc.leave('B');
    expect(granted).toEqual(['A', 'C']); // A fährt in 1 ein, gibt 0 frei, C rückt nach
    expect(tc.edgeOf('A')).toBe(1);
    expect(tc.edgeOf('C')).toBe(0);
    const waits = tc.edgeWaits();
    expect(waits.get(1)).toEqual({ count: 1, sumS: 30 });
    expect(waits.get(0)).toEqual({ count: 1, sumS: 30 });
    expect(tc.kpis()['traffic.waitEvents']).toBe(2);
    expect(tc.kpis()['traffic.waitMeanS']).toBe(30);
  });

  it('bedient die Warteschlange streng FIFO ohne Überholen kürzerer Fahrzeuge', () => {
    const { tc, granted } = setup([10]);
    tc.register({ id: 'A', lengthM: 5 });
    tc.register({ id: 'B', lengthM: 7 });
    tc.register({ id: 'C', lengthM: 1 });
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.request('B', 0)).toBe(false); // 6 + 8 > 10
    expect(tc.request('C', 0)).toBe(false); // passte (6 + 2), muss aber hinter B warten
    tc.leave('A');
    expect(granted).toEqual(['B', 'C']); // B (8 m) und C (2 m) passen gemeinsam
  });

  it('Pause bzw. Störung während des Wartens zählt nicht als Wartezeit im Wegenetz', () => {
    const { tc, at } = setup([4]);
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    tc.request('A', 0);
    at(10);
    expect(tc.request('B', 0)).toBe(false);
    at(30);
    tc.setHeld('B', true); // Pausenbeginn nach 20 s Warten
    at(930);
    tc.setHeld('B', false); // Pausenende nach 900 s
    at(940);
    tc.leave('A');
    expect(tc.edgeOf('B')).toBe(0);
    // 20 s vor und 10 s nach der Pause; die Pause selbst zählt nicht
    expect(tc.kpis()['traffic.waitTotalMin']).toBeCloseTo(30 / 60, 9);
    expect(tc.kpis()['traffic.waitEvents']).toBe(1);
  });

  it('Zuteilung während der Pause: nur die Wartezeit vor der Pause zählt', () => {
    const { tc, at } = setup([4]);
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    tc.request('A', 0);
    expect(tc.request('B', 0)).toBe(false);
    at(50);
    tc.setHeld('B', true);
    at(200);
    tc.leave('A');
    tc.setHeld('B', false);
    expect(tc.kpis()['traffic.waitTotalMin']).toBeCloseTo(50 / 60, 9);
  });

  it('ist idempotent für eine bereits zugeteilte Kante', () => {
    const { tc } = setup([5]);
    tc.register({ id: 'A', lengthM: 3 });
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.request('A', 0)).toBe(true);
    expect(tc.occupancy(0)).toBe(1);
  });

  it('erkennt einen Deadlock als Zyklus im Wartegraphen und protokolliert ihn einmal', () => {
    // Zwei Fahrzeuge auf einem Ring aus zwei vollen Kanten wollen jeweils in die Kante des anderen.
    const { tc, at } = setup([4, 4]);
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    tc.register({ id: 'C', lengthM: 3 });
    tc.request('A', 0);
    tc.request('B', 1);
    at(100);
    expect(tc.request('A', 1)).toBe(false);
    expect(tc.deadlocks).toHaveLength(0);
    at(120);
    expect(tc.request('B', 0)).toBe(false);
    expect(tc.deadlocks).toEqual([{ timeS: 120, agents: ['B', 'A'], edges: [0, 1] }]);
    expect(tc.isDeadlocked('A')).toBe(true);
    // Ein drittes Fahrzeug, das auf die blockierte Kante wartet, ist nicht Teil des Zyklus.
    expect(tc.request('C', 0)).toBe(false);
    expect(tc.deadlocks).toHaveLength(1);
    expect(tc.isDeadlocked('C')).toBe(false);
    expect(tc.kpis()['traffic.deadlocks']).toBe(1);
    expect(tc.kpis()['traffic.deadlocksOpen']).toBe(1);
    expect(tc.kpis()['traffic.waitingAtEnd']).toBe(3);
  });

  it('meldet keinen Deadlock bei einer Wartekette ohne Zyklus', () => {
    const { tc } = setup([4, 4, 4]);
    for (const id of ['A', 'B', 'C']) tc.register({ id, lengthM: 3 });
    tc.request('A', 0);
    tc.request('B', 1);
    tc.request('C', 2);
    tc.request('A', 1);
    tc.request('B', 2);
    expect(tc.deadlocks).toHaveLength(0);
  });

  it('setzt Wartestatistik zum Ende der Einschwingphase zurück', () => {
    const { tc, at } = setup([4]);
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    tc.request('A', 0);
    at(10);
    tc.request('B', 0);
    at(50);
    tc.resetStats();
    at(80);
    tc.leave('A');
    expect(tc.edgeWaits().get(0)).toEqual({ count: 1, sumS: 30 });
  });

  it('weist Fehlbedienung zurück', () => {
    const { tc } = setup([4]);
    tc.register({ id: 'A', lengthM: 3 });
    tc.register({ id: 'B', lengthM: 3 });
    expect(() => {
      tc.register({ id: 'A', lengthM: 3 });
    }).toThrow(/doppelt/);
    expect(() => tc.request('X', 0)).toThrow(/nicht registriert/);
    expect(() => tc.request('A', 7)).toThrow(/existiert nicht/);
    tc.request('A', 0);
    tc.request('B', 0);
    expect(() => tc.request('B', 0)).toThrow(/wartet bereits/);
    expect(() => {
      tc.leave('B');
    }).toThrow(/wartet noch/);
    tc.leave('A');
    tc.leave('A');
    expect(tc.edgeOf('A')).toBeUndefined();
  });

  it('markiert die verklemmte Komponente, nicht aber Fahrzeuge, die nur auf sie warten (V-17)', () => {
    // Zyklus B → D → A → B über die Kanten 3, 0 und 1; C wartet zusätzlich auf A, ohne selbst
    // blockiert zu werden. Überlappende Zyklen prüft der Zufallstest in tests/validation.
    const { tc } = setup([4, 4, 4, 4]);
    for (const id of ['A', 'B', 'C', 'D']) tc.register({ id, lengthM: 3 });
    tc.request('A', 0);
    tc.request('B', 1);
    tc.request('C', 2);
    tc.request('D', 3);
    tc.request('D', 0); // D wartet auf A
    tc.request('A', 1); // A wartet auf B
    tc.request('B', 3); // B wartet auf D ⇒ Zyklus B → D → A → B
    expect(tc.deadlocks).toHaveLength(1);
    tc.request('C', 0); // C wartet hinter D auf A, ist aber nicht Teil eines Zyklus
    expect(tc.isDeadlocked('C')).toBe(false);
    for (const id of ['A', 'B', 'D']) expect(tc.isDeadlocked(id)).toBe(true);
  });
});
