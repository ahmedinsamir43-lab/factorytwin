import { scenarioSchema, type Scenario } from '../domain/schema/scenario';

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

export type ParseResult =
  { ok: true; scenario: Scenario } | { ok: false; issues: ValidationIssue[] };

/** Prüft ein beliebiges Objekt gegen das Szenario-Schema und liefert einen Fehlerbericht mit Pfad. */
export function validateScenario(data: unknown): ParseResult {
  const r = scenarioSchema.safeParse(data);
  if (r.success) return { ok: true, scenario: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => ({
      path: i.path.map(String).join('.') || '(Wurzel)',
      message: i.message,
    })),
  };
}

/** Liest ein Szenario aus JSON-Text. Syntaxfehler werden als Issue gemeldet, nicht geworfen. */
export function parseScenarioJson(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      issues: [{ path: '(JSON)', message: e instanceof Error ? e.message : String(e) }],
    };
  }
  return validateScenario(data);
}

/** Serialisiert ein Szenario als formatiertes JSON. */
export function serializeScenario(scenario: Scenario): string {
  return `${JSON.stringify(scenario, null, 2)}\n`;
}
