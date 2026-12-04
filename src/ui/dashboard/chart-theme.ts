import { useEffect, useState } from 'react';
import type { ChartTheme } from './options';

/** Liest die Diagrammfarben aus den CSS-Tokens des Wurzelelements (ADR-0015). */
export function readChartTheme(root: HTMLElement = document.documentElement): ChartTheme {
  const cs = getComputedStyle(root);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    text: v('--text'),
    muted: v('--text-muted'),
    border: v('--border'),
    surface: v('--surface'),
    reach: {
      empty: v('--reach-empty'),
      critical: v('--reach-critical'),
      low: v('--reach-low'),
      ok: v('--reach-ok'),
    },
    series: Array.from({ length: 8 }, (_x, i) => v(`--series-${String(i + 1)}`)),
  };
}

/** Diagrammfarben, aktualisiert bei jedem Wechsel von `data-theme` (ohne Neuladen). */
export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState(() => readChartTheme());
  useEffect(() => {
    const root = document.documentElement;
    const mo = new MutationObserver(() => {
      setTheme(readChartTheme(root));
    });
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      mo.disconnect();
    };
  }, []);
  return theme;
}
