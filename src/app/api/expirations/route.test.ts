import { beforeEach, describe, expect, it, vi } from "vitest";
import { readPrecomputedSnapshot } from "@/lib/precomputed-store";
import type { PrecomputedSnapshot } from "@/lib/precomputed-snapshot";
import { GET } from "./route";

vi.mock("@/lib/precomputed-store", () => ({
  readPrecomputedSnapshot: vi.fn(),
}));

describe("GET /api/expirations", () => {
  beforeEach(() => {
    vi.mocked(readPrecomputedSnapshot).mockReset();
    vi.stubEnv("PUTHUB_ALLOW_LIVE_SCAN", "");
  });

  it("reads expirations from the snapshot", async () => {
    const expirationDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    vi.mocked(readPrecomputedSnapshot).mockResolvedValue({
      version: 1,
      generatedAt: new Date().toISOString(),
      expirations: [{ date: expirationDate, dte: 30, type: "monthly", typeLabel: "M" }],
      expirationSource: "yahoo",
      candidates: [],
      candidateSource: "yahoo",
      quoteTimestamp: new Date().toISOString(),
      quotesFromStaleCache: false,
      scannedSymbols: 1,
      scannedSymbolNames: ["SPY"],
      totalSymbols: 1,
      marketEnvironment: {
        snapshots: [],
        regime: "neutral",
        source: "yahoo",
        quoteTimestamp: new Date().toISOString(),
        notes: [],
        indicators: [],
        events: [],
      },
    } satisfies PrecomputedSnapshot);
    const response = await GET();
    const body = await response.json();
    expect(body.source).toBe("yahoo");
    expect(body.expirations[0].date).toBe(expirationDate);
    expect(response.headers.get("CDN-Cache-Control")).toContain("s-maxage=3600");
  });

  it("returns fixture expirations without calling providers when the cache is empty", async () => {
    vi.mocked(readPrecomputedSnapshot).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET();
    const body = await response.json();
    expect(body.source).toBe("fixture");
    expect(body.expirations.length).toBeGreaterThan(0);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
