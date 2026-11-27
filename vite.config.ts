import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages liefert unter /<repository>/ aus; der Deploy-Workflow setzt VITE_BASE.
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
});
