import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Rough Web workbench prototype (see docs/web-workbench-spec-2026-12-18.md).
export default defineConfig({
  root: 'workbench',
  plugins: [react()],
  build: { outDir: '../dist/workbench', emptyOutDir: true },
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:4318' } },
});
