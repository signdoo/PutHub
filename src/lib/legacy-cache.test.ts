import { describe, expect, it } from "vitest";
import { isLegacyProviderRedisKey, SNAPSHOT_REDIS_KEY } from "./legacy-cache";
import { PRECOMPUTED_SNAPSHOT_KEY } from "./precomputed-snapshot";

const symbols = ["SPY", "QQQ", "IWM", "F"];

describe("legacy provider keys", () => {
  it("names the snapshot key the site reads", () => {
    expect(SNAPSHOT_REDIS_KEY).toBe(`puthub:${PRECOMPUTED_SNAPSHOT_KEY}`);
  });

  it("selects full chains, Yahoo payloads, FRED, history, and per-expiration keys", () => {
    expect(isLegacyProviderRedisKey("puthub:cboe-SPY", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:cboe-_VIX", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:cboe-history-VIX", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:yahoo-chart-_VIX", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:fred-DGS10", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:SPY-2026-12-18", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:SPY-expirations", symbols)).toBe(true);
    expect(isLegacyProviderRedisKey("puthub:F-2026-12-18", symbols)).toBe(true);
  });

  it("keeps the snapshot and unrelated keys", () => {
    expect(isLegacyProviderRedisKey(SNAPSHOT_REDIS_KEY, [...symbols, "precomputed"])).toBe(false);
    expect(isLegacyProviderRedisKey("puthub:keep-me", symbols)).toBe(false);
    expect(isLegacyProviderRedisKey("other:cboe-SPY", symbols)).toBe(false);
    expect(isLegacyProviderRedisKey("puthub:SPY", symbols)).toBe(false);
    expect(isLegacyProviderRedisKey("puthub:fred-SP500", [])).toBe(true);
  });
});
