import { afterEach, describe, expect, it, vi } from "vitest";
import { allowsLocalFileCache, publishCache, readCache, writeCache } from "./server-cache";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("server cache", () => {
  it("reads and writes Upstash REST without a filesystem", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body)) as string[];
      if (command[0] === "GET") {
        return new Response(JSON.stringify({ result: JSON.stringify({ savedAt: Date.now(), value: { ok: true } }) }));
      }
      return new Response(JSON.stringify({ result: "OK" }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await writeCache("sample", { ok: true });
    const cached = await readCache<{ ok: boolean }>("sample", 1_000);
    expect(cached?.value).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("https://example.upstash.io", expect.objectContaining({
      method: "POST",
      body: JSON.stringify(["GET", "puthub:sample"]),
    }));
    const writeCall = fetchMock.mock.calls.find((call) => String(call[1]?.body).includes("\"SET\""));
    expect(String(writeCall?.[1]?.body)).toContain("puthub:sample");
  });

  it("uses the local file cache only on Node outside Vercel and Workers", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    expect(allowsLocalFileCache()).toBe(true);
    await writeCache("file-sample", { ok: true });
    const cached = await readCache<{ ok: boolean }>("file-sample", 60_000);
    expect(cached?.value).toEqual({ ok: true });
  });

  it("does not touch the filesystem or the network on Workers when Redis is unset", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(allowsLocalFileCache()).toBe(false);
    await writeCache("worker-sample", { ok: true });
    expect(await readCache("worker-sample", 60_000)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to publish from CI without Upstash credentials", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubEnv("CI", "true");
    await expect(publishCache("snapshot", { version: 1 })).rejects.toThrow(/UPSTASH_REDIS_REST_URL/);
  });
});
