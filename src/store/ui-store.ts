import { create } from 'zustand';
import type { Locale } from '../i18n';
import type { Selection, Tool } from '../render/scene';

const LOCALE_KEY = 'factorytwin.locale';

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

export interface UiState {
  selection: Selection | undefined;
  tool: Tool;
  locale: Locale;
  /** Hinweis, dass ein automatisch gespeicherter Stand wiederhergestellt wurde (Befund K3). */
  restoredNotice: boolean;
  select(sel: Selection | undefined): void;
  setTool(tool: Tool): void;
  setLocale(locale: Locale): void;
  setRestoredNotice(v: boolean): void;
}

export const useUiStore = create<UiState>()((set) => ({
  selection: undefined,
  tool: 'select',
  locale: initialLocale(),
  restoredNotice: false,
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
  setRestoredNotice: (restoredNotice) => {
    set({ restoredNotice });
  },
}));
