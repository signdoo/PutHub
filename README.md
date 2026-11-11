# PutHub

Sell-put research for a fixed universe of stocks and ETFs. The Next.js app can run on Vercel and on Cloudflare Workers from the same repository. Both deployments read one shared Upstash Redis snapshot. They do not scan option chains while serving a page.

## Why the scan is scheduled

A request that walks the universe calls Cboe (and sometimes Yahoo) for every symbol. On Vercel Hobby that work is slow enough to exhaust function duration, and it runs again for every cache miss. Vercel Hobby cron can only run once per day, so it cannot refresh quotes during the session.

GitHub Actions runs the scan outside either host:

- Weekdays, every 10 minutes from 13:00–21:59 UTC. That covers the US cash session in both EST and EDT.
- The script itself scans only from 09:25–16:20 America/New_York, and it skips weekends and full-day NYSE holidays. Runs outside that window exit immediately.
- One snapshot is written to Upstash. It keeps contracts that pass the standard liquidity rule and a sell-put delta band (absolute delta 0.02–0.60). Vercel and Workers read that snapshot and filter by expiration, delta, asset type, and liquidity, including the stricter liquidity setting.

Workers Cron is a poor fit for this fan-out: the free plan's subrequest limit is about one chain per symbol, before expirations and the market-environment calls. A Node script on Actions does not have that limit, and it feeds both deployments.

Normal API traffic never calls Cboe or Yahoo. If Redis has no snapshot yet, the routes return the built-in fixtures and send `Cache-Control: no-store`, so the fallback is not pinned at the CDN. Set `PUTHUB_ALLOW_LIVE_SCAN=1` only for a local one-off scan. Leave it unset on Vercel and Workers.

Responses that come from the snapshot keep the existing CDN headers (`s-maxage` plus `Vercel-CDN-Cache-Control` and `CDN-Cache-Control`), so repeated page views do not invoke a function.

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev
```

Fill in the Upstash REST URL and token in `.env.local` if you want the app to read a published snapshot. Without them, `next dev` uses `.cache/market-data` after a local scan, and an empty cache serves fixtures.

```bash
npm run scan:market -- --force   # scan even when the US cash session is closed
npm run scan:market              # scan only during the cash-session window
npm test
npm run build                    # Vercel production build
```

`npm run scan:market` loads `.env` and `.env.local` without overriding variables that are already exported.

## GitHub Actions secrets

Repository secrets (Settings → Secrets and variables → Actions):

| Secret | Used by |
| --- | --- |
| `UPSTASH_REDIS_REST_URL` | Scan workflow. Also copied onto the Worker as a secret after each deploy. |
| `UPSTASH_REDIS_REST_TOKEN` | Scan workflow. Also copied onto the Worker as a secret after each deploy. |
| `CLOUDFLARE_API_TOKEN` | Workers deploy. The deploy is skipped when this is empty. |
| `CLOUDFLARE_ACCOUNT_ID` | `4a218744120881d299d66a7b538f0e37`. The deploy is skipped when this is empty. |

The scan workflow is `.github/workflows/scan-market.yml`. Run it by hand with **Actions → Scan market data → Run workflow**. `force` defaults to on, so a manual run publishes a snapshot even when the market is closed. Clear `force` to exercise the session check.

Add the same two Upstash variables to the Vercel project (Project → Settings → Environment Variables). The Worker does not need a separate manual step: the deploy workflow copies those GitHub secrets onto it.

## Cloudflare Workers

The Worker is `@opennextjs/cloudflare` (OpenNext), configured in `wrangler.jsonc`:

- Worker name `puthub`
- Account `4a218744120881d299d66a7b538f0e37`
- Custom domain `puthub.signdoo.com` only (`custom_domain: true`). Deploying creates that hostname's DNS record in the `signdoo.com` zone. It does not change the apex or any other record. A hostname that already has a CNAME has to be cleared before the custom domain can be attached.

Vercel keeps using `npm run build` (`next build`). Cloudflare uses:

```bash
npm run preview   # build and serve in the Workers runtime
npm run deploy    # build and deploy, keeping existing Worker vars
```

`.github/workflows/deploy-cloudflare.yml` deploys on every push to `main`. If either Cloudflare secret is missing, the job succeeds and skips the deploy.

After a successful deploy, the same workflow runs `wrangler secret bulk` and sets `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` on the `puthub` Worker from the GitHub Actions secrets. Wrangler prints the secret names, not the values. If either Upstash secret is empty, that upload is skipped and the deploy still succeeds. A local `wrangler secret put` is not required.

`npm run deploy` passes `--keep-vars`. Secrets are not deleted by a later code deploy, and the bulk upload runs again on every deploy so a rotated GitHub secret replaces the Worker secret.

### API token

Create a token that can create this Worker and attach one custom domain. Cloudflare's dashboard is mid-way through a permission rename, so either of these matches:

- User token: use the **Edit Cloudflare Workers** template, then restrict the account to this account and the zone permission to `signdoo.com` only. That template includes Account → Workers Scripts → Edit and Zone → Workers Routes → Edit.
- Account token (current names): **Workers Admin** on the Workers product (required the first time, because the Worker does not exist yet; **Workers Editor** is enough after that) and **Zone → Workers Routes → Write** scoped to the `signdoo.com` zone.

If Wrangler cannot see the account, add User → User Details → Read and User → Memberships → Read, or Account Settings → Read. Do not grant write access to other zones.

`@vercel/analytics` is loaded only when `NEXT_PUBLIC_VERCEL_ENV` is set, which Vercel injects at build time. The Workers build does not load it.
