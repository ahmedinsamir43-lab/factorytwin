import type { LayoutObject } from '../schema/scenario';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Absolute Lage eines Andienpunkts in m. `rect` beschreibt die Grundfläche nach Rotation;
 * `local` bezieht sich auf das ungedrehte Objekt. Rotation im Uhrzeigersinn (y-Achse nach unten).
 */
export function accessPointPosition(obj: LayoutObject, local: Point): Point {
  const { x, y, w, h } = obj.rect;
  switch (obj.rotation) {
    case 0:
      return { x: x + local.x, y: y + local.y };
    case 90:
      // ungedrehte Breite = h, Höhe = w
      return { x: x + (w - local.y), y: y + local.x };
    case 180:
      return { x: x + (w - local.x), y: y + (h - local.y) };
    case 270:
      return { x: x + local.y, y: y + (h - local.x) };
  }
}

export const pointKey = (p: Point): string => `${String(p.x)},${String(p.y)}`;
