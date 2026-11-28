import { create } from 'zustand';
import type { Locale } from '../i18n';
import type { Tool } from '../render/scene';

export interface UiState {
  selection: string | undefined;
  tool: Tool;
  locale: Locale;
  select(id: string | undefined): void;
  setTool(tool: Tool): void;
  setLocale(locale: Locale): void;
}

export const useUiStore = create<UiState>()((set) => ({
  selection: undefined,
  tool: 'select',
  locale: 'de',
  select: (selection) => {
    set({ selection });
  },
  setTool: (tool) => {
    set({ tool });
  },
  setLocale: (locale) => {
    set({ locale });
  },
}));
