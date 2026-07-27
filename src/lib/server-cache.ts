import "server-only";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const cacheDir = path.join(process.cwd(), ".cache", "market-data");
const redisUrl = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
const isVercel = Boolean(process.env.VERCEL);

type CacheRecord<T> = { savedAt: number; value: T };

async function redisCommand<T>(command: unknown[]): Promise<T> {
  if (!redisUrl || !redisToken) throw new Error("Redis is not configured");
  const response = await fetch(redisUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${redisToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(5_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Redis ${response.status}`);
  const payload = await response.json() as { result: T };
  return payload.result;
}

export async function readCache<T>(key: string, maxAgeMs: number): Promise<{ value: T; stale: boolean } | null> {
  if (redisUrl && redisToken) {
    try {
      const raw = await redisCommand<string | null>(["GET", `puthub:${key}`]);
      if (!raw) return null;
      const cached = JSON.parse(raw) as CacheRecord<T>;
      return { value: cached.value, stale: Date.now() - cached.savedAt > maxAgeMs };
    } catch (error) {
      console.warn("Redis cache read failed", { key, error });
    }
  }

  if (isVercel) return null;

  try {
    const raw = JSON.parse(await readFile(path.join(cacheDir, `${key}.json`), "utf8")) as CacheRecord<T>;
    return { value: raw.value, stale: Date.now() - raw.savedAt > maxAgeMs };
  } catch {
    return null;
  }
}

export async function writeCache<T>(key: string, value: T) {
  const record: CacheRecord<T> = { savedAt: Date.now(), value };

  if (redisUrl && redisToken) {
    try {
      await redisCommand(["SET", `puthub:${key}`, JSON.stringify(record)]);
      return;
    } catch (error) {
      console.warn("Redis cache write failed", { key, error });
    }
  }

  // Vercel Functions have a read-only project filesystem. Cache failures must
  // never turn a successful market-data request into a provider failure.
  if (isVercel) return;

  try {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(path.join(cacheDir, `${key}.json`), JSON.stringify(record), "utf8");
  } catch (error) {
    console.warn("File cache write failed", { key, error });
  }
}
