import type { LayoutObject } from '../domain/schema/scenario';

/**
 * Projektion der Hallendaten auf die Zeichenfläche (US-309). Die Daten bleiben zweidimensional in
 * Metern; die Projektion bildet Boden (x, y) und Höhe z auf Bildschirmmeter ab, die anschließend
 * nur noch verschoben und gleichmäßig skaliert werden (Kamera).
 *
 * Isometrie im üblichen 2:1-Format der Spielegrafik (ADR-0016): Drehung um 45° und Stauchung der
 * Tiefe auf die Hälfte; Höhen mit dem Faktor √(2/3) ≈ 0,82 wie in der echten Isometrie.
 */
export type ViewMode = 'top' | 'iso';

export interface Projection {
  readonly mode: ViewMode;
  /** sx = a·x + b·y */
  readonly a: number;
  readonly b: number;
  /** sy = c·x + d·y − zScale·z */
  readonly c: number;
  readonly d: number;
  readonly zScale: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export const TOP_VIEW: Projection = { mode: 'top', a: 1, b: 0, c: 0, d: 1, zScale: 0 };

const H = Math.SQRT1_2;
export const ISO_VIEW: Projection = {
  mode: 'iso',
  a: H,
  b: -H,
  c: H / 2,
  d: H / 2,
  zScale: Math.sqrt(2 / 3),
};

export const projectionOf = (mode: ViewMode): Projection => (mode === 'iso' ? ISO_VIEW : TOP_VIEW);

/** Bodenpunkt bzw. Punkt in der Höhe z (m) in Bildschirmmeter. */
export function project(p: Projection, x: number, y: number, z = 0): Point {
  return { x: p.a * x + p.b * y, y: p.c * x + p.d * y - p.zScale * z };
}

/** Umkehrung für Punkte auf dem Boden (z = 0). */
export function unproject(p: Projection, sx: number, sy: number): Point {
  const det = p.a * p.d - p.b * p.c;
  return { x: (p.d * sx - p.b * sy) / det, y: (-p.c * sx + p.a * sy) / det };
}

/** Umschließendes Rechteck der Halle (Breite × Tiefe) einschließlich der höchsten Objekte. */
export function projectedBounds(
  p: Projection,
  widthM: number,
  depthM: number,
  maxHeightM: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const pts: Point[] = [];
  for (const [x, y] of [
    [0, 0],
    [widthM, 0],
    [0, depthM],
    [widthM, depthM],
  ] as const)
    for (const z of [0, maxHeightM]) pts.push(project(p, x, y, z));
  return {
    minX: Math.min(...pts.map((q) => q.x)),
    minY: Math.min(...pts.map((q) => q.y)),
    maxX: Math.max(...pts.map((q) => q.x)),
    maxY: Math.max(...pts.map((q) => q.y)),
  };
}

/**
 * Darstellungshöhe je Objektart in m (Annahme A-68): grobe Richtwerte für einen räumlichen
 * Eindruck, ohne Einfluss auf die Simulation. 0 = flache Bodenmarkierung ohne Quader.
 */
export const OBJECT_HEIGHT_M: Readonly<Record<LayoutObject['type'], number>> = {
  station: 1.2,
  lineRack: 1.8,
  stagingArea: 1.2,
  supermarket: 2.2,
  buffer: 1.0,
  emptiesArea: 1.5,
  shipping: 0,
  parking: 0,
  storage: 5.0,
  dock: 0,
};

export const objectHeight = (type: LayoutObject['type']): number => OBJECT_HEIGHT_M[type];

/**
 * Waagerechte Breite der Deckfläche durch ihren Mittelpunkt in der 2:1-Isometrie (m): √2·min(w, h).
 * Bei länglichen Grundflächen begrenzen die beiden langen Kanten die Zeile (UI-Review US-309 M-b).
 */
export const rhombusLabelWidth = (w: number, h: number): number => Math.SQRT2 * Math.min(w, h);

export interface BoxFaces {
  /** Deckfläche, rechte Seite (Normale +x) und Vorderseite (Normale +y) als Punktfolgen. */
  readonly top: readonly Point[];
  readonly right: readonly Point[];
  readonly front: readonly Point[];
}

/**
 * Sichtbare Flächen eines achsparallelen Quaders. In der Isometrie blickt der Betrachter aus
 * Richtung +x/+y, sichtbar sind daher Deckfläche, rechte Seite und Vorderseite.
 */
export function boxFaces(p: Projection, r: LayoutObject['rect'], h: number): BoxFaces {
  const x1 = r.x + r.w;
  const y1 = r.y + r.h;
  const P = (x: number, y: number, z: number) => project(p, x, y, z);
  return {
    top: [P(r.x, r.y, h), P(x1, r.y, h), P(x1, y1, h), P(r.x, y1, h)],
    right: [P(x1, r.y, 0), P(x1, y1, 0), P(x1, y1, h), P(x1, r.y, h)],
    front: [P(r.x, y1, 0), P(x1, y1, 0), P(x1, y1, h), P(r.x, y1, h)],
  };
}

/**
 * Zeichenreihenfolge (Maleralgorithmus) für achsparallele Quader bei Blick aus Richtung +x/+y.
 * Für überlappungsfreie Grundrisse liegt A genau dann hinter B, wenn A vollständig vor B in x
 * (A.x + A.w ≤ B.x) oder in y (A.y + A.h ≤ B.y) endet. Gilt beides wechselseitig, überdecken sich
 * die Quader auf dem Bildschirm nicht und die Reihenfolge ist beliebig. Aus der Relation wird eine
 * topologische Sortierung gebildet (O(n²), unkritisch bei Layoutgröße); unter den jeweils
 * freien Objekten entscheidet die Summe der Mittelpunktkoordinaten, die auch bei Zyklen
 * (überlappende Grundrisse, Regelverstoß) als Ersatz dient (UI-Review US-309 H2).
 */
export function paintOrder<T extends { rect: LayoutObject['rect'] }>(objects: readonly T[]): T[] {
  const n = objects.length;
  const depth = (o: T) => o.rect.x + o.rect.w / 2 + o.rect.y + o.rect.h / 2;
  const behind = (a: T, b: T) => a.rect.x + a.rect.w <= b.rect.x || a.rect.y + a.rect.h <= b.rect.y;
  const succ: number[][] = objects.map(() => []);
  const indeg = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const a = objects[i];
      const b = objects[j];
      if (i === j || !a || !b) continue;
      if (behind(a, b) && !behind(b, a)) {
        succ[i]?.push(j);
        indeg[j] = (indeg[j] ?? 0) + 1;
      }
    }
  const done = new Array<boolean>(n).fill(false);
  const out: T[] = [];
  while (out.length < n) {
    // freies Objekt mit kleinster Tiefe; bei einem Zyklus das tiefste verbleibende
    let pick = -1;
    let pickFree = false;
    for (let i = 0; i < n; i++) {
      const o = objects[i];
      if (done[i] || !o) continue;
      const free = (indeg[i] ?? 0) === 0;
      const p = pick >= 0 ? objects[pick] : undefined;
      if (
        pick < 0 ||
        (free && !pickFree) ||
        (free === pickFree && p !== undefined && depth(o) < depth(p))
      ) {
        pick = i;
        pickFree = free;
      }
    }
    const o = objects[pick];
    if (!o) break;
    done[pick] = true;
    out.push(o);
    for (const j of succ[pick] ?? []) indeg[j] = (indeg[j] ?? 0) - 1;
  }
  return out;
}

/** Punkt-in-Polygon-Test (Strahlverfahren) für die Auswahl eines Quaders per Klick. */
export function insidePolygon(poly: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (!a || !b) continue;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
