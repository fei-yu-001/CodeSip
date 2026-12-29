import React from 'react';
import { storeEdition } from './edition';
import { createRoot } from 'react-dom/client';
import App from './App';
import { clearStaleLayer } from './readerNavigation';
import GlassEffects from './GlassEffects';
import UpdatePrompt from './UpdatePrompt';
import { startAppUpdates } from './appUpdates';
import { restoreNativeStorage } from './mobile/restoreNativeStorage';
import { isPackagedLocalApp } from './localAccount';
import '../../shared/a11y/skip-link.css';
import './reader-theme.css';
import './styles.css';
import './glass.css';
import './collections.css';
import './reading-experience.css';
clearStaleLayer();
const packagedApp = isPackagedLocalApp();
if (!storeEdition && import.meta.env.PROD && !packagedApp) startAppUpdates();
// The first catalog read and in-memory document stores must see the restored data.
async function mount() {
  if (packagedApp) await restoreNativeStorage().catch(() => 0);
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
      <GlassEffects />
      {!storeEdition && !packagedApp && <UpdatePrompt />}
    </React.StrictMode>,
  );
}
void mount();
