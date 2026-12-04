import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../schema/scenario';
import { describeChanges } from './scenario-diff';

const demo = scenarioSchema.parse(demoJson);

describe('Änderungen zwischen Variante A und B (US-303)', () => {
  it('gleiche Szenarien: keine Änderung; Metadaten und Versuchsrahmen zählen nicht', () => {
    const b = structuredClone(demo);
    b.meta.name = 'Variante B';
    b.experiment.replications = 20;
    expect(describeChanges(demo, b)).toEqual([]);
  });

  it('Layoutobjekte: verschoben, hinzugefügt, entfernt je ID', () => {
    const b = structuredClone(demo);
    const [first, second] = b.layout.objects;
    if (!first || !second) throw new Error('Demo ohne Objekte');
    first.rect = { ...first.rect, x: first.rect.x + 1 };
    b.layout.objects = b.layout.objects.filter((o) => o.id !== second.id);
    b.layout.objects.push({ ...structuredClone(second), id: 'NEU-1' });
    const c = describeChanges(demo, b);
    expect(c).toEqual([
      { section: 'layout.objects', added: ['NEU-1'], removed: [second.id], changed: [first.id] },
    ]);
  });

  it('Abschnitte ohne ID-Listen werden als Ganzes erkannt', () => {
    const b = structuredClone(demo);
    b.control = { ...b.control, forkliftDispatch: 'fcfs' };
    expect(describeChanges(demo, b)).toEqual([
      { section: 'control', added: [], removed: [], changed: [] },
    ]);
  });

  it('Versorgungsprinzipien und Stückliste werden über die Sachnummer zugeordnet', () => {
    const b = structuredClone(demo);
    const kanban = b.supply.find((x) => x.kind === 'kanban');
    if (kanban?.kind !== 'kanban') throw new Error('Demo ohne Kanban');
    kanban.cards += 1;
    const c = describeChanges(demo, b);
    expect(c).toHaveLength(1);
    expect(c[0]?.section).toBe('supply');
    expect(c[0]?.changed).toEqual([`${kanban.partNo}/${kanban.pointOfUseId}`]);
  });
});
