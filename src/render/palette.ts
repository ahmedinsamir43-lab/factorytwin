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
  readonly name: 'light' | 'dark';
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
  /** Text der nummerierten Verstoßplakette auf `violation`. */
  readonly violationText: number;
  /** Flächenfarbe je Objekttyp; Beschriftung `objectLabel` erreicht darauf ≥ 4,5 : 1. */
  readonly objectFill: Readonly<Record<LayoutObject['type'], number>>;
  readonly objectStroke: number;
  readonly objectLabel: number;
  readonly accessPoint: number;
  readonly obstacle: number;
  readonly badgeStroke: number;
  /** Fehlteilzähler neben der Stationsplakette (auf der Stationsfläche). */
  readonly missingCount: number;
  readonly rackTrack: number;
  readonly rackStroke: number;
  readonly rackOk: number;
  /** Bestand < 25 %: in beiden Schemata Orangerot, deutlich verschieden vom Gelb (Stapler, blockiert). */
  readonly rackLow: number;
  /** Fahrerhaus, Gabeln und Umrisse der Fahrzeuge. */
  readonly vehicleDark: number;
  readonly trailer: number;
  readonly forklift: number;
  readonly agv: number;
  readonly vehiclePlate: number;
  readonly vehicleText: number;
  /** Fünfstufige Ein-Ton-Skala der Verkehrs-Heatmap, gering → hoch (US-304). */
  readonly heat: readonly number[];
  /** Linienfarbe je Fahrzeugart im Spaghetti-Diagramm (validierte kategoriale Folge). */
  readonly spaghetti: Readonly<Record<'tugger' | 'forklift' | 'agv', number>>;
}

export const lightTheme: CanvasTheme = {
  name: 'light',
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
  violationText: 0xffffff,
  objectFill: {
    station: 0xa9bfd9,
    lineRack: 0x9cc7b9,
    stagingArea: 0xdcb8c8,
    supermarket: 0xb3d3a3,
    buffer: 0xd3c4e3,
    emptiesArea: 0xc2c2c2,
    shipping: 0xf0b896,
    parking: 0xe2e8ec,
    storage: 0xc9b79c,
    dock: 0x9ad1dc,
  },
  objectStroke: 0x37474f,
  objectLabel: 0x1c2430,
  accessPoint: 0x37474f,
  obstacle: 0x546e7a,
  badgeStroke: 0x263238,
  missingCount: 0x8e1b15,
  rackTrack: 0xffffff,
  rackStroke: 0x1c2430,
  rackOk: 0x1b5e20,
  rackLow: 0xb45309,
  vehicleDark: 0x37474f,
  trailer: 0x90a4ae,
  forklift: 0xf9a825,
  agv: 0x00838f,
  vehiclePlate: 0xffffff,
  vehicleText: 0x1c2430,
  heat: [0x9dc8f7, 0x6aabf1, 0x257de0, 0x1b64be, 0x0e3d7e],
  spaghetti: { tugger: 0x257de0, forklift: 0xf47230, agv: 0x00b894 },
};

/**
 * Dunkles Schema (US-310): gedeckte Objektflächen mit heller Beschriftung, helle Umrisse und
 * Fahrzeugteile, damit Grafikelemente auf Halle und Weg ≥ 3 : 1 erreichen. Objektflächen haben
 * untereinander und zum Weg einen Farbabstand ΔE76 ≥ 10 (UI-Review US-310, M-310-2/3).
 */
export const darkTheme: CanvasTheme = {
  name: 'dark',
  background: 0x0e1217,
  gridMinor: 0x222a35,
  gridMajor: 0x4f5d70,
  hall: 0x161b22,
  way: 0x3a3524,
  wayEdge: 0xf2d06b,
  text: 0xe6eaf0,
  plate: 0x0e1217,
  selection: 0x6ea8ff,
  violation: 0xff8a80,
  violationText: 0x0e1217,
  objectFill: {
    station: 0x34465c,
    lineRack: 0x24493e,
    stagingArea: 0x5c3f4f,
    supermarket: 0x31502a,
    buffer: 0x45385c,
    emptiesArea: 0x3d4247,
    shipping: 0x5a3b2b,
    parking: 0x2d2d38,
    storage: 0x5a4d2c,
    dock: 0x1d4a55,
  },
  objectStroke: 0x8fa3b8,
  objectLabel: 0xe6eaf0,
  accessPoint: 0xb0bec5,
  obstacle: 0x78909c,
  badgeStroke: 0xe6eaf0,
  missingCount: 0xffb4ab,
  rackTrack: 0x0e1217,
  rackStroke: 0x8fa3b8,
  rackOk: 0x4caf50,
  rackLow: 0xff8a65,
  vehicleDark: 0xb0bec5,
  trailer: 0x607d8b,
  forklift: 0xf9a825,
  agv: 0x26a6b3,
  vehiclePlate: 0x1b2129,
  vehicleText: 0xe6eaf0,
  heat: [0x1b64be, 0x257de0, 0x519ced, 0x84b9f3, 0xcce3fd],
  spaghetti: { tugger: 0x338ced, forklift: 0xe76624, agv: 0x00a888 },
};

export function canvasTheme(dark: boolean): CanvasTheme {
  return dark ? darkTheme : lightTheme;
}

/** Abgedunkelte Farbe für Seitenflächen der Quader in der Isometrie (US-309). */
export function shade(rgb: number, factor: number): number {
  const f = Math.max(0, Math.min(1, factor));
  const ch = (shift: number) => Math.round(((rgb >> shift) & 0xff) * f);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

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

/**
 * Zustandsfarben für Diagramme (US-301): wie auf der Zeichenfläche, aber jeder Zustand eindeutig,
 * weil gestapelte Anteile nicht über Symbole unterschieden werden können. Schemaunabhängig wie die
 * übrigen Zustandsfarben (ADR-0015); Segmente sind durch eine Fuge in Flächenfarbe getrennt.
 */
export const stationStateChartColor: Record<StationState, number> = {
  working: 0x2e7d32,
  done: 0x78909c,
  missingPart: 0xc62828,
  blocked: 0xf9a825,
  starved: 0xffcc80,
  empty: 0xd7ccc8,
  down: 0x6a1b9a,
  break: 0xb0bec5,
  offShift: 0x546e7a,
  unstaffed: 0xe65100,
};

export const vehicleStateChartColor: Record<TuggerState, number> = {
  travelLoaded: 0x257de0,
  travelEmpty: 0x84b9f3,
  handling: 0x00b894,
  idle: 0xd7ccc8,
  blocked: 0xf9a825,
  down: 0x6a1b9a,
  break: 0xb0bec5,
  offShift: 0x546e7a,
  unstaffed: 0xe65100,
};

/** Stillstandsursachen wie die Banner (Fehlteil rot, Störung violett, Personal orange, Takt gelb). */
export const stopCauseChartColor = {
  missingPart: 0xc62828,
  failure: 0x6a1b9a,
  staffing: 0xe65100,
  overrun: 0xf9a825,
} as const;

/** `0xRRGGBB` als CSS-Hexwert. */
export function cssHex(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}
