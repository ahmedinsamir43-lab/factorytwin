import { z } from 'zod';

/**
 * Wahrscheinlichkeitsverteilungen für Zeiten und Mengen (docs/datenmodell.md, Abschn. 1.1).
 * Alle Verteilungen werden im Kern per Inversion erzeugt (genau eine Zufallszahl je Ziehung),
 * was die Synchronisation gemeinsamer Zufallszahlen (CRN) unterstützt.
 */
const finite = z.number().refine(Number.isFinite, 'muss eine endliche Zahl sein');
const positive = finite.refine((v) => v > 0, 'muss > 0 sein');

const constDist = z.object({ kind: z.literal('const'), value: finite });

const uniformDist = z
  .object({ kind: z.literal('uniform'), min: finite, max: finite })
  .refine((d) => d.min < d.max, { error: 'min muss kleiner als max sein', path: ['max'] });

const triangularDist = z
  .object({ kind: z.literal('triangular'), min: finite, mode: finite, max: finite })
  .refine((d) => d.min < d.max, { error: 'min muss kleiner als max sein', path: ['max'] })
  .refine((d) => d.min <= d.mode && d.mode <= d.max, {
    error: 'mode muss zwischen min und max liegen',
    path: ['mode'],
  });

const exponentialDist = z.object({ kind: z.literal('exponential'), mean: positive });

const normalTruncDist = z
  .object({ kind: z.literal('normalTrunc'), mean: finite, sd: positive, min: finite, max: finite })
  .refine((d) => d.min < d.max, { error: 'min muss kleiner als max sein', path: ['max'] });

const lognormalDist = z
  .object({
    kind: z.literal('lognormal'),
    mean: positive,
    cv: positive,
    min: finite.optional(),
    max: finite.optional(),
  })
  .refine((d) => d.min === undefined || d.max === undefined || d.min < d.max, {
    error: 'min muss kleiner als max sein',
    path: ['max'],
  })
  .refine((d) => d.max === undefined || d.max > 0, {
    error: 'max muss > 0 sein (Lognormalverteilung ist positiv)',
    path: ['max'],
  });

/** Stetige empirische Verteilung: stückweise lineare Verteilungsfunktion durch die Stützstellen. */
const empiricalDist = z
  .object({
    kind: z.literal('empirical'),
    points: z.array(z.object({ value: finite, cumProb: finite })).min(2),
  })
  .superRefine((d, ctx) => {
    const pts = d.points;
    if (pts[0]?.cumProb !== 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'erste Stützstelle muss cumProb = 0 haben',
        path: ['points', 0],
      });
    }
    if (pts[pts.length - 1]?.cumProb !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'letzte Stützstelle muss cumProb = 1 haben',
        path: ['points', pts.length - 1],
      });
    }
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      if (!prev || !cur) continue;
      if (!(cur.value > prev.value)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Werte müssen streng steigen',
          path: ['points', i, 'value'],
        });
      }
      if (cur.cumProb < prev.cumProb) {
        ctx.addIssue({
          code: 'custom',
          message: 'cumProb darf nicht fallen',
          path: ['points', i, 'cumProb'],
        });
      }
    }
  });

export const distSchema = z.discriminatedUnion('kind', [
  constDist,
  uniformDist,
  triangularDist,
  exponentialDist,
  normalTruncDist,
  lognormalDist,
  empiricalDist,
]);

export type Dist = z.infer<typeof distSchema>;
