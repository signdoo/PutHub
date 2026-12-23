# PutHub

Sell-put research for a fixed universe of US stocks and ETFs. Live site: [https://puthub.signdoo.com](https://puthub.signdoo.com).

## How it works

PutHub is a Next.js app. Pages and API routes read a precomputed market snapshot from Upstash Redis. They do not scan option chains while serving a request.

GitHub Actions refreshes that snapshot every 30 minutes during US market hours. Outside the cash session, on weekends, and on full-day NYSE holidays, the scan exits without fetching quotes.

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev
```

```bash
npm test
npm run scan:market -- --force
```

`npm test` runs the test suite. `npm run scan:market -- --force` scans even when the US cash session is closed.

Without Upstash credentials, `next dev` uses `.cache/market-data` after a local scan. An empty cache serves built-in fixtures.

## Environment variables

Copy `.env.example` to `.env.local` and set:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

These are the Upstash Redis REST URL and token. The app uses them to read a published snapshot.
