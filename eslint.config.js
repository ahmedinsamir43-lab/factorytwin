import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

// Abhängigkeitsregel (docs/architektur.md, Abschn. 4.2): Der Simulationskern ist UI-frei,
// deterministisch und ohne Wanduhr. Ausnahme: sim/worker koppelt an die Wanduhr.
const simForbiddenImports = {
  paths: ['react', 'react-dom', 'pixi.js', 'echarts', 'zustand', 'immer'].map((name) => ({
    name,
    message: 'src/sim darf keine UI- oder State-Bibliotheken importieren (ADR-0001).',
  })),
  patterns: [
    {
      group: ['**/ui/**', '**/render/**', '**/store/**', '**/game/**', '**/io/**'],
      message: 'src/sim darf nur src/domain und src/sim importieren (ADR-0001).',
    },
  ],
};
const nondeterminism = [
  {
    object: 'Math',
    property: 'random',
    message: 'Zufallszahlen nur über sim/core/rng (ADR-0004).',
  },
  { object: 'Date', property: 'now', message: 'Keine Wanduhr im Simulationskern (ADR-0004).' },
  {
    object: 'performance',
    property: 'now',
    message: 'Keine Wanduhr im Simulationskern (ADR-0004).',
  },
];

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules', 'route-optimizer'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/ui/**/*.tsx', 'src/main.tsx'],
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: ['src/sim/**/*.ts'],
    ignores: ['src/sim/worker/**'],
    languageOptions: { globals: {} },
    rules: {
      'no-restricted-imports': ['error', simForbiddenImports],
      'no-restricted-properties': ['error', ...nondeterminism],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'navigator', 'self'],
    },
  },
  {
    // Tests dürfen die Wanduhr für Leistungsmessungen nutzen, aber keine unkontrollierten Zufallszahlen.
    files: ['src/sim/**/*.test.ts'],
    rules: { 'no-restricted-properties': ['error', nondeterminism[0]] },
  },
  {
    files: ['src/sim/worker/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', simForbiddenImports] },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/sim/**',
                '**/ui/**',
                '**/render/**',
                '**/store/**',
                '**/game/**',
                '**/io/**',
              ],
              message: 'src/domain ist die unterste Schicht.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['*.config.{js,ts}', 'tests/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
);
