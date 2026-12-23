import { describe, expect, it } from "vitest";
import {
  assembleSnapshot,
  candidatesFromSnapshot,
  expirationsFromSnapshot,
  fixtureCandidateResponse,
  keepSnapshotCandidate,
  marketEnvironmentFromSnapshot,
  parseCandidateQuery,
  servedSnapshotIsStale,
  type PrecomputedSnapshot,
} from "./precomputed-snapshot";
import type { CandidateResponse, MarketEnvironmentResponse, OptionCandidate } from "./types";

const candidate = (overrides: Partial<OptionCandidate> = {}): OptionCandidate => ({
  id: "SPY-1",
  symbol: "SPY",
  companyName: "SPDR",
  instrumentType: "etf",
  spotPrice: 500,
  expiration: "2026-11-20",
  dte: 9,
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
  quoteTimestamp: "2026-11-11T19:45:00.000Z",
  ...overrides,
});

const environment: MarketEnvironmentResponse = {
  snapshots: [],
  regime: "neutral",
  source: "cboe",
  quoteTimestamp: "2026-11-11T19:45:00.000Z",
  notes: ["VIX 处于中性区间。"],
  indicators: [],
  events: [],
};

const scan = (candidates: OptionCandidate[]): CandidateResponse => ({
  candidates,
  quoteTimestamp: "2026-11-11T19:45:00.000Z",
  marketSession: "closed",
  delayedByMinutes: 15,
  source: "cboe",
  isStale: false,
  scannedSymbols: 2,
  scannedSymbolNames: ["SPY", "AAPL"],
  totalSymbols: 2,
});

function snapshot(candidates: OptionCandidate[], generatedAt = "2026-11-11T20:00:00.000Z"): PrecomputedSnapshot {
  return assembleSnapshot({
    now: new Date(generatedAt),
    expirations: [
      { date: "2026-11-20", dte: 9, type: "weekly", typeLabel: "W" },
      { date: "2026-11-01", dte: 1, type: "weekly", typeLabel: "W" },
    ],
    expirationSource: "cboe",
    scan: scan(candidates),
    marketEnvironment: environment,
  });
}

describe("precomputed snapshot", () => {
  it("keeps strategy-eligible liquid contracts inside the sell-put delta band", () => {
    const kept = candidate();
    expect(keepSnapshotCandidate(kept)).toBe(true);
    expect(keepSnapshotCandidate(candidate({ id: "far", delta: -0.8 }))).toBe(false);
    expect(keepSnapshotCandidate(candidate({ id: "illiquid", volume: 1, openInterest: 1 }))).toBe(false);
    expect(keepSnapshotCandidate(candidate({ id: "itm", strike: 520, delta: -0.7 }))).toBe(false);
  });

  it("drops contracts that cannot be selected before they are stored", () => {
    const stored = snapshot([
      candidate(),
      candidate({ id: "wing", delta: -0.9, strike: 400 }),
      candidate({ id: "wide", bid: 1, ask: 3 }),
    ]);
    expect(stored.candidates.map((item) => item.id)).toEqual(["SPY-1"]);
    expect(stored.candidateSource).toBe("cboe");
    expect(stored.scannedSymbols).toBe(2);
  });

  it("filters one cached scan by expiration, delta, assets, and liquidity", () => {
    const stored = snapshot([
      candidate({ id: "spy-16", delta: -0.16 }),
      candidate({ id: "spy-30", delta: -0.3, strike: 470 }),
      candidate({ id: "aapl-16", symbol: "AAPL", instrumentType: "stock", delta: -0.16 }),
      candidate({ id: "spy-next", expiration: "2026-12-18", delta: -0.16 }),
      candidate({ id: "qqq-medium", symbol: "QQQ", delta: -0.16, volume: 100, openInterest: 600, bid: 2, ask: 2.3 }),
    ]);
    const query = parseCandidateQuery(new URLSearchParams("expiration=2026-11-20&delta=0.16&assets=etf&liquidity=high"));
    expect(candidatesFromSnapshot(stored, query, new Date("2026-11-11T20:05:00Z")).candidates.map((item) => item.id)).toEqual(["spy-16"]);
    const standard = candidatesFromSnapshot(stored, { ...query, liquidityLevel: "medium" }, new Date("2026-11-11T20:05:00Z"));
    expect(standard.candidates.map((item) => item.id)).toEqual(["spy-16", "qqq-medium"]);
    expect(standard.source).toBe("cboe");
    expect(standard.totalSymbols).toBe(2);
    expect(standard.marketSession).toBe("closed");
  });

  it("refreshes days-to-expiration and drops dates that have passed", () => {
    const stored = snapshot([candidate()]);
    expect(expirationsFromSnapshot(stored, new Date("2026-11-19T12:00:00Z")).map((item) => item.date)).toEqual(["2026-11-20"]);
    const served = candidatesFromSnapshot(stored, parseCandidateQuery(new URLSearchParams("expiration=2026-11-20&delta=0.16")), new Date("2026-11-19T12:00:00Z"));
    expect(served.candidates[0]?.dte).toBeGreaterThan(0);
  });

  it("marks a regular-session snapshot stale only when the scan itself is old", () => {
    const fresh = snapshot([candidate()], "2026-11-11T19:30:00.000Z");
    expect(servedSnapshotIsStale(fresh, new Date("2026-11-11T20:00:00Z"))).toBe(false);
    const old = snapshot([candidate()], "2026-11-11T18:50:00.000Z");
    expect(servedSnapshotIsStale(old, new Date("2026-11-11T20:00:00Z"))).toBe(true);
    const afterClose = assembleSnapshot({
      now: new Date("2026-11-11T21:10:00.000Z"),
      expirations: [{ date: "2026-11-20", dte: 9, type: "weekly", typeLabel: "W" }],
      expirationSource: "cboe",
      scan: { ...scan([candidate()]), quoteTimestamp: "2026-11-11T21:00:00.000Z" },
      marketEnvironment: environment,
    });
    expect(servedSnapshotIsStale(afterClose, new Date("2026-11-11T21:30:00.000Z"))).toBe(false);
  });

  it("refreshes the event calendar when a stored environment is served", () => {
    const stored = snapshot([candidate()]);
    stored.marketEnvironment = {
      ...environment,
      events: [{ id: "old", date: "2020-01-01", timeEt: "08:30", name: "old", category: "gdp", impact: "high", description: "old" }],
    };
    const served = marketEnvironmentFromSnapshot(stored, new Date("2026-11-11T20:00:00Z"));
    expect(served.events.some((event) => event.id === "old")).toBe(false);
    expect(served.source).toBe("cboe");
  });

  it("falls back to fixtures for an empty cache", () => {
    const response = fixtureCandidateResponse(parseCandidateQuery(new URLSearchParams("expiration=2025-06-21&delta=0.16&assets=all&liquidity=medium")));
    expect(response.source).toBe("fixture");
    expect(response.candidates.length).toBeGreaterThan(0);
    expect(response.isStale).toBe(true);
  });
});
