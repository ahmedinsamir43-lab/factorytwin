import { describe, expect, it } from 'vitest';
import type { JisPolicy, Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import { c, kpi, must, newModel } from './support/factory-reference';
import { loadDemoV1, referenceBase } from './support/logistics-reference';

/**
 * JIS-Versorgung des Kabelsatzes mit gekennzeichneten Positionen (US-208, A-47), Prüflauf 8.
 *
 * - Positionserhaltung: abgerufen = in Befüllung + in Gestellen unterwegs + am Verbauort (inkl.
 *   Rücklagen) + entnommen; entnommen = verbaut + Falschteile.
 * - Sequenztreue: Jede Entnahme für Einheit u entnimmt genau die mit u gekennzeichnete Position;
 *   danach existiert keine Position für u mehr; „ok“ nur, wenn deren Sachnummer der Variante entspricht.
 * - Vertauschungen werden am Verbauort korrigiert (kein Fehlteil); Fehlteile Kabelsatz =
 *   Falschteile + fehlende Sequenzpositionen.
 * - FIFO: Gestelle treffen in Sequenzreihenfolge am Dock ein.
 * - Gestelle am Verbauort (voll und leer) bleiben beschränkt (A-47: im Mittel ≈ 3, bei längerem
 *   Bandstillstand bis ≈ 10 volle Gestelle; Leergestelle werden abgeholt).
 * - Abrufvorlauf: Schlupf = (L − n + 1) · Takt − Transfer − Zustellung; L = ⌈Vorlauf / Takt⌉.
 */

interface PositionView {
  readonly unitId: number;
  readonly partNo: string;
}
interface RackView {
  readonly id: number;
  readonly positions: readonly PositionView[];
}
type TakeResult =
  | { readonly kind: 'ok'; readonly extraS: number }
  | { readonly kind: 'missingPosition' }
  | { readonly kind: 'wrongPart' };
interface JisView {
  readonly policy: JisPolicy;
  readonly filling: readonly PositionView[];
  readonly inTransit: ReadonlyMap<number, RackView>;
  readonly atLine: readonly RackView[];
  readonly spares: readonly PositionView[];
  readonly emptyRacks: number;
  readonly positionsAtLine: number;
  readonly ptr: number;
  callOff: (partNo: string, unitId: number) => void;
  take: (unitId: number, need: string) => TakeResult;
}
interface LogisticsJisView {
  onJisArrival: (supply: number, rack: number, policy: JisPolicy | undefined) => void;
}

function jisOf(m: FactoryModel): { j: JisView; lg: LogisticsJisView } {
  const v = m as unknown as { jis?: unknown; logistics?: unknown };
  const j = Array.isArray(v.jis) ? (v.jis[0] as JisView | undefined) : undefined;
  if (!j || !Array.isArray(j.spares) || typeof j.take !== 'function')
    throw new Error('Interne Struktur der JIS-Versorgung hat sich geändert (White-box-Zugriff)');
  return { j, lg: v.logistics as LogisticsJisView };
}

/** Alle noch vorhandenen Positionen (Befüllung, unterwegs, am Verbauort ab Zeiger, Rücklagen). */
function allPositions(j: JisView): PositionView[] {
  const out: PositionView[] = [...j.filling, ...j.spares];
  for (const r of j.inTransit.values()) out.push(...r.positions);
  j.atLine.forEach((r, i) => out.push(...(i === 0 ? r.positions.slice(j.ptr) : r.positions)));
  return out;
}

interface Ledger {
  called: number;
  taken: number;
  ok: number;
  wrong: number;
  missing: number;
  wrongIdentity: number;
  falseOk: number;
  arrivals: number[];
}

function instrument(m: FactoryModel) {
  const { j, lg } = jisOf(m);
  const led: Ledger = {
    called: allPositions(j).length,
    taken: 0,
    ok: 0,
    wrong: 0,
    missing: 0,
    wrongIdentity: 0,
    falseOk: 0,
    arrivals: [],
  };
  const callOff = j.callOff;
  j.callOff = (pn: string, unitId: number) => {
    led.called++;
    callOff.call(j, pn, unitId);
  };
  const take = j.take;
  j.take = (unitId: number, need: string) => {
    const before = allPositions(j);
    const mine = before.find((p) => p.unitId === unitId);
    const r = take.call(j, unitId, need);
    const after = allPositions(j);
    const removed = before.length - after.length;
    if (r.kind === 'missingPosition') {
      led.missing++;
      if (removed !== 0) led.wrongIdentity++;
      return r;
    }
    led.taken += removed;
    if (removed !== 1 || after.some((p) => p.unitId === unitId)) led.wrongIdentity++;
    if (r.kind === 'ok') {
      led.ok++;
      if (mine?.partNo !== need) led.falseOk++;
    } else {
      led.wrong++;
      if (mine?.partNo === need) led.falseOk++;
    }
    return r;
  };
  const arrival = lg.onJisArrival;
  lg.onJisArrival = (supply: number, rack: number, policy: JisPolicy | undefined) => {
    led.arrivals.push(rack);
    arrival.call(lg, supply, rack, policy);
  };
  return { j, led };
}

function jisScenario(opts: {
  swap?: number;
  wrong?: number;
  leadS?: number;
  transit?: number;
  base?: Scenario;
}): Scenario {
  const s = opts.base ?? structuredClone(loadDemoV1());
  const p = must(
    s.supply.find((x) => x.kind === 'jis'),
    'JIS-Politik',
  );
  if (opts.swap !== undefined) p.swapProbability = opts.swap;
  if (opts.wrong !== undefined) p.wrongPartProbability = opts.wrong;
  if (opts.leadS !== undefined) p.callOffLeadTimeS = opts.leadS;
  if (opts.transit !== undefined) p.supplierTransitS = c(opts.transit);
  return s;
}

const kabelsatz = (r: { missingPartEvents: Readonly<Record<string, number>> }, p: JisPolicy) =>
  p.partNos.reduce((a, pn) => a + (r.missingPartEvents[pn] ?? 0), 0);

describe('JIS: Positionserhaltung, Sequenztreue, Fehlteilbilanz, FIFO', () => {
  it.each([
    { name: 'Demo v1', swap: undefined, wrong: undefined, leadS: undefined, rep: 0 },
    { name: 'Demo v1', swap: undefined, wrong: undefined, leadS: undefined, rep: 1 },
    { name: 'Vertauschung 5 %, Falschteil 0', swap: 0.05, wrong: 0, leadS: undefined, rep: 0 },
    { name: 'Vertauschung 5 %, Falschteil 1 %', swap: 0.05, wrong: 0.01, leadS: undefined, rep: 0 },
    { name: 'Falschteil 1 %, Vorlauf 100 min', swap: 0.005, wrong: 0.01, leadS: 6000, rep: 0 },
  ])('$name, Rep. $rep', ({ swap, wrong, leadS, rep }) => {
    const s = jisScenario({ swap, wrong, leadS });
    s.experiment = { ...s.experiment, warmUpS: 0 };
    const m = newModel(s, 2026, rep);
    const { j, led } = instrument(m);
    let bad = 0;
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 20);
      if (led.called !== allPositions(j).length + led.taken) bad++;
      if (led.taken !== led.ok + led.wrong) bad++;
    }
    const r = m.results();
    expect(bad).toBe(0);
    expect(led.wrongIdentity).toBe(0);
    expect(led.falseOk).toBe(0);
    expect(led.ok).toBeGreaterThan(500);
    // FIFO: Ankunft am Dock in Sequenzreihenfolge
    expect(led.arrivals).toEqual([...led.arrivals].sort((a, b) => a - b));
    expect(kabelsatz(r, j.policy)).toBe(
      kpi(r, 'jis.wrongParts') + kpi(r, 'jis.missingPositionEvents'),
    );
    if (swap === 0.05) expect(kpi(r, 'jis.corrections')).toBeGreaterThan(10);
    if (wrong === 0 && leadS === undefined) expect(kabelsatz(r, j.policy)).toBe(0);
    if (wrong === 0.01) expect(kpi(r, 'jis.wrongParts')).toBeGreaterThan(0);
    if (leadS === 6000) expect(kpi(r, 'jis.missingPositionEvents')).toBeGreaterThan(0);
  });

  it('Gestelle am Verbauort (voll und leer) bleiben bei Demo-Parametern ≤ 10 (A-47), 10 Rep.', () => {
    const s = loadDemoV1();
    let maxAll = 0;
    for (let rep = 0; rep < 10; rep++) {
      const m = newModel(s, 2026, rep);
      const { j } = instrument(m);
      while (!m.finished) {
        m.advance(Number.POSITIVE_INFINITY, 20);
        maxAll = Math.max(maxAll, j.atLine.length + j.emptyRacks);
      }
    }
    console.info(`[JIS] höchstens ${String(maxAll)} Gestelle am Verbauort`);
    // A-47: im Mittel ≈ 3; bei längerem Bandstillstand treffen unterwegs befindliche Gestelle weiter
    // ein (Abrufe ruhen), daher Spitzen bis ≈ 10 Gestelle; 24 m² Fläche bei 1,6 m² je Gestell
    expect(maxAll).toBeLessThanOrEqual(10);
  });

  it('Gestellbestand am Verbauort wächst nicht über einen 10-Tage-Lauf (Leergestell-Abholung)', () => {
    const s = structuredClone(loadDemoV1());
    s.experiment = { ...s.experiment, runLengthS: 10 * 86_400 };
    const m = newModel(s, 2026, 0);
    const { j } = instrument(m);
    const daily: number[] = [];
    for (let d = 1; d <= 10; d++) {
      m.advance(s.experiment.warmUpS + d * 86_400);
      daily.push(j.atLine.length + j.emptyRacks);
    }
    console.info(`[JIS] Gestelle am Verbauort je Tag: ${daily.join(', ')}`);
    expect(Math.max(...daily.slice(5))).toBeLessThanOrEqual(Math.max(...daily.slice(0, 5)));
  });
});

describe('JIS: Abrufvorlauf (deterministisch, ohne Störungen und Kalender)', () => {
  // Nur Kabelsatz an ST-010, Transfer konstant 90 min, keine Vertauschung und kein Falschteil.
  // Gestell k ist mit dem Abruf der Einheit k·n + n − 1 vollständig, L Takte vor deren Einsteuern;
  // benötigt wird es zum Einsteuern der Einheit k·n. Schlupf = (L − n + 1)·Takt − Transfer − Zustellung.
  const T = 72;
  const n = 10;
  const transit = 5400;
  function scenario(L: number): Scenario {
    const base = referenceBase();
    base.bom = base.bom.filter((b) => b.partNo.startsWith('81-200'));
    const s = jisScenario({ swap: 0, wrong: 0, leadS: L * T, transit, base });
    s.experiment = { ...s.experiment, warmUpS: 3 * 3600, runLengthS: 12 * 3600 };
    return s;
  }

  it('Schlupf ≥ 15 min: keine fehlende Sequenzposition, kein Fehlteilstillstand', () => {
    const L = n - 1 + Math.ceil((transit + 900) / T);
    const r = newModel(scenario(L)).run();
    expect(kpi(r, 'jis.missingPositionEvents')).toBe(0);
    expect(kpi(r, 'stopMissingPartMin')).toBe(0);
  });

  it('Schlupf < 0: jedes Gestell kommt zu spät (eine fehlende Position je Gestell)', () => {
    const L = n - 1 + Math.floor((transit - 300) / T);
    const r = newModel(scenario(L)).run();
    const racks = kpi(r, 'jis.racksDelivered');
    expect(racks).toBeGreaterThan(20);
    expect(Math.abs(kpi(r, 'jis.missingPositionEvents') - racks)).toBeLessThanOrEqual(1);
  });
});
