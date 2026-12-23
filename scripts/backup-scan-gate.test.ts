import { describe, expect, it, vi } from "vitest";
import { BACKUP_SCAN_FRESH_MS, decideBackupSkip, shouldSkipBackupScan, type WorkflowRunSummary } from "./backup-scan-gate";

const NOW = Date.parse("2026-11-18T15:07:00.000Z");

function run(overrides: WorkflowRunSummary): WorkflowRunSummary {
  return {
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
    updated_at: "2026-11-18T15:06:00.000Z",
    ...overrides,
  };
}

describe("shouldSkipBackupScan", () => {
  it("skips when a dispatch scan succeeded within the fresh window", () => {
    expect(shouldSkipBackupScan([run({})], NOW)).toBe(true);
    const nineteenMinutes = new Date(NOW - 19 * 60 * 1000).toISOString();
    expect(shouldSkipBackupScan([run({ updated_at: nineteenMinutes })], NOW)).toBe(true);
  });

  it("runs when the last successful dispatch is from the previous slot", () => {
    const twentyMinutes = new Date(NOW - BACKUP_SCAN_FRESH_MS).toISOString();
    expect(shouldSkipBackupScan([run({ updated_at: twentyMinutes })], NOW)).toBe(false);
    const previousSlot = new Date(NOW - 30 * 60 * 1000).toISOString();
    expect(shouldSkipBackupScan([run({ updated_at: previousSlot })], NOW)).toBe(false);
    expect(shouldSkipBackupScan([], NOW)).toBe(false);
  });

  it("runs when the recent dispatch failed, and ignores schedule runs", () => {
    expect(shouldSkipBackupScan([run({ conclusion: "failure" })], NOW)).toBe(false);
    expect(shouldSkipBackupScan([run({ conclusion: "cancelled" })], NOW)).toBe(false);
    expect(shouldSkipBackupScan([run({ event: "schedule" })], NOW)).toBe(false);
  });

  it("skips a recent in-progress dispatch and ignores a stuck old one", () => {
    expect(shouldSkipBackupScan([run({ status: "in_progress", conclusion: null })], NOW)).toBe(true);
    const stuck = new Date(NOW - 31 * 60 * 1000).toISOString();
    expect(shouldSkipBackupScan([run({ status: "in_progress", conclusion: null, updated_at: stuck })], NOW)).toBe(false);
  });

  it("accepts a couple of minutes of clock skew", () => {
    const ahead = new Date(NOW + 60 * 1000).toISOString();
    expect(shouldSkipBackupScan([run({ updated_at: ahead })], NOW)).toBe(true);
  });
});

describe("decideBackupSkip", () => {
  it("fails open when the token, repo, or GitHub response is missing", async () => {
    expect(await decideBackupSkip({ token: undefined, repo: "signdoo/PutHub", nowMs: NOW, fetchImpl: vi.fn() })).toBe(false);
    expect(await decideBackupSkip({ token: "t", repo: undefined, nowMs: NOW, fetchImpl: vi.fn() })).toBe(false);

    const fetchImpl = vi.fn(async () => new Response("no", { status: 403 }));
    expect(await decideBackupSkip({ token: "t", repo: "signdoo/PutHub", nowMs: NOW, fetchImpl })).toBe(false);

    const thrown = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await decideBackupSkip({ token: "t", repo: "signdoo/PutHub", nowMs: NOW, fetchImpl: thrown })).toBe(false);
  });

  it("asks GitHub for recent dispatch runs and skips when one just succeeded", async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push([url, init]);
      return Response.json({ workflow_runs: [run({})] });
    };
    const skip = await decideBackupSkip({
      token: "github_pat_test",
      repo: "signdoo/PutHub",
      nowMs: NOW,
      fetchImpl,
    });
    expect(skip).toBe(true);
    const [url, init] = calls[0] ?? [];
    expect(String(url)).toBe("https://api.github.com/repos/signdoo/PutHub/actions/workflows/scan-market.yml/runs?event=workflow_dispatch&per_page=5");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer github_pat_test");
    expect(headers.get("Accept")).toBe("application/vnd.github+json");
    expect(headers.get("User-Agent")).toBe("puthub-scan-trigger");
  });
});
