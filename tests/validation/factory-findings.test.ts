import { describe, expect, it } from 'vitest';
import { scenarioSchema, type Scenario } from '../../src/domain/schema/scenario';
import { pairedDifference } from '../../src/sim/experiment/confidence';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import {
  ci95,
  contains,
  deterministicScenario,
  fmt,
  kanbanLoops,
  kpi,
  lineOnly,
  loadDemo,
  must,
  newModel,
  runModel,
  runWithEvalConsumption,
  setCards,
} from './support/factory-reference';

/**
 * Prüflauf 5: Regressionstests zu den Befunden aus Prüflauf 4 (docs/validierung.md).
 *
 * V-4 Veraltetes Taktereignis: Bei max t_i = Takt darf kein Stillstand entstehen (zusätzlich zu
 *     factory-flow-line.test.ts hier mit gleichzeitigen Fertigmeldungen an allen Stationen).
 * V-5 supply.cards bestimmt den Regelkreis:
 *     - Schema weist Anfangsbestand > Kartenzahl ab (Pfad supply[i].cards), Modell ebenso.
 *     - Mit cards > Anfangsbestand wirkt die volle Kartenzahl: Die Regelkreisleistung überschreitet
 *       die Schranke K/2 KLT je Zyklus für K = Anfangsbestand deutlich und hält die Schranke für
 *       K = cards ein (Herleitung in demo-s1.test.ts). Nach der Einschwingphase ist das Ergebnis
 *       vom Anfangsbestand unabhängig (gepaarte Differenz, CRN, KI enthält 0).
 *     - Kein Platz hält je mehr volle KLT als Karten; zusätzliche Karten kommen tatsächlich an.
 * V-7 Fehlteil, das in der Einschwingphase beginnt und andauert, zählt im Auswertungszeitraum.
 *     Referenz: ein Lauf ohne Einschwingphase, Ereignis für Ereignis beobachtet. Die Dynamik hängt
 *     nicht von der Länge der Einschwingphase ab (geprüft), daher lässt sich für jedes W die
 *     erwartete Zählung aus den Episoden des Referenzlaufs bestimmen:
 *       Zählung(W) = #{Beginn in [W, T)} + #{Beginn < W ≤ Ende}
 *     (Ende der Einschwingphase vor allen gleichzeitigen Modellereignissen, Fenster [W, T)).
 * V-8 Haltestelle nicht auf der Route: Schemafehler mit Meldung und Pfad, Modellaufbau bricht ab.
 */

const LL = 'LR-040/81-5001-L';
const RL = 'LR-040/81-5001-R';

function loopOf(s: Scenario, key: string) {
  return must(
    kanbanLoops(s).find((l) => l.key === key),
    key,
  );
}

function supplyIndex(s: Scenario, key: string): number {
  const i = s.supply.findIndex((p) => p.kind !== 'jis' && `${p.pointOfUseId}/${p.partNo}` === key);
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
}

function issues(s: Scenario) {
  const r = scenarioSchema.safeParse(s);
  return r.success
    ? []
    : r.error.issues.map((x) => ({ path: x.path.join('.'), message: x.message }));
}

describe('V-4: veraltetes Taktereignis', () => {
  it('alle Stationen exakt im Takt (gleichzeitige Fertigmeldungen), 7 Stationen: kein Stillstand', () => {
    const s = lineOnly([72, 72, 72, 72, 72, 72, 72], 'synchronous', {
      warmUpS: 720,
      runLengthS: 1000 * 72,
    });
    const r = runModel(s);
    expect(kpi(r, 'finishedUnits')).toBe(1000);
    expect(kpi(r, 'stopShare')).toBe(0);
    expect(kpi(r, 'stopOverrunMin')).toBe(0);
    expect(kpi(r, 'stopOngoingMin')).toBe(0);
  });

  it('Snapshot: Linie läuft zu jedem Zeitpunkt (kein Stillstand bei max t_i = Takt)', () => {
    const s = lineOnly([60, 72, 65], 'synchronous', { warmUpS: 0, runLengthS: 200 * 72 });
    const m = newModel(s);
    let steps = 0;
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      const line = must(m.snapshot().lines[0], 'Linie');
      expect(line.stopped).toBe(false);
      expect(line.waitingFor).toEqual([]);
      steps++;
    }
    expect(steps).toBeGreaterThan(200);
  });
});

describe('V-5: Kartenzahl supply.cards', () => {
  it('Schema weist Anfangsbestand > Kartenzahl ab (Meldung und Pfad), Gleichheit ist zulässig', () => {
    const s = loadDemo();
    const i = supplyIndex(s, RL);
    const loop = loopOf(s, RL);
    expect(loop.slot.initialFullLT).toBe(4);
    loop.policy.cards = 4;
    expect(issues(s)).toEqual([]);
    loop.policy.cards = 3;
    expect(issues(s)).toEqual([
      { path: `supply.${i}.cards`, message: 'Anfangsbestand 4 LT übersteigt die Kartenzahl 3' },
    ]);
  });

  it('Modellaufbau ohne Schemaprüfung bricht bei Anfangsbestand > Kartenzahl ab', () => {
    const s = loadDemo();
    loopOf(s, RL).policy.cards = 3;
    expect(() => newModel(s)).toThrow(
      /81-5001-R@LR-040: Anfangsbestand 4 LT übersteigt Kartenzahl 3/,
    );
  });

  it('Schema weist Kartenzahl > Regalkapazität ab', () => {
    const s = loadDemo();
    const i = supplyIndex(s, LL);
    const loop = loopOf(s, LL);
    expect(loop.slot.maxFullLT).toBe(14);
    loop.policy.cards = 15;
    expect(issues(s)).toEqual([
      { path: `supply.${i}.cards`, message: 'Kartenanzahl 15 übersteigt Regalkapazität 14' },
    ]);
  });

  it('Airbag LL mit 10 Karten und Anfangsbestand 4: Regelkreisleistung folgt K = 10, nicht K = 4', () => {
    // Schranke X_k + X_{k+1} ≤ K ⇒ Verbrauch je Stunde ≤ K · C + Randglied C · (K + 1) / 24 h
    const C = 4;
    const bound = (k: number) => k * C + (C * (k + 1)) / 24;
    const build = (initial: number) => {
      const s = structuredClone(loadDemo());
      const loop = loopOf(s, LL);
      loop.policy.cards = 10;
      loop.slot.initialFullLT = initial;
      expect(scenarioSchema.safeParse(s).success).toBe(true);
      return s;
    };
    const low = build(4);
    const full = build(10);
    const a: number[] = [];
    const b: number[] = [];
    for (let rep = 0; rep < 10; rep++) {
      const ra = runWithEvalConsumption(low, 2026, rep);
      const rb = runWithEvalConsumption(full, 2026, rep);
      a.push((ra.consumed.get(LL) ?? Number.NaN) / ra.evalHours);
      b.push((rb.consumed.get(LL) ?? Number.NaN) / rb.evalHours);
    }
    const ciA = ci95(a);
    const d = pairedDifference(a, b); // b − a = Anfangsbestand 10 − Anfangsbestand 4
    console.info(
      `[V-5] Airbag LL verbaut: Anfangsbestand 4 ⇒ ${fmt(ciA, 3)} Stück/h, ` +
        `Anfangsbestand 10 ⇒ ${fmt(ci95(b), 3)} Stück/h; Differenz ${fmt(d, 4)} ` +
        `(Schranke K = 4: ${bound(4).toFixed(2)}, K = 10: ${bound(10).toFixed(2)})`,
    );
    for (const x of a) {
      expect(x).toBeGreaterThan(bound(4));
      expect(x).toBeLessThanOrEqual(bound(10));
    }
    // Nach der Einschwingphase unabhängig vom Anfangsbestand (eine Kennzahl, vorab festgelegt)
    expect(contains(d, 0)).toBe(true);
  });

  it('Airbag RL mit 4 Karten und Anfangsbestand 1: volle KLT am Platz ≤ Karten, Karten kommen an', () => {
    const s = structuredClone(loadDemo());
    const loop = loopOf(s, RL);
    loop.slot.initialFullLT = 1;
    expect(loop.policy.cards).toBe(4);
    expect(scenarioSchema.safeParse(s).success).toBe(true);
    s.experiment.warmUpS = 0;
    s.experiment.runLengthS = 8 * 3600;
    const m = newModel(s, 2026, 0);
    let maxFull = 0;
    let firstDelivery = Number.NaN;
    while (!m.finished) {
      m.advance(Number.POSITIVE_INFINITY, 1);
      const slot = must(
        m.snapshot().slots.find((x) => x.key === RL),
        RL,
      );
      expect(slot.fullLT).toBeLessThanOrEqual(4);
      maxFull = Math.max(maxFull, slot.fullLT);
      if (Number.isNaN(firstDelivery) && slot.fullLT > 1) firstDelivery = m.sim.now;
    }
    const rec = must(
      m.results().conservation.find((x) => x.slotKey === RL),
      RL,
    );
    console.info(
      `[V-5] Airbag RL: max. ${String(maxFull)} volle KLT, erste Zusatzlieferung bei t = ${String(firstDelivery)} s, ` +
        `geliefert ${String(rec.receivedPcs / 4)} KLT`,
    );
    // Die drei zusätzlichen Karten liegen zu Beginn in der Kommissionierung und werden mit dem
    // zweiten Umlauf (Abfahrt 1800 s, der erste startet bei t = 0 vor Ende der Kommissionierung)
    // geliefert: Bestand steigt über den Anfangsbestand.
    expect(maxFull).toBeGreaterThan(1);
    expect(firstDelivery).toBeGreaterThan(1800);
    expect(firstDelivery).toBeLessThan(3600);
    // Kein KLT ohne Karte: geliefert ≤ freigegeben (geleert) + zusätzliche Karten
    const emptied = Math.floor(rec.consumedPcs / 4);
    expect(rec.receivedPcs / 4).toBeLessThanOrEqual(emptied + 3);
  });
});

describe('V-8: Haltestelle nicht auf der Route', () => {
  it('Schemafehler mit Meldung und Pfad; Modellaufbau bricht ab', () => {
    const s = loadDemo();
    const route = must(s.tuggerRoutes[0], 'Route');
    route.stops = route.stops.filter((x) => x.accessPointId !== 'AP-LR-060');
    const expected = s.supply
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => p.kind === 'kanban' && p.pointOfUseId === 'LR-060')
      .map(({ i }) => ({
        path: `supply.${i}.pointOfUseId`,
        message: 'Haltestelle von LR-060 liegt nicht auf Route RZ-ROUTE-1',
      }));
    expect(expected).toHaveLength(2);
    expect(issues(s)).toEqual(expected);
    expect(() => newModel(s)).toThrow(/Haltestelle AP-LR-060 liegt nicht auf Route RZ-ROUTE-1/);
  });

  it('vollständige Route: keine Meldung', () => {
    expect(issues(loadDemo())).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------- V-7

interface Episode {
  readonly station: string;
  readonly start: number;
  end: number | undefined;
  readonly partsAtStart: readonly string[];
  /** Verlauf der fehlenden Sachnummern (Zeitpunkt, Menge) innerhalb der Episode. */
  readonly history: { t: number; parts: readonly string[] }[];
}

function observeEpisodes(m: FactoryModel): Episode[] {
  const open = new Map<string, Episode>();
  const all: Episode[] = [];
  while (!m.finished) {
    m.advance(Number.POSITIVE_INFINITY, 1);
    const now = m.sim.now;
    for (const st of m.snapshot().stations) {
      const ep = open.get(st.id);
      if (st.state === 'missingPart') {
        if (!ep) {
          const e: Episode = {
            station: st.id,
            start: now,
            end: undefined,
            partsAtStart: [...st.missingParts],
            history: [{ t: now, parts: [...st.missingParts] }],
          };
          open.set(st.id, e);
          all.push(e);
        } else if (ep.history.at(-1)?.parts.join() !== st.missingParts.join()) {
          ep.history.push({ t: now, parts: [...st.missingParts] });
        }
      } else if (ep) {
        ep.end = now;
        open.delete(st.id);
      }
    }
  }
  return all;
}

function expectedCounts(episodes: readonly Episode[], w: number) {
  const byStation = new Map<string, number>();
  const byPart = new Map<string, number>();
  const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const e of episodes) {
    if (e.start >= w) {
      add(byStation, e.station);
      for (const p of e.partsAtStart) add(byPart, p);
    } else if (e.end === undefined || e.end >= w) {
      add(byStation, e.station);
      // fehlende Sachnummern unmittelbar vor W (letzter Stand mit t < W)
      const parts = [...e.history].reverse().find((h) => h.t < w)?.parts ?? [];
      for (const p of parts) add(byPart, p);
    }
  }
  return { byStation, byPart };
}

describe('V-7: Fehlteil über das Ende der Einschwingphase', () => {
  const T = 12 * 3600;
  const scenario = (w: number) => {
    const s = structuredClone(loadDemo()); // Basisfall S-1: regelmäßige Fehlteile Airbag LL
    s.experiment.warmUpS = w;
    s.experiment.runLengthS = T - w;
    return s;
  };
  const ref = newModel(scenario(0), 2026, 0);
  const episodes = observeEpisodes(ref);
  const refConsumed = ref.results().conservation.map((x) => x.consumedPcs);

  it('Referenzlauf enthält genügend Episoden', () => {
    expect(episodes.length).toBeGreaterThan(10);
    expect(episodes.every((e) => e.partsAtStart.length > 0)).toBe(true);
  });

  const spanning = episodes.filter((e) => e.end !== undefined && e.end - e.start > 1);
  const insideW = [spanning[2], spanning[7], spanning[12]]
    .filter((e): e is Episode => e !== undefined)
    .map((e) => ({
      label: `mitten in Episode ab ${e.start.toFixed(1)} s`,
      w: (e.start + (e.end ?? 0)) / 2,
    }));
  const startW = spanning
    .slice(4, 6)
    .map((e) => ({ label: `exakt bei Episodenbeginn ${e.start.toFixed(1)} s`, w: e.start }));
  // W außerhalb jeder Episode: erster Punkt im 97-s-Raster ab 1 h, an dem keine Episode andauert
  const ongoingAt = (w: number) => episodes.some((e) => e.start <= w && (e.end ?? T) >= w);
  let outside = Number.NaN;
  for (let w = 3600 + 0.5; w < 8 * 3600 && Number.isNaN(outside); w += 97) {
    if (!ongoingAt(w)) outside = w;
  }
  const cases = [...insideW, ...startW, { label: 'außerhalb jeder Episode', w: outside }];

  it('Testanlage: Fälle innerhalb und außerhalb von Episoden vorhanden', () => {
    expect(insideW).toHaveLength(3);
    expect(startW).toHaveLength(2);
    expect(Number.isFinite(outside)).toBe(true);
  });

  it.each(cases)('W $label: Zählung je Station und Sachnummer exakt', ({ w }) => {
    const m = newModel(scenario(w), 2026, 0);
    const r = m.run();
    // Die Länge der Einschwingphase beeinflusst die Dynamik nicht
    expect(r.conservation.map((x) => x.consumedPcs)).toEqual(refConsumed);
    const exp = expectedCounts(episodes, w);
    const snap = m.snapshot();
    for (const st of snap.stations) expect(st.missingCount).toBe(exp.byStation.get(st.id) ?? 0);
    expect(r.missingPartEvents).toEqual(Object.fromEntries(exp.byPart));
    const ongoing = episodes.filter((e) => e.start < w && (e.end === undefined || e.end >= w));
    const sumCount = snap.stations.reduce((a, x) => a + x.missingCount, 0);
    console.info(
      `[V-7] W = ${w.toFixed(2)} s: ${String(ongoing.length)} andauernde Episode(n), ` +
        `Σ missingCount = ${String(sumCount)}, missingPartEvents = ${String(kpi(r, 'missingPartEvents'))}`,
    );
    // Eine fehlende Sachnummer je Episode ⇒ Σ missingCount = Σ missingPartEvents
    if (episodes.every((e) => e.history.every((h) => h.parts.length === 1)))
      expect(kpi(r, 'missingPartEvents')).toBe(sumCount);
  });

  it('dauerhaftes Fehlteil ab der Einschwingphase zählt genau einmal (K = 1, offener Grenzfall)', () => {
    // Schraube M6 an ST-020: 6 Stück je Einheit, C = 500 (nicht teilbar). Mit K = 1 und onEmpty
    // bleibt ein Rest von 2 Stück, der Behälter wird nie leer, die Karte nie frei (Befund V-7,
    // offener Teil). Hier geprüft wird nur die Zählung: eine Episode im Auswertungszeitraum.
    const s = deterministicScenario();
    for (const l of kanbanLoops(s))
      setCards(l, l.key === 'LR-020/07-0812' ? 1 : 3 * l.policy.cards + 2);
    const m = newModel(s, 1, 0);
    const r = m.run();
    const st = must(
      m.snapshot().stations.find((x) => x.id === 'ST-020'),
      'ST-020',
    );
    expect(st.state).toBe('missingPart');
    expect(st.missingParts).toEqual(['07-0812']);
    expect(st.missingCount).toBe(1);
    expect(r.missingPartEvents).toEqual({ '07-0812': 1 });
    expect(kpi(r, 'stopShare')).toBe(1);
  });

  // V-7 Restfall: behoben über eine Schemaregel (onEmpty ⇒ mindestens 2 Karten). Das Modell selbst
  // blockiert bei K = 1 weiterhin (siehe Test oben); das Schema verhindert, dass ein solches
  // Szenario in den Worker gelangt.
  it('V-7: Schema weist K = 1 mit Auslöser onEmpty ab', async () => {
    const { scenarioSchema } = await import('../../src/domain/schema/scenario');
    const { readFileSync } = await import('node:fs');
    const demo = scenarioSchema.parse(
      JSON.parse(
        readFileSync(
          new URL('../../scenarios/reference/demo-cockpit-v0.json', import.meta.url),
          'utf-8',
        ),
      ),
    );
    const k = demo.supply.find((p) => p.kind === 'kanban' && p.partNo === '07-0812');
    if (k?.kind !== 'kanban') throw new Error('Regelkreis fehlt');
    k.cards = 1;
    for (const o of demo.layout.objects) {
      if (o.type === 'lineRack' && o.id === k.pointOfUseId) {
        for (const sl of o.slots) if (sl.partNo === k.partNo) sl.initialFullLT = 1;
      }
    }
    const r = scenarioSchema.safeParse(demo);
    expect(r.success ? [] : r.error.issues.map((i) => i.message).join('\n')).toMatch(
      /mindestens 2 Karten/,
    );
    k.trigger = 'onFirstPick';
    expect(scenarioSchema.safeParse(demo).success).toBe(true);
  });
});
