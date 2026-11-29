import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// `base: './'` keeps the build working under any sub-path (GitHub Pages) as well as at the root (Vercel).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    // lets import.meta.glob read ../docs/evidencias.md during development
    fs: { allow: ['..'] },
  },
  test: {
    environment: 'node',
  },
});
