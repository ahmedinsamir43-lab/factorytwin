import { dayNumber } from '../io/vda4905';
import type { Locale } from '../i18n';

/**
 * Abrufdatum in der Quelle eines Lieferabrufs im lokalen Format zeigen (UI-Review US-405 N-N2):
 * „LAB-1 · LIEF-4711 · 2026-12-04“ → „… · 04.12.2026“. Umformatiert wird nur das letzte Segment
 * und nur, wenn es ein gültiges ISO-Datum ist; Abruf- und Lieferantennummern bleiben unverändert.
 */
export function localizeCallOffSource(source: string, locale: Locale): string {
  const parts = source.split(' · ');
  const last = parts.at(-1) ?? '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(last);
  if (parts.length < 2 || !m || dayNumber(last) === undefined) return source;
  const [, y = '', mo = '', d = ''] = m;
  parts[parts.length - 1] = locale === 'de' ? `${d}.${mo}.${y}` : `${d}/${mo}/${y}`;
  return parts.join(' · ');
}
