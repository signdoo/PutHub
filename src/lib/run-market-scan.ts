import "server-only";
import { consumeCboeChainFetches } from "./cboe-provider";
import { buildLiveSnapshot } from "./live-market";
import { shouldRunScheduledScan } from "./market-hours";
import type { PrecomputedSnapshot } from "./precomputed-snapshot";
import { writePrecomputedSnapshot } from "./precomputed-store";
import { readRedisTraffic, resetRedisTraffic } from "./server-cache";

export async function runMarketScan(options?: {
  force?: boolean;
  now?: Date;
  build?: (now: Date) => Promise<PrecomputedSnapshot>;
  write?: (snapshot: PrecomputedSnapshot) => Promise<unknown>;
  log?: (message: string, details?: unknown) => void;
}) {
  const now = options?.now ?? new Date();
  const log = options?.log ?? ((message: string, details?: unknown) => {
    console.log(JSON.stringify({ message, ...(details && typeof details === "object" ? details : { details }) }));
  });
  if (!options?.force && !shouldRunScheduledScan(now)) {
    log("Skipping market scan because the US cash session is closed.", { now: now.toISOString() });
    return { skipped: true as const };
  }
  resetRedisTraffic();
  consumeCboeChainFetches();
  const snapshot = await (options?.build ?? buildLiveSnapshot)(now);
  await (options?.write ?? writePrecomputedSnapshot)(snapshot);
  const traffic = readRedisTraffic();
  log("Published market snapshot.", {
    generatedAt: snapshot.generatedAt,
    candidates: snapshot.candidates.length,
    expirations: snapshot.expirations.length,
    symbols: `${snapshot.scannedSymbols}/${snapshot.totalSymbols}`,
    source: snapshot.candidateSource,
    environment: snapshot.marketEnvironment.source,
    cboeChainFetches: consumeCboeChainFetches(),
    redisCommands: traffic.commands,
    redisRequestBytes: traffic.requestBytes,
    redisResponseBytes: traffic.responseBytes,
    redisSetPayloadBytes: traffic.setPayloadBytes,
  });
  return { skipped: false as const, snapshot };
}
