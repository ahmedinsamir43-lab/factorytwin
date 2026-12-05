/**
 * Unabhängige statistische Referenzen für die Validierung des Variantenvergleichs (Prüflauf 16).
 * Sie verwenden bewusst andere Verfahren als `src/sim/experiment/confidence.ts` (dort Lanczos und
 * Kettenbruch der unvollständigen Betafunktion): geschlossene Formen für ganzzahlige
 * Freiheitsgrade, Varianz über paarweise Differenzen.
 */

/** t-Verteilungsfunktion in geschlossener Form für ganzzahlige ν (A&S 26.7.3, 26.7.4). */
export function tCdfRef(t: number, nu: number): number {
  const theta = Math.atan(t / Math.sqrt(nu));
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  let a: number;
  if (nu % 2 === 1) {
    let sum = 0;
    let term = c;
    if (nu > 1) {
      sum = c;
      for (let k = 3; k <= nu - 2; k += 2) {
        term *= ((k - 1) / k) * c * c;
        sum += term;
      }
    }
    a = (2 / Math.PI) * (theta + s * sum);
  } else {
    let term = 1;
    let sum = 1;
    for (let k = 2; k <= nu - 2; k += 2) {
      term *= ((k - 1) / k) * c * c;
      sum += term;
    }
    a = s * sum;
  }
  return 0.5 * (1 + a);
}

/** Quantil der t-Verteilung per Bisektion auf der geschlossenen Form. */
export function tQuantileRef(p: number, nu: number): number {
  let lo = 0;
  let hi = 1;
  while (tCdfRef(hi, nu) < p) hi *= 2;
  for (let i = 0; i < 400; i++) {
    const mid = (lo + hi) / 2;
    if (tCdfRef(mid, nu) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Verteilungsfunktion der F-Verteilung mit gleichen, geraden Freiheitsgraden m = 2a:
 * F(f) = I_x(a, a) mit x = f / (1 + f); für ganzzahliges a ist I_x(a, b) die Binomialsumme
 * Σ_{j=a}^{a+b−1} C(a+b−1, j) x^j (1 − x)^{a+b−1−j} (A&S 26.5.7 bzw. 6.6.4).
 */
export function fCdfEqualEvenRef(f: number, m: number): number {
  if (m % 2 !== 0) throw new RangeError('nur gerade Freiheitsgrade');
  const a = m / 2;
  const nTot = 2 * a - 1;
  const x = f / (1 + f);
  let sum = 0;
  let logC = 0; // ln C(nTot, j), beginnend bei j = 0
  for (let j = 0; j <= nTot; j++) {
    if (j > 0) logC += Math.log((nTot - j + 1) / j);
    if (j >= a) sum += Math.exp(logC + j * Math.log(x) + (nTot - j) * Math.log(1 - x));
  }
  return sum;
}

export function fQuantileEqualEvenRef(p: number, m: number): number {
  let lo = 0;
  let hi = 1;
  while (fCdfEqualEvenRef(hi, m) < p) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (fCdfEqualEvenRef(mid, m) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Stichprobenvarianz über paarweise Differenzen: s² = Σ_{i<j} (x_i − x_j)² / (n (n − 1)). */
export function varPairwise(x: readonly number[]): number {
  const n = x.length;
  let ss = 0;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) ss += ((x[i] ?? 0) - (x[j] ?? 0)) ** 2;
  return ss / (n * (n - 1));
}

/** Arithmetisches Mittel mit Kahan-Summation. */
export function meanRef(x: readonly number[]): number {
  let s = 0;
  let comp = 0;
  for (const v of x) {
    const y = v - comp;
    const t = s + y;
    comp = t - s - y;
    s = t;
  }
  return s / x.length;
}

/**
 * Zweiseitiger Annahmebereich für eine Überdeckungsquote aus E unabhängigen Versuchen zum
 * Nennniveau p (Normalapproximation der Binomialverteilung, Niveau 0,001: ± 3,29 σ).
 */
export function coverageBand(p: number, e: number): number {
  return 3.29 * Math.sqrt((p * (1 - p)) / e);
}
