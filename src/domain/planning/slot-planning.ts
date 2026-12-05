import type { Scenario } from '../schema/scenario';

/** Planungsgrößen eines Regalplatzes für die Reichweitenbewertung (US-301, A-61). */
export interface SlotPlanning {
  /** Füllmenge je Ladungsträger (Stück). */
  readonly qtyPerContainer: number;
  /** Planverbrauch am Verbauort in Stück je Minute Betriebszeit (Taktzeit und Variantenmix). */
  readonly planPcsPerMin: number;
  /** Routenzugzyklus T_Z des versorgenden Regelkreises in Minuten. */
  readonly cycleMin: number;
  /** Wiederbeschaffungszeit WBZ = 2 · T_Z in Minuten (A-06). */
  readonly wbzMin: number;
  /** Größter Bedarf je Einheit an diesem Platz (Stück): darunter ist der Platz nicht lieferfähig. */
  readonly maxQtyPerUnit: number;
}

/** Ersatzwert für T_Z, wenn das Szenario keine Routenzugroute enthält (min). */
export const DEFAULT_CYCLE_MIN = 30;

const keyOf = (objectId: string, partNo: string) => `${objectId}/${partNo}`;

/**
 * Planverbrauch und Regelkreisgrößen je Regalplatz `<Objekt>/<Sachnummer>`. Die Zuordnung von
 * Stücklistenposition zu Verbauort folgt der Simulation: erster Bereitstellplatz der Station mit
 * einem Platz für die Sachnummer. JIS-Teile entfallen, weil sie nicht aus einem Regalplatz kommen.
 * Der Planverbrauch nutzt die Taktzeit der Linie und den normierten Variantenmix, nicht den
 * Ist-Verbrauch: sonst wäre die Reichweite bei Bandstillstand und in Pausen unendlich.
 */
export function slotPlanning(s: Scenario): Map<string, SlotPlanning> {
  const qty = new Map(s.parts.map((p) => [p.partNo, p.qtyPerContainer]));
  const jisParts = new Set(s.supply.flatMap((p) => (p.kind === 'jis' ? p.partNos : [])));
  const slotsOf = new Map<string, Set<string>>();
  const pointsOfUse = new Map<string, string[]>();
  for (const o of s.layout.objects) {
    if (o.type !== 'lineRack' && o.type !== 'stagingArea') continue;
    pointsOfUse.set(o.stationId, [...(pointsOfUse.get(o.stationId) ?? []), o.id]);
    slotsOf.set(o.id, new Set(o.slots.map((sl) => sl.partNo)));
  }
  const mixSum = s.products.reduce((a, p) => a + p.mixShare, 0);
  const rate = new Map<string, number>();
  const maxNeed = new Map<string, number>();
  for (const line of s.lines) {
    const unitsPerMin = 60 / line.taktTimeS;
    for (const st of line.stations) {
      for (const v of s.products) {
        const share = mixSum > 0 ? v.mixShare / mixSum : 0;
        // Bedarf je Einheit dieser Variante je Platz (Stücklistenpositionen summiert wie in der Simulation)
        const agg = new Map<string, number>();
        for (const b of s.bom) {
          if (b.stationId !== st.id) continue;
          if (b.productVariantId !== '*' && b.productVariantId !== v.id) continue;
          if (jisParts.has(b.partNo)) continue;
          const obj = (pointsOfUse.get(st.id) ?? []).find((id) => slotsOf.get(id)?.has(b.partNo));
          if (!obj) continue;
          const k = keyOf(obj, b.partNo);
          rate.set(k, (rate.get(k) ?? 0) + share * b.qtyPerUnit * unitsPerMin);
          agg.set(k, (agg.get(k) ?? 0) + b.qtyPerUnit);
        }
        for (const [k, q] of agg) maxNeed.set(k, Math.max(maxNeed.get(k) ?? 1, q));
      }
    }
  }
  const routeCycle = new Map(s.tuggerRoutes.map((r) => [r.id, r.cycle.intervalS / 60]));
  const fallback = s.tuggerRoutes.length > 0 ? Math.min(...routeCycle.values()) : DEFAULT_CYCLE_MIN;
  const cycleOf = new Map<string, number>();
  for (const p of s.supply) {
    if (p.kind !== 'kanban') continue;
    cycleOf.set(keyOf(p.pointOfUseId, p.partNo), routeCycle.get(p.tuggerRouteId) ?? fallback);
  }
  const out = new Map<string, SlotPlanning>();
  for (const [k, r] of rate) {
    const partNo = k.slice(k.indexOf('/') + 1);
    const cycleMin = cycleOf.get(k) ?? fallback;
    out.set(k, {
      qtyPerContainer: qty.get(partNo) ?? 1,
      planPcsPerMin: r,
      cycleMin,
      wbzMin: 2 * cycleMin,
      maxQtyPerUnit: Math.max(1, maxNeed.get(k) ?? 1),
    });
  }
  return out;
}

/** Reichweitenstufe am Verbauort, Grenzen aus Routenzugzyklus und WBZ (A-61). */
export type ReachLevel = 'empty' | 'critical' | 'low' | 'ok';

export const REACH_LEVELS: readonly ReachLevel[] = ['empty', 'critical', 'low', 'ok'];

/** Reichweite in Minuten Betriebszeit; unendlich ohne Planverbrauch. */
export function reachMin(pcs: number, p: Pick<SlotPlanning, 'planPcsPerMin'>): number {
  return p.planPcsPerMin > 0 ? pcs / p.planPcsPerMin : Number.POSITIVE_INFINITY;
}

/**
 * leer: weniger als der größte Bedarf je Einheit (nicht lieferfähig, V-26) · kritisch: < T_Z ·
 * knapp: < WBZ · ausreichend: ≥ WBZ.
 */
export function reachLevel(
  pcs: number,
  p: Pick<SlotPlanning, 'planPcsPerMin' | 'cycleMin' | 'wbzMin'> &
    Partial<Pick<SlotPlanning, 'maxQtyPerUnit'>>,
): ReachLevel {
  if (pcs <= 0 || pcs < (p.maxQtyPerUnit ?? 1)) return 'empty';
  const r = reachMin(pcs, p);
  if (r < p.cycleMin) return 'critical';
  if (r < p.wbzMin) return 'low';
  return 'ok';
}
