import type { Dist } from '../../domain/schema/dist';
import { normalCdf, normalPdf, normalQuantile } from './special';

/** Quelle gleichverteilter Zufallszahlen im offenen Intervall (0, 1). */
export interface UniformSource {
  nextOpen01(): number;
}

const P_MIN = Number.MIN_VALUE;
const P_MAX = 1 - Number.EPSILON / 2;

function clampProb(p: number): number {
  return Math.min(P_MAX, Math.max(P_MIN, p));
}

/**
 * Quantil einer auf [α, β] gestutzten Standardnormalverteilung (Inversionsverfahren).
 * Liegt das Intervall vollständig im oberen Ausläufer, wird gespiegelt gerechnet, damit
 * Φ nicht in der Nähe von 1 ausgewertet wird (Auslöschung). Monoton steigend in u.
 */
function truncatedStdNormalQuantile(u: number, alpha: number, beta: number): number {
  if (alpha > 0) return -truncatedStdNormalQuantile(1 - u, -beta, -alpha);
  const pa = normalCdf(alpha);
  const pb = normalCdf(beta);
  const z = normalQuantile(clampProb(pa + u * (pb - pa)));
  return Math.min(beta, Math.max(alpha, z));
}

function lognormalParams(mean: number, cv: number): { mu: number; sigma: number } {
  const sigma2 = Math.log(1 + cv * cv);
  return { mu: Math.log(mean) - sigma2 / 2, sigma: Math.sqrt(sigma2) };
}

/** Quantilfunktion F⁻¹(u) der Verteilung für u ∈ (0, 1). */
export function quantile(dist: Dist, u: number): number {
  switch (dist.kind) {
    case 'const':
      return dist.value;
    case 'uniform':
      return dist.min + u * (dist.max - dist.min);
    case 'triangular': {
      const { min: a, mode: c, max: b } = dist;
      const fc = (c - a) / (b - a);
      return u < fc
        ? a + Math.sqrt(u * (b - a) * (c - a))
        : b - Math.sqrt((1 - u) * (b - a) * (b - c));
    }
    case 'exponential':
      return -dist.mean * Math.log(1 - u);
    case 'normalTrunc': {
      const alpha = (dist.min - dist.mean) / dist.sd;
      const beta = (dist.max - dist.mean) / dist.sd;
      return dist.mean + dist.sd * truncatedStdNormalQuantile(u, alpha, beta);
    }
    case 'lognormal': {
      const { mu, sigma } = lognormalParams(dist.mean, dist.cv);
      const alpha =
        dist.min === undefined || dist.min <= 0
          ? Number.NEGATIVE_INFINITY
          : (Math.log(dist.min) - mu) / sigma;
      const beta =
        dist.max === undefined ? Number.POSITIVE_INFINITY : (Math.log(dist.max) - mu) / sigma;
      return Math.exp(mu + sigma * truncatedStdNormalQuantile(u, alpha, beta));
    }
    case 'empirical': {
      const pts = dist.points;
      for (let i = 1; i < pts.length; i++) {
        const lo = pts[i - 1];
        const hi = pts[i];
        if (!lo || !hi) break;
        if (u <= hi.cumProb && hi.cumProb > lo.cumProb) {
          return lo.value + ((u - lo.cumProb) / (hi.cumProb - lo.cumProb)) * (hi.value - lo.value);
        }
      }
      return pts[pts.length - 1]?.value ?? Number.NaN;
    }
  }
}

/** Zieht eine Realisierung per Inversion; verbraucht genau eine Zufallszahl (CRN-synchron). */
export function sample(dist: Dist, rng: UniformSource): number {
  return quantile(dist, rng.nextOpen01());
}

export interface Moments {
  readonly mean: number;
  readonly variance: number;
}

/** k-tes Moment einer auf [α, β] gestutzten Lognormalverteilung LN(μ, σ²). */
function truncatedLognormalMoment(
  k: number,
  mu: number,
  sigma: number,
  alpha: number,
  beta: number,
): number {
  const z = normalCdf(beta) - normalCdf(alpha);
  return (
    (Math.exp(k * mu + (k * k * sigma * sigma) / 2) *
      (normalCdf(beta - k * sigma) - normalCdf(alpha - k * sigma))) /
    z
  );
}

/** Analytischer Erwartungswert und analytische Varianz (für Validierung und Tooltips). */
export function moments(dist: Dist): Moments {
  switch (dist.kind) {
    case 'const':
      return { mean: dist.value, variance: 0 };
    case 'uniform':
      return { mean: (dist.min + dist.max) / 2, variance: (dist.max - dist.min) ** 2 / 12 };
    case 'triangular': {
      const { min: a, mode: c, max: b } = dist;
      return {
        mean: (a + b + c) / 3,
        variance: (a * a + b * b + c * c - a * b - a * c - b * c) / 18,
      };
    }
    case 'exponential':
      return { mean: dist.mean, variance: dist.mean * dist.mean };
    case 'normalTrunc': {
      const alpha = (dist.min - dist.mean) / dist.sd;
      const beta = (dist.max - dist.mean) / dist.sd;
      const z = normalCdf(beta) - normalCdf(alpha);
      const pdfA = normalPdf(alpha);
      const pdfB = normalPdf(beta);
      const shift = (pdfA - pdfB) / z;
      return {
        mean: dist.mean + dist.sd * shift,
        variance: dist.sd * dist.sd * (1 + (alpha * pdfA - beta * pdfB) / z - shift * shift),
      };
    }
    case 'lognormal': {
      const { mu, sigma } = lognormalParams(dist.mean, dist.cv);
      if (dist.min === undefined && dist.max === undefined) {
        return { mean: dist.mean, variance: (dist.cv * dist.mean) ** 2 };
      }
      const alpha =
        dist.min === undefined || dist.min <= 0
          ? Number.NEGATIVE_INFINITY
          : (Math.log(dist.min) - mu) / sigma;
      const beta =
        dist.max === undefined ? Number.POSITIVE_INFINITY : (Math.log(dist.max) - mu) / sigma;
      const m1 = truncatedLognormalMoment(1, mu, sigma, alpha, beta);
      const m2 = truncatedLognormalMoment(2, mu, sigma, alpha, beta);
      return { mean: m1, variance: m2 - m1 * m1 };
    }
    case 'empirical': {
      let m1 = 0;
      let m2 = 0;
      const pts = dist.points;
      for (let i = 1; i < pts.length; i++) {
        const lo = pts[i - 1];
        const hi = pts[i];
        if (!lo || !hi) break;
        const dp = hi.cumProb - lo.cumProb;
        m1 += (dp * (lo.value + hi.value)) / 2;
        m2 += (dp * (lo.value * lo.value + lo.value * hi.value + hi.value * hi.value)) / 3;
      }
      return { mean: m1, variance: m2 - m1 * m1 };
    }
  }
}
