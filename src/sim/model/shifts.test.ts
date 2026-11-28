import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../domain/schema/scenario';
import { Simulator } from '../core/simulator';
import { describeEvent, type ModelEvent } from './events';
import { ShiftController } from './shifts';

const H = 3600;

function controller(calendar: Scenario['calendar']): ShiftController {
  const sim = new Simulator<ModelEvent>({ describe: describeEvent });
  const scenario = { calendar, personnel: undefined, economics: undefined } as unknown as Scenario;
  return new ShiftController(
    scenario,
    {
      sim,
      applyPause: () => undefined,
      applyStaffing: () => undefined,
      busyTotals: () => ({
        assembler: 0,
        tuggerDriver: 0,
        forkliftDriver: 0,
        picker: 0,
        receiving: 0,
      }),
      finishedTotal: () => 0,
    },
    0,
    14 * 24 * H,
  );
}

describe('ShiftController.afterOperating (Betriebszeit, A-47)', () => {
  const cal: Scenario['calendar'] = {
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
          { start: '11:30', durationS: 900, scope: 'line' },
        ],
      },
    ],
    weekPlan: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, shiftTypeIds: ['F'] })),
  };

  it('ohne Kalender: Kalenderzeit', () => {
    expect(controller(undefined).afterOperating(100, 50)).toBe(150);
  });

  it('überspringt Pausen für alle Ressourcen, nicht aber Pausen nur der Linie', () => {
    const c = controller(cal);
    expect(c.afterOperating(0, 2 * H)).toBe(2 * H);
    // 08:00 + 2 h Betriebszeit: Pause 09:00–09:15 ⇒ 10:15
    expect(c.afterOperating(2 * H, 2 * H)).toBe(4 * H + 900);
    // 11:00 + 1 h: Pause 11:30 gilt nur für die Linie ⇒ 12:00
    expect(c.afterOperating(5 * H, H)).toBe(6 * H);
  });

  it('überspringt die schichtfreie Zeit bis zur nächsten Schicht', () => {
    const c = controller(cal);
    // 13:00 + 2 h: 1 h bis Schichtende, dann ab Di 06:00 (t = 24 h) eine weitere Stunde
    expect(c.afterOperating(7 * H, 2 * H)).toBe(24 * H + H);
  });
});
