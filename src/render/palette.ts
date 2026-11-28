import type { LayoutObject } from '../domain/schema/scenario';
import type { StationState, TuggerState } from '../sim/model/factory-model';

/**
 * Semantische Farben der Darstellung (Befund M1 des ui-reviewer):
 * Grün = arbeitet, Rot = Fehlteil, Violett = Störung, Orange = Personalmangel,
 * Amber = Warnung bzw. blockiert, Grau = Ruhe, Pause bzw. schichtfrei. Zustände sind nie allein über
 * Farbe codiert (WCAG 2.1, Kriterium 1.4.1): Jeder Zustand hat zusätzlich ein Symbol; Symbol und
 * Fläche erreichen mindestens 4,5 : 1 (Befund H3).
 */
export interface CanvasTheme {
  readonly background: number;
  readonly gridMinor: number;
  readonly gridMajor: number;
  readonly hall: number;
  readonly way: number;
  readonly wayEdge: number;
  readonly text: number;
  readonly plate: number;
  readonly selection: number;
  readonly violation: number;
}

export const lightTheme: CanvasTheme = {
  background: 0xe9edf2,
  gridMinor: 0xd5dbe3,
  gridMajor: 0xa7b2c0,
  hall: 0xf8f9fb,
  way: 0xf6dc85,
  wayEdge: 0x6b5300,
  text: 0x1c2430,
  plate: 0xffffff,
  selection: 0x1f5fae,
  violation: 0xb3261e,
};

export const darkTheme: CanvasTheme = {
  background: 0x0e1217,
  gridMinor: 0x222a35,
  gridMajor: 0x3d4a5b,
  hall: 0x161b22,
  way: 0x5a4a14,
  wayEdge: 0xf2d06b,
  text: 0xe6eaf0,
  plate: 0x0e1217,
  selection: 0x6ea8ff,
  violation: 0xff8a80,
};

export const objectColor: Record<LayoutObject['type'], number> = {
  station: 0xa9bfd9,
  lineRack: 0x9cc7b9,
  stagingArea: 0xcdbb9f,
  supermarket: 0xb3d3a3,
  buffer: 0xd3c4e3,
  emptiesArea: 0xcfcfcf,
  shipping: 0xe6bfa8,
  parking: 0xdce3e6,
  storage: 0xc9b79c,
  dock: 0xa9c4c4,
};

const DARK = 0x1c2430;
const WHITE = 0xffffff;

export interface StateStyle {
  readonly color: number;
  readonly symbol: string;
  readonly symbolColor: number;
}

export const stationStateStyle: Record<StationState, StateStyle> = {
  working: { color: 0x2e7d32, symbol: '▶', symbolColor: WHITE },
  done: { color: 0xb0bec5, symbol: '✓', symbolColor: DARK },
  missingPart: { color: 0xc62828, symbol: '!', symbolColor: WHITE },
  blocked: { color: 0xf9a825, symbol: '■', symbolColor: DARK },
  starved: { color: 0xeceff1, symbol: '…', symbolColor: DARK },
  empty: { color: 0xeceff1, symbol: '○', symbolColor: DARK },
  down: { color: 0x6a1b9a, symbol: '✕', symbolColor: WHITE },
  break: { color: 0xb0bec5, symbol: '‖', symbolColor: DARK },
  offShift: { color: 0x546e7a, symbol: '–', symbolColor: WHITE },
  unstaffed: { color: 0xe65100, symbol: '∅', symbolColor: 0x000000 },
};

/** Routenzug: neutrale Fahrzeugfarbe, Zustand über Symbol im Etikett. */
export const tuggerStateStyle: Record<TuggerState, { symbol: string }> = {
  idle: { symbol: 'P' },
  travelLoaded: { symbol: '▶' },
  travelEmpty: { symbol: '▷' },
  handling: { symbol: '⇅' },
  blocked: { symbol: '■' },
  down: { symbol: '✕' },
  break: { symbol: '‖' },
  offShift: { symbol: '–' },
  unstaffed: { symbol: '∅' },
};

/**
 * Hervorhebung von Fahrzeugen in Ausnahmezuständen (Befund H2): Rahmen in Bildschirmbreite und
 * farbige Etikettplakette; das Symbol im Etikett bleibt als zweites Merkmal erhalten.
 */
export const vehicleAlert: Partial<Record<TuggerState, { color: number; text: number }>> = {
  down: { color: 0x6a1b9a, text: 0xffffff },
  blocked: { color: 0xf9a825, text: 0x1c2430 },
  unstaffed: { color: 0xe65100, text: 0x000000 },
  break: { color: 0x546e7a, text: 0xffffff },
  offShift: { color: 0x546e7a, text: 0xffffff },
};

export const TUGGER_BODY = 0x37474f;
export const RACK_OK = 0x1b5e20;
export const RACK_LOW = 0xf9a825;
