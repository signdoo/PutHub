import { beforeEach, describe, expect, it, vi } from "vitest";
import { readPrecomputedSnapshot } from "@/lib/precomputed-store";
import type { PrecomputedSnapshot } from "@/lib/precomputed-snapshot";
import { GET } from "./route";

vi.mock("@/lib/precomputed-store", () => ({
  readPrecomputedSnapshot: vi.fn(),
}));

const snapshot = {
  version: 1,
  generatedAt: new Date().toISOString(),
  expirations: [],
  expirationSource: "cboe",
  candidates: [],
  candidateSource: "cboe",
  quoteTimestamp: "2026-11-11T19:45:00.000Z",
  quotesFromStaleCache: false,
  scannedSymbols: 4,
  scannedSymbolNames: ["SPY"],
  totalSymbols: 4,
  marketEnvironment: {
    snapshots: [{ symbol: "VIX", name: "恐慌指数", price: 16, changePercent: -1, iv30: null, quoteTimestamp: "2026-11-11T19:45:00.000Z" }],
    regime: "risk-on",
    source: "cboe",
    quoteTimestamp: "2026-11-11T19:45:00.000Z",
    notes: ["VIX 偏低，权利金溢价可能有限。"],
    indicators: [],
    events: [],
  },
} satisfies PrecomputedSnapshot;

describe("GET /api/market-environment", () => {
  beforeEach(() => {
    vi.mocked(readPrecomputedSnapshot).mockReset();
    vi.stubEnv("PUTHUB_ALLOW_LIVE_SCAN", "");
  });

  it("returns the stored environment and keeps the provider label", async () => {
    vi.mocked(readPrecomputedSnapshot).mockResolvedValue(snapshot);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET();
    const body = await response.json();
    expect(body.source).toBe("cboe");
    expect(body.regime).toBe("risk-on");
    expect(body.snapshots[0].symbol).toBe("VIX");
    expect(response.headers.get("Vercel-CDN-Cache-Control")).toContain("s-maxage=300");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the fixture environment when nothing has been published", async () => {
    vi.mocked(readPrecomputedSnapshot).mockResolvedValue(null);
    const response = await GET();
    const body = await response.json();
    expect(body.source).toBe("fixture");
    expect(body.notes[0]).toContain("暂时不可用");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
