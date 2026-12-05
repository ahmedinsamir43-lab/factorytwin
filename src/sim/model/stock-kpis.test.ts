import { describe, expect, it } from 'vitest';
import demoJson from '../../../scenarios/demo-cockpit.json';
import { slotPlanning } from '../../domain/planning/slot-planning';
import { scenarioSchema } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(demoJson);
const short = { ...demo, experiment: { ...demo.experiment, warmUpS: 7200, runLengthS: 21600 } };

describe('Bestandskennzahlen je Versorgungsbereich (A-64)', () => {
  it('stimmen mit den Platzwerten aus stockMean, stockMin und stockEmptyS überein', () => {
    const r = new FactoryModel(short, new RngStreams(2026, 0)).run();
    const objects = new Map(short.layout.objects.map((o) => [o.id, o]));
    const unlimited = new Set(
      short.supply
        .filter((p) => p.kind === 'unlimited')
        .map((p) => `${p.pointOfUseId}/${p.partNo}`),
    );
    const qty = new Map(short.parts.map((p) => [p.partNo, p.qtyPerContainer]));
    const planning = slotPlanning(short);
    let line = 0;
    let sm = 0;
    let empty = 0;
    let reach = Number.POSITIVE_INFINITY;
    for (const [key, mean] of Object.entries(r.stockMean)) {
      if (unlimited.has(key)) continue;
      const [objId = '', partNo = ''] = key.split('/');
      const type = objects.get(objId)?.type;
      const lt = mean / (qty.get(partNo) ?? 1);
      if (type === 'supermarket') sm += lt;
      if (type === 'lineRack' || type === 'stagingArea') {
        line += lt;
        empty += r.stockEmptyS[key] ?? 0;
        const p = planning.get(key);
        if (p && p.planPcsPerMin > 0)
          reach = Math.min(reach, (r.stockMin[key] ?? 0) / p.planPcsPerMin);
      }
    }
    expect(r.kpis['stock.lineSideLtMean']).toBeCloseTo(line, 9);
    expect(r.kpis['stock.supermarketLtMean']).toBeCloseTo(sm, 9);
    expect(r.kpis['stock.lineSideEmptyMin']).toBeCloseTo(empty / 60, 9);
    expect(r.kpis['stock.minReachMin']).toBeCloseTo(reach, 9);
    expect(line).toBeGreaterThan(0);
    expect(sm).toBeGreaterThan(0);
  });
});
