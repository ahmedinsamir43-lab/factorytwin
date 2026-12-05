import { calendarOffsetS } from '../domain/calendar/calendar';
import type { Scenario } from '../domain/schema/scenario';
import type { Locale } from '../i18n';
import { dayNumber } from '../io/vda4905';

type Calendar = Scenario['calendar'];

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

/**
 * Simulationszeit eines Lieferabrufs als Kalenderdatum mit Uhrzeit (UI-Review N-N2, Nacharbeiten
 * M6): Bezug ist der Montag der Simulationswoche 1 und der Kalenderbeginn (`startWeekday`,
 * `startTime`); „–“ ohne gültigen Bezugsmontag.
 */
export function formatCallOffTime(
  referenceMonday: string,
  simS: number,
  calendar: Calendar | undefined,
  locale: Locale,
): string {
  const n = dayNumber(referenceMonday);
  if (n === undefined) return '–';
  const offset = calendar ? calendarOffsetS(calendar) : 0;
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date((n * 86_400 + offset + simS) * 1000));
}
