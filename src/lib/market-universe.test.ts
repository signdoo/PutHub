import { describe, expect, it } from "vitest";
import { MARKET_UNIVERSE } from "./market-universe";

describe("market universe", () => {
  it("excludes removed preset underlyings", () => {
    const symbols = MARKET_UNIVERSE.map((item) => item.symbol);
    expect(symbols).not.toContain("SOXL");
    expect(symbols).not.toContain("SNXX");
  });
});
