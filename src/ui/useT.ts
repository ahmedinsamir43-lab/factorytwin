import { format, translate, type MessageKey } from '../i18n';
import { useUiStore } from '../store/ui-store';

/** Übersetzungsfunktion für die aktuelle Sprache, optional mit Platzhaltern {name}. */
export function useT(): (key: MessageKey, params?: Record<string, string | number>) => string {
  const locale = useUiStore((s) => s.locale);
  return (key, params) =>
    params ? format(translate(locale, key), params) : translate(locale, key);
}

/** Zahlenformat der aktuellen Sprache. */
export function useNumberFormat(): (v: number, digits: number) => string {
  const locale = useUiStore((s) => s.locale);
  const tag = locale === 'de' ? 'de-DE' : 'en-GB';
  return (v, digits) => {
    if (!Number.isFinite(v)) return '–';
    const r = Number(v.toFixed(digits));
    // Negative Null vermeiden (Befund M3)
    return (Object.is(r, -0) ? 0 : r).toLocaleString(tag, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  };
}
