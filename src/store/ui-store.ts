import type { CsvFormat } from '../io/csv';
import type { ViewMode } from '../render/projection';
import type { TrafficOverlay } from '../render/traffic';
import { create } from 'zustand';
import type { Locale } from '../i18n';
import type { Selection, Tool } from '../render/scene';

const LOCALE_KEY = 'factorytwin.locale';
const THEME_KEY = 'factorytwin.theme';

/** Farbschema nach Wahl des Nutzers (US-310); `system` folgt `prefers-color-scheme`. */
export type ThemePref = 'system' | 'light' | 'dark';

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function initialLocale(): Locale {
  try {
    return storage()?.getItem(LOCALE_KEY) === 'en' ? 'en' : 'de';
  } catch {
    return 'de';
  }
}

export function initialThemePref(st: Pick<Storage, 'getItem'> | undefined = storage()): ThemePref {
  try {
    const v = st?.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** Hauptansicht der Arbeitsfläche: Layout (Zeichenfläche) oder Auswertung (US-301). */
export type MainView = 'layout' | 'analysis';

export interface UiState {
  selection: Selection | undefined;
  tool: Tool;
  locale: Locale;
  themePref: ThemePref;
  view: MainView;
  /** Überlagerung der Verkehrsauswertung im Layout nach einem Lauf (US-304). */
  trafficOverlay: TrafficOverlay;
  /** Hinweis, dass ein automatisch gespeicherter Stand wiederhergestellt wurde (Befund K3). */
  restoredNotice: boolean;
  /** Gewähltes CSV-Format (US-306); ohne Wahl gilt die Voreinstellung der Sprache. */
  csvFormat: CsvFormat | undefined;
  /** Ansicht der Zeichenfläche: Draufsicht oder Isometrie (US-309). */
  viewMode: ViewMode;
  /**
   * Zustand der Welch-Karte (US-307) über Versuchsneustarts hinweg: aufgeklappt, Merkmal und
   * Fenster (UI-Review H2); `undefined` heißt Voreinstellung.
   */
  welch: { open: boolean; measure: string | undefined; window: number | undefined };
  select(sel: Selection | undefined): void;
  setTool(tool: Tool): void;
  setLocale(locale: Locale): void;
  setThemePref(pref: ThemePref): void;
  setView(view: MainView): void;
  setTrafficOverlay(overlay: TrafficOverlay): void;
  setRestoredNotice(v: boolean): void;
  setCsvFormat(format: CsvFormat): void;
  setViewMode(mode: ViewMode): void;
  setWelch(patch: Partial<UiState['welch']>): void;
}

export const useUiStore = create<UiState>()((set) => ({
  selection: undefined,
  tool: 'select',
  locale: initialLocale(),
  themePref: initialThemePref(),
  view: 'layout',
  trafficOverlay: 'off',
  restoredNotice: false,
  csvFormat: undefined,
  viewMode: 'top',
  welch: { open: false, measure: undefined, window: undefined },
  setWelch: (patch) => {
    set((s) => ({ welch: { ...s.welch, ...patch } }));
  },
  setViewMode: (viewMode) => {
    // Die Isometrie ist ein Ansichtsmodus: Zeichenwerkzeuge auf Auswahl zurücksetzen
    set(viewMode === 'iso' ? { viewMode, tool: 'select' } : { viewMode });
  },
  setCsvFormat: (csvFormat) => {
    set({ csvFormat });
  },
  setTrafficOverlay: (trafficOverlay) => {
    set({ trafficOverlay });
  },
  select: (selection) => {
    set({ selection });
  },
  setTool: (tool) => {
    set({ tool });
  },
  setLocale: (locale) => {
    try {
      storage()?.setItem(LOCALE_KEY, locale);
    } catch {
      // Speicher nicht verfügbar: Sprache gilt nur für diese Sitzung.
    }
    set({ locale });
  },
  setThemePref: (themePref) => {
    try {
      if (themePref === 'system') storage()?.removeItem(THEME_KEY);
      else storage()?.setItem(THEME_KEY, themePref);
    } catch {
      // Speicher nicht verfügbar: Schema gilt nur für diese Sitzung.
    }
    set({ themePref });
  },
  setView: (view) => {
    set({ view });
  },
  setRestoredNotice: (restoredNotice) => {
    set({ restoredNotice });
  },
}));
