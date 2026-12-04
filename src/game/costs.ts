import type { LayoutObject, Scenario } from '../domain/schema/scenario';
import { kanbanKey } from '../domain/planning/levers';
import type { Mission } from './mission';

/**
 * Kostenmodell der Missionen (US-402, A-72). Kostenvergleichsrechnung je Auswertungszeitraum:
 * Personalkosten (Simulationskern, A-42/A-43), Betriebskosten der Fahrzeuge je Betriebsstunde
 * und Kapitalkosten der Investitionen gegenüber der Ausgangslage (lineare kalkulatorische
 * Abschreibung und kalkulatorische Zinsen auf das durchschnittlich gebundene Kapital I/2; zur
 * Kostenvergleichsrechnung z. B. Wöhe/Döring 2020, Abschn. 5.2 [Quelle prüfen]).
 */
export const COST_RATES = {
  /** Wiederbeschaffungspreis je Ladungsträger in EUR (Annahme). */
  containerEur: { KLT: 20, GLT: 250 } as Readonly<Record<'KLT' | 'GLT', number>>,
  /** Preis je Objekt in EUR (Annahme). */
  objectEur: {
    station: 250_000,
    lineRack: 1_500,
    buffer: 1_000,
    dock: 40_000,
  } as Readonly<Partial<Record<LayoutObject['type'], number>>>,
  /** Preis je m² Grundfläche in EUR für flächige Bereiche (Annahme). */
  objectEurPerM2: {
    supermarket: 400,
    storage: 150,
    stagingArea: 50,
    emptiesArea: 50,
    shipping: 50,
    parking: 30,
  } as Readonly<Partial<Record<LayoutObject['type'], number>>>,
  /** Umsetzen eines bestehenden Objekts (Verschieben oder Drehen): Anteil am Neupreis. */
  relocationShare: 0.2,
  /** Neuer Verkehrsweg: Bodenmarkierung beidseitig je m Länge (Annahme). */
  wayEurPerM: 20,
  /**
   * Nutzungsdauer in Jahren je Investitionsart (Annahme). Fahrzeuge 6 J.: Die AfA-Tabelle
   * unterstellt Einschichtbetrieb [Quelle prüfen], im Dreischichtbetrieb sind 4–6 J. üblich
   * (Erfahrungswert, Logistik-Review US-402). Umsetzen ist kein Anlagegut und wird über den
   * Planungshorizont von 5 J. verteilt.
   */
  lifeYears: { vehicle: 6, container: 5, object: 10, relocation: 5, way: 5 },
  /** Kalkulatorischer Zinssatz p. a. (Annahme). */
  interestRate: 0.06,
  /** Arbeitstage je Jahr, auf die die Kapitalkosten verteilt werden (Annahme: 5-Tage-Woche). */
  workingDaysPerYear: 250,
} as const;

export type InvestmentKind = keyof typeof COST_RATES.lifeYears;

/** Einzelposten einer Investition gegenüber der Ausgangslage. */
export interface InvestmentItem {
  readonly kind: InvestmentKind;
  /** Fahrzeug-, Objekt- oder Weg-ID bzw. `<Verbauort>/<Sachnummer>` für Ladungsträger. */
  readonly ref: string;
  readonly qty: number;
  readonly unitEur: number;
  readonly eur: number;
}

function objectPrice(o: LayoutObject): number {
  const each = COST_RATES.objectEur[o.type];
  if (each !== undefined) return each;
  return (COST_RATES.objectEurPerM2[o.type] ?? 0) * o.rect.w * o.rect.h;
}

const wayLength = (w: Scenario['layout']['ways'][number]) =>
  Math.abs(w.to.x - w.from.x) + Math.abs(w.to.y - w.from.y);

/**
 * Investitionen des Kandidaten gegenüber der Ausgangslage: neue Fahrzeuge, zusätzliche
 * Kanban-Ladungsträger, neue und umgesetzte Objekte, neue Verkehrswege. Abgänge werden nicht
 * gutgeschrieben (Restwert bleibt unberücksichtigt, A-72).
 */
export function investments(baseline: Scenario, candidate: Scenario): InvestmentItem[] {
  const items: InvestmentItem[] = [];
  const push = (kind: InvestmentKind, ref: string, qty: number, unitEur: number) => {
    if (qty > 0 && unitEur > 0) items.push({ kind, ref, qty, unitEur, eur: qty * unitEur });
  };

  const baseFleet = new Set(baseline.fleet.map((v) => v.id));
  const typeCost = new Map(candidate.catalog.vehicleTypes.map((t) => [t.id, t.costs.investEur]));
  for (const v of candidate.fleet)
    if (!baseFleet.has(v.id)) push('vehicle', v.id, 1, typeCost.get(v.typeId) ?? 0);

  const classOf = new Map(candidate.catalog.containerTypes.map((c) => [c.id, c.class] as const));
  const partClass = new Map(
    candidate.parts.map((p) => [p.partNo, classOf.get(p.containerTypeId)] as const),
  );
  const baseCards = new Map<string, number>();
  for (const p of baseline.supply)
    if (p.kind === 'kanban') baseCards.set(kanbanKey(p.pointOfUseId, p.partNo), p.cards);
  for (const p of candidate.supply) {
    if (p.kind !== 'kanban') continue;
    const key = kanbanKey(p.pointOfUseId, p.partNo);
    const cls = partClass.get(p.partNo);
    push(
      'container',
      key,
      p.cards - (baseCards.get(key) ?? 0),
      cls ? COST_RATES.containerEur[cls] : 0,
    );
  }

  const baseObjects = new Map(baseline.layout.objects.map((o) => [o.id, o] as const));
  for (const o of candidate.layout.objects) {
    const b = baseObjects.get(o.id);
    if (!b) push('object', o.id, 1, objectPrice(o));
    else if (b.rect.x !== o.rect.x || b.rect.y !== o.rect.y || b.rotation !== o.rotation)
      push('relocation', o.id, 1, Math.round(objectPrice(b) * COST_RATES.relocationShare));
  }

  const baseWays = new Set(baseline.layout.ways.map((w) => w.id));
  for (const w of candidate.layout.ways)
    if (!baseWays.has(w.id)) push('way', w.id, wayLength(w), COST_RATES.wayEurPerM);
  return items;
}

export const investmentTotal = (items: readonly InvestmentItem[]) =>
  items.reduce((a, i) => a + i.eur, 0);

/** Kapitalkosten je Jahr: I/N + i · I/2 je Posten (lineare Abschreibung, Zinsen auf I/2). */
export function capitalCostPerYear(items: readonly InvestmentItem[]): number {
  return items.reduce(
    (a, it) => a + it.eur / COST_RATES.lifeYears[it.kind] + (COST_RATES.interestRate * it.eur) / 2,
    0,
  );
}

/** Fertige Einheiten aller Linien (wie `personnel.costEurPerUnit`). */
export function unitsOf(kpis: Readonly<Record<string, number>>): number {
  let n = 0;
  for (const [k, v] of Object.entries(kpis))
    if (k === 'finishedUnits' || k.endsWith('.finishedUnits')) n += v;
  return n;
}

/** Schlüssel der abgeleiteten Kostenkennzahlen; sie stehen Zielen wie Kernkennzahlen offen. */
export const COST_KPIS = [
  'game.costEurPerUnit',
  'game.logisticsCostEurPerUnit',
  'game.personnelCostEur',
  'game.vehicleCostEur',
  'game.capitalCostEur',
] as const;

/**
 * Kostenkennzahlen einer Replikation. Betriebskosten fallen je Fahrzeug des Fuhrparks und
 * Betriebsstunde an (`operatingH`, ohne Pausen und schichtfreie Zeit), Kapitalkosten anteilig
 * je Arbeitstag des Auswertungszeitraums.
 */
export function costKpis(
  kpis: Readonly<Record<string, number>>,
  scenario: Scenario,
  capitalPerYear: number,
): Record<(typeof COST_KPIS)[number], number> {
  const units = unitsOf(kpis);
  const opH = kpis['operatingH'] ?? scenario.experiment.runLengthS / 3600;
  const rate = new Map(scenario.catalog.vehicleTypes.map((t) => [t.id, t.costs.operatingEurPerH]));
  const vehicle = scenario.fleet.reduce((a, v) => a + (rate.get(v.typeId) ?? 0), 0) * opH;
  const days = scenario.experiment.runLengthS / 86_400;
  const capital = (capitalPerYear * days) / COST_RATES.workingDaysPerYear;
  const personnel = kpis['personnel.costEur'] ?? 0;
  const logisticsPersonnel = (kpis['personnel.logisticsCostEurPerUnit'] ?? 0) * units;
  const perUnit = (eur: number) => (units > 0 ? eur / units : Number.NaN);
  return {
    'game.costEurPerUnit': perUnit(personnel + vehicle + capital),
    'game.logisticsCostEurPerUnit': perUnit(logisticsPersonnel + vehicle + capital),
    'game.personnelCostEur': personnel,
    'game.vehicleCostEur': vehicle,
    'game.capitalCostEur': capital,
  };
}

/** Ausgangslage einer Mission: Kostensätze der Fahrzeugarten und Störereignisse übernehmen. */
export function prepareBaseline(scenario: Scenario, mission: Mission): Scenario {
  const s = structuredClone(scenario);
  for (const t of s.catalog.vehicleTypes) {
    const c = mission.vehicleCosts?.[t.kind];
    if (c) t.costs = { ...c };
  }
  if (mission.disruptions) s.disruptions = structuredClone(mission.disruptions);
  return s;
}
