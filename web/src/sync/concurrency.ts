export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  if (!items.length) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  let failed = false;
  let firstError: unknown;
  const recordError = (error: unknown) => {
    if (!failed) {
      failed = true;
      firstError = error;
    }
  };
  await Promise.allSettled(
    Array.from({ length: limit }, async () => {
      while (!failed && cursor < items.length) {
        if (signal?.aborted) {
          recordError(signal.reason);
          return;
        }
        const index = cursor++;
        try {
          await worker(items[index], index);
        } catch (error) {
          recordError(error);
          return;
        }
      }
    }),
  );
  if (failed) throw firstError;
  signal?.throwIfAborted();
}
