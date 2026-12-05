import { useSyncExternalStore } from 'react';
import { useUiStore, type ThemePref } from '../store/ui-store';

export type ResolvedTheme = 'light' | 'dark';

const QUERY = '(prefers-color-scheme: dark)';

/** Löst die Wahl des Nutzers gegen die Systemeinstellung auf (US-310). */
export function resolveTheme(pref: ThemePref, systemDark: boolean): ResolvedTheme {
  if (pref === 'system') return systemDark ? 'dark' : 'light';
  return pref;
}

function media(): MediaQueryList | undefined {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    ? undefined
    : window.matchMedia(QUERY);
}

function subscribe(cb: () => void): () => void {
  const m = media();
  if (!m) return () => undefined;
  m.addEventListener('change', cb);
  return () => {
    m.removeEventListener('change', cb);
  };
}

function systemDark(): boolean {
  return media()?.matches ?? false;
}

/** Wirksames Schema außerhalb des Renderns (z. B. bei der Initialisierung der Zeichenfläche). */
export function currentTheme(): ResolvedTheme {
  return resolveTheme(useUiStore.getState().themePref, systemDark());
}

/** Aktuell wirksames Schema; reagiert auf die Wahl im Kopf und auf Systemwechsel ohne Neuladen. */
export function useResolvedTheme(): ResolvedTheme {
  const pref = useUiStore((s) => s.themePref);
  const dark = useSyncExternalStore(subscribe, systemDark, () => false);
  return resolveTheme(pref, dark);
}

/** Setzt `data-theme` und `color-scheme` am Wurzelelement (steuert die CSS-Farbtokens). */
export function applyTheme(root: HTMLElement, theme: ResolvedTheme): void {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}
