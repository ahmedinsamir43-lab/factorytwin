import { translate, type MessageKey } from '../i18n';
import { useUiStore } from '../store/ui-store';

/** Übersetzungsfunktion für die aktuelle Sprache. */
export function useT(): (key: MessageKey) => string {
  const locale = useUiStore((s) => s.locale);
  return (key) => translate(locale, key);
}
