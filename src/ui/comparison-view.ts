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
