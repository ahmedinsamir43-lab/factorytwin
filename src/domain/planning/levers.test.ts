import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../schema/scenario';
import {
  addVehicle,
  baseHeadcount,
  canRemoveVehicle,
  fleetCount,
  hasSpecificStaffing,
  removeVehicle,
  setBaseHeadcount,
  setKanbanCards,
  setTuggerCycle,
} from './levers';

const demo = (): Scenario =>
  scenarioSchema.parse(
    JSON.parse(
      readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
    ),
  );

const slot = (s: Scenario, objectId: string, partNo: string) => {
  const o = s.layout.objects.find((x) => x.id === objectId);
  if (!o || o.type !== 'lineRack') throw new Error(objectId);
  return o.slots.find((x) => x.partNo === partNo);
};
const cards = (s: Scenario, objectId: string, partNo: string) => {
  const p = s.supply.find(
    (x) => x.kind === 'kanban' && x.pointOfUseId === objectId && x.partNo === partNo,
  );
  return p?.kind === 'kanban' ? p.cards : undefined;
};

describe('Planungshebel (US-402)', () => {
  it('Kartenzahl: Anfangsbestand höchstens Kartenzahl, Platzkapazität wächst mit, Mindestzahl', () => {
    const s = demo();
    setKanbanCards(s, 'LR-050', '81-6002', 4);
    expect(cards(s, 'LR-050', '81-6002')).toBe(4);
    expect(slot(s, 'LR-050', '81-6002')).toMatchObject({ initialFullLT: 4, maxFullLT: 9 });
    setKanbanCards(s, 'LR-050', '81-6002', 12);
    expect(slot(s, 'LR-050', '81-6002')).toMatchObject({ initialFullLT: 4, maxFullLT: 12 });
    // Auslöser onEmpty: mindestens 2 Karten (Zweibehälterprinzip)
    setKanbanCards(s, 'LR-050', '81-6002', 0);
    expect(cards(s, 'LR-050', '81-6002')).toBe(2);
    expect(scenarioSchema.safeParse(s).success).toBe(true);
  });

  it('Routenzugzyklus auf 5-min-Raster und Grenzen 10 … 120 min', () => {
    const s = demo();
    setTuggerCycle(s, 'RZ-ROUTE-1', 22);
    expect(s.tuggerRoutes[0]?.cycle.intervalS).toBe(20 * 60);
    setTuggerCycle(s, 'RZ-ROUTE-1', 3);
    expect(s.tuggerRoutes[0]?.cycle.intervalS).toBe(10 * 60);
    setTuggerCycle(s, 'RZ-ROUTE-1', 500);
    expect(s.tuggerRoutes[0]?.cycle.intervalS).toBe(120 * 60);
  });

  it('Grundbesetzung je Rolle; spezifischere Regeln erkennbar', () => {
    const s = demo();
    expect(baseHeadcount(s, 'forkliftDriver')).toBe(6);
    setBaseHeadcount(s, 'forkliftDriver', 4);
    expect(baseHeadcount(s, 'forkliftDriver')).toBe(4);
    expect(hasSpecificStaffing(s, 'picker')).toBe(false);
    s.personnel?.staffing.push({ shiftTypeId: 'N', weekday: '*', headcount: { picker: 2 } });
    expect(hasSpecificStaffing(s, 'picker')).toBe(true);
    setBaseHeadcount(s, 'picker', -3);
    expect(baseHeadcount(s, 'picker')).toBe(0);
  });

  it('Fahrzeuge: Stapler und FTS hinzufügen und entfernen, Routenzug und letzter Stapler bleiben', () => {
    const s = demo();
    expect(addVehicle(s, 'VT-STA')).toBe('STA-7');
    expect(fleetCount(s, 'VT-STA')).toBe(7);
    expect(addVehicle(s, 'VT-FTS')).toBe('FTS-1');
    expect(s.fleet.find((v) => v.id === 'FTS-1')?.homeAccessPointId).toBe('AP-STO-1');
    expect(addVehicle(s, 'VT-RZ')).toBeUndefined();
    expect(canRemoveVehicle(s, 'VT-RZ')).toBe(false);
    expect(removeVehicle(s, 'VT-FTS')).toBe('FTS-1');
    expect(canRemoveVehicle(s, 'VT-FTS')).toBe(false);
    while (canRemoveVehicle(s, 'VT-STA')) removeVehicle(s, 'VT-STA');
    expect(fleetCount(s, 'VT-STA')).toBe(1);
    expect(scenarioSchema.safeParse(s).success).toBe(true);
  });
});
