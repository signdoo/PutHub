# PutHub

Sell-put research for a fixed universe of stocks and ETFs. The Next.js app can run on Vercel and on Cloudflare Workers from the same repository. Both deployments read one shared Upstash Redis snapshot. They do not scan option chains while serving a page.

站主如果只想让扫描重新按时跑，直接看文末「给站主：让行情扫描按时跑」。

## Why the scan is scheduled

A request that walks the universe calls Cboe (and sometimes Yahoo) for every symbol. On Vercel Hobby that work is slow enough to exhaust function duration, and it runs again for every cache miss. Vercel Hobby cron can only run once per day, so it cannot refresh quotes during the session.

GitHub Actions runs the scan outside either host. GitHub's own scheduler drops most of those runs, so the clock is a separate Worker, `puthub-scan-trigger`. It does not scan. Each tick makes one GitHub API call that starts `.github/workflows/scan-market.yml` with `force` set to the string `false`. The script still exits immediately outside 09:25–16:20 America/New_York, including weekends and full-day NYSE holidays.

- Cloudflare cron (primary): `3,13,23,33,43,53 13-21 * * MON-FRI` (UTC). Cloudflare numbers Sunday as 1, so the weekday is written `MON-FRI`, not `1-5`. One expression is one Cron Trigger. The Workers free plan allows 5 Cron Triggers per account.
- GitHub cron (backup): `7,17,27,37,47,57 13-21 * * 1-5`. On GitHub, `1-5` is Monday–Friday. These minutes do not land on the Cloudflare ticks. A scheduled run skips the scan when a `workflow_dispatch` run succeeded in the last 8 minutes, or is still in progress and less than 30 minutes old. A dispatch that failed does not suppress the backup. Manual runs are unchanged.
- One snapshot is written to Upstash. It keeps contracts that pass the standard liquidity rule and a sell-put delta band (absolute delta 0.02–0.60). Vercel and Workers read that snapshot and filter by expiration, delta, asset type, and liquidity, including the stricter liquidity setting.

The scan itself stays on Actions. A Worker on the free plan can make 50 external subrequests per invocation, which is not enough to walk every symbol, expiration, and market-environment call. The clock Worker makes one subrequest, the workflow dispatch. It does not set Wrangler's `limits` block: on the free plan Cloudflare rejects that block because CPU limits are a paid feature.

Normal API traffic never calls Cboe or Yahoo. If Redis has no snapshot yet, the routes return the built-in fixtures and send `Cache-Control: no-store`, so the fallback is not pinned at the CDN. Set `PUTHUB_ALLOW_LIVE_SCAN=1` only for a local one-off scan. Leave it unset on Vercel and Workers.

Responses that come from the snapshot keep the existing CDN headers (`s-maxage` plus `Vercel-CDN-Cache-Control` and `CDN-Cache-Control`). On Vercel those headers can skip the function for a repeated view. The Workers site still runs the function. It does not `GET` the full snapshot on each call. `puthub:precomputed-snapshot-v1` is about 2 MB on the wire. A request reads the `savedAt` prefix with `GETRANGE` (a few dozen bytes) and downloads the value only after a scan publishes a new one. That copy is kept in the data-center cache, so another isolate in the same city reuses it. The isolate that just read it also skips Redis for 30 seconds, which lets one page load share a single check across `/api/candidates`, `/api/expirations`, and `/api/market-environment`. A new snapshot is visible on the next request after those 30 seconds. The dashboard refreshes every 5 minutes, so the quotes on screen stay on the scan cadence.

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
| `UPSTASH_REDIS_REST_URL` | Scan workflow. Also copied onto the `puthub` site Worker as a secret after each deploy. |
| `UPSTASH_REDIS_REST_TOKEN` | Scan workflow. Also copied onto the `puthub` site Worker as a secret after each deploy. |
| `CLOUDFLARE_API_TOKEN` | Workers deploy, including `puthub-scan-trigger`. The deploy is skipped when this is empty. |
| `CLOUDFLARE_ACCOUNT_ID` | `4a218744120881d299d66a7b538f0e37`. The deploy is skipped when this is empty. |
| `GITHUB_DISPATCH_TOKEN` | Optional. If set, the deploy workflow copies it onto the `puthub-scan-trigger` Worker only. If unset, that upload is skipped and an existing Worker secret is left as it is. The clock does nothing until the Worker secret exists. Creating this token is described in the Chinese section below. |

The scan workflow is `.github/workflows/scan-market.yml`. Run it by hand with **Actions → Scan market data → Run workflow**. `force` defaults to on, so a manual run publishes a snapshot even when the market is closed. Clear `force` to exercise the session check.

Add the same two Upstash variables to the Vercel project (Project → Settings → Environment Variables). The site Worker does not need a separate manual step for those: the deploy workflow copies them onto `puthub`. The scan clock reads a different secret, described below.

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

The same workflow then deploys the clock Worker from `workers/scan-trigger/wrangler.jsonc` (`npm run deploy:scan-trigger`). That command passes `--config`, so Wrangler does not pick up the site config or the Next.js app, and `--keep-vars`, so a dashboard secret survives a code deploy. Wrangler never deletes secrets on deploy. The site deploy runs first. If the clock deploy fails, the site is already published.

When the repository secret `GITHUB_DISPATCH_TOKEN` is set, the workflow uploads it with `wrangler secret bulk --config workers/scan-trigger/wrangler.jsonc`. When it is empty, the upload is skipped. The token the clock actually reads is the Worker secret of the same name. The usual place to put it is the Cloudflare dashboard, after the Worker exists. See the Chinese section below.

If the clock step fails because the API token cannot create a second Worker, the fallback from a machine that can deploy to this account is `npm run deploy:scan-trigger`. That still does not set the GitHub token.

### API token

Create a token that can create this Worker and attach one custom domain. Cloudflare's dashboard is mid-way through a permission rename, so either of these matches:

- User token: use the **Edit Cloudflare Workers** template, then restrict the account to this account and the zone permission to `signdoo.com` only. That template includes Account → Workers Scripts → Edit and Zone → Workers Routes → Edit.
- Account token (current names): **Workers Admin** on the Workers product (required the first time, because the Worker does not exist yet; **Workers Editor** is enough after that) and **Zone → Workers Routes → Write** scoped to the `signdoo.com` zone.

If Wrangler cannot see the account, add User → User Details → Read and User → Memberships → Read, or Account Settings → Read. Do not grant write access to other zones.

The clock Worker has no route and no custom domain. The same API token can deploy it, and it does not need any extra zone permission.

`@vercel/analytics` is loaded only when `NEXT_PUBLIC_VERCEL_ENV` is set, which Vercel injects at build time. The Workers build does not load it.

## 给站主：让行情扫描按时跑

GitHub 自己的定时器经常漏跑，从 2026-11-11 起大多时间点没有执行，所以网站上的数据会变旧。扫描这件事仍然由 GitHub 来做。新加的是一个很小的 Cloudflare Worker，名字是 `puthub-scan-trigger`。它只负责到点去叫 GitHub 开始扫描，不改网站页面，也不改接口。

它在工作日、UTC 13:00 到 21:59（覆盖美国夏令时和冬令时的白天交易时段）每隔 10 分钟叫一次，具体是每小时的第 3、13、23、33、43、53 分钟。GitHub 上还留着一个备用定时器，在每小时的第 7、17、27、37、47、57 分钟。如果过去 8 分钟内，这次 Cloudflare 定时器已经成功触发过一次扫描，备用那次会直接跳过，避免连扫两遍。Cloudflare 没叫成功时，备用仍会扫。休市、周末和纽约证券交易所全天休市的日子，扫描脚本自己会马上退出，不会去拉行情。

代码合并进 `main` 之后，现有的部署流程会自动创建这个 Worker。用的是仓库里已经有的 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`，你不用再做一枚 Cloudflare 令牌。部署完成后，你要做的只有两步：做一枚权限很小的 GitHub 令牌，然后把它存进这个 Worker。

### 1. 做一枚 GitHub 令牌

这枚令牌只能启动 `signdoo/PutHub` 这一个仓库的 Actions，不能改代码，也不能看其他仓库。

1. 用能管理 `signdoo/PutHub` 的 GitHub 账号登录。
2. 打开精细化个人访问令牌页面：<https://github.com/settings/personal-access-tokens> 。这不是旧版的 classic token。
3. 点击 **Generate new token**（生成新令牌）。
4. **Token name** 填 `puthub-scan-trigger`。
5. **Resource owner** 选 **signdoo**。列表里没有的话，说明当前账号不是这个仓库的主人，换一个能管理该仓库的账号。
6. **Expiration**（有效期）选一个你记得续期的期限，例如 90 天，或点 **Custom** 设成一年后。到期后扫描会停。GitHub 一般会在到期前发邮件。到期时按同样的步骤做一枚新令牌，再覆盖 Cloudflare 里的旧值。
7. **Repository access** 选 **Only select repositories**（只选指定仓库）。
8. 点击 **Select repositories**，只勾选 **PutHub**。不要勾选别的仓库。
9. 打开 **Permissions**（权限），再打开 **Repository permissions**。
10. 找到 **Actions**，把下拉框从 **No access** 改成 **Read and write**（读和写）。
11. **Metadata** 是 GitHub 强制带上的只读项，不用改。其他每一项都保持 **No access**。不要打开 Contents、Secrets 或其他权限。
12. 拉到页面底部，点击 **Generate token**。
13. 页面上会出现一串以 `github_pat_` 开头的令牌，只显示这一次。点击复制。关掉页面之后再也看不到，只能重新做一枚。
14. 如果页面写着需要组织批准（Pending），让 signdoo 组织的所有者在组织的令牌审批里批准它。没批准之前它不能用。仓库如果属于个人账号而不是组织，通常没有这一步。

### 2. 把令牌存进 Cloudflare

密钥的名字必须一字不差，全部大写：`GITHUB_DISPATCH_TOKEN`。

先确认 Worker 已经出现。打开 GitHub 仓库的 **Actions**，点 **Deploy Cloudflare Workers**，看最近一次在 `main` 上的运行是不是成功。成功之后等一两分钟，再做下面的点击。列表里还没有 `puthub-scan-trigger` 时，不要把令牌存到名为 `puthub` 的那个 Worker 上，那是网站本身。

1. 打开 <https://dash.cloudflare.com> 并登录。用已经能看到网站 Worker `puthub` 的同一个账号（账户编号 `4a218744120881d299d66a7b538f0e37`）。
2. 进入 **Workers & Pages**。
3. 在列表里点击 **puthub-scan-trigger**。不要点 `puthub`。
4. 打开上方的 **Settings**（设置）。
5. 找到 **Variables and Secrets**（变量和密钥）。
6. 点击 **Add**。
7. **Type** 选 **Secret**。不要选明文的 Text。
8. **Variable name** 填 `GITHUB_DISPATCH_TOKEN`。
9. **Value** 粘贴刚才复制的 GitHub 令牌，前后不要多出空格或换行。
10. 点击 **Deploy** 保存。保存后页面上只看得到名字，看不到令牌内容。

保存之后，定时器最多大约 15 分钟开始生效。交易日里它会按上面的分钟去叫 GitHub。你可以在 GitHub 的 **Actions → Scan market data** 里看到新的运行，触发方式是 `workflow_dispatch`，不是手动。

令牌如果泄露了，回到 <https://github.com/settings/personal-access-tokens> 把这枚令牌删除，再做一枚新的，按上面的步骤覆盖 Cloudflare 里的值。

可选：你也可以把同一串令牌存成 GitHub 仓库的 Actions 密钥，名字同样是 `GITHUB_DISPATCH_TOKEN`（仓库 **Settings → Secrets and variables → Actions → New repository secret**）。之后每次自动部署会把它再写到这个 Worker 上。不存的话，部署不会清掉你在 Cloudflare 里填的值。两处都填时，以 GitHub 那一处为准，下次部署会覆盖 Cloudflare。只想点一次的话，只填 Cloudflare 即可。

### 你不用做的事

- 不用改网站，也不用改 Vercel。
- 不用自己把 `force` 设成打开。自动触发会带上 `force=false`，休市检查仍然有效。
- 想马上扫一次时，还是打开 GitHub → **Actions** → **Scan market data** → **Run workflow**。那里的 `force` 默认是开的，休市也会扫。要试休市检查，把 `force` 关掉再运行。
