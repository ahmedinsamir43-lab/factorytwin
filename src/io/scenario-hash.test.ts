import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScenarioJson } from './scenario-json';
import { canonicalJson, scenarioHash } from './scenario-hash';

const demo = (() => {
  const r = parseScenarioJson(
    readFileSync(new URL('../../scenarios/demo-cockpit.json', import.meta.url), 'utf-8'),
  );
  if (!r.ok) throw new Error('Demo ungültig');
  return r.scenario;
})();

describe('Szenario-Hash (US-306)', () => {
  it('ist unabhängig von der Schlüsselreihenfolge', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('liefert SHA-256 als 64 Hexadezimalzeichen und ist reproduzierbar', async () => {
    const h = await scenarioHash(demo);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await scenarioHash(structuredClone(demo))).toBe(h);
  });

  it('ändert sich bei jeder inhaltlichen Änderung', async () => {
    const changed = structuredClone(demo);
    changed.experiment.seed += 1;
    expect(await scenarioHash(changed)).not.toBe(await scenarioHash(demo));
  });

  it('stimmt mit einer unabhängigen SHA-256-Referenz überein', async () => {
    const { createHash } = await import('node:crypto');
    const ref = createHash('sha256').update(canonicalJson(demo), 'utf8').digest('hex');
    expect(await scenarioHash(demo)).toBe(ref);
  });
});

describe('Modell-Hash (US-306 M2)', () => {
  it('ist unabhängig von den Versuchseinstellungen, ändert sich aber mit dem Modell', async () => {
    const { modelHash } = await import('./scenario-hash');
    const exp = structuredClone(demo);
    exp.experiment.replications += 3;
    exp.experiment.seed += 1;
    expect(await modelHash(exp)).toBe(await modelHash(demo));
    expect(await scenarioHash(exp)).not.toBe(await scenarioHash(demo));
    const model = structuredClone(demo);
    model.meta.name = `${model.meta.name} B`;
    expect(await modelHash(model)).not.toBe(await modelHash(demo));
  });
});
