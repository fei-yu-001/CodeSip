import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compactKatexFonts } from './scripts/client-resources.ts';
import { fileURLToPath } from 'node:url';
const edition = process.env.CODESIP_EDITION ?? 'oss';
if (edition !== 'store' && edition !== 'oss') throw new Error('Expected CODESIP_EDITION=store or oss');
export default defineConfig({
  root: 'web',
  define: { __CODESIP_EDITION__: JSON.stringify(edition) },
  plugins: [
    react(),
    {
      name: 'codesip-compact-math-fonts',
      enforce: 'pre',
      transform(source, id) {
        if (/\/katex\/dist\/katex(?:\.min)?\.css$/.test(id.replaceAll('\\', '/')))
          return { code: compactKatexFonts(source), map: null };
      },
    },
  ],
  // Markdown and math run in a Worker. Resolve the official DOM-free exports;
  // the browser variants of these helpers require document.createElement.
  resolve: {
    alias: {
      ...(edition === 'store' ? {
        './account/useAccountSession': fileURLToPath(new URL('./web/src/offline/session.ts', import.meta.url)),
        ...Object.fromEntries(
          ['./QiqiHost', './ReadingExplanationCard', './LanSyncDialog', './ImportDialog',
            './account/AccountDialog', './account/AuthScreen'].map((id) => [
            id, fileURLToPath(new URL('./web/src/offline/Unavailable.ts', import.meta.url)),
          ]),
        ),
      } : {}),
      'hast-util-from-html-isomorphic': fileURLToPath(
        import.meta.resolve('hast-util-from-html-isomorphic'),
      ),
      'decode-named-character-reference': fileURLToPath(
        import.meta.resolve('decode-named-character-reference'),
      ),
    },
  },
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    // The isolated native reader only permits same-origin fonts, not data URLs.
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
    chunkSizeWarningLimit: 650,
    rolldownOptions: { input: { main: 'web/index.html', local: 'web/local-reader.html' } },
  },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4318' } },
});
