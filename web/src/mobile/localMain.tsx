import React from 'react';
import { createRoot } from 'react-dom/client';
import LocalReader from './LocalReader';
import 'katex/dist/katex.min.css';
import '../reader-theme.css';
import '../markdown/formatting.css';
import './local-reader.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LocalReader />
  </React.StrictMode>,
);
