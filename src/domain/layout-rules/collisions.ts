import type { Scenario, TrafficWay } from '../schema/scenario';
import { buildWayGraph } from '../layout/way-graph';
import { checkReachability, checkWayWidths } from './way-width';

/**
 * Regelprüfung des Layouts (US-106/US-107): Kollisionen von Objekten, Hindernissen und
 * Verkehrswegen sowie nicht angebundene Andienpunkte; Wegbreiten nach ASR A1.8 und Erreichbarkeit
 * je Fahrzeugart (US-207, `way-width.ts`), sofern Regeln, Katalog und Steuerung vorliegen.
 */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type ViolationKind =
  | 'objectOverlap'
  | 'wayBlocked'
  | 'outsideHall'
  | 'unreachableAccessPoint'
  | 'wayTooNarrow'
  | 'unreachableForVehicle';

export interface Violation {
  readonly kind: ViolationKind;
  readonly ids: readonly string[];
  readonly message: string;
  /** Kennwerte für die Erklärung, z. B. Ist- und Sollbreite. */
  readonly detail?: Readonly<Record<string, string | number>>;
}

type RuleScenario = Pick<Scenario, 'layout'> &
  Partial<Pick<Scenario, 'rules' | 'catalog' | 'tuggerRoutes' | 'supply' | 'fleet' | 'inbound'>>;

const fmt = (x: number) => x.toLocaleString('de-DE', { maximumFractionDigits: 2 });

/** Grundfläche eines Verkehrswegs aus Mittellinie und Breite. */
export function wayFootprint(w: TrafficWay): Rect {
  const half = w.widthM / 2;
  const x0 = Math.min(w.from.x, w.to.x);
  const x1 = Math.max(w.from.x, w.to.x);
  const y0 = Math.min(w.from.y, w.to.y);
  const y1 = Math.max(w.from.y, w.to.y);
  return w.from.y === w.to.y
    ? { x: x0, y: y0 - half, w: x1 - x0, h: w.widthM }
    : { x: x0 - half, y: y0, w: w.widthM, h: y1 - y0 };
}

/** Echte Überlappung (gemeinsame Fläche > 0); bloßes Berühren der Kanten ist zulässig. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function checkLayout(scenario: RuleScenario): Violation[] {
  const { layout } = scenario;
  const out: Violation[] = [];
  const solids = [
    ...layout.objects.map((o) => ({ id: o.id, name: o.name, rect: o.rect })),
    ...layout.obstacles.map((o) => ({
      id: o.id,
      name: o.kind === 'column' ? 'Stütze' : 'Wand',
      rect: o.rect,
    })),
  ];
  for (const s of solids) {
    const r = s.rect;
    if (r.x < 0 || r.y < 0 || r.x + r.w > layout.widthM || r.y + r.h > layout.depthM) {
      out.push({
        kind: 'outsideHall',
        ids: [s.id],
        message: `${s.name} liegt außerhalb der Halle.`,
      });
    }
  }
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i];
      const b = solids[j];
      if (a && b && overlaps(a.rect, b.rect)) {
        out.push({
          kind: 'objectOverlap',
          ids: [a.id, b.id],
          message: `${a.name} überschneidet ${b.name}.`,
        });
      }
    }
  }
  for (const w of layout.ways) {
    const fp = wayFootprint(w);
    for (const s of solids) {
      if (overlaps(fp, s.rect)) {
        out.push({
          kind: 'wayBlocked',
          ids: [w.id, s.id],
          message: `Verkehrsweg ${w.id} ist durch ${s.name} verstellt.`,
        });
      }
    }
  }
  const graph = buildWayGraph(scenario);
  for (const ap of graph.accessPoints.values()) {
    if (ap.node === undefined) {
      out.push({
        kind: 'unreachableAccessPoint',
        ids: [ap.objectId, ap.accessPointId],
        message: `Andienpunkt ${ap.accessPointId} ist nicht an einen Verkehrsweg angebunden.`,
      });
    }
  }
  const { rules, catalog } = scenario;
  if (rules && catalog) {
    for (const q of checkWayWidths({ layout, rules, catalog })) {
      const basis = q.pedestrian
        ? `Mindestbreite Gehweg ${fmt(q.requiredM)} m`
        : `${String(q.lanes)} × ${fmt(q.designWidthM)} m Fahrzeug bzw. Last + 2 × ${fmt(q.sideClearanceM)} m Randzuschlag${q.lanes === 2 ? ` + ${fmt(q.passingClearanceM)} m Begegnungszuschlag` : ''}`;
      out.push({
        kind: 'wayTooNarrow',
        ids: [q.wayId],
        message: `Verkehrsweg ${q.wayId} ist ${fmt(q.actualM)} m breit, erforderlich sind ${fmt(q.requiredM)} m (${basis}; ASR A1.8).`,
        detail: { actualM: q.actualM, requiredM: q.requiredM, basis },
      });
    }
  }
  const { tuggerRoutes, supply, fleet } = scenario;
  if (catalog && tuggerRoutes && supply && fleet) {
    for (const r of checkReachability({
      layout,
      catalog,
      tuggerRoutes,
      supply,
      fleet,
      ...(scenario.inbound ? { inbound: scenario.inbound } : {}),
    })) {
      const vehicle =
        r.kind === 'forklift' ? 'Stapler' : r.kind === 'tugger' ? 'Routenzug' : r.kind;
      out.push({
        kind: 'unreachableForVehicle',
        ids: [r.fromId, r.toId],
        message: `${vehicle}: kein freigegebener Fahrweg von ${r.fromId} nach ${r.toId}.`,
        detail: { vehicle: r.kind, purpose: r.purpose },
      });
    }
  }
  return out;
}
