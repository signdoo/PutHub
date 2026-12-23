import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The Cloudflare tick and this backup are four minutes apart. Twenty minutes
// is long enough to see the dispatch that just finished, including a scan
// that ran for a few minutes and a GitHub backup that started late, and
// short enough that the previous 30-minute slot does not suppress this
// backup. A stuck in-progress run older than 30 minutes (the workflow
// timeout is 20) does not disable the backup.
export const BACKUP_SCAN_FRESH_MS = 20 * 60 * 1000;
const ACTIVE_RUN_MAX_AGE_MS = 30 * 60 * 1000;
const CLOCK_SKEW_MS = 2 * 60 * 1000;
const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);

export type WorkflowRunSummary = {
  event?: string;
  status?: string;
  conclusion?: string | null;
  updated_at?: string;
  run_started_at?: string;
  created_at?: string;
};

function ageMs(run: WorkflowRunSummary, nowMs: number) {
  const stamp = Date.parse(run.updated_at ?? run.run_started_at ?? run.created_at ?? "");
  if (!Number.isFinite(stamp)) return Number.POSITIVE_INFINITY;
  return nowMs - stamp;
}

export function shouldSkipBackupScan(runs: WorkflowRunSummary[], nowMs: number, freshMs = BACKUP_SCAN_FRESH_MS) {
  for (const run of runs) {
    if (run.event !== "workflow_dispatch") continue;
    const age = ageMs(run, nowMs);
    if (run.status && ACTIVE_STATUSES.has(run.status) && age < ACTIVE_RUN_MAX_AGE_MS && age > -CLOCK_SKEW_MS) {
      return true;
    }
    if (run.conclusion === "success" && age < freshMs && age > -CLOCK_SKEW_MS) {
      return true;
    }
  }
  return false;
}

export async function decideBackupSkip(options: {
  token: string | undefined;
  repo: string | undefined;
  nowMs: number;
  fetchImpl?: typeof fetch;
}) {
  if (!options.token || !options.repo) return false;
  try {
    const response = await (options.fetchImpl ?? fetch)(
      `https://api.github.com/repos/${options.repo}/actions/workflows/scan-market.yml/runs?event=workflow_dispatch&per_page=5`,
      {
        headers: {
          Authorization: `Bearer ${options.token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "puthub-scan-trigger",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      },
    );
    if (!response.ok) return false;
    const payload = await response.json() as { workflow_runs?: WorkflowRunSummary[] };
    return shouldSkipBackupScan(payload.workflow_runs ?? [], options.nowMs);
  } catch {
    return false;
  }
}

function writeSkip(skip: boolean) {
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `skip=${skip ? "true" : "false"}\n`);
  console.log(JSON.stringify({
    message: skip ? "Skipping backup scan." : "Backup scan will run.",
    freshMs: BACKUP_SCAN_FRESH_MS,
  }));
}

async function main() {
  const skip = await decideBackupSkip({
    token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
    repo: process.env.GITHUB_REPOSITORY,
    nowMs: Date.now(),
  });
  writeSkip(skip);
}

function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (invokedDirectly()) {
  main().catch((error: unknown) => {
    console.log(JSON.stringify({
      message: "Backup gate failed open.",
      error: error instanceof Error ? error.message : String(error),
    }));
    writeSkip(false);
  });
}
