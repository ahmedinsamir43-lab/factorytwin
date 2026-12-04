import type { WayGraph } from '../../domain/layout/way-graph';

/**
 * Segmentreservierung im Wegenetz (US-204, ADR-0006, Annahme A-34).
 *
 * - Jede gerichtete Kante ist ein Teilsegment mit eigener Kapazität je Fahrtrichtung.
 * - Ein Fahrzeug reserviert die nächste Kante vor der Einfahrt und gibt die bisher belegte Kante
 *   erst frei, wenn es eingefahren ist (hold and wait). Beim Verlassen des Wegenetzes an einem
 *   Andienpunkt wird die Kante freigegeben.
 * - Kapazität: bei gesetztem `capacityVehicles` des Verkehrswegs Anzahl Fahrzeuge je Richtung,
 *   sonst Belegungslänge: Summe (Fahrzeuglänge + 1 m) ≤ Kantenlänge; eine leere Kante nimmt
 *   stets ein Fahrzeug auf (Mindestkapazität 1).
 * - Wartende Fahrzeuge bilden je Kante eine FIFO-Warteschlange ohne Überholen.
 * - Deadlocks werden über Zyklen im Wartegraphen erkannt (Coffman et al. 1971): Ein wartendes
 *   Fahrzeug wartet auf alle Belegenden der gewünschten Kante und auf alle vor ihm Wartenden.
 *   Da ein Zyklus nur aus wartenden Fahrzeugen bestehen kann, genügt die Prüfung beim Beginn
 *   jeder Wartephase.
 */

export interface TrafficAgent {
  readonly id: string;
  readonly lengthM: number;
}

export interface DeadlockRecord {
  readonly timeS: number;
  readonly agents: readonly string[];
  readonly edges: readonly number[];
  /** Auflösung durch Umplanung (US-213): umgeplantes Fahrzeug oder `undefined` ohne Ausweichweg. */
  resolvedBy?: string | undefined;
}

interface AgentRt {
  readonly agent: TrafficAgent;
  edge: number | undefined;
  waitingFor: number | undefined;
  waitSince: number;
  /** Angehalten durch Pause oder Störung: Diese Zeit zählt nicht als Wartezeit im Wegenetz. */
  held: boolean;
}

interface EdgeRt {
  readonly occupants: Set<AgentRt>;
  readonly queue: AgentRt[];
  readonly lengthM: number;
  readonly capacityVehicles: number | undefined;
  waitCount: number;
  waitSumS: number;
}

const GAP_M = 1;

export class TrafficControl {
  private readonly agents = new Map<string, AgentRt>();
  private readonly edges: EdgeRt[];
  private readonly deadlockLog: DeadlockRecord[] = [];
  private readonly deadlocked = new Set<string>();

  /**
   * @param onGrant wird synchron aufgerufen, sobald ein wartendes Fahrzeug in seine Kante
   *   eingefahren ist. Der Aufrufer plant daraufhin die Fortsetzung als eigenes Ereignis ein.
   */
  constructor(
    graph: WayGraph,
    capacityByWay: ReadonlyMap<string, number | undefined>,
    private readonly now: () => number,
    private readonly onGrant: (agentId: string) => void,
    /** Wird bei jedem erkannten Deadlock aufgerufen (Umplanung, US-213). */
    private readonly onDeadlock?: (record: DeadlockRecord) => void,
  ) {
    this.edges = graph.edges.map((e) => ({
      occupants: new Set(),
      queue: [],
      lengthM: e.lengthM,
      capacityVehicles: capacityByWay.get(e.wayId),
      waitCount: 0,
      waitSumS: 0,
    }));
  }

  register(agent: TrafficAgent): void {
    if (this.agents.has(agent.id)) throw new Error(`Fahrzeug ${agent.id} doppelt registriert`);
    this.agents.set(agent.id, {
      agent,
      edge: undefined,
      waitingFor: undefined,
      waitSince: 0,
      held: false,
    });
  }

  private rt(agentId: string): AgentRt {
    const a = this.agents.get(agentId);
    if (!a) throw new Error(`Fahrzeug ${agentId} nicht registriert`);
    return a;
  }

  private edgeRt(edge: number): EdgeRt {
    const e = this.edges[edge];
    if (!e) throw new Error(`Kante ${String(edge)} existiert nicht`);
    return e;
  }

  private fits(e: EdgeRt, a: AgentRt): boolean {
    if (e.occupants.size === 0) return true;
    if (e.capacityVehicles !== undefined) return e.occupants.size < e.capacityVehicles;
    let used = 0;
    for (const o of e.occupants) used += o.agent.lengthM + GAP_M;
    return used + a.agent.lengthM + GAP_M <= e.lengthM + 1e-9;
  }

  /**
   * Versucht, in `edge` einzufahren. Liefert `true`, wenn das Fahrzeug eingefahren ist (auch wenn
   * es die Kante bereits durch eine frühere Zuteilung belegt), sonst wartet es und erhält die
   * Zuteilung später über `onGrant`.
   */
  request(agentId: string, edge: number): boolean {
    const a = this.rt(agentId);
    if (a.edge === edge && a.waitingFor === undefined) return true;
    if (a.waitingFor !== undefined) {
      throw new Error(`Fahrzeug ${agentId} wartet bereits auf Kante ${String(a.waitingFor)}`);
    }
    const e = this.edgeRt(edge);
    if (e.queue.length === 0 && this.fits(e, a)) {
      this.move(a, edge);
      return true;
    }
    a.waitingFor = edge;
    a.waitSince = this.now();
    e.queue.push(a);
    this.detectDeadlock(a);
    return false;
  }

  /** Fahrzeug verlässt das Wegenetz (Halt am Andienpunkt, Tourende). */
  leave(agentId: string): void {
    const a = this.rt(agentId);
    if (a.waitingFor !== undefined) throw new Error(`Fahrzeug ${agentId} wartet noch`);
    const prev = a.edge;
    if (prev === undefined) return;
    a.edge = undefined;
    this.edgeRt(prev).occupants.delete(a);
    this.admit(prev);
  }

  private move(a: AgentRt, edge: number): void {
    const prev = a.edge;
    a.edge = edge;
    this.edgeRt(edge).occupants.add(a);
    if (prev !== undefined && prev !== edge) {
      this.edgeRt(prev).occupants.delete(a);
      this.admit(prev);
    }
  }

  /** Lässt wartende Fahrzeuge in FIFO-Reihenfolge ein, solange die Kapazität reicht. */
  private admit(edge: number): void {
    const e = this.edgeRt(edge);
    for (;;) {
      const head = e.queue[0];
      if (!head || !this.fits(e, head)) return;
      e.queue.shift();
      head.waitingFor = undefined;
      e.waitCount++;
      if (!head.held) e.waitSumS += this.now() - head.waitSince;
      this.deadlocked.delete(head.agent.id);
      const prev = head.edge;
      head.edge = edge;
      e.occupants.add(head);
      this.onGrant(head.agent.id);
      // Die Einfahrt gibt die bisher belegte Kante frei und kann dort weitere Fahrzeuge einlassen.
      if (prev !== undefined && prev !== edge) {
        this.edgeRt(prev).occupants.delete(head);
        this.admit(prev);
      }
    }
  }

  /** Fahrzeuge, auf die `a` wartet: Belegende der gewünschten Kante und Vorausfahrende in der Warteschlange. */
  private blockers(a: AgentRt): AgentRt[] {
    if (a.waitingFor === undefined) return [];
    const e = this.edgeRt(a.waitingFor);
    const ahead = e.queue.slice(0, e.queue.indexOf(a));
    return [...e.occupants, ...ahead];
  }

  private detectDeadlock(start: AgentRt): void {
    // Tiefensuche im Wartegraphen; ein Zyklus muss das neu wartende Fahrzeug enthalten.
    const path: AgentRt[] = [];
    const visited = new Set<AgentRt>();
    const dfs = (a: AgentRt): boolean => {
      for (const b of this.blockers(a)) {
        if (b === start) return true;
        if (visited.has(b) || b.waitingFor === undefined) continue;
        visited.add(b);
        path.push(b);
        if (dfs(b)) return true;
        path.pop();
      }
      return false;
    };
    if (!dfs(start)) return;
    // Alle Fahrzeuge der stark zusammenhängenden Komponente des neu Wartenden sind verklemmt,
    // auch solche in gleichzeitig bestehenden weiteren Zyklen (V-17).
    const reach = (from: AgentRt): Set<AgentRt> => {
      const seen = new Set<AgentRt>([from]);
      const stack = [from];
      for (let a = stack.pop(); a; a = stack.pop()) {
        for (const b of this.blockers(a)) {
          if (b.waitingFor === undefined || seen.has(b)) continue;
          seen.add(b);
          stack.push(b);
        }
      }
      return seen;
    };
    const forward = reach(start);
    const component = [...forward].filter((a) => a === start || reach(a).has(start));
    const cycle = [start, ...path];
    const members = [...cycle, ...component.filter((a) => !cycle.includes(a))];
    for (const c of members) this.deadlocked.add(c.agent.id);
    const record: DeadlockRecord = {
      timeS: this.now(),
      agents: members.map((c) => c.agent.id),
      edges: members.map((c) => c.waitingFor ?? -1),
    };
    this.deadlockLog.push(record);
    this.onDeadlock?.(record);
  }

  /**
   * Ein wartendes Fahrzeug verlässt die Warteschlange (Umplanung, US-213). Die bisher belegte Kante
   * bleibt belegt; die Wartezeit wird abgeschlossen und Nachfolgende werden ggf. eingelassen.
   */
  withdraw(agentId: string): void {
    const a = this.rt(agentId);
    const edge = a.waitingFor;
    if (edge === undefined) return;
    const e = this.edgeRt(edge);
    const i = e.queue.indexOf(a);
    if (i >= 0) e.queue.splice(i, 1);
    e.waitCount++;
    if (!a.held) e.waitSumS += this.now() - a.waitSince;
    a.waitingFor = undefined;
    // Andere Mitglieder bleiben verklemmt, bis sie zugeteilt werden; die Markierung des
    // Umgeplanten entfällt.
    this.deadlocked.delete(agentId);
    this.admit(edge);
  }

  // ------------------------------------------------------------ Abfragen und Kennzahlen

  edgeOf(agentId: string): number | undefined {
    return this.rt(agentId).edge;
  }

  waitingFor(agentId: string): number | undefined {
    return this.rt(agentId).waitingFor;
  }

  occupancy(edge: number): number {
    return this.edgeRt(edge).occupants.size;
  }

  isDeadlocked(agentId: string): boolean {
    return this.deadlocked.has(agentId);
  }

  get deadlocks(): readonly DeadlockRecord[] {
    return this.deadlockLog;
  }

  /** Abgeschlossene Wartezeiten je Kante (Anzahl, Summe in s) seit dem letzten Zurücksetzen. */
  edgeWaits(): Map<number, { count: number; sumS: number }> {
    const out = new Map<number, { count: number; sumS: number }>();
    this.edges.forEach((e, i) => {
      if (e.waitCount > 0) out.set(i, { count: e.waitCount, sumS: e.waitSumS });
    });
    return out;
  }

  /** Anzahl aktuell wartender Fahrzeuge. */
  get waitingNow(): number {
    let n = 0;
    for (const a of this.agents.values()) if (a.waitingFor !== undefined) n++;
    return n;
  }

  kpis(): Record<string, number> {
    let count = 0;
    let sum = 0;
    for (const e of this.edges) {
      count += e.waitCount;
      sum += e.waitSumS;
    }
    return {
      'traffic.waitEvents': count,
      'traffic.waitTotalMin': sum / 60,
      'traffic.waitMeanS': count > 0 ? sum / count : 0,
      'traffic.deadlocks': this.deadlockLog.length,
      'traffic.deadlocksResolved': this.deadlockLog.filter((d) => d.resolvedBy !== undefined)
        .length,
      // ungelöste Verklemmungen (Befund H-neu-1): nur sie machen Ergebnisse unbelastbar
      'traffic.deadlocksOpen': this.deadlockLog.filter((d) => d.resolvedBy === undefined).length,
      'traffic.waitingAtEnd': this.waitingNow,
    };
  }

  /**
   * Pause bzw. Störung eines Fahrzeugs beginnt oder endet. Ein wartendes Fahrzeug behält seinen
   * Platz in der Warteschlange; die angehaltene Zeit zählt aber nicht als Wartezeit im Wegenetz,
   * sondern als Pause bzw. Störung (Konsistenz mit den Zustandszeiten, Prüflauf 7).
   */
  setHeld(agentId: string, held: boolean): void {
    const a = this.agents.get(agentId);
    if (!a || a.held === held) return;
    const now = this.now();
    if (a.waitingFor !== undefined) {
      if (held) this.edgeRt(a.waitingFor).waitSumS += now - a.waitSince;
      else a.waitSince = now;
    }
    a.held = held;
  }

  /**
   * Zurücksetzen der Statistik zum Ende der Einschwingphase. Laufende Wartephasen werden ab diesem
   * Zeitpunkt gezählt; bereits erkannte Deadlocks bleiben im Protokoll und in der Kennzahl, weil
   * sie den Auswertungszeitraum unverändert blockieren.
   */
  resetStats(): void {
    const now = this.now();
    for (const e of this.edges) {
      e.waitCount = 0;
      e.waitSumS = 0;
    }
    for (const a of this.agents.values()) if (a.waitingFor !== undefined) a.waitSince = now;
  }
}
