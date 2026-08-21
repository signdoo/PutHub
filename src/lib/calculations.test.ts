import { describe, expect, it } from "vitest";
import {
  annualizedReturn,
  breakeven,
  closestDeltaPerSymbol,
  collateral,
  crossesEarnings,
  downsideBuffer,
  enrichCandidates,
  filterLiquidCandidates,
  meetsStrategyRequirement,
  meetsTargetDelta,
  relativeSpread,
  selectCandidatesForQuery,
  targetDeltaRange,
} from "./calculations";
import type { OptionCandidate } from "./types";

const candidate = (overrides: Partial<OptionCandidate> = {}): OptionCandidate => ({
  id: "TEST-1",
  symbol: "TEST",
  companyName: "Test",
  instrumentType: "stock",
  spotPrice: 100,
  expiration: "2025-06-21",
  dte: 23,
  strike: 90,
  bid: 1.8,
  ask: 1.9,
  delta: -0.16,
  volume: 1_000,
  openInterest: 5_000,
  ivRank: 50,
  impliedVolatility: 0.4,
  historicalVolatility: 0.3,
  gamma: null,
  vega: null,
  theta: null,
  rho: null,
  earningsDate: null,
  quoteTimestamp: "2025-05-29T12:00:00Z",
  ...overrides,
});

describe("financial calculations", () => {
  it("calculates breakeven and collateral", () => {
    expect(breakeven(90, 1.8)).toBe(88.2);
    expect(collateral(90, 1.8)).toBe(8820);
  });

  it("calculates downside buffer and annualized return", () => {
    expect(downsideBuffer(100, 90, 1.8)).toBeCloseTo(0.118);
    expect(annualizedReturn(90, 1.8, 23)).toBeCloseTo(0.3238, 3);
  });

  it("returns zero for invalid DTE or capital", () => {
    expect(annualizedReturn(90, 1.8, 0)).toBe(0);
    expect(annualizedReturn(1, 1, 23)).toBe(0);
  });

  it("calculates relative spread safely", () => {
    expect(relativeSpread(1.8, 1.9)).toBeCloseTo(0.054, 2);
    expect(relativeSpread(0, 0)).toBe(Number.POSITIVE_INFINITY);
  });

  it("identifies earnings before expiration", () => {
    expect(crossesEarnings("2025-06-10", "2025-06-21")).toBe(true);
    expect(crossesEarnings("2025-06-25", "2025-06-21")).toBe(false);
    expect(crossesEarnings(null, "2025-06-21")).toBe(false);
  });
});

describe("candidate selection", () => {
  it("selects the closest absolute delta for each symbol", () => {
    const values = [candidate({ id: "a", delta: -0.13 }), candidate({ id: "b", delta: -0.161 })];
    expect(closestDeltaPerSymbol(values, 0.16)[0].id).toBe("b");
  });

  it("breaks delta ties with tighter spread, then OI", () => {
    const values = [
      candidate({ id: "wide", delta: -0.15, bid: 1.6, ask: 2 }),
      candidate({ id: "tight", delta: -0.17, bid: 1.8, ask: 1.9 }),
    ];
    expect(closestDeltaPerSymbol(values, 0.16)[0].id).toBe("tight");
  });

  it("filters zero bids, wide spreads and illiquid contracts", () => {
    const values = [
      candidate({ id: "valid" }),
      candidate({ id: "zero", bid: 0 }),
      candidate({ id: "wide", bid: 1, ask: 2 }),
      candidate({ id: "thin", volume: 1, openInterest: 10 }),
    ];
    expect(filterLiquidCandidates(values, "medium").map((item) => item.id)).toEqual(["valid"]);
  });

  it("accepts established open interest even when today's volume is low", () => {
    const values = [
      candidate({ id: "oi", volume: 0, openInterest: 2_500 }),
      candidate({ id: "volume", volume: 600, openInterest: 0 }),
      candidate({ id: "neither", volume: 10, openInterest: 100 }),
      candidate({ id: "missing-delta", delta: 0 }),
    ];
    expect(filterLiquidCandidates(values, "medium").map((item) => item.id)).toEqual(["oi", "volume"]);
    expect(filterLiquidCandidates(values, "high").map((item) => item.id)).toEqual(["oi", "volume"]);
  });

  it("enforces the target delta range without falling back to a distant contract", () => {
    expect(targetDeltaRange(0.16)).toEqual({ min: 0.11, max: 0.21 });
    expect(meetsTargetDelta(candidate({ delta: -0.11 }), 0.16)).toBe(true);
    expect(meetsTargetDelta(candidate({ delta: -0.21 }), 0.16)).toBe(true);
    expect(meetsTargetDelta(candidate({ delta: -0.22 }), 0.16)).toBe(false);

    const query = {
      expiration: "2026-09-18",
      targetDelta: 0.16,
      instrumentTypes: ["stock"] as ("stock" | "etf")[],
      liquidityLevel: "medium" as const,
    };
    expect(selectCandidatesForQuery([
      candidate({ id: "far", expiration: "2026-09-18", delta: -0.97 }),
    ], query)).toEqual([]);
  });

  it("excludes in-the-money and negative-buffer contracts from the strategy", () => {
    expect(meetsStrategyRequirement(candidate())).toBe(true);
    expect(meetsStrategyRequirement(candidate({ strike: 105, bid: 2 }))).toBe(false);

    const query = {
      expiration: "2026-09-18",
      targetDelta: 0.16,
      instrumentTypes: ["stock"] as ("stock" | "etf")[],
      liquidityLevel: "medium" as const,
    };
    expect(selectCandidatesForQuery([
      candidate({ id: "itm", expiration: "2026-09-18", strike: 105, bid: 2, ask: 2.1 }),
    ], query)).toEqual([]);
  });

  it("scopes and selects independently across expirations, assets, delta and liquidity", () => {
    const values = [
      candidate({ id: "sep-stock-12", symbol: "AAA", expiration: "2026-09-18", delta: -0.12, volume: 0, openInterest: 3_000 }),
      candidate({ id: "sep-stock-20", symbol: "AAA", expiration: "2026-09-18", delta: -0.20, volume: 100, openInterest: 700 }),
      candidate({ id: "sep-etf-20", symbol: "SPY", instrumentType: "etf", expiration: "2026-09-18", delta: -0.20, volume: 2_000, openInterest: 20_000 }),
      candidate({ id: "oct-stock-20", symbol: "AAA", expiration: "2026-10-16", delta: -0.20, volume: 2_000, openInterest: 20_000 }),
    ];
    const base = {
      expiration: "2026-09-18",
      targetDelta: 0.2,
      instrumentTypes: ["stock", "etf"] as ("stock" | "etf")[],
      liquidityLevel: "medium" as const,
    };

    expect(selectCandidatesForQuery(values, base).map((item) => item.id).sort()).toEqual(["sep-etf-20", "sep-stock-20"]);
    expect(selectCandidatesForQuery(values, { ...base, targetDelta: 0.12 }).find((item) => item.symbol === "AAA")?.id).toBe("sep-stock-12");
    expect(selectCandidatesForQuery(values, { ...base, instrumentTypes: ["stock"] }).map((item) => item.id)).toEqual(["sep-stock-20"]);
    expect(selectCandidatesForQuery(values, { ...base, liquidityLevel: "high" }).map((item) => item.id)).toEqual(["sep-etf-20"]);
    expect(selectCandidatesForQuery(values, { ...base, expiration: "2026-10-16" }).map((item) => item.id)).toEqual(["oct-stock-20"]);
  });

  it("produces bounded transparent scores with missing optional fields", () => {
    const enriched = enrichCandidates([
      candidate({ id: "a", symbol: "A", impliedVolatility: null, historicalVolatility: null }),
      candidate({ id: "b", symbol: "B", bid: 2.4, ask: 2.5, instrumentType: "etf" }),
    ]);
    expect(enriched[0].ivHvRatio).toBeNull();
    enriched.forEach((item) => {
      expect(item.score.total).toBeGreaterThanOrEqual(0);
      expect(item.score.total).toBeLessThanOrEqual(100);
    });
  });
});
