import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeCboeChainFetches, getCboeUnderlyingSnapshot } from "./cboe-provider";
import { buildLiveSnapshot } from "./live-market";
import { MARKET_UNIVERSE } from "./market-universe";
import { getYahooExpirations, getYahooUnderlyingSnapshot } from "./yahoo-provider";

afterEach(() => {
  consumeCboeChainFetches();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const contractSuffix = (() => {
  const when = new Date(Date.now() + 40 * 86_400_000);
  const yy = String(when.getUTCFullYear()).slice(2);
  const mm = String(when.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(when.getUTCDate()).padStart(2, "0");
  return `${yy}${mm}${dd}P00400000`;
})();

function occ(root: string) {
  return `${root}${contractSuffix}`;
}

function chain(symbol: string) {
  return {
    timestamp: "2026-11-19 15:00:00",
    data: {
      symbol,
      current_price: 500,
      price_change_percent: 0.4,
      iv30: 16,
      options: [{
        option: occ(symbol),
        bid: 1.2,
        ask: 1.3,
        delta: -0.16,
        open_interest: 2_000,
        volume: 400,
        iv: 0.2,
      }],
    },
  };
}

describe("scan provider cache", () => {
  it("fetches each Cboe symbol once per scan and does not touch Redis", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const cboeSymbols: string[] = [];
    const redisBodies: string[] = [];
    const yahooUrls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("upstash.io")) {
        redisBodies.push(String(init?.body));
        return new Response(JSON.stringify({ result: null }));
      }
      if (href.includes("delayed_quotes/options/")) {
        const symbol = decodeURIComponent(href.split("/").pop()!.replace(/\.json$/, ""));
        cboeSymbols.push(symbol);
        return new Response(JSON.stringify(chain(symbol)));
      }
      if (href.includes("finance.yahoo.com")) {
        yahooUrls.push(href);
        return new Response("no", { status: 404 });
      }
      return new Response("DATE,VALUE\n2026-11-18,1\n2026-11-19,1.1\n");
    }));

    const now = new Date("2026-11-19T15:00:00Z");
    await buildLiveSnapshot(now);
    // The old 52-symbol scan fetched SPY three times and QQQ/IWM twice
    // (expirations, universe, market environment): 57 downloads and 114 Redis
    // GET+SET commands. One scan now downloads each live symbol once.
    expect(cboeSymbols.filter((symbol) => symbol === "SPY")).toHaveLength(1);
    expect(cboeSymbols.filter((symbol) => symbol === "QQQ")).toHaveLength(1);
    expect(cboeSymbols.filter((symbol) => symbol === "IWM")).toHaveLength(1);
    expect(cboeSymbols.filter((symbol) => symbol === "_VIX")).toHaveLength(1);
    expect(new Set(cboeSymbols).size).toBe(cboeSymbols.length);
    expect(cboeSymbols).toHaveLength(MARKET_UNIVERSE.length + 1);
    expect(consumeCboeChainFetches()).toBe(MARKET_UNIVERSE.length + 1);
    expect(redisBodies).toEqual([]);
    expect(yahooUrls).toEqual([]);

    await buildLiveSnapshot(now);
    expect(cboeSymbols).toHaveLength((MARKET_UNIVERSE.length + 1) * 2);
  });

  it("fetches again outside a scan, still without Redis", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    let fetches = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("upstash.io")) return new Response(JSON.stringify({ result: null }));
      fetches += 1;
      return new Response(JSON.stringify(chain("SPY")));
    }));

    await getCboeUnderlyingSnapshot("SPY", { refresh: true });
    await getCboeUnderlyingSnapshot("SPY", { refresh: true });
    expect(fetches).toBe(2);
  });

  it("keeps Yahoo chart and option payloads out of Redis", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const redisBodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("upstash.io")) {
        redisBodies.push(String(init?.body));
        return new Response(JSON.stringify({ result: null }));
      }
      if (href.includes("/chart/")) {
        return new Response(JSON.stringify({
          chart: { result: [{ meta: { regularMarketPrice: 500, previousClose: 490, regularMarketTime: 1_700_000_000 } }] },
        }));
      }
      const expiration = Math.floor(Date.now() / 1000) + 40 * 86_400;
      return new Response(JSON.stringify({
        optionChain: { result: [{ expirationDates: [expiration], quote: { regularMarketPrice: 500 } }] },
      }));
    }));

    await getYahooUnderlyingSnapshot("SPY", { refresh: true });
    await getYahooUnderlyingSnapshot("VIX", { refresh: true });
    const expirations = await getYahooExpirations({ refresh: true });
    expect(expirations.length).toBeGreaterThan(0);
    expect(redisBodies).toEqual([]);
  });
});
