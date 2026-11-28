import { describe, expect, it } from 'vitest';
import type { LayoutObject } from '../schema/scenario';
import { accessPointPosition, pointKey } from './geometry';

const rack = (rotation: 0 | 90 | 180 | 270): LayoutObject => ({
  id: 'R',
  name: 'R',
  type: 'parking',
  rotation,
  // ungedreht 4 m × 2 m; bei 90°/270° liegt die Grundfläche als 2 m × 4 m vor
  rect: rotation % 180 === 0 ? { x: 10, y: 20, w: 4, h: 2 } : { x: 10, y: 20, w: 2, h: 4 },
  accessPoints: [],
});

describe('accessPointPosition', () => {
  it('dreht den Andienpunkt mit dem Objekt im Uhrzeigersinn', () => {
    // Andienpunkt mittig an der Oberkante des ungedrehten Objekts
    const local = { x: 2, y: 0 };
    expect(accessPointPosition(rack(0), local)).toEqual({ x: 12, y: 20 });
    expect(accessPointPosition(rack(90), local)).toEqual({ x: 12, y: 22 });
    expect(accessPointPosition(rack(180), local)).toEqual({ x: 12, y: 22 });
    expect(accessPointPosition(rack(270), local)).toEqual({ x: 10, y: 22 });
  });

  it('pointKey ist eindeutig je Koordinate', () => {
    expect(pointKey({ x: 1.5, y: 2 })).toBe('1.5,2');
  });
});
