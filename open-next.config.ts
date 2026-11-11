import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental-cache bucket: API routes read the shared Upstash snapshot
// and are not statically regenerated.
export default defineCloudflareConfig();
