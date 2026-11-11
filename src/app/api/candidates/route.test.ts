import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readPrecomputedSnapshot } from "@/lib/precomputed-store";
import type { PrecomputedSnapshot } from "@/lib/precomputed-snapshot";
import type { OptionCandidate } from "@/lib/types";
import { GET } from "./route";

vi.mock("@/lib/precomputed-store", () => ({
  readPrecomputedSnapshot: vi.fn(),
}));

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

const snapshot: PrecomputedSnapshot = {
  version: 1,
  generatedAt: new Date().toISOString(),
  expirations: [{ date: "2026-11-20", dte: 9, type: "weekly", typeLabel: "W" }],
  expirationSource: "cboe",
  candidates: [candidate(), candidate({ id: "AAPL-1", symbol: "AAPL", instrumentType: "stock" })],
  candidateSource: "cboe",
  quoteTimestamp: "2026-11-11T19:45:00.000Z",
  quotesFromStaleCache: false,
  scannedSymbols: 40,
  scannedSymbolNames: ["SPY", "AAPL"],
  totalSymbols: 48,
  marketEnvironment: {
    snapshots: [],
    regime: "neutral",
    source: "cboe",
    quoteTimestamp: "2026-11-11T19:45:00.000Z",
    notes: [],
    indicators: [],
    events: [],
  },
};

describe("GET /api/candidates", () => {
  beforeEach(() => {
    vi.mocked(readPrecomputedSnapshot).mockReset();
    vi.stubEnv("PUTHUB_ALLOW_LIVE_SCAN", "");
  });

  it("filters the stored scan and does not call a market provider", async () => {
    vi.mocked(readPrecomputedSnapshot).mockResolvedValue(snapshot);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(new NextRequest("http://localhost/api/candidates?expiration=2026-11-20&delta=0.16&assets=etf&liquidity=medium"));
    const body = await response.json();
    expect(body.candidates.map((item: OptionCandidate) => item.id)).toEqual(["SPY-1"]);
    expect(body.source).toBe("cboe");
    expect(body.scannedSymbols).toBe(40);
    expect(response.headers.get("Cache-Control")).toContain("s-maxage=300");
    expect(response.headers.get("Vercel-CDN-Cache-Control")).toContain("s-maxage=300");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns fixtures instead of scanning when the cache is empty", async () => {
    vi.mocked(readPrecomputedSnapshot).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(new NextRequest("http://localhost/api/candidates?expiration=2025-06-21&delta=0.16&assets=all&liquidity=medium"));
    const body = await response.json();
    expect(body.source).toBe("fixture");
    expect(body.candidates.length).toBeGreaterThan(0);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
