/**
 * Cheklangan parallellik (concurrency pool) bilan asinxron vazifalarni bajarish yordamchisi.
 */

export async function runWithConcurrency(items, concurrency, worker) {
  if (!items.length) return [];

  const limit = Math.max(1, Math.min(Number(concurrency) || 1, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
