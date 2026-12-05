import type { Scenario } from '../domain/schema/scenario';
import { format, translate, type MessageKey } from '../i18n';
import { formatCalendarClock, formatSimClock } from '../render/interpolation';
import { useScenarioStore } from '../store/scenario-store';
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

/**
 * Zeitpunkt der Simulation wie die Laufuhr: mit Schichtkalender als Wochentag und Uhrzeit, sonst als
 * Simulationstag ab 06:00 (gemeinsam für Banner und Zeitleiste, Befund M-3).
 */
export function useFormatWhen(
  /** Kalender eines bestimmten Szenarios (z. B. des Versuchs) statt des aktuellen (Befund M3). */
  override?: Scenario['calendar'],
): (seconds: number) => string {
  const t = useT();
  const current = useScenarioStore((s) => s.scenario?.calendar);
  const calendar = override ?? current;
  const weekdays = t('run.weekdays').split(',');
  return (s) =>
    calendar
      ? formatCalendarClock(s, calendar.startWeekday, calendar.startTime ?? '00:00', weekdays)
      : formatSimClock(s, 6, t('run.day'));
}
