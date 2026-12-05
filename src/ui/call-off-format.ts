/**
 * ISO-Daten (JJJJ-MM-TT) in der Quelle eines Lieferabrufs im lokalen Format zeigen
 * (UI-Review US-405 N-N2): „LAB-1 · LIEF-4711 · 2026-12-04“ → „… · 04.12.2026“.
 */
export function localizeCallOffSource(source: string, locale: 'de' | 'en'): string {
  return source.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_m, y: string, m: string, d: string) =>
    locale === 'de' ? `${d}.${m}.${y}` : `${d}/${m}/${y}`,
  );
}
