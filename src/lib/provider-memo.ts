type MemoStore = Map<string, Promise<unknown>>;

// Active only inside withProviderMemo. A scan installs one map so SPY, QQQ,
// and IWM are downloaded once and then reused for expirations, the universe
// walk, and the market-environment quotes. The next scan gets a new map.
let activeMemo: MemoStore | null = null;

export async function withProviderMemo<T>(task: () => Promise<T>): Promise<T> {
  const parent = activeMemo;
  activeMemo = new Map();
  try {
    return await task();
  } finally {
    activeMemo = parent;
  }
}

export function memoizeProviderCall<T>(key: string, task: () => Promise<T>): Promise<T> {
  const memo = activeMemo;
  if (!memo) return task();
  const existing = memo.get(key);
  if (existing) return existing as Promise<T>;
  const pending = Promise.resolve().then(task);
  memo.set(key, pending);
  return pending;
}
