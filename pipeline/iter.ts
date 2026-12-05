/**
 * Map items through an async function with up to `concurrency` calls in flight,
 * yielding results in input order. Pulls from `source` lazily.
 */
export async function* mapOrdered<T, U>(
  source: Iterable<T>,
  fn: (item: T) => Promise<U>,
  concurrency: number,
): AsyncGenerator<U, void, void> {
  const pending: Promise<U>[] = [];
  try {
    for (const item of source) {
      pending.push(fn(item));
      if (pending.length >= concurrency) yield await pending.shift()!;
    }
    while (pending.length > 0) yield await pending.shift()!;
  } finally {
    // Don't leave unhandled rejections behind if the consumer stops early.
    for (const promise of pending) promise.catch(() => {});
  }
}
