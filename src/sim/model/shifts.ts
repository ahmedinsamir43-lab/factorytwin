import {
  parseClock as clockS,
  compileCalendar,
  type CompiledShift,
  headcount,
  paidSecondsWithin,
  type PersonnelRoleId,
  roleModelled,
} from '../../domain/calendar/calendar';
import { personnelRoleIds, type Scenario } from '../../domain/schema/scenario';
import type { Simulator } from '../core/simulator';
import type { PauseKind } from './breakdown';
import type { ModelEvent } from './events';

/** Kopfzahl je Rolle; `undefined` = Rolle nicht modelliert, also nicht begrenzt. */
export type Staffing = Readonly<Record<PersonnelRoleId, number | undefined>>;

export interface ShiftHost {
  readonly sim: Simulator<ModelEvent>;
  /** Pausenzustand anwenden: Linie und Logistik getrennt (Pausen mit `scope: line`). */
  applyPause(line: PauseKind | undefined, logistics: PauseKind | undefined): void;
  /** Kopfzahlen der neuen Schicht anwenden (A-14). */
  applyStaffing(staffing: Staffing): void;
  /** Kumulierte Belegungszeit je Rolle in s seit dem letzten Zurücksetzen der Statistik. */
  busyTotals(): Readonly<Record<PersonnelRoleId, number>>;
  /** Kumulierte Zahl fertiger Einheiten (alle Linien) seit Laufbeginn. */
  finishedTotal(): number;
}

interface Acc {
  operatingS: number;
  finished: number;
  readonly paidS: Record<string, number>;
  readonly busyS: Record<string, number>;
  costEur: number;
  /** Personalkosten ohne Werker:innen (Logistik), Planungsgröße nach `logistik-reviewer`. */
  logisticsCostEur: number;
}

const emptyAcc = (): Acc => ({
  operatingS: 0,
  finished: 0,
  paidS: {},
  busyS: {},
  costEur: 0,
  logisticsCostEur: 0,
});

/**
 * Schichtsteuerung (US-206, US-211, ADR-0009).
 *
 * - Zu jedem Schicht- und Pausenwechsel wird der Zustand neu bestimmt: außerhalb aktiver Schichten
 *   `offShift` für alle Ressourcen, in Pausen `break` (Pausen mit `scope: line` nur für die Linie).
 * - Zu Schichtbeginn gilt je Rolle die Kopfzahl der spezifischsten Besetzungsregel. Ohne Kalender
 *   gilt die Regel für Schichtart und Wochentag „*“ dauerhaft.
 * - Kennzahlen werden segmentweise zwischen Wechseln der Schicht der jeweiligen Schichtart
 *   zugerechnet, beschränkt auf den Auswertungszeitraum.
 */
export class ShiftController {
  readonly shifts: readonly CompiledShift[];
  private current: CompiledShift | undefined;
  private segStart = 0;
  private finishedAtSeg = 0;
  private busyAtSeg: Record<string, number> = {};
  private evalStarted: boolean;
  private readonly acc = new Map<string, Acc>();
  private readonly roleCost = new Map<string, number>();
  private readonly modelled: ReadonlySet<PersonnelRoleId>;

  constructor(
    private readonly scenario: Scenario,
    private readonly host: ShiftHost,
    private readonly evalStart: number,
    endTime: number,
  ) {
    this.evalStarted = evalStart === 0;
    const cal = scenario.calendar;
    this.shifts = cal ? compileCalendar(cal, endTime) : [];
    for (const r of scenario.personnel?.roles ?? []) this.roleCost.set(r.id, r.costEurPerH);
    const p = scenario.personnel;
    this.modelled = new Set(p ? personnelRoleIds.filter((r) => roleModelled(p, r)) : []);
  }

  get hasCalendar(): boolean {
    return this.scenario.calendar !== undefined;
  }

  /** Plant alle Wechselzeitpunkte ein und wendet den Anfangszustand an. */
  start(): void {
    const times = new Set<number>();
    for (const s of this.shifts) {
      times.add(s.startS);
      times.add(s.endS);
      for (const b of s.breaks) {
        times.add(b.startS);
        times.add(b.endS);
      }
    }
    for (const t of [...times].sort((a, b) => a - b)) {
      // Vor gleichzeitigen Fachereignissen, nach Einschwingende (−10) und Laufende (−20).
      if (t > 0) this.host.sim.scheduleAt(t, { k: 'calendarTick' }, -5);
    }
    this.rebase();
    this.apply(true);
  }

  private shiftAt(t: number): CompiledShift | undefined {
    return this.shifts.find((s) => s.startS <= t && t < s.endS);
  }

  /** Kopfzahlen für eine Schicht (oder ohne Kalender für die Standardregel). */
  staffingFor(shift: CompiledShift | undefined): Staffing {
    const p = this.scenario.personnel;
    const out = {} as Record<PersonnelRoleId, number | undefined>;
    for (const r of personnelRoleIds) {
      if (!p || !this.modelled.has(r)) out[r] = undefined;
      else if (shift) out[r] = headcount(p, shift, r);
      else
        out[r] = headcount(
          p,
          {
            key: '-',
            shiftTypeId: '*',
            week: 1,
            weekday: 1,
            startS: 0,
            endS: 0,
            night: false,
            breaks: [],
          },
          r,
        );
    }
    return out;
  }

  /** Kalenderzustand für die Anzeige: Wochentag, Schichtart, laufende Pause bzw. schichtfreie Zeit. */
  status(): {
    weekday: number;
    shiftTypeId: string | undefined;
    pause: 'break' | 'offShift' | undefined;
    pauseUntil: number | undefined;
  } {
    const now = this.host.sim.now;
    const cal = this.scenario.calendar;
    const offset = cal ? (cal.startWeekday - 1) * 86_400 + clockS(cal.startTime ?? '00:00') : 0;
    const weekday = (Math.floor((now + offset) / 86_400) % 7) + 1;
    const shift = this.shiftAt(now);
    if (!shift) {
      const next = this.shifts.find((s) => s.startS > now);
      return { weekday, shiftTypeId: undefined, pause: 'offShift', pauseUntil: next?.startS };
    }
    const br = shift.breaks.find((b) => b.startS <= now && now < b.endS);
    return {
      weekday,
      shiftTypeId: shift.shiftTypeId,
      pause: br ? 'break' : undefined,
      pauseUntil: br?.endS,
    };
  }

  /**
   * Zeitpunkt, zu dem ab `start` die Betriebszeit `durationS` vergangen ist: Pausen (alle Ressourcen)
   * und schichtfreie Zeit werden übersprungen. Ohne Kalender ist das `start + durationS`.
   */
  afterOperating(start: number, durationS: number): number {
    if (!this.hasCalendar) return start + durationS;
    let t = start;
    let left = durationS;
    for (const s of this.shifts) {
      if (s.endS <= t) continue;
      // Betriebsintervalle der Schicht ohne Pausen für alle Ressourcen
      let cursor = Math.max(t, s.startS);
      const breaks = s.breaks.filter((b) => b.scope === 'all' && b.endS > cursor);
      for (const b of [...breaks, { startS: s.endS, endS: s.endS }]) {
        const avail = Math.max(0, Math.min(b.startS, s.endS) - cursor);
        if (avail >= left) return cursor + left;
        left -= avail;
        cursor = Math.max(cursor, b.endS);
      }
      t = s.endS;
    }
    return t + left;
  }

  /** Ereignis `calendarTick`: Segment abschließen, Zustand neu bestimmen. */
  onTick(): void {
    this.closeSegment();
    this.apply(false);
  }

  private apply(initial: boolean): void {
    const now = this.host.sim.now;
    if (!this.hasCalendar) {
      if (initial) this.host.applyStaffing(this.staffingFor(undefined));
      return;
    }
    const shift = this.shiftAt(now);
    const changed = shift?.key !== this.current?.key || initial;
    this.current = shift;
    if (!shift) {
      this.host.applyPause('offShift', 'offShift');
      return;
    }
    if (changed) this.host.applyStaffing(this.staffingFor(shift));
    const br = shift.breaks.find((b) => b.startS <= now && now < b.endS);
    if (!br) this.host.applyPause(undefined, undefined);
    else this.host.applyPause('break', br.scope === 'all' ? 'break' : undefined);
  }

  /** Rechnet das laufende Segment [segStart, now) der aktuellen Schicht in `into` ein. */
  private accumulate(into: Map<string, Acc>): void {
    const now = this.host.sim.now;
    const a = Math.max(this.segStart, this.evalStarted ? this.evalStart : now);
    const key = this.current?.shiftTypeId ?? (this.hasCalendar ? undefined : '*');
    if (key === undefined || now <= a) return;
    const finished = this.host.finishedTotal();
    const busy = this.host.busyTotals();
    const acc = into.get(key) ?? emptyAcc();
    into.set(key, acc);
    const shift = this.current;
    const operating = shift ? paidSecondsWithin(shift, a, now) : now - a;
    acc.operatingS += operating;
    acc.finished += finished - this.finishedAtSeg;
    const staffing = this.staffingFor(shift);
    const surcharge = this.surchargePct(shift) / 100;
    for (const r of personnelRoleIds) {
      const n = staffing[r];
      if (n === undefined) continue;
      const paid = n * operating;
      acc.paidS[r] = (acc.paidS[r] ?? 0) + paid;
      acc.busyS[r] = (acc.busyS[r] ?? 0) + Math.max(0, busy[r] - (this.busyAtSeg[r] ?? 0));
      const cost = (paid / 3600) * (this.roleCost.get(r) ?? 0) * (1 + surcharge);
      acc.costEur += cost;
      if (r !== 'assembler') acc.logisticsCostEur += cost;
    }
  }

  /** Schließt das laufende Segment ab und beginnt ein neues. */
  closeSegment(): void {
    this.accumulate(this.acc);
    this.rebase();
  }

  /** Zuschlag in %: Nacht (ArbZG § 2) und Samstag bzw. Sonntag nach Starttag, additiv (A-43). */
  private surchargePct(shift: CompiledShift | undefined): number {
    const s = this.scenario.economics?.shiftSurcharges;
    if (!s || !shift) return 0;
    return (
      (shift.night ? s.nightPct : 0) +
      (shift.weekday === 6 ? s.saturdayPct : 0) +
      (shift.weekday === 7 ? s.sundayPct : 0)
    );
  }

  /** Ende der Einschwingphase: Zurechnungen aus der Einschwingphase verwerfen. */
  onWarmUpEnd(): void {
    this.acc.clear();
    this.evalStarted = true;
    this.rebase();
  }

  /** Basiswerte für das nächste Segment lesen (nach Segmentende oder Statistik-Reset). */
  rebase(): void {
    this.busyAtSeg = { ...this.host.busyTotals() };
    this.finishedAtSeg = this.host.finishedTotal();
    this.segStart = this.host.sim.now;
  }

  kpis(): Record<string, number> {
    const out: Record<string, number> = {};
    // Momentaufnahme inkl. laufendem Segment, ohne den Zustand zu verändern.
    const snapshot = this.preview();
    let paidAll = 0;
    let finishedAll = 0;
    let operatingAll = 0;
    let cost = 0;
    let logisticsCost = 0;
    const paidByRole: Record<string, number> = {};
    const busyByRole: Record<string, number> = {};
    for (const [type, a] of snapshot) {
      finishedAll += a.finished;
      operatingAll += a.operatingS;
      cost += a.costEur;
      logisticsCost += a.logisticsCostEur;
      if (this.hasCalendar) {
        out[`shift.${type}.operatingH`] = a.operatingS / 3600;
        out[`shift.${type}.throughputPerH`] =
          a.operatingS > 0 ? a.finished / (a.operatingS / 3600) : 0;
      }
      for (const [r, p] of Object.entries(a.paidS)) {
        paidAll += p;
        paidByRole[r] = (paidByRole[r] ?? 0) + p;
        busyByRole[r] = (busyByRole[r] ?? 0) + (a.busyS[r] ?? 0);
        if (this.hasCalendar) {
          out[`personnel.${r}.${type}.utilization`] = p > 0 ? (a.busyS[r] ?? 0) / p : 0;
        }
      }
    }
    if (this.hasCalendar) {
      out['throughputPerOperatingH'] = operatingAll > 0 ? finishedAll / (operatingAll / 3600) : 0;
      out['operatingH'] = operatingAll / 3600;
    }
    for (const [r, p] of Object.entries(paidByRole)) {
      out[`personnel.${r}.paidH`] = p / 3600;
      out[`personnel.${r}.utilization`] = p > 0 ? (busyByRole[r] ?? 0) / p : 0;
    }
    if (paidAll > 0) {
      out['personnel.paidH'] = paidAll / 3600;
      out['personnel.outputPerPersonH'] = finishedAll / (paidAll / 3600);
      out['personnel.costEur'] = cost;
      out['personnel.costEurPerUnit'] = finishedAll > 0 ? cost / finishedAll : 0;
      out['personnel.logisticsCostEurPerUnit'] = finishedAll > 0 ? logisticsCost / finishedAll : 0;
    }
    return out;
  }

  /** Zurechnungen einschließlich des laufenden Segments, ohne den Zustand zu verändern. */
  private preview(): Map<string, Acc> {
    const copy = new Map<string, Acc>();
    for (const [k, a] of this.acc)
      copy.set(k, { ...a, paidS: { ...a.paidS }, busyS: { ...a.busyS } });
    this.accumulate(copy);
    return copy;
  }
}
