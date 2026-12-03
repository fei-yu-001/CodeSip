import { useEffect, useRef } from 'react';
import { zipSync } from 'fflate';
import { nativeFiles, parseFileInfo, readNativeFile } from './nativeFiles';
import { observeNativeFiles } from './nativeFileEvents';
import { markdownName, decodeLocalText } from './filePolicy';
import { sessionSignal } from '../data/session';
import type { User, LibraryKind } from '../../../shared/types';
export function useNativeImport(
  user: User | null,
  ready: boolean,
  prepare: (file: File, kind: LibraryKind) => void,
  report: (error: string) => void,
) {
  const callbacks = useRef({ prepare, report });
  callbacks.current = { prepare, report };
  useEffect(() => {
    if (!user || !ready) return;
    const bridge = nativeFiles();
    if (!bridge) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, sessionSignal()]);
    let reading = false;
    let failed = '';
    async function poll() {
      if (reading || signal.aborted) return;
      let id = '';
      try {
        const raw = bridge!.pendingImport();
        if (!raw || raw === failed) return;
        id = raw;
        const info = parseFileInfo(JSON.parse(raw));
        reading = true;
        let file = await readNativeFile(info, signal);
        const markdown = markdownName(file.name);
        const archive = /\.zip$/i.test(file.name);
        if (!archive) decodeLocalText(new Uint8Array(await file.arrayBuffer()));
        if (markdown)
          file = new File([file], file.name.replace(/\.(mdown|markdown|markdn)$/i, '.md'), {
            type: 'text/markdown',
          });
        else if (!archive) {
          const content = new Uint8Array(await file.arrayBuffer());
          file = new File(
            [zipSync({ [file.name]: content }) as Uint8Array<ArrayBuffer>],
            `${file.name}.zip`,
            { type: 'application/zip' },
          );
        }
        signal.throwIfAborted();
        // A hot file receipt can revoke this selection while its last chunk is decoding.
        if (bridge!.acknowledgeImport(info.id))
          callbacks.current.prepare(file, markdown || archive ? 'notes' : 'code');
      } catch (cause) {
        if (!signal.aborted) {
          failed = id;
          callbacks.current.report('无法准备这份文件，请从本地阅读页重新加入');
        }
      } finally {
        reading = false;
      }
    }
    const stop = observeNativeFiles(bridge, poll);
    return () => {
      controller.abort();
      stop();
    };
  }, [user?.id, ready]);
}
