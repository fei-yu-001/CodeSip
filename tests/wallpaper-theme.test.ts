import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_WALLPAPER,
  MAX_WALLPAPER_UPLOAD_BYTES,
  WALLPAPER_PRESETS,
  applyWallpaperToDocument,
  readWallpaperSettings,
  resolveWallpaperUrl,
  validateWallpaperFile,
  writeWallpaperSettings,
} from '../web/src/wallpaperTheme';

test('every wallpaper preset asset exists in web/public/art and matches native art allowlist', () => {
  assert.equal(WALLPAPER_PRESETS.length, 6);
  const artRule = /^\/art\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.webp$/;
  for (const preset of WALLPAPER_PRESETS) {
    assert.match(preset.url, artRule, preset.url);
    assert.match(preset.thumb, artRule, preset.thumb);
    assert.equal(
      existsSync(path.join('web/public', preset.url.slice(1))),
      true,
      `missing main wallpaper: ${preset.url}`,
    );
    assert.equal(
      existsSync(path.join('web/public', preset.thumb.slice(1))),
      true,
      `missing thumb wallpaper: ${preset.thumb}`,
    );
  }
});

test('wallpaper settings round-trip and clamp out-of-range values safely', (t) => {
  const store = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  assert.deepEqual(readWallpaperSettings(), DEFAULT_WALLPAPER);

  writeWallpaperSettings({
    id: 'starry-pine',
    blur: 10,
    intensity: 0.85,
    scope: 'home',
  });
  assert.deepEqual(readWallpaperSettings(), {
    id: 'starry-pine',
    customLabel: undefined,
    blur: 10,
    intensity: 0.85,
    scope: 'home',
  });

  store.set(
    'codesip:wallpaper',
    JSON.stringify({ id: 'invalid-id', blur: 999, intensity: -5, scope: 'other' }),
  );
  assert.deepEqual(readWallpaperSettings(), {
    id: 'none',
    customLabel: undefined,
    blur: 24,
    intensity: 0.25,
    scope: 'all',
  });
});

test('validateWallpaperFile enforces image type and 16 MB limit', () => {
  validateWallpaperFile({ name: 'photo.jpg', type: 'image/jpeg', size: 1024 });
  validateWallpaperFile({ name: 'shot.webp', type: '', size: 4096 });
  assert.throws(() => validateWallpaperFile({ name: 'doc.pdf', type: 'application/pdf', size: 100 }));
  assert.throws(() => validateWallpaperFile({ name: 'empty.png', type: 'image/png', size: 0 }));
  assert.throws(() =>
    validateWallpaperFile({
      name: 'huge.png',
      type: 'image/png',
      size: MAX_WALLPAPER_UPLOAD_BYTES + 1,
    }),
  );
});

test('applyWallpaperToDocument toggles root attributes and CSS variables by scope', (t) => {
  const attrs = new Map<string, string>();
  const props = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
        style: {
          setProperty: (k: string, v: string) => props.set(k, v),
          removeProperty: (k: string) => props.delete(k),
        },
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });

  const custom = {
    dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    thumbUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    label: '海边日落',
    updatedAt: 1,
  };

  assert.equal(resolveWallpaperUrl({ ...DEFAULT_WALLPAPER, id: 'custom' }, custom), custom.dataUrl);

  applyWallpaperToDocument(
    { id: 'bamboo-rain', blur: 8, intensity: 0.75, scope: 'home' },
    null,
    false,
  );
  assert.equal(attrs.get('data-wallpaper'), 'active');
  assert.equal(props.get('--app-wallpaper-url'), 'url("/art/wp-bamboo-rain.webp")');
  assert.equal(props.get('--app-wallpaper-blur'), '8px');

  applyWallpaperToDocument(
    { id: 'bamboo-rain', blur: 8, intensity: 0.75, scope: 'home' },
    null,
    true,
  );
  assert.equal(attrs.has('data-wallpaper'), false);
  assert.equal(props.has('--app-wallpaper-url'), false);

  applyWallpaperToDocument(
    { id: 'custom', blur: 4, intensity: 0.9, scope: 'all', customLabel: '海边日落' },
    custom,
    true,
  );
  assert.equal(attrs.get('data-wallpaper'), 'active');
  assert.equal(props.get('--app-wallpaper-url'), `url("${custom.dataUrl}")`);
});
