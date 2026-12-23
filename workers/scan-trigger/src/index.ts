// Clock only. GitHub Actions still scans. force is the string "false" so the
// workflow does not pass --force and the script keeps its own session check.
// The workflow default for force is true, so this body must send the input.

export const SCAN_DISPATCH_URL =
  "https://api.github.com/repos/signdoo/PutHub/actions/workflows/scan-market.yml/dispatches";

const USER_AGENT = "puthub-scan-trigger";
const ERROR_BODY_LIMIT = 500;

export type TriggerEnv = {
  GITHUB_DISPATCH_TOKEN?: string;
};

export type DispatchResult =
  | { ok: true; status: number }
  | { ok: false; status: number; body: string };

export async function dispatchMarketScan(
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<DispatchResult> {
  const trimmed = token?.trim() ?? "";
  if (!trimmed) {
    return { ok: false, status: 0, body: "GITHUB_DISPATCH_TOKEN is not set" };
  }

  let response: Response;
  try {
    response = await fetchImpl(SCAN_DISPATCH_URL, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${trimmed}`,
        Accept: "application/vnd.github+json",
        "User-Agent": USER_AGENT,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main", inputs: { force: "false" } }),
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: error instanceof Error ? error.message : String(error),
    };
  }

  if (response.ok) return { ok: true, status: response.status };
  const body = redactToken(await response.text(), trimmed).slice(0, ERROR_BODY_LIMIT);
  return { ok: false, status: response.status, body };
}

export function dispatchLog(result: DispatchResult, cron: string) {
  if (result.ok) {
    return {
      level: "log" as const,
      record: {
        message: "Dispatched scan-market workflow",
        status: result.status,
        cron,
      },
    };
  }
  return {
    level: "error" as const,
    record: {
      message: "GitHub dispatch failed",
      status: result.status,
      cron,
      body: result.body,
    },
  };
}

function redactToken(body: string, token: string) {
  return token ? body.split(token).join("[redacted]") : body;
}

function writeDispatchLog(result: DispatchResult, cron: string) {
  const entry = dispatchLog(result, cron);
  const line = JSON.stringify(entry.record);
  if (entry.level === "error") console.error(line);
  else console.log(line);
}

const worker = {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404 });
  },

  // Return after logging. A thrown error can be retried by the platform, and
  // a retry would be a second dispatch. The next tick is thirty minutes later.
  async scheduled(controller: { cron: string }, env: TriggerEnv): Promise<void> {
    const result = await dispatchMarketScan(env.GITHUB_DISPATCH_TOKEN);
    writeDispatchLog(result, controller.cron);
  },
};

export default worker;
