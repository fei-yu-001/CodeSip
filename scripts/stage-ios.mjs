import { readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const projectRoot = path.resolve(import.meta.dirname, '..');
const edition = process.env.CODESIP_EDITION ?? 'oss';
if (edition !== 'oss')
  throw new Error('The iOS shell is OSS-only for now; store edition has no bridge policy yet');
const outDir = path.join(projectRoot, 'ios/CodeSip/Resources/app');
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
console.log(`Prepared iOS assets in ${outDir}`);
