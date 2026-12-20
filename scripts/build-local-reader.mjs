import { access, cp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const result = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error('Production app build failed');

// Vite already builds both entry points and extracts their shared chunks.
const output = path.join(root, 'dist/web');
await access(path.join(output, 'index.html'));
await access(path.join(output, 'local-reader.html'));
const raw = path.join(root, 'harmony/entry/src/main/resources/rawfile');
for (const name of ['app', 'local-reader']) {
  const generated = path.join(raw, name);
  if (path.dirname(generated) !== raw) throw new Error('Unexpected generated asset path');
  await rm(generated, { recursive: true, force: true });
}
await cp(output, path.join(raw, 'app'), {
  recursive: true,
  filter: (source) => source !== path.join(output, 'sw.js'),
});
console.log('Packaged both offline entry points with shared assets.');
