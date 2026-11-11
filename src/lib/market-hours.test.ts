import { describe, expect, it } from "vitest";
import { getUsMarketSession, shouldRunScheduledScan } from "./market-hours";

describe("US market hours", () => {
  it("scans during the cash session in both EST and EDT", () => {
    expect(shouldRunScheduledScan(new Date("2026-11-11T20:00:00Z"))).toBe(true);
    expect(getUsMarketSession(new Date("2026-11-11T20:00:00Z"))).toBe("regular");
    expect(shouldRunScheduledScan(new Date("2026-07-15T19:00:00Z"))).toBe(true);
    expect(getUsMarketSession(new Date("2026-07-15T19:00:00Z"))).toBe("regular");
  });

  it("includes a few minutes around the open and close", () => {
    expect(shouldRunScheduledScan(new Date("2026-11-11T14:24:00Z"))).toBe(false);
    expect(shouldRunScheduledScan(new Date("2026-11-11T14:25:00Z"))).toBe(true);
    expect(shouldRunScheduledScan(new Date("2026-11-11T21:19:00Z"))).toBe(true);
    expect(shouldRunScheduledScan(new Date("2026-11-11T21:20:00Z"))).toBe(false);
  });

  it("skips weekends and full-day NYSE holidays", () => {
    expect(shouldRunScheduledScan(new Date("2026-11-14T20:00:00Z"))).toBe(false);
    expect(getUsMarketSession(new Date("2026-11-14T20:00:00Z"))).toBe("closed");
    expect(shouldRunScheduledScan(new Date("2026-12-25T20:00:00Z"))).toBe(false);
    expect(getUsMarketSession(new Date("2026-07-03T18:00:00Z"))).toBe("closed");
  });

  it("names the surrounding sessions without scheduling a scan", () => {
    expect(getUsMarketSession(new Date("2026-11-11T13:00:00Z"))).toBe("pre");
    expect(shouldRunScheduledScan(new Date("2026-11-11T13:00:00Z"))).toBe(false);
    expect(getUsMarketSession(new Date("2026-11-11T21:30:00Z"))).toBe("post");
    expect(shouldRunScheduledScan(new Date("2026-11-11T21:30:00Z"))).toBe(false);
  });
});
