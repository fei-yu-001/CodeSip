import { readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const projectRoot = path.resolve(import.meta.dirname, '..');
const outDir = path.join(projectRoot, 'android/app/src/main/assets/app');
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
process.env.CODESIP_EDITION = 'oss';
await build({ build: { outDir, emptyOutDir: true }, logLevel: 'warn' });
await import('./build-plugin.mjs');
const { zipSync } = await import('fflate');
const pluginDir = path.join(projectRoot, 'dist/obsidian/codesip-sync');
const files = {};
for (const name of await readdir(pluginDir))
  files['codesip-sync/' + name] = new Uint8Array(await readFile(path.join(pluginDir, name)));
await writeFile(path.join(outDir, 'codesip-obsidian.zip'), zipSync(files));
console.log(`Prepared Android assets in ${outDir}`);
