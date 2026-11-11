import "server-only";
import { publishCache, readCache } from "./server-cache";
import { isPrecomputedSnapshot, PRECOMPUTED_SNAPSHOT_KEY, type PrecomputedSnapshot } from "./precomputed-snapshot";

const MAX_AGE_MS = 14 * 24 * 60 * 60_000;

export async function readPrecomputedSnapshot(): Promise<PrecomputedSnapshot | null> {
  const cached = await readCache<unknown>(PRECOMPUTED_SNAPSHOT_KEY, MAX_AGE_MS);
  return cached && isPrecomputedSnapshot(cached.value) ? cached.value : null;
}

export async function writePrecomputedSnapshot(snapshot: PrecomputedSnapshot) {
  return publishCache(PRECOMPUTED_SNAPSHOT_KEY, snapshot);
}
