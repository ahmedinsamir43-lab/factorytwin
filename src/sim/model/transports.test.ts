import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const load = (rel: string): Scenario =>
  scenarioSchema.parse(JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf-8')));
const demo = load('../../../scenarios/demo-cockpit.json');

describe('Transportjournal und Von-Nach-Matrix (US-305)', () => {
  // ohne Einschwingphase: Zugänge seit Simulationsbeginn = Zugänge im Auswertungszeitraum
  const s: Scenario = {
    ...demo,
    experiment: { ...demo.experiment, warmUpS: 0, runLengthS: 8 * 3600 },
  };
  const r = new FactoryModel(s, new RngStreams(11, 0)).run();
  const qty = new Map(s.parts.map((p) => [p.partNo, p.qtyPerContainer]));
  // unbegrenzte Plätze buchen Zugänge ohne Transport (A-10)
  const unlimited = new Set(
    s.supply.flatMap((p) => (p.kind === 'unlimited' ? [`${p.pointOfUseId}/${p.partNo}`] : [])),
  );

  it('Vollgut je Verbauort und Supermarkt stimmt mit den Zugängen der Plätze überein', () => {
    const received = new Map<string, number>();
    for (const c of r.conservation) {
      const [obj = '', partNo = ''] = c.slotKey.split('/');
      const o = s.layout.objects.find((x) => x.id === obj);
      if (!o || !['lineRack', 'stagingArea', 'supermarket'].includes(o.type)) continue;
      if (unlimited.has(c.slotKey)) continue;
      received.set(obj, (received.get(obj) ?? 0) + c.receivedPcs / (qty.get(partNo) ?? 1));
    }
    expect(received.size).toBeGreaterThan(0);
    for (const [obj, lt] of received) {
      const booked = r.transports
        .filter((t) => t.to === obj && t.load === 'full')
        .reduce((a, t) => a + t.lt, 0);
      expect(booked, obj).toBeCloseTo(lt, 9);
    }
  });

  it('Beziehungen sind eindeutig, Entfernungen endlich und Fahrten ≤ LT', () => {
    const keys = r.transports.map((t) => `${t.from}|${t.to}|${t.load}|${t.vehicleKind}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.transports.length).toBeGreaterThan(0);
    for (const t of r.transports) {
      expect(t.lt).toBeGreaterThan(0);
      expect(t.trips).toBeGreaterThan(0);
      expect(t.trips).toBeLessThanOrEqual(t.lt);
      expect(Number.isFinite(t.distanceM)).toBe(true);
      expect(t.distanceM).toBeGreaterThanOrEqual(0);
    }
    // Routenzug versorgt die Linie mit Vollgut und nimmt Leergut zurück
    expect(r.transports.some((t) => t.vehicleKind === 'tugger' && t.load === 'full')).toBe(true);
    expect(r.transports.some((t) => t.vehicleKind === 'tugger' && t.load === 'empty')).toBe(true);
  });

  it('Journal ist reproduzierbar (gleicher Ereignis-Hash und gleiche Beziehungen)', () => {
    const a = new FactoryModel(s, new RngStreams(11, 0)).run();
    expect(a.eventLogHash).toBe(r.eventLogHash);
    expect(a.transports).toEqual(r.transports);
  });

  it('Einschwingphase: Journal beginnt mit dem Auswertungszeitraum', () => {
    const w: Scenario = {
      ...demo,
      experiment: { ...demo.experiment, warmUpS: 2 * 3600, runLengthS: 2 * 3600 },
    };
    const rw = new FactoryModel(w, new RngStreams(11, 0)).run();
    const full = rw.transports.filter((t) => t.load === 'full').reduce((a, t) => a + t.lt, 0);
    const longer = r.transports.filter((t) => t.load === 'full').reduce((a, t) => a + t.lt, 0);
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThan(longer);
  });
});
