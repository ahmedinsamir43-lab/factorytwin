import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { scenarioSchema } from '../domain/schema/scenario';
import { HISTORY_LIMIT, useScenarioStore } from './scenario-store';

const demo = scenarioSchema.parse(
  JSON.parse(readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8')),
);
const obj = (id: string) =>
  useScenarioStore.getState().scenario?.layout.objects.find((o) => o.id === id);

describe('Szenario-Store (Editor)', () => {
  beforeEach(() => {
    useScenarioStore.getState().load(structuredClone(demo));
  });

  it('Verschieben rastet auf 1 m ein und bleibt in der Halle', () => {
    useScenarioStore.getState().moveObject('SM-1', 3.4, 2.6);
    expect(obj('SM-1')?.rect).toMatchObject({ x: 3, y: 3 });
    useScenarioStore.getState().moveObject('SM-1', 500, -10);
    expect(obj('SM-1')?.rect).toMatchObject({ x: 60, y: 0 });
  });

  it('Undo/Redo stellt Zustände exakt wieder her', () => {
    const before = structuredClone(useScenarioStore.getState().scenario);
    const s = useScenarioStore.getState();
    s.moveObject('SM-1', 0, 0);
    s.rotateObject('LR-010');
    expect(obj('LR-010')?.rotation).toBe(90);
    expect(obj('LR-010')?.rect).toMatchObject({ w: 2, h: 4 });
    useScenarioStore.getState().undo();
    useScenarioStore.getState().undo();
    expect(useScenarioStore.getState().scenario).toEqual(before);
    useScenarioStore.getState().redo();
    expect(obj('SM-1')?.rect).toMatchObject({ x: 0, y: 0 });
    expect(useScenarioStore.getState().future).toHaveLength(1);
  });

  it('Löschen entfernt abhängige Versorgungseinträge, das Szenario bleibt schemagültig', () => {
    useScenarioStore.getState().deleteObject('LR-040');
    const sc = useScenarioStore.getState().scenario;
    expect(sc?.supply.some((p) => p.pointOfUseId === 'LR-040')).toBe(false);
    const r = scenarioSchema.safeParse(sc);
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual([]);
  });

  it('Verkehrsweg anlegen und löschen', () => {
    const n = useScenarioStore.getState().scenario?.layout.ways.length ?? 0;
    useScenarioStore.getState().addWay({ x: 5, y: 45 }, { x: 15, y: 45 });
    const ways = useScenarioStore.getState().scenario?.layout.ways ?? [];
    expect(ways).toHaveLength(n + 1);
    const added = ways[ways.length - 1];
    expect(added?.id).toBe(`W-${String(n + 1)}`);
    expect(scenarioSchema.safeParse(useScenarioStore.getState().scenario).success).toBe(true);
    useScenarioStore.getState().deleteWay(added?.id ?? '');
    expect(useScenarioStore.getState().scenario?.layout.ways).toHaveLength(n);
  });

  it('Routenstart (Supermarkt-Bahnhof) ist nicht löschbar', () => {
    expect(useScenarioStore.getState().canDelete('SM-1')).toBe(false);
    useScenarioStore.getState().deleteObject('SM-1');
    expect(obj('SM-1')).toBeDefined();
    expect(useScenarioStore.getState().canDelete('UNBEKANNT')).toBe(false);
  });

  it('meldet Regelverstöße nach jeder Änderung', () => {
    expect(useScenarioStore.getState().violations).toEqual([]);
    useScenarioStore.getState().moveObject('LR-010', 21, 33);
    expect(useScenarioStore.getState().violations.length).toBeGreaterThan(0);
    useScenarioStore.getState().undo();
    expect(useScenarioStore.getState().violations).toEqual([]);
  });

  it('wirkungslose Befehle erzeugen keinen Historieneintrag; Historie ist begrenzt', () => {
    useScenarioStore.getState().moveObject('UNBEKANNT', 1, 1);
    expect(useScenarioStore.getState().past).toHaveLength(0);
    for (let i = 0; i < HISTORY_LIMIT + 5; i++)
      useScenarioStore.getState().moveObject('SM-1', i % 2, 0);
    expect(useScenarioStore.getState().past.length).toBeLessThanOrEqual(HISTORY_LIMIT);
    useScenarioStore.getState().load(structuredClone(demo));
    useScenarioStore.getState().undo();
    useScenarioStore.getState().redo();
    expect(useScenarioStore.getState().past).toHaveLength(0);
  });
});

describe('Platzieren und Wege bearbeiten (US-106/US-107)', () => {
  beforeEach(() => {
    useScenarioStore.getState().load(structuredClone(demo));
  });

  it.each(['buffer', 'parking', 'emptiesArea', 'lineRack', 'supermarket', 'station'] as const)(
    'platziert %s schemagültig und rückgängig machbar',
    (kind) => {
      const n = useScenarioStore.getState().scenario?.layout.objects.length ?? 0;
      const id = useScenarioStore.getState().addObject(kind, 2, 44);
      expect(obj(id ?? '')).toBeDefined();
      const r = scenarioSchema.safeParse(useScenarioStore.getState().scenario);
      expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual([]);
      useScenarioStore.getState().undo();
      expect(useScenarioStore.getState().scenario?.layout.objects).toHaveLength(n);
    },
  );

  it('Breite, Richtung und Nutzung eines Wegs sind änderbar', () => {
    useScenarioStore.getState().updateWay('W-N', { widthM: 4, direction: 'both', usage: 'mixed' });
    const w = useScenarioStore.getState().scenario?.layout.ways.find((x) => x.id === 'W-N');
    expect(w).toMatchObject({ widthM: 4, direction: 'both', usage: 'mixed' });
  });
});
