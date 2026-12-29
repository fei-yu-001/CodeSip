import React from 'react';
import { createRoot } from 'react-dom/client';
import LocalReader from './LocalReader';
import { nativeFiles } from './nativeFiles';
import markdownWorkerUrl from '../markdown/markdown.worker.ts?worker&url';
import 'katex/dist/katex.min.css';
import '../../../shared/a11y/skip-link.css';
import '../reader-theme.css';
import '../markdown/formatting.css';
import './local-reader.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LocalReader />
  </React.StrictMode>,
);

// Warm the parser file for a directly opened browser reader without executing it.
// Script preload respects the isolated reader's script-src; connect-src stays none.
// Native files are already packaged and need no preload.
if (!nativeFiles()) {
  const preload = document.createElement('link');
  preload.rel = 'preload';
  preload.as = 'script';
  preload.href = markdownWorkerUrl;
  document.head.append(preload);
}
