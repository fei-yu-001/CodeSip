import { build } from 'vite';
import { cp, mkdir, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '.local/native-local-reader');
const assets = path.join(root, 'harmony/entry/src/main/resources/rawfile/local-reader');
await build({
  configFile: path.join(root, 'vite.config.ts'),
  base: '/',
  publicDir: false,
  build: { outDir: output, rolldownOptions: { input: path.join(root, 'web/local-reader.html') } },
});
const topFiles = await readdir(output);
if (topFiles.includes('index.html') || !topFiles.includes('local-reader.html'))
  throw new Error('Unexpected local reader entry');
// Only the generated directory is replaced; no app data or signing configuration.
if (
  path.relative(root, assets) !==
  path.join('harmony', 'entry', 'src', 'main', 'resources', 'rawfile', 'local-reader')
)
  throw new Error('Unexpected generated asset path');
await rm(assets, { recursive: true, force: true });
await mkdir(assets, { recursive: true });
await cp(output, assets, { recursive: true });
console.log('Packaged the offline local reader.');
