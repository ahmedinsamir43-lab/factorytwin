import { defineConfig } from 'vitest/config';

declare module 'vitest' {
  export interface ProvidedContext {
    coverage: boolean;
  }
}

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Validierungsläufe mit Replikationen brauchen unter Coverage-Messung mehrere Sekunden.
    testTimeout: 30_000,
    // Die absolute Leistungsschranke (US-102) entfällt unter v8-Coverage-Instrumentierung.
    // Erkannt werden --coverage, --coverage.enabled und --coverage.enabled=true.
    provide: { coverage: process.argv.some((a) => /^--coverage(\.enabled)?(=true)?$/.test(a)) },
    coverage: {
      provider: 'v8',
      include: ['src/sim/**/*.ts', 'src/domain/**/*.ts', 'src/io/**/*.ts', 'src/store/**/*.ts'],
      exclude: ['**/*.test.ts', 'src/sim/worker/sim.worker.ts'],
      reporter: ['text', 'html', 'json-summary'],
      // Qualitätsziel aus docs/architektur.md, Abschn. 2 (Annahme Zielwert)
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
