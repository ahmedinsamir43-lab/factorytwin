import type { LayoutObject } from '../domain/schema/scenario';
import type { StationState, TuggerState } from '../sim/model/factory-model';

/**
 * Farben und Symbole der Darstellung. Zustände sind nie allein über Farbe codiert
 * (WCAG 2.1, Kriterium 1.4.1): Jeder Zustand hat zusätzlich ein Symbol.
 */
export interface CanvasTheme {
  readonly background: number;
  readonly gridMinor: number;
  readonly gridMajor: number;
  readonly hall: number;
  readonly way: number;
  readonly wayEdge: number;
  readonly text: number;
  readonly selection: number;
  readonly violation: number;
}

export const lightTheme: CanvasTheme = {
  background: 0xe9edf2,
  gridMinor: 0xd5dbe3,
  gridMajor: 0xb3bdca,
  hall: 0xf8f9fb,
  way: 0xfbe7a6,
  wayEdge: 0xc9a227,
  text: 0x1c2430,
  selection: 0x1f5fae,
  violation: 0xc62828,
};

export const darkTheme: CanvasTheme = {
  background: 0x0e1217,
  gridMinor: 0x222a35,
  gridMajor: 0x34404f,
  hall: 0x161b22,
  way: 0x4a3f1a,
  wayEdge: 0xb08d1f,
  text: 0xe6eaf0,
  selection: 0x6ea8ff,
  violation: 0xff6b6b,
};

export const objectColor: Record<LayoutObject['type'], number> = {
  station: 0x8fa9c9,
  lineRack: 0x7fb3a3,
  stagingArea: 0xb7a58a,
  supermarket: 0x9cc18a,
  buffer: 0xc2b0d6,
  emptiesArea: 0xbdbdbd,
  shipping: 0xd9a58a,
  parking: 0xcfd8dc,
};

export const stationStateStyle: Record<StationState, { color: number; symbol: string }> = {
  empty: { color: 0x9aa5b1, symbol: '○' },
  working: { color: 0x2e7d32, symbol: '▶' },
  done: { color: 0x1565c0, symbol: '✓' },
  missingPart: { color: 0xc62828, symbol: '!' },
  starved: { color: 0x9aa5b1, symbol: '…' },
  blocked: { color: 0xef6c00, symbol: '■' },
};

export const tuggerStateStyle: Record<TuggerState, { color: number; symbol: string }> = {
  idle: { color: 0x607d8b, symbol: 'P' },
  travelLoaded: { color: 0x1565c0, symbol: '▶' },
  travelEmpty: { color: 0x90a4ae, symbol: '▷' },
  handling: { color: 0xef6c00, symbol: '⇅' },
};
