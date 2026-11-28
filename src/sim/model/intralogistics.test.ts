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
const objOf = (s: Scenario, id: string) => {
  const o = s.layout.objects.find((x) => x.id === id);
  if (!o) throw new Error(`Objekt ${id} fehlt`);
  return o;
};

describe('Intralogistik (US-201 bis US-203)', () => {
  const r = run(demo);

  it('Erhaltung gilt auch für Lager, Supermarkt und GLT-Bereitstellung', () => {
    const keys = r.conservation.map((c) => c.slotKey);
    expect(keys.some((k) => k.startsWith('STO-1/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('SM-1/'))).toBe(true);
    for (const c of r.conservation)
      expect(c.initialPcs + c.receivedPcs - c.consumedPcs).toBe(c.onHandPcs);
  });

  it('Stapler, LKW und Supermarkt-Nachschub sind aktiv; GLT-Bereitstellung ohne Fehlteil', () => {
    expect(r.kpis['forklift.ordersPerH'] ?? 0).toBeGreaterThan(30);
    expect(r.kpis['forklift.utilization'] ?? 0).toBeGreaterThan(0.3);
    expect(r.kpis['forklift.utilization'] ?? 1).toBeLessThan(0.95);
    // stündliche Fenster mit Verspätung bis +30 min: im 24-h-Auswertungsfenster 24 oder 25 Ankünfte
    expect(r.kpis['inbound.trucks'] ?? 0).toBeGreaterThanOrEqual(24);
    expect(r.kpis['inbound.trucks'] ?? 99).toBeLessThanOrEqual(25);
    expect(r.kpis['empties.deliveredLT'] ?? 0).toBeGreaterThan(0);
    for (const pn of Object.keys(r.missingPartEvents)) expect(pn).toBe('81-5001-L');
    expect(Object.keys(r.tuggerStates)).toEqual(expect.arrayContaining(['STA-1', 'STA-5']));
  });

  it('Lagerbestand bleibt im Sollfall stabil: Anlieferung deckt den Verbrauch', () => {
    // Sollfall (Airbag LL 14 Karten): Linie läuft mit ≈ 50 Einheiten/h wie in der Anlieferplanung.
    const s = structuredClone(demo);
    for (const k of s.supply) {
      if (k.kind !== 'kanban' || k.partNo !== '81-5001-L') continue;
      k.cards = 14;
      const rack = objOf(s, k.pointOfUseId);
      if (rack.type === 'lineRack')
        for (const sl of rack.slots) if (sl.partNo === k.partNo) sl.initialFullLT = 14;
    }
    const rec = run(s).conservation.find((c) => c.slotKey === 'STO-1/81-3001');
    if (!rec) throw new Error('Lagerplatz fehlt');
    // Abruf nach Verbrauch: Die Anlieferung folgt der Auslagerung mit höchstens zwei Abrufintervallen
    // Verzug (Abruf bei LKW-Ankunft, Einlagerung danach), also |Zugang − Abgang| < 2 h Bedarf ≈ 100.
    expect(Math.abs(rec.receivedPcs - rec.consumedPcs)).toBeLessThan(100);
    expect(Math.abs(rec.onHandPcs - rec.initialPcs)).toBeLessThan(100);
  });

  it('ohne Lagerbestand fehlen GLT-Teile an der Linie (Wirkkette Lager → Stapler → Linie)', () => {
    const s = structuredClone(demo);
    const sto = objOf(s, 'STO-1');
    if (sto.type !== 'storage') throw new Error('Lager erwartet');
    for (const sl of sto.slots) if (sl.partNo === '81-3001') sl.initialFullLT = 0;
    s.inbound = {
      windows: (s.inbound?.windows ?? [])
        .map((w) => ({
          ...w,
          load: w.load.filter((l) => l.partNo !== '81-3001').concat(w.load.length === 0 ? [] : []),
        }))
        .filter((w) => w.load.length > 0),
    };
    const res = run(s);
    expect(res.missingPartEvents['81-3001'] ?? 0).toBeGreaterThan(0);
  });

  it('Supermarkt ohne Nachschub: Fehlbestand wird gezählt, übrige Karten werden weiter kommissioniert', () => {
    // Head Unit Komfort ohne Supermarkt-Nachschub (nur 2 KLT): Die Linie steht dauerhaft an ST-050.
    // Regression: Früher blockierte ein leeres Fach die ganze Kartenwarteschlange, und eine
    // verschachtelte Kommissionierung überschrieb Karten (Kartenverlust bei Airbag LL).
    const s = structuredClone(demo);
    s.supply = s.supply.filter(
      (p) => !(p.kind === 'reorderPoint' && p.pointOfUseId === 'SM-1' && p.partNo === '81-6102'),
    );
    const sm = objOf(s, 'SM-1');
    if (sm.type === 'supermarket')
      for (const sl of sm.slots ?? []) if (sl.partNo === '81-6102') sl.initialFullLT = 2;
    const m = new FactoryModel(s, new RngStreams(7, 0));
    const res = m.run();
    expect(res.kpis['supermarket.shortageEvents'] ?? 0).toBeGreaterThan(0);
    expect(Object.keys(res.missingPartEvents)).toEqual(['81-6102']);
    const waiting = m.snapshot().lines[0]?.waitingFor ?? [];
    expect(waiting).toEqual([{ station: 'ST-050', state: 'missingPart', parts: ['81-6102'] }]);
    // Airbag LL wurde weiter kommissioniert: Am Linienregal liegt Bestand, die Station ST-040 wartet nicht.
    const airbag = res.conservation.find((c) => c.slotKey === 'LR-040/81-5001-L');
    expect(airbag?.onHandPcs ?? 0).toBeGreaterThan(0);
  });

  it('ein Tor, gleichzeitige LKW: Wartezeit am Tor entsteht', () => {
    const s = structuredClone(demo);
    const dock = objOf(s, 'DOCK-1');
    if (dock.type !== 'dock') throw new Error('Dock erwartet');
    dock.doors = 1;
    s.inbound = {
      windows: (s.inbound?.windows ?? []).map((w) => ({
        ...w,
        startS: 1800 + Math.floor(w.startS / 7200) * 7200,
        delayS: { kind: 'const', value: 0 },
      })),
    };
    const res = run(s);
    expect(res.kpis['inbound.dockWaitMeanMin'] ?? 0).toBeGreaterThan(0);
  });

  it('nicht erreichbarer Andienpunkt für Stapler führt zu einer klaren Fehlermeldung', () => {
    const s = structuredClone(demo);
    s.layout.ways = s.layout.ways.filter((w) => w.id !== 'F-N');
    expect(() => run(s)).toThrow(/Stapler|Andienpunkt/);
  });

  it('gleicher Seed ⇒ identischer Protokoll-Hash', () => {
    expect(run(demo).eventLogHash).toBe(r.eventLogHash);
  });
});
