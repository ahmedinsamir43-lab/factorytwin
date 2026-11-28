import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../sim/model/factory-model';
import { stopInfoOf } from './run-store';

const snap = (waitingFor: Snapshot['lines'][number]['waitingFor'], stopped = true): Snapshot =>
  ({
    time: 0,
    stations: [],
    lines: [{ id: 'L', stopped, finished: 0, waitingFor }],
    vehicles: [],
    slots: [],
  }) as unknown as Snapshot;

describe('Stillstandsursache für den Hinweis (H4, US-205)', () => {
  it('Fehlteil hat Vorrang vor Störung und Taktüberschreitung', () => {
    const info = stopInfoOf(
      snap([
        { station: 'ST-020', state: 'down', parts: [] },
        { station: 'ST-040', state: 'missingPart', parts: ['81-5001-L'] },
      ]),
    );
    expect(info).toEqual({ cause: 'missingPart', station: 'ST-040', parts: ['81-5001-L'] });
  });

  it('Störung vor Taktüberschreitung', () => {
    const info = stopInfoOf(
      snap([
        { station: 'ST-010', state: 'working', parts: [] },
        { station: 'ST-020', state: 'down', parts: [] },
      ]),
    );
    expect(info).toEqual({ cause: 'failure', station: 'ST-020', parts: [] });
  });

  it('sonst Taktüberschreitung, ohne Stillstand kein Hinweis', () => {
    expect(stopInfoOf(snap([{ station: 'ST-010', state: 'working', parts: [] }]))?.cause).toBe(
      'overrun',
    );
    expect(stopInfoOf(snap([], false))).toBeUndefined();
  });

  it('Personalmangel nach Störung, vor Taktüberschreitung', () => {
    const info = stopInfoOf(
      snap([
        { station: 'ST-010', state: 'working', parts: [] },
        { station: 'ST-070', state: 'unstaffed', parts: [] },
      ]),
    );
    expect(info).toEqual({ cause: 'staffing', station: 'ST-070', parts: [] });
  });
});
