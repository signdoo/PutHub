import { describe, expect, it } from "vitest";
import { putGreeks } from "./greeks";

describe("putGreeks", () => {
  it("estimates a put delta and finite market Greeks", () => {
    const result = putGreeks(100, 90, 30, 0.35);
    expect(result.delta).toBeLessThan(0);
    expect(result.delta).toBeGreaterThan(-1);
    expect(result.gamma).toBeGreaterThan(0);
    expect(Number.isFinite(result.theta)).toBe(true);
    expect(result.rho).toBeLessThan(0);
  });

  it("returns missing values for invalid inputs", () => {
    expect(putGreeks(0, 90, 30, 0.35).delta).toBeNull();
    expect(putGreeks(100, 90, 30, 0).delta).toBeNull();
  });
});
