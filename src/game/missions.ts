import { missionSchema, type Mission } from './mission';

/**
 * Kostensätze der Fahrzeugarten in den Missionen (A-72): Investition je Fahrzeug und
 * Betriebskosten je Betriebsstunde (Energie, Wartung, Versicherung; ohne Personal).
 */
const VEHICLE_COSTS = {
  tugger: { investEur: 60_000, operatingEurPerH: 6 },
  forklift: { investEur: 35_000, operatingEurPerH: 5 },
  // Gabelhub-FTS für GLT (A-51) einschließlich anteiliger Systemkosten (Logistik-Review US-402)
  agv: { investEur: 130_000, operatingEurPerH: 4 },
} as const;

const STATIONS = ['010', '020', '030', '040', '050', '060', '070'].map((n) => `OBJ-ST-${n}`);
/** Montagestationen, Lager und Wareneingang bleiben in allen Missionen fest (Fokus Logistik). */
const FIXED = { kind: 'fixedObjects', objectIds: [...STATIONS, 'STO-1', 'DOCK-1'] } as const;
const SCORING = { goalPoints: 600, costPoints: 300, costSpan: 0.1, budgetPoints: 100 } as const;

/**
 * Vier Missionen auf dem Demo-Szenario (US-402, A-75; Störereignis US-403, A-78). Zielwerte sind mit 10 Replikationen
 * kalibriert: Die Ausgangslage verfehlt jedes Ziel, mindestens ein Lösungsweg erreicht alle
 * (Prüfung in `missions.test.ts`).
 */
export const MISSIONS: readonly Mission[] = [
  {
    // S-1 des Demo-Szenarios: Kanban-Kreis Airbag LL mit 10 statt 14 Karten
    id: 'missing-parts',
    baselineScenarioId: 'demo-cockpit',
    vehicleCosts: VEHICLE_COSTS,
    goals: [
      { kpi: 'throughputPerH', op: '>=', target: 1.05, relativeToBaseline: true },
      { kpi: 'stopMissingPartMin', op: '<=', target: 30, relativeToBaseline: false },
    ],
    constraints: [
      { kind: 'maxBudget', eur: 500 },
      { kind: 'maxVehicles', vehicleKind: 'tugger', count: 1 },
      { kind: 'maxHeadcount', role: 'tuggerDriver', count: 1 },
      { kind: 'shiftPlanFixed' },
      FIXED,
    ],
    scoring: SCORING,
  },
  {
    // Logistikkosten je Einheit senken, ohne den Staplerpool zu überlasten (A-75): Personalabbau
    // ist die Falle, Versorgungssicherheit (mehr Einheiten bei gleichen Kosten) der Lösungsweg
    id: 'logistics-cost',
    baselineScenarioId: 'demo-cockpit',
    vehicleCosts: VEHICLE_COSTS,
    goals: [
      { kpi: 'game.logisticsCostEurPerUnit', op: '<=', target: 0.94, relativeToBaseline: true },
      { kpi: 'forklift.utilization', op: '<=', target: 0.85, relativeToBaseline: false },
      { kpi: 'stopMissingPartMin', op: '<=', target: 30, relativeToBaseline: false },
    ],
    constraints: [
      { kind: 'maxBudget', eur: 2_000 },
      { kind: 'maxVehicles', vehicleKind: 'tugger', count: 1 },
      { kind: 'maxHeadcount', role: 'tuggerDriver', count: 1 },
      { kind: 'maxHeadcount', role: 'forkliftDriver', count: 6 },
      { kind: 'shiftPlanFixed' },
      FIXED,
    ],
    scoring: SCORING,
  },
  {
    // Bestand am Band senken: kürzerer Routenzugzyklus erlaubt weniger Karten (A-06), ohne
    // Fehlteile und ohne Überlast des Routenzugs (A-75)
    id: 'line-stock',
    baselineScenarioId: 'demo-cockpit',
    vehicleCosts: VEHICLE_COSTS,
    goals: [
      { kpi: 'stock.lineSideLtMean', op: '<=', target: 0.9, relativeToBaseline: true },
      { kpi: 'stopMissingPartMin', op: '<=', target: 30, relativeToBaseline: false },
      { kpi: 'tugger.utilization', op: '<=', target: 0.85, relativeToBaseline: false },
    ],
    constraints: [
      { kind: 'maxBudget', eur: 0 },
      { kind: 'maxVehicles', vehicleKind: 'tugger', count: 1 },
      { kind: 'maxHeadcount', role: 'tuggerDriver', count: 1 },
      { kind: 'maxHeadcount', role: 'picker', count: 1 },
      { kind: 'shiftPlanFixed' },
      FIXED,
    ],
    scoring: SCORING,
  },
  {
    // US-403: Routenzugausfall von 60 min nach 8 h Auswertung (Mo 17:30). Robustheit verlangt
    // gezielte Puffer an den Schnelldrehern, nicht pauschal mehr Karten (A-78)
    id: 'tugger-outage',
    baselineScenarioId: 'demo-cockpit',
    vehicleCosts: VEHICLE_COSTS,
    disruptions: [{ kind: 'vehicleDown', vehicleId: 'RZ-1', atS: 41_400, durationS: 3_600 }],
    goals: [
      { kpi: 'stopMissingPartMin', op: '<=', target: 25, relativeToBaseline: false },
      { kpi: 'throughputPerH', op: '>=', target: 1.1, relativeToBaseline: true },
      { kpi: 'stock.lineSideLtMean', op: '<=', target: 1.5, relativeToBaseline: true },
    ],
    constraints: [
      { kind: 'maxBudget', eur: 800 },
      { kind: 'maxVehicles', vehicleKind: 'tugger', count: 1 },
      { kind: 'maxHeadcount', role: 'tuggerDriver', count: 1 },
      { kind: 'shiftPlanFixed' },
      FIXED,
    ],
    scoring: SCORING,
  },
].map((m) => missionSchema.parse(m));

export const missionById = (id: string) => MISSIONS.find((m) => m.id === id);
