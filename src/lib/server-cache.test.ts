import { afterEach, describe, expect, it, vi } from "vitest";
import { SNAPSHOT_REDIS_KEY } from "./legacy-cache";
import {
  allowsLocalFileCache,
  deleteLegacyProviderKeys,
  MAX_REDIS_CACHE_BYTES,
  parseCacheSavedAt,
  publishCache,
  readCache,
  readRedisTraffic,
  REDIS_TTL_SECONDS,
  resetRedisTraffic,
  SNAPSHOT_SAVED_AT_END,
  writeCache,
} from "./server-cache";

afterEach(() => {
  resetRedisTraffic();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("server cache", () => {
  it("reads and writes Upstash REST without a filesystem", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body)) as string[];
      if (command[0] === "GET") {
        return new Response(JSON.stringify({ result: JSON.stringify({ savedAt: Date.now(), value: { ok: true } }) }));
      }
      return new Response(JSON.stringify({ result: "OK" }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await writeCache("sample", { ok: true });
    const cached = await readCache<{ ok: boolean }>("sample", 1_000);
    expect(cached?.value).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("https://example.upstash.io", expect.objectContaining({
      method: "POST",
      body: JSON.stringify(["GET", "puthub:sample"]),
    }));
    const writeCall = fetchMock.mock.calls.find((call) => String(call[1]?.body).includes("\"SET\""));
    const command = JSON.parse(String(writeCall?.[1]?.body)) as unknown[];
    expect(command.slice(0, 2)).toEqual(["SET", "puthub:sample"]);
    expect(command[3]).toBe("EX");
    expect(command[4]).toBe(REDIS_TTL_SECONDS.market);
    expect(readRedisTraffic().sets[0]).toMatchObject({
      key: "puthub:sample",
      ttlSeconds: REDIS_TTL_SECONDS.market,
    });
  });

  it("stores slow history series for a day when a caller asks for that TTL", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ result: "OK" })));
    vi.stubGlobal("fetch", fetchMock);

    await writeCache("fred-SP500", "DATE,VALUE\n2026-11-19,1\n", { ttlSeconds: REDIS_TTL_SECONDS.history });
    const command = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as unknown[];
    expect(command[3]).toBe("EX");
    expect(command[4]).toBe(24 * 60 * 60);
  });

  it("publishes the snapshot with no TTL and records the SET size", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ result: "OK" })));
    vi.stubGlobal("fetch", fetchMock);

    await publishCache("precomputed-snapshot-v1", { version: 1, note: "快照" });
    const requestBody = String(fetchMock.mock.calls[0]?.[1]?.body);
    const command = JSON.parse(requestBody) as unknown[];
    expect(command).toHaveLength(3);
    expect(command[0]).toBe("SET");
    expect(command[1]).toBe(SNAPSHOT_REDIS_KEY);
    expect(String(command[2])).toContain("快照");
    expect(String(command[2]).startsWith('{"savedAt":')).toBe(true);
    expect(parseCacheSavedAt(String(command[2]).slice(0, SNAPSHOT_SAVED_AT_END + 1))).toEqual(expect.any(Number));
    const traffic = readRedisTraffic();
    expect(traffic.commands).toBe(1);
    expect(traffic.sets).toEqual([{
      key: SNAPSHOT_REDIS_KEY,
      payloadBytes: new TextEncoder().encode(String(command[2])).length,
      ttlSeconds: null,
    }]);
    expect(traffic.requestBytes).toBe(new TextEncoder().encode(requestBody).length);
    expect(traffic.sets[0]?.payloadBytes).toBeGreaterThan(String(command[2]).length);
  });

  it("keeps raw provider payloads off Redis even when Upstash is configured", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await writeCache("cboe-SPY", { chain: true }, { backend: "file" });
    expect(await readCache<{ chain: boolean }>("cboe-SPY", 60_000, { backend: "file" })).toMatchObject({
      value: { chain: true },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to put an oversized value in Redis and keeps it in the local file", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const value = "x".repeat(MAX_REDIS_CACHE_BYTES);
    await writeCache("huge-chain", value);
    expect(fetchMock).not.toHaveBeenCalled();
    const cached = await readCache<string>("huge-chain", 60_000, { backend: "file" });
    expect(cached?.value.length).toBe(MAX_REDIS_CACHE_BYTES);
  });

  it("deletes leftover provider keys and never the snapshot", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const store = new Map<string, string>([
      ["puthub:cboe-SPY", "chain"],
      ["puthub:cboe-history-VIX", "csv"],
      ["puthub:cboe-_VIX", "chain"],
      ["puthub:yahoo-chart-SPY", "chart"],
      ["puthub:fred-SP500", "csv"],
      ["puthub:SPY-2026-12-18", "expiration-chain"],
      ["puthub:SPY-expirations", "list"],
      ["puthub:F-2026-12-18", "ford"],
      [SNAPSHOT_REDIS_KEY, "snapshot"],
      ["puthub:keep-me", "small"],
    ]);
    let scanPages = 0;
    const commands: unknown[][] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body)) as unknown[];
      commands.push(command);
      if (command[0] === "SCAN") {
        scanPages += 1;
        const keys = [...store.keys()];
        const midpoint = Math.ceil(keys.length / 2);
        if (scanPages === 1) return new Response(JSON.stringify({ result: ["17", keys.slice(0, midpoint)] }));
        return new Response(JSON.stringify({ result: ["0", keys.slice(midpoint)] }));
      }
      if (command[0] === "DEL") {
        for (const key of command.slice(1)) store.delete(String(key));
        return new Response(JSON.stringify({ result: command.length - 1 }));
      }
      return new Response("unexpected", { status: 500 });
    }));

    const deleted = await deleteLegacyProviderKeys(["SPY", "F", "precomputed"]);
    expect(deleted).toEqual([
      "puthub:cboe-SPY",
      "puthub:cboe-history-VIX",
      "puthub:cboe-_VIX",
      "puthub:yahoo-chart-SPY",
      "puthub:fred-SP500",
      "puthub:SPY-2026-12-18",
      "puthub:SPY-expirations",
      "puthub:F-2026-12-18",
    ]);
    expect(store.has(SNAPSHOT_REDIS_KEY)).toBe(true);
    expect(store.get(SNAPSHOT_REDIS_KEY)).toBe("snapshot");
    expect(store.has("puthub:keep-me")).toBe(true);
    expect(commands.every((command) => command[0] === "SCAN" || command[0] === "DEL")).toBe(true);
    expect(commands.some((command) => command[0] === "GET")).toBe(false);
    expect(commands.filter((command) => command[0] === "SCAN")).toHaveLength(2);
  });

  it("uses the local file cache only on Node outside Vercel and Workers", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    expect(allowsLocalFileCache()).toBe(true);
    await writeCache("file-sample", { ok: true });
    const cached = await readCache<{ ok: boolean }>("file-sample", 60_000);
    expect(cached?.value).toEqual({ ok: true });
  });

  it("does not touch the filesystem or the network on Workers when Redis is unset", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(allowsLocalFileCache()).toBe(false);
    await writeCache("worker-sample", { ok: true });
    expect(await readCache("worker-sample", 60_000)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to publish from CI without Upstash credentials", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubEnv("CI", "true");
    await expect(publishCache("snapshot", { version: 1 })).rejects.toThrow(/UPSTASH_REDIS_REST_URL/);
  });
});
