import "server-only";
import { SNAPSHOT_REDIS_KEY } from "./legacy-cache";
import { isPrecomputedSnapshot, PRECOMPUTED_SNAPSHOT_KEY, type PrecomputedSnapshot } from "./precomputed-snapshot";
import {
  isCloudflareWorker,
  parseCacheSavedAt,
  publishCache,
  readCache,
  readCachePrefix,
  redisCredentials,
} from "./server-cache";

const MAX_AGE_MS = 14 * 24 * 60 * 60_000;

// A scan publishes about every 10 minutes. The dashboard polls every 5.
// This only collapses bursts in one isolate (a page calling several routes).
// After it expires, the next read checks savedAt and can see a new snapshot.
export const SNAPSHOT_MEMORY_FRESH_MS = 30_000;

const EDGE_CACHE_NAME = "puthub-snapshot";
const EDGE_CACHE_SECONDS = 24 * 60 * 60;

type HotSnapshot = {
  savedAt: number;
  snapshot: PrecomputedSnapshot;
  checkedAt: number;
};

let hot: HotSnapshot | null = null;
let inflight: Promise<PrecomputedSnapshot | null> | null = null;

export function resetPrecomputedSnapshotCache() {
  hot = null;
  inflight = null;
}

export async function readPrecomputedSnapshot(now = Date.now()): Promise<PrecomputedSnapshot | null> {
  if (hot && now - hot.checkedAt < SNAPSHOT_MEMORY_FRESH_MS) return hot.snapshot;
  if (!inflight) {
    const current: { promise: Promise<PrecomputedSnapshot | null> | null } = { promise: null };
    current.promise = loadSnapshot(now).finally(() => {
      if (inflight === current.promise) inflight = null;
    });
    inflight = current.promise;
  }
  return inflight;
}

export async function writePrecomputedSnapshot(snapshot: PrecomputedSnapshot) {
  return publishCache(PRECOMPUTED_SNAPSHOT_KEY, snapshot);
}

function snapshotCacheRequest(savedAt: number) {
  return new Request(`https://puthub.signdoo.com/__puthub/snapshot/${savedAt}`);
}

async function openEdgeCache() {
  if (!isCloudflareWorker()) return null;
  try {
    if (typeof caches === "undefined" || typeof caches.open !== "function") return null;
    return await caches.open(EDGE_CACHE_NAME);
  } catch (error) {
    console.warn("Snapshot edge cache is unavailable", error);
    return null;
  }
}

async function readEdgeSnapshot(savedAt: number): Promise<PrecomputedSnapshot | null> {
  try {
    const cache = await openEdgeCache();
    if (!cache) return null;
    const hit = await cache.match(snapshotCacheRequest(savedAt));
    if (!hit) return null;
    const parsed: unknown = JSON.parse(await hit.text());
    return isPrecomputedSnapshot(parsed) ? parsed : null;
  } catch (error) {
    console.warn("Snapshot edge cache read failed", error);
    return null;
  }
}

async function writeEdgeSnapshot(savedAt: number, snapshot: PrecomputedSnapshot) {
  try {
    const cache = await openEdgeCache();
    if (!cache) return;
    await cache.put(
      snapshotCacheRequest(savedAt),
      new Response(JSON.stringify(snapshot), {
        headers: {
          "Cache-Control": `public, max-age=${EDGE_CACHE_SECONDS}`,
          "Content-Type": "application/json",
        },
      }),
    );
  } catch (error) {
    console.warn("Snapshot edge cache write failed", error);
  }
}

function remember(savedAt: number, snapshot: PrecomputedSnapshot, now: number) {
  hot = { savedAt, snapshot, checkedAt: now };
  return snapshot;
}

async function readFullSnapshot(now: number): Promise<PrecomputedSnapshot | null> {
  const cached = await readCache<unknown>(PRECOMPUTED_SNAPSHOT_KEY, MAX_AGE_MS);
  if (!cached || !isPrecomputedSnapshot(cached.value)) return null;
  if (redisCredentials()) {
    console.log(JSON.stringify({
      message: "Snapshot Redis GET",
      key: SNAPSHOT_REDIS_KEY,
      savedAt: cached.savedAt,
      candidates: cached.value.candidates.length,
    }));
  }
  await writeEdgeSnapshot(cached.savedAt, cached.value);
  return remember(cached.savedAt, cached.value, now);
}

async function loadSnapshot(now: number): Promise<PrecomputedSnapshot | null> {
  let prefix: string | null;
  try {
    prefix = await readCachePrefix(PRECOMPUTED_SNAPSHOT_KEY);
  } catch (error) {
    console.warn("Snapshot revision check failed", error);
    return readFullSnapshot(now);
  }

  // null means Upstash is not configured (local file cache). "" means the
  // key is absent, which is not a reason to download a value.
  if (prefix == null) return readFullSnapshot(now);
  if (prefix === "") return null;

  const savedAt = parseCacheSavedAt(prefix);
  if (savedAt == null) return readFullSnapshot(now);

  if (hot && hot.savedAt === savedAt) {
    hot = { ...hot, checkedAt: now };
    return hot.snapshot;
  }

  const edged = await readEdgeSnapshot(savedAt);
  if (edged) return remember(savedAt, edged, now);
  return readFullSnapshot(now);
}
