import { describe, expect, it } from "vitest";
import { MARKET_UNIVERSE, RETIRED_UNIVERSE_SYMBOLS, redisCleanupSymbols } from "./market-universe";

const LIVE_SYMBOLS = [
  "SPY", "QQQ", "IWM", "DIA", "SMH", "GLD", "TLT", "IBIT",
  "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD",
  "AVGO", "NFLX", "JPM", "COST", "WMT", "KO", "PLTR", "MU", "SPCX",
];

describe("market universe", () => {
  it("scans the 25 approved underlyings and nothing else", () => {
    expect(MARKET_UNIVERSE.map((item) => item.symbol)).toEqual(LIVE_SYMBOLS);
    expect(MARKET_UNIVERSE.filter((item) => item.type === "etf").map((item) => item.symbol)).toEqual([
      "SPY", "QQQ", "IWM", "DIA", "SMH", "GLD", "TLT", "IBIT",
    ]);
    expect(MARKET_UNIVERSE.find((item) => item.symbol === "SPCX")).toEqual({
      symbol: "SPCX",
      name: "SpaceX",
      type: "stock",
    });
  });

  it("keeps retired tickers only for Redis cleanup", () => {
    const live = new Set(LIVE_SYMBOLS);
    for (const symbol of RETIRED_UNIVERSE_SYMBOLS) expect(live.has(symbol)).toBe(false);
    expect(RETIRED_UNIVERSE_SYMBOLS).toContain("SOXL");
    expect(RETIRED_UNIVERSE_SYMBOLS).toContain("F");
    expect(redisCleanupSymbols()).toEqual([...LIVE_SYMBOLS, ...RETIRED_UNIVERSE_SYMBOLS]);
  });
});
