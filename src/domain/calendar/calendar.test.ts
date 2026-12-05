import { describe, expect, it } from 'vitest';
import {
  type Calendar,
  CalendarError,
  compileCalendar,
  headcount,
  paidSecondsWithin,
  type Personnel,
  roleModelled,
} from './calendar';

const H = 3600;
const DAY = 24 * H;

const threeShift = (extra: Partial<Calendar> = {}): Calendar => ({
  startWeekday: 1,
  startTime: '06:00',
  shiftTypes: [
    {
      id: 'F',
      name: 'Früh',
      start: '06:00',
      end: '14:00',
      breaks: [
        { start: '09:00', durationS: 900 },
        { start: '11:30', durationS: 900 },
      ],
    },
    { id: 'S', name: 'Spät', start: '14:00', end: '22:00', breaks: [] },
    {
      id: 'N',
      name: 'Nacht',
      start: '22:00',
      end: '06:00',
      breaks: [{ start: '01:00', durationS: 900, scope: 'line' }],
    },
  ],
  weekPlan: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, shiftTypeIds: ['F', 'S', 'N'] })),
  ...extra,
});

describe('Schichtkalender (US-206)', () => {
  it('3-Schicht-Betrieb Mo–Fr: 15 Schichten je Woche, lückenlos von Mo 6 Uhr bis Sa 6 Uhr', () => {
    const shifts = compileCalendar(threeShift(), 7 * DAY);
    expect(shifts).toHaveLength(15);
    expect(shifts[0]).toMatchObject({ key: 'W1-1-F', startS: 0, endS: 8 * H, night: false });
    for (let i = 1; i < shifts.length; i++) expect(shifts[i]?.startS).toBe(shifts[i - 1]?.endS);
    expect(shifts.at(-1)).toMatchObject({ key: 'W1-5-N', endS: 5 * DAY });
  });

  it('Schicht über Mitternacht gehört zum Starttag; Pausen nach Mitternacht liegen am Folgetag', () => {
    const n = compileCalendar(threeShift(), 2 * DAY).find((s) => s.key === 'W1-1-N');
    expect(n).toMatchObject({ weekday: 1, startS: 16 * H, endS: 24 * H, night: true });
    expect(n?.breaks).toEqual([{ startS: 19 * H, endS: 19 * H + 900, scope: 'line' }]);
  });

  it('Nachtarbeit nach ArbZG § 2: nur bei mehr als 2 h zwischen 23 und 6 Uhr', () => {
    const cal = threeShift({
      shiftTypes: [
        { id: 'A', name: 'bis 1 Uhr', start: '17:00', end: '01:00', breaks: [] },
        { id: 'B', name: 'bis 2 Uhr', start: '18:00', end: '02:00', breaks: [] },
      ],
      weekPlan: [
        { weekday: 1, shiftTypeIds: ['A'] },
        { weekday: 3, shiftTypeIds: ['B'] },
      ],
    });
    const s = compileCalendar(cal, 7 * DAY);
    expect(s.find((x) => x.shiftTypeId === 'A')?.night).toBe(false); // genau 2 h
    expect(s.find((x) => x.shiftTypeId === 'B')?.night).toBe(true); // 3 h
  });

  it('Nachtschicht abschalten (2-Schicht-Betrieb am Freitag) und Zusatzschicht Sa-Früh zuschalten', () => {
    const cal = threeShift({
      weekPlan: [
        ...[1, 2, 3, 4].map((weekday) => ({ weekday, shiftTypeIds: ['F', 'S', 'N'] })),
        { weekday: 5, shiftTypeIds: ['F', 'S'] },
      ],
      extraShifts: [{ week: 1, weekday: 6, shiftTypeId: 'F' }],
      cancelledShifts: [{ week: 1, weekday: 2, shiftTypeId: 'S' }],
    });
    const keys = compileCalendar(cal, 7 * DAY).map((s) => s.key);
    expect(keys).not.toContain('W1-5-N');
    expect(keys).not.toContain('W1-2-S');
    expect(keys).toContain('W1-6-F');
    expect(keys).toHaveLength(14);
  });

  it('erkennt Überlappungen und Pausen außerhalb der Schicht', () => {
    const overlap = threeShift({
      shiftTypes: [
        { id: 'F', name: 'Früh', start: '06:00', end: '14:30', breaks: [] },
        { id: 'S', name: 'Spät', start: '14:00', end: '22:00', breaks: [] },
      ],
      weekPlan: [{ weekday: 1, shiftTypeIds: ['F', 'S'] }],
    });
    expect(() => compileCalendar(overlap, 7 * DAY)).toThrow(CalendarError);
    const badBreak = threeShift({
      shiftTypes: [
        {
          id: 'F',
          name: 'Früh',
          start: '06:00',
          end: '14:00',
          breaks: [{ start: '13:50', durationS: 900 }],
        },
      ],
      weekPlan: [{ weekday: 1, shiftTypeIds: ['F'] }],
    });
    expect(() => compileCalendar(badBreak, 7 * DAY)).toThrow(/außerhalb/);
  });

  it('Kalenderbeginn mitten in der Woche und Horizont über mehrere Wochen', () => {
    const cal = threeShift({ startWeekday: 5, startTime: '22:00' });
    const s = compileCalendar(cal, 4 * DAY);
    expect(s[0]).toMatchObject({ key: 'W1-5-N', startS: 0 });
    // danach Wochenende ohne Schicht, Montag Früh der Woche 2 nach 56 h
    expect(s[1]).toMatchObject({ key: 'W2-1-F', startS: 8 * H + 2 * DAY });
  });

  it('bezahlte Zeit = Schichtdauer ohne Pausen, anteilig im Intervall', () => {
    const f = compileCalendar(threeShift(), DAY)[0];
    if (!f) throw new Error('Schicht fehlt');
    expect(paidSecondsWithin(f, 0, DAY)).toBe(8 * H - 1800);
    expect(paidSecondsWithin(f, 0, 3 * H + 450)).toBe(3 * H);
  });
});

describe('Personalbesetzung (US-211)', () => {
  const p: Personnel = {
    roles: [{ id: 'picker', name: 'Kommissionierer:in', costEurPerH: 40 }],
    staffing: [
      { shiftTypeId: '*', weekday: '*', headcount: { picker: 1, assembler: 7 } },
      { shiftTypeId: 'N', weekday: '*', headcount: { picker: 2 } },
      { shiftTypeId: '*', weekday: 3, headcount: { picker: 3 } },
      { shiftTypeId: 'N', weekday: 3, week: 2, headcount: { picker: 5 } },
    ],
  };
  const shifts = compileCalendar(threeShift(), 14 * DAY);
  const at = (key: string) => {
    const s = shifts.find((x) => x.key === key);
    if (!s) throw new Error(key);
    return s;
  };

  it('spezifischste Regel gewinnt: Woche vor Wochentag vor Schichtart vor Standard', () => {
    expect(headcount(p, at('W1-1-F'), 'picker')).toBe(1);
    expect(headcount(p, at('W1-1-N'), 'picker')).toBe(2);
    expect(headcount(p, at('W1-3-N'), 'picker')).toBe(3);
    expect(headcount(p, at('W2-3-N'), 'picker')).toBe(5);
    expect(headcount(p, at('W1-2-S'), 'assembler')).toBe(7);
  });

  it('nicht erwähnte Rollen gelten als unbegrenzt, erwähnte ohne passende Regel als 0', () => {
    expect(roleModelled(p, 'receiving')).toBe(false);
    expect(roleModelled(p, 'picker')).toBe(true);
    const q: Personnel = {
      roles: [],
      staffing: [{ shiftTypeId: 'F', weekday: '*', headcount: { picker: 1 } }],
    };
    expect(headcount(q, at('W1-1-S'), 'picker')).toBe(0);
  });
});
