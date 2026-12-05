import type { Scenario } from '../domain/schema/scenario';

/**
 * Kanonische JSON-Darstellung: Objektschlüssel rekursiv sortiert, ohne Leerraum. Damit hängt der
 * Hash nur vom Inhalt ab, nicht von der Reihenfolge der Schlüssel oder der Formatierung (A-67).
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort())
      out[k] = sortKeys((value as Record<string, unknown>)[k]);
    return out;
  }
  return value;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 (hexadezimal) über die kanonische JSON-Darstellung des Szenarios (US-306). */
export function scenarioHash(scenario: Scenario): Promise<string> {
  return sha256Hex(canonicalJson(scenario));
}

/**
 * SHA-256 des Modells ohne Versuchseinstellungen (Seed, Replikationen, Einschwingphase,
 * Lauflänge): gleich für Einzellauf und Versuch desselben Modells (UI-Review US-306 M2).
 */
export function modelHash(scenario: Scenario): Promise<string> {
  const model: Partial<Scenario> = { ...scenario };
  delete model.experiment;
  return sha256Hex(canonicalJson(model));
}
