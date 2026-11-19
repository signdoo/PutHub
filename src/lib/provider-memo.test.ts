import { describe, expect, it } from "vitest";
import { memoizeProviderCall, withProviderMemo } from "./provider-memo";

describe("provider memo", () => {
  it("runs one in-flight call per key inside a scan", async () => {
    let calls = 0;
    await withProviderMemo(async () => {
      const first = memoizeProviderCall("cboe:SPY", async () => {
        calls += 1;
        return "chain";
      });
      const second = memoizeProviderCall("cboe:SPY", async () => {
        calls += 1;
        return "other";
      });
      expect(await first).toBe("chain");
      expect(await second).toBe("chain");
    });
    expect(calls).toBe(1);
  });

  it("does not reuse a chain after the scan ends", async () => {
    let calls = 0;
    const load = () => memoizeProviderCall("cboe:SPY", async () => {
      calls += 1;
      return calls;
    });
    await withProviderMemo(load);
    await withProviderMemo(load);
    expect(calls).toBe(2);
    await load();
    expect(calls).toBe(3);
  });

  it("shares a failed fetch instead of calling the provider again", async () => {
    let calls = 0;
    await withProviderMemo(async () => {
      const load = () => memoizeProviderCall("cboe:QQQ", async () => {
        calls += 1;
        throw new Error("down");
      });
      await expect(load()).rejects.toThrow("down");
      await expect(load()).rejects.toThrow("down");
    });
    expect(calls).toBe(1);
  });
});
