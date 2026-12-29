import {
  isAbortError,
  searchOfflineFromIdb,
  type OfflineSearchWorkerRequest,
  type OfflineSearchWorkerResponse,
} from './offlineSearchCore';

const cancelledIds = new Set<number>();
const send = (message: OfflineSearchWorkerResponse) => self.postMessage(message);

self.onmessage = (event: MessageEvent<OfflineSearchWorkerRequest>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    cancelledIds.add(message.id);
    return;
  }
  const { id, userId, libraryId, files, query } = message;
  const isCancelled = () => cancelledIds.has(id);
  void searchOfflineFromIdb(userId, libraryId, files, query, { isCancelled })
    .then(({ results, hasMissingBlobs }) => {
      if (isCancelled()) return;
      send({ type: 'result', id, results, hasMissingBlobs });
    })
    .catch((error) => {
      if (isCancelled() || isAbortError(error)) return;
      // Privacy guardrail: never emit note text, file contents, or search queries.
      send({ type: 'error', id });
    })
    .finally(() => {
      cancelledIds.delete(id);
      self.close();
    });
};
