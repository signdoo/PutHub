import { PRECOMPUTED_SNAPSHOT_KEY } from "./precomputed-snapshot";

// Full Redis key for the snapshot the site and API read. Cleanup must never
// delete it, and publishCache must not put a TTL on it.
export const SNAPSHOT_REDIS_KEY = `puthub:${PRECOMPUTED_SNAPSHOT_KEY}`;

const TICKER = /^[A-Z0-9]{1,10}$/;

// Raw provider keys left behind by earlier scans. The site never reads them.
// `puthub:cboe-*` covers full option chains and `cboe-history-*` CSVs.
// `puthub:SYMBOL-*` covers Yahoo per-expiration chains (`SPY-2026-12-18`)
// and the expirations list (`SPY-expirations`).
export function isLegacyProviderRedisKey(key: string, symbols: readonly string[]) {
  if (key === SNAPSHOT_REDIS_KEY) return false;
  if (key.startsWith("puthub:cboe-")) return true;
  if (key.startsWith("puthub:yahoo-")) return true;
  if (key.startsWith("puthub:fred-")) return true;
  return symbols.some((symbol) => TICKER.test(symbol) && key.startsWith(`puthub:${symbol}-`));
}
