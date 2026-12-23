import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { SCAN_DISPATCH_URL, dispatchLog, dispatchMarketScan } from "./index";

const CRON = "3,33 13-21 * * MON-FRI";

function requestInit(fetchImpl: ReturnType<typeof vi.fn>) {
  const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
  const headers = init.headers as Record<string, string>;
  return { url: fetchImpl.mock.calls[0]?.[0], init, headers };
}

describe("dispatchMarketScan", () => {
  it("posts one dispatch with force false and does not follow redirects", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await dispatchMarketScan("github_pat_test", fetchImpl);

    expect(result).toEqual({ ok: true, status: 204 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const { url, init, headers } = requestInit(fetchImpl);
    expect(url).toBe(SCAN_DISPATCH_URL);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(headers.Authorization).toBe("Bearer github_pat_test");
    expect(headers.Accept).toBe("application/vnd.github+json");
    expect(headers["User-Agent"]).toBe("puthub-scan-trigger");
    expect(headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(JSON.parse(String(init.body))).toEqual({ ref: "main", inputs: { force: "false" } });
  });

  it("does not call GitHub when the token is missing", async () => {
    const fetchImpl = vi.fn();
    await expect(dispatchMarketScan(undefined, fetchImpl)).resolves.toEqual({
      ok: false,
      status: 0,
      body: "GITHUB_DISPATCH_TOKEN is not set",
    });
    await expect(dispatchMarketScan("  ", fetchImpl)).resolves.toMatchObject({ ok: false, status: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns a truncated, redacted body for a non-2xx response", async () => {
    const token = "github_pat_test";
    const fetchImpl = vi.fn(async () => new Response(`${token}-${"x".repeat(600)}`, { status: 401 }));
    const result = await dispatchMarketScan(token, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(401);
    expect(result.body).toHaveLength(500);
    expect(result.body).not.toContain(token);
    expect(result.body.startsWith("[redacted]-")).toBe(true);
  });

  it("logs a network failure without throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("connect ECONNRESET");
    });
    await expect(dispatchMarketScan("github_pat_test", fetchImpl)).resolves.toEqual({
      ok: false,
      status: 0,
      body: "connect ECONNRESET",
    });
  });
});

describe("puthub-scan-trigger worker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("answers every HTTP request with 404", async () => {
    const response = await worker.fetch();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
  });

  it("logs a successful tick without the token", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchImpl);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await worker.scheduled({ cron: CRON }, { GITHUB_DISPATCH_TOKEN: "github_pat_test" });

    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).not.toContain("github_pat_test");
    expect(JSON.parse(line)).toEqual({
      message: "Dispatched scan-market workflow",
      status: 204,
      cron: CRON,
    });
  });

  it("logs a rejected dispatch and still resolves", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad credentials", { status: 401 })));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(worker.scheduled({ cron: CRON }, { GITHUB_DISPATCH_TOKEN: "github_pat_test" })).resolves.toBeUndefined();

    const record = dispatchLog({ ok: false, status: 401, body: "bad credentials" }, CRON);
    expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toEqual(record.record);
  });
});

describe("scan clocks", () => {
  it("keeps a single Cloudflare cron on Monday–Friday, offset from the GitHub backup", () => {
    const config = readFileSync(path.join(process.cwd(), "workers/scan-trigger/wrangler.jsonc"), "utf8");
    const expressions = [...config.matchAll(/"([0-9*,/-]+ [^"]+)"/g)].map((match) => match[1]);
    expect(expressions).toEqual([CRON]);
    expect(config).not.toContain('"limits"');
    expect(config).toContain('"workers_dev": false');
  });

  it("offsets the GitHub backup and keeps the shared concurrency group", () => {
    const workflow = readFileSync(path.join(process.cwd(), ".github/workflows/scan-market.yml"), "utf8");
    expect(workflow).toContain('cron: "7,37 13-21 * * 1-5"');
    expect(workflow).not.toContain("7,17,27,37,47,57 13-21 * * 1-5");
    expect(workflow).not.toContain("*/10 13-21 * * 1-5");
    expect(workflow).not.toContain("*/30 13-21 * * 1-5");
    expect(workflow).toContain("group: scan-market");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain('inputs.force }}" = "true"');
  });

  it("deploys the trigger worker only after the site, with its own config", () => {
    const deploy = readFileSync(path.join(process.cwd(), ".github/workflows/deploy-cloudflare.yml"), "utf8");
    const site = deploy.indexOf("run: npm run deploy\n");
    const trigger = deploy.indexOf("npm run deploy:scan-trigger");
    expect(site).toBeGreaterThan(-1);
    expect(trigger).toBeGreaterThan(site);
    expect(deploy).toContain("--config workers/scan-trigger/wrangler.jsonc");
    expect(deploy).not.toContain("secrets.required");
  });
});
