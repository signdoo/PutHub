import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as getCandidates } from "@/app/api/candidates/route";
import { GET as getExpirations } from "@/app/api/expirations/route";
import { GET as getMarket } from "@/app/api/market-environment/route";
import type { OptionCandidate } from "./types";
import type { PrecomputedSnapshot } from "./precomputed-snapshot";
import { SNAPSHOT_REDIS_KEY } from "./legacy-cache";
import { readPrecomputedSnapshot, resetPrecomputedSnapshotCache, SNAPSHOT_MEMORY_FRESH_MS } from "./precomputed-store";
import { readRedisTraffic, resetRedisTraffic, SNAPSHOT_SAVED_AT_END } from "./server-cache";

const candidate = (overrides: Partial<OptionCandidate> = {}): OptionCandidate => ({
  id: "SPY-1",
  symbol: "SPY",
  companyName: "SPDR",
  instrumentType: "etf",
  spotPrice: 500,
  expiration: "2027-12-17",
  dte: 30,
  strike: 480,
  bid: 2,
  ask: 2.1,
  delta: -0.16,
  volume: 1_000,
  openInterest: 5_000,
  ivRank: null,
  impliedVolatility: 0.2,
  historicalVolatility: null,
  gamma: null,
  vega: null,
  theta: null,
  rho: null,
  earningsDate: null,
  quoteTimestamp: "2026-12-01T15:00:00.000Z",
  ...overrides,
});

function snapshot(overrides: Partial<PrecomputedSnapshot> = {}): PrecomputedSnapshot {
  return {
    version: 1,
    generatedAt: "2026-12-01T15:00:00.000Z",
    expirations: [{ date: "2027-12-17", dte: 30, type: "monthly", typeLabel: "M" }],
    expirationSource: "cboe",
    candidates: [
      candidate(),
      candidate({ id: "AAPL-1", symbol: "AAPL", instrumentType: "stock", companyName: "Apple" }),
    ],
    candidateSource: "cboe",
    quoteTimestamp: "2026-12-01T15:00:00.000Z",
    quotesFromStaleCache: false,
    scannedSymbols: 25,
    scannedSymbolNames: ["SPY", "AAPL"],
    totalSymbols: 25,
    marketEnvironment: {
      snapshots: [{ symbol: "VIX", name: "恐慌指数", price: 16, changePercent: -1, iv30: null, quoteTimestamp: "2026-12-01T15:00:00.000Z" }],
      regime: "risk-on",
      source: "cboe",
      quoteTimestamp: "2026-12-01T15:00:00.000Z",
      notes: ["x".repeat(100_000)],
      indicators: [],
      events: [],
    },
    ...overrides,
  };
}

function published(value: PrecomputedSnapshot, savedAt: number) {
  return JSON.stringify({ savedAt, value });
}

function installRedis(initial: string) {
  const stored = { current: initial };
  const commands: unknown[][] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    const command = JSON.parse(String(init?.body)) as unknown[];
    commands.push(command);
    if (command[0] === "GETRANGE") {
      const end = Number(command[3]);
      return new Response(JSON.stringify({ result: stored.current.slice(0, end + 1) }));
    }
    if (command[0] === "GET" && command[1] === SNAPSHOT_REDIS_KEY) {
      return new Response(JSON.stringify({ result: stored.current }));
    }
    return new Response("unexpected", { status: 500 });
  }));
  return { stored, commands };
}

function installEdgeCache() {
  const entries = new Map<string, string>();
  vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (request: Request) => {
        const body = entries.get(request.url);
        return body === undefined ? undefined : new Response(body);
      },
      put: async (request: Request, response: Response) => {
        entries.set(request.url, await response.text());
      },
    }),
  });
  return entries;
}

afterEach(() => {
  resetPrecomputedSnapshotCache();
  resetRedisTraffic();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("readPrecomputedSnapshot", () => {
  it("does not GET the snapshot on a second read inside the fresh window", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const savedAt = 1_800_000_000_000;
    const { commands } = installRedis(published(snapshot(), savedAt));

    const first = await readPrecomputedSnapshot(savedAt);
    expect(first?.candidates).toHaveLength(2);
    expect(commands.map((command) => command[0])).toEqual(["GETRANGE", "GET"]);
    expect(commands[0]).toEqual(["GETRANGE", SNAPSHOT_REDIS_KEY, 0, SNAPSHOT_SAVED_AT_END]);
    expect(readRedisTraffic().responseBytes).toBeGreaterThan(100_000);

    resetRedisTraffic();
    const second = await readPrecomputedSnapshot(savedAt + SNAPSHOT_MEMORY_FRESH_MS - 1);
    expect(second).toBe(first);
    expect(commands).toHaveLength(2);
    expect(readRedisTraffic().commands).toBe(0);
  });

  it("rechecks savedAt with GETRANGE and skips the full value when it is unchanged", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const savedAt = 1_800_000_000_000;
    const { commands } = installRedis(published(snapshot(), savedAt));
    const first = await readPrecomputedSnapshot(savedAt);
    resetRedisTraffic();

    const second = await readPrecomputedSnapshot(savedAt + SNAPSHOT_MEMORY_FRESH_MS);
    expect(second).toBe(first);
    expect(commands.at(-1)).toEqual(["GETRANGE", SNAPSHOT_REDIS_KEY, 0, SNAPSHOT_SAVED_AT_END]);
    expect(commands.filter((command) => command[0] === "GET")).toHaveLength(1);
    expect(readRedisTraffic().commands).toBe(1);
    expect(readRedisTraffic().responseBytes).toBeLessThan(500);
  });

  it("sees a snapshot published after the fresh window", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const savedAt = 1_800_000_000_000;
    const { stored, commands } = installRedis(published(snapshot(), savedAt));
    const t0 = savedAt + 1_000;
    await readPrecomputedSnapshot(t0);
    stored.current = published(snapshot({
      candidates: [candidate({ id: "QQQ-1", symbol: "QQQ" })],
      generatedAt: "2026-12-01T15:10:00.000Z",
    }), savedAt + 60_000);

    const duringWindow = await readPrecomputedSnapshot(t0 + 10_000);
    expect(duringWindow?.candidates[0]?.id).toBe("SPY-1");
    expect(commands.filter((command) => command[0] === "GET")).toHaveLength(1);

    const afterWindow = await readPrecomputedSnapshot(t0 + SNAPSHOT_MEMORY_FRESH_MS);
    expect(afterWindow?.candidates.map((item) => item.id)).toEqual(["QQQ-1"]);
    expect(afterWindow?.generatedAt).toBe("2026-12-01T15:10:00.000Z");
    expect(commands.filter((command) => command[0] === "GET")).toHaveLength(2);
  });

  it("reuses the data-center copy after the isolate forgets the body", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const savedAt = 1_800_000_000_000;
    const entries = installEdgeCache();
    const { commands } = installRedis(published(snapshot(), savedAt));

    const first = await readPrecomputedSnapshot(savedAt);
    expect(entries.size).toBe(1);
    expect(first?.scannedSymbols).toBe(25);
    resetPrecomputedSnapshotCache();
    resetRedisTraffic();

    const second = await readPrecomputedSnapshot(savedAt + SNAPSHOT_MEMORY_FRESH_MS);
    expect(second?.candidates.map((item) => item.id)).toEqual(["SPY-1", "AAPL-1"]);
    expect(commands.filter((command) => command[0] === "GET")).toHaveLength(1);
    expect(commands.at(-1)?.[0]).toBe("GETRANGE");
    expect(readRedisTraffic().responseBytes).toBeLessThan(500);
  });

  it("shares one full GET across concurrent readers", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const { commands } = installRedis(published(snapshot(), 1_800_000_000_000));
    const [left, right] = await Promise.all([
      readPrecomputedSnapshot(1_800_000_000_000),
      readPrecomputedSnapshot(1_800_000_000_000),
    ]);
    expect(left).toBe(right);
    expect(commands.map((command) => command[0])).toEqual(["GETRANGE", "GET"]);
  });

  it("does not GET a missing snapshot", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const { commands } = installRedis("");
    await expect(readPrecomputedSnapshot()).resolves.toBeNull();
    expect(commands.map((command) => command[0])).toEqual(["GETRANGE"]);
  });

  it("falls back to a full GET when the revision check fails", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const commands: unknown[][] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body)) as unknown[];
      commands.push(command);
      if (command[0] === "GETRANGE") return new Response("nope", { status: 500 });
      if (command[0] === "GET") {
        return new Response(JSON.stringify({ result: published(snapshot(), 1_800_000_000_000) }));
      }
      return new Response("unexpected", { status: 500 });
    }));

    const loaded = await readPrecomputedSnapshot(1_800_000_000_000);
    expect(loaded?.candidateSource).toBe("cboe");
    expect(commands.map((command) => command[0])).toEqual(["GETRANGE", "GET"]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("API routes share one snapshot read", () => {
  it("keeps response shapes and does not GET Redis on an identical follow-up", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    vi.stubEnv("PUTHUB_ALLOW_LIVE_SCAN", "");
    const savedAt = 1_800_000_000_000;
    installEdgeCache();
    const { commands } = installRedis(published(snapshot(), savedAt));
    const request = new NextRequest("http://puthub.signdoo.com/api/candidates?expiration=2027-12-17&delta=0.16&assets=etf&liquidity=medium");

    const [candidates, expirations, market] = await Promise.all([
      getCandidates(request),
      getExpirations(),
      getMarket(),
    ]);
    const candidateBody = await candidates.json();
    const expirationBody = await expirations.json();
    const marketBody = await market.json();

    expect(candidateBody.candidates.map((item: OptionCandidate) => item.id)).toEqual(["SPY-1"]);
    expect(candidateBody.source).toBe("cboe");
    expect(candidateBody.scannedSymbols).toBe(25);
    expect(candidateBody.totalSymbols).toBe(25);
    expect(candidates.headers.get("Cache-Control")).toContain("s-maxage=300");
    expect(expirationBody).toMatchObject({
      source: "cboe",
      expirations: [expect.objectContaining({ date: "2027-12-17", type: "monthly", typeLabel: "M" })],
    });
    expect(expirations.headers.get("Cache-Control")).toContain("s-maxage=3600");
    expect(marketBody.source).toBe("cboe");
    expect(marketBody.regime).toBe("risk-on");
    expect(marketBody.snapshots[0].symbol).toBe("VIX");
    expect(Array.isArray(marketBody.events)).toBe(true);
    expect(market.headers.get("Cache-Control")).toContain("s-maxage=300");
    expect(commands.map((command) => command[0])).toEqual(["GETRANGE", "GET"]);

    resetRedisTraffic();
    const again = await getCandidates(request);
    const againBody = await again.json();
    expect(againBody.candidates.map((item: OptionCandidate) => item.id)).toEqual(["SPY-1"]);
    expect(again.headers.get("Vercel-CDN-Cache-Control")).toContain("s-maxage=300");
    expect(readRedisTraffic().commands).toBe(0);

    resetPrecomputedSnapshotCache();
    resetRedisTraffic();
    const cold = await getCandidates(request);
    const coldBody = await cold.json();
    expect(coldBody.candidates.map((item: OptionCandidate) => item.id)).toEqual(["SPY-1"]);
    expect(coldBody.source).toBe("cboe");
    expect(commands.filter((command) => command[0] === "GET")).toHaveLength(1);
    expect(readRedisTraffic().commands).toBe(1);
    expect(readRedisTraffic().responseBytes).toBeLessThan(500);
  });
});
