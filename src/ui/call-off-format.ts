import { calendarOffsetS } from '../domain/calendar/calendar';
import type { Scenario } from '../domain/schema/scenario';
import type { Locale } from '../i18n';
import { dayNumber } from '../io/vda4905';

type Calendar = Scenario['calendar'];

const tag = (locale: Locale) => (locale === 'de' ? 'de-DE' : 'en-GB');

/**
 * Abrufdatum in der Quelle eines Lieferabrufs benannt und im lokalen Format zeigen (UI-Review
 * US-405 N-N2, N3): „LAB-1 · LIEF-4711 · 2026-12-04“ → „… · vom 04.12.2026“ bzw. „… · dated
 * 4 Dec 2026“ (Monat ausgeschrieben, eindeutig auch für US-Lesart). Umformatiert wird nur das letzte
 * Segment und nur, wenn es ein gültiges ISO-Datum ist; Abruf- und Lieferantennummern bleiben.
 */
export function localizeCallOffSource(source: string, locale: Locale): string {
  const parts = source.split(' · ');
  const last = parts.at(-1) ?? '';
  const n = /^\d{4}-\d{2}-\d{2}$/.test(last) ? dayNumber(last) : undefined;
  if (parts.length < 2 || n === undefined) return source;
  const date = new Intl.DateTimeFormat(tag(locale), {
    day: locale === 'de' ? '2-digit' : 'numeric',
    month: locale === 'de' ? '2-digit' : 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(n * 86_400_000));
  parts[parts.length - 1] = locale === 'de' ? `vom ${date}` : `dated ${date}`;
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
  return new Intl.DateTimeFormat(tag(locale), {
    weekday: 'short',
    day: locale === 'de' ? '2-digit' : 'numeric',
    month: locale === 'de' ? '2-digit' : 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date((n * 86_400 + offset + simS) * 1000));
}
