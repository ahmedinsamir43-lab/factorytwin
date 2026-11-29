import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { RngStreams } from '../core/rng';
import { FactoryModel } from './factory-model';

const demo = scenarioSchema.parse(
  JSON.parse(
    readFileSync(new URL('../../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  ),
);
const run = (s: Scenario, rep = 0) => new FactoryModel(s, new RngStreams(7, rep)).run();

/** Sollfall: Airbag LL mit 14 Karten, die Linie läuft mit ≈ 50 Einheiten/h. */
function soll(): Scenario {
  const s = structuredClone(demo);
  // Torablauf nach A-35 isoliert prüfen: ohne Leergut-Rückverladung (US-210)
  for (const o of s.layout.objects) if (o.type === 'dock') delete o.emptiesFromId;
  for (const k of s.supply) {
    if (k.kind !== 'kanban' || k.partNo !== '81-5001-L') continue;
    k.cards = 14;
    const rack = s.layout.objects.find((o) => o.id === k.pointOfUseId);
    if (rack?.type === 'lineRack')
      for (const sl of rack.slots) if (sl.partNo === k.partNo) sl.initialFullLT = 14;
  }
  return s;
}

const dockOf = (s: Scenario) => {
  const d = s.layout.objects.find((o) => o.type === 'dock');
  if (d?.type !== 'dock') throw new Error('Dock fehlt');
  return d;
};

describe('Wareneingang mit Torbindung, WE-Zone und Lagerkapazität (A-30, A-35)', () => {
  const r = run(soll());

  it('Sollfall: LKW-Standzeit 35–55 min, keine Torwartezeit, Lager nicht voll', () => {
    // stündliche Fenster mit Verspätung bis +30 min: im 24-h-Auswertungsfenster 24 oder 25 Ankünfte
    expect(r.kpis['inbound.trucks'] ?? 0).toBeGreaterThanOrEqual(24);
    expect(r.kpis['inbound.trucks'] ?? 99).toBeLessThanOrEqual(25);
    expect(r.kpis['inbound.dwellMeanMin'] ?? 0).toBeGreaterThan(35);
    expect(r.kpis['inbound.dwellMeanMin'] ?? 99).toBeLessThan(55);
    expect(r.kpis['inbound.dockWaitMeanMin'] ?? 1).toBeLessThan(1);
    expect(r.kpis['storage.fillMax'] ?? 1).toBeLessThanOrEqual(1);
    expect(r.kpis['storage.fillMean'] ?? 0).toBeGreaterThan(0.5);
    expect(r.kpis['forklift.utilization'] ?? 1).toBeLessThan(0.9);
  });

  it('zwei Stapler je Tor (Seitenentladung) verkürzen die Standzeit', () => {
    const s = soll();
    dockOf(s).forkliftsPerDoor = 2;
    const two = run(s);
    expect(two.kpis['inbound.dwellMeanMin'] ?? 99).toBeLessThan(
      (r.kpis['inbound.dwellMeanMin'] ?? 0) - 5,
    );
  });

  it('Entladezeit und Torzuschlag gehen linear in die Standzeit ein (deterministisch)', () => {
    const s = soll();
    const d = dockOf(s);
    d.unloadTimePerUnitS = { kind: 'const', value: 60 };
    d.truckOverheadS = { kind: 'const', value: 600 };
    const base = run(s).kpis['inbound.dwellMeanMin'] ?? 0;
    d.truckOverheadS = { kind: 'const', value: 1200 };
    const more = run(s).kpis['inbound.dwellMeanMin'] ?? 0;
    // +600 s Torzuschlag ⇒ +10 min Standzeit, solange der entladende Stapler sofort verfügbar ist
    expect(more - base).toBeGreaterThan(9);
    expect(more - base).toBeLessThan(11);
  });

  it('volles Lager: Einlagerung wartet, LE stauen sich in der WE-Zone, Belegung ≤ Kapazität', () => {
    const s = soll();
    const sto = s.layout.objects.find((o) => o.id === 'STO-1');
    if (sto?.type !== 'storage') throw new Error('Lager erwartet');
    sto.capacityLT = 240;
    const tight = run(s);
    // Einlagerungen respektieren die Kapazität; nur Rückläufer nach Staplerausfall (A-40) werden
    // ohne Prüfung zurückgebucht (Bodenabstellung), daher höchstens wenige LE Überbelegung.
    expect(tight.kpis['storage.fillMax'] ?? 2).toBeLessThanOrEqual(1 + 2 / 240);
    expect(tight.kpis['inbound.stagingMaxLE'] ?? 0).toBeGreaterThan(
      r.kpis['inbound.stagingMaxLE'] ?? 0,
    );
    for (const c of tight.conservation)
      expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
  });

  it('Vorrang „Linie zuerst“ verkürzt die Nachschubzeit an die Linie gegenüber FCFS', () => {
    const fcfs = soll();
    fcfs.control = { forkliftDispatch: 'fcfs' };
    const f = run(fcfs);
    expect(r.kpis['forklift.lineLeadTimeMeanMin'] ?? 99).toBeLessThan(
      f.kpis['forklift.lineLeadTimeMeanMin'] ?? 0,
    );
    expect(r.kpis['forklift.lineLeadTimeMaxMin'] ?? 99).toBeLessThan(
      f.kpis['forklift.lineLeadTimeMaxMin'] ?? 0,
    );
  });
});
