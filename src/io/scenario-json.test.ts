import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScenarioJson, serializeScenario, validateScenario } from './scenario-json';

const demoText = readFileSync(
  new URL('../../scenarios/demo-cockpit.json', import.meta.url),
  'utf-8',
);

describe('Szenario-JSON', () => {
  it('Laden → Speichern → Laden ergibt dasselbe Szenario (Round-Trip)', () => {
    const first = parseScenarioJson(demoText);
    if (!first.ok) throw new Error(JSON.stringify(first.issues));
    const second = parseScenarioJson(serializeScenario(first.scenario));
    expect(second).toEqual(first);
  });

  it('meldet Syntaxfehler als Issue statt einer Ausnahme', () => {
    const r = parseScenarioJson('{ "schemaVersion": 1,');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]?.path).toBe('(JSON)');
  });

  it('meldet Schemafehler mit Pfad', () => {
    const r = validateScenario({ schemaVersion: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.path)).toContain('meta');
    const root = validateScenario(42);
    if (!root.ok) expect(root.issues[0]?.path).toBe('(Wurzel)');
  });
});
