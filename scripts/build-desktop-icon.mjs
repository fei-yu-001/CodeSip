// Convert the existing CodeSip SVG into a multi-resolution Windows icon.
import { chromium } from '@playwright/test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const svg = await readFile('web/public/icon.svg', 'utf8');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const images = [];
  for (const size of [16, 32, 48, 64, 128, 256]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`,
    );
    images.push({ size, bytes: await page.screenshot({ omitBackground: true }) });
  }
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (const [i, image] of images.entries()) {
    const entry = 6 + i * 16;
    header[entry] = image.size % 256;
    header[entry + 1] = image.size % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.bytes.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.bytes.length;
  }
  await mkdir('desktop/windows/Assets', { recursive: true });
  await writeFile(
    'desktop/windows/Assets/codesip.ico',
    Buffer.concat([header, ...images.map((image) => image.bytes)]),
  );
  console.log('Generated CodeSip icon from the existing SVG.');
} finally {
  await browser.close();
}
