import { describe, expect, it, vi } from "vitest";
import { runMarketScan } from "./run-market-scan";
import type { PrecomputedSnapshot } from "./precomputed-snapshot";

const snapshot = {
  version: 1,
  candidates: [],
  expirations: [],
  generatedAt: "2026-11-11T20:00:00.000Z",
  scannedSymbols: 0,
  totalSymbols: 0,
  candidateSource: "cboe",
  marketEnvironment: { source: "cboe" },
} as unknown as PrecomputedSnapshot;

describe("runMarketScan", () => {
  it("does not build or write while the cash session is closed", async () => {
    const build = vi.fn();
    const write = vi.fn();
    const result = await runMarketScan({
      now: new Date("2026-11-14T20:00:00Z"),
      build,
      write,
      log: () => undefined,
    });
    expect(result.skipped).toBe(true);
    expect(build).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("publishes during the session and when forced closed", async () => {
    const build = vi.fn(async () => snapshot);
    const write = vi.fn(async () => undefined);
    const open = await runMarketScan({
      now: new Date("2026-11-11T20:00:00Z"),
      build,
      write,
      log: () => undefined,
    });
    expect(open.skipped).toBe(false);
    expect(write).toHaveBeenCalledWith(snapshot);

    const forced = await runMarketScan({
      force: true,
      now: new Date("2026-12-25T20:00:00Z"),
      build,
      write,
      log: () => undefined,
    });
    expect(forced.skipped).toBe(false);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("leaves the previous snapshot in place when the scan fails", async () => {
    const write = vi.fn();
    await expect(runMarketScan({
      force: true,
      now: new Date("2026-11-11T20:00:00Z"),
      build: async () => {
        throw new Error("providers down");
      },
      write,
      log: () => undefined,
    })).rejects.toThrow("providers down");
    expect(write).not.toHaveBeenCalled();
  });
});
