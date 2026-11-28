import type { z } from 'zod';
import type { calendarSchema, personnelRoleIdSchema, personnelSchema } from '../schema/scenario';

/**
 * Kompilierung des Schichtkalenders in konkrete Schicht- und Pausenintervalle (US-206, ADR-0009).
 *
 * - t = 0 entspricht `startWeekday` um `startTime` in Woche 1.
 * - Eine Schicht gehört zu dem Tag, an dem sie beginnt; Ende ≤ Beginn bedeutet Folgetag.
 * - Nachtschicht nach ArbZG § 2 Abs. 3 und 4: mehr als zwei Stunden zwischen 23 und 6 Uhr.
 * - Aktive Schichten dürfen sich nicht überlappen; Lücken sind betriebsfreie Zeit.
 */

export type Calendar = z.infer<typeof calendarSchema>;
export type Personnel = z.infer<typeof personnelSchema>;
export type PersonnelRoleId = z.infer<typeof personnelRoleIdSchema>;

const DAY = 86_400;
const WEEK = 7 * DAY;

export interface CompiledBreak {
  readonly startS: number;
  readonly endS: number;
  readonly scope: 'all' | 'line';
}

export interface CompiledShift {
  /** Eindeutiger Schlüssel „W<Woche>-<Wochentag>-<Schichtart>“. */
  readonly key: string;
  readonly shiftTypeId: string;
  readonly week: number;
  readonly weekday: number;
  readonly startS: number;
  readonly endS: number;
  readonly night: boolean;
  readonly breaks: readonly CompiledBreak[];
}

export function parseClock(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60;
}

/** Zeitpunkt von t = 0 in Sekunden ab Montag 00:00 der Woche 1. */
export function calendarOffsetS(cal: Calendar): number {
  return (cal.startWeekday - 1) * DAY + parseClock(cal.startTime ?? '00:00');
}

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** Nachtarbeit: mehr als 2 h im Zeitraum 23–6 Uhr (absolute Zeit ab Montag 00:00). */
function isNight(absStart: number, absEnd: number): boolean {
  let night = 0;
  const firstDay = Math.floor(absStart / DAY) - 1;
  const lastDay = Math.floor(absEnd / DAY);
  for (let d = firstDay; d <= lastDay; d++) {
    night += overlap(absStart, absEnd, d * DAY + 23 * 3600, d * DAY + 30 * 3600);
  }
  return night > 2 * 3600;
}

export class CalendarError extends Error {}

/**
 * Liefert alle Schichten, die das Intervall [0, horizonS) berühren, nach Beginn sortiert.
 * Wirft `CalendarError` bei Überlappung oder Pausen außerhalb der Schicht.
 */
export function compileCalendar(cal: Calendar, horizonS: number): CompiledShift[] {
  const offset = calendarOffsetS(cal);
  const types = new Map(cal.shiftTypes.map((t) => [t.id, t]));
  const weeks = Math.ceil((offset + horizonS) / WEEK) + 1;
  const shifts: CompiledShift[] = [];
  const key = (w: number, d: number, t: string) => `W${String(w)}-${String(d)}-${t}`;
  const cancelled = new Set(
    (cal.cancelledShifts ?? []).map((c) => key(c.week, c.weekday, c.shiftTypeId)),
  );
  for (let w = 1; w <= weeks; w++) {
    for (let d = 1; d <= 7; d++) {
      const ids = new Set(
        cal.weekPlan.filter((p) => p.weekday === d).flatMap((p) => p.shiftTypeIds),
      );
      for (const e of cal.extraShifts ?? [])
        if (e.week === w && e.weekday === d) ids.add(e.shiftTypeId);
      for (const tid of ids) {
        const k = key(w, d, tid);
        if (cancelled.has(k)) continue;
        const t = types.get(tid);
        if (!t) throw new CalendarError(`Schichtart ${tid} ist nicht definiert`);
        const dayAbs = (w - 1) * WEEK + (d - 1) * DAY;
        const s0 = parseClock(t.start);
        const s1 = parseClock(t.end);
        const absStart = dayAbs + s0;
        const absEnd = dayAbs + (s1 > s0 ? s1 : s1 + DAY);
        const startS = absStart - offset;
        const endS = absEnd - offset;
        if (endS <= 0 || startS >= horizonS) continue;
        const breaks = t.breaks.map((b) => {
          let bs = dayAbs + parseClock(b.start);
          if (bs < absStart) bs += DAY;
          const be = bs + b.durationS;
          if (be > absEnd) {
            throw new CalendarError(`Pause ${b.start} liegt außerhalb der Schicht ${t.id}`);
          }
          return { startS: bs - offset, endS: be - offset, scope: b.scope ?? 'all' };
        });
        shifts.push({
          key: k,
          shiftTypeId: tid,
          week: w,
          weekday: d,
          startS,
          endS,
          night: isNight(absStart, absEnd),
          breaks: breaks.sort((a, b) => a.startS - b.startS),
        });
      }
    }
  }
  shifts.sort((a, b) => a.startS - b.startS);
  for (let i = 1; i < shifts.length; i++) {
    const prev = shifts[i - 1];
    const cur = shifts[i];
    if (prev && cur && cur.startS < prev.endS) {
      throw new CalendarError(`Schichten ${prev.key} und ${cur.key} überlappen sich`);
    }
  }
  return shifts;
}

/** Ob die Rolle in irgendeiner Besetzungsregel vorkommt; sonst gilt sie als nicht begrenzt. */
export function roleModelled(p: Personnel, role: PersonnelRoleId): boolean {
  return p.staffing.some((r) => r.headcount[role] !== undefined);
}

/**
 * Kopfzahl einer Rolle in einer konkreten Schicht: spezifischste passende Regel (Woche vor Wochentag
 * vor Schichtart vor '*'); bei Gleichstand gewinnt die spätere Regel. Ohne passende Regel 0.
 */
export function headcount(p: Personnel, shift: CompiledShift, role: PersonnelRoleId): number {
  let best = -1;
  let value = 0;
  for (const r of p.staffing) {
    const n = r.headcount[role];
    if (n === undefined) continue;
    if (r.week !== undefined && r.week !== shift.week) continue;
    if (r.weekday !== '*' && r.weekday !== shift.weekday) continue;
    if (r.shiftTypeId !== '*' && r.shiftTypeId !== shift.shiftTypeId) continue;
    const score =
      (r.week !== undefined ? 4 : 0) +
      (r.weekday !== '*' ? 2 : 0) +
      (r.shiftTypeId !== '*' ? 1 : 0);
    if (score >= best) {
      best = score;
      value = n;
    }
  }
  return value;
}

/**
 * Bezahlte Zeit einer Schicht im Intervall [a, b): Schichtdauer ohne Pausen. Auch Pausen mit
 * `scope: line` werden abgezogen, weil das Logistikpersonal seine Pause versetzt nimmt (A-42).
 */
export function paidSecondsWithin(shift: CompiledShift, a: number, b: number): number {
  let t = overlap(shift.startS, shift.endS, a, b);
  for (const br of shift.breaks) t -= overlap(br.startS, br.endS, a, b);
  return Math.max(0, t);
}
