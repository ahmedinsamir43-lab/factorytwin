import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScenarioJson } from '../io/scenario-json';
import {
  AUTOSAVE_KEY,
  autosave,
  exportFileName,
  restoreAutosave,
  type KeyValueStorage,
} from './persistence';

const demo = parseScenarioJson(
  readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
);
if (!demo.ok) throw new Error('Demo ungültig');
const scenario = demo.scenario;

class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}
const broken: KeyValueStorage = {
  getItem: () => {
    throw new Error('gesperrt');
  },
  setItem: () => {
    throw new Error('voll');
  },
};

describe('Persistenz', () => {
  it('Autosave und Wiederherstellung', () => {
    const st = new MemoryStorage();
    expect(restoreAutosave(st)).toEqual({ kind: 'none' });
    expect(autosave(st, scenario)).toBe(true);
    expect(restoreAutosave(st)).toEqual({ kind: 'restored', scenario });
  });

  it('meldet ungültige Sicherungen und fehlenden oder gesperrten Speicher ohne Ausnahme', () => {
    const st = new MemoryStorage();
    st.setItem(AUTOSAVE_KEY, '{"schemaVersion":1}');
    expect(restoreAutosave(st).kind).toBe('invalid');
    expect(autosave(undefined, scenario)).toBe(false);
    expect(restoreAutosave(undefined)).toEqual({ kind: 'none' });
    expect(autosave(broken, scenario)).toBe(false);
    expect(restoreAutosave(broken)).toEqual({ kind: 'none' });
  });

  it('Dateiname für den Export', () => {
    expect(exportFileName(scenario)).toBe('demo-cockpit.factorytwin.json');
  });
});
