import "./load-env";
import { redisCleanupSymbols } from "../src/lib/market-universe";
import { runMarketScan } from "../src/lib/run-market-scan";
import { deleteLegacyProviderKeys, readRedisTraffic, resetRedisTraffic } from "../src/lib/server-cache";

const force = process.argv.includes("--force");

async function main() {
  // Drop full chains, Yahoo payloads, and FRED/history CSVs left in Upstash
  // with no TTL. Key names only: the values are not downloaded. The snapshot
  // key is not in this set. Safe to run on every scan; a second run deletes
  // nothing once those keys are gone.
  resetRedisTraffic();
  try {
    const deleted = await deleteLegacyProviderKeys(redisCleanupSymbols());
    const traffic = readRedisTraffic();
    console.log(JSON.stringify({
      message: "Deleted legacy Upstash provider keys",
      count: deleted.length,
      keys: deleted,
      redisCommands: traffic.commands,
      redisRequestBytes: traffic.requestBytes,
    }));
  } catch (error) {
    console.warn(JSON.stringify({
      message: "Legacy Upstash cleanup failed",
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  const result = await runMarketScan({ force });
  if (result.skipped) process.exit(0);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
