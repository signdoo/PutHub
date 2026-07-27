import "server-only";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const cacheDir = path.join(process.cwd(), ".cache", "market-data");

export async function readCache<T>(key: string, maxAgeMs: number): Promise<{ value: T; stale: boolean } | null> {
  try {
    const raw = JSON.parse(await readFile(path.join(cacheDir, `${key}.json`), "utf8")) as { savedAt: number; value: T };
    return { value: raw.value, stale: Date.now() - raw.savedAt > maxAgeMs };
  } catch {
    return null;
  }
}

export async function writeCache<T>(key: string, value: T) {
  await mkdir(cacheDir, { recursive: true });
  await writeFile(path.join(cacheDir, `${key}.json`), JSON.stringify({ savedAt: Date.now(), value }), "utf8");
}
