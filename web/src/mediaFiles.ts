import type { Element } from 'hast';
import type { FileEntry } from '../../shared/types';

const formats: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
};
export function readerMediaType(path: string) {
  return formats[path.split('.').at(-1)?.toLowerCase() || ''];
}
// Media never fetches a URL supplied by a document. Resolve only a file in this library.
export function resolveReaderMedia(source: string, target: string, files: FileEntry[]) {
  let decoded: string;
  try {
    decoded = decodeURIComponent(target.split('#')[0].split('?')[0]);
  } catch {
    return;
  }
  if (!decoded || /^[a-z][a-z\d+.-]*:|^[/\\]|[\\\u0000-\u001f]/i.test(decoded)) return;
  const normalize = (value: string) => {
    const parts: string[] = [];
    for (const part of value.split('/')) {
      if (part === '..') {
        if (!parts.length) return;
        parts.pop();
      } else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
  };
  const parent = source.includes('/') ? source.slice(0, source.lastIndexOf('/') + 1) : '';
  for (const path of [normalize(parent + decoded), normalize(decoded)]) {
    const entry = files.find(
      (file) => file.path === path && !file.isText && readerMediaType(file.path),
    );
    if (entry) return entry;
  }
}

export function mediaSource(src?: string, node?: Element) {
  const child = node?.children.find(
    (child) => child.type === 'element' && child.tagName === 'source',
  );
  return (
    src ||
    (child?.type === 'element' && typeof child.properties.src === 'string'
      ? child.properties.src
      : '')
  );
}
