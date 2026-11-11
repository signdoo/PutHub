export const candidateCacheControl = "public, max-age=60, s-maxage=300, stale-while-revalidate=900";
export const expirationCacheControl = "public, max-age=300, s-maxage=3600, stale-while-revalidate=21600";
export const marketCacheControl = candidateCacheControl;

export function cacheHeaders(cacheControl: string): Record<string, string> {
  return {
    "Cache-Control": cacheControl,
    "CDN-Cache-Control": cacheControl,
    "Vercel-CDN-Cache-Control": cacheControl,
  };
}

export const uncachedHeaders: Record<string, string> = {
  "Cache-Control": "no-store",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
};
