import test from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../server/paths';
import { mediaSource, readerMediaType, resolveReaderMedia } from '../web/src/mediaFiles';
import { parseMarkdown } from '../web/src/markdown/parse';
import type { FileEntry } from '../shared/types';

const files = [
  { path: 'assets/lesson.mp4', isText: false, mediaType: 'video/mp4', size: 100, hash: 'test' },
  { path: 'assets/voice.mp3', isText: false, mediaType: 'audio/mpeg', size: 100, hash: 'test' },
  { path: 'assets/script.mp4', isText: true, mediaType: 'text/plain', size: 100, hash: 'test' },
] as FileEntry[];
test('media resolves only within the current project and never interprets a remote URL', () => {
  assert.equal(resolveReaderMedia('lessons/start.md', '../assets/lesson.mp4', files), files[0]);
  assert.equal(resolveReaderMedia('README.md', 'assets/voice.mp3', files), files[1]);
  for (const target of [
    'https://example.org/assets/lesson.mp4',
    '//example.org/a.mp4',
    'javascript:alert(1)',
    'data:video/mp4,x',
    'blob:abc',
    '/assets/lesson.mp4',
    '%2f%2fevil/a.mp4',
    '../../assets/lesson.mp4',
    'assets\\lesson.mp4',
    'assets/script.mp4',
    '%ZZ',
  ]) {
    assert.equal(resolveReaderMedia('README.md', target, files), undefined, target);
  }
});
test('media has deterministic MIME types and stays binary even when its bytes look like text', () => {
  for (const [extension, type] of [
    ['MP4', 'video/mp4'],
    ['webm', 'video/webm'],
    ['mp3', 'audio/mpeg'],
    ['m4a', 'audio/mp4'],
    ['wav', 'audio/wav'],
    ['ogg', 'audio/ogg'],
    ['opus', 'audio/ogg'],
  ]) {
    assert.equal(readerMediaType(`lesson.${extension}`), type);
    assert.deepEqual(classify(`lesson.${extension}`, Buffer.from('synthetic')), {
      isText: false,
      mediaType: type,
    });
  }
  assert.equal(readerMediaType('anything.html'), undefined);
});
test('Markdown retains media sources but strips autoplay, scripts and event handlers', () => {
  const parsed = parseMarkdown(
    '<video src="assets/lesson.mp4" autoplay loop onerror="alert(1)"><source src="assets/other.webm" /></video>\n\n<audio src="assets/voice.mp3" autoplay></audio>\n<script>alert(1)</script>',
  );
  const serialized = JSON.stringify(parsed.chunks);
  assert.match(serialized, /assets\/lesson\.mp4/);
  assert.match(serialized, /assets\/voice\.mp3/);
  assert.doesNotMatch(
    serialized,
    /autoPlay|autoplay|onerror|onError|alert\(1\)|"loop"|"tagName":"script"/,
  );
  assert.equal(mediaSource('assets/lesson.mp4'), 'assets/lesson.mp4');
});
