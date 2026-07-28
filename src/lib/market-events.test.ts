import { describe, expect, it } from "vitest";
import { getMarketEventsBetween, getUpcomingMarketEvents } from "./market-events";

describe("market event calendar", () => {
  it("returns upcoming events inside the requested window", () => {
    const events = getUpcomingMarketEvents(20, new Date("2026-07-28T00:00:00Z"));
    expect(events.map((event) => event.id)).toEqual([
      "fomc-2026-07",
      "gdp-2026-q2-advance",
      "nfp-2026-07",
      "cpi-2026-07",
      "ppi-2026-07",
    ]);
  });

  it("finds macro events crossed by an option expiration", () => {
    const events = getMarketEventsBetween("2026-07-28", "2026-08-07");
    expect(events.map((event) => event.name)).toEqual([
      "FOMC 利率决议",
      "美国二季度 GDP 初值",
      "美国非农就业",
    ]);
  });
});
