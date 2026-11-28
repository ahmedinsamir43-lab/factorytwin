import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from './scenario';

const demoText = readFileSync(
  new URL('../../../scenarios/demo-cockpit.json', import.meta.url),
  'utf-8',
);
const demo = (): Scenario => JSON.parse(demoText) as Scenario;

function issuesOf(s: unknown): string[] {
  const r = scenarioSchema.safeParse(s);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

describe('Szenario-Schema', () => {
  it('das Demo-Szenario v0 ist gültig', () => {
    expect(issuesOf(demo())).toEqual([]);
  });

  it('erkennt verletzte referenzielle Integrität mit Pfad', () => {
    const s = demo();
    const bom0 = s.bom[0];
    const part0 = s.parts[0];
    const route0 = s.tuggerRoutes[0];
    const stop0 = route0?.stops[0];
    if (!bom0 || !part0 || !route0 || !stop0) throw new Error('Demo unvollständig');
    bom0.partNo = 'XX-UNBEKANNT';
    part0.containerTypeId = 'KLT-9999';
    stop0.accessPointId = 'AP-FEHLT';
    const fleet0 = s.fleet[0];
    if (fleet0) fleet0.typeId = 'VT-FEHLT';
    const issues = issuesOf(s);
    expect(issues.some((i) => i.startsWith('bom.0.partNo'))).toBe(true);
    expect(issues.some((i) => i.startsWith('parts.0.containerTypeId'))).toBe(true);
    expect(issues.some((i) => i.startsWith('tuggerRoutes.0.stops.0'))).toBe(true);
    expect(issues.some((i) => i.startsWith('fleet.0.typeId'))).toBe(true);
  });

  it('prüft Mixanteile, Hallengrenzen, doppelte IDs und Kartenanzahl', () => {
    const s = demo();
    const p0 = s.products[0];
    const o0 = s.layout.objects[0];
    const o1 = s.layout.objects[1];
    const kanban = s.supply.find((p) => p.kind === 'kanban');
    if (!p0 || !o0 || !o1 || kanban?.kind !== 'kanban') throw new Error('Demo unvollständig');
    p0.mixShare += 0.1;
    o0.rect.x = 79;
    o1.id = o0.id;
    kanban.cards = 99;
    const issues = issuesOf(s).join('\n');
    expect(issues).toMatch(/Mixanteile/);
    expect(issues).toMatch(/außerhalb der Halle/);
    expect(issues).toMatch(/mehrfach vergeben/);
    expect(issues).toMatch(/übersteigt Regalkapazität/);
  });

  it('prüft Verbauort, Quelle und Route der Kanban-Regelkreise', () => {
    const s = demo();
    const k = s.supply.find((p) => p.kind === 'kanban');
    if (k?.kind !== 'kanban') throw new Error('Demo unvollständig');
    k.pointOfUseId = 'SM-1';
    k.sourceId = 'LR-010';
    k.tuggerRouteId = 'R-FEHLT';
    const issues = issuesOf(s).join('\n');
    expect(issues).toMatch(/kein Linienregal/);
    expect(issues).toMatch(/kein Supermarkt/);
    expect(issues).toMatch(/unbekannte Route/);
  });

  it('weist schräge und entartete Verkehrswege sowie fehlerhafte Pufferlisten zurück', () => {
    const s = demo();
    const w0 = s.layout.ways[0];
    const w1 = s.layout.ways[1];
    const line = s.lines[0];
    if (!w0 || !w1 || !line) throw new Error('Demo unvollständig');
    w0.to = { x: w0.from.x + 5, y: w0.from.y + 5 };
    w1.to = { ...w1.from };
    line.buffersBetween = [1, 2];
    const issues = issuesOf(s).join('\n');
    expect(issues).toMatch(/achsparallel/);
    expect(issues).toMatch(/Länge > 0/);
    expect(issues).toMatch(/buffersBetween/);
  });

  it('prüft Linienregale und Stationsobjekte', () => {
    const s = demo();
    const rack = s.layout.objects.find((o) => o.type === 'lineRack');
    const station = s.layout.objects.find((o) => o.type === 'station');
    if (rack?.type !== 'lineRack' || station?.type !== 'station')
      throw new Error('Demo unvollständig');
    const slot = rack.slots[0];
    if (!slot) throw new Error('Demo unvollständig');
    slot.initialFullLT = slot.maxFullLT + 1;
    slot.partNo = 'XX';
    rack.stationId = 'ST-999';
    station.lineId = 'L-999';
    const issues = issuesOf(s).join('\n');
    expect(issues).toMatch(/Anfangsbestand/);
    expect(issues).toMatch(/unbekannte Station ST-999/);
    expect(issues).toMatch(/unbekannte Linie L-999/);
    expect(issues).toMatch(/unbekannte Sachnummer XX/);
  });

  it('weist eine falsche Schemaversion zurück', () => {
    expect(issuesOf({ ...demo(), schemaVersion: 2 }).length).toBeGreaterThan(0);
  });
});

describe('GLT-Bereitstellflächen', () => {
  it('nehmen nur unbegrenzt verfügbare Teile auf, Kanban erfordert ein Linienregal', () => {
    const s = demo();
    s.supply.push({ kind: 'unlimited', partNo: '81-2001', pointOfUseId: 'SM-1' });
    const k = s.supply.find((p) => p.kind === 'kanban');
    if (k?.kind !== 'kanban') throw new Error('Demo unvollständig');
    k.pointOfUseId = 'BF-010';
    const issues = issuesOf(s).join('\n');
    expect(issues).toMatch(/weder Linienregal noch GLT-Bereitstellfläche/);
    expect(issues).toMatch(/BF-010 ist kein Linienregal/);
  });

  it('das Demo-Szenario führt GLT ausschließlich auf Bereitstellflächen', () => {
    const s = demo();
    const glt = new Set(
      s.parts
        .filter(
          (p) => s.catalog.containerTypes.find((c) => c.id === p.containerTypeId)?.class === 'GLT',
        )
        .map((p) => p.partNo),
    );
    for (const o of s.layout.objects) {
      if (o.type === 'lineRack') for (const sl of o.slots) expect(glt.has(sl.partNo)).toBe(false);
      if (o.type === 'stagingArea') for (const sl of o.slots) expect(glt.has(sl.partNo)).toBe(true);
    }
  });

  describe('JIS-Versorgung (US-208)', () => {
    it('prüft Sachnummern, Verbauort, Dock und Stapler', () => {
      const s = demo();
      const j = s.supply.find((p) => p.kind === 'jis');
      if (j?.kind !== 'jis') throw new Error('Demo ohne JIS');
      j.partNos = [...j.partNos, '99-0000'];
      j.pointOfUseId = 'LR-010';
      j.dockId = 'STO-1';
      const issues = issuesOf(s).join('\n');
      expect(issues).toMatch(/unbekannte Sachnummer 99-0000/);
      expect(issues).toMatch(/LR-010 ist keine GLT-Bereitstellfläche/);
      expect(issues).toMatch(/STO-1 ist kein Dock/);
    });
  });
});
