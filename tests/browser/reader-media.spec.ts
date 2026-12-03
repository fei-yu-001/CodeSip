import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
const origin = 'http://127.0.0.1:4319';
let id: string;
const fixture = readFileSync(new URL('../fixtures/reader-media.mp4', import.meta.url));
const audioFixture = readFileSync(new URL('../fixtures/reader-media.mp3', import.meta.url));
test.beforeEach(async ({ page }) => {
  const setup = (await (await page.request.get('/api/status')).json()).needsSetup;
  expect(
    (
      await page.request.post(setup ? '/api/auth/setup' : '/api/auth/login', {
        headers: { origin },
        data: {
          username: 'browser',
          password: 'browser-test-password',
          ...(setup ? { setupToken: 'browser-test-setup-key' } : {}),
        },
      })
    ).ok(),
  ).toBeTruthy();
  const response = await page.request.post('/api/import?kind=code&name=Media%20lesson', {
    headers: { origin },
    multipart: {
      file: {
        name: 'lesson.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(
          zipSync({
            'README.md': strToU8(
              '# Spring lesson\n\n<video src="assets/lesson.mp4" autoplay loop></video>\n\n[下一课](next.md)\n\n<audio src="assets/voice.mp3"></audio>\n\n<video src="https://example.invalid/tracker.mp4"></video>',
            ),
            'next.md': strToU8('# Next lesson'),
            'assets/lesson.mp4': new Uint8Array(fixture),
            'assets/voice.mp3': new Uint8Array(audioFixture),
            'assets/broken.mp4': strToU8('not a playable video'),
          }),
        ),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  id = (await response.json()).library.id;
});
test.afterEach(async ({ page }) => {
  if (id) await page.request.delete(`/api/libraries/${id}`, { headers: { origin } });
});
for (const width of [373, 412, 1440]) {
  test(`project video loads on demand, seeks, pauses in background and works offline at ${width}`, async ({
    page,
    context,
  }, info) => {
    test.skip((width === 1440) !== (info.project.name === 'desktop'));
    await page.setViewportSize({ width, height: 915 });
    let mediaRequests = 0;
    const csp: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/file?') && request.url().includes('lesson.mp4')) mediaRequests++;
      expect(request.url()).not.toContain('example.invalid');
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /Content Security Policy|Refused to/.test(msg.text()))
        csp.push(msg.text());
    });
    await page.goto(`/#code/${id}?file=README.md`);
    await expect(page.getByRole('heading', { name: 'Spring lesson' })).toBeVisible();
    const player = page.locator('.reader-panel:not([hidden]) .reader-media').first();
    await expect(player.getByRole('button', { name: /加载视频/ })).toBeVisible();
    expect(mediaRequests).toBe(0);
    await expect(page.getByText('媒体不可用，请把视频或音频一并导入当前项目')).toBeVisible();
    await player.getByRole('button', { name: /加载视频/ }).click();
    const video = player.locator('video');
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(1);
    expect(mediaRequests).toBe(1);
    expect(await video.getAttribute('playsinline')).not.toBeNull();
    expect(await video.evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true);
    await video.evaluate(async (el) => {
      const video = el as HTMLVideoElement;
      video.muted = true;
      await video.play();
    });
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0);
    await player.getByLabel('lesson.mp4播放速度').selectOption('1.5');
    expect(await video.evaluate((el) => (el as HTMLVideoElement).playbackRate)).toBe(1.5);
    await video.evaluate((el) => {
      const video = el as HTMLVideoElement;
      video.pause();
      video.currentTime = 1.5;
    });
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime))
      .toBeCloseTo(1.5, 1);
    await video.evaluate(async (el) => {
      (el as HTMLVideoElement).currentTime = 0;
      await (el as HTMLVideoElement).play();
    });
    await page.evaluate(() => {
      window.__codesipActive = false;
      window.dispatchEvent(new Event('codesip:activity'));
    });
    expect(await video.evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true);
    await page.evaluate(() => {
      window.__codesipActive = true;
      window.dispatchEvent(new Event('codesip:activity'));
    });
    expect(await video.evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true);
    await page.screenshot({ path: `.local/zhikao-teaching-20261203/media-${width}.png` });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    const originalVideo = await video.elementHandle();
    await page.getByRole('link', { name: '下一课' }).click();
    await expect(page.getByRole('heading', { name: 'Next lesson' })).toBeVisible();
    expect(await originalVideo!.evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true);
    await context.setOffline(true);
    await page.evaluate((id) => {
      location.hash = `code/${id}?file=assets%2Flesson.mp4`;
    }, id);
    const standalone = page.locator('.reader-panel:not([hidden]) .reader-media');
    await standalone.getByRole('button', { name: /加载视频/ }).click();
    await expect
      .poll(() => standalone.locator('video').evaluate((el) => (el as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(1);
    await standalone.locator('video').evaluate(async (el) => {
      (el as HTMLVideoElement).muted = true;
      await (el as HTMLVideoElement).play();
    });
    await expect
      .poll(() =>
        standalone.locator('video').evaluate((el) => (el as HTMLVideoElement).currentTime),
      )
      .toBeGreaterThan(0);
    expect(mediaRequests).toBe(1);
    expect(csp).toEqual([]);
    await context.setOffline(false);
  });
}
test('invalid media reports a playable-format error instead of executing file contents', async ({
  page,
}) => {
  await page.goto(`/#code/${id}?file=assets%2Fbroken.mp4`);
  await page.getByRole('button', { name: /加载视频/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: '这个媒体无法播放' })).toBeVisible();
});

test('audio plays and pauses another player, while hidden readers never resume on their own', async ({
  page,
}) => {
  await page.goto(`/#code/${id}?file=README.md`);
  await page.getByRole('button', { name: /加载视频/ }).click();
  await page.getByRole('button', { name: /加载音频/ }).click();
  const video = page.locator('video');
  const audio = page.locator('audio');
  await expect
    .poll(() => audio.evaluate((el) => (el as HTMLAudioElement).readyState))
    .toBeGreaterThanOrEqual(1);
  await video.evaluate(async (el) => {
    (el as HTMLVideoElement).muted = true;
    await (el as HTMLVideoElement).play();
  });
  await audio.evaluate(async (el) => {
    (el as HTMLAudioElement).muted = true;
    await (el as HTMLAudioElement).play();
  });
  await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true);
  await expect
    .poll(() => audio.evaluate((el) => (el as HTMLAudioElement).currentTime))
    .toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await audio.evaluate((el) => (el as HTMLAudioElement).paused)).toBe(true);
});
