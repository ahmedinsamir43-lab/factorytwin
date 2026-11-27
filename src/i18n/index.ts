import { de, type MessageKey } from './de';
import { en } from './en';

export type Locale = 'de' | 'en';
export type { MessageKey };

const catalogs: Record<Locale, Record<MessageKey, string>> = { de, en };

/** Liefert den Text zum Schlüssel. Vollständigkeit beider Kataloge sichert der Typ `Record<MessageKey, string>`. */
export function translate(locale: Locale, key: MessageKey): string {
  return catalogs[locale][key];
}

export function messageKeys(locale: Locale): string[] {
  return Object.keys(catalogs[locale]).sort();
}
