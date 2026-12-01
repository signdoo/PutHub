import "server-only";

import { isLegacyProviderRedisKey, SNAPSHOT_REDIS_KEY } from "./legacy-cache";

type CacheRecord<T> = { savedAt: number; value: T };
type RedisCredentials = { url: string; token: string };
type CacheBackend = "redis" | "file";

export type CacheAccessOptions = {
  // "file" never touches Upstash. Raw option chains and other provider
  // payloads use this so a scan cannot GET or SET multi-megabyte values.
  backend?: CacheBackend;
  // Redis SET EX, in seconds. Ignored for file writes and for publishCache.
  ttlSeconds?: number;
};

// Quotes go stale within the session, so an hour is enough for any small
// market key that still lands in Redis. FRED and index-history CSVs move
// daily; a day matches that pace if a caller stores one with an explicit TTL.
// The published snapshot is not in this list: it has no TTL.
export const REDIS_TTL_SECONDS = {
  market: 60 * 60,
  history: 24 * 60 * 60,
} as const;

// writeCache refuses Redis above this size and uses the local file cache.
// Full chains are megabytes. The snapshot goes through publishCache instead,
// which allows the existing 8 MB request ceiling and does not expire.
export const MAX_REDIS_CACHE_BYTES = 32 * 1024;

type RedisSetRecord = {
  key: string;
  payloadBytes: number;
  ttlSeconds: number | null;
};

export type RedisTraffic = {
  commands: number;
  requestBytes: number;
  responseBytes: number;
  setPayloadBytes: number;
  sets: RedisSetRecord[];
};

const encoder = new TextEncoder();

function utf8ByteLength(value: string) {
  return encoder.encode(value).length;
}

function emptyTraffic(): RedisTraffic {
  return { commands: 0, requestBytes: 0, responseBytes: 0, setPayloadBytes: 0, sets: [] };
}

let redisTraffic = emptyTraffic();

export function readRedisTraffic(): RedisTraffic {
  return { ...redisTraffic, sets: redisTraffic.sets.map((entry) => ({ ...entry })) };
}

export function resetRedisTraffic() {
  redisTraffic = emptyTraffic();
}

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

function recordRedisExchange(requestBody: string, responseBody: string, command: unknown[]) {
  redisTraffic.commands += 1;
  redisTraffic.requestBytes += utf8ByteLength(requestBody);
  redisTraffic.responseBytes += utf8ByteLength(responseBody);
  if (command[0] !== "SET" || typeof command[2] !== "string") return;
  const exAt = command.findIndex((part, index) => index >= 3 && part === "EX");
  const ttlRaw = exAt >= 0 ? command[exAt + 1] : null;
  const ttlNumber = typeof ttlRaw === "number" ? ttlRaw : typeof ttlRaw === "string" ? Number(ttlRaw) : null;
  const ttlSeconds = ttlNumber != null && Number.isFinite(ttlNumber) ? ttlNumber : null;
  const payloadBytes = utf8ByteLength(command[2]);
  redisTraffic.setPayloadBytes += payloadBytes;
  redisTraffic.sets.push({ key: String(command[1]), payloadBytes, ttlSeconds });
  console.log(JSON.stringify({
    message: "Redis SET",
    key: String(command[1]),
    payloadBytes,
    requestBytes: utf8ByteLength(requestBody),
    ttlSeconds,
  }));
}

async function redisCommand<T>(redis: RedisCredentials, command: unknown[], timeoutMs = 5_000): Promise<T> {
  const requestBody = JSON.stringify(command);
  const response = await fetch(redis.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${redis.token}`,
      "Content-Type": "application/json",
    },
    body: requestBody,
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const responseBody = await response.text();
  if (!response.ok) throw new Error(`Redis ${response.status}`);
  recordRedisExchange(requestBody, responseBody, command);
  const payload = JSON.parse(responseBody) as { result: T };
  return payload.result;
}

const namespaced = (key: string) => `puthub:${key}`;

// Inclusive byte offset. publishCache writes {"savedAt":<ms>,"value":...} with
// savedAt first, so this head is enough to see whether a scan published a new
// snapshot. GETRANGE transfers these bytes only, not the multi-megabyte value.
export const SNAPSHOT_SAVED_AT_END = 63;

export function parseCacheSavedAt(prefix: string): number | null {
  const match = /^\{"savedAt":(\d{10,16})/.exec(prefix);
  if (!match) return null;
  const savedAt = Number(match[1]);
  return Number.isSafeInteger(savedAt) ? savedAt : null;
}

// null: Upstash is not configured. "": the key is missing. Any other string is
// the head of the stored record.
export async function readCachePrefix(key: string, end = SNAPSHOT_SAVED_AT_END): Promise<string | null> {
  const redis = redisCredentials();
  if (!redis) return null;
  const raw = await redisCommand<unknown>(redis, ["GETRANGE", namespaced(key), 0, end]);
  return typeof raw === "string" ? raw : "";
}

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

export async function readCache<T>(
  key: string,
  maxAgeMs: number,
  options?: CacheAccessOptions,
): Promise<{ value: T; savedAt: number; stale: boolean } | null> {
  if (options?.backend !== "file") {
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
  }

  const cached = await readFileRecord<T>(key);
  if (!cached) return null;
  return { value: cached.value, savedAt: cached.savedAt, stale: Date.now() - cached.savedAt > maxAgeMs };
}

export async function writeCache<T>(key: string, value: T, options?: CacheAccessOptions) {
  const record: CacheRecord<T> = { savedAt: Date.now(), value };
  const body = JSON.stringify(record);
  const bytes = utf8ByteLength(body);
  const redis = options?.backend === "file" ? null : redisCredentials();
  if (redis && bytes > MAX_REDIS_CACHE_BYTES) {
    console.warn("Skipped Redis write for large cache value", { key, bytes });
  } else if (redis) {
    const ttlSeconds = options?.ttlSeconds ?? REDIS_TTL_SECONDS.market;
    try {
      await redisCommand(redis, ["SET", namespaced(key), body, "EX", ttlSeconds]);
      return;
    } catch (error) {
      console.warn("Redis cache write failed", { key, error });
    }
  }

  if (!allowsLocalFileCache()) return;
  try {
    await writeFileRecord(key, body);
  } catch (error) {
    console.warn("File cache write failed", { key, error });
  }
}

export async function publishCache<T>(key: string, value: T) {
  // savedAt stays the first field. Readers GETRANGE that prefix instead of
  // downloading the snapshot on every request. Do not reorder these keys.
  const record: CacheRecord<T> = { savedAt: Date.now(), value };
  const body = JSON.stringify(record);
  const redisKey = namespaced(key);
  const payloadBytes = utf8ByteLength(body);
  const requestBytes = utf8ByteLength(JSON.stringify(["SET", redisKey, body]));
  if (body.length > 8_000_000) {
    throw new Error(`Cache entry ${key} is ${body.length} bytes, above the Upstash REST request limit.`);
  }
  const redis = redisCredentials();
  if (redis) {
    // No EX. A weekend or holiday without scans must leave the previous
    // snapshot in place. Readers already mark it stale; they do not require
    // the key to disappear.
    await redisCommand(redis, ["SET", redisKey, body], 20_000);
    return "redis" as const;
  }
  if (process.env.CI) {
    throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required to publish the market snapshot.");
  }
  if (!allowsLocalFileCache()) {
    throw new Error("No cache backend is available for the market snapshot.");
  }
  // Local scans have no Redis traffic. Log the bytes a SET would have sent
  // so a credential-free run can still be compared with production.
  console.log(JSON.stringify({
    message: "Snapshot publish",
    key: redisKey,
    payloadBytes,
    requestBytes,
    ttlSeconds: null,
    backend: "file",
  }));
  await writeFileRecord(key, body);
  console.warn("Wrote the market snapshot to the local file cache. Set Upstash credentials to publish it for Vercel and Cloudflare.");
  return "file" as const;
}

const SCAN_PAGE = 500;
const DELETE_BATCH = 100;
const MAX_SCAN_PAGES = 100;

// One SCAN of key names, then DEL. Values are never GET, so this does not
// re-download the chains it removes. The snapshot key is excluded even if a
// pattern would otherwise match it.
export async function deleteLegacyProviderKeys(symbols: readonly string[]): Promise<string[]> {
  const redis = redisCredentials();
  if (!redis) return [];
  const doomed = new Set<string>();
  let cursor = "0";
  let finished = false;
  for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
    const result = await redisCommand<[string | number, string[] | null]>(
      redis,
      ["SCAN", cursor, "MATCH", "puthub:*", "COUNT", SCAN_PAGE],
      10_000,
    );
    const next = Array.isArray(result) ? result[0] : "0";
    const batch = Array.isArray(result) && Array.isArray(result[1]) ? result[1] : [];
    for (const key of batch) {
      if (isLegacyProviderRedisKey(key, symbols)) doomed.add(key);
    }
    cursor = String(next);
    if (cursor === "0") {
      finished = true;
      break;
    }
  }
  if (!finished) throw new Error("Redis SCAN did not finish while cleaning legacy provider keys");

  const keys = [...doomed].filter((key) => key !== SNAPSHOT_REDIS_KEY && isLegacyProviderRedisKey(key, symbols));
  for (let index = 0; index < keys.length; index += DELETE_BATCH) {
    const chunk = keys.slice(index, index + DELETE_BATCH);
    if (chunk.length) await redisCommand(redis, ["DEL", ...chunk], 10_000);
  }
  return keys;
}
