import type { ReplicationResult } from './batch';
import { confidenceInterval, pairedDifference, type ConfidenceInterval } from './confidence';

/** Vergleich einer Kennzahl zwischen Variante A und B über gepaarte Replikationen (US-303). */
export interface PairedKpi {
  readonly n: number;
  readonly meanA: number;
  readonly meanB: number;
  /** Gepaartes t-KI der Differenz B − A (Law 2015, Abschn. 10.2.1). */
  readonly diff: ConfidenceInterval & { readonly significant: boolean };
  /**
   * Relative Differenz (B − A) / |Mittel A| und ihre Halbweite, bezogen auf das Mittel von A.
   * Näherung: Die Streuung des Bezugswerts bleibt unberücksichtigt; undefiniert bei Mittel A = 0.
   */
  readonly rel: number | undefined;
  readonly relHalfWidth: number | undefined;
  /**
   * Var(B − A) / (Var(A) + Var(B)): < 1 zeigt eine Varianzreduktion durch gemeinsame
   * Zufallszahlen; undefiniert, wenn beide Varianten nicht streuen.
   */
  readonly varianceRatio: number | undefined;
}

/**
 * Paart die Replikationen beider Varianten über die Replikationsnummer und bildet je Kennzahl
 * das gepaarte Konfidenzintervall der Differenz. Kennzahlen, die in einer Replikation einer
 * Variante fehlen oder nicht endlich sind, entfallen.
 */
export function comparePaired(
  a: readonly ReplicationResult[],
  b: readonly ReplicationResult[],
  level = 0.95,
): Record<string, PairedKpi> {
  // Doppelte Nummern in A oder B würden stillschweigend falsch paaren (Prüflauf 16, H-15)
  const unique = (rs: readonly ReplicationResult[]) =>
    new Set(rs.map((r) => r.replication)).size === rs.length;
  if (!unique(a) || !unique(b))
    throw new RangeError('Gepaarter Vergleich erfordert eindeutige Replikationsnummern.');
  const byRep = new Map(b.map((r) => [r.replication, r]));
  const pairs = a.flatMap((ra) => {
    const rb = byRep.get(ra.replication);
    return rb ? [[ra, rb] as const] : [];
  });
  if (pairs.length !== a.length || pairs.length !== b.length)
    throw new RangeError(
      'Gepaarter Vergleich erfordert dieselben Replikationsnummern je Variante.',
    );
  const out: Record<string, PairedKpi> = {};
  if (pairs.length < 2) return out;
  const keys = new Set(
    pairs.flatMap(([ra, rb]) => [...Object.keys(ra.kpis), ...Object.keys(rb.kpis)]),
  );
  for (const key of keys) {
    const va: number[] = [];
    const vb: number[] = [];
    for (const [ra, rb] of pairs) {
      const x = ra.kpis[key];
      const y = rb.kpis[key];
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) break;
      va.push(x);
      vb.push(y);
    }
    if (va.length !== pairs.length) continue;
    const ciA = confidenceInterval(va, level);
    const ciB = confidenceInterval(vb, level);
    const diff = pairedDifference(va, vb, level);
    const ref = Math.abs(ciA.mean);
    const sum = ciA.sd ** 2 + ciB.sd ** 2;
    out[key] = {
      n: pairs.length,
      meanA: ciA.mean,
      meanB: ciB.mean,
      diff,
      rel: ref > 0 ? diff.mean / ref : undefined,
      relHalfWidth: ref > 0 ? diff.halfWidth / ref : undefined,
      varianceRatio: sum > 0 ? diff.sd ** 2 / sum : undefined,
    };
  }
  return out;
}
