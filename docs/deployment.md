# Deployment

This guide is for **operators** self-hosting Nodaro. It walks through
prerequisites, a full Community-edition setup, reverse proxy and HTTPS,
admin promotion, the three-edition matrix, updates, scaling, backups,
and common failure modes.

For a "just paste these commands" version, see the
[Community Edition Quickstart](./community-edition-quickstart.md). This
file is the same flow with explanations.

## 1. Prerequisites

You need:

- **Docker 24+** and **Docker Compose v2** (`docker compose` not
  `docker-compose`).
- **A database + auth stack.** The community compose BUNDLES one (Supabase
  Postgres + GoTrue + PostgREST, migrations applied automatically, email +
  password sign-up) — nothing to create. Alternatively, use a managed
  project at <https://supabase.com> (free tier is fine): you'll need the
  project URL, service-role key, and anon key, and you apply
  `supabase/migrations/` yourself (see 2c).
- **An S3-compatible object store** for assets. Tested options:
  Cloudflare R2 (recommended, zero egress), AWS S3, MinIO, Backblaze
  B2. The bucket must be readable from the public internet (assets are
  served via signed URLs and direct public links).
- **At least one AI provider key**, otherwise no nodes can run:
  - [KIE.ai](https://kie.ai) — broadest model coverage (image, video,
    audio, LLM).
  - [Replicate](https://replicate.com) — alternative provider with its
    own catalog.
  - [Anthropic](https://www.anthropic.com) — LLM fallback.
  - [ElevenLabs](https://elevenlabs.io) — voice features (TTS, dubbing,
    voice changer, forced alignment).
  - [fal.ai](https://fal.ai) — optional; enables fal-hosted models (e.g.
    the Sync Lipsync v3 lip-sync model and the Gemini Omni Flash 1.2
    engine of Extend Video). Without `FAL_KEY` those models are inert
    (a run on one is refused with a message naming the key, and nothing
    is charged; Extend Video's Gemini Omni Flash 1.2 engine refuses it
    before anything is held)
    and the rest of the app is unaffected.

Optional:

- **Node.js 22+** if you plan to run the backend or workers outside
  Docker (development workflow).
- **A domain + TLS certificate** for production deployments.

## 2. Setup walkthrough — Community edition

### 2a. Clone and configure

```bash
git clone https://github.com/nodaroai/app.nodaro.ai.git nodaro
cd nodaro
cp .env.example .env
```

**On the community compose stack, `.env` is optional** — the compose file
bundles Supabase, MinIO and Redis with working defaults, so the two-command
install in the [Community Edition quickstart](./community-edition-quickstart.md)
needs nothing configured at all. Set values here only to point at your OWN
managed services (an external Supabase project, S3-compatible storage, …):

```bash
EDITION=community
PUBLIC_URL=http://localhost:3000

# Only when using a managed Supabase project instead of the bundled stack:
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...
SUPABASE_ANON_KEY=eyJ...

# At least one of these:
KIE_API_KEY=
REPLICATE_API_TOKEN=
ANTHROPIC_API_KEY=
ELEVENLABS_API_KEY=

# Optional — Google Gemini API key (https://aistudio.google.com/apikey).
# Enables the direct-Google lane for Gemini models. Without it, every Gemini
# model is served through KIE, which is the default for all but the premium
# tier. See "Gemini routing" below before setting it: the direct lane is
# billed at Google's list price, which is materially higher per token.
# NOT the same as GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (OAuth sign-in).
GEMINI_API_KEY=

# Optional — enables fal.ai-hosted models (e.g. Sync Lipsync v3).
# Without it, fal models are inert; the rest of the app is unaffected.
FAL_KEY=

# Required in Cloud edition for character LoRA training callbacks.
# Get from `replicate.webhooks.default.secret` or the Replicate dashboard.
# When unset, the webhook fast-fails 503 webhook_not_configured.
REPLICATE_WEBHOOK_SECRET=

# Storage — leave ALL of these unset to use the MinIO bundled in the
# community compose (see 2d). For Cloudflare R2, set the four R2_* values
# and keep R2_ENDPOINT / R2_FORCE_PATH_STYLE empty.
R2_ENDPOINT=
R2_FORCE_PATH_STYLE=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=nodaro-assets
R2_PUBLIC_URL=https://pub-….r2.dev    # or your custom domain
```

#### Every backend variable — reference

Everything `backend/src/lib/config.ts` reads. **Required** means the API
refuses to boot without it (the community compose sets or generates all
three). Everything else has a working default. A guard test
(`backend/src/lib/__tests__/config-docs.test.ts`) fails CI if a variable is
added to `config.ts` without being named anywhere in this file — keep a row
here for each one anyway.

| Variable | Default | What it does |
|---|---|---|
| `SUPABASE_URL` | **required** | Supabase project URL (bundled: `http://rest:3000` behind the compose network) |
| `SUPABASE_SERVICE_ROLE_KEY` | **required** | Service-role JWT the backend uses (bundled: a public default from the compose file; a production install refuses it, see 2b-1) |
| `INTERNAL_ORCHESTRATOR_SECRET` | **required**, ≥ 32 chars | Shared secret between the orchestrator and the API (bundled: generated on first boot) |
| `SUPABASE_ANON_KEY` | `""` | Anon key handed to the frontend and GoTrue (bundled: a public default; refused in production, see 2b-1) |
| `SUPABASE_JWT_SECRET` | `""` (bundled: a public default) | The secret the bundled `auth` and `rest` services verify keys with. The API only checks with it at boot: a production install refuses the shipped default, and on the bundled stack keys it did not sign (2b-1) |
| `FRONTEND_SUPABASE_URL` | `""` (bundled: derived `PUBLIC_URL/supabase`) | Supabase URL the **browser** uses — written into `/config.js` at boot; set it when auth lives on a managed Supabase project |
| `DEFAULT_LOCALE` | `""` (browser detection) | The locale a fresh visitor starts in — e.g. `he`, `ar`, `de`, `fr`, `es`, `hi`, `ja`, `ko`, `pt-BR`, `ru`, `zh-CN`, `en`. Written into `/config.js` at boot; a user's own saved choice always wins, and an unset/blank/unrecognised value falls back to the visitor's browser language. Restart to apply |
| `NODARO_TUTORIAL_PACKS` | `""` (built-in tutorials only) | Business / self-host — comma-separated directories of extra tutorial packs (each: a `manifest.json` + one `*.json` per tutorial), mounted read-only into the container. Additive; a malformed pack is skipped and logged, never corrupting the built-in tutorials. Restart to apply. On Cloud a pack is written only by the environment holding the [template seeder claim](#template-seeder-claim-cloud), or, while no claim exists, by an environment with no `PUBLIC_URL`. See [tutorials.md](./tutorials.md) for the pack format |
| `NODARO_SEED_MARKETPLACE_TEMPLATES` | off | Cloud only — `true` (or `1`) also seeds the built-in **marketplace** templates (the podcast editing workflows) under the system account so they appear in the marketplace (`GET /v1/templates/browse`). Off by default: on Cloud the seeder otherwise makes no database write at all. INSERT-if-missing and idempotent — a reboot is a no-op and an admin's later edits (**Admin → Templates** turns any template on or off, and in or out of the gallery) are never overwritten. Community / Business already seed the full built-in set, so the flag is inert there. Only the environment holding the database's [template seeder claim](#template-seeder-claim-cloud) writes them (or, while no claim exists, an environment with no `PUBLIC_URL`). Restart to apply |
| `NODARO_UPDATE_CHECK` | on | `off` disables the update check entirely — no request leaves the install, `GET /v1/version` answers with the running version only and the sidebar shows it as plain text. For air-gapped installs. Restart to apply |
| `NODARO_UPDATE_CHECK_TOKEN` | `""` (anonymous) | Optional GitHub token for the update check's two reads of the public release list. It needs **no scopes** — its only job is to take the reads off the anonymous quota, which GitHub counts per outbound address (60 an hour). An install with its own address never needs it; a hosted deployment that shares its outbound address with other tenants can find that quota spent by strangers, and then the version label falls back to the built-in one and the release notes stay empty until a retry gets through. The log line `[update-check] … read failed: HTTP 403 (rate limit: 0 of 60 left…)` is the sign. Sent to `api.github.com` only, never logged. Restart to apply |
| `EDITION` | `community` | `community` · `business` · `cloud` — see §5 |
| `PUBLIC_URL` | `http://localhost:3000` | The install's public origin: OAuth callbacks, media URLs, CORS. On Cloud it also names the environment in the [template seeder claim](#template-seeder-claim-cloud) |
| `PUBLIC_URL_SAME_ORIGIN` | `""` (unset = `apiUrl` is `PUBLIC_URL`) | Set to `true` when the service answers on more than one hostname and the API shares the origin of the app (the default single-container layout, where the bundled proxy fronts both the SPA and `/v1`). `/config.js` then carries `apiUrl: "/"` instead of `PUBLIC_URL`, so the browser's SSE streams stay on whichever hostname the visitor is actually on rather than being pinned to the one `PUBLIC_URL` names. Leave unset for a genuine split origin — an API served from a different host than the app. Only the exact value `true` enables it. Restart to apply |
| `TOOLS_SITE_URL` | `""` (unset = `PUBLIC_URL` with its `app` host label turned into `tools`, e.g. `https://next.app.nodaro.ai` → `https://next.tools.nodaro.ai`) | Cloud only — the video editor's site, where the link an agent gives for an editor agent session opens (`<TOOLS_SITE_URL>/video/editor`). An `https://` address, or `http://` on `localhost`. When it is unset and `PUBLIC_URL` has no `app` label, editor agent sessions cannot be opened (`503 not_available`). Restart to apply |
| `ROBOTS_NOINDEX` | `""` (unset = search engines follow the app's own route allow-list) | Set to `true` on a deployment search engines must never index, such as a staging environment: every response then carries `X-Robots-Tag: noindex`, whatever serves it. Only the exact value `true` enables it. Restart to apply |
| `LEGACY_UI_HOSTS` | `""` (unset = no host redirects) | With `FLOW_UI_ORIGIN`, moves the app's pages to their own host: see [Moving the app's pages to their own host](#moving-the-apps-pages-to-their-own-host). Bare host names (separated by commas or spaces, any letter case; no scheme, port, path, tab or line break) on which a top-level visit to a moved page is redirected. Empty with `FLOW_UI_ORIGIN` set: the pages have their own host and nothing redirects. Set without `FLOW_UI_ORIGIN`, naming only the new host, or with an entry that is not a bare host name, and the server refuses to start. Restart to apply |
| `FLOW_UI_ORIGIN` | `""` (unset = `FLOW_PUBLIC_URL`; both unset = the feature is off) | The https origin of the app's pages' own host, e.g. `https://flow.example.com` (a trailing slash is allowed, no path): see [Moving the app's pages to their own host](#moving-the-apps-pages-to-their-own-host). On its own, every host keeps serving every page: a browser's saved settings carry over to the new host once, and public pages name their home with a canonical link. With `LEGACY_UI_HOSTS` too, the pages move there. `FLOW_PUBLIC_URL` is its other name; set either. Set to anything but an https origin, to a different origin than `FLOW_PUBLIC_URL`, or with `PUBLIC_URL` not another https origin, the server refuses to start |
| `LEGACY_UI_REDIRECT_STATUS` | `302` | `302` (never cached) or `301` (cached by the browser only, for an hour). Any other value is `302` |
| `FLOW_PUBLIC_URL` | `""` (unset = `FLOW_UI_ORIGIN`; both unset = the app's pages live on `PUBLIC_URL`) | The other name of `FLOW_UI_ORIGIN`: the origin the app's own pages live on when a deployment has moved them off `PUBLIC_URL`. Set either one and the other follows; both set to different origins, and the server refuses to start. Once the move is on (`LEGACY_UI_HOSTS`), links that open one of those pages — the editor, the gallery, the archive, billing — use it. Whenever it is set, with or without the move, the social-connect pop-ups also post their result to it. The API, the OAuth issuer and every machine-facing address stay on `PUBLIC_URL`. Restart to apply |
| `CORS_ORIGIN` | `""` | Extra allowed browser origins, comma-separated (PUBLIC_URL is always allowed). Cloud: list every product origin that sends its signed-in visitor steps to `POST /v1/site/step` with a bearer token (a request with `Authorization` asks the server first, and an origin not listed here is refused; a signed-out step needs no entry). These are also the hosts the SSO landing redirect is emitted **relative** on — same-origin by construction — where a request arriving on any other host gets the absolute `PUBLIC_URL` form. With [MCP by path](#mcp-by-path-no-dedicated-mcp-host) on, `PUBLIC_URL` and every entry here are the hosts the MCP lane answers for by name |
| `RESEND_API_KEY` | `""` | Cloud, organizations: API key for sending invitation emails through Resend. Unset = invitations are not emailed; the API returns a copy-and-paste link instead |
| `EMAIL_FROM` | `""` | Cloud, organizations: the From address for invitation emails (a verified sender on the Resend account) |
| `CLOUDFLARE_API_TOKEN` | `""` | Cloud, trends: a Cloudflare API token allowed to purge the zone's cache. With `CLOUDFLARE_ZONE_ID`, every change to the published trend catalog drops Cloudflare's copies of the guest catalog (by the `Cache-Tag: trends-catalog`), and a guest answer that names its language (`?locale=`) then says `s-maxage=86400`, so the edge may keep it a day. The process that made the change purges, and so does every API process within 10 s of seeing the catalog move (a change made from somewhere without these keys, such as another environment on the same database or a script, is purged too). Unset = no purge and no `s-maxage`: nothing promises the edge a copy it cannot drop. Cloudflare caches `/v1/trends*` only with a Cache Rule that makes it eligible, and that rule **must bypass the cache for requests that carry `Authorization`**: Cloudflare does not honour `Vary`, so without it a signed-in caller could be served a guest's copy (no favorites). Read at call time |
| `CLOUDFLARE_ZONE_ID` | `""` | Cloud, trends: the Cloudflare zone of the deployment's hostnames, for the purge above. Both must be set. The same two keys let a content restriction drop the edge's copies of a restricted file's address (see [Content restrictions](./api-integration.md#13k-content-restrictions)): the zone must be the one serving `R2_PUBLIC_URL` and `R2_PUBLIC_FALLBACK_DOMAIN` (the edge answers success for a host it does not serve, and drops nothing). Without the keys the restriction still moves the file out of reach and records the purge as not configured. A restricted file's bytes wait under the `evidence/` prefix of the media bucket: on Cloudflare, add a rule on the media hosts that refuses the path `/evidence/*` (a self-hosted bucket's policy denies it already). The same rule must refuse `/held/*` before `CONTENT_CHECK_HOLD_FILES` is turned on: a blocked result's files held for review wait there (see [the held files checklist](#held-files-checklist)). The keys also drop every content-check blocked result's public addresses from the edge |
| `LOOPS_API_KEY` | `""` | Cloud: API key for syncing marketing-email consent to Loops (loops.so). Unset = the consent-to-contact sync is inert; consent is still recorded locally and reconciled once a key is set |
| `STRIPE_TEST_CATALOG` | `""` | Cloud, a deployment on Stripe's test mode (a staging environment): the test-mode prices it sells, as JSON `{ "products": { "basic" \| "standard" \| "pro" \| "business": { "productId", "monthly", "yearly" } }, "retired": { "<price id>": { "plan", "interval" } }, "topUps": { "<price id>": <credits> } }`. `products` may also name `"starter"` (`"productId"`, `"monthly"` and, when it is sold yearly too, `"yearly"`): Starter, Pro and Business are then on sale, and Basic and Standard only renew. Read only when `STRIPE_SECRET_KEY` is a test-mode key (`sk_test_`, or a restricted `rk_test_`); a live key always sells the live catalogue. Used only when whole: those four plans with both intervals, distinct ids, and packs that grant the live packs' credits one for one. Otherwise the live ids stay, with a warning at boot, and test mode shows those prices as unavailable. Restart to apply |
| `STRIPE_CATALOG` | `""` | Cloud, a deployment that charges through a Stripe account of its own (its own `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, its webhook pointed at its own address): that account's live prices, as JSON of the same shape as `STRIPE_TEST_CATALOG`. Read only when `STRIPE_SECRET_KEY` is a live key; unset, a live key sells the platform's live catalogue. Held to the same rules: the four long-standing plans with both intervals (Basic's and Standard's prices may be inactive in that account; once `products` names `"starter"` they are only renewed), distinct ids, and packs that grant the platform's packs' credits one for one, at the platform's pack prices. Plan prices are read from the account. To sell in a currency other than the dollar, add `"currency"` (a three-letter code with two decimals, such as `"ils"`) and `"packs": [{ "amount", "credits" }]`, what each of the platform's packs costs in it, smallest first; every price must be in that currency, and `amountUsd` in the billing API is then a whole amount of it (`topUpRange.currency` in `GET /v1/billing/plans` says which). For deployments whose users pay for themselves, not beside `billing.payerAccount`. Otherwise the platform's live ids stay, with a warning at boot, and the account shows those prices as unavailable; credit loads and auto top-ups are refused too, since the packs' Stripe prices must match what this server charges. Restart to apply |
| `STRIPE_TAX_RATE` | `""` (no tax) | Cloud: the id (`txr_…`) of a tax rate in the deployment's Stripe account, added to every price it sells (plans with their renewals and plan changes, credit packs, loads, automatic top-ups). The rate must be active, exclusive (added on top of the price) and above 0%. Its percentage and name are read from Stripe, so what the pages state is what is charged. Credits are sized on the amount before tax. A rate that cannot be read or used sells nothing until it can. Subscriptions that began before it was set keep renewing without it |
| `STRIPE_REQUIRE_TEST_MODE` | `""` (unset = nothing is checked) | `true` for a deployment that must never reach Stripe's live mode, such as a staging environment on a copy of production's database: the server refuses to start while any setting holds a live Stripe key (`sk_live_`, `rk_live_` or `pk_live_`), naming each such setting, never the key. Any other value than `true` (`TRUE`, `1`, a trailing newline) also stops it from starting, so a typo never leaves the guard off. Restart to apply |
| `LOOPS_MONTHLY_STATEMENT_ID` | `""` | Cloud: the Loops transactional template id of the monthly statement, sent on the 1st to each person who opted in (`monthlyStatementEmail` in their settings) and paid in the month: a short email with the month's payment documents. Unset = no statements are sent. The template's data variables: `name`, `month`, `paidUsd` (net of refunds), `documents` (`1 invoice and 2 receipts`), `documentTitle`, `documentLabel` and `documentUrl` (the newest linked document: the Stripe invoice's PDF, else the receipt's page, else the billing page), `balance`, `billingUrl` (all strings, never empty). Each person's month is claimed in `monthly_statements` before the send, so it never goes twice |
| `LOOPS_OUTPUTS_PUBLIC_ID` | `""` | Cloud: the Loops transactional template id of the email sent once when a plan drop (to Free) returns a person's private outputs to public. Data variables: `date` (the day, in English, e.g. `November 25, 2026`) and `plansUrl` (the plans page). The database enqueues one notice per drop (`outputs_public_notices`), the 5-minute cron sends it and never twice. Unset = no such email is sent |
| `LOOPS_COMPLAINT_VERIFY_ID` | `""` | Cloud: the Loops transactional template id of the public complaints form's email verification (`POST /v1/content-complaints`): the one-time link that proves the complainant's email. Data variables: `reference` (the case's number) and `verifyUrl` (the link, good for 72 hours). Unset = the case is still opened and recorded; the handler sees it was never mailed |
| `LOOPS_COMPLAINT_RECEIVED_ID` | `""` | Cloud: the Loops transactional template id of the complaint acknowledgment, sent once the complainant's email is proven. Data variable: `reference`. Unset = no acknowledgment is sent; the case stands |
| `LOOPS_CONTENT_RESTRICTED_ID` | `""` | Cloud: the Loops transactional template id of "Content access restricted", which an administrator sends from a copyright case to the account whose content a restriction covers. Data variables: `content` (the account's file: its name, kind and day, or several files by count), `source` (the link it was imported from, or `Not available`), `reason` (the reason the administrator writes for the account), `reference` (the case's number) and `counterNoticeUrl` (the account's counter-notification page, from `PUBLIC_URL`). Unset = the case's screen says the email cannot be sent |
| `LOOPS_COMPLAINT_UPDATE_ID` | `""` | Cloud: the Loops transactional template id of "Complaint update", which an administrator sends from a case to its complainant. Data variables: `reference`, `status` (the case's status in words) and `action` (the case's decision). Unset = the case's screen says the email cannot be sent |
| `VITE_ORGS_ENABLED` | `""` | Cloud, organizations: `true` shows the organization surfaces in the browser. Build-time (Vite inlines it), so it needs the `ARG`+`ENV` pair in the Dockerfile — and it must match the backend's `ORGS_ENABLED`, or the UI offers something the API refuses |
| `VITE_SHARED_HEADER` | `""` | Nodaro Cloud only: `true` builds the image with the shared Nodaro site header, a private package the frontend stage installs with the `NPM_TOKEN` build arg (pin: optional `SHARED_HEADER_PKG_VERSION`), and shows Nodaro's header above the editor: the hosted header, drawn from `nodaro.ai/_header/` in the visitor's browser (if it cannot load there, the app shows its own sidebar chrome). `white-label` builds the package in for deployments of their own: the header (the npm package's white-label mode, not the hosted one) shows only where the deployment's surface profile sets [`header`](#keys-read-by-client-apps) to `"white-label"`, and Nodaro's header never does, so a deployment without that key renders exactly as without the header. Build-time, with the `ARG`+`ENV` pair in the Dockerfile. Any other edition, or a build without the package, gets a stub and the flag off — a self-hosted image is unaffected whatever it is set to; a cloud build with it on but no package is refused. With it off, a cloud build that has `NPM_TOKEN` still installs the package for the trend admin's media editor (link import, range and crop); the header stays off |
| `PORT` / `HOST` | `8000` / `0.0.0.0` | Where the API listens (in the image the API sits on 9000 behind Caddy on 3000) |
| `HTTP_REQUEST_TIMEOUT_MS` | `330000` (5.5 minutes) | How long one request may take to arrive at the API, its headers and its body together, in milliseconds. A request still arriving past it is answered `408 Request Timeout` and its connection is closed; the API logs one warning line for it (`request cut: it did not arrive within HTTP_REQUEST_TIMEOUT_MS`) with the method, the route's pattern (never the path or its query), the bytes received and the time taken. The server checks for such requests every 30 seconds, so the cut lands between the limit and about 30 seconds after it. It bounds only receiving the request: once the body is in, a slow answer, a streamed answer (SSE, the MCP endpoint's `GET /mcp` stream) and a long workflow step run as long as they need, and there is no idle limit on a connection. At the default, a 500 MB video upload needs about 1.5 MB/s sustained to arrive in time: on a slower uplink, raise it or set `0`. `0` turns it off (a request may then take as long as its sender likes to arrive). Any other value below `10000`, above `3600000` or not a whole number stops the API from starting. Blank = unset. A reverse proxy in front of the install may enforce a shorter limit of its own, which then applies first. Restart to apply |
| `UPLOAD_BUFFER_BUDGET_MB` | unset: an eighth of the API's memory (its container's memory limit when it has one, else the machine's), at least `1536` and at most `8192` | The most upload bytes one API process holds in memory at once, in MiB, across the routes that read a whole file before storing it: `POST /v1/upload` (and `/v1/upload/image`, `/v1/upload/audio`), and the MCP upload routes `PUT /v1/upload-proxy/:token` and `POST /v1/upload-page/:token`. Nothing is counted before the caller is known (signed in, or holding a valid MCP upload link) and the file's bytes arrive; each upload is then counted as its bytes arrive (a body sent with no declared length included), plus the second copy a video's faststart rewrite makes, until the API has finished with the file (a sender that disconnects does not free it earlier). One account may hold at most its share of its own upload bytes: enough for one 500 MB video with its rewrite copy, or a quarter of the budget when that is more, never more than half of it (the rewrite copy itself counts not against the share but against a separate allowance of one maximum-size copy per account, 550 MiB, and the whole budget; so one account holds at most its share plus 550 MiB, and at most two rewrites run at once per process). When the budget has no room, a new upload, or one still arriving, is answered `503` with `Retry-After: 10` and the error code `uploads_busy` ("The server is handling many uploads. Try again in a moment."); when the account's own uploads fill its share, `429` `too_many_uploads_in_progress` with `Retry-After: 10` ("You have too many uploads in progress. Wait for one to finish and try again."). Either way the connection is closed after a small allowance of what is still arriving; nothing of it is stored or charged, and an MCP upload link stays usable. One upload larger than an account's whole share is answered `413` `upload_exceeds_server_budget`. A video's faststart rewrite whose copy the account's copy allowance or the whole budget has no room for at that moment is skipped and the file stored as sent, with one warning line naming the route and the sizes. These figures do not change with `UPLOAD_DIRECT_MAX_MB`: a lower direct upload limit only makes each upload smaller. The default admits one 500 MB video with its rewrite copy, with room beside it, on the smallest machine: on a 4 GB machine it is 1536 (768 per account; a 500 MB video and its copy of up to 550 leave 486, and one account at its worst, 768 plus a 550 copy, leaves 218 for others), on 32 GB it is 4096 (1050 per account). A sender that stops sending keeps what it sent counted until `HTTP_REQUEST_TIMEOUT_MS` cuts it; with that set to `0`, an upload that holds part of the budget and sends nothing for 60 seconds is cut. When the budget is more than a quarter of the memory detected (the default on a machine under 6 GB, or a large configured value), the API also logs a warning at startup: large videos need more memory, so give the machine more or set the variable lower. The API logs the value, the share and where the value came from at startup, and one warning line per refusal (the route, the code, the budget and the bytes held). `0` turns it off. Any other value below `64`, above `1048576` or not a whole number stops the API from starting. Blank = unset. Restart to apply |
| `UPLOAD_DIRECT_MAX_MB` | `500` (no kind is lowered) | The largest file one upload request may carry, in MiB. Each kind's limit on the routes that take a file in one request becomes the smaller of its own and this: `POST /v1/upload` (image 25, audio 50, video 500, document 25), the older `/v1/upload/image` and `/v1/upload/audio` (50), and the MCP upload links and pages (`PUT /v1/upload-proxy/:token`, `POST /v1/upload-page/:token`), whose tool descriptions, page and widget state the lowered figure. A file over it is refused with the route's usual too-large answer naming the limit (`400 validation_error` on `POST /v1/upload`, `413 file_too_large` on the MCP links), from its declared length before the file is read where the client declares one. `GET /v1/uploads/limits` tells clients the figures. Set it when a proxy in front of the API refuses request bodies above some size: choose a value under that cap with room for the form around the file (for a cap of 100 MiB, `95`), so a file the proxy would cut is refused, and said so, first. The default keeps every limit as it was, which suits an install with no such proxy. It never lowers what the server fetches for itself (imports, storage copies, provider outputs) and never limits the large-upload lane (`POST /v1/uploads/large/*`, whose bytes go straight to storage). Any value that is not a whole number from `1` to `500` stops the API from starting. Blank = unset. Restart to apply |
| `LARGE_UPLOAD_AUTO` | `off` | Whether clients send a video or audio file larger than 64 MiB (or than its kind's direct limit, when that is lower) through the large-upload lane (`POST /v1/uploads/large/*`, bytes straight to the media bucket) on their own. `on`: `GET /v1/uploads/limits` answers `large.thresholdBytes` (64 MiB), and a client that follows it sends such a file through the lane. `off`: it answers `null`, and clients use the lane only when their caller asks for it (the SDK's `uploadLarge`); a plain `upload()` refuses a file over its direct limit, as before. The lane must be open (no upload policy registered) for either to matter. Turn it `on` only once the media bucket allows cross-origin `PUT` from every page that uploads (see the bucket requirements of the large-upload lane below): a browser sends each part to the bucket's own address. `on` also lets the MCP upload page and upload widgets send such files through the lane (`POST /v1/upload-page/large/*`, authorized by the upload link), so the bucket must also allow the upload page's origin and the origin MCP clients render widgets on. Anything but `on` or `off` (any case) stops the API from starting. Blank = unset. Restart to apply |
| `SYNC_ROUTE_DEADLINE_MS` | `90000` (90 seconds) | How long the composition nodes' plan routes (After Effects, Lottie Overlay, Motion Graphics on its Classic engine, Video Composer, 3D Title) may take to answer, in milliseconds, counted from when the request arrives. The model call is stopped before it and the route answers `504` with the code `llm_timeout`; the call is refunded. The default is under the about 100 seconds a proxy commonly waits for an answer before it gives up on a request; an install with no such proxy in front of it may raise it to let slower models finish. A workflow the server runs itself is not held to it: its calls to these routes get 10 minutes, the longest any synchronous route holds a request. A value below `10000`, above `600000` (those 10 minutes) or not a whole number stops the API from starting. Blank = unset. Restart to apply |
| `NODE_ENV` | `development` | `production` in every image |
| `UV_THREADPOOL_SIZE` | `16` in every image (Node's own default: `4`) | The size of Node's worker threadpool, which runs every DNS lookup (each new outbound connection, and the lookups of the hosts in a media link the server measures) beside file, crypto and compression work. A lookup cannot be cancelled, so a slow resolver holds its thread until it gives up. The server's lookups of a media link's hosts hold at most a quarter of the pool, so they can never stall the rest of the process. At Node's default of 4 that is a single lookup at a time, so set this when you run the backend outside the image. Read once when a process starts. |
| `REDIS_URL` | `redis://localhost:6379` | BullMQ queues + caches (bundled: `redis://redis:6379`) |
| `PREVIEW_STOP_RULE_ENABLED` | off | Turns on the preview stop rule: a run [stops at an Apply EDL render set to **Preview**](nodes/processing-video/apply-edl.md#a-run-stops-at-a-preview) (or at a [Speaker View](nodes/processing-video/speaker-view.md) set to Preview, the same way), and nothing downstream of it runs until [Render final](nodes/processing-video/apply-edl.md#render-final) renders it at Final or the render is set to **Final**; a run nobody can review (a trigger, an API or MCP call, a present link, an app) that would run such a render is refused with `preview_review_required`. Only `true` or `1` enables it. The API reads it, and the same value is written into `/config.js` at boot for the editor, so one variable drives both and no rebuild is needed. Off, every surface behaves as it did before the rule: nothing is gated, refused or left out of an estimate. On or off, the price stored when an app, component or template is published is not shortened by the rule: it counts the whole workflow at its saved settings (with an app's creator fee) plus each Render final and the nodes after it (without the fee; none for a component) — see [app view modes](app-view-modes.md#render-final). It counts every run the editor's estimate counts: a node's Repeat count, each of several providers on one node, and the runs a List or Content Ideas wire fans out. It never quotes less than a run is charged with the flag off (aside from Edit Plan's pass on a server that still charges it on the length step its recording rounds up to rather than per started minute, and a step priced by its input's length on a video other than the episode whose length is not known before the run — a second recording such as an intro card, or the output of a step with no length before the run (a YouTube or other video link the user cannot replace, a GIF to Video, the output of Render Video or Manual Edit, a VEO extension, a Suno music video, a narrated step whose audio is wired in or is a generated voice whose script comes from a source the listing cannot bound (not a literal text, an input with a character limit, or a Prompt or AI Writer node), or a list or sub-workflow) — which is listed at a default length, an [AI Avatar](nodes/ai-video/ai-avatar.md#reserve--refund) on audio whose length is not known before the run, which is listed at its 2-minute minimum, a [Lip Sync](nodes/ai-video/lip-sync.md#credit-cost) on OmniHuman 2.0 on such audio, which is listed at its 15-second minimum, since a run of either measures the audio and is charged for its length, and a video whose price depends on its [start picture](nodes/ai-video/generate-video.md#a-start-picture-and-the-price-shown) when the run skips the step that makes it because nothing reached that step), and can quote more with it on. An input list the app's user fills is listed per further item, a Trim, Loop or Combine Videos node on the episode recording the user replaces, or on a render or another such step whose length follows it, per minute of it, and a Video SFX node on any recording the user replaces, or on a step whose length follows it, at its fixed 300-second price. On a generated video (Generate Video, Image to Video or Text to Video) each of the four is listed at the length the generation will render (its longest clip on auto) plus 0.15 seconds (a Video SFX, 0.1 seconds), since each is charged the length its run measures. On the output of any other step that delivers a video it is listed at the length that step passes on, plus the same for each clip a step makes (a quarter second for a PixVerse V6 extension, a UGC Clip or a UGC Finish, and for a Dubbing or an Audio Isolation except on a Combine Videos, which measures the picture a dub keeps): a step that keeps its input whole its input's length, a lip sync or an avatar its audio's (at most what its model takes), an extension its input plus the seconds it adds. With the flag off, an app's Render final route re-renders at Final, and its page offers Render final on a preview, as the editor does. It also decides how the built-in podcast templates (Tighten Episode, Clip Pack, Multicam Cut, Trailer + Formats, and [Vertical speaker clip](nodes/processing-video/speaker-view.md#the-vertical-speaker-clip-template), whose render is Speaker View) are written when the server syncs them at boot: on, with their render at **Preview** and the price of a run plus its Render final; off, with their render at **Final** and the price of that run, as before ([podcast templates](nodes/processing-video/apply-edl.md#podcast-templates)). Restart to apply |
| `COLLECTIONS_MAX_PER_USER` | unset (no ceiling) | Community / Business: how many [collections](features/collections.md) one account may have. On Nodaro Cloud the caps come from the plan and this is ignored. Restart to apply |
| `COLLECTIONS_MAX_RECORDS_PER_COLLECTION` | unset (no ceiling) | Community / Business: how many records one collection may hold; past it the oldest records are removed after each write. On Nodaro Cloud the caps come from the plan and this is ignored. Restart to apply |
| `SCENE3D_ADVANCED_ENABLED` | disabled | Enables an installed Advanced scene-authoring engine in Cloud, and with it the [3D Render Pro](nodes/composition/pro-3d-render.md) node. Only `true` or `1` enables it; an absent engine — or one that does not implement the Pro operation — remains unavailable regardless. Community and Business have no engine to enable, so the flag changes nothing there: `GET /v1/nodes` omits `pro-3d-render`, `GET /v1/3d-scene/capabilities` reports `advanced: null` and `pro.available: false`, and a request sent anyway is refused with `503 SCENE_CAPABILITY_UNAVAILABLE` rather than quietly served by the Basic lane. The Basic 3D nodes are unaffected on every edition. 3D Render Pro additionally requires a configured credit price for `pro-3d-render`; without one the route answers `503 price_not_configured` before reserving anything. |
| `SCENE3D_LOCAL_ENABLED` | disabled | Allows an installed local scene-authoring engine when Advanced is also enabled. Does not expose a desktop port. While it is off, `blender-local` never appears in the capabilities document, so no client can offer it. |
| `SCENE3D_STAGE_REDIS_URL` | unset | Dedicated storage for durable scene stages. Requires persistent disk, `appendonly yes`, `appendfsync always`, `no-appendfsync-on-rewrite no`, and `maxmemory-policy noeviction`. The host verifies these settings before journal operations and never falls back to the shared queue. |
| `SCENE3D_PRIVATE_BUCKET` | unset | Separate private bucket for retained scene geometry, cameras, native source files, posters and validation reports. Must differ from the public media bucket. Revision and render-delivery pins retain their artifacts independently. Required for scene asset reads; existing revisions remain readable when Advanced authoring is disabled. |
| `SCENE3D_PRIVATE_S3_ENDPOINT` / `SCENE3D_PRIVATE_S3_REGION` | existing R2 settings | S3-compatible endpoint and region for the private scene bucket. No public bucket URL is used. |
| `SCENE3D_PRIVATE_S3_ACCESS_KEY_ID` / `SCENE3D_PRIVATE_S3_SECRET_ACCESS_KEY` | existing R2 credentials | Server-side credentials for the private scene bucket. Prefer credentials restricted to that bucket. |
| `SCENE3D_PRIVATE_S3_FORCE_PATH_STYLE` | existing R2 setting | Enable with `true` or `1` for an S3-compatible store that requires path-style addressing. |
| `EDITOR_PROJECTS_BUCKET` | unset | Cloud: a separate private bucket for video-editor projects saved to an account. Must differ from the public media bucket; its objects are written with no public ACL and are read only by the API, never by URL. Unset: the editor-project routes answer `503 not_available` and the editor keeps saving off. Set to the media bucket, or without usable credentials or endpoint: one error at startup names the variable (`EDITOR_PROJECTS_BUCKET`, never its value) and the routes answer `503 not_available` as if unset. Deletes in this bucket: with `STORAGE_DELETES=skip` the file stays and a warning is logged (`[editor-projects] file kept: storage deletes are off on this deployment (STORAGE_DELETES=skip)`); a delete storage refuses leaves the file and logs a warning (`[editor-projects] file delete failed; left as an orphan`, with the error's name, never the key). Neither is recorded for the daily retry of failed deletes, which covers the media bucket only; such a file is an orphan no project points to. |
| `EDITOR_PROJECTS_S3_ENDPOINT` / `EDITOR_PROJECTS_S3_REGION` | existing R2 settings | S3-compatible endpoint and region for the editor-projects bucket. |
| `EDITOR_PROJECTS_S3_ACCESS_KEY_ID` / `EDITOR_PROJECTS_S3_SECRET_ACCESS_KEY` | existing R2 credentials | Server-side credentials for the editor-projects bucket. Prefer credentials restricted to that bucket. |
| `EDITOR_PROJECTS_S3_FORCE_PATH_STYLE` | existing R2 setting | Enable with `true` or `1` for an S3-compatible store that requires path-style addressing. |
| `RUNTIME_ENV` | `RAILWAY_ENVIRONMENT_NAME`, else `local` | Names this deployment. Only matters when two installs share ONE database but have SEPARATE Redis instances (a staging + production pair): each install's stale-execution sweeps then reconcile only the runs it created or its own orchestrator claimed, instead of marking the other install's healthy executions "orphaned". A film (Film Director pipeline) likewise belongs to the install whose queue last took it, and only that install restarts it. On Railway, `RAILWAY_ENVIRONMENT_NAME` already supplies it — set `RUNTIME_ENV` yourself only elsewhere. Every container of one install (API, workers, orchestrator) must use the SAME value. A [webhook endpoint](./webhooks.md) belongs to the install that created it (only that install lists it, sends to it and can open its secret), so renaming `RUNTIME_ENV` hides the endpoints created under the old name. It also decides which install settles a duplicate subscription: only where the runtime environment is `production` (an install off Railway sets `RUNTIME_ENV=production`) is a second subscription for an account that already has a live one cancelled and its first invoice refunded, and only one the checkout sold within the last seven days; any other is granted nothing, stays recorded as unpaid (`incomplete`) and is left to a person. And it decides which install writes the database's copy of `HIDE_PROVIDER_DETAILS`: only one whose runtime environment is `production` (see [Hiding provider details](#hiding-provider-details-hide_provider_details)). |
| `SCHEDULE_TRIGGERS_ENABLED` | on — except on a Railway environment not named `production` | Whether this install fires scheduled workflows (Schedule Trigger nodes and schedule triggers made through the API). Unset: an install off Railway fires them, and on Railway only the environment named `production` does — a staging environment that shares production's database must not run production users' schedules on its own build. `true` / `1` turns it on anywhere, `false` / `0` turns it off anywhere; any other value stops the API from starting. Two installs that both fire the same database are still safe: each tick is claimed atomically, so only one of them starts the run. Restart to apply |
| `DEFAULT_SEND_COST_CHECK` | `enforce` | Cloud edition only. Before a video run of a model that can be routed is sent to its default provider, its charge is held to what that provider bills for it. `enforce` (the default): a run charged below that cost is stopped before anything is generated, and its hold is returned in full. `report`: nothing is stopped; each such run is logged on one line starting `[default-send-cost] BELOW_COST`, with the model, its price id, its charge and the cost. `off`: no check. Every run the check finds is logged the same way, whichever of the first two is set. A run whose length the model picks is checked at the model's longest length, the length it is priced at. A run with a reference video is checked only where the reference clips' lengths are known and the model's price has no reference dimension; any other is not checked. Any other value stops the API from starting. Restart to apply |
| `CLIENT_IP_HEADER` | unset (Railway: `x-real-ip`, set by the image) | A header your platform's edge proxy uses to state the real client address. Trusted only from `CLIENT_IP_HEADER_FROM` hops — see §3, "How the backend picks the client address". `none` (or empty) switches it off, also on Railway |
| `CLIENT_IP_HEADER_FROM` | unset (Railway: `100.64.0.0/10`) | Comma-separated ranges the edge connects from. Required with `CLIENT_IP_HEADER`: unset (or no valid range) and the API refuses to start; `any` trusts the header from every hop — only safe when nothing but your edge can reach the container |
| `NETWORK_HASH_SECRET` | unset | 32+ characters. Keys the hash under which client networks are stored (free-credit signup checks, report dedup). Unset = plain sha256. Every install sharing one database must use the same value; changing it forgets every recorded network. A value shorter than 32 characters stops the API from starting |
| `DATABASE_URL` | `""` | Direct Postgres URL — used only to apply migrations on boot |
| `RUN_MIGRATIONS_ON_BOOT` | `false` (compose: `true`) | Apply `supabase/migrations` before the API starts; `false` on a managed Supabase project (see 2c) |
| `KIE_API_KEY` | `""` | KIE.ai — broadest media/LLM coverage (or paste it on Install health) |
| `KIE_API_BASE_URL` | `https://api.kie.ai` | Where KIE traffic goes. Point it at an egress proxy — see 12a. **Also moves the Claude/Gemini LLM lanes** |
| `REPLICATE_API_TOKEN` | `""` | Replicate — Flux 2 family, LoRA training |
| `ANTHROPIC_API_KEY` | `""` | Direct Anthropic lane for Claude LLM nodes |
| `GEMINI_API_KEY` | `""` | Direct Google lane for Gemini models — see "Gemini routing" |
| `ELEVENLABS_API_KEY` | `""` | Speech, voices, dubbing, Audio Isolation (Voice Extractor) |
| `ELEVENLABS_BASE_URL` | `https://api.elevenlabs.io` | Where ElevenLabs traffic goes — see 12a |
| `ELEVENLABS_ACCOUNT_VOICES` | `auto` | List the voices of the ElevenLabs account `ELEVENLABS_API_KEY` belongs to (its cloned, generated and professional voices) in the speech voice picker, as **My ElevenLabs voices** (`GET /v1/voices/account`), so they can be used for speech. `auto`: on for community and business installs (the key is the operator's own, and every user of the install sees its voices), off on Nodaro Cloud. `on` / `off` force it. Needs `ELEVENLABS_API_KEY` |
| `FAL_KEY` | `""` | fal.ai-hosted models |
| `HEYGEN_API_KEY` | `""` | AI Avatar / Cinematic Avatar (or run them on the nodaro.ai connection) |
| `BEEBLE_API_KEY` | `""` | Relight & Switch |
| `APIFY_API_TOKEN` | `""` | Web Scrape, Meta Ads, Instagram (or run them on the nodaro.ai connection) |
| `NODARO_API_KEY` | `""` | The nodaro.ai connection by key instead of OAuth (§11) |
| `NODARO_CLOUD_URL` | `https://app.nodaro.ai` | Where the connection talks to; CI points it at an unreachable host |
| `NODARO_ENCRYPTION_KEY` | `""` (compose: generated) | 64-char hex; encrypts pasted provider keys, social connections, stored HTTP credentials (Webhook Output) and [webhook endpoint](./webhooks.md) signing secrets at rest. Without it, registering a webhook endpoint answers `503 encryption_key_missing` |
| `HEYGEN_CATALOG_REFRESH_HOURS` | `24` | How often the shared HeyGen preset catalog is refreshed |
| `VOICE_LIBRARY_REFRESH_HOURS` | `6` | How often the platform's copy of the shared Voice Library (what `GET /v1/voices/library/facets` counts) is walked again; needs `ELEVENLABS_API_KEY` |
| `REPLICATE_WEBHOOK_SECRET` | `""` | Cloud edition — LoRA training callbacks; unset = webhook fast-fails 503 |
| `R2_ENDPOINT` · `R2_FORCE_PATH_STYLE` · `R2_ACCOUNT_ID` · `R2_ACCESS_KEY_ID` · `R2_SECRET_ACCESS_KEY` · `R2_BUCKET_NAME` · `R2_PUBLIC_URL` | bundled MinIO (compose); outside compose `R2_BUCKET_NAME` defaults to `scenenode-assets` — always set it to your bucket | Object storage — see 2d |
| `R2_REGION` | `auto` | S3 region. `auto` suits Cloudflare R2 and MinIO ignores it; set a real one for Supabase-local (`local`), DO Spaces (`nyc3`, …) or AWS — they reject `auto` |
| `STORAGE_OBJECT_ACL` | `""` (header omitted) | Canned ACL stamped on every uploaded object. For S3-compatible stores that cannot take a bucket policy — e.g. DO Spaces refuses `PutBucketPolicy` to a bucket-scoped key. See 2d |
| `R2_PUBLIC_FALLBACK_DOMAIN` | `""` | A second public host for assets (e.g. the raw `pub-<id>.r2.dev` beside a CDN domain) |
| `SITE_ASSET_ARCHIVE` | `auto` | Keeps every build's styling files (CSS, fonts, images under `/assets/`) in storage under `site-assets/`, so a page an earlier deploy served — a session replay, a tab left open — still gets its stylesheet at its original URL. Each boot copies the build's files once; nothing deletes them. `auto` = on for a production Cloud server only (`NODE_ENV=production`, as the image sets — never a developer's checkout); `on` / `off` decide for any edition. Needs storage configured. |
| `R2_SHARED_WITH_RELAY_TARGET` | `false` | Set `true` ONLY when `R2_PUBLIC_URL` names the same bucket the instance's relay target (`NODARO_CLOUD_URL`) writes to. It keys on the SOURCE URL, not on the lane: **any** source URL that is already an object in this bucket is then referenced in place instead of being copied under a second key. That covers relayed outputs — which this instance also stops deleting and stops counting against its quota, because another instance created them — and it covers non-relayed sources too: the `save-to-storage` node stores a reference rather than an independent copy when its input is already in the bucket, so deleting that input's library item removes the object the save node points at. Strict parse: only `true` / `1` enable it |
| `KEEP_USER_MEDIA` | `false` | Cloud: `true` keeps every user's media whatever their plan: the nightly cleanups of free-plan media and of media after an ended subscription do nothing. The Trash and temporary files are still cleaned. Set it on the API service before users start paying for themselves on a deployment that had a payer ([Direct billing](./direct-billing.md)) |
| `STORAGE_DELETES` | `on` | `skip` makes this install delete nothing from storage. Every delete (a user's or an administrator's permanent delete, the retention cleanup, a run's own cleanup, the retained snapshots' collection, the cleanup of `SCENE3D_PRIVATE_BUCKET` and of `EDITOR_PROJECTS_BUCKET`) is skipped with a warning in the log (`storage deletes are off on this deployment`) and the file stays. Everything around the delete still happens: rows are removed, and links and storage quotas are updated as before. Nothing is recorded for the daily retry of failed deletes, which does not run, and a content restriction moves no file to or from the `evidence/` prefix (each key is recorded as skipped). A job's own files that a content policy withholds (a blocked result, a held result that is rejected or expires, or a held job its owner cancels) are made private instead, with the canned ACL `private`, where objects are public by their own ACL (`STORAGE_OBJECT_ACL` set): the file stays, and its URL no longer reads it. Where objects are public by a bucket policy, or the store has no object ACLs (R2), those files stay as they are; a file whose ACL change fails is logged with its job and left as it is. For a deployment that shares its media storage with another deployment but runs on its own copy of the database, for example a staging environment restored from production: its rows name files the other deployment still references. `on`, unset or blank deletes as before; any other value stops the API from starting. Restart to apply |
| `DELETED_JOB_FILE_REMOVAL` | `off` | Whether a job deleted for good (the Trash's delete forever, the purge 30 days after a delete, deleting its workflow or project) takes its result files with it. `off`, unset or blank: its preview, images, thumbnails, audio and other result files stay in storage and nothing is given back for them, as in every release before this setting; a video's kept original and raw clip are still removed unless something uses them, and their storage is still given back. Nothing is put on the daily retry list of failed deletes ahead of a check, and the daily retry leaves every record of a deleted job's file (source `job-delete`) exactly as it is, for an install sharing the database that has the removal on, or for this one once it is: while it is off here and on nowhere else, a kept original whose delete failed is not tried again. `on`: each result file is removed too when nothing still names it, and its size comes off its owner's storage use once (see [the files a job deleted for good leaves behind](design/deleted-job-files.md)). Set it on every service of the install (the API and every worker read it on their own); each process logs the mode it runs at boot (`a job deleted for good takes its result files with it` or `leaves its result files in storage`). The file names the check reads are kept up to date in either mode. Leave it off until two things are done. First, the indexes the check reads are all built and valid: the migrations build them for a few places only, and the rest are built afterwards without blocking writes (see [2c-1](#2c-1-the-file-name-indexes-built-after-the-migrations)). Second, the stored-names backfill has finished: the background pass (`STORED_FILE_NAMES_*`, below) has read every job, run and app run written before the release, so no rows are left unread beyond the few written since the pass last ran, and no row is marked too large, or each one is understood (while one exists, no deletion removes any file: each stays on the retry list, checked again daily up to five times, then left in storage; see [turning it on](design/deleted-job-files.md#turning-it-on)). On a staging and a production service sharing one database, both are done once; then turn this on on staging first. Until then a check may scan the tables whose indexes are missing, and a check that cannot finish keeps every file it was asked about; while many rows' names are unread the check waits for a later pass, and while a row is too large no file is removed (each is checked again later, as above). Nothing is removed wrongly either way. Has no effect while `STORAGE_DELETES=skip`. Any other value stops the API from starting. Restart to apply |
| `CONTENT_CHECK_HOLD_FILES` | `off` | Whether a result the content check blocks keeps its files for 7 days for an admin's review instead of losing them at once. Set it on EVERY service of the install (the API, which runs the reconcile cron and the admin route, and every worker). `off`, unset or blank: nothing is held or copied, and the files are deleted at once as before. `on`: each file the blocked job made is copied privately under the `held/content-check/` prefix of the media bucket, at a key with a random part nobody can guess, then deleted from its public address as before. Admin → Content Check offers them on the blocked check until they expire, and every view is recorded in the admin log first. A block the checker marked severe is never held. Held files do not count against their owner's storage. Either way, every content-check blocked result's public addresses are dropped from the edge cache when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID` are set, last, after the block's refund or kept charge, within 15 seconds in all; with this off, an unconfigured purge says nothing and a failed one is a single warning in the log (with it on, both are alerts and reports). Whatever this says, the reconcile cron finishes a hold a crash interrupted and deletes held files 7 days after their block. **Keep it `off` until every item of [the held files checklist](#held-files-checklist) is done**, and keep the edge rule for `/held/*` in place as long as anything exists under `held/`. Has no effect while `STORAGE_DELETES=skip`. Any other value stops the API from starting. Restart to apply |
| `STORED_FILE_NAMES_FILLER` · `STORED_FILE_NAMES_INTERVAL_MS` · `STORED_FILE_NAMES_PAUSE_MS` · `STORED_FILE_NAMES_PASS_STORED_BYTES` · `STORED_FILE_NAMES_MAX_TEXT_BYTES` | `on` · `30000` (1000 to 86400000) · `100` (0 to 60000) · `67108864` (64 MiB) · `67108864` (64 MiB, at most 256 MiB) | The API's background pass that records the names of the stored files each finished job, workflow run and app run holds, which is what a deletion checks before it removes a file. A write to one of those rows marks it unread; every `STORED_FILE_NAMES_INTERVAL_MS` the pass reads unread rows, a page at a time, on a worker thread of its own, and records their names. `STORED_FILE_NAMES_PAUSE_MS` is the pause between its database calls, and between two slices of one large row (before the call that keeps its claim on the row, which the next slice's call follows at once); `STORED_FILE_NAMES_PASS_STORED_BYTES` is how much stored data one pass may take on before it stops until the next; `STORED_FILE_NAMES_MAX_TEXT_BYTES` is the longest text of one row it reads; a large row is read 8 MiB of text at a time, keeping only the names it finds and renewing its claim on the row before each slice after the first, and only one large row is read at a time across every replica; small rows are read together, under 8 MiB of text per call; one that does not fit is then read on its own, still whole, and only one that does not fit a call of its own either is read the large row's way, once no other large row is being read (if one is, the row is left for a later page, which hands it out as a large row in its turn: it is not counted as a failure and waits no longer for it); a row written while it is being read, or whose claim has run out, is simply read again later. Only size marks a row too large: a text longer than that, a row stored larger than 2 MiB, or a row whose names, once the database has answered, take too long or too much memory to pick out (read on its own; when several small rows read together hit that limit, each is tried again later on its own). While such a row exists, no deletion removes any file it was asked to remove, whatever the row names: those files stay on the storage-delete retry list and are checked again each day, up to five times, and a file still waiting then stays in storage. The row stops being too large when it is written again or deleted. Any other failure, including a read that runs out of time or stops before the database has answered, is tried again later, waiting longer each time (up to 6 hours). Raise the pause or lower the per-pass size to slow the pass; `STORED_FILE_NAMES_FILLER=off` pauses it: unread rows wait, a deletion reads the few left unread itself, and while many are unread a deletion that needs them is put off and tried again later, never made without the check. Runs in every edition and on every replica (rows are claimed, so no two replicas read the same row); a replica that is stopping (a deploy) hands its claimed rows back within a few seconds, nothing recorded and nothing counted as a failure, so another replica reads them, the large one included, at once instead of after their claim runs out (10 minutes). A value that is not a whole number in its range is the default. Logs counts only (`filled`, `tooLarge`, `left` per place). Restart to apply |
| `MAX_CONCURRENT_NODES_PER_EXECUTION` | `6` (max 20) | Nodes one workflow run may execute at once — the self-host parallelism ceiling. Limits one run while lanes are not enforced; ignored once they are (see [Concurrency lanes](#concurrency-lanes)) |
| `LANE_PROVIDER_PER_USER` · `LANE_LLM_PER_USER` · `LANE_LOCAL_PER_USER` · `LANE_RUN_PER_USER` | `12` · `24` · `24` · `12` (1 to 500) | Community and Business — how many jobs of each lane one person runs at once. See [Concurrency lanes](#concurrency-lanes) |
| `LANE_QUEUE_TIMEOUT_MINUTES` · `LANE_LIVE_WAIT_MINUTES` | `120` (5 to 1440) · `10` (1 to 60) | How long a queued job, and a request answered while you wait, may wait for a free slot. See [Concurrency lanes](#concurrency-lanes) |
| `LANES_ENFORCED` | off | Whether jobs wait for a free slot in their lane, where the Admin lanes switch has no value for this environment (the switch wins once set). Strict parse: only `true` / `1` enable it. **Has no effect in this release:** concurrency limits cannot be turned on yet, so lanes stay off whatever it is set to. See [Concurrency lanes](#concurrency-lanes) |
| `ORCHESTRATOR_DISPATCH_WIDTH` | `50` (1 to 500) | Nodes one run may hand out at once while lanes are enforced, replacing `MAX_CONCURRENT_NODES_PER_EXECUTION` there (the lanes then do the limiting). Lanes cannot be turned on in this release, so it changes nothing yet. See [Concurrency lanes](#concurrency-lanes) |
| `LANE_SERVER_COORDINATOR_SHARE` · `LANE_SERVER_USER_SHARE` | `0.4` (0.1 to 1) · `0.25` (0.05 to 1) | Shares of a server's background worker pools: what coordinating jobs may hold of the media worker pool, and what one person may hold of each pool |
| `VIDEO_WORKER_CONCURRENCY` | `50` | BullMQ concurrency of the media worker (I/O-bound) |
| `VIDEO_WORKER_SCRAPE_CONCURRENCY` | `10` (1 to 200) | Background scrapes (Web Scrape and Meta Ads Library scrape answered with a job id, Site Capture, Instagram scrape) one media-worker process runs at once. Past it a scrape waits on the queue without taking a worker slot, and starts when one of that process's scrapes ends |
| `EXTEND_VIDEO_STORES_TASK` | `off` | Whether an Extend Video run on Seedance 2.5, Seedance 2.5 Flash, Seedance 2.0, HappyWan, HappyWan Prime or Kling 4.0 stores its provider task on the job before it waits for the clip. `on`: a media worker that restarts mid-render, or the background check once no worker is left, finishes that task (fetches the clip, joins it to the source, delivers it) instead of sending and paying for the request again. `off`, unset or blank: the request is sent exactly as before this setting, and nothing is stored for a restart to finish. A task stored while it was on is still finished after it is turned off. Set it on the media worker service (only that process reads it); it logs the mode it runs at boot (`a followed Extend Video stores its provider task` or `stores no provider task`). Turn it on only when every process that runs a video worker or the background check against the same database (each environment that shares it included) runs a release that finishes such a task, and in staging before production. While it is on anywhere, or while a processing Extend Video job still holds a stored task, never roll any of those processes back below that release: turn it off first and let the running jobs finish. Any other value stops the service from starting. Restart to apply |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | unset (Railway's default window) | Railway only: the SIGTERM → SIGKILL window of a replaced container. The media worker reads the same variable and drains for that long minus 5 seconds, so a long model call already in progress (a [3D Render Pro](nodes/composition/pro-3d-render.md) planning or review step can take up to 6 minutes) finishes and is saved before the job moves to the new container. Set it to `420` on a service that runs 3D Render Pro. Unset, the worker keeps its 25-second drain. The container only stays up as long as work is still running |
| `PLUGIN_DAEMONS_IN_CONTAINER` | unset | Cloud edition, read by `start.sh` only — `true` runs the [plugin daemon host](#plugin-daemon-host-cloud) inside the app container, supervised like the workers. Only while the app runs ONE replica; the alternative is its own service. Never both |
| `PLUGIN_DAEMONS_PORT` | `9100` | Cloud edition — the plugin daemon host's internal listener. `GET /health` answers openly (for the platform's health probe); every other route requires `INTERNAL_ORCHESTRATOR_SECRET`. Never give it a public domain |
| `PLUGIN_DAEMONS_HOST` | `::` (in-container: `127.0.0.1`) | Bind address of that listener. As its own service, `::` accepts IPv4 and IPv6 (a private network may resolve over IPv6 only); inside the app container `start.sh` binds loopback, since the API reaches it on `127.0.0.1` |
| `PLUGIN_DAEMONS_URL` | `http://127.0.0.1:9100` | Where the API reaches the plugin daemon host — a bare http(s) origin (no credentials, path or query; boot refuses anything else, since every request to it carries the internal secret). The default suits the in-container setup; when the host runs as its own service, point it at that service's private address (on Railway: `http://<service>.railway.internal:9100`) |
| `ORCHESTRATOR_CONCURRENCY` | `20` | BullMQ concurrency of the orchestrator (I/O-bound) |
| `RENDER_WORKER_CONCURRENCY` | `2` (max 10) | Remotion renders in parallel — each is a headless Chrome. Every render's tabs and encoder count toward the container's process limit; see [The process limit](#the-process-limit) |
| `RENDER_WORKER_IN_CONTAINER` | `true` | Read by `start.sh` only: which programs the container runs. `true` — everything, the render worker included. `false` — everything but the render worker, for an app whose renders run in a container of their own. `only` — the render worker and nothing else: that container. Any other value stops the container before it starts anything. See [The render worker as its own service](#the-render-worker-as-its-own-service) |
| `REMOTION_CONCURRENCY` | `2` for 3D scenes; for other compositions half the CPUs, at most `4` | Browser tabs per render. An explicit value overrides both paths (the renderer refuses more tabs than CPUs). Each tab is a browser process with threads of its own, and all of them count toward the container's process limit; see [The process limit](#the-process-limit). |
| `FFMPEG_CONCURRENCY` | `4` (max 32) | Concurrent ffmpeg processes across every ffmpeg node. Every ffmpeg the backend runs is given the container's CPU quota (cgroup `cpu.max`, rounded up) as its decoder, filter and encoder thread counts: left to itself, ffmpeg counts every core of the host, and under a quota that multiplies the video encoder's memory. With no quota below the host's core count, ffmpeg picks its own counts as before |
| `FFMPEG_MEMORY_RESERVE_MIB` | `2048` | Memory kept back from ffmpeg for the backend's own processes and the rest of the container. Every ffmpeg reserves its predicted peak memory from a budget of (memory limit − this) × `FFMPEG_MEMORY_HEADROOM` before it starts, and gives it back when it ends; a launch that does not fit waits for one that does (it never fails), and one larger than the whole budget runs alone. The prediction follows the picture size, the segment count and the thread counts the ffmpeg runs with. The memory limit is the container's (cgroup `memory.max`). A container runs several backend processes (API, worker, render worker, orchestrator) under one limit, so they spend ONE budget between them — see `FFMPEG_MEMORY_LEDGER`. The default covers an idle container's measured memory use (1.66 to 1.9 GB, page cache included). On a 7,629 MiB container the defaults give 5,022 MiB, and on a 32,000,000,000-byte one 25,622 MiB — two dense 4K Apply EDL chunks on the small box then run one after the other instead of together. The slot count above still applies, per process |
| `FFMPEG_MEMORY_HEADROOM` | `0.9` | Share, in (0, 1], of (memory limit − reserve) that running ffmpeg processes may reserve together |
| `FFMPEG_MEMORY_LIMIT_MIB` | unset (the host's memory) | The memory limit to assume when the container has none (cgroup `memory.max` is `max`, or unreadable). Never treated as unlimited: unset, the host's total memory is used |
| `FFMPEG_DEFAULT_PEAK_MIB` | unset (393 + 22.9 × threads MiB) | One fixed figure, in MiB, for an ffmpeg launch that does not predict its own peak. Unset, such a launch reserves 393 + 22.9 × the thread count it runs with (1,126 MiB at 32 threads). Apply EDL predicts each picture slice, and the post-download re-encode predicts itself, from picture size, segment count and threads; everything else uses this. A yt-dlp download that may re-encode (a section cut at keyframes, an audio conversion to mp3) holds one slot for as long as it runs and reserves like a launch that predicts itself: yt-dlp starts its own ffmpeg, which is given the same thread counts as every other ffmpeg, and the reservation follows the requested format's resolution (4K when none is requested; a small fixed figure for an audio-only conversion). Plain downloads (merge into mp4, thumbnail) are not held. Time spent waiting for a slot or for memory never counts against an import's own time limit |
| `FFMPEG_MEMORY_LEDGER` | `redis` | Where the ffmpeg memory budget is spent. `redis`: ONE budget shared by every backend process of the container through the Redis the queues already use (keys `ffmpeg:mem:{<container id>}:…`; the container id is `RAILWAY_REPLICA_ID`, else the hostname, so other replicas and containers never share it). Each reservation is a lease that its process renews while ffmpeg runs and that expires within 30 s if the process dies. `local`: this process spends the whole budget alone — for a deployment that runs one backend process per container |
| `FFMPEG_MEMORY_LOCAL_SHARE` | `0.5` | Share, in (0, 1], of the ffmpeg memory budget ONE process may spend while the shared ledger is unreachable (Redis down or not answering within 2 s). The process logs once per outage and keeps working inside that share; it never waits on a dead Redis. Half, because the heavy renders run in two of a container's processes (the video worker and the render worker), so half each never sums past the whole; the API process's lighter in-process launches are the residual |
| `DOWNLOAD_SLOT_LEDGER` | `redis` | Where the per-account cap on running video downloads (4 at once) is counted. `redis`: ONE count shared by every backend process and replica through the Redis the queues already use (keys `download:slots:{<account id>}`), so a download started from the editor or an app's page and one a run starts on the server count against each other. Each running download holds a lease that its process renews while it runs and that expires within 30 s if the process dies. If Redis is unreachable the cap is counted per process until it answers. `local`: this process counts its own downloads only — for a deployment that runs one backend process |
| `SHARE_SITE_ORIGIN` | `https://nodaro.ai` | The site share links live on (see [API integration § 4h](./api-integration.md#4h-share-links)). The address people share is `<origin>/s/<token>`: that site forwards it, for every client, to this server's `/s/<token>`, the link's preview card, whose `og:url` and canonical name it; the card sends people on to `<origin>/shared/<token>`, the page that shows the link. An http(s) origin with no path (a trailing slash is allowed); anything else reads as the default. That site has to forward `/s/<token>` here and serve the page at `/shared/<token>`. A staging environment names its own site (e.g. `https://next.nodaro.ai`). Restart to apply |
| `MCP_PUBLIC_URL` | `""` = the Nodaro Cloud host | Public base of the MCP host when it differs from `PUBLIC_URL`; self-hosters serving MCP on their main host set it equal to `PUBLIC_URL`. A Business/Cloud deployment with no host to spare for MCP can serve it by path instead: see [MCP by path](#mcp-by-path-no-dedicated-mcp-host) |
| `MCP_DYNAMIC_REGISTRATION` · `MCP_DCR_ALLOWLIST` | `open` · unset (in `allowlist` mode: the MCP clients the app names, plus OpenAI, Gemini, Gemini CLI and MCP Inspector) | RFC 7591 dynamic client registration for MCP clients (`open` · `allowlist` · `off`), and the `client_name` allowlist consulted in `allowlist` mode — see §10. The default was `allowlist` until 2026-12-03: an install that wants that kept sets it |
| `MCP_ALLOWED_CLIENT_IDS` | `""` = no list | Comma-separated `client_id`s of developer apps (`app_…`) that may use the MCP endpoint. Set: MCP takes only tokens issued to a listed client, the sign-in refuses any other client that asks for MCP before the consent screen, and dynamic registration answers as `off`. A malformed entry (anything but `app_` + 32 hex, including a self-registered `ndr_dcr_…` id) stops every backend process at boot. See [MCP only through your own client](#mcp-only-through-your-own-client) |
| `MCP_ASSERTION_EXCHANGE_CLIENT_IDS` | `""` = off | The listed client(s) — each also in `MCP_ALLOWED_CLIENT_IDS`, or the boot stops — that may exchange a signed assertion from the deployment's own identity provider for an MCP token for any person it names, **with no consent click** (`POST /v1/oauth/token`, the RFC 7523 jwt-bearer grant). Also needs one `EXTERNAL_SSO_PROVIDERS` entry with an `exchangeAudience` (the boot stops without one). Read the security note first: [MCP without a consent click](#mcp-without-a-consent-click-the-assertion-exchange) |
| `MCP_ASSERTION_EXCHANGE_TOKEN_TTL_SECONDS` | `3600` | How long a token from that exchange lives, in seconds: 300 to 86400 (anything else stops the boot; blank = the default). Never the 90 days of a consent token — the application exchanges again whenever it needs one |
| `FIGMA_PLUGIN_OAUTH_CLIENT_ID` | `""` = plugin connect off | client_id of the developer app the Figma plugin connects through; the app must list `<PUBLIC_URL>/v1/oauth/plugin/callback` in its redirect URIs and request `jobs:read`, `assets:read`, `assets:write`, `credits:read` — see the [plugin connect handshake](./oauth-flow.md#plugin-connect-handshake-figma) |
| `COMMUNITY_CONNECT_ENABLED` | off | **Cloud side only** — accept community-instance connections |
| `PLATFORM_OWNER_EMAIL` | `""` | Business/Cloud — the super_admin no other admin can demote; empty = none |
| `PLATFORM_OPERATOR_EMAILS` | `""` | Comma-separated emails allowed to reach the **money** admin routes (credit grants, tier/role changes, model pricing and cost settings) on a deployment that sets `billing.payerAccount`, or whose only sign-in is SSO. Those routes additionally require a non-federated account, so an identity the deployment's own SSO provider asserts can never reach them — and on such a deployment an SSO assertion for an address on this list is refused rather than newly linked, so the operator account cannot become federated and lock itself out (an operator account already linked to the provider is unaffected). Empty falls back to `PLATFORM_OWNER_EMAIL`; empty with no owner closes the money routes to everyone. Inert on a deployment with no payer account that offers another sign-in than SSO, except where the deployment hides its provider details (`HIDE_PROVIDER_DETAILS`): there the admins it names, and no one else (not `PLATFORM_OWNER_EMAIL`), decide a run held for its settlement, payer or not. |
| `ADMINS_MANAGE_BILLING` | unset | `true` lets every administrator add credits and change prices, plans and roles on a deployment without a payer whose only sign-in is SSO. Unset, only the operators in `PLATFORM_OPERATOR_EMAILS` may. They sign in with a password at `/login?billing=1`, on an account that is an admin, has confirmed its address and is not linked to the SSO provider; this sign-in needs the address in `PLATFORM_OPERATOR_EMAILS` itself, not only in `PLATFORM_OWNER_EMAIL`. It changes nothing while `billing.payerAccount` is set |
| `HIDE_PROVIDER_DETAILS` | off | Made for a white-label deployment whose admins are a customer's people. `true` or `1` hides from everyone who uses the deployment, its admins included, which provider served each generation, what a generation cost the platform, and the routing between providers: those admin screens are not served (a 404), the admin answers that include them leave them out, and every error a user or an admin reads says "the provider" instead of a provider's name. What runs is unchanged: routing, prices and charges work the same either way. `false`, `0`, unset or blank changes nothing; any other value stops the API from starting. Set it on every service of the deployment (the API, which also serves the site, and every worker); a self-hosted install also sets `RUNTIME_ENV=production` so the database side applies. See [Hiding provider details](#hiding-provider-details-hide_provider_details). Restart to apply |
| `SITE_ANALYTICS_SERVICE_ACCOUNT_JSON` · `SITE_ANALYTICS_GA4_PROPERTY_ID` · `SITE_ANALYTICS_SEARCH_CONSOLE_SITE` | `""` (the page explains the setup) | Business/Cloud — the admin panel's **Site Analytics** page: the site's Google Analytics traffic and Search Console search data, read on the server so every admin sees them without a Google login. In order: the key file of a Google service account (the JSON as downloaded, or its base64), the GA4 property **number** (not the `G-…` measurement id), and the Search Console site as Search Console names it (`sc-domain:example.com` or `https://example.com/`). One-time setup: turn on the Google Analytics Data API and the Google Search Console API in the service account's project, add its email as a **Viewer** on the GA4 property, and add it as a user (Restricted is enough) on the Search Console site. Read on first use, so a wrong value shows on the page instead of stopping the API |
| `ANALYTICS_WAREHOUSE_SERVICE_ACCOUNT_JSON` · `ANALYTICS_WAREHOUSE_PROJECT_ID` · `ANALYTICS_WAREHOUSE_DATASET` · `ANALYTICS_WAREHOUSE_LOCATION` | `""` (nothing is copied) · `""` (the key's own project) · `analytics` · `EU` | Cloud only — the BigQuery dataset the nightly run copies the customer numbers' rows to: see [Customer numbers (Cloud)](#customer-numbers-cloud). In order: the key file of a Google service account (the JSON as downloaded, or its base64), the Google Cloud project's id, the dataset's name (lower case letters, digits and `_`), and where it is kept (`EU`, `US` or a region such as `europe-west1`), which cannot be changed once it exists. The numbers themselves need none of these. Read on first use, so a wrong value shows on Admin → Numbers instead of stopping the API |
| `CLARITY_EXPORT_TOKEN` | `""` (not read) | Cloud only — Microsoft Clarity's own daily totals, beside the customer numbers: the Data Export API token of the site's project (Clarity → Settings → Data Export; a project admin makes it). Four of the ten requests a day are used, once a night; nobody is named in them |
| `GA4_MEASUREMENT_ID` · `GA4_API_SECRET` | `""` (nothing is sent) | Cloud only — purchases in the site's Google Analytics. Every settled Stripe payment (a plan's first payment, its renewals and plan changes, a credit pack, a credit load, an auto-recharge) is sent to GA4 as a `purchase` through the Measurement Protocol, once per payment, with the account's internal id as the GA user id, and — when the checkout started in the browser — joined to the visit that started it (the visit's GA ids, and the country and device type of the browser that opened the checkout, are kept on the Stripe payment). Each purchase is stamped with the time Stripe settled it, so a late webhook still lands on the right day (up to GA4's 72-hour limit). A browser checkout that arrives without the GA ids still goes ahead, and the server logs a warning naming the page it came from: its purchase reaches GA4 under a stand-in id and shows as Unassigned. In order: the GA4 measurement id (`G-…`), and a Measurement Protocol API secret of that web stream (GA Admin → Data streams → the stream → Measurement Protocol API secrets). Both are needed; either empty, or a malformed id, sends nothing. Test-mode payments are never sent |
| `EXTERNAL_SSO_PROVIDERS` | `""` (SSO off) | Trusted external identity providers, as inline JSON or `@/path/to/file.json`. Unset ⇒ no SSO button (`GET /v1/sso/providers` answers an empty list) and every per-provider route answers `404 unknown_provider`. A malformed value **fails the boot loud** (never silently disables auth). Shape + linking rules: [External SSO](./sso.md) |
| `EXTERNAL_SSO_LINK_EXISTING` | `false` | Whether a verified-email assertion may link to a **pre-existing** account not already SSO-linked. Default `false` is takeover-safe; `true` links only when the IdP also asserts a verified email. One account is outside the flag: a deployment's own `billing.payerAccount` links on its first verified assertion either way. See [External SSO](./sso.md#account-linking-rules) |
| `KIE_UNIQUE_ID` | `""` | Cloud — KIE account id for the credit audit |
| `STRIPE_SECRET_KEY` · `STRIPE_WEBHOOK_SECRET` | `""` | Cloud only — billing; ignored on community/business |
| `STRIPE_PUBLISHABLE_KEY` | `""` | Cloud only: the Stripe publishable key (`pk_live_…` / `pk_test_…`, the same mode as `STRIPE_SECRET_KEY`) that `GET /v1/billing/plans` hands to apps for the in-page payment form; unset, `VITE_STRIPE_PUBLISHABLE_KEY` is read; neither (or a value that is not a publishable key of the secret key's mode): `stripePublishableKey` is `null` and apps use the Stripe Checkout page. Restart to apply. Covered by `STRIPE_REQUIRE_TEST_MODE`. |
| `PAYG_WEB_BLOCK_ENABLED` · `PAYG_WEB_BLOCK_EXEMPT_USER_IDS` | off · `""` | Cloud only — pay-as-you-go web block and its grandfathered accounts, comma-separated. Not combinable with a `billing.payerAccount` whose effective grade is `free` or `payg`: the pool is resolved at the payer's tier, so the API refuses to boot (`PAYG_WEB_BLOCK_ENABLED is on and the deployment payer's effective tier is …`) rather than refuse every run — put the payer on a paid subscription or leave the flag off |
| `AUTO_RECHARGE_ENABLED` | off | Cloud only — auto-recharge kill switch: it guards the trigger + charge path only, while webhook provisioning stays on so in-flight payments still settle |
| `HOSTED_DEPLOYMENTS` | unset | Cloud only — the dedicated deployments whose billing status `/admin/hosted-deployments` shows: a JSON array of `{ "name", "url", "key" }`, where `url` is the deployment's https origin and `key` a **read-only** billing integration key (`ndr_bill_ro_…`) minted on that deployment's `/billing-admin`. An entry with any other key, or a non-https URL, is refused and shown as misconfigured — never called. The page reads each deployment's `GET /v1/deployment-billing/balance` (pool, monthly spend, low balance, auto top-up), cached for a minute. |
| `HEADER_VERSIONS_PRODUCTS` · `HEADER_VERSIONS_GITHUB_TOKEN` | `""` (the page lists nothing, and explains the setup) | Cloud only — the admin panel's **Header versions** page: which version of the shared header each product's live and test site serves, beside the newest release, and what each newer release brought. In order: the products, a JSON array of `{ "id", "label", "repo", "production", "staging", "source", "icon"? }` (`repo` as `owner/name`, the two hosts bare, `source` `lockfile` — the version is the deployed commit's lockfile — or `site-file` — the site publishes it at `/shell-version.json`, as this app's cloud build does; `icon`, optional, names the product's picture on the page — one of the names in `frontend/src/ee/app/(admin)/admin/header-versions/product-icon.tsx`, else its first letter is drawn); and a read-only fine-grained GitHub token with **Contents** and **Deployments** read access to those repositories and the header's own. The server reads each environment's last successful deployment and the version that commit installs, and each newer release's merged changes between its tag and the one before (said in plain words by a model once per release, a platform cost). It also shows the header repository's own explanations of how the header works, read from its default branch, and asks each of the header's world links what it answers. Where each site's worlds row leads comes from the file the site publishes at `/shell-worlds.json` (`{ "worldsRow": true, "worldHrefs": { "<world>": "https://…" or "/path" } }`), and every address a site leads to is asked too, once per check; a site without the file (this app's own, whose hosted header holds its links itself) is shown as not reported. Without the token only the sites' own files answer |
| `ORGS_ENABLED` | off | Cloud only — multi-tenant organizations (schools / teams) rollout gate. Ships dark; the schema migrations run in every edition regardless |
| `MCP_ENABLED` | off | Serve the MCP endpoint (§10) |
| `MCP_TOOLS_BUILT_ONCE` | off | **Experimental.** Build the MCP endpoint's tools once per kind of request instead of on every request; see [Building the MCP tools once](#experimental-building-the-mcp-tools-once) |
| `EDITOR_AGENT_FEATURES` | unset (none) | Cloud only — the editor agent features this install offers, as a comma list of names (any case; spaces, blanks and repeats are ignored). `crew` turns on the MCP tools `editor_set_crew` and `editor_show` (an agent declares the crew it works with in a person's editor tab and shows what each of them does there; see [Editor session tools](./mcp/tools.md#editor-session-tools)), with the routes only they reach: `PUT /v1/editor-agent/internal/sessions/:sid/crew` and the `show` command. Unset or blank, neither tool exists for any connection, `get_editor_session` names no crew, the crew route is not registered (a call finds no route, `404`), a `show` command is refused as a kind the route does not know (`400 validation_error`), and the tool list of every grant is exactly what it was before these tools existed. The editor panel needs nothing either way: with no crew declared and no show sent it draws nothing new. Turned off after it was on, it also takes away a crew already declared: the pairing, the rejoin (after a reload) and the stream hand the tab an empty crew, and the panel stops drawing it. An open stream is not told by itself; the restart that applies the setting ends it, and when the tab's stream reconnects (it tries by itself after 1, 2 and 5 seconds, then every 10 seconds until the server answers) its first event is the empty crew. A stream still held by a process running the old setting (during a rolling update) keeps the crew until that process stops. The stored crew is left as it is: turned on again while its session lives (24 hours at most), the tab is handed it again at its next stream connect or rejoin. `runs` turns on Edit with AI runs an agent starts in the person's editor tab, within a spending limit only the person allows in the editor's panel (see [Editor agent sessions](./api-integration.md#18c-editor-agent-sessions-cloud-edition), **Edit with AI runs an agent starts**): the runs' routes (`/v1/editor-agent/internal/sessions/:sid/runs…` for the agent, and `/v1/editor-agent/sessions/:sid/runs/:rid`, `/limit`, `/limit/lower`, `/held-run` and `/person-run` for the tab), the four run commands, and the MCP tools that reach them: `editor_run_ai_edit`, `editor_get_run`, `editor_answer_run` and `editor_stop_run` (see [Editor session tools](./mcp/tools.md#editor-session-tools)). Unset or without `runs`, none of those tools exists for any connection, none of those routes is registered (`404`), a tab's run commands are stored as kinds the server does not know, so none is ever sent, the commands route refuses them (`400 validation_error`, as it always has), `get_editor_session` names no run, and the tool list of every grant is exactly what it was before these tools existed. Turned off after it was on (a kill switch), no run can be quoted, started, answered, stopped or read from then on, and a run waiting for the person cannot be allowed (its Allow finds no route, so it never starts). A run already going is stopped too: the server ends it `interrupted` (`reason: "runs_off"`, keeping what was debited for it against the person's limit; a job it started is still charged as it settles), and an editor tab that says it runs these commands is told with its next heartbeat (`agentRuns: "off"`, said with every heartbeat while runs are off) and when its stream attaches (`editor_agent_runs_off`), and stops every run an agent started; a run the person started in the panel is never touched. Until the tab hears it, a job request that names such a run is refused (`409 run_part_refused`, reason `runs_off`, before anything is read or held), and the tab stops the run on that answer too; a request that names no run is never looked into. Where runs are on, a tab that names a run command is told the session's spending limit (`runLimit`) with its pairing, its rejoin and every heartbeat; where they are off it is never told one. A tab that names no run command sees nothing new; a tab that names one is told runs are off with each heartbeat, whether or not its session ever had a run, while its stream says nothing new unless it attaches with a run still going. The runs' records stay stored with the session; when it ends, they are kept read-only for the hour an ended session is kept, and the limit and the quotes are deleted. `projects` turns on an agent's reads of the person's editor projects without an open tab, and sessions opened on a named version of a project (see [Editor agent sessions](./api-integration.md#18c-editor-agent-sessions-cloud-edition), **The person's projects, and a session on a version**): the routes `GET /v1/editor-agent/internal/projects` and `GET /v1/editor-agent/internal/projects/:id` (reached only through the MCP server, like every route of the agent's side), a `version` when a session is opened (its link names it, and the editor asks the person whether to restore it), and what the editor tab reports the person chose, with its pairing; and the MCP tools that reach them: `list_editor_projects` and `get_editor_project`, and the `version` argument of `open_editor_session` (see [Editor session tools](./mcp/tools.md#editor-session-tools)). Unset or without `projects`, neither tool exists for any connection, `open_editor_session` takes no `version` and its description and `get_editor_session`'s read exactly as before, neither route is registered (`404`), opening a session with a `version` is refused as a field the route does not know (`400 validation_error`), a pairing or a rejoin is read exactly as before (a `versionOutcome`, `versionReason` or `version` in it is ignored and nothing is stored), and `get_editor_session` names no version. Turned off after it was on, a session opened on a version no longer names it, and nothing more is stored of it. `export` turns on an agent's export of the project open in the person's editor tab to their Media (see [Editor agent sessions](./api-integration.md#18c-editor-agent-sessions-cloud-edition), **Exports an agent starts**): the routes `/v1/editor-agent/internal/sessions/:sid/exports…` for the agent and `/v1/editor-agent/sessions/:sid/exports/:eid`, `…/allow` and `/held-export` for the tab, the two export commands, and the MCP tools that reach them: `editor_export`, `editor_get_export` and `editor_cancel_export` (see [Editor session tools](./mcp/tools.md#editor-session-tools)). The person allows exports once per session in the editor's panel; the export renders in their browser and is saved to their Media by the editor page, which must be a release that runs agent exports (an older page or editor is refused `export_unavailable_here` at once). Unset or without `export`, none of those tools exists for any connection, none of those routes is registered (`404`), a tab's export commands are stored as kinds the server does not know, so none is ever sent, and `get_editor_session` names no export. Turned off after it was on, exports already going or waiting for the person are cancelled too: the server ends them `interrupted` (`reason: "export_off"`), the person's allowance for the session goes with them (turned on again, the person is asked again), and an editor tab that says it runs exports is told with its next heartbeat (`agentExport: "off"`) and when its stream attaches (`editor_agent_export_off`), and cancels the export on the editor page. Any name that is not a feature (today, anything but `crew`, `runs`, `projects` and `export`) stops the API from starting, so add `projects` or `export` only where the API already runs a release that knows it, and take it out before rolling back past one. Read at boot: restart to apply |
| `SPEECH_LENGTH_PRICING_ENABLED` | off | Cloud only — price Text to Speech and Text to Dialogue by length (every started 100 characters, with a minimum per request) instead of a flat amount per request. On at `app.nodaro.ai` and `next.app.nodaro.ai` since 2026-10-08. See the Credits section of each node's page |
| `SAVED_VOICES_ENABLED` | off | Let an account save the result of a Voice Design run as a voice it can use again in Text to Speech, Voice Changer and Voice Changer Pro (`POST /v1/voice-clones/from-design`, the `save_designed_voice` MCP tool and the editor's **Save voice** action). Off, the route answers `503 feature_disabled` and the editor shows no Save action. Needs `ELEVENLABS_API_KEY`. Every saved voice takes one custom-voice slot of that ElevenLabs account, which all users of the deployment share, and each save counts toward the account's voice additions for the billing period: switch it on only where the account has room. When the account is full a save answers `503 saved_voices_full` and saves nothing. Where the deployment bills its accounts (Nodaro Cloud), saving is kept for accounts with a subscription: an account without one (a free account, or one that only bought credits) is answered `403 paid_plan_required` and the editor offers it an upgrade. The saved voices are recorded with migration `896_saved_designed_voices.sql`: switch this on once the database has it (until then the setting must stay off, and with it off nothing of that migration is read) |
| `SAVED_VOICES_PER_USER` | `2` | How many designed voices one account may keep saved (`0`–`1000`). Voices cloned before cloning was retired do not count. At the limit a save answers `409 limit_reached`; deleting a saved voice frees its place and its slot at ElevenLabs |
| `SAVED_VOICES_SAVES_PER_30_DAYS` | `6` | How many times one account may save a designed voice in any 30 days (`0`–`1000`). Deleting a saved voice frees its place but gives no save back: every save is a voice addition at ElevenLabs, whose account allows only so many per billing period, for all users together. Past it a save answers `409 monthly_limit_reached` |
| `SAVED_VOICES_TOTAL_MAX` | unset (no ceiling) | The most designed voices the whole deployment keeps saved, across every account. Unset, the only ceiling is the ElevenLabs account's own. Set it below that account's custom-voice slots to keep some free for what else takes them (a dub made with library voices takes slots too). At the ceiling a save answers `503 saved_voices_full` |
| `ALT_PHOTO_LABELS_ENABLED` | unset | Cloud only, requires an alternate supplier with photo labeling support. Set to `1` to let Video Remake retry a refused direct Gemini 3.8 Flash reference photo read once through that supplier. The same job and credit reservation cover the read. The quote stays the same and metered settlement uses the actual cost. Other chat calls and shot analysis are unchanged. |
| `LLM_TIER_PRICING_ROLLBACK` | unset | Cloud only — a rollback switch. Unset, LLM nodes and helpers are charged for the tokens each call actually used on the model that ran it: a small hold is reserved before the call, and the settled charge is the call's real cost (which can be above the hold). `true` or `1` returns every LLM call to the earlier pricing by model tier, and the model pickers then show no per-model price; every live estimate surface (workflow and node estimates, `GET /v1/nodes`, the listing flags `estimatedCreditsIsEstimate`) answers with the tier figures and no estimate mark. Stored listings keep the figure they were published with: run `npm run backfill:llm-listing-prices -- --allow-rollback --include-templates --apply` (in `backend/`, with the switch set) to restore their tier figures. Text generated into the repository does NOT follow the switch: the node skills' `**Credit cost:**` lines (gen:skills) state the hosted default — a metered LLM node's `≈N` estimate — even while a deployment runs rolled back, and the built-in templates' seeded prices are their metered listings. Any other value is ignored. Community and Business have no credits, so it changes nothing there |
| `IMAGE_ROUTE_QUOTE_PRICING` | off | Cloud only, and only with an image route service loaded (see [Alternate routes, Images](./design/alternate-routes.md#images)). `true` or `1` lets the route price an image job by its own quote (the "route" price mode). Off, no image job is priced that way and nothing is read for it; the route may still run a job at the platform's own price. Turn it on only once every worker runs a build whose image send honours a routing decision: a worker from before it would run such a job on the default provider at the route's price. Keep it off while the price surfaces (the Run button, `POST /v1/quote`, the model-cost reads) do not yet show an image's route price: until they do, a person could be held for more than the price they were shown. Any other value is ignored |
| `COPILOT_ENABLED` | off | Cloud only — the in-app [Workflow Copilot](./features/workflow-copilot.md). Needs `ANTHROPIC_API_KEY`; admins can also pause it at runtime from Settings |
| `UPLOAD_FASTSTART_ENABLED` | on | Optional kill switch. An uploaded MP4/MOV whose index sits at the end of the file (an OBS or phone recording) is rewritten with the index in front before it is stored, so the first seek into a large file is fast. Set it to `false` to store every upload exactly as sent, on all upload lanes; it is read at boot, so redeploy or restart after changing it. Uploads already stored are never touched either way |
| `UPLOAD_FASTSTART_MAX_FILE_REMUXES` | `2` (1 to 16) | How many imported recordings (the server-side import of a video URL, files of up to several GB) one backend process rewrites at once for the faststart behaviour above. A file that arrives while that many are running is stored exactly as fetched, and the skip is logged as a `[faststart] ... busy` warning. Separately, a rewrite only starts when the volume has at least twice the file's size free (counting the space other running rewrites have already claimed); otherwise the file is stored as fetched and a `no-disk` warning is logged. Uploads through the browser, the proxy and the handoff page have their own fixed limit of two at once and the same free-space rule |
| `SITE_CAPTURE_ENABLED` | on | Optional. Set it to `false` to turn off `POST /v1/site-capture`, the `capture_site` MCP tool and the Site Capture node on this install |
| `CHARACTER_LORA_ROUTING_ENABLED` | on | Route generations that mention a trained character through its LoRA; off = plain reference-image injection |
| `JOB_HOLD_TTL_HOURS` | `""` (holds never expire) | Only matters on a deployment that registers a **job policy** (see "Job policy" under Surface profile). Hours a job may wait in `pending_review` before the platform **auto-rejects** it: the reservation is refunded, the withheld output is deleted, and the decision is recorded with `policy_id = "platform"`, `reason = "hold-expired"`. The message the owner is left with is checked against what the refund actually moved — if nothing was still reserved it says so rather than promising credits back, and an operator report is filed. Unset = a held job waits for a human indefinitely, with its credits reserved the whole time. This is the one sweep allowed to touch a `pending_review` row. Auto-approve is deliberately not an option — it would publish exactly the output a human declined to look at |
| `META_APP_ID` … `DISCORD_CLIENT_SECRET` | `""` | Social network OAuth apps — see 2b-2 |
| `NODARO_CHAT_PAGES_CONFIG_ID` | `""` | Optional. The id of the same app's second login configuration, for Facebook Pages: it turns on **Connect Facebook Page** in Instagram auto-replies (an Instagram account linked to a Facebook Page gets its messages through the Page, and rules can then answer on the Page too). Unset, the button is not offered — see 2b-2 |
| `NODARO_CHAT_APP_ID`, `NODARO_CHAT_APP_SECRET`, `NODARO_CHAT_CONFIG_ID` | `""` | The Meta app behind **Instagram (no Facebook needed)**: its app id, app secret and the id of its Instagram login configuration. The network stays unavailable until all three are set. The app secret also checks the signature of every Instagram webhook delivery — see 2b-2 |
| `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` | `""` | A string of your choosing that Meta sends back when you register the Instagram webhook (`/v1/instagram/webhook`); the webhook answers Meta's check only when it matches — see 2b-2 |
| `INSTAGRAM_AUTOREPLY` | `off` | [Instagram auto-replies](./instagram-auto-replies.md): `off` (nobody), `testers` (admin accounts and the users in `INSTAGRAM_AUTOREPLY_TESTER_IDS`) or `on` (everyone). While it is off for a user, the feature is hidden and its routes answer `404 feature_disabled` |
| `INSTAGRAM_AUTOREPLY_TESTER_IDS` | `""` | Comma-separated user ids that get auto-replies while `INSTAGRAM_AUTOREPLY=testers` |

### 2b. Generate internal secrets

**On the community compose stack both are generated on first boot** and
persist in the `app-data` volume — skip this step. On a managed deployment
(Railway, your own orchestration), set both, 32 bytes hex each:

```bash
echo "INTERNAL_ORCHESTRATOR_SECRET=$(openssl rand -hex 32)" >> .env
echo "NODARO_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> .env
```

`INTERNAL_ORCHESTRATOR_SECRET` authenticates the orchestrator process to
the API server within a Nodaro container. It also keys the consent records of
one-off voice clones ([Text to Speech](./nodes/ai-audio/text-to-speech.md)):
rotating it voids every record issued before, and each cloned voice runs again
only once its consent box is ticked again (with a bundled install's generated
secret, a new container generates a new one unless it is set). `NODARO_ENCRYPTION_KEY` is
AES-256-GCM key material used to encrypt stored credentials at rest —
social-OAuth tokens and in-app provider keys (§12). `SOCIAL_ENCRYPTION_KEY`
is the older name for the same variable and still works (see §8).

### 2b-1. Supabase keys in production

The community compose ships working Supabase defaults so the quickstart needs
nothing configured: `SUPABASE_JWT_SECRET`, and `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` signed with it. They are public, because they are
in the published compose file. The service role key bypasses row level
security. So an install that other people can reach must run on its own set:

```bash
node tools/generate-selfhost-keys.mjs >> .env
docker compose -f docker-compose.community.yml up -d
```

Run both from the folder that holds `docker-compose.community.yml`. All three
values come from one run of the generator. Mint them again together whenever
you replace them.

**Without Node on the machine.** The install itself needs only Docker, so the
generator can run in a throwaway Node container instead, with the `tools`
folder mounted read-only. It replaces the first command; restart as above:

```bash
docker run --rm -v "$PWD/tools:/tools:ro" node:22-alpine node /tools/generate-selfhost-keys.mjs >> .env
```

**This is enforced in production.** An install counts as production when
`NODE_ENV=production`, which the image always sets, and `PUBLIC_URL` is
anything but an address on this machine (`localhost`, `127.0.0.1`, `::1`,
`*.localhost`). An unset `PUBLIC_URL` counts too. Such an install refuses to
start when any of these holds:

- `SUPABASE_JWT_SECRET` is the shipped default.
- `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_ANON_KEY` is signed with the
  shipped secret. That covers the two shipped keys and any key someone signs
  with the public secret.
- On the bundled stack, a key is not signed by your `SUPABASE_JWT_SECRET`. A
  key and secret from different runs would make the auth and database services
  refuse every request.

The check runs in three places, so nothing starts half-way:

- the `keys-check` one-shot, before the `auth` and `rest` services
- `start.sh`, before the proxy, `/config.js` or the API
- the API's own configuration, at boot

Each refusal names every offending variable, never its value, and gives the
commands above, the Docker one included. There is no switch to turn it off.

**Local play is unaffected.** On the quickstart's `http://localhost:3000` the
stack starts on the defaults and logs a warning on every boot. That warning
matters: the compose file publishes port 3000 on every network interface, so a
machine others can reach is exposed even while `PUBLIC_URL` says localhost.
Mint your own keys before anyone else can reach it. Development
(`NODE_ENV=development` or `test`) is never checked.

**A managed Supabase project** (`SUPABASE_URL` pointing at supabase.com) keeps
its own keys. They are never compared with the bundled secret. The bundled
`auth` and `rest` services still run, though, so give them a secret of your
own without touching your project's keys:

```bash
node tools/generate-selfhost-keys.mjs | grep '^SUPABASE_JWT_SECRET=' >> .env
# without Node on the machine:
docker run --rm -v "$PWD/tools:/tools:ro" node:22-alpine node /tools/generate-selfhost-keys.mjs | grep '^SUPABASE_JWT_SECRET=' >> .env
```

**Upgrading an install that already runs on the defaults behind a domain:**
the first boot of an image with this check stops at the refusal. Mint the set,
restart, and sign in again, because sessions signed with the old secret end.

### 2b-2. Social network apps (optional, per network)

Social publishing works per-network: a network becomes connectable once its
OAuth app credentials are set. Unconfigured networks still appear in
**Settings → Integrations** (and in `GET /v1/social/providers`) as
*unavailable* with the missing variable names — nothing breaks without them.

| Network | Required env vars |
|---|---|
| Instagram | `META_APP_ID`, `META_APP_SECRET` (optional `META_INSTAGRAM_CONFIG_ID` for Facebook Login for Business) |
| Instagram (no Facebook needed) | `NODARO_CHAT_APP_ID`, `NODARO_CHAT_APP_SECRET`, `NODARO_CHAT_CONFIG_ID` — a Meta app with Facebook Login for Business and an Instagram login configuration (see below). The person signs in with their Instagram account (or Facebook); no Facebook Page is needed, and the connection does not expire |
| Facebook | `META_APP_ID`, `META_APP_SECRET` (optional `META_FACEBOOK_CONFIG_ID`) |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |
| YouTube | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` |
| X (Twitter) | `X_CLIENT_ID`, `X_CLIENT_SECRET` |
| Telegram | none — users paste their own bot token |
| Reddit | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` |
| Pinterest | `PINTEREST_CLIENT_ID`, `PINTEREST_CLIENT_SECRET` |
| Discord | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` |
| Twitch | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` |
| Threads | `THREADS_APP_ID`, `THREADS_APP_SECRET` |
| Mastodon | `MASTODON_CLIENT_ID`, `MASTODON_CLIENT_SECRET` (optional `MASTODON_URL`, default mastodon.social) |
| Bluesky | none — users connect with a handle + app password |
| Dev.to / Hashnode / Medium | none — users connect with their own API key / token |
| WordPress | none — users connect with site URL + application password |
| Lemmy | none — users connect with instance + login + community |

Each OAuth app must whitelist the redirect URI
`https://YOUR-DOMAIN/v1/social/callback/{network}`.

For TikTok, the app needs Login Kit and the Content Posting API with Direct Post
turned on, and the domain that serves your media verified under **URL
properties**: TikTok downloads each video from it and does not follow redirects.
Until TikTok has audited the app, it can only post to private accounts.

For X, create a confidential client (Web App) with OAuth 2.0 and read and write
access. X charges for API use. Accounts connected before the `media` permission
was requested must be reconnected to post pictures and videos.

For LinkedIn, the app needs the products **Share on LinkedIn** and **Sign In with
LinkedIn using OpenID Connect**. Posts go to the member's own profile.

For YouTube, enable the YouTube Data API v3 in the Google Cloud project. While the
OAuth app is in testing, only listed test users can connect, and each connection
ends after 7 days.

When a Facebook/Instagram login manages more than one Page or Instagram
account, the connect popup shows an **account picker** — the user chooses
which account to connect (single-account logins connect directly, as before).

#### Instagram (no Facebook needed) and auto-replies

This network uses Meta's Instagram login with a login configuration
(Facebook Login for Business). Set it up once in the Meta app dashboard:

1. Create a Meta app of type **Business** and add **Facebook Login for
   Business** and **Instagram** (API setup with Instagram login).
2. Under Facebook Login for Business → **Configurations**, create a
   configuration with the **System user access token** type (a token that
   does not expire), the Instagram assets, and the permissions
   `instagram_basic`, `instagram_content_publish`,
   `instagram_manage_comments` and `instagram_manage_messages`. Its id is
   `NODARO_CHAT_CONFIG_ID`; the app's id and secret are
   `NODARO_CHAT_APP_ID` and `NODARO_CHAT_APP_SECRET`.
3. Add the redirect URI
   `https://YOUR-DOMAIN/v1/social/callback/instagram-standalone` under
   **Valid OAuth Redirect URIs**.
4. For [Instagram auto-replies](./instagram-auto-replies.md), under
   **Webhooks** choose the **Instagram** object and set the callback URL to
   `https://YOUR-DOMAIN/v1/instagram/webhook` and the verify token to the
   value of `INSTAGRAM_WEBHOOK_VERIFY_TOKEN`. Subscribe the fields
   `comments`, `messages` and `messaging_postbacks`. Every delivery is
   checked against its `X-Hub-Signature-256` header (signed with the app
   secret); one that does not match is refused.
5. Turn auto-replies on with `INSTAGRAM_AUTOREPLY=testers` (admin accounts
   and `INSTAGRAM_AUTOREPLY_TESTER_IDS`) or `on`. Each account is subscribed
   to the app's webhook when it connects.
6. Optional, for Instagram accounts linked to a Facebook Page (Meta delivers
   their messages through the Page) and for answering on the Page itself:
   add the **Messenger** and **Pages** use cases to the app, and under
   **Webhooks** choose the **Page** object with the same callback URL and
   verify token, fields `feed`, `messages` and `messaging_postbacks`.
   Create a second Facebook Login for Business configuration with the
   **System user access token** type, the assets **Pages** (and Instagram
   accounts), and the permissions `instagram_basic`,
   `instagram_manage_comments`, `instagram_manage_messages`,
   `pages_manage_engagement`, `pages_manage_metadata`, `pages_messaging`,
   `pages_read_engagement`, `pages_read_user_content` and
   `pages_show_list`. Its id is `NODARO_CHAT_PAGES_CONFIG_ID`. It uses the
   same redirect URI as step 3: nothing more to register.

How the login works, step by step: [OAuth Flow](./oauth-flow.md#instagram-standalone).

### 2c. Apply database migrations

**Bundled stack (compose default): automatic.** The app container applies
`supabase/migrations/` on boot (gated by `RUN_MIGRATIONS_ON_BOOT=true` +
`DATABASE_URL`, both defaulted in the compose file), tracks applied files
in `public._nodaro_migrations`, and refuses to start against a
half-migrated schema. Skip to 2d.

**Managed Supabase project:** set `RUN_MIGRATIONS_ON_BOOT=false` and apply
them yourself. In the Supabase dashboard, open **SQL editor** and
paste each file from `supabase/migrations/` in **filename order**
(zero-padded prefixes are intentional — `001_…sql`, `002_…sql`, …; after
`998_…sql` the numbers go on from `999000_…sql`, so filename order stays the
order to apply them in).

Faster path with the Supabase CLI:

```bash
supabase link --project-ref YOUR-REF
supabase db push
```

Migrations are idempotent except where they explicitly aren't (e.g.
seeded data); re-running them on a fresh DB is fine.

### 2c-1. The file-name indexes built after the migrations

The check that decides whether a job deleted for good may take its result
files with it (`DELETED_JOB_FILE_REMOVAL`, off by default) reads one index per
place a file's address can be copied to. (Jobs, runs and app runs need none:
the file names they hold are kept beside them, migrations 884 to 886.) The
migrations build seven of them; the other 50 are defined in
`supabase/deferred-indexes/file-name-indexes.sql`,
which no migration path applies (on a large database their builds outlast a
migration's time limit and would block writes; see
[the files a job deleted for good leaves behind](design/deleted-job-files.md)).
You need them only before you set `DELETED_JOB_FILE_REMOVAL=on`; leave that
off until all 50 are built and valid, and until the stored-names backfill has
finished (the background pass of `STORED_FILE_NAMES_*` has read every job, run
and app run written before the release, leaving no rows unread beyond the few
written since the pass last ran) and no row is marked too large, or each one
is understood (see
[turning it on](design/deleted-job-files.md#turning-it-on)).

The image ships neither the file nor its runner, so run them from a checkout
of the release you run. With the runner (`npm install` done, or
`npm install --no-save --ignore-scripts pg@8`): it is a dry run, which builds
nothing and prints each index's state, unless you pass `--build`. Run a dry
run, then build, then a dry run again:

```bash
DATABASE_URL=postgres://postgres:YOUR-PASSWORD@HOST:5432/postgres node backend/scripts/build-deferred-indexes.mjs
DATABASE_URL=postgres://postgres:YOUR-PASSWORD@HOST:5432/postgres node backend/scripts/build-deferred-indexes.mjs --build
```

It builds each index with `CREATE INDEX CONCURRENTLY` (reads and writes go
on), one at a time on one session, after checking that the database's lookup
asks for exactly that index. It drops and builds again an INVALID one that an
interrupted build left (never while another session holds a lock on that
table that a build or a drop takes), and it reports, without touching it, a
valid index of the same name with another definition. An install that
applied migration 810 before it was deferred has
`idx_assets_named_file_tokens` without the companions column: drop it with
`DROP INDEX CONCURRENTLY public.idx_assets_named_file_tokens;` and run again.
It builds and drops nothing while any other session is building an index on
the database: a build keeps running on the server after the program that
started it is stopped, so let it finish or cancel it first (it shows in
`SELECT pid, relid::regclass, phase FROM pg_stat_progress_create_index;`).

- `ONLY="idx_assets_named_file_tokens …"` builds the named indexes only. Start
  with one small table's, then `idx_assets_named_file_tokens`, then the rest.
- `BUILD_LOCK_TIMEOUT` (default `15min`, never `0`) bounds each build's waits:
  for every transaction already writing its table, and at the end for every
  older snapshot anywhere in the database. Size it to the longest transaction
  in the database, not to the table. A build that times out is left INVALID,
  and the next run builds it again.
- `DROP_LOCK_TIMEOUT` (default `10s`, never `0`) bounds the drop of an INVALID
  leftover.

Do not apply migrations or upgrade while it runs: a build holds a lock that a
migration's `ALTER TABLE` of the same table would wait behind, and that
table's writes would then wait behind the `ALTER TABLE`.

With `psql` alone (psql runs each statement on its own, outside a
transaction, which `CONCURRENTLY` needs):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SET statement_timeout = 0" \
  -c "SET lock_timeout = '15min'" -f supabase/deferred-indexes/file-name-indexes.sql
```

`IF NOT EXISTS` skips an index that exists even when it is INVALID, so check
afterwards; this lists any that is not valid (drop each with
`DROP INDEX CONCURRENTLY public.<name>;` and run the file again):

```sql
SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
 WHERE c.relname LIKE 'idx\_%\_named\_file\_tokens' AND NOT i.indisvalid;
```

On the bundled compose stack, `DATABASE_URL` is the one the `nodaro` service
uses, with the `db` service reachable from where you run the command, or run
`psql` inside it (`docker compose exec -T db psql -U postgres -d postgres …`,
passing the file on standard input with `-f -`).

### 2d. Configure object storage

**Default: the bundled MinIO — nothing to configure.**
`docker-compose.community.yml` ships a MinIO service with working
defaults: `R2_ENDPOINT=http://minio:9000`, path-style addressing, and
`R2_PUBLIC_URL=http://localhost:3000/storage/nodaro-assets` (media is
proxied through the app's own origin by Caddy, so the browser and the
backend read the same URL). The bucket is auto-created with a
public-read policy on first boot. Media lives in the `minio-data`
Docker volume. Change the default credentials before exposing the
stack to a network; when serving on a real domain, set `R2_PUBLIC_URL`
to `https://<your-domain>/storage/nodaro-assets`.

Several nodes measure their input before a run is charged (Trim, Loop
and Combine Videos, Mask Composite, Video Overlay, Video SFX, Video
Mask, Video Depth, Pitch & Tempo, Dubbing, the video upscalers and Lip
Sync among them). The server reads a media link only from a public
address: a link to a loopback or private address, or one that
redirects to such an address, is refused. Your own storage is the one
exception. When `R2_PUBLIC_URL` sits on such an address, as the
bundled MinIO does, a file stored under it is downloaded (up to 2 GiB)
and measured on disk. On a public storage host the file is measured
where it is.

**Cloudflare R2** (recommended for real deployments — zero egress):

1. Create a bucket called `nodaro-assets` (or anything; match
   `R2_BUCKET_NAME`).
2. Under the bucket → **Settings**, expose a public **r2.dev**
   subdomain or attach a custom domain. Copy that URL into
   `R2_PUBLIC_URL`.
3. Under **Manage R2 API tokens**, mint an access key with
   `Object Read & Write` on this bucket. Copy `R2_ACCESS_KEY_ID` /
   `R2_SECRET_ACCESS_KEY` / `R2_ACCOUNT_ID`.
4. Set `R2_ENDPOINT=` and `R2_FORCE_PATH_STYLE=` (empty) so the MinIO
   compose defaults don't apply — with them empty, the endpoint is
   derived from `R2_ACCOUNT_ID`.

For any other S3-compatible store (AWS S3, Backblaze B2, DigitalOcean
Spaces, Supabase Storage, self-managed MinIO), set `R2_ENDPOINT` to its
S3 API URL, `R2_FORCE_PATH_STYLE=true` for most self-hosted servers, and
`R2_PUBLIC_URL` to the bucket's public URL.

Also set **`R2_REGION`** unless the store is Cloudflare R2 or MinIO. It
defaults to `auto`, which is R2's own value and which MinIO ignores — but
AWS, DO Spaces (`nyc3`, `fra1`, …) and Supabase-local (`local`) validate
the region and reject `auto`, so every request fails with an authorization
or endpoint error that does not mention the region at all.

**Timeouts.** Every storage call is bounded, so a store that stops answering
fails the job instead of hanging it. A call must connect within 10 s (that
includes waiting for one of the client's 256 pooled connections) and answer
within 120 s. A single upload or copy of a known size gets its size at 2 MB/s
instead, if that is longer; a large file is uploaded in 5 MB parts, each with
the 120 s. A timed-out call is tried up to three times (an upload streamed from
a file once — it cannot be replayed). An object the app downloads must then
deliver at least 15 MB per minute once its first 120 s have passed, and a known
size gets its size at 2 MB/s (60 minutes at most); those failures read
`Download timeout: …` and name the limit. Media previews streamed to a viewer
are bounded only until the store answers — a paused viewer is not a stall. A
store much slower than that — a congested self-hosted MinIO — will see these
errors on large media.

Media workers verify a downloaded file against the stored object's byte count,
including compressed objects. For HTTP sources, the worker compares an
unencoded body with its announced length and accepts a 206 response that
covers the whole file. A range that explicitly omits bytes fails the download.
HTTP sources can also stream without a known size or use a content coding.
An interrupted write or byte-count mismatch discards the partial file. A failed
direct storage read can still fall back to the media link.

Uploads of 2 MB or more first ask the store `Expect: 100-continue` and wait for
its answer within their budget. Cloudflare R2, MinIO and AWS S3 answer it; a
store, or a proxy in front of it, that ignores the header fails every such
upload at its timeout.

**Making media publicly readable.** There are two mechanisms, and most
installs need only the first:

1. **A bucket policy** — the default. On a custom `R2_ENDPOINT` the app
   creates the bucket at boot and applies an anonymous-read policy to it, so
   objects are readable without any per-object header. Cloudflare R2 does not
   need this (its public bucket setting covers it), and Nodaro Cloud
   deliberately sends no ACL at all.
2. **`STORAGE_OBJECT_ACL`** — for stores that cannot take a bucket policy.
   DigitalOcean Spaces is the usual case: it refuses `PutBucketPolicy` to a
   bucket-scoped key, so per-object ACLs are the only way. Set
   `STORAGE_OBJECT_ACL=public-read` and every object this app writes carries
   that ACL.

Leave it empty unless you need mechanism 2. Empty means the header is omitted
entirely, which is the behaviour every existing install already has — setting
it on a store that is already public via policy is redundant, and setting it
on a store whose keys lack `s3:PutObjectAcl` will make every upload fail.
Accepted values are the standard canned ACLs (`private`, `public-read`,
`public-read-write`, `authenticated-read`, `aws-exec-read`,
`bucket-owner-read`, `bucket-owner-full-control`); anything else is rejected
at boot rather than on the first upload.

If the Cloud Recast plugin is enabled, its revisioned audio player loads
audio-only layer files directly in Web Audio. The public storage origin must
allow anonymous cross-origin `GET` from the Recast web origin (and `HEAD` when
your player or CDN uses it), expose the headers needed for media reads, and
honor byte-range requests (`Range` / `206 Partial Content`) so seeking works.
Configure this on the bucket or CDN, and verify it against an actual generated
audio-layer URL; API `CORS_ORIGIN` does not configure object-storage CORS.

**Large uploads (browser → storage in parts).** `POST /v1/uploads/large/*`
(the SDK's `uploads.uploadLarge`, see
[Large uploads straight to storage](./api-integration.md#large-uploads-straight-to-storage))
has the browser `PUT` each part of a long video straight to the bucket through
a presigned URL on the storage's S3 endpoint (`R2_ENDPOINT`, or
`https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`) — not through the app. Two
things must be configured on the bucket, outside the app:

1. **CORS for `PUT`.** Allow method `PUT` from every web origin that uploads
   this way (the app's `PUBLIC_URL`, each `CORS_ORIGIN` entry, and any other
   site of yours that uses the SDK in a browser), with request header
   `content-type` allowed (the SDK sends none, but other clients may). No response
   header needs to be exposed — the server collects the parts' ETags itself.
   Each part URL signs only `host` and the part's exact `content-length`, both
   of which a browser sets itself, so no further request header is needed;
   the store refuses a part of any other length.
   On Cloudflare R2 this is the bucket's **Settings → CORS policy**, e.g.:

   ```json
   [{ "AllowedOrigins": ["https://app.example.com"], "AllowedMethods": ["PUT"],
      "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
   ```

   For MinIO, set the bucket's CORS (or the server's `MINIO_API_CORS_ALLOW_ORIGIN`).
   Without it the browser's parts fail at the preflight.

   With `LARGE_UPLOAD_AUTO=on` the MCP upload page and upload widgets send
   large files this way too (see [MCP upload tools](./mcp/tools.md#upload-tools)):
   allow `PUT` also from the origin the upload page is served on (the MCP
   host, `MCP_PUBLIC_URL`, on a deployment with one; otherwise the host the
   MCP client connected through) and from the origin your MCP clients render
   widgets on (a chat host shows the upload widget in a frame on its own
   origin). Without the latter, a large file picked in the widget cannot
   reach storage: one that fits a single request is then sent that way, and
   a larger one ends with a message saying so, while the upload page still
   works. The upload widgets' own `connect-src` already names the parts'
   origin (no other widget's does). Servers and the SDK
   outside a browser need nothing. A page with a strict
   `Content-Security-Policy` must also allow the parts' origin in
   `connect-src`: `GET /v1/uploads/limits` answers it as
   `large.uploadOrigin` (scheme and host only).
2. **Required: a lifecycle rule that aborts incomplete multipart uploads after
   1 day.** A browser that goes away mid-upload leaves parts in the bucket, and
   nothing in the app removes them: an upload's slot frees itself when its
   token expires (7 hours), but its parts stay. What the rule has to clean is
   exactly the parts of uploads that were never completed or aborted (a closed
   tab, a lost connection, a client that stopped), and of an abort that did not
   reach the store. A completed upload leaves no parts, an abort drops them,
   and a completion that is refused deletes the joined file itself. A joined
   file a completion stopped before recording (a process that went away
   mid-completion) is not the lifecycle rule's: on Cloud, an hourly cleanup
   (at :40) deletes it once its upload can no longer be completed (the upload
   token's 7 hours plus an hour, so within about 9 hours of the reserve) and
   gives its reserved storage back once, never while a Media record names the
   file nor while a completion of that upload holds its claim. With `STORAGE_DELETES=skip` the
   file stays and only the storage count is given back. Uploads through one MCP
   upload link (or one `Idempotency-Key`) share one object key, so before any
   such delete the server reads the stored object back and deletes it only
   while it is still that upload's file: the tag the upload wrote as the
   multipart upload's metadata when it was opened (a random value of that
   upload's own). The storage is reserved just before the parts are joined, so
   every joined file has a reservation the cleanup can find; a completion that
   stopped before joining leaves only the reservation, which the cleanup gives
   back once with nothing to delete. The
   recovery therefore relies on the store keeping multipart metadata on the
   joined object (read back with a HEAD request). On a store that does not,
   nothing is deleted: only the storage count is given back, and the file
   stays stored. The cleanup deletes through this deployment's own storage
   settings: environments that share one database must point at the same
   storage bucket, or one environment's cleanup acts on rows whose files are in
   another bucket. It is fail-safe there: an object its bucket does not have
   reads as already gone, so the reservation is finished and its storage given
   back without deleting anything at that key (only the poster key beside it
   is asked to be deleted, which is a no-op when absent). A process that has
   used migration 988's release functions keeps expecting them: if that
   migration is ever reverted, restart every server process. Unfinished parts never
   count against anyone's storage, because the quota is reserved only when an
   upload is completed. They do occupy the bucket, at most 12 open uploads of up
   to 10 GiB per account at a time (and 60 starts an hour). On R2: **Settings → Object lifecycle rules →
   Abort incomplete multipart uploads**, after 1 day. MinIO removes stale
   incomplete uploads by itself (its `api` setting `stale_uploads_expiry`,
   24 hours by default); check that it is at most 1 day. On any other store,
   set its equivalent rule.

The browser must also be able to reach the S3 endpoint itself: on the bundled
MinIO of the community compose that endpoint is internal (`http://minio:9000`),
so a browser cannot upload this way there unless you expose it. Only video and
audio files over their direct upload limit take this lane (the SDK reads the
limits from `GET /v1/uploads/limits` and sends smaller files through
`POST /v1/upload`, which needs none of this; with the defaults that is a video
over 500 MB or an audio file over 50 MB), and, with `LARGE_UPLOAD_AUTO=on`,
every video or audio file over 64 MiB, so on such an install leave those
large files to clients outside the browser. A deployment that registers
an upload policy has the lane closed (`409 large_upload_unavailable`): its
policy could not read bytes that never pass through the app.

### 2e. Start the stack

```bash
docker compose -f docker-compose.community.yml up
```

The app image is **pulled prebuilt** (`ghcr.io/nodaroai/nodaro-community`),
so first boot downloads ~2.4 GB rather than compiling for 5–10 minutes;
subsequent boots are seconds. (Set `NODARO_IMAGE` or use
`docker compose build` to build from source instead.) Besides `latest`
(which tracks `main`), every release is also tagged `v<X.Y.Z>` and `v<X.Y>`
— the version the app sidebar shows — so
`NODARO_IMAGE=ghcr.io/nodaroai/nodaro-community:v1.23.0` pins a
reproducible install. You'll see logs from
Redis and the `nodaro` service interleaving.

When you see:

```
nodaro-1  | server listening on http://0.0.0.0:9000
```

…the backend is live. Caddy fronts it on port 3000. Open
<http://localhost:3000>.

### 2f. First login

Sign up via the UI (email + password). Supabase Auth creates the user;
your Nodaro instance creates a row in `profiles` automatically.
Community edition users are unrestricted — there's no credit ledger and
no admin panel.

That's it. The next sections cover production hardening.

## 3. Reverse proxy + HTTPS

The container already runs Caddy internally on port 3000 — it serves the
frontend statics and proxies `/v1/*` and `/health` to the Fastify backend on
port 9000.

`GET /health` on port 3000 is the container's health address, and the API
server answers it:

| The API server is | `/health` and its other spellings answer | A path under it (`/health/x`) answers |
|---|---|---|
| up | `200` with `{"status":"healthy","timestamp":…,"version":…}` | `401`, from the API (no route there is public) |
| down, or restarting (it is restarted inside the container 10 seconds after it exits) | `502`, from Caddy | `502` |
| hung: it accepts the connection and does not answer | `504`, from Caddy, after 5 seconds | `504` |

It is never the app's page. The other spellings of the address read the same
status: a trailing slash (`/health/`), `;` parameters (`/health;x`), either
one percent-encoded (`/health%2f`), another letter case (`/HEALTH`) and dot
segments (`//health`, `/x/../health`). Caddy hands each of them to the API as
`/health`, keeping the query string. A path under it (`/health/x`) is not the
address and never reads as healthy. Every answer in the table carries one
`Cache-Control: no-store` (the API's own value is dropped), so no cache or CDN
in front of the install keeps a "healthy". Before Caddy starts nothing answers on port
3000: while migrations run on a self-host boot, then while `start.sh` waits
for the API, up to 30 seconds (each of its reads gives up after 5 seconds, so
an API that is hung at boot holds Caddy back for at most about three minutes).
A read that succeeds is not written to the API's log; one that fails is.

The bundled compose file's health check reads this address: the `nodaro`
container turns healthy when its API first answers, and unhealthy after five
failed reads in a row, 10 seconds apart, each given 5 seconds (failures in its
first 60 seconds do not count). Docker does not restart a container for being
unhealthy. Point any other health check or uptime monitor at this address too,
with a time limit of its own.

Caddy is kept running the same way as the API server: when it exits,
`start.sh` starts it again two seconds later, in the same container, and
nothing answers on port 3000 in between (the log line is `[supervise] caddy
exited (code N) — restarting in 2s`). The API server and the queue workers are
started again 10 seconds after they exit. This is what brings a program back:
a platform's deploy health check typically runs only while a deployment
starts (Railway's does), and Docker does not act on an unhealthy container.
When the container has no process free at that moment, the program is started
again as soon as one is (`could not be started: no process is free`; see
[The process limit](#the-process-limit)). The proxy runs with `GOMAXPROCS=4`,
or the CPU quota when that is smaller, so that it has its few threads soon
after boot; set `GOMAXPROCS` on the container to choose another value.

If the part of `start.sh` that keeps one of these programs running ends on its
own, the script stops every program and exits with a failure status, so the
container is replaced instead of running on without that program. Docker
restarts it under the compose file's `restart: unless-stopped`. On a platform,
set the service to restart on failure (Railway: restart policy `On Failure` or
`Always`). Jobs that were running are cut, as on any restart.

A platform's deploy health check must read port 3000, where Caddy listens. A
platform that probes the port it hands the container in `PORT` (Railway does)
finds nothing there: the image listens on 3000 whatever `PORT` says, so every
deploy fails its check while the previous one keeps serving. Set the service
variable `PORT=3000` on such a platform. Nothing else in the image changes
with it: the API still listens on 9000 behind Caddy.

Caddy accepts the `X-Forwarded-*` headers only from peers in the private
ranges (`127.0.0.1/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`,
`fd00::/8`, `::1`), and rewrites `X-Forwarded-For` to the single client
address it derives — the rightmost entry that is not itself a trusted proxy,
so an address a client put in the header is skipped. A proxy reaching it from
a public address has those headers replaced with the values Caddy itself
observed. One consequence worth knowing if you serve an intranet: the same
rule skips your users' own addresses when those are private too, so a client
on the LAN can choose the address the backend records.

### How the backend picks the client address

Rate limits on unauthenticated routes, the free-credit signup checks and
billing-key source restrictions all use one derivation:

1. The nearest untrusted hop — `X-Forwarded-For` read from the right, skipping
   loopback, private, link-local and unique-local addresses. Behind the bundled
   Caddy that is Caddy's single entry. When every entry is private (an intranet
   install), the leftmost one is used.
2. If your platform puts its own edge proxy in front of the container and that
   edge states the real client in a header, set `CLIENT_IP_HEADER` to that
   header and `CLIENT_IP_HEADER_FROM` to the address ranges the edge connects
   from. The header is then trusted only from those hops; a hop that sends no
   usable public address leaves the client unknown rather than recording the
   proxy. On Railway the image sets `x-real-ip` from `100.64.0.0/10` by itself
   (Railway's edge connects from that range and resolves Cloudflare too).
   Behind Cloudflare without such an edge, use `cf-connecting-ip` with
   Cloudflare's published ranges (https://www.cloudflare.com/ips/).
3. Otherwise, the hop from step 1.

Admins can check the result for themselves at `GET /v1/admin/access/whoami`:
call it through every way into the install, including with forged forwarding
headers, and the address should be your own each time.

Stored network identities are hashed. Set `NETWORK_HASH_SECRET` (32+
characters) to key that hash; installs that share one database must use the
same value, and changing it later starts a new hash space, which forgets every
network recorded before.

For HTTPS you have two options:

**Option A — Front Caddy with another reverse proxy.** Recommended if
you already run nginx or another proxy.

```nginx
server {
  listen 443 ssl http2;
  server_name nodaro.example.com;
  ssl_certificate     /etc/letsencrypt/live/nodaro.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/nodaro.example.com/privkey.pem;

  client_max_body_size 100M;
  proxy_buffering off;          # important for SSE

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

**Option B — Caddy on the host with auto-HTTPS.**

```caddy
nodaro.example.com {
  reverse_proxy 127.0.0.1:3000 {
    flush_interval -1
  }
}
```

Caddy will obtain a Let's Encrypt cert automatically. Make sure ports
80 and 443 are open and that the domain's A/AAAA records point at the
host.

After any of these, update `.env`:

```bash
PUBLIC_URL=https://nodaro.example.com
CORS_ORIGIN=https://nodaro.example.com
```

…and restart the stack so the frontend's Vite build picks up the new
`PUBLIC_URL`.

The OAuth consent page (`/oauth/authorize`, and `/oauth/authorize/*`) is the
one page no other site may frame: Caddy serves it with
`Content-Security-Policy: frame-ancestors 'none'` and
`X-Frame-Options: DENY`, in any letter case and with a trailing slash. Every
other page keeps its headers and can still be framed. If you serve the editor
through a proxy of your own instead of this Caddyfile, send those two headers
on that path too.

### Serving other apps on the same host

The container's Caddy also reads every `*.caddy` file in
`/etc/caddy/sites.d/` as part of its one site
(`import /etc/caddy/sites.d/*.caddy` in `frontend/Caddyfile`). A deployment
that serves other web apps beside the editor on the same host adds their
routes there, in an image built on this one, instead of editing the
Caddyfile:

```dockerfile
FROM <this image>
COPY --from=<other app's build> /dist /srv/other-app
COPY other-app.caddy /etc/caddy/sites.d/other-app.caddy
```

```caddy
# /etc/caddy/sites.d/other-app.caddy
@other_app path /other /other/*
handle @other_app {
	root * /srv/other-app
	encode zstd gzip
	try_files {path} /index.html
	file_server
}
```

- A file holds directives of the site itself (`handle`, `redir`, …), not a
  site of its own. Caddy orders `handle` blocks by their paths, so a route
  here is answered before the editor's own catch-all.
- Choose paths that do not overlap the editor's: the API (`/v1/*`, and the
  health address `/health` with `/health/*` and `/health;*`), the auth and
  storage proxies (`/supabase/*`, `/storage/*`), `/.well-known/*`,
  `/config.js`, `/assets/*` and the editor's own pages. Keep an app's files
  under its own path too.
- Match a path exactly and with `/*` (`/other /other/*`), never by a bare
  prefix: `/other*` would also take `/other-thing`.
- With no file there (the default; the directory need not exist) the site is
  exactly as before, and Caddy logs one warning at start, `No files matching
  import glob pattern`, which is expected.
- A file Caddy cannot parse keeps Caddy from starting, and then nothing
  answers on port 3000. Check the layered image with
  `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`.

## 4. First user + admin promotion

Community edition has no admin panel, but Business and Cloud do. To
mark a user as admin (after they've signed up), open the Supabase
dashboard → **SQL editor** → run:

```sql
UPDATE profiles
   SET role = 'admin'
 WHERE id = '<user_uuid>';
```

The user UUID is visible in **Authentication → Users**. The change
takes effect within five minutes — Nodaro caches admin status for 5
minutes (`CACHE_TTL_MS` in `backend/src/lib/admin-check.ts`); restart the
API to apply it at once.

## 5. Three editions

| | Community | Business | Cloud |
|---|---|---|---|
| Self-hostable | yes | yes | no — managed only |
| Admin panel | no | yes | yes |
| User management UI | no | yes | yes |
| Credit ledger | no | no | yes |
| Stripe billing webhooks | no | no | yes |
| Admin-configurable credit pricing | no | no | yes |

Switch by changing `EDITION=community|business|cloud` and restarting.
Edition is read at startup; there is no migration cost moving
Community → Business (no DB schema changes between them). Moving to
Cloud requires Stripe wiring — see `backend/CLAUDE.md` and the
`subscriptions`/`credit_transactions`/`stripe_customers` tables.

The frontend reads its edition from the `VITE_EDITION` env var at
**build time** (Vite inlines it). When switching editions, rebuild the
frontend image:

```bash
docker compose -f docker-compose.community.yml build --no-cache nodaro
docker compose -f docker-compose.community.yml up
```

**The build refuses an empty or unknown `VITE_EDITION`.** Because Vite inlines
the value, an unset one would otherwise build cleanly and silently fall back to
`community` — a Business or Cloud image would ship with no admin panel and no
billing, and nothing would say so until someone went looking for them. The
compose file passes it for you; a hand-rolled `docker build` needs
`--build-arg VITE_EDITION=community|business|cloud`.

Three frontend values are **not** frozen at build time: the API origin, the
browser-facing Supabase URL and the anon key. At boot the container writes
them from its env into `/config.js` (`PUBLIC_URL`, `FRONTEND_SUPABASE_URL`
— defaulting to `PUBLIC_URL/supabase` on the bundled stack — and
`SUPABASE_ANON_KEY`), and the browser reads that file before the app
starts. So the published image serves any port or domain after a restart;
the `VITE_*` build args are only the fallbacks when a runtime value is unset.

The embedded video editor is a runtime value the same way: `FREECUT_URL`,
the editor behind **Edit video**. Unset or empty means the hosted editor; an
`http(s)` URL points at your own [FreeCut](https://github.com/nodaroai/freecut).
`off` (or `none`, `false`, `disabled`) removes the action everywhere: no video
result on the canvas and no video output card in a presentation or a published
app offers it. See [Editing video](./community-edition-quickstart.md#editing-video)
for what it needs.

The embedded audio editor is a runtime value too: `AUDIOMASS_URL`, the editor
behind **Edit** on an audio output card. There is no hosted one, so unset or
empty means no editor: the action stays, and choosing it opens a panel that
explains what to set (in the editor's Present tab, a shared presentation and a
published app alike). An `http(s)` URL points at your own
[AudioMass](https://github.com/nodaroai/audiomass). `off` (or `none`, `false`,
`disabled`) removes the action everywhere: no audio output card offers it. See
[Editing audio](./community-edition-quickstart.md#editing-audio).

Other build-time frontend env vars (all `VITE_*`, all inlined by Vite at
build time):

| Var | Description |
|---|---|
| `VITE_STUDIO_URL` | Base URL of the external Studio app (studio.nodaro.ai) for "Open in Studio" deep links. Default `https://studio.nodaro.ai`. |
| `VITE_PERSON_URL` | Base URL of the external Person app (person.nodaro.ai) for the home screen "Open Person" card. Default `https://person.nodaro.ai`. |
| `VITE_GTM_ID` · `VITE_CLARITY_ID` | Optional analytics: a Google Tag Manager container (with your GA4 tag inside it) and a Microsoft Clarity project. Empty = nothing is loaded. They load only on the production host named in `frontend/index.html`, never inside an iframe or on a public app, presentation, embed or profile page. Where Clarity loads, it also gets the app's own events (below) and the signed-in account's internal id, plan, and a `staff` tag for admin accounts. |
| `VITE_GA_ID` | The measurement id (`G-…`) of the GA4 tag inside that container. It loads nothing itself: the app addresses its own events to that tag with it — `sign_up`, `login`, `workflow_run` (once the server accepted the run) and `begin_checkout`, plus the signed-in account's internal id as the GA user id, its plan as a user property, and an `internal` traffic type for admin accounts (filter it out with GA's Internal Traffic data filter). Empty = none of these reach GA, even with the container loaded. |

### Template seeder claim (Cloud)

On Cloud, the boot-time template sync (the marketplace templates behind
`NODARO_SEED_MARKETPLACE_TEMPLATES`, and any `NODARO_TUTORIAL_PACKS`) writes
only from **one** environment per database (the one exception, an environment
with `PUBLIC_URL` unset, is below). Several Cloud environments can
share a database (a staging deployment beside production, say) while differing
in configuration, and `PREVIEW_STOP_RULE_ENABLED`, for one, changes what the
sync writes; with both writing, each deploy would overwrite the other's
templates.

- **The first Cloud environment with a `PUBLIC_URL` that seeds claims the
  database.** It writes one
  `app_settings` row, key `template_seeder_claim`, value
  `{"url": "<its PUBLIC_URL origin>", "claimedAt": "…"}`. The write is
  insert-if-absent, so of two environments booting at once exactly one takes
  it. Replicas of one environment share its `PUBLIC_URL` and all seed.
- **Any other environment refuses.** It writes no template row, no system
  account and no tutorial category, logs one warning
  (`[tutorial-seed] not seeding: the database's template seeder is … and this
  environment is …`), and carries on booting.
- **`PUBLIC_URL` names the environment.** It is read as an origin
  (`https://App.example.com/` and `https://app.example.com` are the same). An
  environment with nothing to seed (neither variable set) never reads or takes
  the claim.
- **A Cloud environment with `PUBLIC_URL` unset** (empty, or only whitespace)
  has nothing to claim with, so it never writes the claim. It still reads it:
  while no claim exists it syncs exactly as before (and the claim stays free
  for the first environment that has a `PUBLIC_URL`); once another environment
  holds the claim it refuses like any other, with one warning
  (`[tutorial-seed] not seeding: the database's template seeder is …, and this
  environment has no PUBLIC_URL to compare with it`). It never borrows another
  URL (the CORS origins or the production host) to pass as an environment.
- **A Cloud environment with `PUBLIC_URL` set but malformed** (not a URL, or a
  scheme other than `http`/`https`) is misconfigured, and **always refuses**,
  whether or not a claim exists: it writes no template row and no claim, and
  does not read the claim either. It logs one warning saying what is wrong
  with the value without printing the value (`[tutorial-seed] not seeding:
  PUBLIC_URL is set but is not a URL …`), and carries on booting. Fix
  `PUBLIC_URL` and restart to seed.
- **Community and Business never claim.** They run against their own database
  and sync exactly as before; the row is never read there.

The row is visible to admins in `GET /v1/admin/settings`. **To move the claim**
(production's URL changed, or a different environment should seed), point it at
the new environment's `PUBLIC_URL` origin, then restart that environment:

```bash
curl -X PUT "$PUBLIC_URL/v1/admin/settings/template_seeder_claim" \
  -H "Authorization: Bearer <platform operator token>" -H "Content-Type: application/json" \
  -d '{"value": {"url": "https://app.example.com"}}'
```

or, in SQL, `UPDATE app_settings SET value = '{"url": "https://app.example.com"}'
WHERE key = 'template_seeder_claim';`. Deleting the row instead hands the claim
to whichever Cloud environment with a `PUBLIC_URL` seeds next; until one does,
an environment with no `PUBLIC_URL` seeds again without taking it.

### Model maker marks (`logoUrl`)

`GET /v1/models` names each model's maker (`maker: { id, name }`; a model the
instance offers under its own label names none) and can carry the maker's
official mark as `logoUrl`, for apps that draw a model picker. A
company's mark is its trademark, so none ships with the app: an instance
publishes the marks it has the right to show, and every other maker's
`logoUrl` is `null` (apps then draw the maker's name or initial). This works on
every edition, and an instance that publishes nothing needs nothing.

To publish a maker's mark:

1. **Upload the file** to the bucket behind `R2_PUBLIC_URL`, at
   `brand/makers/<maker id>.svg`, stored with `Content-Type: image/svg+xml`
   — a file stored with any other type is not published, and the server logs
   which file and why. One convention for every maker: an SVG (wrap a raster
   mark in one), the company's official mark from its brand resources, with no
   scripts — on the bundled stack, media is served from the app's own origin.
   The maker ids are the `maker.id` values the API returns:

   ```bash
   curl -s "$PUBLIC_URL/v1/models" | jq -r '[.sections[].families[].models[].maker.id // empty] | unique[]'
   ```

   Use the R2 dashboard, the MinIO console, or any S3 client, for example
   `aws s3 cp google.svg s3://<bucket>/brand/makers/google.svg --content-type image/svg+xml --endpoint-url <your storage endpoint>`.

2. **Declare it** in the `app_settings` row `model_maker_logos`: the list of
   maker ids whose mark the instance publishes. On Business and Cloud, as the
   platform operator:

   ```bash
   curl -X PUT "$PUBLIC_URL/v1/admin/settings/model_maker_logos" \
     -H "Authorization: Bearer <platform operator token>" -H "Content-Type: application/json" \
     -d '{"value": ["google", "openai"]}'
   ```

   An id that names no maker is refused with a 400 that lists the valid ids.
   On Community, which has no admin API, write the row in SQL (an id that names
   no maker is ignored):

   ```sql
   INSERT INTO app_settings (key, value) VALUES ('model_maker_logos', '["google", "openai"]')
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
   ```

**The server checks the file before it publishes the address.** A declared
maker gets a `logoUrl` only once its file is in the bucket as an SVG: the API
asks storage directly (a `HEAD` on the object), never through the CDN, because
the CDN — and, on the bundled stack, Caddy under `/storage/` — keeps a "not
found" answer for a year: a client that fetched the address before the file
landed would break it there for a year. So the two steps can come in either
order, and a missing, misnamed or mistyped file only means `null`, never a
broken address. For the same reason, **never open the address in a browser to
see whether an upload worked**: check with the storage console,
`aws s3api head-object`, or `curl -I` (a HEAD). The backend's storage key must
be able to read objects (the `Object Read & Write` key from 2d can).

**Nothing in the app deletes these files.** `brand/makers/` is the
deployment's own folder, like `site-assets/`: a delete that reaches a key under
it — an asset row or a cleanup that names it — skips the file and logs a
warning. Remove a mark from the storage console when you mean to.

**When it shows.** A changed declaration is read within a minute. Each file's
check stands for five minutes; after that the last verified address is served
while the file is checked again in the background (only the first check of a
declaration is waited for). A check that fails — an outage or a timeout, not a
missing file — keeps the last verified address and is tried again after a
minute. `GET /v1/models` itself may be cached for five minutes, so a newly
published mark appears within about ten minutes.

**Replacing or withdrawing a mark.** The address carries the file's version
(`?v=…`, from the stored object's ETag and modified time), so to replace a mark,
upload the new file over the old one — even the same bytes uploaded again get a
new address, which no "not found" cached for the old one can shadow — and the
old address keeps serving the old file from the cache. To withdraw a mark, take
its id out of the declaration (its `logoUrl` returns to `null` once the
declaration is read again, within a minute) or delete the file (within the
same five-minute window).

### Hiding provider details (`HIDE_PROVIDER_DETAILS`)

For a white-label deployment whose admins are a customer's people. With
`HIDE_PROVIDER_DETAILS=true`, nobody who uses the deployment, its admins
included, can see which provider served a generation, what a generation cost
the platform, or that generations are routed between providers.

- **Admin screens that are not served.** Their routes are not registered, so
  they answer 404 like any route that does not exist, and the admin menu leaves
  them out: Video Route, the provider credit balance, Credit Audit, the motion
  price check, Provider Safety, Credit Anomalies, the provider invoices on
  Numbers, and the per-provider ceilings of Live Usage. Screens a private
  plugin adds about providers and routing are left out the same way (see
  below).
- **Admin answers that leave fields out.** Jobs and the review queue (the
  provider, its task and its cost, how the job was routed, its recovery notes,
  and the run's price breakdown), app reports, Models and pricing (each price
  is shown and typed as what users are charged: the price list's own price,
  the provider's cost and every figure derived from them are left out, a price
  the platform sets is shown but cannot be changed there, and a price named
  for the lane a call runs on is not listed), Content Check (which supplier a
  check was for), Live Usage (per-provider rows), Settings (the provider,
  routing and cost settings are absent, and a request for one answers 404),
  Numbers and the admin's analytics (cost figures and their exports; the
  customers at risk are ordered by what they paid, and a run whose model is
  known only by its provider reads "other"), the nightly copy to the data
  warehouse (the provider and cost columns and tables are left out) and a
  user's money page. A filter by provider is read as if it were not there, and
  the jobs search never finds a job by a provider's name. Wherever a price id
  is served (the admin Usage page, the warehouse copy, a person's own credit
  history and usage summary, the paying account's billing usage and price
  list), one named for the lane a call ran on reads as the same call with no
  lane named, and no provider is named beside it; the billing price list
  leaves such prices out.
- **Held settlements.** A routed run held for its settlement is listed and
  decided only by the admins `PLATFORM_OPERATOR_EMAILS` names, whether or not
  the deployment has a payer account: `GET /v1/admin/video-route/holds` lists
  the held runs with what each decision would charge, and
  `POST /v1/admin/video-route/holds/:jobId` decides one. To every other admin
  those routes do not exist. With no one named, a held run stays held.
- **Text a user or an admin reads.** A job's error and its details, the
  notice beside a result that was cut short or came back unchanged, a node's
  or a run's error, an error answer, the error event of a stream, a webhook's
  body (one sent now or one recorded earlier), a shared result, a trend run,
  what a plugin reads of a job, and the job views of the MCP tools say "the
  provider" where they would name one, and the model and node lists name none.
  A model's name drops a "(via …)" that names the provider serving it, a
  message that names a provider's key (`KIE_API_KEY`, …) says "the provider
  key", and a sentence that only says a run was routed reads without it.
- **The keys of a served job.** A job's input and result carry the task they
  continue from, or made, as `providerTaskId` alone, never under a provider's
  name, and none of a provider's own flags; a long video's progress keeps only
  how far it got and its plan; and no job carries its price breakdown. A job
  someone else made carries no task at all, whether an admin reads it (the
  jobs routes, the run lists, gallery reports) or anyone reads it from the
  public gallery: only its owner continues it.
- **Messages that leave the deployment.** A plugin's Slack posts are not sent
  (the plugin is answered `not_configured`), and the deployment's own
  notices (the credits digest included) carry no provider's name, cost or
  balance.
- **What runs is unchanged.** Routing, price lookups, holds, charges,
  settlement and recovery read nothing of this setting (a test keeps it that
  way). Nothing stored changes either: the rows keep what they keep, and
  turning the setting off shows everything again.
- **Where it is read.** Set it on every service of the deployment: the API,
  which also serves the site, and every worker. The API logs
  `[provider-details] server: provider details are hidden on this deployment (HIDE_PROVIDER_DETAILS)`
  at boot. The container also writes it into the site's `/config.js` at boot
  (`providerDetailsHidden: true`), so the editor and the admin site hide the
  details from their first screen, and `GET /v1/billing/surface` answers
  `providerDetailsHidden: true` as well. Off (`false`, `0`, unset or blank),
  every answer is the same as on a deployment without the setting; any other
  value stops the API from starting.
- **Database side.** A signed-in browser can also read some tables straight
  from the database, without the API. While the setting is on, an admin who
  reads them that way gets no rows of the settings, the model prices and their
  history, the credit anomalies, the credit cost audit, app reports or admin
  alerts; people get none of their own Copilot turn records; and the admin
  Usage read leaves out each row's provider. The database keeps its own copy
  of the setting, written each time the API starts, only where the variable is
  set, and only by an install whose runtime environment is `production`
  (`RUNTIME_ENV`, or the environment name Railway gives): a staging or local
  backend that shares the database never changes it, and its log says so when
  its own setting differs from the copy. A self-hosted install therefore sets
  `RUNTIME_ENV=production` too. A write that fails (before the database has
  the update that adds the copy) is tried again for a while. To turn the
  setting off, start the production API once with it set to `false`; removing
  the variable leaves the database's copy as it was. Apply the database
  updates before turning the setting on: the customers-at-risk list needs them
  too. One limit remains: run node states and saved nodes, which people read
  for their own runs and the workflows they can open and admins for
  everyone's, can hold a provider's own wording of an error.
- **Private plugins.** A plugin is told through `features.providerDetailsHidden`
  and then serves none of its own screens about providers and routing, and a
  screen it marks as about providers also answers 404 from the platform
  itself; a plugin release from before this setting does not know it, so pair
  the setting with a plugin release that does. A plugin may also name the
  suppliers it talks to (`services().providerNames`), and those names are
  replaced in served text like the providers the platform knows itself.
- **What it does not hide.** A model's id can name the provider that serves
  it, and the add-node search matches ids, so typing a provider's name can
  still find such a model. A saved workflow keeps the editor's own field
  names, three of which name a provider (`kieTaskId`, `outputKieTaskId` and
  `generateKieTaskId`: the tasks Extend Video, Video Upscale and a voice set
  up for the music tools continue from), and the editor sends that name when
  it continues such a result. The price screens answer which prices can be
  charged exactly, so an admin who asks about many prices in a row can work
  out the price list's own price behind each one. A person's own result keeps
  the task it can be continued from, and not every way a model is run gives
  one, so its owner can tell such results apart. The Schedule Trigger offers
  to retry on the cheaper lanes only, and its help (served to agents too)
  says a call can be served on more than one lane. On an install that is not Cloud, the first-run setup and the
  provider keys page name the providers whose keys they take. A result's link
  is served as stored and is never rewritten, whatever host it points to.
  Words a model wrote (a caption, a script, an answer) are served as written,
  even when they name a provider. And how long an admin's job search takes
  can still differ with how many stored errors name a provider.

## Surface profile (`NODARO_SURFACE_PROFILE`)

**Business and Cloud editions only.** The Community edition ignores
`NODARO_SURFACE_PROFILE` entirely and always serves the stock surface — set
`EDITION=business` (or `cloud`) to use it.

Set `NODARO_SURFACE_PROFILE` to inline JSON or `@/path/to/profile.json` to narrow
the UI without a rebuild: hide nav entries and dashboard tabs, deny node and model
types, set the product name, sibling-app links and login methods, pin a default
locale, and force outputs private. It rides the same `/config.js` channel as the
values above (env → validated at boot → mirrored to the browser); a malformed
*field* degrades element-wise to that field's default with a warning, but a
profile that is set and does not load at all — an unreadable `@file`, invalid
JSON, or a value that fails validation as a whole — **refuses to boot** on
Business/Cloud (`[surface-profile] FATAL … Refusing to boot a narrowing
deployment mainline-open`, exit 1): a narrowing deployment must never come up
serving the full surface. Unset = the full default surface. The profile can only
**narrow** — it never turns on a surface the edition gates off. Fields (all
optional; each array empty = "keep the default"):

- `nav.hide`: `["gallery","explore","pricing","templates","apps","community","integrations"]`.
  Hiding `apps` also stops the public app listing: the marketplace browse
  (`GET /v1/apps/browse`, favorites included — what the SDK's `apps.list()`
  and the CLI's app listing read) and the MCP tool `list_apps` in its public scope list
  no published apps. A components-only browse (`publishType=component`, the
  editor's component marketplace), a person's own apps (`GET /v1/apps/mine`,
  `list_apps` with `scope: "mine"`) and the reads of one app by its link
  (`/app/<slug>`, `/embed/<slug>`, `run_app`) are unchanged; whether other
  people's work is readable at all is `outputs.allowPublic`. Hiding `gallery`
  also unregisters the public `/v1/gallery` route.
- `dashboard.tabs`: one ordered whitelist of the home screen's sections. The
  workspace filter on the **Continue** tab (`workflows`, `projects`, `studio`)
  renders the intersection of this list with its three lists, in the list's
  order, and falls back to all three when the list names none of them (the home
  screen's main list can never go blank). Every other key gates one section —
  and, for the three that also have a sidebar entry, that entry too: `apps` the
  Nodaro apps band on **Continue**; `templates` the "Start from a template" row
  on **Explore** and the Templates sidebar entry; `tutorials` the "Level up"
  tutorials on **Explore** and the Tutorials sidebar entry (the Explore tab is
  not rendered when neither `templates` nor `tutorials` is kept); `miniapps`
  the MiniApps sidebar entry; `statistics` the stats overview on the Executions
  page. The Templates and MiniApps sidebar entries are new — a whitelist that
  leaves their keys out keeps them hidden, so a narrowed deployment upgrades to
  exactly the surface it had; `nav.hide` still applies on top. So list every
  section you want to keep — e.g. `["workflows","projects","statistics","tutorials"]`
  keeps the flat-workflows and projects lists (hiding the Studio list), the
  tutorials and the Executions stats, and drops the Nodaro apps band, the
  template row and the Templates and MiniApps sidebar entries. `mcp` is the
  fourth Jump back in list — the flows an MCP client created in the
  auto-managed "mcp" project — and is hidden the same way. Full key set:
  `["workflows","projects","apps","miniapps","templates","tutorials","statistics","gallery","studio","mcp"]`
- `nodes.deny` / `models.deny`: node types / model ids to remove everywhere — the
  picker, `GET /v1/nodes`, `GET /v1/models`, the MCP tools, and at run time (a
  denied node fails with `node_not_available`)
- `nodes.allow` / `models.allow`: WHITELISTS — when non-empty, ONLY the listed
  node types / model ids are offered (then `deny` still subtracts). The safer,
  recommended shape for a curated deployment: a new platform node or model is
  unavailable until the deployment lists it, instead of available by omission.
  The inversion is scoped to gateable ids — utility nodes (`sticky-note`,
  `preview`) and workflow-internal pseudo-types are never denied by omission,
  only by an explicit `deny` entry.

  A model allow list withholds the models `GET /v1/models` lists (and the
  LLMs). A model it does not list is not withheld by omission: withhold its
  node with `nodes.allow` / `nodes.deny`. FLUX Fill Pro (`flux-fill`, a
  Modify Image and Image to Image model), Wan Animate Move and Replace
  (`wan-animate-move`, `wan-animate-replace`, Motion Transfer models),
  LatentSync, HeyGen Lipsync Precision and Lipsync 2 Pro (`latentsync`,
  `heygen-lipsync-precision`, `lipsync-2-pro`, Lip Sync models) and Suno
  v4.5 Plus, v4.5 All and v4.5 (`suno-v4_5plus`, `suno-v4_5all`,
  `suno-v4_5`, the Suno versions `V4_5PLUS`, `V4_5ALL` and `V4_5`) are
  listed, so an allow list that leaves one out refuses it on its route
  (`/v1/image-to-image`, `/v1/motion-transfer`, `/v1/lip-sync`, the
  `/v1/suno/*` routes) and in workflow runs (`403 model_not_available`),
  while the node's other models keep running.
  A models override saved in Admin → Availability before a model was listed
  does not tick a model listed later, so it stays off there until an admin
  ticks it. The models listed later so far: `flux-fill`, `wan-animate-move`,
  `wan-animate-replace`, `flux-lora-character`, `latentsync`,
  `heygen-lipsync-precision`, `lipsync-2-pro`, `suno-v4_5plus`,
  `suno-v4_5all` and `suno-v4_5`.

  A trained character's model (`flux-lora-character`, FLUX.1 [dev] with the
  character's own LoRA) is a model a restriction can name, though no menu,
  `GET /v1/models` or MCP `list_models` offers it: a Generate Image run
  switches to it on its own when the one character it names has a trained
  model. Admin → Availability lists it as "Trained character (FLUX LoRA)".
  Where a restriction withholds it, a run does not switch: it runs the model
  the node (or the request) names, at that model's price, and uses the
  character through its reference pictures, exactly as for a character with no
  trained model. This holds in the editor, on `/v1/generate-image` and in
  workflow runs. A request that names `flux-lora-character` itself as its model
  is refused (`403 model_not_available`). A deployment with no model
  restriction runs trained characters as before.

  A model restriction holds on the model a request RUNS on, not only on the
  one it names. A request that names no model is judged as the default its
  route would run — the image default for its aspect ratio, a feature's
  default LLM, a route's one fixed model — and a model named outside
  `provider` (`llmModel`, Suno's `model`, Add Captions' `transcribe_provider`,
  a surround continuation's `refineProvider` when `refine` is on) is judged
  too, before anything is created or charged
  (`403 model_not_available`, on the run and on `POST /v1/quote` alike). Add
  Captions that names no transcription engine runs the first engine the
  deployment offers, in the order `incredibly-fast-whisper`, `elevenlabs-stt`,
  `nemotron-3-5-transcribe`, `whisper` (its editor menu lists only those, and
  its price follows the engine — per minute on Nemotron); one that must
  transcribe where none of the four is listed is refused with a message
  saying so, while one that brings its own captions, transcript or subtitle
  text still runs. A
  `provider` that names an engine rather than a model is judged as the model
  that engine runs, never as a model that shares its name: Motion Transfer's
  Kling options as the motion-transfer models, Generate Script's legacy
  script providers as the LLM they run, Video Upscale's Topaz as
  `topaz-video`, and Generate Music's MiniMax music engine as no catalog
  model at all (the catalog's `minimax` is the MiniMax video model). Video
  Retake is judged as `ltx-2.3-pro`, the model it runs. A
  workflow run (an app run, a scheduled or webhook run, an MCP or API run)
  judges its nodes the same way: a node that names no model is judged on the
  default it would run — Generate Image's for its ratio, Image to Image's edit
  default, a video or speech node's default, Generate Video Pro's and Edit
  Video Pro's `seedance-2`, Add Captions' first offered engine, a single-model
  node's one model — and fails with `model_not_available` before its job is
  charged. So list
  every model the deployment runs, the LLMs behind its text features
  included: a request whose model is not listed is refused, not run on an
  unlisted default. A deployment with no `models.allow` / `models.deny` and no
  models override in Admin → Availability is not affected.

  In the workflow editor, a node made from its defaults (added from the node
  picker, the sidebar, a handle's add menu, or an action that adds a step),
  and a node reset to its defaults (Reset to default in its preset menu),
  whose default model the deployment withholds starts on the first model its
  own model menu offers that the account can run, and the menu shows it. On
  a video model menu that marks the models an account's free-credit video
  limits lock (Generate Video's, Extend Video's), a locked model is skipped;
  when every model the menu offers is locked, the first one it offers is
  taken. A node that names no model is judged on the default it
  runs (Describe Image on its feature's default LLM).
  A saved node keeps the model it holds (its menu still lists it, and a run
  refuses it), and a copied, pasted or duplicated node keeps its source's
  model. Where the menu offers no model, the default is kept.

  Nodes the server creates follow the same rule, over the same menus in the
  same order: a workflow an MCP client writes (`create_workflow`,
  `update_workflow_json`, `import_workflow`), the nodes a Copilot edit adds,
  a template's Use template, and the starter workflow of a new account. There
  it applies to a node new to the workflow whose model is not named — it
  would run its default; a model the writer names is kept (and refused at run
  where it is withheld). The MCP tools and the Copilot say which nodes they
  started on another model. A workflow written through the REST API
  (`POST /v1/workflows`, `PATCH /v1/workflows/:id`, `POST /v1/workflows/import`)
  is stored as sent.

  A model menu judges each of its options as the model it makes the node
  run, as the run does: Generate Music's MiniMax engine is offered even where
  the MiniMax video model is withheld, and Motion Transfer's Kling options
  follow the motion models they run (Kling 2.6 is `motion-transfer`, Kling 3.0
  `kling-3.0-motion`; the Wan Animate options are the models of the same id). Some menus list their models by hand or by values that
  are not model ids — Suno's versions,
  the voice changers, Video Upscale, Transcribe, Text to
  Audio, Voice Design, Generate Music, Reference Board and the Generate Video
  Pro planner — so those nodes keep their defaults: list those defaults, or
  the nodes are refused at run. A deployment that restricts no models keeps
  every default as it is, even one an admin switched off on the models page.

  The lists hold on the direct API too: every route that spends credits is
  checked as the node it runs, whatever its path — `POST /v1/suno/generate` as
  `suno-generate`, `POST /v1/edit-image` as Upscale Image, Remove Background or
  Modify Image by its `provider`, `POST /v1/social/publish` as the platform's
  post node or Publish to Social, an entity's sheet, motion and caption routes
  as that entity's node, a node's `/continue` and streaming routes as the node,
  Recast's routes (its script revisions and plan included) as
  `generate-video-pro`, the render a recast produces, and a Studio production's
  sequence generation as `generate-video`.
  Three gateable ids have no canvas node, and are listed in `nodes.allow` /
  `nodes.deny` and Admin → Availability exactly like a node:
  - `cast-swap` is Video Remake — `POST /v1/video-remake` and its routes,
    and every trend run (`POST /v1/trends/:slug/estimate`
    and `/runs` answer `node_not_available` where it is not offered, and the MCP
    tools `video_remake`, the Full Quality pair and the trend tools are not listed).
  - `film-pipeline` is the film pipeline (Story → Video, Cloud) — `POST /v1/pipelines`
    and every pipeline route that starts or continues a pipeline's work (branch,
    fork, stage approvals, edits and rejections, scene and shot regenerations,
    retries, entity actions, sub-gates, scene helpers, stage chat and applying
    a chat proposal)
    answer `node_not_available` where it is not offered, before anything is
    reserved. Reading a pipeline, its events and its stages, switching a run to
    manual, and `POST /v1/pipelines/:id/cancel` stay open, so a pipeline started
    before can still be followed and stopped. The MCP tools `start_pipeline`,
    `branch_pipeline`, `chat_pipeline_stage` and `apply_chat_proposal` are not
    listed (the read tools stay). A pipeline already running when the feature is
    withheld does not start its next stage — an automatic run included: it
    fails with `node_not_available` and its unspent reservation is refunded. A
    pipeline paused at an approval gate stays paused. The canvas node that opens one (`generative-pipeline`,
    Story → Video) is a node of its own: list both for the editor's pipeline.
    The film pipeline's image and video prompts do not pass this deployment's
    prompt policy (`PromptPolicy`), so a deployment that relies on one should
    not list `film-pipeline`.
  - `video-director` is the Video Director — `POST /v1/video-director/run`
    (the MCP tools `create_explainer` and `create_launch_video`). Its speech,
    alignment and render steps are each gated as their own node
    (`text-to-speech`, `forced-alignment`, `render-video`), so list those too:
    the two MCP tools are listed only where all four are offered.

  With `nodes.allow` set, a credit-spending route that is linked to no node is
  refused with `node_not_available` (the whitelist never allowed it) and logged
  once; the one route that runs no node (Copilot, which `features.hide`
  governs) is not node-gated. Also with `nodes.allow` set, a step a Nodaro Cloud engine's job
  sends to another route is gated as the node the user ran, the engine's own:
  every step of a Video Remake run follows `cast-swap`, so allowing Video
  Remake is enough. Each step's models are still judged as the
  step's own, and a direct call to one of those routes is gated by its own
  node. An admin can further adjust availability at
  runtime from **Admin → Availability** (full list with per-item toggles); a
  stored runtime override replaces this factory set until "Reset to factory".
  The two layers differ in who they apply to. A **node type left off in Admin →
  Availability** is hidden from the deployment's users only: admins still see
  it in the picker (marked `ADMIN`), can save workflows that use it and can run
  it — so an admin can keep using a node they have not released. A removal made
  by this **profile** carries no such exception: being an admin never hands back
  a node the profile removed. The profile is not a hard floor, though — the
  runtime override *replaces* it, so an admin who ticks a profile-removed node
  **on** in Admin → Availability releases it to everyone; a hoster who must
  prevent that should not grant the admin role. Models have no admin exception
  at all: a model turned off is off for admins too.

  A stored override decides only what it was saved knowing. An id that became
  gateable after the override was stored (`cast-swap`, and later
  `film-pipeline` and `video-director`), and a route that is
  checked as its node only since then (the nested routes above), keep their
  factory state until the override is saved again — so upgrading never turns
  off something users had. Admin → Availability says when the stored override
  predates them; saving it from that page applies its list to them too,
  including the routes of any node left off. A brand-new node is not such an
  id: an override that does not list it withholds it from users until it is
  ticked, as before.

  What follows from "hidden from users, kept for admins":
  - A run is judged as the user it executes as. An app or presentation run
    executes as the person running it, so a user can never reach a hidden node
    through something an admin built — the node fails with `node_not_available`
    before it creates a job or reserves credits. A **scheduled or webhook-
    triggered** run executes as the workflow's owner, and an API token or
    connected app acts as its owner too: if that owner is an admin, the run may
    use a hidden node. Treat a webhook URL on such a workflow accordingly.
  - Publishing is judged as the users' view, whoever publishes: an app, a
    component or a template that contains a hidden node is refused with
    `node_not_available` until the node is removed or released.
  - Public discovery (`GET /v1/nodes`) always shows the users' view. The MCP
    tool list is a signed-in session's, and shows what that session's user may
    run: an admin's session lists a tool whose node is hidden from users (see
    the MCP tool list below).
  - A capability that lives *inside* another node follows the dedicated node it
    duplicates. Web Scrape's **Instagram source** is the Instagram node's scraper
    behind another door, so turning the Instagram node off also withdraws that
    source — from the dropdown, from runs (`node_not_available`, named
    `web-scrape:instagram`) and from publishing — with the same admin exception.
    Web Scrape's other sources are unaffected, and saving a workflow that still
    points at the source is not refused (its owner has to be able to move off
    it); running it is.
  - An admin role change reaches this check within about five minutes (the
    admin lookup is cached per process).

  **Before the viewer's answer.** The editor asks `GET /v1/surface/availability`
  once a viewer is signed in, and that per-viewer answer (this profile, the
  Admin → Availability override and the admin's model switch, with the admin
  exception) decides what it offers. Until it arrives, when the request fails,
  after sign-out, and on pages that never ask (a published app, a
  presentation), a deployment that sets lists is judged by its own lists, by
  the rule above: with `nodes.allow` set a node type it does not list is not
  offered (utility nodes excepted), nothing `nodes.deny` names is (a denied
  `voice-clone` takes the one-off clone with it), and `models.allow` /
  `models.deny` and `worlds` are read the same way. So from the first paint
  nothing the lists withhold is drawn (the node picker and sidebar, the model
  menus, the white-label header's worlds and menus, a published app's cards,
  an input that follows a node) and nothing they offer is hidden. What the
  lists cannot carry shows only with the answer: a node or model an admin
  switched off may show until it arrives, one an admin released beyond the
  lists appears when it does, and Site Capture shows unless the profile denies
  it, also on an install that switches it off. Two readers wait instead of
  guessing: on a deployment that sets node lists, Web Scrape's source dropdown
  offers only the node's current source until the answer arrives (which source
  follows which node is the server's to say), and a use-case node's cameras
  settings appear only with the answer, because its run reads one recording
  until then. A deployment that sets no lists withholds nothing before the
  answer, as before. Whatever the browser shows, the server refuses a
  withheld node or model at write and run.

  **The MCP tool list follows the offer** (decided 2026-11-11). Where the
  deployment restricts what it offers — `nodes.allow` / `nodes.deny`,
  `models.allow` / `models.deny`, `worlds.allow`, `imports.links: false`, or an
  Admin → Availability override that leaves a node off — an MCP session lists
  a tool only when everything the tool needs is offered to that session's
  user, judged by the checks a run is judged by:
  - the node its route runs (the same route-to-node resolution the run's
    refusal uses, including `cast-swap`, `film-pipeline` and `video-director`
    and every step a call runs in sequence), or the node a tool that quotes,
    plans or continues a run prepares;
  - the `studio` world, for the Studio production tools that make or change a
    production;
  - link imports, for `download_youtube_audio` and `capture_site` (every call
    of either reads another site);
  - where models are restricted, at least one Suno model, for the Suno tools
    that run one.
  Tools that read the user's own data, act on work already made, hand out
  uploads, run saved workflows, apps or components (each node is judged when
  it runs) or serve documentation are always listed. A call naming a tool
  that is not listed answers the run's coded refusal (`403
  node_not_available`, `model_not_available`, `link_imports_disabled`, or
  `world_not_available`) before anything is created or reserved. The list is
  worked out per request, so it follows an Admin → Availability change within
  the same minute a run's refusal does. `get_node_skill` refuses a withheld
  node the same way, and `start_workflow_editor`'s node catalog leaves it out.
  Every document the MCP tools serve (the film and video director guides, the
  workflow editor, the recipes, the node skills, the Studio and Recast
  guides) opens with a generated note where it names a tool the session is
  not listed or a model the deployment withholds, saying exactly which; its
  text is otherwise served as written. `list_models` lists a model only where
  a node offered to the session runs it (which nodes run a model is derived
  from the node registry's providers, the model catalog's kinds and modes,
  and the models each node's route runs), and its recommendations name only
  listed models. A listed tool whose description or arguments name a tool the
  session is not listed or a model the deployment withholds ends its
  description with the same kind of note; its arguments are left as they are,
  and a call naming a withheld model is refused with `model_not_available`.
  Where none of the above is set, the tool list is unchanged. What each tool
  needs is one table in the backend (`lib/mcp/tool-needs.ts`), held to the
  code by a test; see [What a deployment offers](mcp/tools.md#what-a-deployment-offers)
  for what a client sees.
- `auth.methods`: `["email","google","sso"]` (plus `auth.ssoLabel` — `sso` is
  dropped from the list unless `ssoLabel` is set). A list that names **only**
  `sso` also turns on a server-side gate: every signed-in account must have been
  provisioned or linked through `/v1/sso/*` (it carries the service-role
  `app_metadata.sso` marker), and any other session is refused on its first API
  call with `403 sso_required` — a self-registered account against the reachable
  auth stack cannot spend. The one exemption is the deployment's
  `billing.payerAccount` (see `billing` below), which can also always sign in
  with its platform-issued password at `/login?billing=1`. Adding `email` to the
  list disables the gate for the whole instance.
- `siblings.apps`: `[{ "label": "...", "url": "..." }]` — replaces the Nodaro
  family links in the product switcher
- `brand.productName`: replaces the wordmark and the document title (absent =
  the static `<title>` shipped in `index.html` is left untouched). The MCP
  server says it too: its name, its tool descriptions, its refusals, the
  documents its tools serve and its widget pages name the deployment instead
  of the platform, and a product named after the platform is said the way the
  deployment's screens say it (the house upscalers carry the deployment's
  name), while Video Remake's engines keep their names, Nodaro Prism and Nodaro
  Pulse, on every deployment. Tool names and other
  identifiers a client stores stay as they are
  ([MCP: a deployment's own name](mcp/tools.md#deployment-name)).
- `brand.wordmark`: short lockup text rendered **beside your own logo mark** in
  the sidebar header — for a deployment that ships its own `/logo-*.svg` files
  and wants a tile+text lockup (e.g. productName `"Acme Studio"` with wordmark
  `"Studio"`). Absent = a custom-branded install keeps the text-only header.
  `productName` still drives the document title and accessibility name.
- `brand.description`: replaces the `<meta name="description">` (absent = the
  built-in default is kept)
- `brand.logo`: see [keys read by client apps](#keys-read-by-client-apps) below
- `locale.default` / `locale.picker` (plus `locale.offered`, below). `picker`
  may be left out beside the other locale keys and then means shown; before,
  leaving it out discarded the whole `locale` block, `default` included
- `outputs.allowPublic`: `false` forces every output private regardless of the
  user's preference, and every read that hands one person's work to someone
  else answers as if nothing were public:
  - **Listings** list nothing: the public view of `GET /v1/gallery`, the
    community listings (browse and favorites), the app and component
    marketplace (`GET /v1/apps/browse`), the template marketplace
    (`GET /v1/templates/browse`), and the `scope: "public"` of the MCP
    `browse_gallery`, `list_jobs`, `list_apps` and `list_components` tools.
  - **Pages** of that work are not found (`404 not_found`): a community
    listing's card, its full detail and its clone; a template someone else
    listed on the marketplace, by its page and its clone; and the gallery's
    report form.
  - **Links shared before the switch was set** stop working for everyone but
    the owner: a workflow shared with `settings.studio.shared`
    (`GET /v1/public/workflows/:id`, which takes no sign-in) answers exactly as
    one that is not shared, its editable copy is refused, and a public Cine shot
    (`GET /v1/shots/:id`) reads as a private one. The share flag itself is left
    as its owner set it; only the reads change.
  - **Another person's job by its id** reads as not found: the MCP `get_asset`
    and `display_asset` tools, the items `list_favorites` returns, and adding a
    favorite (`POST /v1/gallery/favorite`, MCP `favorite_asset`).
  - **A published app or component is its creator's alone.** Its page
    (`GET /v1/app/:slug`; an admin keeps a preview), its link card
    (`/og/app/:slug`) and its embed (`/v1/embed/:slug`) answer everyone else as
    for an app that does not exist, and so does a run of it started by anyone
    else: `POST /v1/app/:slug/run` and `/runs`, Restore, Retry
    (`/runs/:runId/resume`) and Render final, the MCP `get_app_inputs`,
    `run_app` and `retry_app_run` tools. A person's own past runs of someone
    else's app stay readable (`GET /v1/app/:slug/runs`, `…/runs/:runId`, MCP
    `get_app_run`). A component runs (`POST /v1/component/execute`) and is
    priced (`POST /v1/component/estimate-credits`) for its creator, and as
    part of a full run of a workflow that holds the component node, whoever
    owns the component. Anyone else reaching it by its name gets
    `Component not found`: MCP `run_component` and `get_component_inputs`, a
    direct call, and the editor's "Run this node" on someone else's component
    (also on a sub-workflow node that holds one, or a list driving one), so in
    the editor another person's component runs as part of a full run, not on
    its own. Its settings panel keeps the inputs and settings saved on the node
    and stops refreshing them from the published component.

  Work marked public before the switch was set, or carried over in a copied
  database, is therefore not served either. A person's own gallery, jobs, apps,
  components, templates, shots and shared workflows are unchanged for them.

  What the switch does **not** close: the presentation share links
  (`/v1/present/:token`, a separate feature) and the catalogs an administrator
  curates (tutorials, the Keepers shelf, trends, the shared library). A
  component placed in a workflow runs in that workflow's full runs, so someone
  who already knows a component's name can still run it by placing it in a
  workflow of their own; with every listing closed, nobody can find a new one.
  A file's address in your storage stays readable by whoever holds it.
- `voice.allowedGenders`: `["male"]` / `["female"]` / `["neutral"]` (any subset) —
  restrict voice pickers, policy-owned default voices, and TTS / speech requests to
  these voice genders. Empty (`[]`) = all genders, and nothing below is looked up.
  Enforced backend-side:
  - **Lists.** The premade list (`/v1/voices`), the ElevenLabs shared-voices
    library (`/v1/voices/library`, whose query gender is also forced to the
    allowed set) and the voice clones list (`/v1/voice-clones`) show only voices
    whose gender is known and allowed. The library's facet counts
    (`/v1/voices/library/facets`) are counted over that same narrowed set, so
    no count advertises a voice the listing hides.
  - **Use.** A voice is judged by its id alone, whatever `voiceType` a request
    states. Its gender comes from the premade catalog (by name or by id), from
    the caller's own clone (its recorded gender), or, for a Voice Library voice,
    from the gender the library stated when this install's library list served
    it while the lock was set (the library offers no lookup by id). A voice of a
    disallowed gender is refused with `voice_not_available`, and so is one whose
    gender none of these can establish, such as a library voice picked before the
    lock was set. A request is refused before any job is created or any credit
    reserved. This holds on:
    - `/v1/text-to-speech` and `/v1/text-to-dialogue`;
    - `/v1/voice-changer`: the voice a clip is converted into;
    - `/v1/voice-changer-pro` on an install connected to nodaro.ai: every voice a
      conversion names, judged under this install's own lock before the job is
      created and relayed. Under a lock, a voice list the install cannot read is
      refused too;
    - `/v1/generate-video` with a character voice (`characterVoices`): every voice
      the clip speaks in. On a model driven by an audio track (Seedance 2) that is
      the voice of each line it voices; on a model that speaks natively (Veo)
      it is the cast's first voice, which the spoken clip is revoiced into;
    - the Text to Speech, Text to Dialogue and Voice Changer nodes in a workflow
      run;
    - a Cloud plugin node that speaks in voices (Voice Changer Pro) in a workflow
      run: its voices are read with the reader its plugin declares and judged
      the same way. Under a lock, such a node whose plugin declares no reader is
      refused (`voice_not_available`, "This node's voices can't be checked on
      this deployment, so it can't run here.");
    - speech a film-studio pipeline generates: a shot's dialogue line, the
      narration and the revoicing of a spoken shot. A refused shot line is
      skipped like any line that failed (the shot keeps its clip as animated),
      and a refused narration fails the run;
    - Cloud plugin routes that check their voices through the plugin toolkit
      (`tk.voices.assertAllowed`).

    The speech worker checks every voice again before it is sent, so a queued
    speech job whose voice the lock refuses fails and is refunded.
  - **Dubbing** is refused under a lock (`voice_not_available`, "Dubbing is not
    available on this deployment."), on `/v1/dubbing` and the Dubbing node. A dub
    speaks in clones of its source's speakers, or in voices the dubbing service
    picks, so none of its voices can be established.
  - **Defaults.** Every default/fallback voice resolves to the first
    allowed-gender voice, including the voice a request sends when it names
    none. The Suno vocal-gender tags in the editor hide the disallowed side.

  Pair with `nodes.deny: ["voice-design","voice-remix"]` to remove the
  voice-creation nodes (whose output gender is not knowable up front), and with
  `"dubbing"` there to remove the Dubbing node a lock refuses. The lock judges
  voices this platform picks; it does not judge:
  - an audio track a request provides (Speech to Video and Lip Sync voice it as
    given and select no voice);
  - speech a video model generates in its own voice, including a natively
    spoken clip whose revoice failed, and a film-studio shot whose revoice the
    lock refused (the shot keeps the model's voice);
  - the AI Avatar node's voices in its text mode, which come from that node's
    own voice catalog;
  - a Cloud plugin lane, until it checks its voices through the toolkit.
- `jobs.errorDetail`: who reads a failed job's **provider words** — what the
  provider itself said about the failure, which the API carries as
  `error_detail` on a job, `errorDetail` on a failed node of a run and in the
  MCP job envelope, and `providerReason` on `diagnose_run`
  ([api-integration.md](./api-integration.md#the-providers-own-words-error_detail)).
  `"owner"` (the default, and what an absent key means): the job's owner and
  administrators. `"admin"`: administrators only — every other reader sees a
  failed job exactly as one the provider said nothing about (`error_detail`
  `null`, no `errorDetail` on a node's entry, no `providerReason`), with the
  same keys, so no client changes. Any other value, and a `jobs` that is not an
  object, reads as `"admin"`, with a warning. Enforced by the server on every
  surface that carries the words: the job reads (`GET /v1/jobs`,
  `GET /v1/jobs/:id`, `GET /v1/jobs/:id/status`, `GET /v1/jobs/status`,
  `POST /v1/jobs/batch-status`), a run's node states
  (`GET /v1/workflow-executions/:id`, its stream, the run lists and a shared
  workflow's run status), the MCP tools (`get_job`, `wait_for_job`,
  `list_jobs`, `get_asset`, `diagnose_run`), and the `job.failed` webhook
  event — a body recorded before the key was set loses the words too, on a
  retry and in the endpoint's delivery log. Who counts as an administrator
  (role `admin` or `super_admin`) is decided as each read already decides it:
  the job and run reads go by the role of an account signed in to the app, so
  a read through MCP, a personal API token or an app's token is never an
  administrator's there; the admin-only reads (the admin job pages, the
  all-accounts run list) use the admin check, which an administrator's own
  token passes too, and keep the words. A webhook delivery is never an
  administrator's. Whatever this says, the words go only to whoever may read
  them: a job's to its owner (never on another user's job), and a run's — its
  node states, and the jobs that belong to it — to a reader who can open the
  workflow the run executed (never to a published app's runner or a person
  running someone else's share link, nor on a share page to anyone but its
  creator). A use-case node's hidden run, states and jobs alike, is judged by
  the workflow run whose node started it, which it is linked to. A job that is
  not linked to the workflow run that started it (a few node types; a hidden run
  made before these links were recorded; and a run whose workflow was deleted)
  is its owner's, like a job that belongs to no run.
  Backend-only: stripped from `/config.js`. The key governs what the server
  serves from a job and from a run. Words an editor has already saved onto a
  workflow's nodes, before the key was set or on an administrator's own
  canvas, stay in that workflow and are read with it by anyone who can open
  it; a published app's copy of the workflow leaves them out.
- `mcp.byPath` / `mcp.path`: serve the MCP endpoint under a path on this
  deployment's own hosts instead of on a dedicated MCP host —
  `{"mcp":{"byPath":true}}`. Off unless `byPath` is `true` (or `"true"` /
  `"1"`); absent, `false` or any other value leaves every MCP answer exactly
  as it is without the key. `path` is where the endpoint answers, default
  `/v1/mcp`: `/v1/mcp` or a lower-case path under it (no trailing slash, at
  most 64 characters), which every proxy in front of the app already forwards
  to the API. Any other `path` falls back to `/v1/mcp`, with a warning. Needs
  `MCP_ENABLED=true` and `PUBLIC_URL` set to the deployment's http(s) address.
  See [MCP by path](#mcp-by-path-no-dedicated-mcp-host) for what a client
  sees. Backend-only: stripped from `/config.js`.
- `imports.inputLinks`: what a media input given as a link to another site
  does where link imports are off — see
  [Media inputs given as links](#media-inputs-given-as-links-importsinputlinks).
  Backend-only: stripped from `/config.js`.
- `developerApps.manage`: who may create, change, rotate the secret of and
  delete a **developer app** (an OAuth client, `/v1/developer-apps`).
  `"owner"` (the default, and what an absent key means): every signed-in
  person manages their own. `"admin"`: only an administrator of the deployment
  (role `admin` or `super_admin`, signed in or through their personal API
  token); anyone else gets `403 developer_apps_admin_only`, and the editor
  shows them a notice instead of the developer-app pages. Reading one's own
  apps (`GET /v1/developer-apps`, `GET /v1/developer-apps/:id`) still works,
  and so does every app made before the switch, with its tokens. Any other
  value, and a `developerApps` that is not an object, reads as `"admin"`, with
  a warning. Dynamic client registration is a separate lever
  (`MCP_DYNAMIC_REGISTRATION`, closed by `MCP_ALLOWED_CLIENT_IDS`). Reaches
  `/config.js` (the editor reads it). See
  [MCP only through your own client](#mcp-only-through-your-own-client).
- `features` — whole features this deployment switches off:
  `{"features":{"hide":["copilot","presentation"]}}`. `copilot` removes the
  Workflow Copilot everywhere — the canvas rail and its collapsed tab, the
  toolbar button and its ⌘J shortcut, the dashboard composer — and the backend
  answers its routes with the same 503 the client already handles.
  `presentation` hides the canvas **Present** tab. Share links and published
  apps that already exist keep working; what goes with the tab is the only UI
  for *minting* a new share link or publishing a workflow as an app or
  template, so hide it only where that is intended. Empty (the default)
  inherits everything the code renders.
- `billing` — the billing display surface (a dedicated hosted instance meters
  in the platform's credits but shows its customer's own unit):
  - `billing.unitLabel` + `billing.unitRate` (+ optional `billing.unitDecimals`,
    0–4, default 0): relabel and convert every credit figure — the Cost tab,
    the usage page, the sidebar balance, canvas estimates, and the `unit` field
    the billing routes emit. `unitRate` = display units per 1 credit<!-- credits: n/a -->. The three
    are validated as a unit and dropped together (with a warning) when
    incoherent: label and rate must both be set; the rate must be a finite
    number > 0; decimals an integer in 0–4; 1 credit<!-- credits: n/a --> must not round to 0; and
    `unitRate × 10^unitDecimals` must be an integer so per-charge conversion
    sums exactly. Unset = the platform's own labels, no conversion.
    The MCP tools follow them too: on a deployment with its own unit, an
    external wallet or `billing.selfServe: false`, every amount a tool states
    (the balance, what a run cost, quotes, history rows, the price hints in
    tool descriptions) is in the unit and from the deployment's own balance,
    never the raw credits beside it, and a refusal for want of balance says
    the deployment manages the balance where it does
    ([MCP: amounts on a deployment with its own unit](mcp/tools.md#deployment-unit)).
    The same holds for the skills and recipes the MCP document tools serve
    (their figures in the unit, a node skill's price line pointing at the
    deployment's own price) and for the failure messages saved with a run (a
    refusal for want of balance, an uncovered hold, a charged failure), which
    are written with their figures in the unit, so the editor, the REST reads
    and the MCP tools show the same words. A message saved before the unit was
    configured keeps its original words.
  - `billing.unitLabels` (optional, beside `unitLabel`): the unit's word per
    interface language, by locale id in the platform's spelling
    (`{ "en": "points", "he": "נקודות" }`; `pt-br` is read as `pt-BR`). A viewer
    reads the word for the language on screen, and a language with no word
    falls back to `unitLabel`, which stays required. The words are a member of
    the unit: they need a coherent `unitLabel` + `unitRate`, and are dropped
    with them when the unit is. A value that is not an object is dropped with
    a warning, an entry with an unknown language or no word is dropped alone,
    and neither touches the unit. They reach `/config.js` and the `display`
    objects of the balance and price reads (`display.unitLabels`, for the
    client to pick from). The MCP tools write English, so their sentences use
    the `en` word when there is one; their `unit` field stays `unitLabel`.
    Unset = the one label in every language.
  - `billing.costTab`: `"hidden"` keeps the canvas Cost tab off even with a
    billing provider registered (default `"inherit"`).
  - `billing.sidebarCard`: `"hidden"` removes the sidebar credit-balance card
    (default `"inherit"`) — for a prepaid instance whose users read balances on
    the usage page instead of an always-on readout.
  - `billing.selfServe`: `false` withholds self-serve purchase — the pricing
    page, buy-packs, `/billing` and every "buy credits" call to action — for a
    prepaid instance whose users must not buy the platform's credits with a
    card (default `true`; a present `false` is never flipped open). Such an
    instance also makes no promise of free credits of one's own: the sign-in
    page's free-credits line, the welcome offer and its banner, the banner
    about withheld free credits, the pricing page's free tier and "Get Free
    Credits" on an app's run screen (it reads "Get credits" instead). A prepaid
    billing instance renders a **Usage & Cost** sidebar entry (`/usage`) in
    their place. Nor is an upgrade offered to a job waiting for a free slot:
    the node's queue badge, the REST `queue.upgradeHint` (`null`) and the MCP
    job tools' waiting sentence leave it out.
  - `billing.payerAccount`: the **deployment payer** — one designated account
    (a user uuid, or the account's email) that pays for *every* action on the
    instance instead of the requester. For reseller-style deployments: the
    operator tops up this one prepaid account; end users hold no credit
    balance of their own — only, optionally, a per-user *allowance* drawn
    from the payer's account (see `billing.defaultAllowanceUnits` below).
    Consequences when set: every reservation debits the payer account
    (ownership and galleries stay the requester's); requester tier gates run
    at the payer account's grade, with watermarking and daily caps off;
    **every user's plan is the payer account's** (decided 2026-11-08), and
    the instance promises nobody free credits of their own, on any screen
    (the list under `billing.selfServe` above; the server already refuses a
    signup grant here). Every user on the instance is stored on the free
    tier, so the plan the API
    reports for a user (`tier` and `effectiveTier` on `GET /v1/user/credits`,
    `GET /v1/credits/balance`, `GET /v1/me`, `GET /v1/user/settings` and
    `GET /v1/billing/subscription`) is the payer account's grade instead. A
    pay-as-you-go billing account reads `tier: "free"`, `effectiveTier:
    "payg"`. The plan's features follow it too: private outputs, collection
    caps, and pipeline budgets and limits. The free-tier rules never apply:
    no daily cap (`dailyLimit: null`), and no app-credit requirement on
    running a published app. Balances, allocations and billing are unchanged;
    per-user storage quotas stop enforcing (usage is still tracked, and
    `GET /v1/storage/status` reports `limitBytes: null`, unlimited); a
    requester's own card is never auto-recharged (see the billing page below
    for the payer's); and `/usage` shows each user their own
    consumption for the period, plus their own allowance as soon as a payer is
    set (the seeded or billing-account-set default until the user has a row of
    their own; it only *binds* under `billing.allowances: "enforce"`) — never
    the payer's balance. The value is backend-only: it is stripped from
    `/config.js`, and the browser learns only a boolean `deploymentPayer` flag
    from `GET /v1/billing/surface`.
    **Media retention** (decided 2026-11-08): the payer holds the plan, so every
    user on the instance is stored on the free tier. The nightly cleanups that
    go by a user's own plan therefore do not run while a payer is set. These are
    the free-tier cleanup of media older than 60 days and the cleanup after a
    canceled subscription. Every user's media is kept, the payer account's own
    included, whatever plan the payer account is on: library items keep their
    files and job results keep their links. A payer account on the free tier is
    logged as a misconfiguration on every run (`[cleanup] … MISCONFIGURATION:
    the deployment payer account … is on the free tier`) and still turns no
    cleanup on, and neither does a payer account the cleanup cannot read.
    Cleanups that do not go by a plan run as on any deployment: the Trash purge,
    soft-deleted locations, temporary files. Whether a file is removed from
    storage at all is the separate `STORAGE_DELETES` setting.
    The payer account gets a **billing page** (`/billing-admin`) that no
    other account can reach: it shows the pool, the per-user allowances and
    the grant history, and — when `STRIPE_SECRET_KEY` is set — lets the payer
    load credits with its own card (`POST /v1/deployment-billing/checkout`, a
    Stripe Checkout session that the Stripe webhook credits to the payer
    account). Set **both** Stripe variables or neither: the page and the
    checkout route key on `STRIPE_SECRET_KEY` alone, while the credits are
    granted by the webhook, which rejects every event until
    `STRIPE_WEBHOOK_SECRET` is set — with only the secret key the card is
    charged and nothing lands. Without `STRIPE_SECRET_KEY` the page still works
    and reports that card payment is not configured (the route answers `503
    stripe_not_configured`); Nodaro then tops the payer up by hand.
    The same page configures **auto top-up**: when the pool drops below a
    threshold (raw credits), the card saved by the payer's last card purchase
    is charged automatically — the stock auto-recharge limits apply ($25–$1,000
    per charge, at most 3 a day, 10 minutes apart, stopped after 3 failed
    charges) and it needs `AUTO_RECHARGE_ENABLED` on the server as well as the
    `payment_intent.succeeded` / `payment_intent.payment_failed` events on the
    Stripe webhook endpoint. **Only work started in the product itself can
    trigger a charge**: personal API tokens, OAuth apps, connected instances,
    webhook / schedule / Telegram triggers and internal loopbacks spend the
    pool but never charge the card; a pool they drain below the threshold is
    topped up on the next in-app generation. `GET
    /v1/deployment-billing/balance` reports the status read-only
    (`autoRecharge`: enabled, active, threshold, amount, failures, last
    attempt).
    The page also mints **billing integration keys** for another system (for
    example the back office). A key is **full** (`ndr_bill_…`: may read the
    pool, usage and prices and administer allowances) or **read-only**
    (`ndr_bill_ro_…`: may only read — every non-GET request answers `403
    billing_key_read_only`); the kind is fixed when the key is created. Use a
    read-only key wherever only monitoring is needed.
    The billing account is an ordinary **SSO identity of the deployment's own
    provider**: it links on its first verified sign-in whatever
    `EXTERNAL_SSO_LINK_EXISTING` says (an unverified assertion is refused), and
    it keeps a platform-issued password as a **break-glass** door for when that
    provider cannot assert it — reachable at `/login?billing=1` on an SSO-only
    deployment. It is the one federated account an admin cannot de-provision
    (`403 payer_account_protected`). Platform credit grants are unaffected and
    still require a non-federated operator account. See
    [External SSO](./sso.md#the-billing-account).
    **Fail-loud:** the payer needs a credit ledger, so `billing.payerAccount`
    is honoured only on `EDITION=cloud` — on `business` the API refuses to
    start (`billing.payerAccount is set but this edition has no credit system
    to redirect`), as it does when the account does not resolve, or when
    migration `381_deployment_payer_identity.sql` has not been applied yet (the
    boot write to `deployment_payer_settings` fails and the API crash-loops
    until it lands — on a managed Supabase project apply 381 and 382 before the
    first image carrying a payer boots). Unset = requesters pay, exactly as
    before.
  - `billing.defaultAllowanceUnits`: the starting allowance every user gets,
    in display units — the per-user ceiling on how much of the payer's pool
    one person may spend **over the lifetime of the account**. An allowance is
    a one-time pot, not a monthly budget: nothing resets it, and the billing
    account raises it for one user with a grant from `/billing-admin`.
    **Seed only:** it is written to the deployment's billing settings when the
    row is first created, and again on any later boot that finds the stored
    default still unset (`0` or NULL — a deployment that booted before the
    profile carried the key); a positive stored value is the billing account's
    and no boot overwrites it, so afterwards only the billing account changes
    it, from `/billing-admin`.
    A member of the unit family — it needs a coherent `unitLabel` +
    `unitRate`, drops with them, and `defaultAllowanceUnits / unitRate` must
    be a whole number of credits (the ledger stores platform credits) or the
    key drops with a warning. Payer-only and backend-only: meaningless
    without `billing.payerAccount`, and stripped from `/config.js`.
  - `billing.allowances`: `"off"` (the default, and what an absent or
    malformed value means) or `"enforce"`. **This is the enforcement flag —
    the gate-check for this feature.** Allowances are *visible* on `/usage`,
    the sidebar, the admin user list and `/billing-admin` as soon as a payer
    is set; `"enforce"` is what additionally lets a reservation refuse a run
    that is over allowance (HTTP 402 `user_allowance_exceeded` — see
    [api-integration.md](./api-integration.md#8-error-envelope)). Roll it out
    in that order: set the payer and the default, let the figures appear and
    be checked, then flip. Also a member of the unit family — a deployment
    that cannot display an allowance will not enforce one. Payer-only,
    backend-only, stripped from `/config.js`.

Example:

```bash
NODARO_SURFACE_PROFILE={"nav":{"hide":["gallery"]},"brand":{"productName":"Studio"},"outputs":{"allowPublic":false},"voice":{"allowedGenders":["male"]},"billing":{"unitLabel":"credits","unitRate":2000,"selfServe":false,"defaultAllowanceUnits":100000,"allowances":"off"}}
```

**Prompt policy (modesty / content clauses).** A deployment that needs to fold a
fixed clause into every image / video / audio prompt (or force the Suno vocal
gender) registers a backend `PromptPolicy` at the composition root — it is applied
server-side, after prompt assembly, so a client cannot bypass it. This is **code
the deployment owns, not an environment variable**; with none registered, prompt
assembly is byte-identical to stock. (There is deliberately no env-var switch for
the clause — the clause text is the deployment's own, kept out of the shipped
packages rather than read from the environment.) The clause lives in the
deployment's own registered `PromptPolicy` module, applied by the backend
registry in `backend/src/lib/prompt-policy.ts`; the published `@nodaro/prompts`
package stays content-free, enforced by its `content-free-contract` guard test
(the package source may not read `process.env`). A prompt that a Cloud plugin
assembles itself reaches the same registry through the plugin toolkit's
`tk.prompts.applyPolicies`; such a lane is policed once its plugin calls that
member at its final assembly point. The toolkit's music generation takes the
vocal gender and negative style that call returns for a music prompt and sends
both to the provider, as the platform's own music lane does; it applies no
policy itself, so a music prompt is policed once.

**Provider content filters (Admin → Provider Safety).** Some providers expose a setting for their own content filter on a model. Where one exists, a platform operator can set it per model: forcing a filter on applies to every run of that model, and a model left alone keeps the request it sends today. Loosening a filter is refused unless the deployment has registered both a content guard and a result check (a check of what a model actually made). Nothing registers a result check yet, so every loosening control is locked today, and Admin says so. Once it is allowed, loosening never applies to a request that carries an input image or video, and never applies to a model that works from a real person's face or body. Anything made on a loosened model stays out of the public gallery. A provider's moderation that it does not expose as a setting cannot be changed from here. A changed setting applies to new runs within a few seconds.

**Job policy (generation gates).** A deployment that must judge generations —
before they run, or before their output is published — registers a backend
`JobPolicy` at the composition root (`backend/src/lib/job-policy.ts`). Like the
prompt policy it is **code the deployment owns, not an environment variable**, and
with none registered the platform is byte-identical: the funnels short-circuit
before any check and before any audit write. One policy object carries two
optional checks. The **request** gate (`checkRequest`) sits at the single
job-insert funnel and is asked before a row or a credit reservation exists; its
verdict is `{ verdict: "allow" }` or `{ verdict: "block", reason, userMessage? }`,
and a block answers HTTP 422 `{ error: { code: "job_blocked", message } }` with
nothing to refund. A separate **content guard** ([design note](./design/content-guard.md)) refuses a request on its content at every place that content becomes final, in the same shape. On Cloud it is required: the private plugin build supplies it, and the platform refuses to start without one that can prove it has its word lists (`PRIVATE_MODULES=optional` is the declared degraded boot without it). So **release the plugin build that ships the guard and pin it in `CLOUD_PLUGINS_VERSION` first, then deploy the platform.** Done the other way round, the image build's smoke test or the new version's health check fails and the running version keeps serving. Other editions have no guard, and nothing changes for them. The **result** gate (`checkResult`) sits at the completion
funnels, asked after the output is written to storage and before the completion
write, the asset row and the credit commit; its verdicts are `allow`, `flag`,
`block` and `hold`. A `block` fails the job with a full refund, deletes the
produced object and writes a structured `error_hint` (`kind: "policy-block"`); a
`hold` parks the job in the `pending_review` status — an in-flight status,
exempt from the reconcile and timeout sweeps, output withheld, credits still
reserved — until an admin approves it onto the normal completion path or rejects
it, from **Admin → Content Review** (`/admin/review`, backed by
`/v1/admin/review/jobs…`). Both gates are **fail-closed** once a policy is
registered: a check that throws never publishes — the request gate blocks,
the result gate holds when the job is hold-eligible and blocks otherwise,
recorded with `reason: "policy-unavailable"` and a platform-owned user
message, never the policy's own wording. A job row the
result gate cannot read is treated the same way: the read is retried once and
then blocks (never holds — eligibility is a property of the row it could not
read), while only a confirmed missing row answers allow. Every decision,
`allow` included, is recorded in `job_policy_decisions` keyed by
`(job_id, hook_point, payload_hash)`, which is also the idempotency key: queue
retries and the reconcile cron reuse a recorded result-gate verdict instead of
re-asking the deployment's gate. (`job_id` is NULL for a request-gate block — no
row exists to point at — so the reuse guarantee is a result-gate one; a repeated
request is a repeated decision.) `JOB_HOLD_TTL_HOURS` bounds how long a hold may
wait. Design note: [`docs/design/job-policy-seam.md`](design/job-policy-seam.md).

**Content check.** A deployment may install a content
checker; on Cloud it comes with the private plugin build, and other editions
have none, so nothing changes for them. With one installed, the requests the
platform sends to some suppliers are checked before they are sent, and the
results of those requests are checked before the job completes. Each hook has
its own mode, `off` (the default), `record` or `enforce`, and each supplier its
own switch, saved per environment (the `app_settings` row
`content_check_settings:<environment>`). In `record` mode the platform records what each
check would have done and the run goes on, unless the check stops it. In
`enforce` mode a failing request is refused before it is sent and not charged,
or sent with its text adjusted; a failing result is withheld. With credits on,
its charge is kept: it is charged what its completion would have been charged,
and its owner is told the credits are not returned. A block from a check that
could not answer is refunded, and so is any block outside `enforce`. A charge
kept this way is written with a server-only mark on the job (migration 940),
and the reconcile cron keeps trying one whose settle has not landed, each time
later as it ages, never giving up. One still unsettled an hour later is
reported as `content-check-charge-not-kept`, and the report comes back as new
once a day while it stays open; it is left reserved, never refunded. Admin →
Content Check lists such charges under **Stuck charges**, where a platform
operator (the gate that saves the content check's settings) can settle one now
or refund it, each action recorded in the admin log first.
Apply migration 940 before switching a result hook to
`enforce`: a database without it still blocks the result, but refunds it with
the plain sentence. A
request sent with its text adjusted keeps the text its owner wrote on the job;
the text it was prepared with is kept for admins only (the table
`content_check_sent_texts`, shown as "Text prepared to send" on the admin job
page), and every send of that request carries it, a fallback to another
provider included. A failed job whose request went with adjusted text keeps
its provider's words for admins only. Switch a hook to `enforce` only once
every process (the API servers, the workflow orchestrator, the workers) and the
admin page run a build that knows `enforce`. An older build reads a mode it does
not know as `off`, and an older admin page that saves any field writes back the
mode it read. An older worker that picks a job up again after a fallback sends
the job's own text, and an older orchestrator copies the provider's words onto
the run. The
checker declares whether a check that cannot answer (it fails, or gives no
answer within the wait it asks for) stops the run; either way the record names
what went wrong. A blocked request fails the job before
anything is sent and never moves to another supplier; a blocked result fails
the job and deletes the files it made. Both return the job's credits.
With `CONTENT_CHECK_HOLD_FILES=on` (off by default), a blocked result's files
are first copied privately under the `held/` prefix of the media bucket and
kept 7 days for an admin's review (Admin → Content Check → Held files, each
view recorded in the admin log first), unless the checker marked the block
severe. Every blocked result's public addresses are dropped from the edge
cache, held or not, where the purge keys are set.

<a id="held-files-checklist"></a>**Held files checklist.** Keep
`CONTENT_CHECK_HOLD_FILES` off until every item is done:

1. **The edge rule, on the decoded path.** On Cloudflare, add `/held/*` to the
   rule that refuses `/evidence/*`, on every host serving `R2_PUBLIC_URL` and
   `R2_PUBLIC_FALLBACK_DOMAIN`. Match the path as the edge decodes it, so an
   escaped spelling is refused too, and cover the image and media transform
   paths (`/cdn-cgi/image/<options>/held/…` and `/cdn-cgi/media/<options>/held/…`,
   with a source given as a whole address included).
2. **No other public address.** Turn off the bucket's own public **r2.dev**
   address, or cover it with the same rule. A self-hosted bucket on a custom
   endpoint (`R2_ENDPOINT`) is given a policy denying `held/*` when the API
   boots; a failed write is only logged, so read the bucket's policy back and
   check the deny is there.
3. **An outside test with a canary.** Put a small object at
   `held/content-check/canary/test.png` and, from outside, request it on each
   public host as `/held/content-check/canary/test.png`,
   `/%68eld/content-check/canary/test.png`,
   `/held%2Fcontent-check%2Fcanary%2Ftest.png`,
   `//held/content-check/canary/test.png` and
   `/./held/content-check/canary/test.png`, and through a transform path
   (`/cdn-cgi/image/width=100/held/content-check/canary/test.png`). Every
   request must be refused. Delete the canary afterwards.
4. **The purge keys.** Set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID`, the
   zone serving the media hosts, so a blocked result's addresses are dropped
   from the edge cache.
5. **The variable on every service.** Set `CONTENT_CHECK_HOLD_FILES=on` on the
   API and every worker of the install, not on one alone.
6. **The database update.** Apply migrations 945 and 946.

Keep the edge rule as long as anything exists under `held/`: held files expire
7 days after their block (the reconcile cron deletes them, whatever the switch
says), and once a day, with the switch on, held files no record names are
deleted too.
With no checker installed, or both hooks off, nothing is checked and nothing is
recorded. Design note: [`docs/design/content-check.md`](design/content-check.md).

The default provider (KIE) has a request mode of its own among the suppliers
(`kie`: off, record or enforce), off on every deployment, a settings row saved
before it existed included. The request check's mode does not apply to it. Its
requests that make or edit a picture or a video may be checked (their texts and
the pictures and videos they are given; a request that makes sound only is
not), and only by a checker that lists `kie` among the suppliers it judges: one
that lists none is never asked about it. Its results are never checked,
whatever the result hook's mode. Apply migration 943 before setting it: until
then a check of it cannot be recorded, and the admin page refuses any mode but
off. With it off, a send to it reads nothing beyond the settings every send
already reads. The suppliers' names the admin
page shows come from the installed plugin (`contentCheckSupplierLabels` beside
its checker), else a neutral label.

Set `brand.platformLinks: false` to hide platform-owned legal, documentation,
release-note and product-promotion links. Explicit `siblings.apps` links remain
available; the app menu uses `brand.productName`. Omitted = stock links remain.
Set `brand.legalLinks: { "terms", "privacy", "refund" }` (each a path on this site or an
https URL) to link the deployment's own legal pages on the pricing, billing and
sign-in pages in place of the platform's. A page left out is not linked.
Set `brand.contactEmail` to show an address to write to on the pricing page.
Set `billing.publicPricing: true` to open the pricing page to visitors on a deployment that
requires sign-in: they see the plans, the packs and these links, and every button leads to
sign-in. It needs `billing.selfServe` on and `pricing` not in `nav.hide`. With `integrations`
in `nav.hide`, packs are described as an add-on to a plan and the developer wording is left out.
The template gallery respects both `nav.hide: ["templates"]` and the
`dashboard.tabs` whitelist, including its canvas shortcut and direct page.

For deployments that require reviewed picker content, set
`catalogs: { "required": true, "factoryPresets": false }`. The browser withholds
bundled choices until it receives the complete curated catalog response and
keeps them unavailable if that request fails. New-node defaults and factory
resets use offered values, and removed Person selections are omitted from
summaries. `factoryPresets: false` hides bundled presets in the editor and API;
user presets remain available. The server also rejects excluded catalog IDs
from imported or previously saved workflows. Voice gender restrictions apply
to picker filters and cached results as well as server results; restricted
deployments do not show unverified bundled voice placeholders.

A deployment can also ship presets of its own, registered at its composition
root as preset packs. The API's factory catalog (`GET /v1/node-presets/factory`
and the MCP preset tools) serves them after the bundled presets, or alone when
`factoryPresets` is `false`. The canvas editor's preset menu reads that
catalog too, so it lists them; until the catalog arrives, or when it cannot be
read, the menu shows the bundled presets the profile allows. Each pack preset
is checked at boot: it may name only
models this profile's `models` lists offer, only picker IDs the curated
catalogs offer, and as its example picture (`previewUrl`) an https address, a
path on the deployment's own site (see
[A deployment's own pictures: where they live](#a-deployments-own-pictures-where-they-live)),
or none. A deployment whose packs fail the check refuses to start. Design note:
[`docs/design/preset-pack-seam.md`](design/preset-pack-seam.md).

The editor's own brand **assets** (favicon, logo files) are overridden by a
Docker static-asset layer, not this JSON; `brand.logo` names a logo for the
client apps that read it.

### A deployment's own pictures: where they live

A deployment's own picker pictures (`registerPickerPictures`, shown under
`catalogs.images: "own"`, see [the key](#keys-read-by-client-apps)) and its
preset packs' example pictures (`previewUrl`) each name one of two places:

- **A path on the deployment's own site**, such as
  `/brand/pictures/style/cinematic.3f9a2c1e.webp`: a file the deployment ships
  inside its own build, served from the app's own site under a folder of its
  own, the way the platform serves its pictures from `/picker-art/` and
  `/preset-previews/`. It is versioned and reviewed with the deployment's
  release, and it is same-origin on every host the deployment serves the app
  on.
- **An absolute address**: for a picker picture, an `https` address on the
  install's media host (the rule below the key); for a preset's example
  picture, any `https` address. These are judged exactly as before.

**Putting the files on the site.** In an image built on this one, copy them
into the directory the bundled proxy serves the site from, under a folder of
your own:

```dockerfile
FROM <this image>
COPY brand/ /app/frontend/dist/brand/
```

Keep them in that directory: a path that a `sites.d` route
([Serving other apps on the same host](#serving-other-apps-on-the-same-host))
answers from another directory is refused by the file check below. A
`sites.d` file may still add headers for the folder (for example
`header /brand/* Access-Control-Allow-Origin "*"`).

**The path rule.** One rule, for picker pictures and preset pictures alike
(`backend/src/lib/site-picture-path.ts`). A path is accepted when:

- it starts with a single `/` (not `//`, which a browser reads as another
  host), and has no backslash, whitespace, control character, query (`?`) or
  fragment (`#`);
- it is valid percent-encoding, decoded once, and encodes no slash or
  backslash (`%2F`, `%5C`) and no control character; decoded, it has no empty,
  `.` or `..` segment (`%2e%2e` counts as `..`);
- it names a file inside a folder (`/<folder>/…/<name>`), and that first
  folder, read up to any `;` (`/health;x` is the `health` folder), compared
  decoded and without regard to case, is not one the platform owns. Those
  are the folders the bundled proxy answers with anything
  but a file of the site (`v1`, `.well-known`, `mcp`, `health`, `og`, `app`,
  `embed`, `present`, `storage`, `supabase`, `assets`), the folders the
  platform's own build ships (`picker-art`, `preset-previews`, `face-mesh-art`, `fonts`,
  `notifications`, `projects`, `demo-assets`), and `cdn-cgi`, which a CDN in
  front of the site answers itself;
- its file name ends in `.png` or `.webp`, the formats of the platform's own
  pictures. No clip.

A path also needs `PUBLIC_URL` set to the site's own http(s) address, because
a reader off the site (an MCP client) gets it absolute there. Anything else
refuses the boot, naming the entry and the problem, as for any other entry
problem.

**Who checks that the file exists.** The platform cannot see a deployment's
files in general, so it does not claim to. Where the backend sees the built
site — the standard image puts the frontend's build (`/app/frontend/dist`,
with its `index.html`) on the same filesystem as the backend — the overlay
loader, once `register()` has returned and the other checks have passed,
looks every path up there (decoded once, as the proxy does) and refuses the
boot when one names no file, every missing file in one message. It runs in
every process that loads the overlay and sees that directory. Where there is
no built site there (a local development run, or a service built without the
frontend), it checks nothing, logs one line saying so, and boots: then the
deployment's own build must check each path it registers against the files it
ships.

**What each reader gets.**

- The REST replies a browser on the site reads — `GET /v1/catalogs`,
  `GET /v1/picker-catalogs` and `/v1/picker-catalogs/{nodeType}` (`imageUrl`,
  `imageLargeUrl`; a clip, `imageClipUrl`, is always on the media host),
  `GET /v1/node-presets/factory` and `/factory/groups`
  (`previewUrl`, `previewUrls`) — carry the path as registered. It resolves
  against whichever of the deployment's hosts the page is on, so one reply
  works on all of them and the public cache can share it. A client on another
  host resolves it against the address it called the API at.
- The MCP tools (`get_picker_catalog`, `list_node_presets`,
  `get_node_preset`) carry it absolute, on the lane's pictures base:
  `PUBLIC_URL` on the dedicated MCP host; on a deployment that serves MCP by
  path, the declared host the client connected through.
- The editor takes a path only when it resolves to the page's own origin, and
  draws it as given, never through a resize or proxy address.

**Caching.** The bundled proxy sends an existing `.png` on the site with
`Cache-Control: public, max-age=31536000, immutable`, and a `.webp` with no
cache header of its own. Give every picture a content-hashed name (as the
platform's are: `cinematic.3f9a2c1e.webp`), and a new name whenever it
changes, so a replaced picture is never served stale.

### Wording and the page head (`strings`, `brand.favicon`)

Two keys change what the editor shows without a rebuild. Both are **absent
unless you set them**. With neither set, `/config.js` and `index.html` are byte
for byte what they are without this feature.

**`strings`: your own wording for the UI strings of the editor, the tools app
and the voice app, per language.**

```json
"strings": {
  "flow": {
    "en": { "credits.allowanceExceeded": "Your Example Studio allowance is used up. Ask your administrator for more." },
    "he": { "credits.allowanceExceeded": "נגמרה לכם המכסה. פנו למנהל המערכת שלכם." }
  }
}
```

- The first level names the product whose strings you override: `flow` is the
  workflow editor, `tools` the tools app and `voice` the voice app. One profile
  sets your wording in all three, and each app reads only its own block.
- The keys are that product's own message keys. For `flow` they are in
  `frontend/src/lib/i18n/en.ts`. Every key whose English text is not blank can
  be overridden. The blank ones are grammar data (a word's grammatical gender,
  the gap between joined fragments) and cannot be.
- An override replaces that one string in that one language. An `en` override
  is also the English that a language without its own translation of the key
  falls back to.
- Every entry is checked at container boot, when the container writes
  `/config.js`. An entry that fails a check is **dropped, with a
  `[surface-profile] strings…` warning** in the log. The rest are kept, and a
  bad entry never stops the deployment from starting. An entry is dropped when:
  - its key is not one of that product's;
  - its language is not one you offer: `locale.offered`, or, without it, that
    product's languages (the editor's are `en`, `de`, `es`, `he`, `ja`, `ko`, `pt-BR`);
  - its text is blank, longer than 1,000 characters, or not plain text. Plain
    text has no HTML (no tag such as `<b>` or `</a>`, no comment, no character
    reference such as `&amp;`: the editor shows text exactly as written), no
    control character other than a line break, and no bidi embedding or
    override character (U+202A to U+202E). The marks and isolates that
    right-to-left text uses are fine;
  - its `{placeholders}` are not exactly those of the English string. Every
    placeholder stays and none is added; their order may change.
- The list of keys comes from each product's own build, which leaves
  `ui-strings-manifest.<product>.json` beside its `index.html` (keys and
  placeholder names only, no text). The container reads every product's file
  from the editor's build directory (`frontend/dist`, where the editor's
  `ui-strings-manifest.flow.json` already is). So if you compose the tools app
  or the voice app into one image with the editor, copy that app's manifest
  file there, next to the editor's own.
- If a product's file is missing, as on a local development run or in an image
  that did not copy it, the deployment still starts. That product's overrides
  are dropped, with one warning, and the other products keep theirs.
- One product's overrides may hold at most 64 KiB of text; a larger block is
  dropped as a whole. `/config.js` loads before every page renders, and the
  container hands the whole profile to its writer as a single environment
  variable, which Linux caps at 128 KiB. So if the profile with its overrides,
  every product's together, would pass 120 KiB, all the overrides are dropped,
  and nothing else.
- `/config.js` loads before the app, so the editor shows your wording from its
  first render. Messages the server sends, and the label tables keyed by
  English text (node headers, handle names, model descriptions), are not
  message keys and are not covered.
- A platform upgrade can remove or rename a key. Your override for it is then
  dropped, with a warning at boot, so check the boot log after an upgrade.

**`brand.favicon`, and the brand in the page head.** At container start, right
after it writes `/config.js`, the container writes your brand into the built
`index.html`, so crawlers, link previews and the browser tab show it before any
script runs:

- `<title>` takes `brand.productName` (left alone while it is `Nodaro`);
- `<meta name="description">` takes `brand.description`;
- the icon links take `brand.favicon`: one path on this site, or a list of up to
  four (`["/brand/favicon.svg", "/brand/favicon.png"]`). Each path becomes a
  `<link rel="icon">`, typed from its extension, and every platform icon link
  is removed, the home-screen `apple-touch-icon` included. A path to another
  site (`https://…`, `//…`), or one with spaces, quotes or angle brackets, is
  dropped with a warning. You still ship the icon files yourself (the
  static-asset layer above). Give them versioned names, because static images
  are cached for a year.

Only those three are touched; every other byte of the built file, Vite's hashed
asset references included, stays as built. A file that has lost one of them (no
`<title>`, two descriptions, no icon link) is left exactly as built, and the log
says `[start.sh] brand head NOT applied: …`. With no brand set, the file is not
written at all. Notes:

- `brand` needs its `productName`: a `brand` block without one is ignored as a
  whole.
- A request for `/favicon.ico` itself (some crawlers send one) is still answered
  with the platform's icon.
- The head is written on each container start. A new container (every deploy
  makes one) starts again from the built file.

Example (a Hebrew-first deployment with its own name, description, icons and
out-of-credits wording):

```bash
NODARO_SURFACE_PROFILE={"brand":{"productName":"Example Studio","description":"Workflows by Example Studio","favicon":["/brand/favicon.svg","/brand/favicon.png"]},"locale":{"default":"he","offered":["he","en"]},"strings":{"flow":{"en":{"credits.allowanceExceeded":"Your Example Studio allowance is used up. Ask your administrator for more."},"he":{"credits.allowanceExceeded":"נגמרה לכם המכסה. פנו למנהל המערכת שלכם."}}}}
```

### Media inputs given as links (`imports.inputLinks`)

A deployment that turned link imports off (`imports.links: false`, below) has
not reviewed media from other sites, and its network may block those hosts
for its users. With link imports off, the media a request takes IN — a
reference picture, a source clip, a sound, a mask, a page to scrape — given as
a link to another site can follow the same switch, in two steps:

```json
{ "imports": { "links": false, "inputLinks": "report" } }
```

- `"allow"` (the default, and what an absent key means): exactly as before —
  the link reaches the server's fetch or the provider.
- `"report"`: every request goes on exactly as before, and each link that
  `"refuse"` would refuse is recorded (below).
- `"refuse"`: refused like an import, with the same
  `403 link_imports_disabled` and its message, before anything is created,
  reserved, fetched or sent to a provider.

Any other value reads as `"refuse"`, with a warning. The key means nothing
while `imports.links` is not `false` (it is kept, with a warning), and nothing
changes for a deployment that does not set it. It is backend-only: stripped
from `/config.js`. The Community edition does not read the profile.

**What is judged.** The rule is the switch's own: a link that is not a file of
this deployment's own storage (`R2_PUBLIC_URL`, `R2_PUBLIC_FALLBACK_DOMAIN`, or
the bundled storage path) is outside, read strictly (a form another URL reader
could read differently, or a path through the content network's image
transform, counts as outside). It is asked in two places:
- **Every API request with a body**, to any route, before any of the route's
  own steps (its credit check, its length probes, its holds): the
  generation, processing and length-probe routes, entity writes (characters,
  creatures, faces, locations, objects, moodboards, saved posts), the
  scrapers, site capture and trend radar, publishing and scheduling a post, a
  published app's run, a component's run and a self-hosted install's relay.
  Its fields are read by name, as an MCP call's arguments are (`…Url`,
  `…Urls`, `…image`, `…video`, `…source`; a list's items as the list). A
  prompt, an id, a JSON text and an endpoint the request posts to (a
  webhook, a callback, a redirect) are not judged.
- **Every node a workflow run executes**, the runs of published apps,
  components, use-case nodes and sub-workflows included, and again on a
  retry or a resume that runs the node: its own media settings and what its
  wires hand it, before anything is read or created, and what its build adds
  from elsewhere (an entity's reference pictures) before its credits are
  held. Under `"refuse"` the node fails with the code `link_imports_disabled`;
  nodes of the same stage that already started finish and keep their charge,
  nodes not yet started do not start, and the run fails.

Not judged: a file of the deployment's own storage (an upload, a generated
result), a `data:` URI, a node's own earlier results, a voice's sample saved
on an entity (played by the browser), the post link a content recipe cites
(never fetched), a collection record's link and media
(kept as data, and judged at the node a run hands them to), stored graphs,
templates and app listings (judged when they run), an administrator's routes
(`/v1/admin/…`), calls from outside systems about their own state (webhook
triggers, provider and payment callbacks), and any `GET` (the display proxy
`GET /v1/image-proxy` included). MCP calls are refused by `imports.links:
false` already, whatever this key says. The lists are held to the code by
`backend/src/lib/__tests__/input-links-census.test.ts`.

**What `"report"` records.** One server log line per judged link, with the
route (or the workflow's node type), the field, the link's HOST only — never
the address or its query — and the user:

```
[input-links] would-refuse route="POST /v1/trim-video" field=videoUrl host=media.example.org user=<user id>
```

and an admin report (Admin → App reports, kind `input-link-report`) at most
once every five minutes per route or node type, field and host, with the
number of links seen since the previous one. Under `"refuse"` the line says
`refused` and the report's kind is `input-link-refused`.

**From `"report"` to `"refuse"`.** Run `"report"` for long enough to cover the
deployment's real use (its scheduled workflows included), then read the hosts
the reports name. A host that is the deployment's own (an older media host, a
second bucket) means those files are not under `R2_PUBLIC_URL`: every chain
that uses them would be refused. Check before switching:
- `R2_PUBLIC_URL` is set, in its normal form (lower-case host, no default port,
  no trailing dot), and every saved result lives under it or under
  `R2_PUBLIC_FALLBACK_DOMAIN`. A deployment that moved its media host reads
  every result saved under the old one as another site's.
- `"refuse"` also stops what takes links to other sites by design: the
  scrapers, site capture, trend radar, saving a social post, and publishing a
  post with a file from another site. That is the point of the switch, but its
  users will notice.

**Not safe to switch to `"refuse"` yet** for:
- **The built-in tutorials** (Business edition). Their sample media lives on
  the Nodaro CDN, which is another site for your deployment, so a tutorial's
  first run is refused until its files are replaced with uploads. A tutorial
  pack an operator ships (`NODARO_TUTORIAL_PACKS`) is safe when its media
  lives on the deployment's own storage.
- **A self-hosted install connected to the cloud** (the relay). Results the
  cloud keeps on its own storage — a site capture where the install has no
  storage of its own, the media of a social scrape, a Speaker View
  thumbnail — are another site's for the install, and refused when a later
  step uses them.
- **Social scrapes' media** that could not be copied in (the scrape's deadline
  or storage quota ran out, or the file could not be fetched): it stays at its
  source and is refused when a later step uses it.
- **Lottie overlays from the built-in catalog.** Their animations live on the
  Nodaro CDN, another site for your deployment, so a render that uses one is
  refused.
- **Entities saved before the switch** with a reference picture from another
  site: a workflow run refuses it when its build seats the picture, but a
  direct generation route that reads the entity from the database (by its
  id) still hands it to the provider.

### Keys read by client apps

These keys are for the other products served from the same site as the
editor — the shared header, its worlds and their pickers — which read
`/config.js` through the published `@nodaro/shared/runtime-config` contract.
Each is **absent unless you set it**, so `/config.js` stays exactly as it was
until you do, and an absent key keeps today's behaviour. **The platform does
not enforce them itself yet**, with two exceptions: `imports.links: false` is
enforced by the server, and `catalogs.images` is applied by the API and the
editor (both below). The editor itself reads `header` and the keys of its
white-label header (below). A malformed value of a key that limits what
visitors can do falls to its restrictive side, with a warning; a malformed
logo is dropped with a warning and the rest of `brand` is kept.

- `worlds`: `{ "allow": [...], "home": "...", "order": [...] }` — the worlds the
  shared header offers. World ids: `explore`, `image`, `video`, `music`,
  `trends`, `motion`, `voice`, `app` (the workflow editor) and `studio`.
  - `allow`: when present, exactly the worlds offered. Unlike the lists above,
    **presence is what narrows**: `[]` offers no world, and so does a list whose
    ids are all unknown (unknown ids are dropped with a warning). Leave `allow`
    out to offer every world. A `worlds` value that is not an object, or an
    `allow` that is not a list, offers no world.
  - `home`: the world a visit to the site's root lands on. Dropped, with a
    warning, when `allow` does not include it.
  - `order`: the display order; worlds it leaves out follow in the order
    above.
  - `soon`: worlds the deployment will open later. A white-label header draws
    each as a tab marked "Soon" that leads nowhere, and the world is not
    offered, whatever `allow` says: its pages are not served and
    `GET /v1/surface/availability` answers it as not enabled. Unknown ids are
    dropped with a warning. Leave it out for none.

  A world is also offered only while every node type it runs is available to
  the viewer (`video`, for example, runs `generate-video` and `text-to-video`).
  `GET /v1/surface/availability` answers both conditions per viewer, as
  `worlds: [{ id, enabled }]` in this order (see
  [api-integration.md](./api-integration.md#what-this-deployment-offers-the-caller)).
- `imports.links`: `false` = media may not be imported from a link to another
  site. Default `true`. Accepts `true` / `false` / `"true"` / `"false"` /
  `"1"` / `"0"`; any other value, or an `imports` value that is not an object,
  reads as `false`.

  The client apps hide their link fields when it is `false`, and **the server
  enforces it** whatever the client sends: an import of a link to another site
  answers `403 link_imports_disabled` before any job, reservation or fetch. A
  file of the deployment's own storage is not a link to another site and is
  never refused (the host alone does not make a link yours: a link that goes
  through the content network's image transform, or that another URL reader
  could read differently, counts as another site).

  It covers every lane that imports from a link: `POST /v1/download-video`,
  `POST /v1/youtube-audio` and `POST /v1/extract-youtube-audio`, the picture and
  recording imports `POST /v1/media/import-url` and `POST /v1/media/import-recording`,
  `POST /v1/save-to-storage`, `POST /v1/media/process`, `POST /v1/trim-audio`,
  `POST /v1/transcribe` and Suno's cover and upload-extend with a link as their
  source (a video's page or a direct file alike), a dub's `sourceUrl`, the
  metadata probe `POST /v1/video-metadata`, a workflow's Video URL node (the run
  is refused before anything runs), the media copied in by a workflow import
  (reported as skipped, the import itself succeeds), the same routes reached
  through MCP (`download_youtube_audio` and the other import tools), the SDK and
  the CLI, and a private plugin's own downloads and link probes.

  **Every MCP tool call** (decided 2026-11-11): a call whose arguments carry a
  link to anything but a file of the deployment's own storage is refused with
  the same `403 link_imports_disabled`, before the tool runs — before anything
  is created, reserved, fetched or sent to a provider — whatever route or
  service the tool reaches: a picture to edit, a reference, a clip, a sound, a
  page, a link inside an app's inputs, a plan or an edit decision list, and the
  input media of a workflow an agent writes or imports. The arguments that can
  hold a link are read from each tool's own schema (`lib/mcp/tool-addresses.ts`,
  held to every tool by a test). An upload, a generated file, an asset id, a job
  id and an entity id stay allowed; a prompt is text, and a link inside one is
  not judged. See [Links to other sites](mcp/tools.md#links-to-other-sites).

  Outside MCP, a media INPUT given as a link (a source image, video or audio
  of a generation or processing route, an entity's reference pictures, a
  length probe, a scraper's page, a post's media, a self-hosted install's
  relay) follows it only where the deployment says so: see
  [`imports.inputLinks`](#media-inputs-given-as-links-importsinputlinks).
  Without that key those links still reach the provider or the deployment's
  own network, so its network filter still answers for them. The display
  proxy `GET /v1/image-proxy` is covered by neither.
- `catalogs.images`: the pictures on picker options — `"default"` (the
  platform's), `"none"` or `"own"` (the deployment's own). Default
  `"default"`; any other value reads as `"none"`, with a warning.

  **The platform applies it.** With any value but `"default"`:
  - the API leaves every one of the platform's pictures out of the picker
    catalogs. No option carries an `imageUrl` or `imageSrcSet`, no Person /
    Styling topic carries an `imageUrl`, and every `imageCount` in the
    directory is `0`. This covers `GET /v1/picker-catalogs`,
    `GET /v1/picker-catalogs/{nodeType}`, `GET /v1/catalogs` and the MCP tool
    `get_picker_catalog`. Everything else in those replies is unchanged.
  - the editor shows none of the platform's pictures: no rendered preview from
    the Nodaro CDN, and none of the photos, emoji and flags it serves itself.
    Each picker, the canvas nodes and the app input cards show what they show
    for an option with no picture (a drawn preview, an icon or the label), and
    the Person card on the home screen shows no photos.

  `"own"` then shows the pictures the deployment registered in their place
  (below). With none registered it is exactly `"none"`. With `"none"`,
  registered pictures are not shown either; with `"default"` they are
  ignored and the platform's show.

  Absent or `"default"`, every reply and the editor are exactly as before.
  The Community edition does not read the profile, so its pictures always
  show.

  **Registering the deployment's own pictures.** A deployment registers them
  at its composition root, in its overlay's `register()` (the same place it
  registers preset packs), one entry per picker option
  (`registerPickerPictures`, `backend/src/lib/picker-pictures.ts`):

  ```ts
  registerPickerPictures([
    {
      catalogId: "style", // a catalog id, as GET /v1/picker-catalogs lists it
      optionId: "cinematic", // an option of that catalog
      // A file the deployment ships on its own site…
      pictureUrl: "/brand/pictures/style/cinematic.3f9a2c1e.webp",
      // …or one on its media host. Optional: the larger version, where a picker shows the option big.
      enlargedPictureUrl: "https://media.example.com/pictures/style/cinematic-large.webp",
      // Optional: a short clip, played over the picture. Only on the media host.
      clipUrl: "https://media.example.com/pictures/style/cinematic.mp4",
    },
  ])
  ```

  The platform registers none of its own. The rules:
  - **Where the pictures live.** Each address names one of two places (see
    [A deployment's own pictures: where they live](#a-deployments-own-pictures-where-they-live),
    which a preset pack's example pictures share):
    - **a path on the deployment's own site** — a file the deployment ships
      in its own build, served from the app's own site under a folder of its
      own, the way the platform serves its pictures from `/picker-art/`; or
    - **an `https` address on this install's own media host**: the origin of
      `R2_PUBLIC_URL`, or the `R2_PUBLIC_FALLBACK_DOMAIN` host, the same rule
      the platform applies to its other "our own media" checks. An address on
      any other host, the Nodaro CDN included, is refused, and so is a
      picture address that names a clip (`.mp4`, `.webm`, `.mov`, `.m4v`):
      a clip goes in `clipUrl`. Installs with different media hosts (a
      staging and a production install, say) register different addresses.
    - **A clip (`clipUrl`, optional)** is an `https` address on the media
      host only, never a path on the site, and names a `.mp4`, `.webm`,
      `.mov` or `.m4v` file. An entry without one is drawn exactly as before.
    - An address on the media host, a picture's or a clip's, carries no user
      name or password (`https://user:pass@…`): a browser would not load it,
      and the catalog replies would publish it.
  - **Refused at registration.** A call with an entry that is not an object, a
    missing or blank `catalogId` / `optionId`, a key an entry does not carry
    (a misspelt one), an address that is neither a path on the site that
    passes the path rule nor an address on the media host, an address that
    carries a user name or password, a `clipUrl` that is not an `https`
    address of a clip on the media host, or an option
    registered twice (in that call or an earlier one) registers none of its
    entries and throws, naming every problem. The overlay loader turns that
    into a refused boot, as it does for a preset pack.
  - **The boot check.** Once the overlay's `register()` has returned, each
    entry's catalog must be a picker catalog of this deployment, and its
    option an option of that catalog as the deployment's catalog packs left
    it, whatever order `register()` made its calls in: an option a pack added
    counts, one a pack removed does not. Any other entry refuses the boot,
    every problem in one message. Then, where the backend sees the built
    site, every path on the site must name a file there (see
    [who checks](#a-deployments-own-pictures-where-they-live)).
  - **A missing picture is not an error.** An option the deployment gave no
    picture shows none: the API sends no `imageUrl` for it, and the editor
    shows what it shows for an option without a picture. The boot logs one
    line saying how many options have a picture, of how many, per catalog that
    has any (and that they are not shown when `catalogs.images` is not
    `"own"`). A deployment that registers none logs nothing.
  - **What shows where.** The API's `imageUrl` is the picture. The REST
    replies also carry the enlarged picture as `imageLargeUrl`; the MCP tool
    leaves it out, as it leaves out `imageSrcSet`. A picture on the site is a
    path on the REST replies and absolute on the MCP tool (see
    [where they live](#a-deployments-own-pictures-where-they-live)). In the editor, the pictures
    replace the platform's wherever the platform's would be: the character
    pickers' photos, the look pickers' previews and the music / voice
    pickers' pictures, in the pickers, on the canvas nodes, on the app input
    cards and on the Person card on the home screen. A picker the editor
    draws no platform picture for (Setting, say) draws none of the
    deployment's either; the API still serves them. The enlarged picture is
    drawn where a picture is drawn large (a canvas node, a large picker tile);
    a character photo is drawn from `pictureUrl` alone. Without an enlarged
    picture, the picture serves there too.
  - **A clip.** The REST replies carry it as `imageClipUrl`; the MCP tool
    leaves it out. In the editor it plays over the option's picture wherever
    that picture is drawn, the large views included, the way the platform's
    Camera Motion tiles play theirs: looping, muted, only while the tile is on
    screen, never in a slot too small to read motion in (an icon, a chip) and
    never when the viewer's system asks for reduced motion. The picture shows
    until the clip plays, and stays when it fails to load or the browser
    refuses to play it.
  - **Keys.** A picture belongs to a catalog and an option id. An option id
    that appears in several of one catalog's settings (the `auto` of a
    Transition's position, duration and intensity) gets the same picture in
    each. A Person / Styling topic is not an option, so it has no picture
    under `"own"`.
  - `GET /v1/catalogs` sends its body whenever the deployment shows pictures
    of its own, with `curated: false` when it registered no catalog pack: the
    editor reads the pictures from it.

  **Known limit:** the picture files themselves are still served. With
  `"none"`, a file under `/picker-art/` (or a render on the Nodaro CDN) still
  loads for anyone who asks for its address directly; the API and the editor
  just stop naming them.
- `locale.offered`: the languages a visitor may pick from, as locale ids
  (`["he","en"]`), read in the platform's own spelling (`pt-br` becomes
  `pt-BR`). Every language list in the editor offers only these: the header's
  menu, the sidebar's switcher, and the language picker on a parameter node's
  panel (a language already on screen stays listed so it can be switched away
  from). Unknown ids are dropped with a warning, and a list with none left
  is ignored (every language stays offered). A `locale.default` the list does
  not include is warned about at boot.
- `header`: `"default"`, or `"white-label"` for the deployment's own header
  without platform links. Any other value reads as `"white-label"`. On an image
  that carries the shared header (`VITE_SHARED_HEADER` set to `white-label` or
  `true`), `"white-label"` puts it above the editor in white-label mode, with
  nothing of Nodaro's in it:
  - the worlds the profile's `worlds` offers, in its order, narrowed for each
    viewer by `GET /v1/surface/availability`, each at its path on the same site
    (`/image`, `/video`, `/music`, `/trends`, `/video/remake`,
    `/voice-changer`, and the editor at `/projects`). Explore and Studio are
    not drawn. Before that answer, and when the request fails, the profile's
    own node lists narrow them: a world whose node types `nodes.allow` leaves
    out or `nodes.deny` names is not drawn (see "Before the viewer's answer"
    under `nodes.allow`);
  - in each world's menu, only what the deployment offers. Video's Translate
    (its page at `/video/translate`) is listed for a viewer offered the
    `dubbing` node, as `GET /v1/surface/availability` answers for them. Before
    that answer, and when the request fails, a deployment that sets node lists
    is judged by them from the first paint: Translate is listed unless
    `nodes.allow` leaves `dubbing` out or `nodes.deny` names it. Where no
    node lists are set, Translate appears only once the answer is in (or the
    request has failed), so it is never drawn and then taken away. Video's
    Editor (Nodaro's video editor, at `/video/editor` on Nodaro's own sites)
    is never listed, whatever the deployment offers. Image's
    Presets is listed only where the deployment has presets, and the menu
    names the deployment (`brand.productName`) as the maker of its own tools;
  - the deployment's name (`brand.productName`) and logo (`brand.logo`);
  - its billing: with `billing.selfServe: false` no plans, upgrade, billing or
    welcome credits. The credit figure is the one the sidebar card shows (the
    viewer's allowance under a single payer), in the deployment's display unit
    when one is configured, named in the viewer's language when the deployment
    gives `billing.unitLabels`. The balance readout outside the header (the
    app runner, `/present` links, and the editor's toolbar when the header did
    not load) follows the same figure and unit, and carries no plan badge with
    `billing.selfServe: false`;
  - its languages (`locale.offered`; no language choice with
    `locale.picker: false`). The header's language and accessibility cookies
    stay on the host;
  - home is the site's root, sign-in is the editor's own `/login`, and the
    account pages are the editor's own routes.

  The header replaces the sidebar's logo, credit card, account row and
  language and theme switches, as Nodaro's header does. Absent or
  `"default"`, every deployment's editor is unchanged.
- `toolApps`: `{ "menus": true, "pages": true, "pictures": { ... } }` — the
  tools app's mini apps on a deployment whose header is white-label. Such a
  deployment is offered neither unless it asks, so both switches are on only
  for the literal `true`; any other value is off, with a warning. No effect
  where the header is not white-label.
  - `pages`: the tools app serves the apps' own pages (`/apps` and
    `/apps/<id>`). An app is listed only while every node type it runs is
    available to the viewer.
  - `menus`: the header's Image, Video, Music and Speech tabs open the
    apps-first menus in place of the classic ones, with nothing of Nodaro's
    in them: no picture from outside the site and `mediaOrigin`, and only the
    apps and pages the deployment offers.
  - `pictures`: the deployment's own picture for an app or a menu tile, by key
    (an app's id such as `image-upscale`, or `tile:<world>:<tile>`). Each
    value is a path on this site or an `https://` URL; any other entry is
    dropped with a warning. At most 200.
  - `examples`: the deployment's own before-and-after examples for a mini
    app, by app id (`image-upscale`), each app a list of
    `{ "before", "after" }`. The tools app shows them on the app's own page
    (`/apps/<id>`). `before` and `after` are a picture each, as a path on
    this site or an `https://` URL. An example may also give `ask` (the words
    the person typed, shown between the two pictures, at most 200
    characters), `title` (at most 80) and `text` (one line under the title,
    at most 240). A video app's example may give its two clips as well:
    `beforeVideo` and `afterVideo`, an mp4 each, as a path on this site or
    an `https://` URL. Each plays over its picture, which stays its poster
    and what shows when the clip does not load. Add `"phone": true` when the
    result is upright (9:16), to draw it in a phone's shape; it is read only
    with `afterVideo`. At most 6 examples an app, for at most 200 apps: the
    first 6 usable examples of an app, and the first 200 apps that have one.
    A key that is not an app id, a value that is not a list and an example
    without both pictures are each dropped alone, with a warning. An `ask`,
    `title` or `text` that is empty or over its limit, a clip at any other
    address and a `phone` that is neither `true` nor `false` are each left
    out, with a warning, and the example is kept. Leave the key out for
    none.
  - `apps`: the mini apps the deployment offers, by id (`image-upscale`). As
    with `worlds.allow`, **presence is what narrows**: a list offers exactly
    its apps (each still only while the viewer may run it), and `[]` offers
    none. Leave it out to offer every app the viewer may run. A value that is
    not a list offers none, and an entry that is not an app id is dropped,
    both with a warning. The editor's own header (below) lists apps only from
    this list: it does not know which node types an app runs, so a deployment
    that turns `menus` on names its apps here for both headers on the site to
    show the same ones.
  - `words`: the deployment's own words for a mini app, by language, then by
    app id: `{ "he": { "video-social": { "name": "…", "tagline": "…" } } }`.
    A language is one this build's pages are shown in, as its key manifests
    list them (`en`, `de`, `es`, `he`, `ja`, `ko` and `pt-BR`), written in
    any case. An app gives any of `name`, `tagline` (its one
    line), `use` (who it suits) and `get` (what one gets), and each word it
    gives replaces the product's in that language wherever the app is named:
    the headers' apps-first menus (its tile, its row, its card and the
    search), the tools app's list of apps, the app's own page and the page's
    title. A word left out, and every language not named, keep the product's
    words. A word is plain text of 1 to 400 characters once trimmed: valid
    Unicode (no lone surrogate), with no HTML tag, `<!` or `<?`, no
    character reference (`&amp;`), no control character other than a
    line break, no bidi embedding or override (U+202A to U+202E; a mark or an
    isolate is fine), and no `{placeholder}`.
  - `clips`: a short clip for a tile of the apps-first menus, by the keys
    `pictures` uses (an app's id, or `tile:<world>:<tile>`), each an
    `https://` address of a `.mp4`, `.webm`, `.mov` or `.m4v` file. The tile
    plays it muted and looping over its picture, only while the tile is on
    screen; the picture stays until the clip plays, and where the clip does
    not load or the visitor asked for less motion. Like a picture, a clip is
    played only from this site or `mediaOrigin`: a clip on any other host is
    not played and its tile keeps its picture, so keep the clips on the
    deployment's own media storage. A key is 1 to 80 characters, and an
    address carries no user name or password. At most 200.

  With `words` or `clips` set, every process that builds the app (the API
  server, and on Cloud the video worker and the video director) refuses to
  start, naming every problem, when an entry cannot be used as given: a
  language that is not one, is named twice, or is one no page of this build
  is shown in; an app id that is not one of this build's apps; a word that
  is empty, too long or not plain text, or a field other than the four; a
  clip key that is not one of the header's tiles; or a clip address that is
  not `https://`, carries a user name or password, or is not a clip. It also
  refuses when the two would take the surface that `/config.js` carries past
  its size limit, or would leave room in it only by leaving out the
  deployment's `strings` (when the strings fit without them). This build's
  apps and tiles are the header package's own list, which a cloud build that
  carries the header writes beside its output (`shell-app-keys.json`), and
  the tools app's apps, read from its key manifest
  (`ui-strings-manifest.tools.json`); its languages are the ones its key
  manifests list (`ui-strings-manifest.flow.json` and the tools app's). A
  word is checked against the lists the build carries; where it carries
  neither, `words` cannot be checked and is refused whole, and `clips` is
  refused without the header's list. Every other process leaves an entry
  that is not well formed out, with a warning.

  On an image that carries the shared header, the editor's white-label header
  follows the same keys, so it and the tools app's header agree: a world named
  in `worlds.soon` is a tab marked "Soon", and with `menus` its tabs open the
  apps-first menus with the apps of `apps`, the pictures of `pictures`, the
  words of `words` and the clips of `clips`.
- `samples`: `{ "image": [...], "video": [...] }` — the deployment's own
  welcome samples, shown where Nodaro's sites show Nodaro's (a white-label
  deployment never shows those). At most 12 a world. Every address is a path
  on this site or an `https://` URL, and a page draws it only from the site or
  `mediaOrigin`. An entry that lacks a required field is dropped alone, with a
  warning.
  - `image`: each `{ "prompt", "picture" }`, and optionally `model`,
    `aspectRatio` and `center: true` (the first sample that says so takes the
    welcome's centre card). Picking a sample fills the prompt bar; its model
    and ratio are applied only where the viewer is offered that model.
  - `video`: each `{ "title", "prompt", "video", "picture" }` (the clip the
    page plays and its still), and optionally `original` (the clip as made,
    for full screen), `model`, `duration` (seconds), `aspectRatio`,
    `resolution` and `references` (the pictures it was made from, in the
    prompt's order, at most 12). "Use this video" loads it as a past run is
    reused; a model the viewer is not offered leaves theirs as it is.
- `brand.logo`: the deployment's logo, as a path on this site
  (`/brand/logo.svg`) or an `https://` URL. A protocol-relative `//host/…`
  reference, any other scheme (`http:`, `data:`, `javascript:`), and anything
  with spaces or backslashes is dropped.
- `auth.requireSignIn`: `true` = no guest visits; a visitor signs in before a
  product loads. Left out, it is `true` exactly when `auth.methods` names only
  `sso`. Accepts the same forms as `imports.links`; any other value reads as
  `true`.

`/config.js` also carries two keys the profile does not set. `mediaOrigin` is
the `https://` origin of `R2_PUBLIC_URL` (any path dropped): the host a
white-label deployment serves its users' media from. It is written only when
the profile says `header: "white-label"`. The white-label header then draws
images from that host as well as from the site and the logo's host, and client
apps read the same key through the contract. With any other header, or an
`R2_PUBLIC_URL` that is not `https://`, the key is absent and `/config.js` is
unchanged. There is nothing to set: it follows `R2_PUBLIC_URL` at the next
restart.

`storageOrigins` lists the `https://` origin of `R2_PUBLIC_URL`, which
`GET /v1/download` accepts. The app's video Download asks the server for a
result's kept original only for an address on it; every other address keeps
the download it always had, an address on `R2_PUBLIC_FALLBACK_DOMAIN` included
(that host is never published, and the server accepts it as before). With
storage on plain `http://` (a local install) the key is absent. There is
nothing to set: it follows `R2_PUBLIC_URL` at the next restart.

On a deployment whose pages have a host of their own, `/config.js` also
carries `flowUiOrigin` and `linkOrigin`, and `legacyUiHosts` too once the
pages have moved there (see
[Moving the app's pages to their own host](#moving-the-apps-pages-to-their-own-host)).
Everywhere else it carries none of them.

Example (a single-sign-on deployment with its own header, three worlds and
no link imports):

```bash
NODARO_SURFACE_PROFILE={"auth":{"methods":["sso"],"ssoLabel":"Continue"},"header":"white-label","brand":{"productName":"Studio","logo":"/brand/logo.svg","platformLinks":false},"worlds":{"allow":["image","video","app"],"home":"app"},"imports":{"links":false},"catalogs":{"required":true,"factoryPresets":false,"images":"none"},"locale":{"default":"he","offered":["he","en"]}}
```

## 6. Updating

Pull the newer image and restart:

```bash
git pull
docker compose -f docker-compose.community.yml pull
docker compose -f docker-compose.community.yml up -d
```

(Building from source instead? Swap `pull` for `build`.)

Rolling back is pinning the previous version: releases are tagged
`v<X.Y.Z>` / `v<X.Y>` alongside `latest`, so point `NODARO_IMAGE` at the
last good tag and `up -d` again.

On the bundled stack, migrations apply **automatically on boot**
(`RUN_MIGRATIONS_ON_BOOT`, §2c) — there is nothing to run by hand. Only
when pointing at your own managed Supabase project with boot migrations
disabled do new files under `supabase/migrations/` need applying in
filename order before restarting; the backend usually won't crash on a
missing migration — specific routes 500 until their schema lands — with one
exception: a deployment that names a `billing.payerAccount` writes
`deployment_payer_settings` at boot and refuses to start until
`381_deployment_payer_identity.sql` (and the allowance tables of `382`) are
applied, so land those before restarting onto an image that carries a payer.

We aim to keep migrations forward-compatible (new tables, additive
columns) — if anything changes destructively, it'll be called out in
the changelog. Pin to a specific commit/tag if you need to be cautious.

### VM deploy lane

To keep a self-hosted VM install updated over SSH, copy
[`examples/deploy-host.yml`](../examples/deploy-host.yml) into your own
repository's `.github/workflows/`, set the `DEPLOY_HOST`, `DEPLOY_USER` and
`DEPLOY_SSH_KEY` secrets, and dispatch it. It reuses the published community
image tag, runs `docker compose pull && up -d`, health-gates on `/health` (the
API server's own answer, so the gate passes only once the new API is up; each
read gives up after 5 seconds), then prunes old layers. Never trigger production deploys on a branch push, and use
separate secret names per environment. It ships as an example, not a workflow in
this repo — there are no deploy secrets where the public mirror runs.

## 7. Scaling

The stock `docker-compose.community.yml` runs everything in a single
container: API server + video worker + render worker + orchestrator +
Redis + Caddy. That's fine up to ~5 active users.

For more scale, split the workers into separate containers. Inspect
`/app/start.sh` (baked into the image) — it launches five Node
processes side by side:

| Process | What it does | CPU/mem profile |
|---|---|---|
| `node dist/server.js` | Fastify HTTP API | low CPU, moderate memory |
| `node dist/worker.js` | Video worker (per-node BullMQ jobs, calls AI providers) | I/O-bound, high concurrency |
| `node dist/render-worker.js` | Remotion renderer (headless Chrome) | CPU-bound, 1–2 per box |
| `node dist/orchestrator.js` | Workflow orchestrator (DAG executor) | I/O-bound, low CPU |
| `node dist/pipeline-worker.js` | Story-to-Video pipeline orchestration (all editions; exits cleanly on non-cloud) | I/O-bound, low CPU |
| `node dist/plugin-daemons.js` | Plugin daemon host — Cloud only, and only with `PLUGIN_DAEMONS_IN_CONTAINER=true` (otherwise its own service; see [below](#plugin-daemon-host-cloud)) | I/O-bound, long-lived connections |

A typical split:

- 1× API container with `server.js` only.
- N× video-worker containers (`VIDEO_WORKER_CONCURRENCY=50` is fine).
- 1–2× render-worker containers, each on its own VM/box.
- 1× orchestrator container.

All containers share the same Redis + Supabase + R2. They don't talk
to each other directly — Redis (BullMQ) is the only coordination
point.

One of these splits needs no start command of your own: the render worker
in a container by itself, which the image's start script does when told to.
See [The render worker as its own service](#the-render-worker-as-its-own-service).

Give every container the same `NODARO_SURFACE_PROFILE` (and, with an
external wallet, the same `DEPLOYMENT_WALLET_*` variables). The workers
reserve each node's credits and write the failure a run is saved with, so the
deployment payer, the models a deployment denies and the unit a saved message
states its figures in are read where the work runs, not only by the API.

**Two installs, one database**: if you point a second install (a
staging copy, a preview environment) at the SAME Supabase project but
give it its OWN Redis, name each install with `RUNTIME_ENV` — on
Railway `RAILWAY_ENVIRONMENT_NAME` already does this for you. Workflow
executions record the name of the install that created them (and whose
orchestrator claimed them), and each install's stale-execution sweeps
only reconcile its own. That includes a run that was created but never
started: once it is 4 hours old (time spent waiting for a free run slot
does not count) and its install's queue no longer holds it, that install
marks it failed, so it cannot block its workflow's schedule or webhook
trigger. The install named `production` also marks failed a run that
another install created and never started, once it is 8 hours old (time
spent waiting for a free run slot does not count), so an install that
stopped cannot block a schedule either; a later pick-up of that run by its
own install does nothing. Without distinct names, each install looks for the other's
orchestration jobs in its own Redis, fails to find them, and marks
perfectly healthy runs failed with "Execution orphaned". Rows written
before an install recorded its name carry none; the install named
`production` reconciles those. On any other install, such a run left
`pending` stays so until it is cancelled
(`POST /v1/workflow-executions/:id/cancel`).

Films (Film Director pipelines, Cloud) record the name of the install whose
queue last took them, and the pipelines reconciler
(`PIPELINE_RECONCILE_CRON_ENABLED`) of each install re-drives, fails or
refunds only its own. A film moves when somebody continues it on the other
install: approving, rejecting or retrying a step there is never refused, and
that install runs it from then on; a drive of it still waiting in the first
install's queue is dropped. A film with no recorded name (one queued before
the installs recorded theirs) is reconciled by the install named `production`.
Two consequences: turn the reconciler on in **every** install that runs films,
since no other install picks up what one of them dropped, and keep the names
stable, since after a rename no install reconciles the films recorded under
the old name until somebody continues them, and a drive queued under the old
name is dropped (rename an install only while no film is queued or running).

Scheduled workflows are stored in that shared database too, so only one
of the installs should fire them. On Railway that is automatic: only the
environment named `production` fires schedules unless you set
`SCHEDULE_TRIGGERS_ENABLED`. Elsewhere every install fires by default —
set `SCHEDULE_TRIGGERS_ENABLED=false` on the copy that should not. If two
installs do fire, each tick is claimed atomically (its last-fired time
moves only if no one else moved it first), so a schedule still starts one
run per tick, but that run may come from either install's build.

**Redis HA**: BullMQ supports Redis cluster mode out of the box. Set
`REDIS_URL` to a cluster endpoint or a Sentinel URL.

**Shared caches on Redis (multi-instance API)**: besides the queues,
the API keeps small shared snapshots in Redis so N API containers do
not each redo the same slow provider work — today the HeyGen avatar /
voice catalogs (`heygen:catalog:v1:*`, ≈4 MB, published once a fill
completes and adopted by every instance at boot; one instance per
environment refreshes it under a lock every
`HEYGEN_CATALOG_REFRESH_HOURS`, default 24; the others notice a newer
snapshot within about half a minute and adopt it) and the platform's copy
of the shared Voice Library (`voice-library:catalog:v1:*`, ≈10 MB — ≈21,700
voices walked over ≈220 listing pages in about three minutes, what
`GET /v1/voices/library/facets` counts; same mechanics, every
`VOICE_LIBRARY_REFRESH_HOURS`, default 6). Everything there is a
cache: with Redis unreachable each instance falls back to its own
memory, and a flushed key is simply refilled from the provider on the
next boot.

**Object storage**: configure bucket-level lifecycle rules on R2/S3 to
expire old assets (e.g. 90 days). Nodaro never deletes assets itself —
it only references them by key. One exception: on Cloud, a daily cron
reaps transient `video-analysis-tmp/` intermediates (analysis working
files, orphaned after a worker crash). Self-hosted (Community/Business)
deployments have no such cron, so include the `video-analysis-tmp/`
prefix in your bucket lifecycle rule. On every edition, a daily sweep
also deletes Speaker Frames detection checkpoints under
`speaker-frames-cache/` once they are older than 7 days (leftovers of an
attempt that crashed; the prefix exists only where Speaker Frames runs).
It likewise deletes temporary provider uploads under `tmp/provider-input/`
once they are older than 7 days. These are copies of a user's media made only
so a provider can fetch them; a job deletes its own when it ends, and the
sweep removes the ones a crashed attempt left behind.

### The process limit

A container has one limit on processes and threads together (cgroup
`pids.max`), and every program in it shares it: the API server, the workers,
each ffmpeg, the proxy, and every browser tab and encoder of a render. When it
is reached the kernel refuses the next process or thread, and whatever asked
fails in its own way: an encoder that cannot open, a job that cannot start
ffmpeg (`spawn ffmpeg EAGAIN`), a render that waits for a frame that never
comes, a proxy that exits.

Two log lines tell you where a container stands. At boot, the API server,
the video worker and the render worker each state the limits they find:

```
[render-worker] process limit: the container is limited to 1000 processes and threads together (pids.max): 143 now, 143 at most so far, 0 refused so far; per-user limit none; 64 CPUs visible, CPU quota 32
```

And whenever the kernel refuses one, at most once every 30 seconds per
process, with the threads each program holds:

```
[render-worker] the container is at its process limit: 12 new processes or threads refused. the container is limited to 1000 … Threads by program: chrome-headless-shell (renderer) ×10: 310, ffmpeg ×3: 148, node render-worker.js: 24, … (998 threads in 41 processes)
```

Renders are the largest user, because a browser sizes its threads by the CPUs
it can see. Each render therefore opens a bounded number of tabs
(`REMOTION_CONCURRENCY`) and its encoder runs with at most 8 threads. After a
refusal:

- a render that makes no progress for 25 seconds is stopped and run again
  1 to 5 minutes later, instead of holding its threads until a timeout;
- for the next 10 minutes renders run one at a time;
- a job whose runs are used up fails with "The render server is busy right
  now and could not finish this video — try again in a few minutes." Its
  credits are released as for any failed job.

Every other job that starts a program is held to the same count:

- an ffmpeg that ends on its own within 30 seconds of a refusal failed for
  the shortage, whatever it printed (an encoder that cannot start its threads
  says only "Error while opening encoder"). It is run again, with waits that
  grow from 2 to 30 seconds, for up to 4 minutes after its first failure —
  inside its own time limit, and only while at least half of that is left.
  Without a refusal counted, a launch that names the shortage itself
  ("Resource temporarily unavailable") gets three tries, as before;
- a download whose yt-dlp the system would not start is started again the
  same way. When the waiting gives up the download stops there: it is not
  tried again through the next client or proxy, which would be refused too;
- a job that still fails for the shortage says "The server is busy right now
  and could not finish this — try again in a few minutes." instead of the
  program's own words. Its credits are released as for any failed job.

A probe (ffprobe) that could not be started is not waited for: it fails as
it did before.

If the second line appears, the container is too small for what runs in it.
Lower `RENDER_WORKER_CONCURRENCY` to `1`, or `REMOTION_CONCURRENCY`, or give
the render worker a container of its own (next section): it then has a limit
of its own and cannot take the API or the proxy down with it. Whether the
limit itself can be raised depends on the platform.

### The render worker as its own service

The video renders are the one program in the container that can use every
thread it may have (above). They can run in a container of their own, started
from the same image. One variable, read by the start script, says which
programs a container runs:

| Container | `RENDER_WORKER_IN_CONTAINER` | What it runs |
|---|---|---|
| The app, by itself (the default) | unset or `true` | everything, the render worker included |
| The app, beside a render service | `false` | everything but the render worker |
| The render service | `only` | the render worker and nothing else: no API, no proxy, no migrations |

Any other value stops the container before it starts anything — a mistyped
`only` would otherwise be a second whole app.

The render service runs the image's own start script, not a bare `node`
command. The render worker is started again in place when it dies, a shutdown
is forwarded to it and its drain waited for, and the script stays the
container's first process, which collects any process left without a parent
(left uncollected, each one keeps counting toward the process limit).

What the render service needs:

- **The same build as the app** — the same commit and the same build
  arguments — and **the same variables**, with
  `RENDER_WORKER_IN_CONTAINER=only` added. A render reaches it through Redis,
  reads its inputs from the database and from storage, and writes its result
  there: nothing passes between the two containers directly.
- **Every address it is given reachable from it**: the ones in those
  variables, and the links a render is handed — its inputs are links to the
  stored media (`R2_PUBLIC_URL`). The bundled Community stack on its default
  addresses is not such an install: `SUPABASE_URL` and `R2_PUBLIC_URL` name
  `localhost:3000`, the app container's own proxy, and in a second container
  that name is the second container. Splitting the renders needs a database,
  a storage and a media address that any container can reach (a managed
  project and bucket, or the stack behind a real host name). A render-only
  container given a `localhost` address says so in one line at boot.
- **No port, no public address and no health-check path**: it serves nothing
  over HTTP.
- **Time to stop.** The same shutdown grace as the app (on Railway,
  `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`), so a render that is running when a
  deploy replaces the container can end or hand itself back to the queue.
- **Self-hosted with `RUN_MIGRATIONS_ON_BOOT=true`**: a render-only container
  never applies the migrations and never generates the instance encryption
  key. Give it the app's `NODARO_ENCRYPTION_KEY`, or mount the app's data
  volume in it.

The order matters:

1. **Deploy a build that knows the variable, to the app, first.** An older
   build ignores it, so a container started with `only` on an older build
   runs the whole app a second time.
2. **Start the render service.** For as long as both run, each render goes to
   whichever of the two takes it from the queue.
3. **Then set `RENDER_WORKER_IN_CONTAINER=false` on the app.** From here on a
   render waits in the queue whenever the render service is down — the app
   says so in one line at boot.

To go back, remove the variable from the app (it renders again), then stop
the render service.

Each render container runs `RENDER_WORKER_CONCURRENCY` renders at once and has
a process limit, CPU and memory of its own; more replicas of the render
service add to that. Its boot line states the limit it found, as in
[The process limit](#the-process-limit).

### Concurrency lanes

Each person's jobs are counted in four lanes: `provider` (calls to an
outside AI provider other than text models), `llm` (text-model calls),
`local` (work this server does itself: ffmpeg, image compositing,
Remotion renders) and `run` (whole runs: workflow runs, pipelines,
directors). A person's personal work, their workspace work and work a
deployment payer funds are separate lines, each with its own lanes.

Community and Business have no plans, so one size per lane applies to
every line:

| Variable | Default | What it sets |
|---|---|---|
| `LANE_PROVIDER_PER_USER` | `12` (1 to 500) | Provider jobs one line runs at once |
| `LANE_LLM_PER_USER` | `24` (1 to 500) | Text-model calls one line runs at once |
| `LANE_LOCAL_PER_USER` | `24` (1 to 500) | Local jobs one line runs at once |
| `LANE_RUN_PER_USER` | `12` (1 to 500) | Runs one line has going at once |
| `LANE_QUEUE_TIMEOUT_MINUTES` | `120` (5 to 1440) | Minutes a queued job may wait for a free slot; past it the job fails |
| `LANE_LIVE_WAIT_MINUTES` | `10` (1 to 60) | Minutes a request answered while you wait may wait for a free slot; past it the request answers that the server is busy |
| `LANES_ENFORCED` | off | Whether jobs wait for a free slot, where the Admin lanes switch has no value for this environment. Strict parse: only `true` / `1` enable it. Has no effect in this release: limits cannot be turned on yet (see below) |
| `ORCHESTRATOR_DISPATCH_WIDTH` | `50` (1 to 500) | Nodes one run may hand out at once while lanes are enforced (the lanes then do the limiting). Changes nothing while they are off, which they always are in this release (see below) |
| `LANE_SERVER_COORDINATOR_SHARE` | `0.4` (0.1 to 1) | Share of the media worker pool that coordinating jobs may hold at once |
| `LANE_SERVER_USER_SHARE` | `0.25` (0.05 to 1) | Share of each background worker pool one person (all their lines together) may hold at once |

`MAX_CONCURRENT_NODES_PER_EXECUTION` limits one run while lanes are not
enforced: the nodes of one stage of the run, and each list a node runs once per
item (a limit of its own, of the same size). On Nodaro Cloud those two are held
to the run's plan parallelism when it is lower. Each stage of a sub-workflow
inside the run is held to `MAX_CONCURRENT_NODES_PER_EXECUTION` itself, whatever
the plan. It is ignored once lanes are enforced: a run then hands
out up to `ORCHESTRATOR_DISPATCH_WIDTH` nodes at once — one width shared by a
stage and the lists inside it, and the same width for each stage of a
sub-workflow — and the person's lanes decide how many of them run. A run reads
whether lanes are enforced once, when it starts, and keeps that width to its
end. Nodaro Cloud sizes each line by its plan and ignores the four
`LANE_*_PER_USER` values.

On an install with an admin, the lanes switch (`PUT /v1/admin/lanes/enforced`)
turns lanes on or off for one environment and wins over `LANES_ENFORCED`. Its
value is kept per runtime environment — `RUNTIME_ENV`, else Railway's
`RAILWAY_ENVIRONMENT_NAME`, else `local` — so two installs sharing one
database (staging and production) each keep their own. Every server copies it
into Redis every 30 seconds; turning it off starts every waiting job. The
switch, the sizes and the waiting limits are also on the Admin page — see
[Admin live usage](./features/admin-live-usage.md).

**Concurrency limits cannot be turned on yet in this release.** Lanes are
being introduced in stages, and what waiting needs around it lands in a later
release. Until then the switch refuses to turn them on (`409` with the error
code `not_available_yet`, with or without a confirmation), every server keeps
them off whatever the switch's stored value or `LANES_ENFORCED` says, and
`GET /v1/admin/lanes/config` answers `available: false`. Turning them off is
always allowed. Lanes still measure: every job is counted in its lane, and one
that would have waited runs at once and is recorded as over its limit.

Any signed-in user can read what applies to them at `GET /v1/me/lanes`:
whether lanes are enforced on this server (its copy of the switch, refreshed
every 30 seconds, and kept at its last reading while the server cannot reach
Redis) and the sizes of their own lines. On Community and Business
every line has the four `LANE_*_PER_USER` sizes, so a fresh install with the
defaults answers one line of `provider 12 · llm 24 · local 24 · run 12` and
`enforced: false`; the community probe (`node tools/community-smoke.mjs <baseUrl>`) checks exactly that. See
[API integration](./api-integration.md#your-lanes) for the
answer's shape.

Once a release makes them available, turning concurrency limits on changes
behaviour: a job over its line's limit then waits in line (status `queued`)
instead of starting, and starts when a slot of its line frees. Whole runs
then wait in the `run` lane the same way: a workflow run over its line's run
limit waits to start (it stays `pending`), as does a pipeline (it stays
`queued`) and a director job (`queued`). A run started by a node of another
run — a component or a use-case node — never takes a run slot of its own, so a
run is never held up by the runs it started. Each worker pool also keeps one
person to `LANE_SERVER_USER_SHARE` of it (with the defaults: 5 of the 20
workflow-run workers, 1 of the 5 pipeline workers, 1 of the 2 director
workers). A single run is then no longer held to its own per-run limit: its
nodes share the person's lanes with every other run and call they make, and
two runs at once share the same lanes.

Time spent waiting in line never counts against a workflow's own time limits:
the 90 minutes a node may take, the 120 minutes a run may take, the 4-hour
limit after which a run is written off as abandoned, and how long a component
or use-case node waits for the run it started. Each of those runs only while
the work is not waiting, and only the queue timeout
(`LANE_QUEUE_TIMEOUT_MINUTES`) ends a wait. A run picked up again after a
restart keeps its jobs that are still waiting in line, with their place and the
time they have waited, instead of cancelling and starting them again. The
exception is a node that runs once per item of a list: a waiting item of it is
cancelled (its credits refunded) and starts again at the back of the line.
Jobs waiting at the same time count once: a run is credited the time during
which at least one of its jobs waited, and a single wait is credited at most
the longest queue timeout an admin can set plus 30 minutes. Not yet extended:
the editor's own wait on a component it runs from the canvas (30 minutes, or
the server's limit for a long render inside) does not yet grow by the time the
component waits in line — a later editor update brings that.

### Customer numbers (Cloud)

The admin panel's [customer numbers](./features/customer-numbers.md) are counted
every night at 02:30 UTC and the weekly summary is written on Mondays at 08:00
(Asia/Jerusalem), both on one process and only on the install named `production` where
scheduled work runs: set `RUNTIME_ENV=production` (on Railway the environment's own name
says it) and leave `SCHEDULE_TRIGGERS_ENABLED` on. Anywhere else that shares the database
they are read and never made, and cannot be started by hand either; where one account pays
for everybody (`billing.payerAccount`) there are none. They need the
migrations, a live Stripe key for the money (a test-mode key is skipped, with the reason
in the night's log) and nothing else. Each part below is optional, and Admin → Numbers
says which are connected:

- **The warehouse** (BigQuery). Create a Google Cloud project, turn on the BigQuery
  API, and create a service account with two roles and no others: **BigQuery Data
  Editor** (on a dataset made beforehand; or on the project, where the first night makes
  the dataset) and **BigQuery Job User** (on the project). Set its key in
  `ANALYTICS_WAREHOUSE_SERVICE_ACCOUNT_JSON`. The first night counts every day and
  copies the whole history, later ones the rows that may still change; another project,
  dataset or location is copied whole again. What is copied, why, for how
  long, and how an account is forgotten is in the
  [design note](./design/customer-numbers.md#what-may-leave-and-what-may-not).
- **The recording tool's totals**: `CLARITY_EXPORT_TOKEN`.
- **The mailing tool**: with `LOOPS_API_KEY`, each night tells Loops a customer's
  segment, only of accounts that agreed to marketing messages and that Loops has as
  subscribed contacts. The four contact properties are made the first time.
- **The team channel**: the weekly summary is posted to the Slack webhook of Admin →
  Settings → Notifications, where it can be switched off and its language chosen. It
  is worded through the models the product already uses; with none set up it is in the
  app's own words.
- **An administrator's assistant**: `POST /v1/admin/mcp`, with a numbers key made on
  Admin → Numbers, which opens nothing else. It does not need `MCP_ENABLED`.

### Purchase locks (Cloud)

An account whose payment attempts the deployment's purchase policy judges to
be misuse is locked for buying for a while: new checkouts, credit loads, plan
changes that are not a step down, the billing portal and automatic top-ups are
refused (`403 purchase_locked`), the payment pages it had open are closed, and
a plan change still waiting on its payment is cancelled. A member buying a pack
for an organization is held the same way. The lock ends by itself. When the
policy says so, runs that spend credits are refused too until the lock ends
(`403 spending_paused`); the account still signs in and reads its work.

- **The policy**: what locks an account, for how long, and which related
  accounts a lock also holds are not part of this repository. They are loaded
  at boot from the private plugin package's `purchase-policy` module. Without
  it nothing is judged and nothing is locked, and the boot log says so.
- **What it needs**: the Stripe webhook endpoint must send
  `payment_intent.succeeded` and `payment_intent.payment_failed`. Renewals and
  automatic top-ups are never counted as attempts. When an attempt cannot be
  read or written (Stripe or the database is busy), the webhook answers 500
  for that event so that Stripe sends it again; only an event less than six
  hours old is asked for again.
- **Where to read it**: Admin → Payment checks lists every purchase with the
  path each attempt took through the policy, releases a lock and blocks an
  account. A refund is made in Stripe: each purchase links to its payment
  there.
- **The team channel**: each lock is posted to the Slack webhook of Admin →
  Settings → Notifications ("Purchase locks", on unless switched off).
- **Staging**: a lock placed on one install never refuses a purchase on another
  that shares its database.

### Interrupted text runs (Cloud)

A text run (Generate Text, AI Writer, the prompt and caption helpers) holds its
credits before the model is called, and its usage is recorded once the model is
done. When the server handling it stops before that, the run can no longer
finish, and nobody can tell what it used: it ends by itself after about an hour.
**Admin → Settings → Interrupted text runs** decides what happens to the credits
it held.

- **Off** (the default): they are charged in full, whether or not the user
  cancelled the run.
- **On**: they are returned, even when the model had already answered. A user who
  cancels such a run after it has shown no sign of life for 40 minutes gets them
  back right away.
- **Either way**, a run whose usage was recorded, or that is cancelled while it
  is still working, is charged as usual.

Text steps that run in the background, such as Generate Script, are not covered:
the switch changes nothing for them.

The switch is one row for every install that shares the database, so turn it on
only when all of them run a version that has it. A change takes effect within
about a minute; turned on, it covers text runs that start after that. How the
platform tells an interrupted run from a working one, and everything else that
is not covered, is in the
[design note](./design/external-call-reconciliation.md) (5.6 and 5.8).

### Plugin daemon host (Cloud)

Some Cloud features hold a long-lived connection open on a user's behalf,
which neither a request/response API process nor a queue worker can do.
Those run in the **plugin daemon host**, `node dist/plugin-daemons.js`, an
entry point in the same image. On Community and Business it exits at once
with nothing to do.

Exactly **one** copy may run per environment, in one of two ways — never
both:

- **Its own service** from the same image — required once the app runs more
  than one replica. Start command `node /app/backend/dist/plugin-daemons.js`,
  **one replica**, no public domain, health check `GET /health` on
  `PLUGIN_DAEMONS_PORT` (on Railway, whose health check targets the
  service's `PORT`, set `PORT` to the same value). Point the app's
  `PLUGIN_DAEMONS_URL` at the service's private address.
- **Inside the app container** — set `PLUGIN_DAEMONS_IN_CONTAINER=true` on
  the app. Only while the app runs one replica: every replica would
  otherwise host its own copy.

As its own service, it must share these values with the app exactly. A
mismatch does not fail at boot — it fails later, quietly:

| Variable | Why it must match |
|---|---|
| `INTERNAL_ORCHESTRATOR_SECRET` | The app authenticates to the daemon host with it. `start.sh` generates one per container when unset, so two services need it set explicitly, to the same value |
| `NODARO_ENCRYPTION_KEY` (or the older `SOCIAL_ENCRYPTION_KEY`) | Stored account credentials are encrypted with it; another key cannot open them |
| `RUNTIME_ENV` / `RAILWAY_ENVIRONMENT_NAME` | Stored accounts belong to one environment, and the daemon host opens only its own environment's |
| `CLOUD_PLUGINS_VERSION` + `NPM_TOKEN` (build) | The app and the daemon host must run the same private-plugin build |
| `EDITION`, `SUPABASE_*`, `REDIS_URL`, `R2_*` | The same edition, database, queue and storage as the app |

On SIGTERM the host stops every daemon and waits up to 8 seconds in all
for them to release what they hold, then exits; give its service a
`RAILWAY_DEPLOYMENT_DRAINING_SECONDS` of at least `15`. A daemon that stops
on its own takes the process down with a non-zero exit, so the platform
restarts it.

## 8. Backups

**Compose (community quickstart) installs — one command each way:**

```bash
tools/community-backup.sh              # -> backups/nodaro-backup-<date>-<version>.tar.gz
tools/community-restore.sh <archive>   # DESTRUCTIVE; asks for confirmation
```

The backup holds the Postgres dump, the MinIO media, the instance
encryption key and `.env` — everything the stack cannot regenerate.
Restore is also the **downgrade path**: migrations are forward-only, so
going back a version means restoring the backup taken before the upgrade.
Take one before every major-version update.

**Managed deployments** — three things are stateful:

- **Supabase Postgres** — workflows, profiles, jobs, assets metadata.
  Use Supabase's Point-in-Time Recovery (paid plans) or run regular
  `pg_dump` against the DB. This is the only backup that really
  matters; users would notice it the most.
- **R2 / S3 bucket** — generated images, videos, audio. Enable
  bucket-level versioning and a long-tailed lifecycle rule so deletes
  are recoverable. Optional cross-region replication for disaster
  recovery.
- **Redis** — only ephemeral job state. If you lose Redis, in-flight
  workflows fail; everything else recovers from Postgres on restart.
  Don't bother backing up Redis.
- **The instance encryption key** — everything the server stores for
  itself (provider keys pasted on `/setup`, social OAuth tokens, the HTTP
  credentials users save for Webhook Output) is AES-256-GCM encrypted with it. On the community compose stack it is
  generated on first boot and lives in the `app-data` volume at
  `/data/nodaro/encryption-key`; on a managed deployment it is the
  `NODARO_ENCRYPTION_KEY` variable. **Back it up together with Postgres** —
  a database restore without the matching key gives you rows nobody can
  read (the tiles show `missing` and the keys must be re-entered; nothing
  else breaks).

If you take Postgres down for migration or recovery, the backend will
crash-loop until it's reachable. That's fine — once Postgres is back,
restart the Nodaro container and it'll pick up.

### Restoring into a new Supabase project

A restore into a new project does not preserve privileges: a server-only
function can come back executable by the browser roles, and a table or column
that migrations closed can come back readable or writable. After any restore,
list the `SECURITY DEFINER` functions those roles can run:

```sql
SELECT p.oid::regprocedure AS function,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.prosecdef
   AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
   AND (has_function_privilege('anon', p.oid, 'EXECUTE')
        OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
 ORDER BY 1;
```

The result must hold only the functions declared in `browser_callable` in
`supabase/tests/server-only-function-privileges.behavior.sql`. Close anything
else, naming `PUBLIC` as well, since `anon` and `authenticated` inherit its
default `EXECUTE`:

```sql
REVOKE EXECUTE ON FUNCTION public.<name>(<args>) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.<name>(<args>) TO service_role;
```

`supabase/migrations/598_server_only_functions_revoke_public.sql` closes the
server-only functions and restores the table and column privileges the
migrations up to it leave in place, and is safe to run again. To check a restored database against the expected
privileges, run the test file above with `psql`. It rolls itself back and stops
at the first thing that is open:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/server-only-function-privileges.behavior.sql
```

## 9. Troubleshooting

**Start at `/setup`.** Self-hosted (community/business) installs serve a
live health screen at `http://<your-host>/setup` (backed by
`GET /v1/setup/status`, both public — no login needed, presence booleans
only). It shows green/red cards for the database (including a dedicated
"Migrations missing" state), Redis, storage, and provider keys, with a
hint per failing card, and polls every 5 seconds. Most of the issues
below are visible there at a glance. The route does not exist on the
Cloud edition.

**"Missing or invalid env vars" on startup.** The error message lists
which Zod-validated vars are wrong. Common culprits:
`SUPABASE_SERVICE_ROLE_KEY` empty, `INTERNAL_ORCHESTRATOR_SECRET` shorter
than 32 chars.

**"refusing to start: this install runs in production … on Supabase keys it
must not use".** The install runs on the public default Supabase keys, or on
keys its secret did not sign, while `PUBLIC_URL` is not an address on this
machine. With `up -d` you see only `service "keys-check" didn't complete
successfully: exit 1`. Read the full message with `docker compose -f
docker-compose.community.yml logs keys-check`. Then run the command it gives
(`node tools/generate-selfhost-keys.mjs >> .env`, or its Docker twin when the
machine has no Node) and restart. See
[2b-1](#2b-1-supabase-keys-in-production).

**`port is already allocated` on `docker compose up`.** Only two host
ports are published — 3000 (app) and loopback 9001 (MinIO console); Redis
and the database never bind one. Change the host side of the conflicting
mapping (`"3001:3000"`) and, for the app port, set `PUBLIC_URL` to match —
same fix as the [quickstart](./community-edition-quickstart.md).

**Frontend renders, but the editor stays blank or "Loading…" forever.**
Open the browser console. If you see CORS errors, set `CORS_ORIGIN` to
your real public URL and restart. If you see Supabase auth errors, open
`/config.js` on your install: it must name the Supabase URL your browser can
reach (on the bundled stack `PUBLIC_URL/supabase`) and the anon key. It is
written at boot from `PUBLIC_URL` / `FRONTEND_SUPABASE_URL` /
`SUPABASE_ANON_KEY` — fix those and restart.

**Migration failure: "relation … does not exist".** A migration ran
out of order. Apply migrations from `supabase/migrations/` in filename
order via the Supabase SQL editor. Each is idempotent against an
already-applied state.

**OAuth callback returns 500.** Confirm migration `093_developer_apps.sql`
ran. Without it, the `developer_apps`/`developer_app_authorizations`/
`developer_app_tokens` tables don't exist and the OAuth route handler
errors when it tries to insert.

**R2 upload returns 401 / 403.** Recheck the API token has
`Object Read & Write` on the bucket. If you front R2 with a custom
domain, also check the bucket's **public access** setting — Nodaro
returns public R2 URLs to the browser, so reads must work without
auth.

**Every page answers 502 while the API still answers.** The proxy inside the
container is down. It is started again by itself within seconds; the log has
`[supervise] caddy exited (code N) — restarting in 2s`. If it keeps exiting,
look for `the container is at its process limit` just before it and see
[The process limit](#the-process-limit).

**A render fails with "The render server is busy right now…".** The container
refused a new process or thread while the render ran, on each of its runs.
See [The process limit](#the-process-limit).

**Workflows enqueue but never start running.** Check the worker logs
(`docker compose logs nodaro` in the single-container layout). The
orchestrator only picks up jobs from Redis — if Redis is unreachable,
nothing runs. Confirm `REDIS_URL` is correct and Redis is healthy
(`docker compose exec redis redis-cli ping` should return `PONG`).

**A specific node type 500s with `Missing API key`.** That node calls
a provider whose env var is unset. Add `KIE_API_KEY` /
`REPLICATE_API_TOKEN` / `ANTHROPIC_API_KEY` / `ELEVENLABS_API_KEY` /
`FAL_KEY` per your needs and restart.

### Text calls inside Split into Layers

A Split into Layers run whose layer names or descriptions are not in English
translates them before it stores its result: one small text-model call for the
names and, when there are descriptions, one more for every 10 of them. The
calls use whichever text-model key the install has (`KIE_API_KEY`,
`GEMINI_API_KEY` or `ANTHROPIC_API_KEY`) and are not charged to the run. An
install with none of those keys makes no call, and a run whose names are
already in English makes none either; the model's own words are kept.

### Gemini routing (`GEMINI_API_KEY`)

Gemini models can be served two ways, and which lane each model uses is
declared per model in the registry (`packages/shared/src/llm-models.ts`),
not by a global switch:

| Model | Default lane | Direct lane used when |
|-------|--------------|-----------------------|
| `gemini-3-flash` | KIE | KIE fails |
| `gemini-3.6-flash` | KIE | KIE fails |
| `gemini-3.7-flash` (retired) | KIE, on `gemini-3.8-flash`'s endpoint (KIE answers 3.7 with 3.8) | KIE fails — the direct lane is real 3.7 |
| `gemini-3.8-flash` | KIE | KIE fails |
| `gemini-3.1-pro` | Direct Google | always (KIE is the fallback) |
| `gemini-4-argon` | Direct Google — ONLY | always; it has no KIE lane, so without the key it fails as provider-unavailable |
| `gemini-4-carbon` | KIE | KIE fails |
| `gemini-4-neon` | KIE — ONLY | never; it has no direct lane, so `GEMINI_API_KEY` does not affect it and without `KIE_API_KEY` it fails as provider-unavailable |
| `gemini-4-hydrogen` | KIE | KIE fails |
| **video-analysis (any tier)** | **Direct Google — ONLY** | **always; there is no fallback** |

> **`GEMINI_API_KEY` is REQUIRED if you use video-analysis.** That node is
> pinned to the direct lane with no KIE fallback, so without the key every
> analysis job fails with
> `... is pinned to the direct lane but GEMINI_API_KEY is not set`.
> Set the key **before** deploying a build that includes this behaviour.

For everything else the key is optional: leave it unset and the remaining
Gemini models are served through KIE exactly as before.

Video-analysis is direct-only on purpose. KIE reaches Gemini by smuggling
media URLs through an `image_url` field rather than sending real media parts,
and its `response_format` silently drops record-shaped schema fields. A
fallback would therefore not degrade gracefully — it would return
differently-grounded analysis with no signal that anything changed. A hard
error is the honest outcome.

**When a provider account itself runs dry.** If a direct lane's account
refuses a call because its balance or quota is gone, or because its key was
refused (Anthropic "credit balance is too low", OpenAI `insufficient_quota`,
a depleted Gemini prepayment, any 401/402/403), the call is retried **once** on
KIE, which serves the same registry model. This holds even for a call that is
pinned to the direct lane. The exception is a request that carries video or
audio, which KIE cannot carry. The user's charge does not change: it is the
node's own price, reserved before any lane runs. If KIE cannot take the call,
or fails too, the job fails with "The generation service is temporarily out of
capacity on our side — your credits were not charged…" and its credits are
refunded. On a self-hosted install with no credits, the message instead points
at Install health → Provider keys. The vendor's raw reply never reaches the
user: it goes to the job's operator-only error detail and to a greppable
`[ALERT] LLM provider …` log line, emitted at most once a minute per provider.
Grep for that line (or alert on it) so you learn about a drained account
before your users do.

Two things to know before changing a model's lane:

- **Cost.** The two lanes bill the same model at materially different per-token
  rates, so moving a model to the direct lane changes what it costs to run.
  The high-volume defaults (`llm-chat`, `prompt-helper`, `qa-check`,
  `generate-script`, `translate`) all sit on `gemini-3.6-flash`, which is why
  that model stays KIE-first. The rate tables for both lanes live in
  `backend/src/lib/pricing/llm-cost.ts`, and provider cost is recorded against
  whichever lane actually served the call. Check the current published rates
  for your own keys before switching a high-volume model over.
- **Media.** The direct Google API cannot fetch arbitrary URLs. Image, video,
  and audio references are downloaded and re-sent as inline bytes (small) or
  uploaded through the Gemini Files API (large, 48-hour retention). This is
  automatic, but it means the direct lane does real I/O the KIE lane did not.

To move a model between lanes, set or remove `preferDirect` on its registry
entry — no client code changes.

**Running on arm64?** The image ships a distinct arm64 build of the same
pinned ffmpeg source (the same release). Rendered-output parity between the amd64 and arm64
builds is verified against the same characterization baseline (54/54
operations within tolerance as of the current pin); re-verify after any
ffmpeg pin bump with
`CHARACTERIZE_ARCH=arm64 backend/scripts/characterize-in-image.sh check`.

**Finding the cause of an ffmpeg render failure.** Search the video worker logs
for the job ID and `ffmpeg failure`. The line records the exit code or signal,
up to 15 distinct diagnostic lines, and recent output, within 4,096 characters.
An earlier decoder or encoder error can explain a generic ending such as
`Conversion failed!`. Worker diagnostics can include local paths. The
owner-readable job detail keeps only their basenames. Both diagnostic forms
redact credentials and filter arguments before shortening the output.

**Docker build fails downloading or checksum-verifying the ffmpeg
tarball.** ffmpeg is deliberately pinned in the Dockerfile to an exact
static build (`ARG FFMPEG_TARBALL_URL_*` + `ARG FFMPEG_TARBALL_SHA256_*`,
per architecture): rendered audio/video output differs between ffmpeg
versions (filter gain/behavior changes — the 5.1→8 jump alone changed a
convolution filter's gain semantics), so an unpinned install would let a
rebuild silently change what renders sound and look like. A download
failure or checksum mismatch fails the build loudly instead of silently
changing output. The pin is a release of
<https://github.com/nodaroai/ffmpeg-static/releases> (upstream ffmpeg plus one
scheduler fix, built from source there, with its corresponding source and licences
published beside it). Fix: pick a published release, update BOTH the URL and
SHA256 for BOTH architectures, and treat it as a real ffmpeg upgrade — verify rendered output afterwards rather than assuming parity.

The image carries the binary's licences: `/usr/local/share/doc/ffmpeg-static/`
holds `LICENSE`, `SOURCE` (every pinned revision), `LINK-TRACE.txt` and
`LICENSES/` (the licence text of each statically linked library). The ffmpeg
binary is GPL-3.0-or-later; its corresponding source is published as assets of
the same release.

**Film Director pipelines (Cloud) stall at "running" and never
resume.** A pipeline's orchestration job can be lost — a re-drive that
arrives while the previous drive is still active is deduped away by
BullMQ, or a restart lands between drives — leaving the row at
`status='running'` with no worker scheduled. A periodic reconciler can
re-drive these automatically. It is **off by default**; enable it with
`PIPELINE_RECONCILE_CRON_ENABLED=true` on the API service. The
reconciler only re-drives pipelines with no pending user action, so
manual-mode runs paused at an approval gate are left untouched. It also
re-drives a pipeline whose approval or rejection was saved but whose
next drive the queue refused (Redis answered an error): such a pipeline
stays "awaiting approval" with no gate open until the reconciler drives
it. Without the reconciler, that pipeline does not resume on its own.
A pipeline is restarted by the install that runs it: when two installs share
one database, each re-drives only the pipelines its own queue took last, by
the name in `RUNTIME_ENV` (see "Two installs, one database" above), so enable
the reconciler on each. An install whose environment has no name of its own
is called `local`. A pipeline started before the installs recorded their names
is re-driven only by the one named `production`; on any other install, the
next approval, rejection or retry of one of its steps starts it again.

**Recast interactive runs stop when the user closes the tab.** Recast's
interactive lane — buying each round of image candidates, waiting out a
gate's deadline, dispatching the render — historically ran in the
browser, so a paid run went nowhere once every tab was closed. A
server-side driver takes it over: a 5-second tick asks the recast plugin
which runs owe a step and makes one. It is **off by default**; enable it
with `RECAST_DRIVER_CRON_ENABLED=true` on the API service, and confirm
`[recast-driver] started` in the boot log.

Off by default deliberately: this cron spends users' credits with no
request from them, so enabling it is a per-environment decision rather
than a side effect of deploying. It also needs the recast plugin loaded —
on an edition without it the route 404s and the cron disables itself
after one logged warning.

**Scheduled competitor scans never run (Cloud).** A tracked brand's
weekly or daily scan is started by a one-minute tick that asks the
competitors plugin which brands are due. It is **off by default** for the
same reason as the recast driver (a scheduled scan spends the owner's
credits); enable it with `COMPETITOR_SCAN_CRON_ENABLED=true` on the API
service and confirm `[competitor-scans] started` in the boot log. Scans
started from the page ("Scan now") do not need it. When two environments
share one database (a staging and a production deployment), enable it on
**one** of them, the production one: either environment's tick claims every
user's due brands, so a staging tick would run production users' paid
scans on pre-release code.

**The Trend Radar never runs (Cloud).** The daily run that finds candidate
trends is started by a one-minute tick at the hour set in the admin page. It is **off by
default**: it reads other sites and spends the runner admin's searches.
Enable it with `TREND_RADAR_ENABLED=true` on the API service and confirm
`[trend-radar] started` in the boot log; "Run now" on the admin page does
not need it. With two environments on one database, enable it on **one**,
the production one. The run searches as the admin who last saved the
radar's settings (or pressed "Run now"), so save the settings once.
A deploy during the run does not end the day's reading: the run keeps a
heartbeat on the settings row, and when it stops for five minutes the
tick continues the run from the candidates it had not read yet (at most
five times a day; after that the run is closed and the admin page says
why). The run columns arrive with migration 883.

If you're still stuck, file an issue with the Docker logs at
<https://github.com/nodaroai/app.nodaro.ai/issues>.

## 10. MCP integration (optional)

The MCP (Model Context Protocol) server lets Claude.ai, Cursor, Cline,
Continue.dev, Goose, and any MCP-compatible client drive Nodaro tools on
a user's behalf via OAuth. It is gated behind `MCP_ENABLED` (default
`false`) and lives at the `mcp.nodaro.ai/mcp` subdomain.

**To enable on a hosted instance:**

1. **Add a custom subdomain** for `mcp.<your-domain>` pointing at the
   same backend service. On Railway:
   ```bash
   railway domain add mcp.your-domain.com --service backend
   ```
   Or in the Railway dashboard: Project → backend service → Settings →
   Domains → Add custom domain. Add the CNAME at your DNS provider (no
   Cloudflare proxy — proxies break long-lived SSE connections).

2. **Set env vars on the backend service.**
   ```
   MCP_ENABLED=true                              # required (default: false)
   MCP_PUBLIC_URL=https://mcp.your-domain.com    # the domain from step 1
   ```
   `MCP_PUBLIC_URL` is what the discovery endpoints advertise as the
   protected-resource identity (RFC 9728) and what upload links point at —
   without it your instance advertises the Nodaro Cloud MCP host. If you
   serve MCP from your main domain instead of a subdomain, set it to the
   same value as `PUBLIC_URL`.

   Optional overrides (safe defaults you typically don't need to change):
   ```
   MCP_DYNAMIC_REGISTRATION=allowlist            # default: "open" — any MCP client may register, and the
                                                 # consent screen is the gate (it was "allowlist" until
                                                 # 2026-12-03)
   MCP_DCR_ALLOWLIST=Claude,Cursor,YourCustomClient
                                                 # read in "allowlist" mode only. Unset, it admits every
                                                 # MCP client the app names (the table in
                                                 # packages/render-rules/src/mcp-client-products.ts)
                                                 # plus OpenAI, Gemini, Gemini CLI and MCP Inspector
   ```

3. **Verify discovery endpoints** are reachable:
   ```bash
   curl https://mcp.your-domain.com/.well-known/oauth-protected-resource
   curl https://your-domain.com/.well-known/oauth-authorization-server
   ```
   Both should return JSON with 200 status.

4. **Add the connector** in your MCP client. In Claude.ai: Settings →
   Connectors → Add custom connector → URL `https://mcp.your-domain.com/mcp`.

### MCP only through your own client

A deployment that serves a closed community can make its MCP endpoint
reachable **only through the client or clients it set up itself** — for
example its own chat application — signed in through its own sign-in, with a
consent click per person. It is one environment variable, which every edition
reads:

```
MCP_ALLOWED_CLIENT_IDS=app_0123456789abcdef0123456789abcdef
```

A comma-separated list of developer-app `client_id`s. Unset or blank: no list,
and every other MCP setting keeps its meaning. It is a list of ids, not names,
on purpose: a client chooses its own name (any client can call itself
"Claude"), but a `client_id` is minted by this deployment. Each entry must be a
developer app's id (`app_` and 32 lowercase hex characters); anything else — an
empty entry, a stray character, a self-registered `ndr_dcr_…` id — **stops every
backend process at boot**, naming the entry's position. Changing the list takes
a restart, like any variable.

With a list set:

- **The MCP endpoint** (`/mcp`, or the path of [MCP by path](#mcp-by-path-no-dedicated-mcp-host))
  accepts only an access token issued to a listed client that is active and
  was created as a developer app. Every other credential the endpoint accepts
  otherwise — a token of any other client, a signed-in session, a personal API
  token — is refused with `403 mcp_client_not_allowed` ("This deployment
  accepts MCP connections only from the clients it has set up."), which names
  no client and nothing of the list. A request with no token still gets the
  usual 401 challenge, so clients can discover the sign-in. The check runs on
  every call and nothing is cached: once a client leaves the list (after the
  restart), its tokens stop working on the MCP endpoint at their next call, not
  when they expire. If the client cannot be looked up, the call is refused
  (`503 mcp_client_check_failed`), never let through.
- **The sign-in** refuses any other client that asks for MCP **before the
  consent screen**, so nobody is asked to approve a client that cannot be
  used. A client asks for MCP when it registered itself as an MCP client, or
  when its `resource` parameter (RFC 8707) names an MCP endpoint (a path of
  `/mcp`, or the MCP path, on any host); a `resource` that cannot be read
  counts as asking. The person is sent straight back to the client with
  `error=unauthorized_client`; the consent page, consent itself and the token
  exchange refuse the same clients, so a code issued earlier gets no token
  either. A developer app that is not listed and does not ask for MCP signs in
  for the REST API as before — its token is still refused on the MCP endpoint.
- **Dynamic client registration** (`POST /v1/oauth/register`) answers exactly
  as `MCP_DYNAMIC_REGISTRATION=off` does (`403 dcr_disabled`), whatever that
  variable says: a client that registers itself can never be listed, so
  registering could only make a client the sign-in then refuses.
  Community-instance registrations keep their own switch
  (`COMMUNITY_CONNECT_ENABLED`).
- **The in-app Workflow Copilot** is not an MCP client of the endpoint (it
  runs the same tools inside the server for a signed-in browser) and keeps
  working.

There is no refresh grant: access tokens are 90-day bearer tokens, and a new
one always goes through the sign-in above — or, for the one application you
name for it, through the [assertion exchange](#mcp-without-a-consent-click-the-assertion-exchange)
below.

**Setting up one client for your own chat application:**

1. On Business or Cloud, set the [surface profile](#surface-profile-nodaro_surface_profile)
   key `{"developerApps": {"manage": "admin"}}`, so only an administrator can
   create, change or delete developer apps — the clients that can sign people
   in are then the ones you set up. (Hiding the `apps` navigation entry as
   well keeps other people's published apps out of the listings.)
2. Signed in as an administrator, create the client: **Settings → Developer
   apps** (`/settings/developer-apps`), or `POST /v1/developer-apps` with your
   chat application's callback in `redirectUris` and the scopes it needs in
   `scopesRequested`. Copy the `client_id` and the client secret (shown once).
3. List the `client_id` in `MCP_ALLOWED_CLIENT_IDS` and restart the backend.
4. Turn self-registration off for clarity (`MCP_DYNAMIC_REGISTRATION=off`); with
   the list set it answers as `off` anyway.
5. Configure your chat application with the MCP address, the `client_id`, the
   secret (or PKCE) and its callback. Its users sign in through this
   deployment's sign-in and approve the app once on the consent screen.

What people see: in your chat application, the usual sign-in and one consent
screen naming your app. Any other MCP client — Claude.ai, Cursor, a client
someone registers — is sent back with `unauthorized_client` at its sign-in, or
gets `403 mcp_client_not_allowed` if it already holds a token. See
[MCP troubleshooting](./mcp/troubleshooting.md#listed-clients).

### MCP without a consent click: the assertion exchange

When your chat application is also the identity provider your people sign in
with ([external SSO](./sso.md), a `kind: "assertion"` provider), its **server**
can obtain an MCP token for any of them directly, with no consent screen: it
signs an assertion naming the person and exchanges it at
`POST /v1/oauth/token` (the RFC 7523 JWT-bearer grant; the request, the
assertion and every error are in
[OAuth flow](./oauth-flow.md#assertion-exchange)). It is **off** unless all
three of these are set, and then it is on only for the client you name:

1. **The MCP client list** (`MCP_ALLOWED_CLIENT_IDS`, above), listing the
   application's client — a developer app created as a confidential client
   (it has a secret; the exchange takes no PKCE-only client).
2. **The exchange client** — `MCP_ASSERTION_EXCHANGE_CLIENT_IDS`, the
   application's `client_id`. Every entry must also be on the MCP list, or
   every backend process stops at boot. A second listed client does not get
   the exchange unless you name it here too.
3. **An exchange audience on the provider** — `exchangeAudience` on the
   provider's entry in `EXTERNAL_SSO_PROVIDERS`, a value of its own that the
   application puts in the `aud` of its exchange assertions
   ([field reference](./sso.md#fields)). It must differ from the provider's
   sign-in `audience` (the boot stops otherwise), and only one provider may
   set it. A sign-in assertion passes through a browser's address bar, so it
   must never be exchangeable for a token; the exchange refuses an assertion
   whose `aud` names the sign-in audience, and the sign-in refuses one whose
   `aud` names the exchange audience — also when `aud` lists both.

With named clients and no provider that sets `exchangeAudience`, the boot
stops. A provider with an `exchangeAudience` and no named client is simply off
(convenient for turning the exchange off by clearing one variable).

```
MCP_ALLOWED_CLIENT_IDS=app_0123456789abcdef0123456789abcdef
MCP_ASSERTION_EXCHANGE_CLIENT_IDS=app_0123456789abcdef0123456789abcdef
MCP_ASSERTION_EXCHANGE_TOKEN_TTL_SECONDS=3600   # optional: 300–86400, default one hour
EXTERNAL_SSO_PROVIDERS=@/etc/nodaro/sso-providers.json
# in that file, the provider's entry gains:  "exchangeAudience": "nodaro-mcp-exchange"
```

Where it is off — anything above missing, or a client other than the one
named — `POST /v1/oauth/token` answers this grant exactly as it answers any
grant type it does not know, and the authorization-server metadata does not
list it. Where it is on, `grant_types_supported` also names
`urn:ietf:params:oauth:grant-type:jwt-bearer`.

**What the exchange does, the same way the sign-in does.** The assertion is
checked by the sign-in's own verifier (HS256 with the provider's secret, the
exchange audience, expiry, `maxLifetimeSeconds`, a `jti`), each `jti` is
accepted once across the sign-in and the exchange together, and the person is
resolved by the sign-in's own
[account-linking rules](./sso.md#account-linking-rules) — the billing-account
rule and the operator-address rule included. A person who has no account yet
gets one, exactly as on their first sign-in: when the provider asserts a
verified email, an account is created for that address and linked to the
provider. Until they open the app in a browser it has never had a session, so
nothing the browser does on a first visit has happened for it yet — on Cloud
without a `billing.payerAccount`, that includes claiming the free sign-up
credits, so such an account has none until its first visit (a deployment
with a `billing.payerAccount` grants nobody sign-up credits, so nothing differs
there).

**The token.** An ordinary app token for that person and the application's
client, with the scopes it asks for — never wider than the client's
`scopesRequested`, and never the editor scopes (`editor:read`,
`editor:write`), which only the person's own consent grants
([consent-only scopes](oauth-flow.md#consent-only-scopes)) — recorded as obtained by the exchange (the person's
**Settings → Connected apps** shows the app as "Connected through your
sign-in"). It lives `MCP_ASSERTION_EXCHANGE_TOKEN_TTL_SECONDS`: an hour by
default, never the 90 days of a consent token; there is no refresh token, the
application exchanges again. The MCP endpoint admits it like any listed
client's token, and stops it at the next call once the client leaves the MCP
list. If the person revokes the app in Connected apps, its tokens stop at once
and the exchange refuses to issue a new one for them; only their own consent
(the ordinary sign-in flow for the same client) reconnects it.

**Limits and logs.** 300 exchanges a minute per network (every request naming
the exchange client, counted before its secret is checked) and 300 per client
(counted once its secret checks out, so nobody can use up your application's
allowance by naming its client id); over either, `429` with `Retry-After`. The exchange needs Redis: when it cannot reach it, it
refuses (`503`), unlike the browser sign-in. One log line per exchange names
the client and the outcome (and the person when a token was issued) — never
the assertion, a token or a secret.

**What it means for your security — read before turning it on.** With the
exchange on, your application obtains a token for **any person your provider
asserts**, with no click from that person. So:

- **The provider's `secret` and the client's secret are both keys to every
  account** on the deployment that the provider can sign in. Whoever holds
  both can act as anyone, through MCP, without them knowing. Keep both on your
  application's server only, never in a browser or a mobile app, and rotate
  them if either may have leaked (the client secret from **Settings →
  Developer apps**, the provider secret in `EXTERNAL_SSO_PROVIDERS` with a
  restart).
- **The provider's secret already signs people in** through the browser; the
  exchange adds a second door with the same key, one that hands out MCP
  tokens instead of a browser session. The two audiences keep an assertion
  meant for one door from opening the other, not a stolen secret from opening
  both.
- **That includes the billing account.** If your provider can sign in the
  deployment's `billing.payerAccount` (it is matched by its linked subject, as
  at every sign-in), the two secrets reach it through MCP too.
- **The people never see a consent screen.** Tell them what your application
  does with their account; the Connected apps page is the one place they see
  it, and revoking there is the one way they can stop it on their own.
- **Short tokens limit a leak, not the exchange.** A leaked token works until
  it expires (an hour by default); a leaked pair of secrets works until you
  rotate one.

### MCP by path (no dedicated MCP host)

**Business and Cloud editions only** (it is a [surface profile](#surface-profile-nodaro_surface_profile)
key, which Community ignores). A deployment that has no hostname to spare for
`mcp.<your-domain>` — or whose network allows only its own listed hosts — can
serve the same MCP endpoint under a path on the hosts it already has:

```json
{ "mcp": { "byPath": true } }
```

The endpoint then answers at `https://<host>/v1/mcp` (or the `mcp.path` you
set) on each host the deployment **declares as its own**: `PUBLIC_URL` and
every `CORS_ORIGIN` entry. It needs `MCP_ENABLED=true` and `PUBLIC_URL` set to
the deployment's own http(s) address; without `PUBLIC_URL` the server logs a
warning and keeps MCP on `/mcp`. Clients connect to the path address; nothing
else needs configuring. The bundled proxy already forwards `/v1/*` and
`/.well-known/oauth-*` to the backend, so no proxy change is needed, and no
`MCP_PUBLIC_URL` either.

Every address the MCP lane states follows the declared host the client
connected through, with that declaration's scheme and port:

- the endpoint's 401 challenge:
  `Bearer realm="<host>", resource="https://<host>/v1/mcp", resource_metadata="https://<host>/.well-known/oauth-protected-resource/v1/mcp"`;
- the protected-resource document, at
  `/.well-known/oauth-protected-resource/v1/mcp` and at
  `/.well-known/oauth-protected-resource`: `resource` is
  `https://<host>/v1/mcp` and `authorization_servers` is `["https://<host>"]`;
- the authorization-server document, at
  `/.well-known/oauth-authorization-server` and
  `/.well-known/oauth-authorization-server/v1/mcp`: the issuer is
  `https://<host>`, and the authorization, token, registration and revocation
  endpoints are under it;
- the consent redirect (`GET /v1/oauth/authorize` → `https://<host>/oauth/authorize`),
  so people sign in on the site they are on;
- the links the MCP tools hand out: upload links, the upload widget's
  allowed connection, editor, gallery and archive links, picker pictures.
  When the app's pages have [their own host](#moving-the-apps-pages-to-their-own-host),
  editor and gallery links stay on it.

A request on any other host — one the deployment did not declare, a declared
name on another port, a malformed `Host` — gets the primary addresses, on
`PUBLIC_URL`'s origin. `X-Forwarded-Host` is read the way the rest of the
server reads it (it wins over `Host`), and the same rule applies to it: only a
declared host is ever stated. Because those documents differ by host, they
are sent `Cache-Control: private` with `Vary: Host, X-Forwarded-Host`, so no
shared cache can serve one host's addresses on another.

Things to know:

- **Every `CORS_ORIGIN` entry counts as one of this install's own hosts** while
  the mode is on. List only origins this deployment serves. The two
  `localhost` development origins the API always allows are not declared hosts.
- **One sign-in works on every host.** An access token is not tied to the host
  it was issued through, exactly as before: a client signed in through one of
  the deployment's hosts may use the same token on another.
- **The path replaces `/mcp`.** `/mcp` and its `/.well-known/…/mcp` documents
  are not served while the mode is on: they could only name a dedicated MCP
  host, which such a deployment does not have. A client set up with an
  earlier `/mcp` address reconnects at the path. The root `/.well-known`
  documents describe the path endpoint of the host asked.
- Off (the default), every MCP answer on every host is exactly what it was
  before the key existed.

### Experimental: building the MCP tools once

`MCP_TOOLS_BUILT_ONCE=true` changes how the MCP endpoint prepares a request,
not what it answers. Off (the default), every request builds the whole set of
tools, with their schemas and descriptions, for itself, and holds it until it
has answered. On, the tools are built once for each kind of request and kept.
A kind of request is: the scopes its token grants, whether the client sends the
headers that identify its conversation, the address it came in on, and what
the deployment offers that caller. At most twelve such sets are kept for each
server that serves the endpoint, the least recently used dropped first; the
backend's API process serves it from one server, so that is twelve per API
process. Each request still gets a server and a session of its own, which run
those tools for that caller alone. A change that alters what the tools look
like while the backend runs (an Availability change in the admin panel, a
model switched off, for example) makes the next request build a fresh set.
The answers are the same either way; what changes is the memory and time a
request costs. The setting is read at boot: restart or redeploy after changing
it, and set it back to `false` to return to building the tools for every
request.

While it is on, the API logs a `[mcp-built-once] shared builds` line whenever
a set is built or fails, and at most every ten minutes otherwise, counting the
requests served from a kept set, the sets built, the failures, the requests
that got a set of their own, the sets dropped and the kinds of request seen.
A set whose build fails is never shared: its kind of request goes back to
building per request until the API restarts. The failure is logged once as a
warning (`[mcp-built-once] a shared build failed…`) and filed once to the admin
panel's App Reports (kind `mcp-shared-build-failed`).

Before turning it on, a staging deployment can check that both ways answer
alike with its own plugins loaded. In a shell on the staging container (for
example over `railway ssh`):

```sh
cd /app/backend && MCP_COMPARE_STAGING_HOST=<PUBLIC_URL's host> node dist/scripts/compare-mcp-built-once.js
```

For every grant the connected clients hold (and the empty grant of a browser
or API token), it builds the MCP server both ways in-process and compares the
handshake and the tool, resource and resource-template listings. It calls no
tool and changes no data, and works with the setting on or off. It exits 0
when every grant answered the same, 1 on a difference (naming the grant and
the first differing tool), and 2 when it refused or could not run.
`MCP_COMPARE_ADMIN_USER_ID=<an admin's user id>` also compares an admin's view.
It refuses to run unless `MCP_COMPARE_STAGING_HOST` names the host of this
deployment's `PUBLIC_URL`, and it always refuses on a production host or a
local address, whatever is set. From a checkout whose `.env` is the staging
deployment's, the same check runs from `backend/` as
`npx tsx src/scripts/compare-mcp-built-once.ts`.

For anyone writing an MCP tool: with this setting on, a tool's session answers
the caller of the request the code is running for, which is found from where
the code runs. A tool may read its session anywhere in its handler, but never
inside a callback that runs later for whoever triggers it: an event listener,
a callback kept in a list, map or set, a subscription, or an interval. Such a
callback runs where whatever fired it runs, so with the tools shared it would
read the caller who fired it rather than the one who set it up. Read the value
before setting up the callback and pass it in; a test in the MCP code fails on
the common forms of this mistake.

The MCP server is fully shipped with 123+ tools across ~20 tool files,
covering all generation verbs (image, video, audio, character, location,
object), gallery, workflows, apps, saved components, characters, locations,
objects, pipelines, models, and more. Authentication is via OAuth
(Dynamic Client Registration for supported clients).

## 11. Cloud-connect for self-hosted instances

Two sides, two variables — see
[Connect your instance to Nodaro Cloud](./community-cloud-connect.md) for
the flow itself.

| Where | Variable | Meaning |
|---|---|---|
| Your instance (community / business, or a self-hosted copy of a dedicated deployment) | `NODARO_CLOUD_URL` | The cloud host this instance relays to — where the **Connect nodaro.ai** button registers, **and** where every call made with `NODARO_API_KEY` goes (relayed generations, uploads, the LLM proxy). Default `https://app.nodaro.ai`. A self-hosted copy of a dedicated deployment points it at that deployment's own hosted instance; set `https://next.app.nodaro.ai` for a staging soak. Read at boot. |
| Your instance (community / business, or a self-hosted copy of a dedicated deployment) | `NODARO_API_KEY` | nodaro.ai as a provider like KIE or Replicate: a personal API token (`ndr_…`) minted on the host named by `NODARO_CLOUD_URL` under **Settings → API**, billed to that account. The key alone arms the relay — no cloud-side flag and no OAuth registration are needed. What it is: a credential with **no scope, no spend cap and no expiry** (at most 10 per account; revoke it by deleting or deactivating it on the same page). What it cannot do: money routes are session-only — a key can spend, never allocate allowances, buy credits or administer (`payer_balance_jwt_only`). On a deployment that names a `billing.payerAccount`, **only the billing account may create one** (`403 api_tokens_payer_only`), and the Settings card is hidden for everyone — the billing account opens `/settings/api` directly. Alternative to the OAuth connect flow — both light the same **nodaro.ai** tile on `/setup`; if both exist the OAuth connection is used (it carries per-instance spend caps and Connected Instances visibility, and needs `COMMUNITY_CONNECT_ENABLED` on the cloud side). |
| The cloud (a `cloud`-edition deployment) | `COMMUNITY_CONNECT_ENABLED` | Master switch for accepting self-hosted registrations (`software_id: nodaro-community` at `/v1/oauth/register`) and for the account's **Connected Instances** page. Default `false`. Enabled on `app.nodaro.ai` since 2026-08-16. Requires migration 312 (`developer_apps.kind = community_instance`). Read at boot — redeploy after changing. |

When the cloud has it off, the instance's `POST /v1/nodaro-connect/start`
answers `503 cloud_connect_unavailable` and the setup screen says so in
place, pointing at your own provider keys instead.

## 12. Provider keys: paste on /setup, or set in the environment

Self-host editions take provider keys two ways, and both are live at once:

| Way | Where it lives | Takes effect | Who may change it |
|---|---|---|---|
| **Paste in the app** — `/setup` → Install health (setup time, pre-login) or **Integrations → Model providers** (in the app); both use `PUT /v1/setup/provider-keys/:id` | `provider_credentials` table, AES-256-GCM with the instance key; never returned by any route | Immediately in the API process. The worker re-reads the store on a poll (~30 s) — and a Run that lands before the poll is not refused: a route that finds no provider re-reads once and re-routes (the router self-heal), so "paste, then Run" works. No restart. | Community: any signed-in user (single operator by design). Business: admins. Always a first-party session — never an API/app token. |
| **Environment** (`KIE_API_KEY`, `REPLICATE_API_TOKEN`, …) | `.env` / the platform's variables | On start | Whoever manages the deployment |

**Precedence: environment wins.** A key set in the environment is read-only
on the screen — the tile shows `set (env)` and names the variable to remove.
Pasted keys fill in only where the environment is empty.

The full list of provider keys is `PROVIDER_KEY_IDS` in
`backend/src/lib/provider-keys-runtime.ts` (nodaro.ai, KIE.ai, Replicate,
Anthropic, Google Gemini, ElevenLabs, fal.ai, HeyGen, Beeble, Apify) — the
tiles, the `.env` template and `GET /v1/setup/status` all derive from it.
Provider code reads keys per call, so a change is picked up everywhere;
`tools/check-provider-key-captures.mjs` (CI) fails on a construction-time
capture that would freeze a key.

Requires the instance encryption key (section 8). Without one, tiles report
`missing` and `/setup` shows a red **Encryption** card with the fix.

### 12a. Sending provider traffic through your own proxy

Two providers let you move the *host*, not just the key:

| Variable | Default | Moves |
|---|---|---|
| `KIE_API_BASE_URL` | `https://api.kie.ai` | Every KIE call — media generation **and** the KIE-fronted LLM lanes |
| `ELEVENLABS_BASE_URL` | `https://api.elevenlabs.io` | Every ElevenLabs call — TTS, STT, voices, cloning, dubbing, forced alignment |

Leave both unset and nothing changes: the defaults are the vendors' own
hosts, so an install that never touches these makes byte-identical requests
to the ones it made before the variables existed.

Set one and Nodaro talks to your host instead. The usual reasons are key
custody (the real vendor key lives on the proxy, never in the app's
environment), audit logging of every outbound generation, and regional
routing. Your proxy is expected to be transparent — same paths, same
request and response bodies — because Nodaro only substitutes the origin.
Trailing slashes are stripped, so `https://proxy.example.com/kie/` and
`https://proxy.example.com/kie` behave identically.

**`KIE_API_BASE_URL` also reroutes LLM traffic.** This is the part that
surprises people. KIE is not only a media provider here — the Claude and
Gemini lanes that power prompt enhancement, script generation, the workflow
copilot and the pipeline stages are served over the same host. Overriding it
therefore sends those through your proxy too, which is usually what you want
(one audit point for everything) but means the proxy must handle more than
the media API: it needs `/api/v1/...` (task creation and polling — this also covers the
`/api/v1/chat/credit` balance probe), `/claude/v1/messages`,
`/<family>/v1/chat/completions`, `/<family>/v1/responses`, and
`/client/v1/userRecord/...` (the per-task credit lookup behind the admin
credit audit). A proxy that forwards only the media paths will
leave every LLM-backed feature failing while image and video generation keep
working — a confusing state worth ruling out first.

Direct-lane keys are unaffected: set `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`
and those models leave KIE entirely, proxy or no proxy (see "Gemini
routing").

## Moving the app's pages to their own host

A deployment can answer on a second host name (the same service, its own
domain) for the app's pages, while the original host keeps the API, OAuth,
published apps, embeds and shared pages. `FLOW_UI_ORIGIN` names that host, with
`PUBLIC_URL` the kept host's https origin. It works in two steps:

```
# The pages' own host: every host keeps serving every page.
FLOW_UI_ORIGIN=https://flow.example.com

# The move: the hosts listed here send the app's pages to it.
LEGACY_UI_HOSTS=app.example.com
```

With `FLOW_UI_ORIGIN` alone, the pages have their own host but nothing moves:

- Every host keeps serving every page. Nothing redirects, and the links the
  server writes, the addresses people are handed and the API calls pages make
  are what they were.
- A browser's saved settings are carried over once, on the first visit to the
  new host (see below).
- A social account connected from either host reports its result to the page
  that started it: the connect pop-up ends on `PUBLIC_URL`, which posts the
  result to both origins (each delivered only to a page on that origin).
- Each page search engines may index names its one home with a canonical link
  (`Link: <…>; rel="canonical"`), on every host that serves it: `/`,
  `/gallery` and `/tutorials/*` name `FLOW_UI_ORIGIN`; `/login`, `/signup` and
  published apps (`/app/*`) name `PUBLIC_URL`. The link is the page's path on
  that origin, never its query. Only an address spelled exactly as listed gets
  one: a page as written, or a section (`/tutorials/`, `/app/`) followed by one
  slug of lowercase letters, digits and hyphens, read after decoding (`%65` is
  an `e`). Any other spelling (another letter case, `//`, a dot segment, any
  other character, a file, a deeper path) gets none. The pages are the `indexable` list in
  `frontend/src/route-homes.json`, the same list the proxy leaves indexable,
  and each page's home is where that file places it.
- The image's start log names the state: the new host, and that no host
  redirects to it. A misspelled `LEGACY_UI_HOSTS` shows there.

With `LEGACY_UI_HOSTS` too, the move is on:

- On a host named in `LEGACY_UI_HOSTS` (separated by commas or spaces, any
  letter case), a top-level `GET` or `HEAD` of a moved page answers one
  redirect to the same path and query on `FLOW_UI_ORIGIN`: `302` with
  `no-store` (the default), or `301` with a one-hour browser-only cache
  (`private, max-age=3600`) when `LEGACY_UI_REDIRECT_STATUS=301`.
- Only the pages listed as moved in `frontend/src/route-homes.json` move: an
  exact page with or without its trailing slash, a section with everything
  under it. Everything else stays where it was asked: the API, OAuth and
  sign-in, published apps, embeds, shared presentations, every file, unknown
  paths and the routes of other apps served on the host. Paths are matched as
  the proxy matches them: letter case ignored, `//` merged, `%2F` decoded.
  `npm run gen:route-homes` writes the proxy matcher from that list.
- A framed load (`Sec-Fetch-Dest` of `iframe`, `frame`, `embed` or `object`) is
  never redirected, so account pages framed by another product keep working.
- On the new host, a top-level visit to `/app/*`, `/embed/*` or `/present/*` is
  sent back to the origin of `PUBLIC_URL` (the kept host), so each public page
  has one home.
- Links the server writes to the app's pages (the editor, the gallery, billing,
  the archive) name the new host; the API, the OAuth issuer and every
  machine-facing address stay on `PUBLIC_URL`.
- Pages on the new host call the API same-origin: the same service answers
  under both names. On the new host and on the hosts in `LEGACY_UI_HOSTS`, the
  addresses people are handed name `PUBLIC_URL`, never the new host: published
  apps, embeds, shared presentations, webhook URLs and the API examples on the
  settings page. On any other host name they name that host, as before.
- The canonical links above stay as they are.

Both steps:

- `FLOW_PUBLIC_URL` is another name for `FLOW_UI_ORIGIN`: set either one and
  the other follows; set both, and they must name the same origin.
- `FLOW_UI_ORIGIN` and `PUBLIC_URL` are https origins; a trailing slash is
  allowed, nothing else (no path, port or spaces around the value). The server
  refuses to start, naming the setting, on anything that is neither step:
  `LEGACY_UI_HOSTS` without `FLOW_UI_ORIGIN` (or `FLOW_PUBLIC_URL`), a
  `LEGACY_UI_HOSTS` that names only the new host, an entry that is not a bare
  host name, a value that is not an https origin, the two names disagreeing,
  or a `PUBLIC_URL` that does not give the kept host's https origin. The
  image's start script runs the same check before it starts anything, so the
  proxy never serves a state the server refuses. Links the server writes
  follow the same rule: no link names the new host unless the move is on.
- The proxy reads every setting per request, so no value can stop it from
  starting; a value it cannot use leaves the site as it was. Changing one
  needs a restart, never a rebuild.
- A browser's saved settings (per origin) are carried over once, on the first
  visit to the new host, through `/storage-bridge.html` on the kept host: a
  page there only while the pages have their own host, which only the new
  host's origin may frame. Only settings the new host does not have yet are
  written, and never a sign-in session. The import counts as done only when
  the old host's storage could be read; otherwise the next visit asks again.
  Once done, a setting changed later on the kept host stays there. Without
  `FLOW_UI_ORIGIN`, that path answers as any unknown page does, exactly as on
  an install without the file. The two hosts must be on the same site
  (`app.example.com` and `flow.example.com`): browsers give a frame from
  another site storage of its own, so across sites the import finds nothing to
  carry.
- Other host names the service answers on are never affected.
- `/config.js` tells the page the hosts, read exactly as the proxy reads them
  (a trailing slash dropped, the host list split by the same rule):
  `flowUiOrigin` and `linkOrigin` when the pages have their own host, and
  `legacyUiHosts` too when the move is on. Otherwise none of them, and the
  start log says why. With the move on, the browser moves the same
  navigations the proxy would, from the same list and matching paths the same
  way, on the same hosts, never a framed page or a pop-up window. Should the
  two ever disagree, a tab that is sent to the same address twice within ten
  seconds stays where it is instead of going back and forth.

## Managed Supabase through the studio origin

For networks that filter every browser request by hostname, the studio can
proxy its managed Supabase project. Set `SUPABASE_MANAGED_PROXY=true`,
`FRONTEND_SUPABASE_URL=/supabase` and
`SUPABASE_PROXY_UPSTREAM=https://YOUR-PROJECT.supabase.co` together. The proxy
upstream must be an origin without a path. Keep `SUPABASE_URL` set to the
managed project's HTTPS URL; backend connections continue to use it directly.
The separate upstream variable also keeps bundled deployments' path-bearing
`SUPABASE_URL` out of Caddy's upstream parser when this feature is disabled.

The browser resolves `/supabase` against the page's origin. Caddy forwards
auth, REST, storage and realtime requests, including WebSocket upgrades, to
the configured project. Bearer tokens and API keys pass through unchanged;
the proxy supplies no privileged credential. Multiple studio domains can use
this configuration without another custom domain on Supabase.

Unset, the managed proxy is disabled and the bundled auth and REST routes
keep their existing behavior. To test the gateway locally with Caddy installed,
run `node --test tools/__tests__/managed-supabase-proxy.test.mjs`.

## Voice previews from the studio origin (`VOICE_PREVIEW_PROXY`)

The voice lists (`GET /v1/voices` and `GET /v1/voices/library`) give each
voice's `preview_url` as the speech provider's own storage address. On a
network that filters every browser request by hostname — a white-label
deployment that serves every product from one host — those addresses are
blocked, so no voice picker can play a preview. Set `VOICE_PREVIEW_PROXY=true`
and the lists give each preview as an address on your own host instead,
`/v1/voices/<voiceId>/preview?src=…&sig=…`, which the backend answers by
fetching the provider's file and streaming it.

- **The address is signed.** An `<audio src>` sends no bearer, so the
  signature is the credential: an HMAC, keyed from
  `INTERNAL_ORCHESTRATOR_SECRET`, over the voice id and the provider's file
  address. The route fetches only a file the lists gave, for the voice they
  gave it under, and answers `404` for anything else, before any fetch.
- **The voice lock applies.** Under a lock (`voice.allowedGenders` in the
  surface profile) the route refuses a voice the lock refuses — `400
  voice_not_available`, before any fetch — including an address handed out
  before the lock was set.
- **Capped and cached.** Only an `audio/*` file of at most 4 MB is served, the
  cap held while reading whatever length the provider states; each file is
  kept in memory for a day (32 MB in all), so the provider is asked once per
  file. Byte ranges are answered (`206`), which some media players need.
  Browsers keep a preview for a day (`Cache-Control: private`).
- **Internal calls are unchanged.** An MCP tool's read of the lists (its client
  is not a browser on your host) still gets the provider's addresses.
- **One origin.** The address is a path, so it plays only where the API answers
  on the same origin as the pages (the default single-container layout). Do not
  set this on a deployment whose API is on another host.
- **Saved voices.** A character or creature saved with a voice from these lists
  keeps the same-site address as its `voice.previewUrl`. It goes on playing
  while the switch stays on and `INTERNAL_ORCHESTRATOR_SECRET` is unchanged.

Only the exact value `true` enables it. Unset, both lists answer exactly as
before and `/v1/voices/<voiceId>/preview` answers `404`. Restart to apply. The
route is described in [api-integration.md](./api-integration.md#voices--clones).

## See also

- [Community Edition Quickstart](./community-edition-quickstart.md) —
  shorter, opinionated version of this guide
- [Architecture](./architecture.md) — how the pieces fit together
- [Edge modes](./edge-modes.md) — request flow, auth, edition gates
- [API Integration](./api-integration.md) — once you're up, talk to
  your instance from your own server

## The face detector's native runtime (`onnxruntime-node`)

The backend depends on `onnxruntime-node` (pinned at exactly `1.30.0`) for an
in-process face detector: YuNet, from OpenCV Zoo (MIT, © 2020 Shiqi Yu). The
model file lives in `backend/src/services/face-detect/model/` with its licence,
the unmodified upstream file and the script that made the shipped copy. The
module is imported lazily, so a process that never detects a face never loads
it. Nothing in the Community edition calls it, but it is on disk in every
image.

**Skip the GPU download.** On linux/x64, the package's `postinstall` downloads
the CUDA 12 and TensorRT libraries from NuGet unless it is told to skip them.
The detector only uses the CPU runtime bundled in the package, so every install
skips the download. The skip is the environment variable
`ONNXRUNTIME_NODE_INSTALL=skip`, and each place that installs dependencies sets
it:

- the Dockerfile sets `ENV ONNXRUNTIME_NODE_INSTALL=skip` in every stage that
  installs dependencies;
- the CI workflows that run `npm ci` set it in their top-level `env`;
- `backend/scripts/characterize-in-image.sh` exports it before its `npm ci`.

The repository has no `.npmrc` setting for it, so a development install on
linux/x64 must export the variable itself, before `npm install` or `npm ci`.
Put the line in your shell profile:

```bash
export ONNXRUNTIME_NODE_INSTALL=skip
```

macOS, Windows and linux/arm64 installs never download the GPU libraries, so
they don't need the variable. If you install the backend some other way (your
own Dockerfile, a different package manager), set the variable in that
environment too. Without it, an x64 install depends on nuget.org and pulls in
GPU libraries that are never loaded.

**Pruning other platforms.** One `onnxruntime-node` package carries the runtime
for every platform (about 300 MB unpacked). After `npm ci --omit=dev`, the
image's `prod-deps` stage deletes every `bin/napi-v6` directory except
`linux/<arch>`, where the arch comes from the build's `TARGETARCH` (or the base
image's own arch when `TARGETARCH` is unset). Only the linux runtime for that
architecture remains, about 44 MB on amd64. The build fails if the prune leaves
no runtime.

**Build-time smoke.** The same stage then loads the pinned model into an
onnxruntime session and runs one blank 960×544 frame
(`backend/scripts/face-detect-smoke.mjs`). A native-library or ABI mismatch with
the base image therefore fails the image build instead of the first job that
needs the detector. Only linux/amd64 is the measured platform; linux/arm64
(for example a local build on Apple silicon) runs, with no parity claim.

**Model integrity.** At load, the detector hashes the model file and refuses to
run when the sha256 is not the pinned one, or when the file or the native
module is missing. Those refusals are deterministic: the job fails once and is
not retried.

## CI build preparation

The CI workflow builds shared workspace packages once per run and compiles the
backend once for both cloud and community boot probes. Each consumer still
installs dependencies with `npm ci`; only compiled outputs are transferred.
The artifact receipt checks the commit, workflow run, lockfile, Node major,
operating system, architecture and archive checksum before extraction.

Preparation failures explicitly fail dependent required checks. Frontend and
backend tests may still skip when the diff gate confirms they are unrelated.
How the two suites test depends on the event:

- **Pull requests into `dev`** are to run only the test files the change can
  affect, without coverage. Shared global files (manifests, the lockfile, test
  configuration, the CI workflow) run everything. Until the repository
  variable `TEST_SELECT_ENFORCE` is set to `true`, they run in **shadow
  mode**: the full suite runs and decides the result, the job summary shows
  what the selection would have run, and a failing test file outside it is
  flagged as a selector miss (a warning annotation and a `shadow-frontend-<shard>` /
  `shadow-backend-<shard>` artifact per shard). Setting the variable is the whole switch.
- **Every commit on `dev`** runs the full suite without coverage, one run
  per commit. A failure is commented on the pull request that produced it.
  A failed test file is re-run once, alone, only to label it — failed again,
  or likely flaky; the run stays red either way, so a green `dev` run never
  rests on a masked failure.
- **Coverage** is measured once a night on `dev` by
  `.github/workflows/nightly-coverage.yml` (also runnable by hand). It is
  informational: no threshold gates a merge, and the run never turns red —
  failed tests, or a setup step that failed before any test ran, are noted
  in its job summary instead.
- **`dev` → `main` pull requests and the push to `main`** skip the test suites
  when the identical tree already passed the full suite on `dev` ("verified");
  otherwise they run everything. Either way the migration job still waits for
  both test jobs.

Cross-tree parity checks, real database migration proofs and both edition
probes retain their assertions on every run. Independent source guards run on
lightweight runners.

Build artifacts remain available for seven days. “Re-run failed jobs” reuses
successful preparation from the same workflow run. After artifact expiry,
choose “Re-run all jobs” to regenerate the outputs. Full reruns replace the
artifacts for that run; artifacts are never reused across workflow runs.

A private-repository runner pool can run CI's heavy Linux Node jobs (the test
shards, Prepare Shared Packages, Type Check, the backend build, the boot smoke
and the test de-dup harness) on runners labelled
`self-hosted,linux,x64,nodaro-ci`. Setting the repository
variable `CI_RAILWAY_PILOT_BRANCH` to a same-repository PR branch routes that
branch only; `CI_RAILWAY_ENABLED=true` routes trusted PRs and pushes to `main`
and `dev`. Public forks and mirrors stay hosted, and so do the short source guards and
fan-in checks (a pool hop queues longer than they run, and no repository secret
reaches the pool) and the jobs that need Docker (database and Redis services,
the ffmpeg characterization container), the `gh` CLI, a browser (the Remotion
render test), or production credentials. Clear both variables and rerun to
return every job to its hosted runner. Docker build contexts exclude local session state, reports
and test files; the full CI test and typecheck jobs continue to use the checkout.

The optional disposable Railway runner pool is documented in
[`tools/ci-runner/README.md`](../tools/ci-runner/README.md). Its controller holds
the administrative credentials; each runner receives only a single-use job
identity and exits after one job. Deploying the pool does not enable CI routing.
Railway runners restore npm downloads from the cache Prepare Shared Packages
maintains, without saving a second copy. Cache misses still use a clean `npm ci`.

## External customer wallets

Cloud deployments with a designated billing payer can use an [external shared wallet](external-wallet.md) for customer authorization, settlement and balance display.

Set the wallet's variables on the API and on every worker:

- `DEPLOYMENT_WALLET_URL`, `DEPLOYMENT_WALLET_TOKEN` and `DEPLOYMENT_WALLET_SSO_PROVIDER`: all three or none. The URL must use HTTPS.
- `DEPLOYMENT_WALLET_TIMEOUT_MS`: optional, 1000–30000, default 10000.
- `DEPLOYMENT_WALLET_ACTION_HOSTS`: optional. The hosts besides the wallet's own that a declined request's offer may link to (the wallet's `action_url`): a comma-separated list of `host` or `host:port`, matched exactly, with no scheme, path or wildcard; each host is an ASCII host name, an internationalized name in its punycode form (`xn--…`), or an IPv4 address. A link is compared by its host, including port: it must equal the wallet's own (`DEPLOYMENT_WALLET_URL`'s host, including port) or one entry, where `host` alone stands for the default port (`:443`) and a link on any other port needs its `host:port` entry. Unset or empty, only the wallet's own host, including port, is allowed. An entry that is not a host refuses activation. See [Reason and offer in a denial](external-wallet.md#reason-and-offer-in-a-denial).

### Video Remake shot lists

On deployments with the alternate route configured, set `CAST_SWAP_SHOT_LIST_WRITER=sol-heard`
to use Sol for new Remix shot lists. A silent request estimates one visual read.
When speech is requested, the audio read supplies the transcript and is the paid step.
If the audio service is unavailable, the visual read can take its place. The visual rewrite
after a paid audio read and any Opus recovery add no second shot-list charge.
