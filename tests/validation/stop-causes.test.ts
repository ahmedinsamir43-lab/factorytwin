import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../src/domain/schema/scenario';
import type { FactoryModel } from '../../src/sim/model/factory-model';
import { DET_TOL, c, kpi, must, newModel, relErr } from './support/factory-reference';
import { loadDemoV1, referenceBase } from './support/logistics-reference';

/**
 * Bandstillstand nach Ursache (Befund K1, Prüflauf 8).
 *
 * 1. Deterministisch: Zwei zum Taktende nicht fertige Stationen (ST-030 mit Störung, ST-050 mit
 *    80 s > Takt): Störung hat Vorrang vor Taktüberschreitung; Dauer und Anzahl je Ursache exakt
 *    nach unabhängiger Taktrekursion.
 * 2. Summe der Ursachen + laufender Stillstand = Bandstillstand (aus dem Snapshot integriert,
 *    ohne Pausen) = stopShare · Auswertungsdauer.
 * 3. Die verbuchte Ursache entspricht der im Snapshot angezeigten Ursache unmittelbar vor dem
 *    Stillstandsende (gleiche Regel für Verbuchung und Anzeige).
 */

function twoLateStations(W: number, R: number, mtbf: number, mttr: number): Scenario {
  const s = referenceBase();
  s.bom = [];
  const line = must(s.lines[0], 'Linie');
  line.stations.forEach((st, i) => {
    st.processTimeS = c(i === 4 ? 80 : 60);
  });
  must(line.stations[2], 'ST-030').failure = { mtbfS: c(mtbf), mttrS: c(mttr) };
  s.experiment = { ...s.experiment, warmUpS: W, runLengthS: R };
  return s;
}

/** Taktrekursion: Station i trägt ab Takt i eine Einheit; Station k störbar (Betriebszeit). */
function recurrence(
  T: number,
  p: readonly number[],
  k: number,
  mtbf: number,
  mttr: number,
  W: number,
  R: number,
) {
  const E = W + R;
  let tau = 0;
  let m = 1;
  const r = { failure: { n: 0, s: 0 }, overrun: { n: 0, s: 0 } };
  for (let j = 0; tau < E; j++) {
    let latest = tau;
    let failed = false;
    p.forEach((pi, i) => {
      if (j < i) return;
      let done = tau + pi;
      if (i === k) {
        const op = (j - k) * pi;
        if (m * mtbf > op && m * mtbf < op + pi) {
          done += mttr;
          failed = true;
          m++;
        }
      }
      latest = Math.max(latest, done);
    });
    const next = Math.max(tau + T, latest);
    if (next > tau + T && next < E && next > W) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- im forEach-Rückruf gesetzt
      const cause = failed ? r.failure : r.overrun;
      cause.n++;
      cause.s += next - Math.max(tau + T, W);
    }
    tau = next;
  }
  return r;
}

describe('Ursachenvorrang bei mehreren späten Stationen (deterministisch)', () => {
  it.each([
    { W: 0, R: 6 * 3600 },
    { W: 4111, R: 5 * 3600 },
  ])('Störung vor Taktüberschreitung, Fenster [$W; $W + $R)', ({ W, R }) => {
    const s = twoLateStations(W, R, 617.3, 120);
    const line = must(s.lines[0], 'Linie');
    const p = line.stations.map((st) =>
      st.processTimeS.kind === 'const' ? st.processTimeS.value : NaN,
    );
    const exp = recurrence(line.taktTimeS, p, 2, 617.3, 120, W, R);
    const r = newModel(s).run();
    expect(exp.failure.n).toBeGreaterThan(5);
    expect(exp.overrun.n).toBeGreaterThan(100);
    expect(kpi(r, 'stopsFailure')).toBe(exp.failure.n);
    expect(relErr(kpi(r, 'stopFailureMin') * 60, exp.failure.s)).toBeLessThan(DET_TOL);
    expect(relErr(kpi(r, 'stopOverrunMin') * 60, exp.overrun.s)).toBeLessThan(DET_TOL);
    expect(kpi(r, 'stopMissingPartMin')).toBe(0);
  });
});

/** Integriert den Bandstillstand aus dem Snapshot und prüft die Ursache beim Stillstandsende. */
function observeStops(m: FactoryModel, warmUpS: number) {
  let stopped = 0;
  let last = m.sim.now;
  let mismatches = 0;
  const counts = () => {
    const k = m.kpis();
    return {
      missingPart: k['stopsMissingPart'] ?? 0,
      failure: k['stopsFailure'] ?? 0,
      minutes:
        (k['stopMissingPartMin'] ?? 0) +
        (k['stopFailureMin'] ?? 0) +
        (k['stopOverrunMin'] ?? 0) +
        (k['stopStaffingMin'] ?? 0),
    };
  };
  let prev = counts();
  while (!m.finished) {
    const snap = m.snapshot();
    const stop = must(snap.lines[0], 'Linie').stop;
    const paused = snap.calendar?.pause !== undefined;
    m.advance(Number.POSITIVE_INFINITY, 1);
    const now = m.sim.now;
    if (stop && !paused) stopped += Math.max(0, now - Math.max(last, warmUpS));
    last = now;
    if (now > warmUpS) {
      const cur = counts();
      if (cur.missingPart > prev.missingPart && stop?.cause !== 'missingPart') mismatches++;
      if (cur.failure > prev.failure && stop?.cause !== 'failure') mismatches++;
      prev = cur;
    } else prev = counts();
  }
  return { stopped, mismatches };
}

describe('Summe der Ursachen = Bandstillstand', () => {
  function staffingShortage(): Scenario {
    const s = structuredClone(loadDemoV1());
    must(s.personnel, 'Personal').staffing.push({
      shiftTypeId: 'S',
      weekday: '*',
      headcount: { assembler: 6 },
    });
    return s;
  }

  it.each([
    { name: 'Demo v1, Rep. 0', s: loadDemoV1(), rep: 0 },
    { name: 'Demo v1, Rep. 1', s: loadDemoV1(), rep: 1 },
    {
      name: 'Demo v1, Personalmangel in der Spätschicht (6 von 7 Werker:innen)',
      s: staffingShortage(),
      rep: 0,
    },
  ])('$name', ({ s, rep }) => {
    const m = newModel(s, 2026, rep);
    const { stopped, mismatches } = observeStops(m, s.experiment.warmUpS);
    const r = m.results();
    // stopShare bezieht sich auf die Betriebszeit der Linie (ohne Pausen, schichtfreie Zeit)
    const operatingS = (r.kpis['operatingH'] ?? s.experiment.runLengthS / 3600) * 3600;
    const share = kpi(r, 'stopShare') * operatingS;
    console.info(
      `[Stillstand] integriert ${stopped.toFixed(1)} s, stopShare · R ${share.toFixed(1)} s`,
    );
    expect(stopped).toBeGreaterThan(0);
    expect(mismatches).toBe(0);
    expect(Math.abs(share - stopped)).toBeLessThan(1e-6 * Math.max(1, stopped));
  });
});
