/**
 * Konfidenzintervalle über Replikationsmittelwerte mit t-Verteilung (Law 2015, Abschn. 9.4.1)
 * sowie gepaarte Differenzen für den Variantenvergleich mit CRN (Law 2015, Abschn. 10.2.1).
 */

/** ln Γ(x) für x > 0, Lanczos-Approximation (Press et al. 1992, Abschn. 6.1). */
function lnGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const ci of c) ser += ci / ++y;
  return -tmp + Math.log((2.5066282746310007 * ser) / x);
}

/** Kettenbruch der unvollständigen Betafunktion nach Lentz (Press et al. 1992, Abschn. 6.4). */
function betaContinuedFraction(a: number, b: number, x: number): number {
  const FPMIN = 1e-300;
  const EPS = 1e-15;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularisierte unvollständige Betafunktion I_x(a, b). */
function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (bt * betaContinuedFraction(a, b, x)) / a
    : 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** Verteilungsfunktion der t-Verteilung mit `df` Freiheitsgraden. */
export function tCdf(t: number, df: number): number {
  const tail = 0.5 * regularizedBeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? 1 - tail : tail;
}

/** Quantil t_{p; df} der t-Verteilung, p ∈ (0, 1), per Bisektion auf tCdf. */
export function tQuantile(p: number, df: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError(`p muss in (0, 1) liegen: ${p}`);
  if (!(df > 0)) throw new RangeError(`Freiheitsgrade müssen > 0 sein: ${df}`);
  if (p < 0.5) return -tQuantile(1 - p, df);
  let lo = 0;
  let hi = 1;
  while (tCdf(hi, df) < p) hi *= 2;
  for (let i = 0; i < 200 && hi - lo > 1e-13 * Math.max(1, hi); i++) {
    const mid = (lo + hi) / 2;
    if (tCdf(mid, df) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface ConfidenceInterval {
  readonly n: number;
  readonly mean: number;
  readonly sd: number;
  readonly halfWidth: number;
  readonly low: number;
  readonly high: number;
  readonly level: number;
}

/** t-Konfidenzintervall für den Erwartungswert aus unabhängigen Replikationsergebnissen. */
export function confidenceInterval(values: readonly number[], level = 0.95): ConfidenceInterval {
  const n = values.length;
  if (n < 2)
    throw new RangeError('Für ein Konfidenzintervall sind mindestens 2 Replikationen nötig.');
  if (!(level > 0 && level < 1)) throw new RangeError(`Niveau muss in (0, 1) liegen: ${level}`);
  let mean = 0;
  for (const v of values) mean += v;
  mean /= n;
  let ss = 0;
  for (const v of values) ss += (v - mean) ** 2;
  const sd = Math.sqrt(ss / (n - 1));
  const halfWidth = tQuantile(1 - (1 - level) / 2, n - 1) * (sd / Math.sqrt(n));
  return { n, mean, sd, halfWidth, low: mean - halfWidth, high: mean + halfWidth, level };
}

/**
 * Gepaartes t-Konfidenzintervall der Differenz b − a. Replikation i beider Varianten muss
 * mit denselben Zufallszahlenströmen gerechnet sein (CRN).
 */
export function pairedDifference(
  a: readonly number[],
  b: readonly number[],
  level = 0.95,
): ConfidenceInterval & { readonly significant: boolean } {
  if (a.length !== b.length)
    throw new RangeError('Gepaarter Vergleich erfordert gleich viele Replikationen.');
  const ci = confidenceInterval(
    b.map((bi, i) => bi - (a[i] ?? Number.NaN)),
    level,
  );
  return { ...ci, significant: ci.low > 0 || ci.high < 0 };
}
