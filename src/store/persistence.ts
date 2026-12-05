import type { Scenario } from '../domain/schema/scenario';
import { parseScenarioJson, serializeScenario, type ValidationIssue } from '../io/scenario-json';

/** Minimale Schnittstelle von `localStorage`, damit die Persistenz ohne Browser testbar ist. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const AUTOSAVE_KEY = 'factorytwin.autosave.v1';

/** Speichert das Szenario automatisch. Fehler (voller oder gesperrter Speicher) werden gemeldet, nicht geworfen. */
export function autosave(storage: KeyValueStorage | undefined, scenario: Scenario): boolean {
  if (!storage) return false;
  try {
    storage.setItem(AUTOSAVE_KEY, serializeScenario(scenario));
    return true;
  } catch {
    return false;
  }
}

export type RestoreResult =
  | { kind: 'none' }
  | { kind: 'restored'; scenario: Scenario }
  | { kind: 'invalid'; issues: ValidationIssue[] };

/** Stellt ein automatisch gespeichertes Szenario wieder her, sofern vorhanden und gültig. */
export function restoreAutosave(storage: KeyValueStorage | undefined): RestoreResult {
  if (!storage) return { kind: 'none' };
  let text: string | null;
  try {
    text = storage.getItem(AUTOSAVE_KEY);
  } catch {
    return { kind: 'none' };
  }
  if (text === null) return { kind: 'none' };
  const r = parseScenarioJson(text);
  return r.ok ? { kind: 'restored', scenario: r.scenario } : { kind: 'invalid', issues: r.issues };
}

/** Dateiname für den Export, z. B. `demo-cockpit.factorytwin.json`. */
export function exportFileName(scenario: Scenario): string {
  return `${scenario.meta.id}.factorytwin.json`;
}
