import type { Scenario } from '../schema/scenario';

/** Änderung eines Abschnitts zwischen Variante A und B (US-303). */
export interface SectionChange {
  /** Abschnitt im Szenario, z. B. `layout.objects`, `supply`, `control`. */
  readonly section: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
}

/** Abschnitte, die keinen Einfluss auf den Materialfluss haben bzw. für beide Varianten gleich gesetzt werden. */
const IGNORED = new Set(['meta', 'experiment', 'schemaVersion']);

function stable(v: unknown): string {
  return JSON.stringify(v);
}

/**
 * Schlüssel eines Listeneintrags: `id`, sonst die fachlichen Schlüssel Produktvariante, Station,
 * Sachnummer (bei JIS die Sachnummern der Sequenz) und Verbauort (Versorgungsprinzipien,
 * Stückliste; Logistik-Review US-303).
 */
function idOf(v: unknown): string | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r['id'] === 'string') return r['id'];
  const partNo = Array.isArray(r['partNos']) ? r['partNos'].join('+') : r['partNo'];
  if (typeof partNo !== 'string') return undefined;
  return [r['productVariantId'], r['stationId'], partNo, r['pointOfUseId']]
    .filter((x): x is string => typeof x === 'string')
    .join('/');
}

/** Vergleicht zwei Listen über ihre IDs; ohne IDs gilt die Liste als Ganzes geändert. */
function diffList(
  section: string,
  a: readonly unknown[],
  b: readonly unknown[],
): SectionChange | undefined {
  const ida = a.map(idOf);
  const idb = b.map(idOf);
  if (ida.some((x) => x === undefined) || idb.some((x) => x === undefined))
    return stable(a) === stable(b) ? undefined : { section, added: [], removed: [], changed: [] };
  const ma = new Map(a.map((x, i) => [ida[i] as string, x]));
  const mb = new Map(b.map((x, i) => [idb[i] as string, x]));
  const added = [...mb.keys()].filter((k) => !ma.has(k));
  const removed = [...ma.keys()].filter((k) => !mb.has(k));
  const changed = [...mb.keys()].filter(
    (k) => ma.has(k) && stable(ma.get(k)) !== stable(mb.get(k)),
  );
  return added.length + removed.length + changed.length > 0
    ? { section, added, removed, changed }
    : undefined;
}

/**
 * Listet, worin sich Variante B von A unterscheidet: Listen mit IDs je Eintrag (hinzugefügt,
 * entfernt, geändert), übrige Abschnitte als Ganzes. Szenario-Metadaten und Versuchsrahmen
 * werden nicht verglichen, weil beide Varianten mit demselben Versuchsrahmen laufen.
 */
export function describeChanges(a: Scenario, b: Scenario): SectionChange[] {
  const out: SectionChange[] = [];
  const visit = (section: string, va: unknown, vb: unknown) => {
    if (Array.isArray(va) && Array.isArray(vb)) {
      const c = diffList(section, va, vb);
      if (c) out.push(c);
      return;
    }
    if (stable(va) !== stable(vb)) out.push({ section, added: [], removed: [], changed: [] });
  };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (IGNORED.has(key)) continue;
    const va = (a as Record<string, unknown>)[key];
    const vb = (b as Record<string, unknown>)[key];
    if (key === 'layout') {
      for (const sub of ['objects', 'ways', 'obstacles'] as const)
        visit(`layout.${sub}`, a.layout[sub], b.layout[sub]);
      if (a.layout.widthM !== b.layout.widthM || a.layout.depthM !== b.layout.depthM)
        out.push({ section: 'layout.size', added: [], removed: [], changed: [] });
      continue;
    }
    visit(key, va, vb);
  }
  return out;
}
