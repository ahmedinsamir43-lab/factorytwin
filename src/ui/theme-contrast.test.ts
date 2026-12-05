import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  darkTheme,
  lightTheme,
  stationStateStyle,
  vehicleAlert,
  type CanvasTheme,
} from '../render/palette';

/**
 * Kontrastprüfung beider Farbschemata (US-310, WCAG 2.1 AA): Text ≥ 4,5 : 1 (1.4.3),
 * Grafikelemente ≥ 3 : 1 (1.4.11). Relative Leuchtdichte nach WCAG 2.1, Abschnitt „relative
 * luminance“.
 */
function luminance(rgb: number): number {
  const ch = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

export function contrast(a: number, b: number): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const TEXT = 4.5;
const GRAPHIC = 3;

const css = readFileSync(new URL('./app.css', import.meta.url), 'utf-8');

/** Liest die Farbtokens eines Regelblocks (nur Hex-Werte). */
function tokens(selector: string): Map<string, number> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Block ${selector} fehlt`);
  const body = css.slice(start, css.indexOf('\n}', start));
  const out = new Map<string, number>();
  for (const m of body.matchAll(/(--[\w-]+):\s*#([0-9a-f]{6});/gi))
    if (m[1] && m[2]) out.set(m[1], parseInt(m[2], 16));
  return out;
}

const light = tokens(':root');
const darkOverrides = tokens(":root[data-theme='dark']");
const dark = new Map([...light, ...darkOverrides]);

const TEXT_PAIRS: readonly [string, string][] = [
  ['--text', '--bg'],
  ['--text', '--surface'],
  ['--text', '--badge'],
  ['--text-muted', '--bg'],
  ['--text-muted', '--surface'],
  ['--accent', '--surface'],
  ['--accent-text', '--accent'],
  ['--error', '--surface'],
  ['--ok', '--surface'],
  ['--banner-pause-text', '--banner-pause-bg'],
  ['--banner-deadlock-text', '--banner-deadlock-bg'],
  ['--banner-info-text', '--banner-info-bg'],
  ['--swatch-neutral-text', '--swatch-neutral-bg'],
  ['--state-missing-text', '--state-missing-bg'],
  ['--state-staffing-text', '--state-staffing-bg'],
  ['--state-failure-text', '--state-failure-bg'],
  ['--state-warn-text', '--state-warn-bg'],
];

describe('Oberfläche: Farbtokens', () => {
  it.each([
    ['hell', light],
    ['dunkel', dark],
  ] as const)('%s: Textpaare ≥ 4,5 : 1', (_name, tk) => {
    for (const [fg, bg] of TEXT_PAIRS) {
      const a = tk.get(fg);
      const b = tk.get(bg);
      expect(a, fg).toBeDefined();
      expect(b, bg).toBeDefined();
      expect(contrast(a ?? 0, b ?? 0), `${fg} auf ${bg}`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it('Medienabfrage und data-theme="dark" definieren dieselben Tokens', () => {
    const media = css.slice(
      css.indexOf(':root:not([data-theme]) {'),
      css.indexOf('\n  }', css.indexOf(':root:not([data-theme]) {')),
    );
    const fromMedia = new Map<string, string>();
    for (const m of media.matchAll(/(--[\w-]+):\s*([^;]+);/g))
      if (m[1] && m[2]) fromMedia.set(m[1], m[2]);
    const start = css.indexOf(":root[data-theme='dark'] {");
    const block = css.slice(start, css.indexOf('\n}', start));
    const fromAttr = new Map<string, string>();
    for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g))
      if (m[1] && m[2]) fromAttr.set(m[1], m[2]);
    expect(fromMedia.size).toBeGreaterThan(10);
    expect(fromMedia).toEqual(fromAttr);
  });

  it('keine Farbwerte außerhalb der Tokenblöcke (CSS und Komponenten)', () => {
    const rules = css.slice(css.indexOf('* {\n  box-sizing'));
    expect(rules.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? []).toEqual([]);
    const pattern = /0x[0-9a-f]{6}\b|['"`]#[0-9a-f]{3,8}['"`]|rgba?\(/gi;
    for (const rel of ['./', './dashboard/', '../render/']) {
      const dir = new URL(rel, import.meta.url);
      const files = readdirSync(dir).filter(
        (x) => /\.tsx?$/.test(x) && !x.includes('.test.') && x !== 'palette.ts',
      );
      for (const f of files) {
        const src = readFileSync(new URL(f, dir), 'utf-8');
        expect(src.match(pattern) ?? [], `${rel}${f}`).toEqual([]);
      }
    }
  });
});

/** Farbabstand ΔE76 in CIELAB (D65), für die Unterscheidbarkeit gleich heller Flächen. */
function deltaE(a: number, b: number): number {
  const lab = (rgb: number) => {
    const [r, g, bl] = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255].map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    const x = (0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    const z = (0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883;
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))] as const;
  };
  const p = lab(a);
  const q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

describe('Zeichenfläche: Paletten', () => {
  it.each([lightTheme, darkTheme])(
    '$name: Objektflächen untereinander und zum Weg unterscheidbar (ΔE76 ≥ 10)',
    (th: CanvasTheme) => {
      const fills = Object.entries(th.objectFill);
      fills.forEach(([a, ca], i) => {
        expect(deltaE(ca, th.way), `${a} / Weg`).toBeGreaterThanOrEqual(10);
        for (const [b, cb] of fills.slice(i + 1))
          expect(deltaE(ca, cb), `${a} / ${b}`).toBeGreaterThanOrEqual(10);
      });
      // Niedriger Bestand nicht im Gelb von Stapler und „blockiert“ (M-310-1)
      expect(deltaE(th.rackLow, th.forklift)).toBeGreaterThanOrEqual(20);
      expect(deltaE(th.rackLow, th.rackOk)).toBeGreaterThanOrEqual(20);
    },
  );

  it.each([lightTheme, darkTheme])('$name: Beschriftungen ≥ 4,5 : 1', (th: CanvasTheme) => {
    for (const [type, fill] of Object.entries(th.objectFill))
      expect(contrast(th.objectLabel, fill), type).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(th.text, th.plate), 'Maßstab').toBeGreaterThanOrEqual(TEXT);
    expect(contrast(th.vehicleText, th.vehiclePlate), 'Fahrzeugetikett').toBeGreaterThanOrEqual(
      TEXT,
    );
    expect(contrast(th.violationText, th.violation), 'Verstoßplakette').toBeGreaterThanOrEqual(
      TEXT,
    );
    expect(
      contrast(th.missingCount, th.objectFill.station),
      'Fehlteilzähler auf Station',
    ).toBeGreaterThanOrEqual(TEXT);
  });

  it.each([lightTheme, darkTheme])('$name: Grafikelemente ≥ 3 : 1 zur Halle', (th: CanvasTheme) => {
    const g = {
      objectStroke: th.objectStroke,
      wayEdge: th.wayEdge,
      selection: th.selection,
      violation: th.violation,
      vehicleDark: th.vehicleDark,
      accessPoint: th.accessPoint,
    };
    for (const [k, c] of Object.entries(g)) {
      expect(contrast(c, th.hall), `${k} / Halle`).toBeGreaterThanOrEqual(GRAPHIC);
      expect(contrast(c, th.way), `${k} / Weg`).toBeGreaterThanOrEqual(GRAPHIC);
    }
    // Außenring der Fahrzeug-Halos in Textfarbe (H-310-1); Fahrzeuge stehen auf Halle oder Weg
    expect(contrast(th.text, th.hall), 'Halo-Ring / Halle').toBeGreaterThanOrEqual(GRAPHIC);
    expect(contrast(th.text, th.way), 'Halo-Ring / Weg').toBeGreaterThanOrEqual(GRAPHIC);
    // Auswahlrahmen auf jeder Objektfläche
    for (const [type, fill] of Object.entries(th.objectFill))
      expect(contrast(th.selection, fill), `Auswahl / ${type}`).toBeGreaterThanOrEqual(GRAPHIC);
    expect(contrast(th.rackOk, th.rackTrack), 'Füllstand ok').toBeGreaterThanOrEqual(GRAPHIC);
    expect(contrast(th.rackLow, th.rackTrack), 'Füllstand niedrig').toBeGreaterThanOrEqual(GRAPHIC);
    // Fahrzeugkörper heben sich über die Fläche oder den Umriss von der Halle ab
    for (const [k, body] of Object.entries({ forklift: th.forklift, agv: th.agv }))
      expect(
        Math.max(contrast(body, th.hall), contrast(th.vehicleDark, th.hall)),
        k,
      ).toBeGreaterThanOrEqual(GRAPHIC);
  });

  it.each([
    ['hell', light],
    ['dunkel', dark],
  ] as const)(
    '%s: Reichweitenstufen – „leer“ ≥ 3 : 1 gegen knapp/ausreichend, Helligkeit geordnet',
    (_name, tk) => {
      const g = (k: string) => tk.get(k) ?? 0;
      for (const k of ['--reach-low', '--reach-ok'])
        expect(contrast(g('--reach-empty'), g(k)), k).toBeGreaterThanOrEqual(GRAPHIC);
      const lum = ['--reach-ok', '--reach-low', '--reach-critical', '--reach-empty'].map((k) =>
        luminance(g(k)),
      );
      const asc = lum.every((v, i) => i === 0 || v > (lum[i - 1] ?? 0));
      const desc = lum.every((v, i) => i === 0 || v < (lum[i - 1] ?? 0));
      expect(asc || desc, 'monotone Helligkeit').toBe(true);
    },
  );

  it('Zustandsplaketten (schemaunabhängig): Symbol ≥ 4,5 : 1', () => {
    for (const [k, s] of Object.entries(stationStateStyle))
      expect(contrast(s.symbolColor, s.color), k).toBeGreaterThanOrEqual(TEXT);
    for (const [k, a] of Object.entries(vehicleAlert))
      expect(contrast(a.text, a.color), k).toBeGreaterThanOrEqual(TEXT);
  });
});
