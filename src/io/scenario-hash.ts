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

/** SHA-256 (hexadezimal) über die kanonische JSON-Darstellung des Szenarios (US-306). */
export async function scenarioHash(scenario: Scenario): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(scenario));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
