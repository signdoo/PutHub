import "server-only";

type CacheRecord<T> = { savedAt: number; value: T };
type RedisCredentials = { url: string; token: string };

export function redisCredentials(): RedisCredentials | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

export function isCloudflareWorker() {
  return (globalThis.navigator?.userAgent ?? "").includes("Cloudflare-Workers");
}

// Workers and Vercel functions have no durable project directory. Upstash is
// the shared cache. The local file cache is only for `next dev` and a local scan.
export function allowsLocalFileCache() {
  if (isCloudflareWorker()) return false;
  if (process.env.VERCEL) return false;
  return Boolean(process.versions?.node);
}

async function redisCommand<T>(redis: RedisCredentials, command: unknown[], timeoutMs = 5_000): Promise<T> {
  const response = await fetch(redis.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${redis.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Redis ${response.status}`);
  const payload = await response.json() as { result: T };
  return payload.result;
}

const namespaced = (key: string) => `puthub:${key}`;

async function localFileCache() {
  // Loaded only for local Node. Workers and Vercel never reach this import.
  return import("./node-file-cache");
}

async function readFileRecord<T>(key: string): Promise<CacheRecord<T> | null> {
  if (!allowsLocalFileCache()) return null;
  try {
    const { readTextFile } = await localFileCache();
    return JSON.parse(await readTextFile(key)) as CacheRecord<T>;
  } catch {
    return null;
  }
}

async function writeFileRecord(key: string, body: string) {
  const { writeTextFile } = await localFileCache();
  await writeTextFile(key, body);
}

export async function readCache<T>(key: string, maxAgeMs: number): Promise<{ value: T; savedAt: number; stale: boolean } | null> {
  const redis = redisCredentials();
  if (redis) {
    try {
      const raw = await redisCommand<string | null>(redis, ["GET", namespaced(key)]);
      if (!raw) return null;
      const cached = JSON.parse(raw) as CacheRecord<T>;
      return { value: cached.value, savedAt: cached.savedAt, stale: Date.now() - cached.savedAt > maxAgeMs };
    } catch (error) {
      console.warn("Redis cache read failed", { key, error });
    }
  }

  const cached = await readFileRecord<T>(key);
  if (!cached) return null;
  return { value: cached.value, savedAt: cached.savedAt, stale: Date.now() - cached.savedAt > maxAgeMs };
}

export async function writeCache<T>(key: string, value: T) {
  const record: CacheRecord<T> = { savedAt: Date.now(), value };
  const redis = redisCredentials();
  if (redis) {
    try {
      await redisCommand(redis, ["SET", namespaced(key), JSON.stringify(record)]);
      return;
    } catch (error) {
      console.warn("Redis cache write failed", { key, error });
    }
  }

  if (!allowsLocalFileCache()) return;
  try {
    await writeFileRecord(key, JSON.stringify(record));
  } catch (error) {
    console.warn("File cache write failed", { key, error });
  }
}

export async function publishCache<T>(key: string, value: T) {
  const record: CacheRecord<T> = { savedAt: Date.now(), value };
  const body = JSON.stringify(record);
  if (body.length > 8_000_000) {
    throw new Error(`Cache entry ${key} is ${body.length} bytes, above the Upstash REST request limit.`);
  }
  const redis = redisCredentials();
  if (redis) {
    await redisCommand(redis, ["SET", namespaced(key), body], 20_000);
    return "redis" as const;
  }
  if (process.env.CI) {
    throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required to publish the market snapshot.");
  }
  if (!allowsLocalFileCache()) {
    throw new Error("No cache backend is available for the market snapshot.");
  }
  await writeFileRecord(key, body);
  console.warn("Wrote the market snapshot to the local file cache. Set Upstash credentials to publish it for Vercel and Cloudflare.");
  return "file" as const;
}
