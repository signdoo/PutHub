import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

function cacheFile(key: string) {
  return path.join(process.cwd(), ".cache", "market-data", `${key}.json`);
}

export async function readTextFile(key: string) {
  return readFile(cacheFile(key), "utf8");
}

export async function writeTextFile(key: string, body: string) {
  const file = cacheFile(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body, "utf8");
}
