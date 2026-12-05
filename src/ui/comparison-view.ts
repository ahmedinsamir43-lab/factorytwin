import type { Scenario } from '../domain/schema/scenario';
import type { MessageKey } from '../i18n';
import type { PairedKpi } from '../sim/experiment/compare';
import type { KpiDef } from './kpi-defs';

export type Verdict = 'better' | 'worse' | 'different' | 'none';

/**
 * Bewertung einer Kennzahl im Variantenvergleich (US-303): Schließt das KI der Differenz 0 aus,
 * ist B je nach günstiger Richtung günstiger oder ungünstiger; ohne Zielrichtung nur
 * „verschieden“. Sonst kein signifikanter Unterschied.
 */
export function verdictOf(k: PairedKpi, def: Pick<KpiDef, 'better'>): Verdict {
  if (!k.diff.significant) return 'none';
  if (!def.better) return 'different';
  const up = k.diff.mean > 0;
  return up === (def.better === 'higher') ? 'better' : 'worse';
}

const SECTIONS = new Set([
  'layout.objects',
  'layout.ways',
  'layout.obstacles',
  'layout.size',
  'supply',
  'fleet',
  'tuggerRoutes',
  'lines',
  'parts',
  'products',
  'bom',
  'catalog',
  'inbound',
  'calendar',
  'disruptions',
  'personnel',
  'economics',
  'control',
  'program',
  'rules',
]);

/** Übersetzungsschlüssel eines Szenarioabschnitts; unbekannte Abschnitte erscheinen mit ihrem Namen. */
export function sectionKey(section: string): MessageKey | undefined {
  return SECTIONS.has(section) ? (`cmp.section.${section}` as MessageKey) : undefined;
}

/**
 * Relevanzschwellen (Projektkonvention, Logistik-Review US-303): Gemeinsame Zufallszahlen machen
 * auch sehr kleine Differenzen signifikant. Unterhalb von 1 % relativ bzw. 0,5 Prozentpunkten
 * bei Anteilen gilt ein signifikanter Unterschied als gering.
 */
export const MINOR_REL = 0.01;
export const MINOR_PP = 0.005;

export function isMinor(k: PairedKpi, def: Pick<KpiDef, 'format'>): boolean {
  if (def.format === 'pct') return Math.abs(k.diff.mean) < MINOR_PP;
  return k.rel !== undefined && Math.abs(k.rel) < MINOR_REL;
}

/** Median des Varianzverhältnisses Var(B − A) / (Var A + Var B) als Wirksamkeit der CRN. */
export function medianVarianceRatio(
  result: Readonly<Record<string, PairedKpi>>,
): number | undefined {
  const r = Object.values(result)
    .map((k) => k.varianceRatio)
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b);
  if (r.length === 0) return undefined;
  const m = Math.floor(r.length / 2);
  return r.length % 2 === 1 ? (r[m] ?? 0) : ((r[m - 1] ?? 0) + (r[m] ?? 0)) / 2;
}

/** Ressourceneinsatz einer Variante: Fahrzeuge je Typ und belegte Grundfläche der Layoutobjekte. */
export function resourcesOf(s: Scenario): { vehicles: Map<string, number>; occupiedM2: number } {
  const names = new Map(s.catalog.vehicleTypes.map((v) => [v.id, v.name]));
  const vehicles = new Map<string, number>();
  for (const v of s.fleet) {
    const name = names.get(v.typeId) ?? v.typeId;
    vehicles.set(name, (vehicles.get(name) ?? 0) + 1);
  }
  const occupiedM2 = s.layout.objects.reduce((sum, o) => sum + o.rect.w * o.rect.h, 0);
  return { vehicles, occupiedM2 };
}
