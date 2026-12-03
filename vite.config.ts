import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compactKatexFonts } from './scripts/client-resources';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: 'web',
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
