# API Integration

This guide is for developers building **server-to-server** automations that
talk to Nodaro on behalf of **their own** Nodaro account — cron jobs,
internal tools, scripts, CI pipelines, backend services. If instead you're
building a hosted product that authenticates **other users'** Nodaro
accounts, you want OAuth — see [OAuth Flow](./oauth-flow.md).

The mechanism here is **API tokens**: long-lived bearer tokens minted from
the Nodaro UI, scoped to your own account, optionally locked to specific
workflows. They are simpler than OAuth and require no consent screen.

## 1. API tokens vs OAuth

| You are… | Use | Token format |
|---|---|---|
| Scripting **your own** Nodaro account from your server | API token | `ndr_<64hex>` |
| Building a product that runs **other users'** workflows | OAuth | `ndr_app_<64hex>` |
| Self-hosting Community edition for personal use | Supabase JWT directly | `eyJ…` (JWT) |

Quick test: if your server only ever needs one set of credentials and there
is no consent screen involved, use an API token. If you need 500 customers
to each grant your app access to their own account, use OAuth.

API tokens are currently gated to **Business** and **Cloud** editions in
the Nodaro UI. If you're running **Community** edition for yourself, you
can call the same `/v1/*` endpoints using your Supabase user JWT
(`Authorization: Bearer <jwt>`) and skip the API-token layer entirely.

## 2. Creating an API token

1. Sign in to your Nodaro instance.
2. Go to **Settings → API**. On a deployment-payer instance (one where a
   single billing account funds every user) that card is not shown in
   Settings — open `/settings/api` directly by URL, signed in as the
   billing account.
3. Click **Create token**.
4. Fill in:
   - **Name** — a label for your records (e.g. `prod-scheduler`).
   - **Rate limit** — requests per minute, default `30`, max `120`.

   A token made here can run any workflow you own. To limit one to
   specific workflows, see
   [Tokens limited to some workflows](#tokens-limited-to-some-workflows).
5. Save. The full token is shown **once**. It will look like:

   ```
   ndr_<64 hex characters>
   ```

   Copy it into your secret store immediately. Nodaro only stores a
   SHA-256 hash, so if you lose it you must mint a new one.

You can have up to **10 tokens** per account, active or not — a
deactivated token still counts; delete it to free the slot. The eleventh
create is refused with `400 limit_reached`. Edit name, workflow scope,
rate limit, or active flag at any time. Deleting a token revokes it
instantly.

A personal token never expires and carries no spend cap: it lives until
you deactivate or delete it, and it is not re-checked against your
sign-in provider — a token minted before an account was removed from the
identity provider keeps working until it is revoked. Treat it as a
permanent credential and store it accordingly.

**On a deployment-payer instance** — where one billing account funds
every user — only the billing account can create a token
(`403 api_tokens_payer_only` for anyone else), every call the token makes
debits the deployment's pool, and the token can never administer that
pool: balance reads made as the billing account answer
`403 payer_balance_jwt_only` ([§3](#3-public-api-endpoints)) and the
billing account's own routes (`/v1/deployment-billing/*`) answer
`403 payer_required` — those need the billing account's browser session.

Backend reference: `POST /v1/api-tokens` (JWT-authenticated, body
`{ name, workflowIds[], rateLimit }`). See `backend/src/routes/api-tokens.ts`.

<a id="tokens-limited-to-some-workflows"></a>**Tokens limited to some
workflows.** Send `workflowIds` (up to 50 workflows of your personal space)
when you create a token with `POST /v1/api-tokens`, or later with
`PATCH /v1/api-tokens/:id`, from a signed-in session. An edit applies within
a minute at most. Such a token is for running those workflows. It
can run them, read them and their inputs, and follow their runs, and nothing
else:

- `GET /v1/api/workflows`, `GET /v1/workflows` and
  `GET /v1/projects/:projectId/workflows` list only those workflows, and
  `GET /v1/executions` lists only their runs.
- `GET /v1/api/schema`, `POST /v1/api/run`, `GET /v1/workflows/:id`,
  `GET /v1/workflows/:id/interface`, `POST /v1/workflows/:id/run`,
  `POST /v1/workflows/:id/render-final/estimate` and
  `GET /v1/workflows/:id/executions` answer for those workflows only.
- `GET /v1/api/status/:execId`, `GET /v1/api/result/:execId` and
  `GET /v1/workflow-executions/:id` (with `/stream` and `/cancel`) answer for
  runs of those workflows only. A run that is not yours answers `404`.
- Routes that need no sign-in at all (the public gallery, the model and node
  catalogs) answer as they would without a token.

Every other request answers `403 forbidden` ("This API key is limited to
specific workflows, and this request is outside them. Use a key without a
workflow limit for anything else."). That covers another workflow or its runs,
editing or deleting a workflow, the direct generation routes, uploads, jobs,
published apps, MCP, and use as a relay credential (below). It is refused
before anything runs, so nothing is reserved or billed. A token with no
`workflowIds` is the account's full-access token.

**Using a token to run a self-hosted or local instance on a hosted one.**
A personal token (one without a workflow limit) is also the simplest relay credential: on the
self-hosted instance set `NODARO_CLOUD_URL` to the hosted instance and
`NODARO_API_KEY` to the token, and every generation runs on the hosted
engine and is billed to the token's account. No OAuth connection is
needed for this path. On a deployment-payer instance the billing account
is the one that creates that token. Details in
[Connect your instance to Nodaro Cloud](./community-cloud-connect.md#or-an-api-key-like-any-other-provider).

## 3. Public API endpoints

Personal API tokens (`Authorization: Bearer ndr_…`) authenticate every
authenticated route in the backend, including the published-app endpoints
under `/v1/app/:slug/*` (see the [Embed App Guide](./embed-app-guide.md))
and the per-feature routes (jobs, workflows, projects, etc.). A token limited
to some workflows reaches only the routes listed under
[Tokens limited to some workflows](#tokens-limited-to-some-workflows).

A few surfaces are deliberately app-only and reject API tokens and OAuth
app tokens with `403 in_app_only` — currently the
[Workflow Copilot](./features/workflow-copilot.md) (`/v1/copilot/*`),
the admin panel's message-a-user send, and the stored HTTP credentials
behind Webhook Output (`/v1/http-credentials`, below). They exist for the
Nodaro web app's own session, not as an integration surface. To build
workflows programmatically, use MCP or the SDK.

**OAuth scopes for the app-management routes.** With an OAuth app token,
`POST /v1/apps/publish`, `PATCH` / `DELETE /v1/apps/:appId`,
`POST /v1/apps/:appId/restore` and `POST /v1/apps/favorite` need
`workflows:write`; `GET /v1/apps/mine`, `GET /v1/apps/by-workflow/:workflowId`,
`GET /v1/apps/favorites` and `GET /v1/apps/browse?favoritesOnly=true` need
`workflows:read` or `apps:read`;
`GET /v1/apps/:appId/analytics` (and `/analytics/runs`) and
`GET /v1/apps/:appId/earnings` need `workflows:read`; so do `GET /v1/user/earnings`
and `GET /v1/user/monetization-defaults`, while `PUT /v1/user/monetization-defaults`
needs `workflows:write`. A token without the scope
gets `403 insufficient_scope` with `missingScope`. The public catalog
(`GET /v1/apps/browse`, `GET /v1/apps/by-slug/:slug/latest-version`) needs no
scope. Session tokens and personal API tokens are not scope-checked. See
[OAuth scope vocabulary](./oauth-flow.md#4-scope-vocabulary).

**On a deployment that does not allow public work** (`outputs.allowPublic: false`,
see [Deployment](./deployment.md)), the marketplaces list nothing:
`GET /v1/apps/browse` (apps and components, `favoritesOnly=true` included) and
`GET /v1/templates/browse` (its Favorites view included) answer
`{ data: [], nextCursor: null }`. A template someone else listed on the
marketplace is also not found by its page (`GET /v1/templates/:slug`) or its
clone (`POST /v1/templates/:slug/clone`): `404 not_found`. Its creator reads
and clones it as before, an admin still previews its page, and a template in
the tutorial channel (`GET /v1/tutorials`, which an administrator curates) is
read and cloned by anyone as before. Your own apps and templates stay listed by
`GET /v1/apps/mine` and `GET /v1/templates/mine`.

**On a deployment that hides its Apps page** (the surface profile's `nav.hide`
names `apps`), the app marketplace lists no apps: `GET /v1/apps/browse` answers
`{ data: [], nextCursor: null }` unless it asks for components only
(`publishType=component`), favorites included. Your own apps stay listed by
`GET /v1/apps/mine`, and an app you have the link to is read and run as before.

**Developer apps** (`/v1/developer-apps`): on a deployment that lets only its
administrators manage them (`developerApps.manage: "admin"`), `POST`, `PATCH`,
`DELETE` and `POST …/rotate-secret` from anyone else answer
`403 { "error": { "code": "developer_apps_admin_only", … } }`; listing and
reading your own apps work as before.

There, a published app is also its creator's alone:

- `GET /v1/app/:slug` answers everyone but the app's signed-in creator (and an
  admin's preview) with the `404 not_found` "App not found" of an app that does
  not exist. The creator's answer is sent `Cache-Control: private, no-store` with
  `Vary: Authorization`; with public work allowed the headers are unchanged.
- `GET /og/app/:slug` gives everyone but the signed-in creator the card of an app
  that does not exist, and `GET /v1/embed/:slug` the missing app's `404`.
- `POST /v1/app/:slug/run`, `POST /v1/app/:slug/runs`, and `/restore`, `/resume`
  (the Retry and its quote) and `/render-final` on a run answer someone else's
  app with the same `404 not_found`. Your own past runs of it stay readable
  (`GET /v1/app/:slug/runs`, `GET /v1/app/:slug/runs/:runId`).
- `POST /v1/component/execute` and `POST /v1/component/estimate-credits` run and
  price a component for its creator, and inside a full run of a workflow that
  holds the component node, whoever owns the component. Any other call (by its
  name, the editor's "Run this node" included) gets `404 not_found`
  "Component not found".

### HTTP credentials (Webhook Output)

A Webhook Output node can send with a stored credential — a header name and a
secret saved once under Integrations, referenced from the node by id
(`credentialId`). The secret never appears in workflow JSON, an export or a
template, and no response of these routes ever returns it.

| Method | Path | Purpose |
|---|---|---|
| `GET`    | `/v1/http-credentials` | List your credentials: `{ id, name, authKind, headerName, boundUrl, boundMatch, createdAt, updatedAt }` — never the secret. |
| `POST`   | `/v1/http-credentials` | Create: `{ name, headerName, secret, boundUrl?, boundMatch? }`. `headerName` is letters / digits / dashes and may not be a framing header (`Host`, `Content-Length`, `Cookie`, …); `secret` is single-line printable ASCII; `boundUrl` is an `https` address on a public host; `boundMatch` is `exact` (default) or `prefix`. |
| `PATCH`  | `/v1/http-credentials/:id` | Rename, rotate the secret, or set / move the lock. Clearing a lock is refused (`409 binding_required`) — delete and recreate instead. |
| `DELETE` | `/v1/http-credentials/:id` | Remove. Nodes that referenced it fail at their next send with a clear message; nothing is ever sent without the key. |

All four are browser-session only (`403 in_app_only` otherwise) and rate
limited per user; a missing instance encryption key answers
`503 encryption_key_missing`. Running a workflow that sends with a credential
works from every lane (editor, API token, MCP, schedule, published app), with
the rules the [Webhook Output](./nodes/output/webhook-output.md) page
describes: the credential is the workflow **owner's**, a plain (unlocked) one
travels only on a run the owner starts in person — a run from the editor, or a
schedule the owner set up in the editor — and a locked one only to its
address. A run started with an API token or an OAuth app token, by a webhook
trigger, by a schedule created through the API, or from a published app does
not count as the owner's own, even though it runs as the owner — for any of
those, lock the credential. Publishing an app or sharing a workflow for run answers
`409 credential_unbound` — with
`details: [{ nodeId, nodeLabel, credentialId, nodeUrl, kind, credentialName, urlMapped? }]`,
where `kind` is `plain` (no lock), `missing` (deleted or not the owner's) or
`mismatch` (locked, but the node's URL is not under the lock), and
`urlMapped: true` marks a node whose URL comes from another node at run time
(`nodeUrl` is empty then; lock the credential to the address it will send
to) — until every credential it sends with, including inside sub-workflows,
is locked to an address the node sends to.

One surface is app-only *conditionally*: on a deployment-payer instance —
where a single billing account funds every user — the credit-balance reads
(`GET /v1/credits/balance`, `GET /v1/user/credits`, `GET /v1/credits/check`)
answer `403 payer_balance_jwt_only` when the caller authenticates **as the
billing account itself** with an API token or an OAuth app token. That pool is
the operator's, readable only from that account's own browser session. Every
other identity, and every instance without a deployment payer, is unaffected.

The five legacy endpoints below are scoped specifically to running
workflows by ID with input overrides — they live under `/v1/api/` and
predate the published-app system. Most new integrations should prefer
`/v1/app/:slug/run` instead, but these remain supported.

**OAuth scopes for the app-run routes.** With an OAuth app token
(`ndr_app_…`), starting and changing app runs needs `workflows:execute`:
`POST /v1/app/:slug/run`, `POST /v1/app/:slug/runs`, `PATCH` / `DELETE
/v1/app/:slug/runs/:runId`, `POST /v1/app/:slug/runs/:runId/resume`,
`/render-final` and `/restore`, and `DELETE /v1/app/:slug/runs/:runId/permanent`.
Running a published component (`POST /v1/component/execute`) needs
`workflows:execute` too. Reading runs (`GET /v1/app/:slug/runs`,
`GET /v1/app/:slug/runs/:runId` and the archived runs at
`GET /v1/me/archived-runs`) needs `jobs:read`, `assets:read` or
`workflows:execute`, so an app that starts runs can always poll them. A token without the scope gets `403
insufficient_scope` with `missingScope`. `GET /v1/app/:slug` is public and needs
no scope. Session tokens and personal API tokens are not scope-checked. See
[OAuth scope vocabulary](./oauth-flow.md#4-scope-vocabulary).

`POST /v1/app/:slug/run` takes the app's exposed fields as flat `inputs`, plus an
optional `inputOverrides` — nested `{ nodeId: { field: value } }` raw node
overrides for THIS run. The two are merged, not either/or: the nested overrides
are applied OVER the flat `inputs`, per node and per field, so `inputOverrides`
wins on any field both set and reaches fields no app input exposes (such as
`promptPrefix`; see [Prompt pre & post text](./prompt-pre-post-text.md)).
A flat input whose field is a number (an exposed slider, a Lottie number slot)
takes a number or a numeric string: `"0.4"` arrives at the node as `0.4`. A
value that is not a number is passed on unchanged, and the node treats it as it
always has (Text to Speech, for one, ignores it and keeps the voice's own
setting). The field types and slider ranges are what MCP `get_app_inputs`
returns (see [MCP tools](./mcp/tools.md#get_app_inputs)).

An exposed model or quick setting whose choices are a fixed list (the models a
node offers, a Suno model) is held to that list: a value outside it returns
`400 validation_error`, and a number outside a setting's range does too (see
[Model and quick-setting fields](./embed-app-guide.md#model-and-quick-setting-fields)). A `null` in
`inputOverrides` CLEARS that field of the node for the run, so the node's own
default applies; a `null` flat input is dropped, so the saved value applies
(see [Clearing a field](./embed-app-guide.md#clearing-a-field)).

<a id="an-app-with-a-creators-fee"></a>**An app with a creator's fee.** (Cloud edition only.) A run of a
monetized app is checked against the runner's balance before anything is
written or run: the balance must cover the app's listed run price with the
fee, that is the listed price the fee applies to (the preview part, see
[the app's listed price](./app-view-modes.md)) plus the flat fee plus the
percentage of it, rounded up to a whole credit. The flat fee counts in full
even when the listed price is 0. A run the balance cannot cover is refused with
`402 { "error": { "code": "insufficient_credits", "message": "This app costs about <n> credits to run, including the creator's fee of <fee> credits; your balance is <balance>." } }`.
On a deployment that pays for its users, the balance is the deployment's own,
which its users never see: the refusal says "This deployment is out of
credits. Contact your administrator." instead, with no figure.
The creator running their own app pays no fee and is not checked. On a run
paid by an organization workspace, the fee is paid by the workspace when its
organization has approved the app, and by the runner otherwise. An approved
app's run is refused with the workspace's own `402 budget_exceeded` when the
budget's headroom cannot cover the listed price with the fee. An app the
organization has not approved is refused with `402 insufficient_credits`
("This app's creator fee of <fee> credits is paid from your own balance, as
your organization has not approved this app; your balance is <balance>.")
when the runner's own balance cannot cover the fee; the workspace pays the
run itself.

The fee is settled once the run completes, and only what its payer then
holds is collected: at most the runner's balance (which never goes below
zero for the fee), or at most the workspace budget's headroom. The creator
is credited exactly the amount collected; the rest is collected from nobody
and paid to nobody. The creator's earnings record keeps the fee that was
asked (`flatFee`, `percentFee`) beside what was collected (`totalEarned`).
See [Budgets and credits](./organizations.md#budgets-and-credits).

One class of field is refused on every run path (`/v1/app/:slug/run`,
`/v1/workflows/:id/run`, `/v1/present/:token/run`, `/v1/component/execute`,
`/v1/api/run`): a **destination on an outbound node**. Outbound nodes are
Webhook Output, the social publishers, and the fetchers (Web Scrape, Meta Ads,
Instagram Scrape, RSS Feed, Telegram Channel Feed, and the Video URL node). On
those nodes an override may not touch any `*Url` field, `target` / `targets` /
`query` / `channel` / `chatId` / `connectionId` / `credentialId` / `platform` /
`webhook` / `endpoint` / `host` / `privacy`, or the `actor` / `mode` selectors
that decide which destination field a fetcher reads — nested inside an object
or a `fieldMappings` entry included, and whether the value is a new address or
an empty one (blanking a destination makes the node read its upstream text
instead). Where a workflow sends to or fetches from is decided by the workflow
itself, not by a run request; an override that names one is rejected with
`400 locked_field` before anything runs. The error names at most ten offending
fields (and counts the rest); an override nested more than 32 levels deep on
such a node is refused outright. Ordinary fields on those nodes (a caption, a
limit) and media `url` fields on input nodes (uploads, reference audio) stay
overridable.

A run request on any of these paths (and a webhook trigger's fire,
`POST /v1/webhooks/:token`) that is answered `500 internal_error` because its
run could not be queued started nothing: the run is failed at once ("The run
could not be queued to start. Run it again.") and its Idempotency-Key is
freed, so a retry with the same key starts a new run. In the rare case that
the failure cannot be confirmed, either it did not land, and a retry with the
same key is answered with that run (if that run then fails, send the request
again with a new key), or it landed with only its answer lost, and the key was
freed with it, so a retry with the same key starts a new run.
`POST /v1/component/execute` is the exception: it answers `202 { jobId }`
before it starts the component's run, so a run that cannot be created or
queued never turns into a `500`. The job then reads `failed` with "The
component's run could not be started. Run it again." and its Idempotency-Key
is freed, so a retry with the same key starts a new run; a job you cancelled
before this happens stays cancelled. In the rare case that the run's own
failure cannot be confirmed (it may still be waiting, or running, and a run
that runs is charged), the job is not failed: it stays `processing` and
follows that run like any started one, so it ends `completed` with the
component's outputs when the run completes, `failed` with the run's own
message when it fails, or `failed` as timed out when the run never starts
within the job's wait. When the wait runs out and the run is still waiting for
its slot, that run is failed first, so it cannot start and be charged after the
job reads `failed`. The job keeps its Idempotency-Key in every case (the run
may still be running), so a retry with the same key is answered with this job
and never starts a second run beside it; to run the component again after a
timeout, send a new key. A Telegram trigger's
fire refused this way is failed the same way; the message is answered with an
error only when none of the bot's triggers started a run for it and every
refused run was failed (those runs hold no key, so the same message delivered
again fires them again without starting any run twice), and acknowledged
otherwise.

A second class is refused the same way on every run path: what a
**Sub-workflow** node runs. Its `workflowId`, `selectedRouteId` and
`routeSnapshot`, set directly or through a `fieldMappings` entry, answer
`400 locked_field`. Which workflow a node runs, and which part of it, is
decided by the workflow itself, not by a run request.

On a [UGC video node](#13e-ugc-video-nodes-nodaro-cloud-only), a run can set
only UGC Creator's `source`, `gender` and `photoUrl` and UGC Script's
`targetDurationSec`, on every run path above. Any other key on a UGC node (a
kept result, a script, a clip, a re-render count) is rejected with
`400 locked_field` (`inputOverrides cannot set "<field>" on a UGC node "<id>".`),
so a run request can never hand a UGC node a result of its own.

<a id="ugc-videos-in-a-published-app-or-template"></a>**UGC videos in a published app or template.** Publishing ships every UGC
node empty: no script, clip tickets, takes, cards or Notes, no kept script or
creator (Keep is off), no creator image, and never the author's own photo: a
UGC Creator keeps no `photoUrl`. Two more kinds of node ship emptied with it:
every node whose value can flow into a UGC Creator's photo input, and every
node made from one of those or from a UGC node: the UGC video's own join,
overlay and captions, and anything made from them, from the creator's image or
from the upload that feeds the photo, such as an outro after the captions, an
upscale of the creator's image, or a Preview of the video or of that upload.
Both are read over the workflow and every sub-workflow it references, at any
depth: over every wire, field mapping, teleport's channel and Preview's items,
into a sub-workflow through its input and back out through its output; a Group
holding such a node counts as made from it, and so does what that Group feeds.
A node emptied this way keeps only its settings, its prompt among them. What
its runs left goes (its renders, text, lists and Preview items, a publisher's
post link), and so does a copy of its input that a step keeps, or a plan it
built from it (Manual Edit, After Effects, 3D Title, Composite), and a
Character's, Object's, Creature's or Location's link to the author's own
library entry and its trained LoRA, so a run never loads the author's pictures
in its place; its name stays. So do an earlier render a node keeps under a key
of its own (Paint Mask's source image, Generate Image's refine base). An Upload
Image ships with no image, asset or file name, a Text node without its text,
and a List without its items and rows. A file address in its settings goes
only when it is the author's photo or something made from a UGC run: when it
matches a value held by a node on a creator's photo path, by a node that takes
the photo (a component holding a UGC video, a graph that cannot be read), by a
UGC node, or left by a run of a node made from them. The same address counts
however it is spelled: with or without its scheme, query or fragment, a
default port, an upper-case host, an encoded or doubled-slash path, inside the
platform's image proxy or download link, and on any host of the platform's own
storage; so does the same asset by its address or by its asset id (an address
that names a matching asset's id included), and an address quoted inside a
prompt is cut out of it, the prompt's other words kept. A logo, a Lottie file
or an outro the author set by its address ships and keeps working. A node
whose value can flow into a creator's photo, a node that takes the photo, a UGC
node and a library entity keep no file address or asset id at all — a library
entity made from the video loses even its own library pictures. Anywhere else
in the workflow, a node that holds the author's photo or a UGC render as its
own value (a copy of the photo's upload, a take dropped into an Upload Video)
ships empty too, with what is made from it, and every other node keeps what it
holds but never one of those addresses. An outbound node
made from one of them keeps where it sends (a Webhook Output's address, a
publisher's account), unless its own value can flow into a creator's photo. A
character the workflow defines (its `characterDefinitions` setting) ships
without its reference picture when a node on a creator's photo path draws on
it (a generator's characters, a Scene's), or when the picture is itself one of
those values; the others ship as they are. A node
the runner fills (an app's or a share link's input, a
component's input handle) keeps that role and ships empty too, and a
component's exposed setting on such a node defaults to what the node ships
with.

<a id="a-template-can-include-one-runs-results"></a>**A template can include one run's results.** When you publish a template with
**Include this run's results** (`includeRunResults: true` on
`POST /v1/templates/publish`), a UGC video made in one run with an AI creator
ships its results as an example: the creator's image, the script's spoken
lines, each clip's current take, the finished clips UGC Finish handed on, the
joined, carded and captioned video, and the Notes. Nothing a run reads ships with them (no plan, clip tickets, creator
record or kept creator), and the template's price is the same either way. A
video made from your own photo never ships its results, with or without the
choice; neither does one we cannot trace, step by step, to your own run.
Published apps, components and share links never include results. The kept
files are copies the template holds: deleting your own files later does not
remove them; publishing again without the choice, or deleting the template,
does (a deleted template's copies go 30 days later). The publish answers
`keptResults`: `{ included, reason }`, where `reason` is `not_requested`,
`no_ugc_video`, `no_results`, `photo_run` or `unverified`. A re-publish that
leaves `includeRunResults` out keeps the template's last choice.
`POST /v1/templates/keep-check` with `{ workflowId }` asks the same question
without publishing, and answers `{ shown, eligible, current, reason }`:
`shown` is false for a workflow with no UGC video, and `current` is whether
the template already published from it includes a run.

<a id="a-template-slug"></a>**A template's slug.** `POST /v1/templates/publish` takes an optional
`slug` (up to 50 characters, normalised to lower-case letters, digits and dashes).
A new template gets exactly that slug when no template holds it, active or
inactive; when it is taken (or you lost a race to another publisher for it), the
template gets the slug with a short random suffix instead (`ugc-website-video`
becomes `ugc-website-video-w6rmls`) and the response's `slug` says which you got.
`browse`, `publish`, `keep-check`, `mine`, `favorite` and `favorites` are never
handed out as they are, since those paths are routes of their own. Without a
`slug`, the slug is made from the template's name plus the suffix. Publishing
again from the same workflow always keeps the template's slug, even when you
rename it or send a different `slug` (the `slug` field only matters the first
time), so a link to `GET /v1/templates/:slug` stays good.

A sub-workflow whose workflow holds a UGC node, at any depth, counts as one of
the video's nodes: its stored outputs ship empty, and so does everything made
from it. So does a component whose published version holds one, and what feeds
such a component counts as flowing into a creator's photo. A sub-workflow whose
workflow cannot be read (deleted, not the owner's, nested deeper than a run
goes or in a loop, or past the 200 workflows and components one read takes),
or a component whose published version cannot be found, is read the same way
as one holding a UGC video: its stored outputs and what is made from it ship
empty, and what feeds it counts as flowing into a creator's photo. A publish
that fails to read one of them answers `500` with `internal_error` and writes
nothing; publish again. A run asks once more for a graph that fails to load,
and reads it the same way only if it fails again. A sub-workflow or component
node that names no graph at all is a plain node, unless it holds outputs of
its own. Each run renders them fresh. Every other node keeps
its results, as in any app. The listed price is the price of what ships, which
is what its runners run: with Keep off, a UGC video's script and creator are in
it, at the length setting. The listed price is a range: the price at the saved settings
(`estimatedCredits`, with `perMinuteCredits` / `perItemCredits`) is "from", and
`maxEstimatedCredits` / `maxPerMinuteCredits` / `maxPerItemCredits` (a template:
`maxEstimatedCredits` / `maxEstimatedPerMinuteCredits`) are "up to" — the most a
run can cost over the choices its user has: every exposed field, at the
publisher's restricted values (`allowedValues`) where set, each model's own
options, and a reference clip the user supplies at its longest. A UGC video is
priced again for each combination, so a script length or language the user can
choose counts at its priciest. Up to 256
combinations are priced one by one; past that, each other field is taken at its
priciest value for each model. A video node whose model's route cannot take its
request at the saved settings is never listed: the publish is refused with that
request's `422 route_cannot_take_request` (`503` when the model cannot run at all
right now) and its `reason`, and nothing is written. Change the saved setting, then
publish again. An app whose user can make a choice the route does not take (for
example an exposed length that offers Auto on a model whose route takes only set
lengths) is published without that choice: it is left out of the "up to", stored
with the version, and the app's screens do not offer it (a model is hidden only
when no combination of the other fields can run it; a length or size is hidden
beside the model that refuses it). Every run of that version that makes the choice
anyway — `POST /v1/app/:slug/run` (the SDK, the CLI and MCP `run_app` included),
a Retry and its `dryRun` quote (`POST /v1/app/:slug/runs/:runId/resume`, MCP
`retry_app_run`) and a Render final — is refused before anything is created, held or
charged, with the refusal the route gave at publish (its status, `reason` and
`identifier`), even if the route would take it later, so no run is charged above
the listed range. Republish to list the choice once the route takes it. The
publish response carries them in `snapshotSettings.leftOutChoices` (`fields`: the
node and field of each exposed choice; `choices`: each refused combination's
`values`, in the order of `fields`, with the route's `reason` and the
`identifier`), and the editor's publish dialog lists them; MCP `get_app_inputs`
names them in the app's input keys (`left_out_choices`). A
component or a template whose user can make such a choice is still refused at
publish, as above. Only combinations the range priced are left out: past the 256
combinations priced one by one, a combination the search did not reach is neither
priced nor stored, and is refused only when the route refuses it at run time. The `max*` fields appear on the browse, detail and
app-page responses only when they differ from "from"; a version published before
the range existed carries none until it is republished or backfilled.
`estimatedCreditsIsEstimate: true` (browse, detail, app page, your own apps
`/v1/apps/mine`, template gallery and Tutorials) marks a listed price that holds a metered LLM call's estimate —
its model's typical call, charged its actual usage per token — so show it
`≈N`; it is absent for a fixed price and on a deployment running the
tier-pricing rollback. A publish whose graph names a metered model with no
price yet is refused `400 validation_error` with `reason: "llm_model_unpriced"`,
as its run would be ([A model with no price yet](#a-model-with-no-price-yet-llm_model_unpriced)). A publish whose UGC video could not be priced — its
estimate failed at the saved settings or for a choice the app's user can make — is
never listed as free: it is refused `503 { "error": { "code": "ugc_listing_unpriced", "reason": "ugc_listing_unpriced", "choice", "message" } }`
(`reason`, as the unpriced-model refusal carries its own), where `choice` names it (`"a choice its users can make (Hebrew, 60 s)"`;
`"its saved settings"` alone when it failed before any choice was asked), and nothing is written; publish again. A preview picked automatically for an app or a
template is read from what ships, so it is never one of those renders (a
template that includes its run starts from that run's captioned video), nor
the author's photo or anything on its path. A
preview the author chooses ships exactly as chosen, whatever it shows (a UGC
render, their own photo or something made from it included): an app's
thumbnail node, a template's thumbnail (Set as Thumbnail), or the preview sent
with the publish. A template's thumbnail is the author's pick only when they set
it: a cloned template and a remixed app start with no thumbnail, and a
workflow cloned earlier whose thumbnail is still the source template's preview
takes the automatic preview instead. A preview set later
(`previewMediaUrl` on `PATCH /v1/apps/:appId` or `PATCH /v1/templates/:templateId`)
is stored as the author sends it. An app's link card on other sites (its
`og:image`) shows the app's icon when it has one, else that preview. A run of
a published app or component
(whoever runs it, its author included) and a share-link viewer's run load
every sub-workflow they reach the same way, at every depth, with the
workflow's character definitions shipped as above. A workflow read by link
(`GET /v1/public/workflows/:id`) or copied from a shared production gives
anyone but its owner a UGC video the same way too. On a deployment that does
not allow public work (`outputs.allowPublic: false`) neither is open: the read
by link answers everyone but the workflow's signed-in owner exactly as for a
workflow that is not shared (`404 not_found`), and a shared production cannot
be copied by anyone it is not otherwise shared with. Anyone the workflow itself
is shared with — a member of its workspace, or someone it is shared with
directly — who opens it (`GET /v1/workflows/:id`), exports it
(`GET /v1/workflows/:id/export`, MCP `export_workflow` or `get_workflow_json`)
or runs it (`POST /v1/workflows/:id/run`) reads and runs the live graph, as
its owner does.

An app whose UGC Creator is set to **My photo** needs the runner's own photo. A
run of it that gives none is refused with
`400 { "error": { "code": "ugc_photo_required", "message": "This app needs a photo of you. Add one, then run it again." } }`
before anything is written, priced or billed. The runner's photo is the
creator's `photoUrl` in the run's inputs, or an image the run's inputs give a
node whose image can reach that creator's photo input: an Upload Image's
image, a List's rows, a sub-workflow input port that takes an image (or one
that states no kind, given a file address). Text is never the photo: a Text
node's text, a picker's choice or a value on a port that takes text gives
none, even where it hands an Upload Image its link. Nothing the workflow holds
counts: the author's own image never ships in the graph a run receives. A node that makes the image in the
run from nothing that brings it an image, such as a generator prompted by a
Text node, gives the runner's photo from a value the runner gives a node that
sets it up; one that is also handed an image gives it only through that image.
A **My photo** creator inside a sub-workflow the run executes (one that is not
frozen), at any depth, is asked the same: the run's inputs reach it only
through a node of the run's own graph whose image flows into it, through the
sub-workflow's input. So is a component whose published version holds a
**My photo** creator: the run's inputs must give an image to a node whose image
reaches the component.

<a id="cloned-voices-in-a-published-app"></a>**Cloned voices in a published app.** A Text to Speech or Text to Dialogue node that clones a voice for one request (Gemini 3.8 Flash; see [Text to Speech](./nodes/ai-audio/text-to-speech.md)) never ships its author's recordings or consent: publishing an app, a template or a component, a share link and every published run's graph carry the clone with its recordings empty and no consent record. The runner gives their own two WAV recordings and their own consent, signed for them by `POST /v1/voice-clone/consent` (called as the runner), in the run's `inputOverrides`: `{ "<tts node>": { "replica": { "sourceAudioUrl": "...", "consentAudioUrl": "..." }, "replicaConsent": { "userId": "...", "signature": "..." } } }`, or a dialogue node's whole `speakers` list with each cloned speaker's `replica` and `replicaConsent`. `/v1/app/:slug/run`, `/v1/component/execute` and a share link viewer's `/v1/present/:token/run` refuse a run that does not, before anything is written or billed: `400 clone_recordings_required` (no recordings), `400 clone_consent_required` (no consent of the runner's own for those recordings), `403 node_not_available` (one-off clones withheld), `400 clone_model_unsupported` (the model the run dispatches does not clone), `400 clone_not_fillable` (a clone inside a sub-workflow or a component the run executes), or the recording checks' own `400` (`replica_not_wav`, `replica_length`, …); the recordings are downloaded only after the run's daily limit and credit checks. An app run's Retry and Render final are judged the same way, on the inputs the run applied. `/v1/workflows/:id/run` and `/v1/api/run` refuse a workflow that runs a component holding a clone with the same `400 clone_not_fillable`, before anything is written. `POST /v1/voice-clone/consent` needs a session or an OAuth app with a `:write` or `:execute` scope. A dialogue asks only for the clones its lines speak with. The flat `inputs` of `apps.run` and MCP `run_app` list no clone inputs.

A presentation share link treats a UGC video the same way. `GET /v1/present/:token`
gives anyone but the workflow's owner the graph as published: its UGC nodes,
every node whose value can flow into a UGC Creator's photo input, and every
node made from either (a sub-workflow or a component holding a UGC video among
them), emptied as publishing empties them; the price it shows is that graph's.
A viewer's run (`POST /v1/present/:token/run`) runs that graph, and every
sub-workflow it reaches loaded the same way: nothing made from the owner's UGC
runs, and no photo of theirs, is handed on. A viewer's run of a UGC Creator set
to **My photo**, in the workflow or in a sub-workflow the run executes, that
gives no photo of the viewer's own is refused with the same
`400 ugc_photo_required`, before anything is written or billed. The owner's own
run through the link is theirs, as in the editor.

A published component is stripped the same way. Its caller gives its UGC
Creator a photo as the creator's `photoUrl` in `inputOverrides`, or as an image
given to a node whose image can reach the creator's photo input, such as an
Upload Image or a sub-workflow input port that takes an image, that the
component takes as an input handle (a handle that takes text gives no photo, a
creator's own input handle sets its source, never a photo, and an upload that
holds only the author's image ships empty).
`POST /v1/component/execute` refuses a run of a **My photo** creator, in the
component or in a sub-workflow it executes, that gives none, with the same
`400 ugc_photo_required`, before the component's job exists.

<a id="runs-that-would-stop-for-a-review"></a>**Runs that would stop for a review.** *Rolled out under a flag* (`PREVIEW_STOP_RULE_ENABLED`, see [Apply EDL](./nodes/processing-video/apply-edl.md#a-run-stops-at-a-preview)): where it is off, none of these runs is refused. Studio, Voice and any other client besides the editor and an app's own page count as nobody to review, and get the message below as is. A workflow whose [Apply EDL](./nodes/processing-video/apply-edl.md#a-run-stops-at-a-preview) render is set to **Preview** (`quality: "proxy"`) stops at that preview for a person to review, and only a person in the editor (whose runs send `"reviewer": "editor"`) or on a published app's page (whose runs send `"reviewer": "app"` to `/v1/app/:slug/run`, with a signed-in session token, not `headless`; see [Render final of an app run](#render-final-of-an-app-run)) can. Every other run path has nobody to review it, so a run that would execute a render set to Preview is refused before anything runs or is billed: `/v1/workflows/:id/run` called with an API token, an OAuth app token, from MCP, or with a signed-in session token from anywhere but the editor (the SDK's `supabaseAuth`, for one), `/v1/api/run`, `/v1/present/:token/run` and `/v1/app/:slug/run` without the app page's mark (the SDK's `apps.run`, the CLI, MCP `run_app`) answer `400` with `{ "error": { "code": "preview_review_required", "message": "This workflow stops for a review: its render is set to Preview, and only a run started in the Nodaro editor or on an app's own page can stop for one. Open it there to run it, or set the render to Final (or send a Final quality override for it)." } }`. To run it anyway, override the render to Final for that run: `"inputOverrides": { "<render node id>": { "quality": "final" } }` on `/v1/workflows/:id/run`, or `"inputs": { "<render node id or label>": { "quality": "final" } }` on `/v1/api/run`. A webhook fire answers the same `400`; schedule and Telegram fires are skipped. Each trigger lane leaves one failed execution with `error_message: "preview_review_required"` in the workflow's history (repeated fires do not add more). A run whose sub-workflow or component holds a render set to Preview is refused with `preview_render_nested` — a nested graph cannot stop for a review — and `POST /v1/apps/publish` refuses to publish such a component (`400 preview_render_nested`). When the server's own check refuses a run that was already accepted, the execution ends `failed` with the code as its `error_message`. A node with **Review before render** on — [Tighten Episode](./nodes/processing-video/tighten-episode.md#review-before-render), [Trailer](./nodes/processing-video/episode-trailer.md#review-before-render), [Clip Pack](./nodes/processing-video/clip-pack.md#review-before-render) or [Speaker Layout](./nodes/processing-video/speaker-layout.md#review-before-render) — stops a run the same way and is refused on the same paths: the `400` keeps the code above, and its message names that node's remedy (turn Review before render off) instead of the render's. The code a refused run records — a failed execution's `error_message`, a trigger's history entry, a sub-workflow node's error — also says what held it: `preview_review_required_review_on` / `preview_render_nested_review_on` when only such nodes hold the run, `preview_review_required_mixed` / `preview_render_nested_mixed` when a render at Preview and such a node both do; a render alone keeps `preview_review_required` / `preview_render_nested`, as every earlier refusal does. Treat all six as one refusal: `isPreviewRefusalCode(code)` from `@nodaro/shared` matches each. Where the flag is off, a run holding such a node is not refused up front: the nodes before it run and are charged, and the node then fails with `preview_review_required` and the same message (nothing is charged for it); in an editor or app-page run, the nodes after it run on its preview and run again at its Render final, as after a render at Preview. Whatever the flag, a review-on Tighten Episode fed by a List (one run per item) is refused before any of its runs starts: the node fails with `use_case_review_list_driven`. A node whose own result is already a list, such as [Trailer](./nodes/processing-video/episode-trailer.md#not-once-per-list-item) (one trailer per format) or [Clip Pack](./nodes/processing-video/clip-pack.md#not-once-per-list-item) (one entry per clip), is refused the same way when a List feeds it, whatever its review setting: the node fails with `use_case_list_driven` and a message naming it ("Trailer takes one recording. Use a separate workflow run for each recording.").

<a id="continuing-a-run"></a>**Continuing a run (`continueFromExecutionId`).** `POST /v1/workflows/:id/run` can continue an earlier execution instead of starting over: send `"continueFromExecutionId": "<execution id>"` together with `nodeIds`. The run executes only `nodeIds`. Every other node hands on what that execution produced — its outputs as the execution recorded them — never the workflow's saved results in their place, so the inputs that run used (an upload, an app input) are used again, and nothing upstream runs or is billed again. A node that execution did not run either (one it was told to skip, or one outside its own `nodeIds`) handed on its saved results there, and hands on the same here: every saved result where a node reads a list. An [Edit Plan](./nodes/processing-video/edit-plan.md) hands on the plan that execution made, with your current review of it applied — also when that execution was itself a continuation or a partial run that applied an earlier review; a review made on another plan is ignored. A node the earlier execution did not complete hands on nothing, and does not run again: a node of the run that reads it gets no value from it, and a node whose every input comes from such nodes is skipped (with the nodes after it) instead of running on nothing. Render final after a run that stopped at its preview is one:

```json
{
  "nodeIds": ["<render node id>", "<every node after it>"],
  "inputOverrides": { "<render node id>": { "quality": "final" } },
  "continueFromExecutionId": "<the run that stopped at the preview>"
}
```

`inputOverrides` are meant for the nodes the run executes, such as the render's Final quality above. The `inputOverrides` the earlier execution ran with are recorded on it when it starts, and a continuation applies them again: a node the run executes reads the workflow as it is now, with the earlier run's `inputOverrides` and the ones you send over them — yours win, field by field (a field you do not send keeps the earlier run's value). They are the ones that run applied, so nothing changed since reaches the continuation. An execution that started before the server recorded them has none recorded: its continuation applies only the `inputOverrides` you send. A render the run does not execute is read by what the earlier execution rendered: when that was a Preview and a node the run executes would consume it, the [stop rule above](#runs-that-would-stop-for-a-review) applies — a run from the editor stops there, and any other run is refused with `preview_review_required` (checked once the run starts, so the execution ends `failed` with that code). The earlier execution must be one you started, of this workflow, of the workflow itself (not of a published app version), and it must have ended `completed` (`failed`, when [continuing a failed run](#continuing-a-failed-run)). Otherwise the request is refused before any execution exists:

| Status | `error.code` | When |
|---|---|---|
| `400` | `continuation_subset_required` | `nodeIds` is missing or empty (without `continueMode`) |
| `409` | `continuation_subset_required` | with `"continueMode": "from-failed"`: every node that run was to run completed — nothing is left to continue — or, sent no `nodeIds`, none of the nodes the first run of its chain was started on is still a node of the workflow and nothing is left failed or held back: name the nodes to run (`nodeIds`), or start a new run |
| `404` | `continuation_not_found` | no such execution, or it is not yours |
| `400` | `continuation_workflow_mismatch` | it ran another workflow |
| `400` | `continuation_version_mismatch` | it ran a published app version of the workflow (continue a failed app run with the app's [Retry](#retry-of-a-failed-app-run)) |
| `409` | `continuation_not_completed` | it is still running, or it failed or was cancelled |
| `409` | `continuation_not_failed` | with `"continueMode": "from-failed"`, or when continuing a Tighten Episode, Chapters, Trailer, Clip Pack or Speaker Layout run from where it failed (`POST /v1/tighten-episode/continue`, `POST /v1/episode-chapters/continue`, `POST /v1/episode-trailer/continue`, `POST /v1/clip-pack/continue` or `POST /v1/speaker-layout/continue`, `"mode": "from-failed"`): that run did not fail. A Trailer run that kept some of its formats completed: render the missing ones from its EDL output, or run it again (a new run, with its fee) — see [Trailer](./nodes/processing-video/episode-trailer.md#if-a-run-fails). A Clip Pack run that kept some of its clips completed too: run it again (a new run, with its fee; the plan may pick different moments), or render a missing clip yourself from the `json` clip set — see [Clip Pack](./nodes/processing-video/clip-pack.md#if-a-run-fails). A Chapters run that found no chapters answers it too: its job failed for delivering nothing, but every step of it completed, so there is nothing to continue. Run it again (a new run, with its fee), for example with other instructions |
| `409` | `continuation_superseded` | with `"continueMode": "from-failed"`, or on the Tighten Episode, Chapters, Trailer, Clip Pack or Speaker Layout continue route with `"mode": "from-failed"`: a later continuation of that run failed — continue that one instead (on `/run`, only when you send no `nodeIds`: with them, the run is built on it). On `/run`, also a later continuation that completed everything the run left (`supersededBy.status: "completed"`): the work is done, and its results are on that execution. On `/run` only the newest later continuation counts: when it completed only part of what was left, the run is built on it instead (see below). `/run` names it in `executionId` and `supersededBy: { executionId, status }` (and in the message); the continue routes in `jobId` |
| `409` | `continuation_preview_pending` | only on `/run`, with `"continueMode": "from-failed"`: the newest later continuation of that run completed by stopping at a [Preview review](#runs-that-would-stop-for-a-review) — of an Apply EDL render, or of a [Tighten Episode](./nodes/processing-video/tighten-episode.md#review-before-render), [Trailer](./nodes/processing-video/episode-trailer.md#review-before-render), [Clip Pack](./nodes/processing-video/clip-pack.md#review-before-render) or [Speaker Layout](./nodes/processing-video/speaker-layout.md#review-before-render) with Review before render on — so continuing again would stop at the same Preview. The answer names that execution in `executionId`, its renders in `renderNodeIds` and its review-on Tighten Episode, Trailer, Clip Pack and Speaker Layout nodes in `reviewNodeIds` (and in the message), and the run that finishes them in `next`: `{ "continueFromExecutionId", "nodeIds", "inputOverrides" }`, to send as the body of `POST /v1/workflows/:id/run` (see below). With one render and nothing else, that run is the render's [Render final](#render-final) — `"renderFinal": { "renderNodeId": "<the render>" }` with `"continueFromExecutionId": "<executionId>"` does the same |
| `402` | `insufficient_credits` | any continuation — a run of `nodeIds`, a [Render final](#render-final), a `next` below, or a [continue-from-failed](#continuing-a-failed-run): the payer's credits cannot cover the nodes the run executes, priced on the graph it executes as a Render final's quote is (`required`, and `available` unless a deployment's operator pays). A continue-from-failed is priced on what it still runs: a node the failed run completed is handed on, never priced, and a node you name that no run of its chain ever ran is priced, since it runs. A Tighten Episode, Chapters, Trailer, Clip Pack or Speaker Layout node that will continue its failed attempt (see below) is priced at what that continuation charges — the steps the attempt did not complete and its fee — and one that will run again from the start, or whose inputs are not known before the run starts (a node before it that this run executes hands them on), at a whole run. A retry with the same `Idempotency-Key` as a request that already started its run answers that run (`200`, `deduped: true`), never this refusal. Balance only: a model your plan cannot use, or a daily limit, is still refused by that node when the run reaches it |
| `409` | `continuation_settling` | only on the Tighten Episode, Chapters, Trailer, Clip Pack or Speaker Layout continue route (`POST /v1/tighten-episode/continue`, `POST /v1/episode-chapters/continue`, `POST /v1/episode-trailer/continue`, `POST /v1/clip-pack/continue` or `POST /v1/speaker-layout/continue`): that run failed a moment ago and is still being settled — try again in a moment |
| `409` | `already_running` | on the Tighten Episode, Chapters, Trailer, Clip Pack or Speaker Layout continue route: a continuation of that run is already under way (its `jobId` is in the answer) — wait for it. With `"mode": "render-final"`, only a Render final still in progress blocks another: once one has completed, the same preview can be rendered final again (after a further edit, say) — the final steps run and are charged again, still with no use-case fee. (On `/run`, a run of this workflow you still have under way — a continuation included — answers `409 already_running` with its `executionId`.) |
| `409` | `render_final_already_rendered` | only on the Tighten Episode, Trailer, Clip Pack or Speaker Layout continue route, with `"mode": "render-final"` (Chapters renders nothing: it always answers `render_final_not_preview`): a Render final of that preview with this very edit (or with no edit, again) has already completed — nothing would change, so nothing runs. The answer names that final (`jobId`); its result is the one to use. A changed edit renders again |
| `409` | `use_case_nothing_kept` | only on the Clip Pack continue route (`POST /v1/clip-pack/continue`), with `"mode": "render-final"`: the review in `editedEdl` drops every clip, so there is nothing to render. Refused before anything is held or written, with the message "Every clip was dropped in the review: keep at least one clip to render the final." Keep at least one clip in `editedEdl` |
| `400` | `use_case_no_plan` | a Render final of a Speaker Layout node with an edit: on its continue route (`POST /v1/speaker-layout/continue`, `"mode": "render-final"` with an `editedEdl`; refused before anything is read, held or written), or on an app run's [Render final](#render-final-of-an-app-run) whose review stored on the run holds an `editedEdl` for that node (refused before anything is written or held). A Speaker Layout run has no plan, so there is no edit to apply. The message is "Speaker Layout has no edit to change — run Render final without one." Send the Render final without `editedEdl` (for an app run, with no edit stored in the run's review for that node) |

<a id="continuing-a-failed-run"></a>**Continuing a failed run (`"continueMode": "from-failed"`).** A run of a saved workflow that failed can be continued from where it stopped, keeping what it completed: send `"continueFromExecutionId": "<the run that failed>"` with `"continueMode": "from-failed"`. `nodeIds` is optional: the nodes to consider. Left out, they are the nodes the run was started on: a run started on named nodes (`nodeIds` on `/run` — the editor's **Run selected**, an API subset, a [Render final](#render-final)) is continued on those, and a run of every node on every node. A continuation of a continuation keeps the nodes the first run of its chain was started on, whatever `nodeIds` a continuation in between was sent. A run started before the nodes were recorded is continued on every node. To those nodes it adds every node left failed or held back — by the run you continue, by the newer continuation it is built on, or by an earlier run of the chain whose continuations handed it on unfinished — so a failure outside them (in a continuation sent wider `nodeIds`, or in the run a `next` (below) names, which runs every node after its hold) is always retried; a node a router or an empty input skipped is no failure, and is not added. As below, an incomplete node any of them needs upstream runs too. Those no longer on the workflow are left out; when none is left, the answer is `409 continuation_subset_required`. `GET /v1/workflow-executions/:id` names the nodes the chain's first run was started on in `nodeScope` (`null`: every node). `nodeIds` you send replace all of this, and when the chain's newest continuation failed or is done, the run is built on it — so nothing it completed runs or is charged again, and a node they name that it left runs. Every id in `nodeIds` counts as named, so a node they name that no run of the chain ever ran counts as left too — every run only handed on its saved results, because it was outside that run's `nodeIds` — and it runs and is priced, built on the newest continuation like any other. Naming every node therefore also runs (and charges) each node of work the chain's runs all left out. A node no run executes is the exception: a source or upload, a trigger, a parameter picker or a Group / Collect container hands on what the run handed on (a webhook trigger, what it was sent), and a node set to skip — in the workflow, or by the run's `inputOverrides` — or a [Motion Graphics](./nodes/composition/motion-graphics.md) node on the Lottie engine whose plan the run's inputs set (`motionPlan`) is never run, so naming only such nodes leaves nothing to run. A node that ran in any run of the chain, or was handed on from one that ran it, is never run again by naming it. A continuation that ran before this rule was recorded hands such a node on as completed with no record that it never ran, so in a chain built by one, naming it still counts it as done: it is not run, and naming only such nodes is refused as done (`continuation_superseded`, or `continuation_subset_required`), while one named next to a node that failed is left out of the run while the rest still run. To run it, continue the chain's newest run with `nodeIds` alone (no `continueMode`) — this works only when that run completed, and then exactly those nodes run. When the newest run failed, finish the chain first (continue from the failure without that node), then continue that completed run with `nodeIds` alone. Naming only nodes it completed is `409 continuation_subset_required` when it failed, and refused as done (below) when it completed. Two answers do not change with `nodeIds`: a newest continuation that stopped at a [Preview review](#runs-that-would-stop-for-a-review) is still `409 continuation_preview_pending` (below), and continuing a continuation that never started (below) while the newest completed only part of what was left is still `409 continuation_superseded`, naming the run it continued: continue that one with the same `nodeIds`, and the run is built on the newest. The run executes only the nodes among them that the failed run did not complete — the node that failed, the ones it held back, the ones it never reached — and every node it completed hands on its output as above, never run or charged again. What is kept is kept per node: a node that failed runs again in full, so one that failed partway through a list runs every item of it again, those it had finished included (a few nodes recognise an identical item they already made and reuse it). A [Tighten Episode](./nodes/processing-video/tighten-episode.md#if-a-run-fails), Chapters or [Trailer](./nodes/processing-video/episode-trailer.md#if-a-run-fails) node that failed is the exception: it continues its own run from the step that failed (the steps it finished are not run or charged again, and its fee is charged once: the failed attempt's was refunded, and the continuation holds it again) — but only when its recording, its music bed (Tighten Episode), its intro card (Trailer) and its settings are exactly the ones that attempt ran with. A setting added to the node since that attempt ran counts as unchanged while it holds its default. When any of them differs — an `inputOverrides` you send changes a setting, or a node before it ran again on a corrected recording, in this run or in a later continuation the run is built on — it runs again from the start on what it has now, and that run's fee is the one charged. This holds whether the run is a continue-from-failed or a run of named nodes. A node you name whose upstream that run did not complete either runs with that upstream: the nodes it needs are added to the run, and a named id that is no node of the workflow is ignored (a list of nothing but such ids is a `400 validation_error`; an empty list reads as left out). Everything else is the continuation above: your own run of this workflow (not of a published app version: continue an app's run in the app), the inputs it ran with applied again, the same [Preview review](#runs-that-would-stop-for-a-review) of the nodes the run executes. It cannot be combined with `renderFinal` (`400 validation_error`), and `continueMode` without `continueFromExecutionId` is a `400 validation_error` too. It is checked against the payer's credits before it starts, as every continuation is: one its payer cannot cover — priced on the nodes it still runs, a Tighten Episode, Chapters or Trailer node that continues its attempt at that attempt's steps left and its fee — is refused with `402 insufficient_credits` and no execution is created (see the table above). A continuation that runs only nodes that cost nothing is never refused for credits.

```json
{
  "continueFromExecutionId": "<the run that failed>",
  "continueMode": "from-failed"
}
```

A continuation's results hold everything the runs before it completed, so the newest continuation of a run holds all of its progress, and a continuation is always decided by that newest one: the most recently created continuation of the run (or of any continuation of it) that has started and ended, failed or completed. Continuing from an older run would only run (and charge) again what that newest one already did, so:

- When the newest **failed**, continuing any other run of the chain is refused with `409 continuation_superseded`, naming it in `executionId` and `supersededBy: { executionId, status: "failed" }`: continue that one instead — unless you send `nodeIds`: the run is then built on it.
- When the newest **completed everything** that was left (of the nodes a continuation sent no `nodeIds` considers, above), continuing is refused the same way with `status: "completed"`: the work is done and its results are on that execution, so there is nothing to continue — unless the `nodeIds` you send name a node it left (one no run of the chain ever ran included), which then runs, built on it.
- When the newest **stopped at a [Preview review](#runs-that-would-stop-for-a-review)** — of an Apply EDL render, or of a [Tighten Episode](./nodes/processing-video/tighten-episode.md#review-before-render), [Trailer](./nodes/processing-video/episode-trailer.md#review-before-render), [Clip Pack](./nodes/processing-video/clip-pack.md#review-before-render) or [Speaker Layout](./nodes/processing-video/speaker-layout.md#review-before-render) with Review before render on (it completed with the Preview made and what follows it not run) — continuing again would only stop at the same Preview, so it is refused with `409 continuation_preview_pending`, naming that execution in `executionId`, its renders in `renderNodeIds` and its review-on Tighten Episode, Trailer, Clip Pack and Speaker Layout nodes in `reviewNodeIds`. The next step is the run the answer names in `next`: send `next` as the body of `POST /v1/workflows/:id/run`. It continues that execution, runs each held render at Final and each held Tighten Episode, Trailer, Clip Pack or Speaker Layout continuing the run that made its Preview (its final, with no use-case fee), then every node after them (as their Render finals run them, whatever nodes the chain was started on), and nothing before them. With a single render, `next` is that render's [Render final](#render-final), so `"renderFinal": { "renderNodeId": "<render>" }` with `"continueFromExecutionId": "<that execution>"` is the same run, with the same credit check before it starts. A node after the holds that previews of its own (a second render set to Preview, a Tighten Episode, Trailer, Clip Pack or Speaker Layout with Review before render on) makes `next` a run that stops for a review again, so from the API it is refused `preview_review_required`, as any such run is. With two or more renders, finish them in that one run: `renderFinal` takes one render, and when two Previews feed the same node, the Render final of either runs that node on the other's Preview, so it is held again (and refused `preview_review_required` from the API). A Tighten Episode, Trailer, Clip Pack or Speaker Layout has no `renderFinal` on `/run`. Each node's own continue route with `"mode": "render-final"` (`POST /v1/tighten-episode/continue` for a Tighten Episode, `POST /v1/episode-trailer/continue` for a Trailer, `POST /v1/clip-pack/continue` for a Clip Pack, `POST /v1/speaker-layout/continue` for a Speaker Layout) makes that node's final but runs none of the workflow's nodes after it, so the chain stays held; and once that final has completed, the same final in `next` is refused `render_final_already_rendered`.
- When the newest **completed only part** of what was left otherwise — it was sent a narrower `nodeIds` — continuing the run that failed builds on it: the run is seeded from that continuation (the failed run's completed nodes and its own), applies the inputs it ran with, and runs only what is still left — nothing it completed is run or charged again. Of several such continuations, the newest is the one built on.

A **Render final**, or a run of named nodes (`nodeIds` with `continueFromExecutionId`, no `continueMode`), that continues the **newest** continuation of the chain becomes part of the chain too, so the rules above see it. It counts as having completed everything that was left when the continuation it continues had, or when it runs every node of work that continuation did not complete (of the nodes a continuation sent no `nodeIds` considers) — and, either way, only when it stops at no Preview and leaves none of that continuation's Previews waiting. So the Render final of a continuation whose only stop was its Preview finishes the chain (continuing the failed run is then refused as done, naming the Render final), and one that leaves anything is built on. A Preview it does not run stays waiting on it: a run of another branch of a continuation held at a Preview is itself held at that Preview, and continuing the failed run is refused with `continuation_preview_pending` naming the newer run, whose `next` finishes it. One that continues an older continuation of the chain stays outside it, so the newest still holds all the progress. So does a Render final that continues no execution: after one, continuing the failed run still answers `continuation_preview_pending`: send its `next` to finish the chain (the render and the nodes after it then run, and are charged, again). The editor's [Render final](./nodes/processing-video/apply-edl.md#render-final) continues the run whose Preview it renders — the server run the render's take came from, when that run is a completed run of this workflow and every node feeding the final (by a wire, a Group, or a field mapping) still holds on the canvas what that run hands on: the very take, text or data (a Transcribe's transcript, on the output it is wired from) that run recorded, the same plan for an Edit Plan (the server re-applies the saved review), or the value it read for an input — sending the same `nodeIds` and `inputOverrides` with that run's `continueFromExecutionId`, so it joins the chain like an API Render final. The one exception is the run a `continuation_preview_pending` answer names, when its only hold is one render: the editor's Render final of that render continues it whatever the canvas shows, so the chain is finished (a node feeding the final that was edited since reads that run's value). Where it cannot (the Preview was rendered by the render's own ▶ in the browser, which makes no execution, or the run cannot be read), it is a plain run of the render and the nodes after it, outside the chain. The editor's **Continue from failed** sends `continueMode: "from-failed"` for your newest run of the open workflow when it failed (see [Run results on the canvas](./features/run-results.md#continuing-a-run-that-failed)).

The `202` answer of a continue-from-failed names the execution it continued from in `continuedFrom`: the run you sent, or the newer continuation it was built on. A continuation that was cancelled does not count, and one still under way is `409 already_running`. A continuation refused before it started (by the Preview review, say) holds nothing and does not count either: continuing it is refused, naming the newest continuation that failed or completed everything of its run (or, when the newest stopped at a Preview, with `continuation_preview_pending` as above), or else a run that failed — the run it continued, or for a Render final or a run of named nodes, the chain's first run. Sent `nodeIds`, a continue-from-failed of it is instead built on the newest continuation when that one failed or is done. Two continuations sent at the same moment can both start — send an `Idempotency-Key` header (at least 8 characters) with each, so a retry of the same request starts nothing new: it answers `200` with the run already started and `deduped: true`, or, once that run is under way or has superseded the one it continued, the `409` naming it. The SDK sends this as `client.workflows.run(id, { continueFromExecutionId, continueMode: "from-failed" }, { idempotencyKey })`, the CLI as `nodaro workflows run <id> --continue-from <executionId> --from-failed --idempotency-key <key>`, and MCP clients as `run_workflow` with `continue_from_execution_id` and `from_failed: true` (the same key is its `client_request_id`, reused when retrying). A `next` is sent as is: `client.workflows.run(id, error.next)` in the SDK, `nodaro workflows run <id> --next '<the next JSON>'` in the CLI (which prints that command, or the `nodaro workflows render-final` of a single held render, when a continue-from-failed is refused with `continuation_preview_pending`), and `run_workflow` with `continue_from_execution_id`, `node_ids` and `inputs` (its `nodeIds` and `inputOverrides`) over MCP.

<a id="render-final"></a>**Render final (`renderFinal`).** Instead of assembling a Render final yourself, name the render and let the server work it out: send `"renderFinal": { "renderNodeId": "<render node id>" }` with `continueFromExecutionId` (the run that stopped at the preview) on `POST /v1/workflows/:id/run`, and nothing else — no `nodeIds`, no `inputOverrides`. The server runs what the editor's [Render final](./nodes/processing-video/apply-edl.md#render-final) runs: the [Apply EDL](./nodes/processing-video/apply-edl.md) render at Final for this run only, and every node after it (directly, through a teleport, a Group or a field mapping); with Camera Switch between the Edit Plan and the render, Camera Switch runs again first. The Edit Plan does not run again. The run is then a continuation as above, with the same checks.

```json
{
  "renderFinal": { "renderNodeId": "<render node id>" },
  "continueFromExecutionId": "<the run that stopped at the preview>"
}
```

Quote it first with `POST /v1/workflows/:id/render-final/estimate` and `{ "renderNodeId": "…", "continueFromExecutionId": "…" }`. It creates and charges nothing, and answers `200 { "data": { "renderNodeId", "nodeIds", "inputOverrides", "estimatedCredits", "holdCredits", "sufficient", "available" } }`: the nodes the run executes, the override it runs with (`{ "<render node id>": { "quality": "final" } }`) and its estimated credits (with `"estimatedCreditsIsEstimate": true` when the run executes an LLM node, which is charged its actual usage after it runs: show the figure `≈N`; absent for a fixed price), priced on the graph the run executes (the earlier run's recorded `inputOverrides` with the render's Final over them); `holdCredits` is what the run holds while it renders — a [UGC](./nodes/ai-video/ugc-clip.md#prices-in-the-editor) clip at its hold, about twice its price, the part not used coming back when it finishes; never below `estimatedCredits` — and `sufficient` says whether the payer's credits cover that hold, and `available` is the payer's spendable credits (`null` when a workspace budget pays, or when a deployment's operator pays — that balance is not shown). All three figures are `null` in an edition without credits. It refuses with the continuation codes above, and both refuse:

| Status | `error.code` | When |
|---|---|---|
| `400` | `render_final_node_not_found` | the workflow has no node with that id |
| `400` | `render_final_not_a_render` | the node is not an Apply EDL render |
| `400` | `validation_error` | `renderFinal` sent with `nodeIds` or `inputOverrides`, or without `continueFromExecutionId` |

The run is checked against the payer's credits before it starts, on the quote's `holdCredits`: one its payer cannot cover is refused with `402 { "error": { "code": "insufficient_credits", "message", "required", "available" } }` (`required` is that hold) and no execution is created (`available` is left out when a deployment's operator pays). The check is the balance only; a model your plan cannot use, or a daily limit, is still refused by that node when the run reaches it. A workspace budget's headroom is checked as each node reserves.

The run is the authority on every other refusal (`preview_review_required` when another render after this one still reads Preview (`quality: "proxy"`) — under the `PREVIEW_STOP_RULE_ENABLED` flag, as [above](#runs-that-would-stop-for-a-review); a run already going).
| `400` | `validation_error` | `continueFromExecutionId` is not an execution id |

<a id="render-final-of-an-app-run"></a>**Render final of an app run.** *Rolled out under a flag* (`PREVIEW_STOP_RULE_ENABLED`): where it is off, apps run as before (no run stops at a preview), and this route re-renders the render you name at Final, then every node after it — on any render of a completed run, whatever its take, as the editor's Render final does with the flag off; the Preview-only refusals below do not apply. The app's page offers it on a render whose take is a Preview whatever the flag, as the editor's node does. A run of a published app started from the app's page (`"reviewer": "app"`, above) whose render is set to **Preview** (`quality: "proxy"`) stops at the preview like an editor run: the render's take is a Preview, and the nodes after it are `skipped` and not billed. `POST /v1/app/:slug/runs/:runId/render-final` with `{ "renderNodeId": "<render node id>" }` renders that run's final: a continuation of the run's execution (as above) that runs the render at Final for that run only, then every node after it, once — the server decides which nodes run; nothing before the render runs or is billed again. It answers `202 { "executionId", "runId", "status": "pending" }`; an `Idempotency-Key` header of 8 characters or more makes a retry of the same request answer `200` with `"deduped": true` and start nothing. The final is charged to the runner at the nodes' own prices, as a second execution OUTSIDE the app run: the creator's fee on the app does not apply, it adds no row to the run history and does not count toward the app's daily run limit, and like an app run it draws on the runner's app credits. An Edit Plan review the runner stored on the run (`nodeStates: { "<plan id>": { "editedEdl": … } }` through `PATCH /v1/app/:slug/runs/:runId`) is applied to the final. Once the final has results, `GET /v1/app/:slug/runs/:runId` (and the run list) shows them in `execution.nodeStates` over the preview's — a node the final completed replaces the run's own state of it — and carries the final as `finalExecution: { id, status, completedNodes, totalNodes, errorMessage, completedAt, creditsUsed }` (`null` when none was asked for); the run's `creditsUsed` stays the app run's own. A second render set to **Preview** further on stops the final at its own preview; that render has its own Render final, which continues from the run's NEWEST final (so nothing an earlier final rendered runs or is billed again), one at a time — the run then links the newest as `finalExecution`, and the views lay every final of the chain that completed over the run's states, oldest first. A final that failed or was cancelled is neither shown nor continued, even where it completed its render before a node after it failed: `finalExecution` reports it with its `status` and `errorMessage`, the views show the states under it (its render's Preview again), and the next Render final continues from the newest final that completed — or from the run's own execution when none did. Edits stored on the nodes a final completed are dropped once it has completed, since its results replaced theirs; until then, after a final that failed, and on any node it did not complete, they stay. A state the final completed carries `"fromRenderFinal": true`. A node with Review before render on — [Tighten Episode](./nodes/processing-video/tighten-episode.md#review-before-render), [Trailer](./nodes/processing-video/episode-trailer.md#review-before-render), [Clip Pack](./nodes/processing-video/clip-pack.md#review-before-render) or [Speaker Layout](./nodes/processing-video/speaker-layout.md#review-before-render) — is finished the same way, whatever the flag: it holds its own Preview, so name the node itself as `renderNodeId`. The final runs the node and every node after it, once, with the node continuing the run that made its Preview: its render at Final, with the settings that run was built from and the runner's review of its edit (stored on the run as an Edit Plan's is, `nodeStates: { "<node id>": { "editedEdl": … } }`), then what follows the render inside the node (Tighten Episode's captions and music bed; Trailer's intro card and every format; Clip Pack's captions on every clip, each clip rendered at Final), and no use-case fee. (Where the flag is off, the nodes after the node already ran on its Preview in the app run, and run again in the final.) Only a take that is a Preview is finished: a node whose take is Final, or one that ran once per list item, is refused `render_final_not_preview`. Refused before anything is written or billed:

| Status | `error.code` | When |
|---|---|---|
| `400` | `not_a_render` | `renderNodeId` is neither a render node nor a podcast use-case node (Tighten Episode, Chapters, Trailer, Clip Pack, Speaker Layout) of the app |
| `400` | `preview_render_nested` | the app is a component: a nested graph never stops for a review |
| `404` | `not_found` | no such run of yours under this app |
| `409` | `continuation_not_completed` | the run has no execution yet (a draft), or it has not completed |
| `409` | `render_final_not_preview` | with the flag on: the render's take is not a Preview — in the run, or in its newest final (a render set to Final, or one a final already rendered, has no final to render). A Tighten Episode, Trailer, Clip Pack or Speaker Layout node, whatever the flag: its take is not a Preview, or it ran once per list item. A Chapters node has no Preview: always refused |
| `409` | `already_running` | a final of this run is still rendering (its id is in `executionId`) |
| `409` | `use_case_nothing_kept` | a Clip Pack node whose review stored on the run (`nodeStates: { "<node id>": { "editedEdl": … } }`) drops every clip: there is nothing to render. Keep at least one clip in the stored review ("Every clip was dropped in the review: keep at least one clip to render the final.") |
| `400` | `use_case_no_plan` | a Speaker Layout node whose review stored on the run (`nodeStates: { "<node id>": { "editedEdl": … } }`) holds an edit: a Speaker Layout run has no plan, so there is no edit to apply. Refused before anything is written or held ("Speaker Layout has no edit to change — run Render final without one."). Remove the edit from the stored review |
| `400` | `preview_review_required` | with the flag on: without the app page's mark, a final that would stop at another Preview further on |
| `402` | `insufficient_app_credits` | the runner's app credits cannot cover a run |
| `503` | `run_finals_unavailable` | the run's earlier finals could not be read just now: try again (nothing was started) |

<a id="retry-of-a-failed-app-run"></a>**Retry of a failed app run.** A run of a published app that failed is continued from where it stopped, not started over: `POST /v1/app/:slug/runs/:runId/resume` (the app page's **Retry**) runs only the steps the run did not complete, and every step it completed hands on its result, as a [continue-from-failed](#continuing-a-run) does. A step that completed runs nothing and is charged nothing again. A [UGC Clip](./nodes/ai-video/ugc-clip.md) that failed renders only the clips it did not finish: the clips it finished are handed back at no cost, because the Retry is the same run going on and names the same run to the clip route. The Retry runs the app version the run ran, with the inputs the run applied; it takes none of its own. That version must still be the one you are on: send `"version": <n>`, the version starting over would run (the app page sends the version picked, else the latest); without it, the app's latest. When the app has changed since the run (a newer version published, or another version picked), a Retry would continue a snapshot you no longer see, so it is refused with `409 app_run_version_changed`, naming `runVersion` and `appVersion`. To continue on the run's own version anyway, send that version. To run with other inputs or on the app's current version, start the run over instead: the ordinary `POST /v1/app/:slug/run` with the run's `runId` runs every step again, and charges for each. The run's execution moves to the Retry's (`GET /v1/app/:slug/runs/:runId` then shows it, with the completed steps from before), so a Retry of a Retry continues from what the latest one completed. A Retry refused before it started holds nothing, and the next Retry continues from what that one continued. The run's `creditsUsed` (in `GET /v1/app/:slug/runs/:runId`, the run lists and the app's analytics) is the run's total across its attempts: what the failed run spent plus what each Retry spent, kept up to date while a Retry runs. Each attempt's own spend stays on its execution (`execution.totalCreditsUsed` is the current attempt's alone). Starting the run over begins a new total. In the app's analytics (the creator's run counts), a run counts once, by how its latest finished attempt ended (completed or failed; a cancelled attempt changes nothing): a run that failed and then completed on Retry is one successful run, not one failed run and one successful one. A Retry adds no run; the run stays on the day it was first counted, and each attempt's credits count on the day that attempt ended. Starting the run over counts as a new run.

Send `{ "dryRun": true }` (with the same `version`) to learn what a Retry would do without starting anything: `200 { "data": { "runId", "continuesExecutionId", "appVersion", "nodeIds", "steps": [{ "nodeId", "type", "label" }], "estimatedCredits", "reusedClips", "sufficient", "available", "appCreditsAllowance"? } }`. `steps` are the steps that run again, `estimatedCredits` is what the Retry is expected to charge, the creator's fee on the app included (`null` in an edition without credits), and `reusedClips` counts the clips handed back at no cost. A clip counts there only when it is your own finished clip of that very run, checked against your jobs; anything that cannot be checked is priced in full, so the figure may be above what the Retry charges, never below it. `sufficient` says whether your balance and your app credits cover what the Retry holds while its clips render (each clip at twice its price); `appCreditsAllowance` is present only when your app credits are what stops it, so the Retry would be refused `insufficient_app_credits`. The app page always shows this before a Retry starts. Without `dryRun` it answers `202 { "executionId", "runId", "status": "pending", "nodeIds" }`; pressing it twice at once starts one Retry (the second answers `200` with `"deduped": true`), and a press while that Retry is pending answers `409 already_running` naming it. The Retry is the app run going on, not a run beside it: the creator's fee on the app is settled once, on what the Retry runs (a failed run settles none), and like an app run it draws on the runner's app credits. The SDK calls it as [`client.apps.resume`](./sdk-reference.md#resumeslug-runid-opts), the CLI as `nodaro apps run-retry` ([CLI](./cli.md)), and the MCP server as [`retry_app_run`](./mcp/tools.md#retry_app_run), whose `get_app_run` and `diagnose_run` name that call on a failed app run. Refused before anything is written or billed:

| Status | `error.code` | When |
|---|---|---|
| `404` | `not_found` | no such run of yours under this app |
| `404` | `continuation_not_found` | the run's execution is not yours |
| `400` | `validation_error` | a malformed run id or body, or a component's run (it is continued by the run that called it) |
| `409` | `app_run_version_unavailable` | the app version the run ran is no longer available: start the run over to run the app's current version |
| `409` | `app_run_version_changed` | the app is on another version than the one the run ran (`version`, else the latest; both are in the answer as `appVersion` and `runVersion`): start the run over to run it |
| `400` | `continuation_workflow_mismatch` / `continuation_version_mismatch` | the run's execution ran another workflow, or another version of it (rare): start the run over |
| `409` | `continuation_not_failed` | the run did not fail (it completed, or it was stopped): start it over to run it again |
| `409` | `already_running` | the run is still running (its execution is in `executionId`), or it was started again elsewhere meanwhile |
| `409` | `continuation_subset_required` | every step of the run completed: there is nothing left to retry (`400` when the app runs no step at all) |
| `400` | `locked_field` | an input the run applied sets a field the app does not let a runner set |
| `400` | `preview_review_required` | with the preview stop rule on: without the app page's mark, a Retry that would stop at a Preview |
| `402` | `insufficient_app_credits` / `insufficient_credits` | the runner's app credits, or balance, cannot cover the Retry |
| `503` | `billing_unavailable` | billing is briefly unavailable for a workspace run: try again shortly |

Run views carry the runner's own edits of the run's results as `nodeStateEdits`: the one map `PATCH /v1/app/:slug/runs/:runId` sets with `nodeStates`. The PATCH **replaces** that map, so send the whole map — the edits already stored with yours merged in — or the ones you leave out are lost.

| Method | Path | Purpose |
|---|---|---|
| `GET`  | `/v1/api/workflows` | List workflows your token can run. Supports `?limit=` and `?cursor=` pagination. |
| `GET`  | `/v1/api/schema?workflowId=…` | Inspect a workflow's input fields and output handles before running it. Includes `estimatedCredits` (and `estimatedCreditsIsEstimate: true` when a metered LLM node's estimate is in it). A workflow naming an LLM model with no price yet is still described, with `estimatedCredits` omitted and `estimatedCreditsUnpriced: { reason: "llm_model_unpriced", modelId, message }`; its run (`POST /v1/api/run`) is refused `400 validation_error` with `reason: "llm_model_unpriced"` ([A model with no price yet](#a-model-with-no-price-yet-llm_model_unpriced)). |
| `POST` | `/v1/api/run` | Execute a workflow. Optionally pass `inputs` to override input-node values. Supports `?wait=true&timeout=…` for sync mode. |
| `GET`  | `/v1/api/status/:execId` | Poll a running execution. Returns `status`, progress counts, credits used and, once completed, `outcome` (see [Runs that find nothing new](#runs-that-find-nothing-new)). |
| `GET`  | `/v1/api/result/:execId` | Fetch the final outputs once `status` is `completed` or `failed`. |

All responses use the same envelope: success returns the payload directly
(or under `data`), errors return `{ error: { code, message } }`. See
[§8 Errors](#8-error-envelope) for status codes.

The full route handler is at `backend/src/routes/api-tokens.ts`.

### MCP conversations

```
GET /v1/mcp-conversations?month=2026-10&sources=claude,chatgpt
```

Your MCP conversations of one month, newest first. Each is a flow an assistant built
from its steps (see [Your MCP conversations become flows](mcp/conversation-flows.md)).
Authorized by `workflows:read`.

| Query | Meaning |
|---|---|
| `month` | `YYYY-MM`. Default: the latest month that has conversations. |
| `sources` | Comma-separated sources to keep: `claude`, `claude-code`, `chatgpt`, or another client's name in lower case. Default: every source. |

The answer:

- `month`: the month listed.
- `months`: every month that has conversations, newest first, with its count.
- `sources`: the listed month's sources with their counts. A source folds the
  connections of one product together ("Claude Code (nodaro)" and "Claude Code
  (staging)" are one `claude-code` source); `connections` lists them.
- `data`: the conversations. Each one has:
  - `id` and `projectId`: a conversation is a workflow. Open, rename, export, copy or
    delete it with the workflow routes.
  - `name`, `client`, `clientLabel` and `clientName`.
  - `startedAt`, `lastActivityAt`, and `live`: true while its last step is under 30
    minutes old.
  - `firstRequest`: your first request, when the assistant passed it.
  - `nodeCount` and `counts` (`image`, `video`, `audio`).
  - `credits`: charged for its jobs; `null` where credits are not billed.
  - `cover`: `{ url, kind, setByUser }`, the cover you set or else the latest result.

Deleting a conversation (`DELETE /v1/workflows/:id`) deletes its flow. The jobs the assistant
made are not filed in the workflow, so their images and videos stay in your library; runs
started in the editor are deleted with it, as for any workflow. A month's hub cannot be deleted
(409 `mcp_hub`). A personal API key limited to some workflows cannot list conversations (403).

### Moving a workflow between projects

```
POST /v1/workflows/:id/move   { "projectId": "…" }
```

Authorized by `workflows:write` — a move is a workflow write, not a permission
of its own. `PATCH /v1/workflows/:id` with a `projectId` does the same thing
and is decided by the same rule; it remains supported.

You may move work you created. Inside an organization a workspace admin may
also move work between two workspaces they administer — both sides, not one.
A personal project must be your own on both sides: owning the workflow is not
enough to file it in somebody else's project.

| Status | Code | Meaning |
|---|---|---|
| `400` | `validation_error` | The workflow is already in that project |
| `403` | `not_permitted` | Not yours to move, or not yours to move there |
| `404` | `not_found` | No such workflow, or no such project for you |
| `409` | `move_blocked` | The work was created for an assignment |
| `409` | `workspace_archived` | The target workspace is archived |

A move that changes workspace clears the workflow's collaborator grants and
reports them, so you can see what the move cost. Both forms do this; the
`PATCH` form includes the field only when something was actually dropped, so
an ordinary save keeps the response shape it has always had:

```json
{
  "data": { "id": "…", "projectId": "…" },
  "droppedCollaborators": [{ "userId": "…", "name": "Sam" }]
}
```

Those grants are the ones described under [workflow
collaborators](./organizations.md#workflow-collaborators): a move can carry
work out of the reach of somebody who was sharing it, and the response names
who so you can tell them.

Both forms return the same `data`: for `POST /v1/workflows/:id/move`, and for
a `PATCH` that carries a `projectId`, it is the moved workflow as it now
stands. A mover whose access to it, once moved, is below `edit` (a workspace
admin moving a member's work into a workspace whose `admin_access` is `view`,
or a mover left with no access to it at all) receives it as a `view` reader's
`GET /v1/workflows/:id` shows it: without what a `view` reader does not
receive, listed under [reaching one
workflow](./organizations.md#reaching-one-workflow).

**OAuth scope note:** the `workflows:read` scope also gates the broader
workflow REST routes: `GET /v1/workflows` (flat list across all projects),
`GET /v1/workflows/:id`, and `GET /v1/workflows/:id/export` — in addition
to the project-scoped `GET /v1/projects/:projectId/workflows`. If your
OAuth token will call any of these, request `workflows:read` in the
authorization scope.

### External SSO

Two **public** (no-auth) endpoints let a trusted external identity provider
sign a user in. They are the only things mounted under `/v1/sso/`, and only for
`GET`. Full setup — provider config, the assertion contract, and the
account-linking rules — is in [External SSO](./sso.md); it is **off** unless
`EXTERNAL_SSO_PROVIDERS` is configured.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/sso/providers` | Public provider metadata for the login page. Returns `{ "providers": [{ "id", "label", "kind" }] }` — **never** a secret. `{ "providers": [] }` when SSO is off. |
| `GET` | `/v1/sso/:provider` | The exchange endpoint (a **browser redirect** endpoint, not a JSON API). |

`GET /v1/sso/:provider` behaves by what it is called with:

- **Without `?assertion=`** — redirects (`302`) to the provider's `initiateUrl`
  (the login-button entry point), or `400 no_assertion` if none is configured.
- **With `?assertion=<jwt>`** — verifies the assertion (HS256 signature, `aud`,
  `exp`, server-enforced max lifetime, single-use `jti`), applies the
  account-linking rules, mints a one-time Supabase login token, and redirects
  (`302`) to `/sso?sso_token=<token>&next=<same-origin-relative-path>`. The
  browser's `/sso` landing exchanges that token for a session.
- A `?next=` value is honoured only when it is a same-origin **relative** path,
  as a browser would follow it (`//host`, `/\host` and the like name another
  site); anything else falls back to `/projects` (open-redirect guard). The
  landing opens one of the editor's own pages in place and loads any other
  path on the site in full (a page of another product served from the same
  host).

Status codes: `401` (bad or replayed assertion), `403` (`account_exists` /
`email_unverified` / `account_linked_other_provider` /
`account_linked_other_subject` — linking refused; `account_linked_other_provider`
when the email already belongs to an account linked to a **different** identity
provider, which is never re-stamped; `account_linked_other_subject` — *next
release* — when a same-provider assertion for the deployment's billing account
does not carry the subject that first linked it: that account links on its first
verified assertion regardless of `EXTERNAL_SSO_LINK_EXISTING`, an unverified one
is `email_unverified`, and every later assertion must be verified and from the
same subject), `404` (unknown provider), `400`
(`not_assertion_provider` when a native OIDC/SAML provider is hit with an
assertion), `429` (per-IP rate limit). The assertion and the minted token are
redacted from request logs.

The same provider can also sign assertions the deployment's own application
**exchanges for an MCP access token** at `POST /v1/oauth/token`
(`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, RFC 7523), where a
deployment turns that on — see [the assertion exchange](./oauth-flow.md#assertion-exchange).
Such assertions carry the provider's `exchangeAudience`; `GET /v1/sso/:provider`
refuses them (`401 invalid_claims`), and the exchange refuses a sign-in
assertion. A grant obtained that way is listed by `GET /v1/me/connected-apps`
with `"grantedBy": "assertion_exchange"` (absent on every other grant). Its
`scopes` are the grant as the person allowed it; the exchanged tokens use them
without the [consent-only scopes](./oauth-flow.md#consent-only-scopes).

## 4. Worked example: generate an image

End-to-end bash. Assumes you've copied your token into `$TOKEN` and have
a workflow that contains a `text-prompt` input node and a
`generate-image` output node.

```bash
TOKEN="ndr_..."
WORKFLOW_ID="0000-0000-0000-0000"
BASE="https://nodaro.example.com"

# 1. Discover the workflow's input shape (optional but useful).
curl -s -H "Authorization: Bearer $TOKEN" \
  "$BASE/v1/api/schema?workflowId=$WORKFLOW_ID" | jq .

# 2. Kick off an execution with an input override.
EXEC=$(curl -s -X POST "$BASE/v1/api/run" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
        \"workflowId\": \"$WORKFLOW_ID\",
        \"inputs\": {
          \"text-prompt-1\": { \"text\": \"a cat at sunset\" }
        }
      }" | jq -r .executionId)

echo "Execution: $EXEC"

# 3. Poll until done.
while true; do
  STATUS=$(curl -s -H "Authorization: Bearer $TOKEN" \
    "$BASE/v1/api/status/$EXEC" | jq -r .status)
  echo "Status: $STATUS"
  case "$STATUS" in completed|failed|cancelled|timed_out|discarded) break;; esac
  # Only completed/failed executions have a /result payload; for the other
  # three read errorMessage from the /status response instead.
  sleep 5
done

# 4. Fetch the result.
curl -s -H "Authorization: Bearer $TOKEN" \
  "$BASE/v1/api/result/$EXEC" | jq .
```

A successful `result` response looks like:

```json
{
  "executionId": "…",
  "status": "completed",
  "outcome": "succeeded",
  "creditsUsed": 4,
  "durationMs": 12450,
  "errorMessage": null,
  "outputs": [
    {
      "nodeId": "generate-image-1",
      "label": "Generate Image",
      "type": "image",
      "url": "https://…/output.png"
    }
  ]
}
```

The `inputs` object is keyed by **node ID** (or, as a convenience, by
**unique node label**). The inner key is the input field for that node
type — the schema endpoint tells you what to use.

## 4b. Identifying your client (optional)

Send an `X-Nodaro-Client` header and Nodaro records it as the origin of every
job the request creates, which is what the admin jobs view groups by:

```
X-Nodaro-Client: sdk/1.10.0
```

Only `sdk/<version>`, `cli/<version>` and `extension/<name>` are recognised
(`extension/<name>` is the label a browser extension sends for itself); any
other value is ignored rather than trusted, since the header is
unauthenticated. `@nodaro/sdk` and `@nodaro/cli` send it automatically — you
only need this when calling the REST API directly. Omitting it is fine; those
jobs are simply recorded as generic API calls.

Browser callers need do nothing — and should NOT send this header. The `Origin`
header already identifies the site, and Nodaro prefers it: it names the product
(`studio.nodaro.ai`) rather than the library. `@nodaro/sdk` omits the header
automatically when it runs in a browser, so a page never depends on the header
being allowlisted server-side.

## 4c. Selecting a workspace (Cloud, organizations)

Accounts that belong to an organization can work inside one of its workspaces.
Send the workspace's id and the request is scoped to it:

```
X-Nodaro-Workspace: 6f1e6b4c-6a4e-4b7b-9d2a-2f0f0a1d9c34
```

The header does two things, and only these two: it decides **which workspace a
list returns** and **where a create lands**. It never grants access. Reading,
updating, deleting or running something you name by id is decided by that
object's own workspace, so a forgotten header cannot hide your work and a
forged one cannot reach anyone else's.

Send it only for a workspace you belong to. Anything else — a workspace you are
not a member of, one that does not exist, or one whose organization is not
active — is refused with `403 not_a_member`; a suspended membership with
`403 member_suspended`; a value that is not a uuid with `400 validation_error`.
Omit it and you are working in your personal space, exactly as an account with
no organization always does.

Two exceptions exist so a stale selection can never lock you out: on
`GET /v1/me` and `GET /v1/workspaces` (and when accepting an invitation) a
workspace you can no longer select is treated as if you had sent nothing, and
the call succeeds. Those are the endpoints that tell you which workspaces you
may select, so clear a cached selection when they stop listing it.

An API token may be bound to one workspace; it then behaves as if it sent this
header on every request, and an explicit header naming a different workspace
is refused with `400 token_workspace_mismatch`.

Bind or unbind with `PATCH /v1/api-tokens/:id`. Token management is
JWT-only: send your signed-in session's Supabase JWT, not an API token — a
personal token or OAuth app token is refused with `403 forbidden` ("API
token management is only available from a logged-in session.").

```bash
# bind
curl -X PATCH https://app.nodaro.ai/v1/api-tokens/$TOKEN_ID \
  -H "Authorization: Bearer $SESSION_JWT" \
  -H "Content-Type: application/json" \
  -d '{"workspaceId":"6f1e6b4c-6a4e-4b7b-9d2a-2f0f0a1d9c34"}'

# unbind
curl -X PATCH https://app.nodaro.ai/v1/api-tokens/$TOKEN_ID \
  -H "Authorization: Bearer $SESSION_JWT" \
  -H "Content-Type: application/json" \
  -d '{"workspaceId":null}'
```

You may bind a token only to a workspace you could select with the header;
anything else is refused the same way the header is. Unbinding is always
allowed. The binding is returned as `workspaceId` when you list your tokens.

### Where a create lands

Inside a workspace, a create that names no project lands in **that
workspace's** project, never your personal one. If the workspace has no
project yet the create is refused with `409 workspace_has_no_default_project`
rather than guessing — name a project explicitly and it will succeed.

A project you name must belong to the workspace you are working in. One that
belongs to a different workspace, or to your personal space, answers
`404 Project not found` — the same answer a project that does not exist gets,
so the header cannot be used to discover what exists.

Creating a **project** inside a workspace may be restricted to its admins. When
it is, members get `403 project_create_not_allowed`.

### Archived workspaces are read-only

Archiving a workspace keeps everything in it readable and stops new work being
added. Lists behave normally. Every create — a project, a workflow, an import,
a sub-workflow — answers `409 workspace_archived`, as does moving work **into**
it. Moving work **out** of an archived workspace stays allowed: rescuing it is
the reason to open one.

### When the personal space is closed

An organization can require that its members create only inside a workspace.
For those accounts, a create with no workspace selected answers
`403 personal_space_disabled`. Send the workspace header and the same call
succeeds. Accounts that belong to no organization are never affected.

The [SDK](./sdk-reference.md#clientwithworkspaceworkspaceid) sends it for you
— `createClient({ workspaceId })`, or `client.withWorkspace(id)` for a client
scoped to one workspace. The [CLI](./cli.md#working-in-a-workspace) takes
`--workspace`, `NODARO_WORKSPACE`, or a saved profile selection. For the full
organization surface — members, invitations, join codes, the audit log — see
[Budgets and credits](./organizations.md#budgets-and-credits).

The header has no effect unless organizations are enabled on the instance you
are calling; self-hosted builds ignore it.

The organization, workspace and membership endpoints themselves — creating an
organization, adding people, archiving a class — are documented in
[Budgets and credits](./organizations.md#budgets-and-credits).

## 4d. Parameter corrections (`adjustments`)

`POST /v1/generate-image`, `/v1/image-to-image`, `/v1/edit-image`,
`/v1/text-to-video` and `/v1/generate-video` accept a single, model-agnostic
vocabulary for `aspectRatio`, `resolution` and `quality` (and `background`,
`outputFormat`, `gifFrames`, `gifFrameDurationMs` and `svgLevel` on the
image routes) — but no model supports
all of it. Rather than reject a request (a rejection mid-workflow takes every
already-generated, already-billed sibling node down with it), the server
**corrects** the value to one the chosen model accepts and tells you what it
changed:

```json
{
  "jobId": "0f1a…",
  "adjustments": [
    {
      "field": "aspectRatio",
      "from": "3:2",
      "to": "auto",
      "reason": "GPT Image 2 does not support aspectRatio \"3:2\" — using \"auto\" instead. Supported: auto, 1:1, 16:9, 9:16, 4:3, 3:4."
    }
  ]
}
```

- `adjustments` is **absent** when nothing needed correcting — a valid request's
  body is exactly `{ "jobId": "…" }`.
- `/v1/generate-image` can also answer **`warnings`** (`[{ code, message }]`,
  absent when there is nothing to say) for something you asked for that was
  not sent: today `moodboard_images_not_sent`, when some of a
  [moodboard's](./palettes-and-moodboards.md) images did not fit the model's
  reference limit. The run goes ahead; the job keeps the same warnings in
  `input_data.warnings`.
- `to` is absent when the model has no such lever at all and the value was
  dropped (e.g. an `aspectRatio` sent to `recraft-upscale`).
- **Credits are reserved against the corrected values.** A `gpt-image-2-5-flare`
  request for `9:8` + `2K` renders and bills at 1K, because GPT Image 2.5
  renders `9:8` at 1K only (`"GPT Image 2.5 Flare only renders 1K at the \"9:8\" aspect ratio."`).
- **`aspectRatio: "auto"` keeps your photo's shape** on `/v1/image-to-image` and
  `/v1/edit-image`. A model with a native `auto` that keeps the shape receives
  it as is. On a model without one, and on GPT Image 2.6 (`gpt-image-2-6-*`,
  whose own `auto` renders a portrait photo square), the server reads the size
  of `imageUrl` and uses the supported ratio closest to it — a 1104x1472
  portrait sent to `seedream-5-pro-i2i` renders at `3:4`, a 768x1024 one sent
  to `gpt-image-2-6-flare-i2i` at `3:4` — and reports the choice in
  `adjustments`.
  - **GPT Image 2's edit (`gpt-image-2-i2i`)** does the same, choosing from
    the fifteen ratios the model renders, wider than the six it lists:
    `1:1`, `3:2`, `2:3`, `4:3`, `3:4`, `5:4`, `4:5`, `16:9`, `9:16`, `2:1`,
    `1:2`, `3:1`, `1:3`, `21:9` and `9:21`. It takes the closest one that
    renders at the size you asked for. At 2K the model renders none of `5:4`,
    `4:5`, `3:1`, `1:3` and `9:21`; at 4K none of `3:1`, `1:3` and `9:21`.
    So a 512x1112 phone screenshot renders at `9:21` at 1K (or with no size
    named) and at `1:2` at 2K and 4K. The size you asked for, and its price,
    are never changed by this. A ratio you name yourself is still one of the
    six the model lists.
  - If the image's size cannot be read, `auto` falls back to the model's first
    listed ratio, or to the model's own `auto` on GPT Image 2.6 and GPT Image
    2's edit.

  The ratio never changes the price on these models. `auto` stays a choice on
  every model that lists it (`GET /v1/models`); only what is sent changes.
- **`/v1/generate-image` does the same when a photo is wired in**: the photo is
  the first image the request sends the model — `baseImageUrl` (inpaint /
  refine) when set, else the first reference image (`referenceImageUrls`, or
  the first one assembled from `connectedReferences`). Without a photo, `auto`
  on a model without a native one gives its first listed ratio, as before, and
  GPT Image 2.6 receives its own `auto`. A reference moves a `gpt-image-2` run
  onto `gpt-image-2-i2i`, so its `auto` is chosen from the photo as above.
- **No `aspectRatio` on a GPT Image 2, 2.5 or 2.6 edit model, or on MiniMax
  H3 Image's, Seedream 5.5's or FLUX 3 Klein's, is `auto`.** On
  `/v1/image-to-image`, a request to
  `gpt-image-2-6-flare-i2i` (the default), `gpt-image-2-6-sunburst-i2i`,
  `gpt-image-2-6-economy-i2i`, `gpt-image-2-5-flare-i2i`,
  `gpt-image-2-5-sunburst-i2i`, `gpt-image-2-i2i`, `minimax-h3-image-i2i`,
  `seedream-5-5-i2i` or `flux-3-klein-i2i` that names no ratio runs exactly as
  one that sends `"auto"`, instead of the model's 16:9 default: GPT Image 2.5
  receives its own `auto`, MiniMax H3 Image its own `auto`, which follows the
  first image, Seedream 5.5 its own `auto` (KIE's default there), FLUX 3 Klein
  its own `auto`, the first image's shape, and GPT Image 2 and 2.6 the ratio
  closest to the photo, as above.
  The job records the ratio sent. It costs the same: these models price by
  quality, size and the number of input images, not by ratio, and render every
  size at `auto`. Every other model keeps its own default when no ratio is
  named.
- **`outputFormat`** (`png`, the default, `jpeg`, `webp`, `gif`, `svg`, on the
  models that list `outputFormats`) is corrected the same way, and so are the
  levers that follow it:
  - With `gif` (2 to 16 square frames of 512×512), `aspectRatio` becomes `1:1`
    and `resolution` is dropped, each reported (an `auto` ratio is not);
    `gifFrames` (2–16, 9 by default) and `gifFrameDurationMs` (20–2000 ms in
    steps of 10, 200 by default) are moved inside their range and onto the
    step, reported, and recorded on the job when not named.
  - With `svg`, `svgLevel` (`standard`, the default, `detailed`, `max`) is
    snapped the same way, and a `background` other than `auto` becomes `auto`
    (an SVG takes no background setting).
  - A `transparent` background is kept only with `png` and `webp`: with `gif`
    or `jpeg` it becomes `auto`, reported, and the size is not moved to 1K.
  - A format the model does not write moves to the model's first; a model with
    no formats drops the field. A GIF's or an SVG's levers sent with another
    format are ignored without an adjustment.
  - **A mask with `gif` or `svg` is a `400`** (`maskUrl` on either route), before
    anything is reserved.
  - The price follows: PNG, JPEG and WebP share one price; a GIF is priced by
    quality and band of frames (2–8, 9–12, 13–16) and an SVG as the PNG at its
    size plus its level ([Generate Image › Formats](./nodes/ai-image/generate-image.md#formats-png-jpeg-webp-gif-and-svg)).
  - The job's `output_data` names the stored file's type (`imageMimeType`:
    `image/jpeg`, `image/webp`, `image/gif`, `image/svg+xml`), its `width` and
    `height`, and for a GIF or an SVG a PNG still (`thumbnailUrl`). An SVG is
    sanitized before it is stored; one that cannot be read safely fails the job,
    refunded.
- **`maskUrl` on `/v1/image-to-image`** (white = the area to change, black =
  keep) is the model's own inpainting mask on
  `ideogram-edit`, `flux-fill`, `gpt-image-2-6-flare-i2i` and
  `gpt-image-2-6-sunburst-i2i`, the models whose `GET /v1/models` entry lists
  the `mask` feature; other models ignore it.
  - On GPT Image 2.6 the rest of the picture is kept exactly as it was. The
    model redraws the whole picture, so the source (`imageUrl`) is pasted back
    everywhere outside the mask, with a soft edge a few pixels wide inside the
    painted area. The result is `imageUrl`'s size, in the format asked for (a
    PNG keeps the source's own pixels outside the mask; a JPEG or WebP is
    encoded once more), and the job's `output_data.maskComposited` is `true`.
    Grey in the mask is a partial change, so a soft edge stays soft.
  - On GPT Image 2.6 the size and shape follow the photo: any `aspectRatio`
    is replaced by `auto` (the supported ratio nearest the photo), and
    `resolution` by the size (`1K`, `2K` or `4K`) whose long side is nearest
    the photo's, by the model's own size table. The run is priced at that
    size (the credit check and the charge read the photo's size once, before
    the check), and both changes come back in `adjustments`. If the photo's
    size cannot be read, the `resolution` asked is kept.
  - A mask costs nothing extra: the run is priced as the same edit without
    one at that size, and the mask is not counted as an input image.
- The per-model option lists are in `GET /v1/models`; a workflow saved through
  the API or MCP is corrected the same way at write time — except `auto` on a
  generate-image, image-to-image, modify-image or edit-image node, which is
  kept and resolved against the photo when the workflow runs.

### On the video routes

`/v1/text-to-video` and `/v1/generate-video` return `adjustments` in the same
shape. `/v1/generate-video` reports each correction **twice** — once in
`adjustments` (structured: `field`, `from`, `to`, `reason`) and once in its
existing `warnings` array (the `reason` prose only, alongside any non-parameter
warning such as `voice_unsupported_for_provider`). Read `adjustments` when you
need to know *which* lever moved; the two never disagree.

Three video-specific rules:

- **An off-list value snaps to the NEAREST option, never the cheapest or the
  first.** A `4k` request on a model that tops out at 1080p renders 1080p (not
  the 480p floor), and a portrait `9:21` becomes `9:16` (not landscape `16:9`).
- **An omitted `resolution` is sent at the band it is priced at.** Where the
  platform declares a model's default band, that band is what you are billed for
  *and* what the provider is asked for — the request no longer leaves the field
  unset for the provider to fill with something else. The value is echoed in the
  job's `input_data`, so you can always see what was actually sent.
- **Spelling is canonicalised before pricing.** `4K` is read as `4k`, so it
  prices and renders the 4K band rather than silently falling back.

A few models **ignore** an unsupported resolution and render a fixed default
instead of the nearest band — `minimax-h3` renders 2K for anything that is not
`768P`, the `wan-3` and `happywan` families, `vidu-q4`, `kling-4` / `kling-4-keyframes` / `kling-4-flash` and `pixverse-v6-max` render 720p, `ltx-2.5-fast` / `ltx-2.5-pro` and `magi-2` render 1080p, and `grok-imagine-video-1.5` renders 480p (all described under
[Seedance 2 video capabilities](#seedance-2-video-capabilities)).
For those the correction targets the band the provider will actually produce, so
the price still matches the render. Each such model declares this in the catalog
via `unlistedResolutionRendersAs`, which is what `GET /v1/models` reflects.

**Duration is billed for the length the model renders.** A video request that
sends no `duration` renders — and is charged for — the model's own default
length, `defaultDuration` in `GET /v1/models` (Seedance 2 / Fast / Mini and
Seedance 2.5 8 s, Grok Imagine 6 s on `grok-i2v` and 8 s on 1.5, Hailuo 6 s,
Kling 5 s, LTX 6 s), never a flat 5 s; that length is sent to the provider, so
what you are charged for is what is rendered. A `duration` the model does not
offer is moved to the nearest length it does (a tie goes to the shorter one) and
reported in `adjustments`: a 7 s request on Kling renders and bills 5 s, a 7 s
request on an LTX 2.3 model renders and bills 6 s.

`duration: -1` means **Auto** on the models that support it (the Seedance 2
family and HappyWan — `autoDuration: true` in `GET /v1/models`): the model picks the clip
length, which is the source clip's length when it edits a reference video. An
Auto run reserves credits for the model's longest clip — or, with measured
reference videos, for the longest reference video's length rounded up to a whole
second plus one second (never above the model's longest clip; the model may edit
any of the reference videos) — and is refunded down to the length actually
delivered. A request that declares `referenceTaskType: "reference"` (see
[Seedance 2.5 reference task type](#seedance-25-reference-task-type)) with an
Auto length is reserved at the longest output the model can make, and charged
what it makes. On HappyWan (`happywan` / `happywan-prime`) an Auto run is
held at 45 s, its longest clip, and charged for the whole seconds delivered.
On any other model `-1` is ignored and the model
renders its default duration.

## 4e. Generation sessions

A creation tool (an image, video or music maker built on the API) can keep
its work in **sessions** inside **projects**: Project → its sessions → each
session's items, the same on every device. Nothing is stored app-side.

```bash
# 1. Open a session, optionally inside one of your projects.
SESSION=$(curl -s -X POST "$BASE/v1/sessions" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"projectId":"<project-id>","tool":"create-image","title":"Beach"}' | jq -r .data.id)

# 2. Generate inside it: send `sessionId` beside the usual params.
curl -s -X POST "$BASE/v1/generate-image" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"prompt\":\"a red car\",\"sessionId\":\"$SESSION\",\"origin\":\"create-image\"}"

# 3. The session's feed, newest first.
curl -s "$BASE/v1/sessions/$SESSION/items" -H "Authorization: Bearer $TOKEN"
```

| Route | What it does |
|-------|--------------|
| `POST /v1/sessions` | Create. Body: `tool` (required — lowercase letters, digits and dashes, at most 40), `projectId?` (one of your projects), `title?` (at most 200). |
| `GET /v1/sessions` | Your sessions, newest first. Query: `projectId` (`none`: the sessions with no project), `tool`, `includeArchived=true`, `limit` (1–100, default 50), `cursor`. Each carries `itemCount` (its live items), `removedCount` (its items in the Trash), `coverJobId` and up to four `previewUrls`: the cover's image first when one is set, then its newest completed items. |
| `GET /v1/sessions/:id` | One session. |
| `PATCH /v1/sessions/:id` | `title` (`null` = untitled), `archived`, and `coverJobId`: one of the session's items to lead its previews (`404` if it is not an item of this session), or `null` to go back to automatic. A session's **project is fixed** at creation. |
| `DELETE /v1/sessions/:id` | Deletes the session and its links. Its jobs are kept, and stay in every other session that holds them. |
| `GET /v1/sessions/:id/items` | The feed: every live item, born in the session or imported, newest first. `removed=true`: the items removed from it (its part of the Trash), newest removal first. Each item: `jobId`, `addedAt`, `removedAt` (`null` when live), `imported`, `importedFrom { sessionId, title }`, and `job` in the same shape `GET /v1/jobs/:id` returns. An item whose job you deleted is in neither list. Paged with `limit` / `cursor`. |
| `POST /v1/sessions/:id/items` | **Import** `{ "jobIds": [...] }` (1–100) — a link, never a copy. All-or-nothing: if any id is not one of your jobs, or is deleted, nothing is imported (404). Items already in the session are left as they are; an item removed from it comes back where it was. Answers `{ imported, requested }`. |
| `DELETE /v1/sessions/:id/items/:jobId` | **Remove** one item from this session: it goes to the Trash, and stays there until you restore it or delete it for good — there is no automatic cleanup. Only the link moves: the job, and every other session holding it, stay. `?forever=true` deletes an item already removed for good (the job still stays); on a live item it answers `409 not_in_trash`. |
| `POST /v1/sessions/:id/items/:jobId/restore` | Bring a removed item back, where it was. |
| `POST /v1/sessions/:id/items/move` | **Move** `{ "jobIds": [...], "fromSessionId": "…" }` (1–100) into this session, in one transaction: this session gets them (born-in stays born-in, else imported from the source) and the source keeps them as removed items, so the move is undone from the source's Trash. All-or-nothing: if any id is not a live item of `fromSessionId`, nothing moves (404). Answers `{ moved }`. |

**Which generation routes take `sessionId`:** every route that creates a job
(`generate-image`, `generate-video`, `text-to-video`, `text-to-speech`,
`generate-music`, …). It must be one of **your** sessions, on the side of the
workspace line the request is on (see 4c) — otherwise the request answers
`404` and nothing is created or charged. The job's `session_id` is set once,
when it is created, and shows on `GET /v1/jobs/:id` and `GET /v1/jobs`. Runs of
a workflow are never filed in a session.

**Moving work between projects:** a session's project is fixed, so an item
moves to another project by moving into one of its sessions
(`POST /v1/sessions/:id/items/move`). To keep it in both, import it instead.

**Where a job is now:** `GET /v1/jobs` takes `projectId=<id>` (the jobs a
session of that project holds now), `projectId=none` (the jobs a session with
no project holds) and `inSession=false` (**General**: the jobs no session holds
now, whatever session they were born in) or `inSession=true`; each job is
listed once, however many sessions hold it. `withSessions=true` adds
`sessions: [{ id, title, projectId }]` to each job — the sessions it is in, for
an "everything in this project" view. `projectId` cannot be combined with
`inSession=false` (400). All of them combine with `type`, `status` and the
other filters.

#### The Trash

Removing an item from a session and deleting a job both go to the **Trash**:

- **A removed item** stays until you restore it
  (`POST /v1/sessions/:id/items/:jobId/restore`) or delete it for good
  (`DELETE …/items/:jobId?forever=true`). The job itself is never deleted by a
  removal; an item in no live session shows in General.
- **A deleted job** (`DELETE /v1/jobs/:id`) disappears from every read — job
  lists and reads by id, status polls, the gallery, session feeds and previews,
  MCP tools and the CLI — and stays restorable for 30 days
  (`POST /v1/jobs/:id/restore` puts it back in every session it was in). After
  30 days it is deleted for good, as a delete always was (the job and its private media; a copy saved to the Library stays). Its stored files go with it unless something still uses them: its preview, images, thumbnails, audio and other result files stay while a Library item, a workflow (or a copy or saved version of one), a published app, a run's history, a character or other entity, another job, a video-editor project (anyone's), or a job or run still in progress names them; a video's kept original (`originalVideoUrl`) stays while a Library item of that video, another job or a run still in progress uses it. A removed file's size comes off your storage use once: a file a Library item was counted for comes off when you delete that item, and every other file (a thumbnail, a by-product, a step's result) when the job's delete removes it. The result files (everything but the kept original) are removed only on a deployment that has turned this on (`DELETED_JOB_FILE_REMOVAL=on`, see [deployment](./deployment.md)); where it is off they stay in storage and nothing comes off your storage use for them. `DELETE /v1/jobs/:id?forever=true`
  deletes a job already in the Trash for good now, and answers `409 not_in_trash`
  for a live one. A job that is still running keeps running — cancel it first.
  Nothing is refunded on a delete or when it is deleted for good. OAuth apps need
  `assets:write` to delete or restore a job.

`GET /v1/trash` lists it, newest first, one page at a time (`limit` 1–100,
default 50, `cursor`): `{ kind: "removed", removedAt, session: { id, title,
projectId }, job }` and `{ kind: "deleted", deletedAt, purgeAt, job }`. A removed
item whose job you also deleted is listed once, as the deleted job. Scope it with
`projectId=<id>` (that project's sessions' removed items, and deleted jobs a
session of it held), `projectId=none` (the sessions with no project, and
General), `tool` (what a session of that creation tool holds or held) and
`type` (the job's `input_data.type`, comma-separated). A job no session ever
held has no tool, so `tool` leaves it out: filter by `type` alone (your tool's
job types) to include deleted jobs that were never in a session. Deleting a session
deletes its removed items with it.

**Pre & post text and `origin` on `generate-image`:** `promptPrefix` /
`promptSuffix` wrap the prompt the same way they wrap an AI prompt node's (a
preset's words); together with the prompt they may not exceed the prompt
limit. `origin` (your app's slug — lowercase letters, digits and dashes,
starting with a letter or digit, at most 40 characters) is stored on the job
(`input_data.origin`) and is what `GET /v1/jobs?origin=` filters on. **Every
route that creates a job takes it** — image, video, speech, music, sound,
lip-sync, upscale, the character / location / object generations, … — the
same way `sessionId` works: the platform stamps it on the job, whatever the
route. A value that is not a slug answers `400 validation_error` and nothing is
created or charged. Runs of a workflow carry none.

**`userPrompt` on `generate-image`:** when `prompt` is a version your app
expanded (filled-in fields, resolved references), send the text as your user
typed it as `userPrompt`. It is stored on the job (`input_data.userPrompt`) to
show what the user wrote, and never sent to the model; it defaults to `prompt`.

**Scopes (OAuth apps):** reading sessions needs `jobs:read`; creating, editing,
importing and removing need `assets:write` — and so does sending `sessionId`
with a generation request (without it the request answers `404`). A personal API key limited to some
workflows cannot reach these routes.

## 4f. Applying a preset on `/v1/generate-image` (`presetId`)

`POST /v1/generate-image` takes `presetId` — a factory id such as
`generate-image/cinematic-still` (list them with `GET /v1/node-presets/factory?nodeType=generate-image`)
or one of your own presets — and applies it the way the editor applies it to a
Generate Image node, so the job is the one the editor's Run would send:

- the preset's prompt and pre/post text (`promptPrefix` / `promptSuffix`);
- `{name || default}` placeholders filled with their defaults;
- its `style` folded into the prompt;
- its negative prompt sent natively on a model that takes one, and folded into
  the prompt as an "Avoid:" line on every other model;
- its levers, and the editor's defaults for the ones it leaves unset (model
  `gpt-image-2`, ratio `16:9`) — the same model and price as in the editor.

Fields you send override the preset, as an edit on the applied node would: your
`prompt` replaces the preset's and is wrapped in its pre/post text; `provider`,
`aspectRatio`, `resolution`, `quality`, `negativePrompt`, `style` and the rest
replace the preset's values. References, `sessionId`, `origin` and the other
fields are kept.

A placeholder with no default (`{BRAND}`, `{TEXT}`) has nothing to fall back
on: send its value in `presetVariables`, e.g.
`{ "presetId": "generate-image/logo-wordmark", "presetVariables": { "BRAND": "Acme" } }`.
Without it the route answers `400` with `code: "preset_variables_required"` and
`tokens: ["BRAND"]`. An unknown `presetId` answers `404 preset_not_found`. The
credit check prices the request after the preset is applied. The job records the
id as `input_data.sourcePresetId` (not `presetId`); `presetVariables` is not
stored. A preset combines with
`count` and `models` — several images in one call, see
[§ 4g](#4g-several-images-in-one-call-count-models).

**Labelling a job (`sourcePresetId`).** An app that applies a preset itself, and
so sends the finished request without `presetId`, can send
`"sourcePresetId": "generate-image/character-pack-video"` (1–200 characters). It
is a label only: it applies nothing, is not checked against the presets that
exist, and changes neither the prompt, the price nor what the model receives. It
is kept on every job the request makes and returned in `input_data` by
`GET /v1/jobs` and `GET /v1/jobs/:id` (not by `/status`). With `presetId`, the id
applied is recorded instead. Jobs made before this have no label. It is the
caller's own word, so do not base access or price on it.

A preset call cannot use one of your own palettes or moodboards yet: when its
`direction` names one (`"palette:<id>"`, `"moodboard:<id>"` — sent by you, or
saved in the preset) the route answers `400 validation_error` with `field`
naming the key, before anything is created or charged. See
[Palettes and moodboards](./palettes-and-moodboards.md).

## 4g. Several images in one call (`count`, `models`)

`POST /v1/generate-image` can make several images at once:

- **`count`** (1–4): that many images of one model. Each image is **its own
  job**, one image per job.
- **`models`** (2–4 distinct image model ids — the same ids `provider` takes —
  *instead of* `provider`): the same request on each model. Each model's
  levers are fitted to it exactly as on a single call naming it, and what was
  corrected is reported per model.
- With both, `count` is per model: `models: ["gpt-image-2", "flux-2-max"],
  count: 2` makes four images. At most 8 images per request.

```bash
curl -s -X POST "$BASE/v1/generate-image" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: 0f8e6c1a-try-1" \
  -d '{"prompt":"a lighthouse at dusk","models":["gpt-image-2","flux-2-max"],"count":2,"seed":41}'
```

```json
{
  "jobId": "…first job…",
  "jobIds": ["…", "…", "…", "…"],
  "batchId": "6b1f7e2a-0c4d-5e8f-9a1b-2c3d4e5f6a7b",
  "groups": [
    { "model": "gpt-image-2", "jobIds": ["…", "…"], "credits": 120 },
    { "model": "flux-2-max", "jobIds": ["…", "…"], "credits": 180,
      "adjustments": [{ "field": "resolution", "from": "1K", "to": "2 MP", "reason": "…" }] }
  ],
  "totalCredits": 300
}
```

(The credit figures above only show the shape; each image is charged what a
single call for it costs.) Without `count` / `models` — or with `count: 1` —
the answer is the usual `{ "jobId" }`, unchanged. `jobId` is always the first
job, so code that reads it keeps working.

**A set from one job (`imageSetCount`).** On a model that makes sets (Kling
Image 4.0, `kling-image-4`), `imageSetCount` (2–10) asks ONE job for a
coherent set of that many images: the answer is the usual `{ "jobId" }`, and
the job's output carries every image (`imageUrl` is the first, `imageUrls`
all of them). The job is held at the price of the images asked (a set of
two at 2K holds **64 credits**<!-- credits: kling-image-4:2K:x2 -->, a set of
ten **319 credits**<!-- credits: kling-image-4:2K:x10 -->) and charged for the
images it stores; a picture that cannot be stored is left out (`imagesNotSaved`
on the job) and not charged, and a set none of whose pictures can be stored
fails and is refunded. On any other model, and with a `maskUrl`, the set is dropped and the
correction is reported in `adjustments`; `imageSetCount` and a `count` above 1
together are a `400 validation_error`. `1` is one image.

**Named subjects on a flat request (`referenceCharacters`).** On Kling Image
4.0 a character sent with 2 to 4 of its images goes as one named subject and
costs one input item. A structured request (`connectedReferences`) is grouped
from its entries; a flat request (a prompt you assembled, flat
`referenceImageUrls`) can say which character each reference came from:
`referenceCharacters: [{ url, characterSlug, defaultName?, variantSlug?,
description? }]`. It changes neither the prompt nor the images sent, and other
models ignore it.

- **Credits: the batch as a whole, or not at all.** A batch costs the sum of
  its jobs. The balance is checked against that sum before anything is
  created — short, the request answers `402 insufficient_credits` with
  `required` = the batch's total, and nothing is created. The jobs are then
  created, charged and queued together: if a charge fails part-way (the
  balance moved in between), the jobs already created are refunded and
  removed before the answer, which is that charge's error. If the jobs
  cannot be queued to start, they are refunded and removed the same way and
  the request answers `500 internal_error`; a retry with the same key starts
  the batch again. Rarely, the jobs did reach the queue and only the queue's
  answer was lost: an image a worker has already started is then neither
  refunded nor removed. When some did start, the `500` names them in
  `error.startedJobIds`, and a retry with the same key returns those and
  starts only the rest; when all did, the request is answered as usual.
- **Idempotency, per image.** With `Idempotency-Key: K`, image *i* is keyed
  `K:i`. Repeating the request with the same key returns the same job ids and
  never charges a job twice. When every job exists and is paid for, the repeat
  is answered from those jobs before any balance check (`deduped: true` and
  `X-Dedup-Hit: 1`), so it cannot answer `402` even if your balance has dropped
  since; a paid job that never reached the queue is queued again. A batch that
  was only partly created is completed: the balance is checked against the
  images still to pay for, only those are created and charged (the answer then
  has no `deduped`), and each is the same image it would have been. Two requests with
  the same key at once do not split the batch between them: the second waits
  for the first and then returns its jobs, or answers
  `409 batch_in_progress` if the first is still working after 15 seconds (retry
  it). A key belongs to one request: repeating it with a different body while
  any of its images still waits, or on a different route (the key already
  belongs to that route's jobs), answers `422 idempotency_key_reused`, and
  nothing is charged or queued. Without a key, every request is a new batch.
- **Seeds.** With `seed`, image *i* of each model gets `seed + i` — one seed
  for every image would draw the same image each time.
- **With a preset** ([§ 4f](#4f-applying-a-preset-on-v1generate-image-presetid)):
  `count` makes N images of the preset's request. With `models` the preset is
  applied once **per model** — that model as the edit on the applied preset —
  so each model gets the editor's request for it (a negative prompt sent
  natively where the model takes one and folded into the prompt where it does
  not, that model's reference limit and levers), each fitted and priced as a
  call naming it.
- **Finding a batch later.** Every job of the batch carries the same
  `input_data.batchId` (and its position, `input_data.batchIndex`):
  `GET /v1/jobs?batchId=<id>` lists them. Each job also carries the request's
  `origin` and `sessionId`, like any job.
- **Refused before anything is created (`400 validation_error`):** `count`
  outside 1–4, fewer than 2 or more than 4 `models`, a repeated or unknown
  model, `models` together with `provider`, more than 8 images. A model the
  deployment does not offer answers `403 model_not_available`.

## 4h. Share links

Anyone signed in can share **one result** (a job), a **generation session** or
a **project** by an unguessable link, **view only**. The link shows the
result(s), the prompt as it was written, the model and the settings. With
**allow copy** on, it also hands out the reference files the result was made
from. Each item has one link: turning it off makes it answer `404`, and
turning it on again brings back the **same** token, so a link handed out
before works again.

```bash
# Turn the link of one of your jobs on (allowCopy omitted: kept; false on a new link).
TOKEN=$(curl -s -X PUT "$BASE/v1/shares" \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"kind":"job","targetId":"<job-id>","shared":true}' | jq -r .data.token)

# What the link shows — no credential needed.
curl -s "$BASE/v1/public/shares/$TOKEN"
```

| Route | What it does |
|-------|--------------|
| `GET /v1/shares?kind=&targetId=` | Your link for one of your items: `{ data: Share \| null }` (`null` when it was never shared). `kind`: `job`, `session` or `project`. `404` when the item is not yours. |
| `PUT /v1/shares` | Body `{ kind, targetId, shared, allowCopy?, locale? }`. The first call makes the link; later calls keep its token. `allowCopy` omitted keeps its current value. `locale` is the interface language the link is shared in (`en`, `de`, `es`, `he`, `ja`, `ko`, `pt-BR`, …; `he-IL` reads as `he`): the link's preview card is written in it. Omitted, the link keeps the language it has (English on a new link); an id the server does not know is ignored, never a `400`. Answers `{ data: Share }`. Turning a link off always works; turning one on answers `422 share_not_allowed` with a `reason` when the item cannot be shared now (below). `404` when the item is not yours. |
| `GET /v1/public/shares/:token` | **No credential.** What the link shows: `{ data: { kind, allowCopy, job? \| session? \| project? } }`. |
| `GET /v1/public/shares/:token/items` | **No credential.** A shared session's results, newest first: `{ data: SharedJob[], nextCursor }`. For a shared project, `sessionId` (one of the sessions the link lists) is required (`400` otherwise). `limit` 1–100 (default 50), `cursor`. A page may hold fewer than `limit`: follow `nextCursor` until it is `null`. |

`Share` is `{ token, kind, targetId, shared, allowCopy, createdAt, updatedAt,
locale }` (`locale` is `null` for English, and on a server before the language
was kept).
A shared **job** is `{ id, type, mediaKind, outputUrl, outputUrls?, width?,
height?, durationSec?, title, songTitle?, toolName, coverUrl, createdAt, prompt,
displayPrompt, negativePrompt?, model, settings, references?, trend? }`:

- `toolName` is what a person calls the tool that made it (`"Song Mashup"`,
  `"Text to Speech"`, `"Image to Video"`), never a model's or a vendor's name;
  `null` for a tool with no public name. `songTitle` is a song's own title (of
  the take `outputUrl` names), when it has one.

- `prompt` is the prompt as it was written (`userPrompt` when your app sent
  one), exactly as sent. `displayPrompt` is the same prompt as a person reads
  it: each reference token becomes the name on its pill — `@<slug>:<N>` (with
  its role, variant or `~lock`) the name of the reference it names in
  `connectedReferences` / `describedReferences`, else the slug made readable
  (`@image-1:1` → `@Image 1`); `{video:N:label}` / `{audio:N:label}` /
  `{image:N:label}` → `@label`. Only names come from the references, never an
  address or an id. Both are `null` for a trend run; `model` is the public model id and its name (`null` for a model the
  public catalog does not list) — never the provider a model runs on.
- `settings` is the job's input without the prompt and model fields, without
  anything internal (ids of rows, credits and prices, webhooks, the provider,
  tokens, storage keys, error text) and without **any value that is an
  address or an id** — a link, a uuid, a path or storage key, a host or file
  name, an email, a long id or hash — whatever its field is called. A nested
  object that held one (an image and its role, a mention and its character) is
  left out whole.
- `references` (`[{ url, kind }]`, https files only, never an address that
  carries a signature, a token, a key or a password, at most 32) is there only
  when the link allows copying.
- A **trend run** shows as `trend: { slug, name }` with `prompt: null`, empty
  `settings` and no `references`.

A shared **session** is `{ title, tool, createdAt, itemCount }`; a shared
**project** is `{ name, sessions: [{ id, title, tool, itemCount, coverUrl }] }`
— its personal, unarchived sessions that show at least one result, most
recently active first, at most 200. `itemCount` counts only what the link
shows; `coverUrl` is the session's cover when it is shown, else its newest
shown image.

**What a link shows, and what it never shows.** Only finished results of the
link's owner that the platform would let anyone see. Not shown — and refused
when you turn a link on for it (`422 share_not_allowed`, `reason`):

| `reason` | |
|---|---|
| `not_completed` | The job has not finished, failed or was cancelled. |
| `no_media` | It made no image, video or sound. |
| `private_output` | It is kept private: made from private inputs, a preview render, or work done in a workspace. |
| `content_filtered` | Its prompt or name trips the content filter that keeps work out of the public gallery. |
| `restricted` | An administrator restricted it. |
| `workspace` | A session or project of a workspace: work in a workspace is never public. |
| `sharing_disabled` | This deployment does not allow public work: no link opens there. |

A job in the Trash, an item removed from its session, a step of a larger run
(a child job) and a deleted session or project are never shown; neither is
anything of an account that is blocked. All of this is decided again on every
read, so a result that is moved to the Trash or restricted after it was shared
stops showing at once — its link answers `404` (a session's link simply stops
listing it). The public reads are never cached (`Cache-Control: no-store`)
and are limited per network: 60 a minute for a link, 120 for its items
(`429 rate_limit_exceeded`). A link to a job you moved to the Trash keeps its
state: `GET /v1/shares` still reads it and `PUT … shared: false` turns it off,
so it does not come back on when the job is restored; it cannot be turned on
while the job is in the Trash. A session that is archived still opens through
its own link, but a shared project lists only its unarchived sessions.

**Paging the items.** A result the link may not show is skipped, and the page
reads on to fill `limit`. `nextCursor` is always the position of the last
result shown, never of one left out, so walking the pages reveals nothing
about what is hidden.

**Scopes (OAuth apps):** reading your link needs `jobs:read`; turning one on
or off needs both `assets:write` and `jobs:read` (the token it hands back
reads what the link shows). A personal API key limited to some workflows
cannot reach the owner routes.

### The share card: link previews

A link pasted on a social network, in a chat or a messenger shows a preview
read from its address's HTML, with no script run. The address people share is
**`${SHARE_SITE_ORIGIN}/s/<token>`** (on Nodaro, `https://nodaro.ai/s/<token>`).
That site forwards it, for every client, to the platform's own
**`/s/<token>`**, which answers the link's **card**: `200 text/html`, a small
page with:

- in the first bytes of its `<head>`, right after the charset and the
  `<title>`: `og:title`, `og:description`, `og:image` with
  `og:image:secure_url`, `og:image:type`, `og:image:width` / `height` (when
  known) and `og:image:alt`, `og:type` (`video.other` for a video, else
  `website`), `og:site_name` (`Nodaro`), `og:locale`, `og:url` and
  `<link rel="canonical">` (both `${SHARE_SITE_ORIGIN}/s/<token>`);
- `twitter:card` `summary_large_image`, `twitter:title`,
  `twitter:description`, `twitter:image`, `twitter:image:alt`;
- for a video, `og:video` (+ `secure_url`, `type`, and its width and height
  when known); for a sound, `og:audio` (+ `secure_url`, `type`) — only when the
  file is on the platform's own storage.

**The title** is the result's own name, then the tool that made it:
`Lady's on the Loose · Song Mashup`. The name is the one its owner gave it,
else its trend's name, else the song's own title (`songTitle`), else the start
of its prompt as a person reads it (`displayPrompt`: `@Maya`, never `@maya:1`);
the tool is `toolName`. A trend run is named by its trend, never a prompt. A
shared session or project is named by its title or name. **The description**
is one line saying what it is and that it was made with Nodaro ("A song made
with Nodaro", "A video made with Nodaro", "A voice recording made with
Nodaro", "3 results made with Nodaro", "Made with the Office Dance trend on
Nodaro"), in the language the link was shared in (`locale`: English, German,
Spanish, Hebrew, Japanese, Korean or Portuguese; any other, English). The
page's `lang` (and `dir="rtl"` for Hebrew) and `og:locale` follow it.

**The picture** is always on the platform's own storage, never a provider's
address: a 1200 × 630 JPEG (under 300 KB) made for the link —

- a picture: the picture whole, over a blurred, darkened fill of itself;
- a video: its poster (else its first frame) with a play badge;
- a song or a voice: its art (the result's cover; else the platform's tile)
  with a play badge and its own name drawn beside it — only when the server's
  fonts can draw every character of it (Latin, Greek, Cyrillic and Hebrew,
  which reads right to left); otherwise the picture has no text;
- a session or a project: a grid of its first results' pictures (up to four).

It is made once when the link is turned on, and again only when what it shows
changes (a renamed result, a new cover): each version has its own address. A
card read before its picture is ready names the result's own picture when it
is on the platform's storage, else the platform's card (`/share-card.jpg`,
1200 × 630), and may then be cached for one minute only
(`Cache-Control: public, max-age=60`). A card never hands out the reference
files, whatever the link allows.

People are sent on at once to the page that shows the link,
`${SHARE_SITE_ORIGIN}/shared/<token>`: by a `<meta http-equiv="refresh">`, a
one-line script, and a plain link. Every value on the page is HTML-escaped,
only https addresses are written, and its `Content-Security-Policy` allows that
one script and nothing else. The card says `noindex` (`X-Robots-Tag` and a
robots meta) and may be cached for five minutes (`Cache-Control: public,
max-age=300`), so a link turned off stops previewing within minutes. A link
that is unknown, turned off, or whose item is gone or may not be shown answers
a `404` page that says nothing about any content (`no-store`). The card is
limited per network like the other public reads (120 a minute).

On a deployment's own server the card is the bundled proxy's `/s/*`, handed to
the API's `GET /og/s/:token`; `SHARE_SITE_ORIGIN` is set in
[deployment.md](./deployment.md).

<a id="video-outputs-original-and-preview"></a>
### Video outputs: the original and its preview

A completed video job's `output_data.videoUrl` is always a file a browser can
play. When the provider's file is one the browser-safe step would change (it
is not H.264 `yuv420p`: HEVC, 10-bit, HDR, ProRes…), that file is kept untouched
and named by `output_data.originalVideoUrl` (its own container and content
type), and `videoUrl` is its 8-bit H.264 preview. An HDR original (HLG or PQ)
has a preview tone-mapped to SDR BT.709. Use `originalVideoUrl` to download and
`videoUrl` to play.

- An H.264 `yuv420p` file gets no `originalVideoUrl`: the file is already
  browser-safe.
- A watermarked run never has an `originalVideoUrl`.
- A file whose picture does not decode keeps no original; a file with no
  video frame at all (sound alone, an empty or broken picture) fails the job,
  and its credits are refunded.
- `videoPreviewUnavailable: true`: the preview could not be made. The job still
  completed, and `videoUrl` names the original, which some browsers cannot play.

For Generate Video Pro and Edit Video Pro, if both the normal assembly and a
simple cut fail, the job completes with its first delivered clip in
`output_data.videoUrl`. Read `output_data.unassembledClips` for every
delivered clip in order. Each entry contains a `url` and a one-based
`segment` number. When a background repair succeeds, `videoUrl` becomes the
assembled file. The ordered clips stay available. A delivery with
`assemblyRetryFinished: true` has finished retrying with separate clips.

MCP job views (`get_job`, `wait_for_job`) carry it in `outputData.originalVideoUrl`;
`outputUrl` is the playable file. See the [design note](./design/video-original-and-preview.md).

**Download in the app gives the original.** Every Download the app offers for a
video result (canvas nodes, the editor's Library browser, job history, app
results, the agent widgets) saves the original when the job kept one, under
its own extension and content type, and the file itself otherwise. The app and
its players keep using `videoUrl`. The route behind it is public:

| Request | Answer |
|---------|--------|
| `GET /v1/download?url=<address>` | The file at the address, as an attachment (unchanged). |
| `GET /v1/download?url=<address>&original=1` | For a video result's address, the original its completed job records beside that file, as an attachment named `<id>-original.<ext>` (`.mp4`, `.mov`, `.webm` or `.mkv`) with its own content type. If storage cannot give the original (it answers 404 or a server error, or the fetch fails before any answer), the file at the address instead. Otherwise the file at the address. An address that is itself a kept original's (`videos/<id>-master.<ext>`) is served as it is, as an original, with no job read, as the plain route always served it. |
| `GET /v1/download?url=<address>&original=1&open=1` | The original as above when there is one; otherwise a `302` to the address itself. |

The address must be one of the platform's own storage addresses (`403`
otherwise), and a restricted file answers `451 content_restricted`, the
original included. A job in the Trash, a watermarked run and a result with no
`originalVideoUrl` download the file itself. No answer to `original=1` is
cached (`Cache-Control: private, no-store`). A `HEAD` returns the headers
without reading the file. Requests with `original=1` are limited to 120 a
minute from one caller (`429 rate_limit_exceeded` past that, not cached either);
a request without it is not limited.

## 4i. A workflow's view link

A workflow's creator can open a **read-only view of its canvas** to anyone
holding a link: every node with the results it has made (pictures, videos,
3D scenes), its prompts, its notes and the wires between them. The viewer
needs no account and can pan, zoom and play the videos. They can also move and
resize the nodes to read them: that arrangement lives in their own browser tab
only, is gone on a reload, and never reaches the workflow. Nothing can be run
or saved. The same canvas can be embedded in any web page with an iframe. This link is
separate from the presentation link (`/present/<token>`), which lets a viewer
run the workflow and never shows the canvas; turning one on or off never
touches the other.

```bash
# Turn the link on (idempotent: the same link comes back)
TOKEN=$(curl -s -X POST "$BASE/v1/workflows/$WORKFLOW_ID/view-link" \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -d '{"locale":"en"}' | jq -r .token)
echo "$APP_ORIGIN/view/$TOKEN"
```

The page is `<app origin>/view/<token>`; the embed, without the page's top
bar, is `<app origin>/embed/view/<token>`. On Nodaro Cloud the page also
carries the site's header; the embed never does:

```html
<iframe src="https://app.nodaro.ai/embed/view/<token>" width="100%" height="600"
  style="border:0" loading="lazy" allowfullscreen title="My workflow"></iframe>
```

| Route | What it does |
|---|---|
| `GET /v1/workflows/:id/view-link` | The link's state: `{ enabled: false }`, or `{ enabled: true, token, indexable, export, createdAt }`. |
| `POST /v1/workflows/:id/view-link` | Body `{ locale? }`. Turns the link on; calling it again returns the same link. `locale` is the interface language: the link's preview card is written in it. |
| `PATCH /v1/workflows/:id/view-link` | Body `{ indexable }`: whether search engines may index the view (on by default). |
| `POST /v1/workflows/:id/view-link/export` | Body `{ includeAssets }`. Saves a copy of the workflow that viewers can download and import into their own account (`POST /v1/workflows/import`). The copy is **frozen**: viewers get it, not later edits, until it is saved again. With `includeAssets: true` it carries the characters, locations, objects and creatures the workflow uses and keeps the canvas's results; without, it is a clean template. `413 export_too_large` above 8 MB. |
| `DELETE /v1/workflows/:id/view-link/export` | Stops offering the copy. |
| `DELETE /v1/workflows/:id/view-link` | Turns the link off: the page, the embed, the download and the preview stop answering at once. Turning it on again makes a new link. |
| `GET /v1/workflow-views/:token` | **No credential.** What the link shows: `{ name, nodes, edges, indexable, export }`. |
| `GET /v1/workflow-views/:token/export` | **No credential.** The saved copy, as a file in the export format; `404` when none is offered. |

Where a copy is saved, the page offers it two ways: as a file to download,
and as **Copy to my account**, which imports that same saved copy into the
signed-in viewer's own account and opens it in the editor (a signed-out viewer
is asked to sign in first and comes back to the page). Both use the frozen
copy, never the live canvas, and neither is offered without one.

The owner's routes are for the workflow's **creator** only (anyone else gets
`404`), like the presentation link: turning a public link on is a decision
about who sees the work, not an edit. A workflow in a workspace answers
`422 share_not_allowed` with `reason: "workspace"`, and a deployment that does
not allow public work answers `reason: "sharing_disabled"`; on such a
deployment every public read is `404`. A link answers `404` once it is turned
off, once its workflow has changed hands, and while its owner's account is
blocked. A server that does not have view links yet answers
`503 not_available`.

**What a view never shows.** The canvas, its preview and the saved copy are
all built from one public projection of the workflow, the same for every
reader (the owner included):

- a hidden node, and the wires that touch it;
- the destinations and accounts of every node that sends or fetches
  (webhooks, social publishers, scrapers): such a node shows its name only;
- a Webhook Trigger's address and token;
- any value under a key that names a secret (an API key, a password, an
  access token, a credential);
- any file the platform has restricted, and any result a share link would
  refuse to show (a Preview render, work kept private, a prompt the content
  filter stops);
- a cloned voice's recordings and the consent signed for them, and a Suno
  voice's recordings;
- a Telegram trigger's connection and chat filter;
- run-time state (a job in flight) and the assistant request a node was made
  from;
- the workflow's settings: the saved copy carries only what the canvas's nodes
  read (character definitions, prompt templates, the viewport), through the
  same scrub;
- the inputs and renders of a UGC video, a take's voice record and a
  provider's error text, as on a presentation link.

A view link of a workflow that later moves into a workspace (its project
does) stops answering.

The public reads are never cached (`Cache-Control: no-store`) and are limited
per network: 60 a minute for the canvas, 20 for the download.

**Scopes (OAuth apps):** reading the link's state needs `workflows:read`;
turning it on or off, the switch and the saved copy need `workflows:write`.
A personal API key limited to some workflows cannot reach the owner routes.

### The view link's preview and search engines

Link-preview readers (chats, social networks) and search engines asking for
`/view/<token>` are served a small page with the link's Open Graph and
Twitter tags (`GET /og/view/:token`): the title is the workflow's name and the
word "Workflow" in the link's language, the description says how many steps
it has, and the picture is a 1200 × 630 JPEG of the canvas's first results,
rendered once on the platform's storage (until it is ready, the brand's card).
The page also carries the canvas's names, notes and prompts as text. Its
robots rule follows the owner's switch: `index, follow` while `indexable` is
on, `noindex` when it is off. People get the canvas page itself.

## 5. Sync vs async execution

By default, `POST /v1/api/run` is **async**: it returns `202 Accepted`
with `{ executionId, status: "pending" }` immediately and you poll
`/status/:execId` until done.

For short-lived workflows you can hold the connection until completion:

```
POST /v1/api/run?wait=true&timeout=120
```

- The server polls the execution every 5 seconds for up to `timeout`
  seconds (default 120, max 600).
- If the workflow finishes in time: returns the same payload as
  `/v1/api/result/:execId` — `status` is `completed`, `failed`,
  `cancelled`, `timed_out` or `discarded`, and `outputs[]` is filled in.
- If it doesn't: returns `202` with `{ executionId, status: "pending" }`
  and you fall back to polling.

Recommended cutoff: use sync for workflows you expect to finish in under
a minute (text generation, light image work). For multi-step workflows
that include video rendering or upscaling, use async.

<a id="runs-that-find-nothing-new"></a>
### Runs that find nothing new

A scheduled run often has nothing to do: the feed it polls has no new posts, so
the writer behind it would be asked to write about nothing. Such a run **ends
`completed`, not `failed`.** A node that sends text to a model or a voice
(Generate Text, Generate Script, Text to Speech, Generate Music, Text to Audio)
is skipped when the text it would send is empty and that text came from a node
which, in this run, produced nothing — and the nodes behind it are skipped with
it. An output node that sends what is wired into it (Webhook Output, the social
post nodes) is skipped when every one of its wires carried nothing in this run,
so no empty request leaves the run. Nothing is billed for a skipped node.

Where that shows:

- `/v1/api/status/:execId` and `/v1/api/result/:execId` (and the
  `?wait=true` answer) carry `"outcome": "nothing_new"` once the run completes;
  every other completed run says `"succeeded"`. A failed or cancelled run has
  no `outcome`, only its `status`. `errorMessage` stays `null` — nothing went
  wrong.
- In `GET /v1/workflow-executions/:id`, the skipped node's entry in
  `nodeStates` reads `{ "status": "skipped", "skipReason": "empty_input" }`. A
  node skipped by a Router's inactive route carries no `skipReason`, as before.
- A Telegram Channel Feed that returns no new posts is not charged.

A node with a typed prompt still runs on an empty wire (its prompt is the
request), and a node with no wire at all still fails with the validation error
it always had — only a wire that carried nothing in this run counts.

Linked-frame canvas nodes require the Studio production generation API. The
canvas workflow-run endpoint and direct media requests that identify a saved
linked node return HTTP 400 with `sequence_execution_required`. Queued workflows
also check this requirement before executing their graph. See
[the execution boundary](design/dependent-frame-execution.md).

Generic saves of a dependency-aware production's graph or settings return
HTTP 409 `production_capability_required`, including delta updates and updates
that omit its dependency fields. Use compatible Studio production operations
to preserve reviewed inputs and apply revision checks.

The Cloud Studio plugin exposes `GET /v1/studio/productions/capabilities` for
per-operation support and `GET /v1/studio/productions/:id?detail=full` for planned
frames, candidate history, recorded acceptance, linked endpoints and pending
jobs. These reads do not generate media, reconcile jobs or accept candidates.
Character descriptions work without a generated portrait; image conditioning
is an explicit choice. See [the Studio SDK methods](sdk-reference.md#clientstudio)
for generation, reconciliation and separate review actions.

When `operations.saveEditorState` is available, `POST /v1/studio/productions/:id/ops` accepts `save_editor_state` with an
`expectedVersion` and a serialized editor `graph`. This saves ordinary editor
fields while preserving protected frame and job state. The revision is checked
inside the compare-and-swap loop; a stale draft returns HTTP 409 even without
an outer `strict` flag. Retain the local draft when handling that conflict.

When `operations.revisionedSharing` is available, use
`POST /v1/studio/productions/:id/share` with `{ shared, expectedVersion }` to
change link sharing at the reviewed workflow revision. The route separately
checks permission to change visibility. If another edit wins before the write,
it returns HTTP 409 `workflow_conflict` without rebasing the sharing decision.
Use `shared: false` on the same route for revision-checked unsharing.

With `operations.editableSharedCopies`, the sharing body also accepts
`allowEditableCopy`. Enabling it requires `shared: true` and `expectedVersion`,
and the same owner/admin visibility authority. Authenticated link viewers may
then call `POST /v1/studio/productions/:id/clone` to copy the saved live plan,
prompts, cast descriptions, retained inputs and take history. The bin and private
review notes are excluded. Destination media uses the viewer's storage quota;
frames need fresh acceptance and no generation jobs are started. Unsharing clears
copy permission. Revocation blocks subsequent requests; already admitted copies
remain independent. Public snapshots advertise `publicView.editableCopyAllowed`
without exposing the editable source. The clone route rechecks permission.

Public link reads of dependency-aware productions require the matching plugin's
public projection. They return a marked `settings.studio.publicView` media
snapshot: selected clips, accepted frames, selected previews and planned-frame
labels. Private inputs, reviews, pending jobs, trash and unselected history are
omitted. The snapshot is for read-only display; it is not an editable plan or a
lossless clone source. Without compatible projection support, the public read
returns the same 404 as an unavailable link. Ordinary public workflows retain
their existing response shape.

For a linked segment, `POST /v1/studio/productions/:id/generate` with
`kind: "clip"`, `shotId` and `dryRun: true` verifies both accepted endpoints and
returns an estimate for the normalized clip settings. Its `inputHash` covers
those settings and endpoint pins. Send it back as `expectedInputHash` on the
explicit generation request; a mismatch returns `sequence_quote_changed` (409)
before submitting a job. Quoting itself creates no job and accepts no frame.

## 6. Webhooks (push into Nodaro)

A complementary path: instead of your server calling Nodaro to start a
workflow, you can let an external system push **into** a workflow.

Add a **Webhook Trigger** node to a workflow. Save it. Nodaro mints a
unique 32-byte token and exposes:

```
POST /v1/webhooks/<token>
```

This route is fully public — the token **is** the auth. The request body
becomes the trigger payload visible to downstream nodes. Rate limited to
10 requests per minute per token. Use cases:

- A Stripe webhook that triggers an "onboarding video" workflow.
- A GitHub webhook that triggers a "release notes summary" workflow.
- A no-code tool (Zapier, n8n, Make) firing on schedule.

If you need scheduled triggers (cron-like) without an external system,
use the Schedule Trigger node instead — Nodaro polls the schedule
internally every 60 seconds.

A trigger wired to something runs only the branch behind it (its downstream
nodes plus whatever they need as input); a trigger wired to nothing runs the
whole workflow — so one workflow can carry several triggers, each starting
its own branch. "Wired" covers a drawn connection, Group membership and a
field mapping. A trigger row created by hand names no node, so its branch
is found by node type; with two nodes of that type the whole workflow runs.

Both node types register on **save**, whichever way the workflow was
written (editor, API, SDK, import, MCP). The editor saves through the
database directly and then asks `POST /v1/workflows/<id>/sync-triggers` to
project the stored graph; any caller with edit access may call it to
re-project a workflow (`{ data: { synced, created, updated, removed } }`).
Its optional body `{ vouchNodeIds: [...] }` names the trigger nodes the
caller just added; only an owner's own browser session can vouch, and only
those rows count as the owner's own runs for a plain stored credential.
Likewise `accountNodes: [{ id, settings }]` names the Telegram Account
Triggers the owner's editor changed, each with the listening settings it set
(`telegramAccountListeningSignature` in `@nodaro/shared`): only the owner's
own browser session can name them, and one is armed, widened or re-pointed
only while the stored node still says exactly that. Any other save made as
the owner (a token, a connected app, MCP) can switch an account trigger off,
never on.
Inspect a workflow's triggers with `GET /v1/workflows/<id>/triggers`; pause
or resume one with `PATCH /v1/workflow-triggers/<id>` (a Telegram Account
Trigger's row can only be paused there: it is started in the editor). Triggers you create directly with
`POST /v1/workflow-triggers` are not managed by any node, so saving the
workflow never changes or removes them.

A schedule's `config` carries `rules` — the same model the Schedule Trigger
node uses — plus an optional `timezone` (a zone name the server can read,
such as `Asia/Jerusalem`; the clock the rules are read in, UTC when omitted),
`maxExecutions`, and an optional `retry` policy:

```json
{
  "workflowId": "…",
  "type": "schedule",
  "config": {
    "rules": [
      { "kind": "days", "every": 1, "hour": 9, "minute": 0 },
      { "kind": "weeks", "every": 2, "weekdays": [1, 3], "hour": 18, "minute": 30 }
    ],
    "timezone": "Asia/Jerusalem",
    "retry": { "afterMinutes": 30, "maxAttempts": 3, "cheapLanesOnly": true }
  }
}
```

`retry` is the node's **Retry on failure** (see [Schedule Trigger](./nodes/input/schedule-trigger.md#retry-on-failure)):
a scheduled run that ends `failed` or `timed_out` is run again `afterMinutes`
(5–1440, default 30) after it ended, up to `maxAttempts` times (1–5, default
3), and with `cheapLanesOnly` (default `true`) the model calls of the
scheduled run and its retries that honour it do not take the direct-vendor
fallback (the node types that honour it are listed on the Schedule Trigger
page). A field left out takes its
default; a value out of range is refused with a 400. Omit `retry` for no
retry; in a `PATCH`, `"retry": null` switches it off. A retry run is listed
by `GET /v1/workflows/<id>/executions` with `retry: { "attempt": 1,
"maxAttempts": 3, "retryOf": "<the failed execution's id>" }`.

| `kind` | Fields | Runs |
|--------|--------|------|
| `minutes` | `every` 1–59 | at minute 0, N, 2N… of every hour |
| `hours` | `every` 1–23, `minute` | at hour 0, N, 2N… of every day, at that minute |
| `days` | `every` 1–31, `hour`, `minute` | every Nth calendar day at that time |
| `weeks` | `every` 1–52, `weekdays` (0 = Sunday … 6 = Saturday), `hour`, `minute` | on those weekdays, every Nth week |
| `months` | `every` 1–12, `dayOfMonth` 1–31, `hour`, `minute` | on that day (or the month's last day when it is shorter), every Nth month |
| `cron` | `cron` — a 5-field expression | whenever the expression matches |

The workflow runs whenever **any** rule matches the current minute. "Every
Nth day / week / month" counts from a fixed origin (weeks start on Monday),
so re-saving never shifts the phase. In a `cron` rule every field must
match — day-of-month **and** day-of-week, where some crontabs read
either/or — and `7` is Sunday like `0`. Values outside a kind's range are
refused with a 400, as is a timezone the server cannot read. A `config` sent
in a `PATCH` is merged into the stored one — send only what changes; the
row's link to its node and its run count are kept. The older
`interval` (`"5m"`, `"1h"`, `"1d"`) and `cron` forms are still accepted for
triggers you create by hand; a Schedule Trigger node saved with them is
converted to rules on save.

A Schedule Trigger **node** fires only while its data says `"active": true`
— the node's switch. A node written through the API, the SDK or MCP with no
`active` is registered paused; the editor's switch and its top-bar Schedule
button set the same field. `PATCH /v1/workflow-triggers/<id>` with
`isActive` overrides the row until the next save applies the node's switch
again; a schedule you created by hand has no node and keeps whatever you
set.

## 6b. Webhook endpoints (Nodaro pushes to you)

The other direction: register an https endpoint and Nodaro POSTs it every
time one of your jobs ends — `job.completed` or `job.failed` — so your server
stops polling `GET /v1/jobs/{id}`. Each request is signed
(`Nodaro-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`),
retried with backoff for about 43 hours, and recorded in the endpoint's
delivery log. The full guide — events, body, headers, verifying by hand,
retry schedule, automatic switch-off — is [Webhooks](./webhooks.md).

| Method | Path | What it does |
|--------|------|--------------|
| `POST` | `/v1/webhook-endpoints` | Register `{ url, events?, description? }` → `201 { data, secret }`; the `whsec_…` secret is in this response only. 30/min. |
| `GET` | `/v1/webhook-endpoints` | Your endpoints, newest first (never a secret). |
| `GET` | `/v1/webhook-endpoints/:id` | One endpoint. |
| `PATCH` | `/v1/webhook-endpoints/:id` | `{ url?, events?, isActive?, description? }`; `isActive: true` also clears an automatic switch-off. 30/min. |
| `DELETE` | `/v1/webhook-endpoints/:id` | The endpoint and its delivery log. 30/min. |
| `POST` | `/v1/webhook-endpoints/:id/rotate-secret` | `{ gracePeriodSeconds? }` → `{ secret, previousSecretExpiresAt }` — a new secret, in this response only; the replaced one keeps signing beside it for the grace (a day by default, `0` = stop it now). 30/min. |
| `GET` | `/v1/webhook-endpoints/:id/deliveries` | The delivery log, newest first: `?status=pending\|delivered\|failed&limit=&cursor=` → `{ data, next }`. Kept 30 days. |
| `GET` | `/v1/webhook-endpoints/:id/deliveries/:deliveryId` | One delivery → `{ data }`. |
| `POST` | `/v1/webhook-endpoints/:id/test` | Queue a `ping` (tried once, even to an endpoint that is switched off) → `202 { data: <delivery> }`. 10/min. |

https on a public host only — no `http://`, no `localhost` (use a tunnel), no
private address or private-network name, not this server's own address; one
endpoint per address (`409 url_taken`) and at most 10 endpoints per account.
A session, a personal API token, or a connected app's token with `jobs:read`
can manage them; an endpoint a connected app registers receives only the jobs
that app submitted itself, and nothing once you revoke the app. Verify a delivery with `verifyWebhookSignature` from `@nodaro/sdk`
([SDK Reference](./sdk-reference.md#clientwebhooks)). These routes are not
under `/v1/webhooks/`, which is the public trigger above.

## 7. Rate limits

Per-token, in-memory bucket:

- Default `30` requests/minute, configurable up to `120` per token.
- Counts only the mutating / heavy calls: `POST /v1/api/run` and
  `GET /v1/api/workflows`. Read-only poll routes (`/status/:execId`,
  `/result/:execId`, `/schema`) do **not** consume the bucket.
- Bucket resets once per minute; a 429 response carries
  `{ error: { code: "rate_limited", message: "Too many requests. Max N per minute." } }`.

Recommended client behaviour:

- For polling, sleep 2–5 seconds between `/status` calls. The execution
  state changes at second-scale, not millisecond-scale.
- On 429, exponentially back off (e.g. 5 → 10 → 20 seconds) before
  retrying.
- If you need a higher limit, raise the `rateLimit` field on the token
  (max 120). Beyond that, mint multiple tokens and shard across them.

Webhook triggers (`POST /v1/webhooks/:token`) are rate-limited
**separately** — 10 requests/minute per webhook trigger.

**Two distinct 429 codes.** The per-token bucket above (the `/v1/api/*`
routes) returns `rate_limited`. Every other limiter returns
`rate_limit_exceeded`: a per-IP limiter on a few unauthenticated endpoints —
e.g. OAuth Dynamic Client Registration (`POST /v1/oauth/register`,
10/min/IP) and the SSO exchange — a per-caller limiter on specific
authenticated routes (the route's own section on this page states its
limit, e.g. `POST /v1/freecut-export` 10/min; these send a `Retry-After`
header and, on spend routes, answer `503 rate_limit_unavailable` if the
limiter's store is down), and a published app's daily run cap. Match on
the HTTP 429 status for retry logic; use the `code` only to tell the
per-token bucket from the rest.

## 8. Error envelope

All errors share the same shape:

```json
{ "error": { "code": "rate_limited", "message": "Too many requests. Max 30 per minute." } }
```

| HTTP | code | Extra field | When / route family |
|---|---|---|---|
| 400 | `suno_cover_source` | — | `POST /v1/suno/cover` with `taskId` + `audioId` that cannot be covered by id, and no `uploadUrl` to cover instead: a task no run here made, a Suno task that is not a song (a WAV conversion, a separation, lyrics, a music video, a speech run), a song that is not finished, an `audioId` that is not one of the song's tracks, or settings a cover by id cannot carry (a prompt beside a style, a prompt longer than a style, lyrics beside a prompt in Custom mode). Pass the audio as `uploadUrl`. Nothing is charged. See [Suno Cover → Cover by id](./nodes/suno-music/suno-cover.md#cover-by-id). |
| 400 | `suno_wav_stem` | — | Suno Convert to WAV on a stem that cannot be converted: the separation was made by Demucs (no Suno stems), it kept no stem ids (run it again), or `audioId` is not one of its stems. Nothing is charged. See [Suno Convert WAV → Stems](./nodes/suno-music/suno-convert-wav.md#stems). |
| 400 | `suno_not_a_track` | — | `POST /v1/suno/convert-wav`, `/v1/suno/extend` or `/v1/suno/separate` named a [Suno Speech](./nodes/suno-music/suno-speech.md) take by its Suno ids. A spoken take is not a song. Nothing is charged; pass its audio by URL where the route takes one. |
| 400 | `validation_error` | — | Malformed body, bad UUID, invalid field. |
| 400 | `media_shape` | — | [Speaker Layout](./nodes/processing-video/speaker-layout.md) on one recording (`POST /v1/speaker-layout`, and its `/estimate` when the recording's size is already known): the video is already as narrow as `targetAspect` or narrower, so there is no extra width to follow a speaker across. The message names the shapes the video is wider than, if any. Refused before anything is created or charged. |
| 400 | `media_link_bad_host` | — | A node that measures a media link before its charge (Trim, Loop and Combine Videos, Mask Composite, Video Overlay, Video SFX, Video Mask, Video Depth, Pitch & Tempo, Video Upscale with Topaz, AI Avatar in audio mode, and Transcribe and Add Captions on Nemotron 3.5 Transcribe): the link's host does not exist ("its host was not found. Check the link."), or the link points to, or redirects to, a private or reserved address, which the server does not read ("Use a link to a public host, or upload the file."). Refused before anything is reserved; fix the link. The other refusals of a media link are in [Media links](./features/media-links.md). |
| 400 | `media_unreadable` | — | A use-case run whose recording could not be read (Speaker Layout on one recording reads its size before it starts). Refused before anything is created or charged; check that the link opens and is a video or audio file. Only the recording's own failure answers it: a read that failed for a reason that is not the file's (the server short of threads or memory, the link's host answering 5xx or dropping the connection) is read once more, and if it fails again the run answers a retryable 503 instead (`probe_unavailable`, `source_unreachable`, or `probe_timeout` for a read that ran out of time, which is not read again). The same holds for a Master audio, a music bed and an intro card. |
| 400 | `media_has_no_audio` | — | A use-case run or its estimate (`POST /v1/tighten-episode`, `/v1/episode-chapters`, `/v1/episode-trailer`, `/v1/clip-pack`, `/v1/speaker-layout`, and their `/estimate`): a recording has no sound to transcribe. The message names the recording. Refused before anything is created or charged. |
| 400 | `media_too_long` | — | A use-case run or its estimate (`POST /v1/tighten-episode`, `/v1/episode-chapters`, `/v1/episode-trailer`, `/v1/clip-pack`, `/v1/speaker-layout`, and their `/estimate`): a recording, or the Master audio, is longer than 3 hours. The message names which. Refused before anything is created or charged. |
| 400 | `master_audio_unreadable` | — | A use-case run or its estimate (`POST /v1/tighten-episode`, `/v1/episode-chapters`, `/v1/episode-trailer`, `/v1/clip-pack`, `/v1/speaker-layout`, and their `/estimate`) with `masterAudioUrl`: the Master audio could not be read as audio. Refused before anything is created or charged. |
| 400 | `limit_reached` | — | `POST /v1/api-tokens`: you already have 10 tokens (active or not). Delete one first. |
| 400 | `invalid_workflow` | — | `POST /v1/api-tokens` / `PATCH /v1/api-tokens/:id`: a `workflowIds` entry is not a workflow in your personal space (workspace workflows cannot be scoped to a token). |
| 401 | `unauthorized` | — | Missing/invalid/expired/revoked token. |
| 402 | `insufficient_credits` | `required` (plus `balance`, except on a deployment-payer instance) | (Cloud edition only) Account out of credits. On a deployment-payer instance it means the **deployment's** pool is empty ("This deployment is out of credits. Contact your administrator."): the response names `required` and never `balance`, and only the billing account can top the deployment up. A use-case run, or its continue (`POST /v1/tighten-episode`, `/v1/episode-chapters`, `/v1/episode-trailer`, `/v1/clip-pack`, `/v1/speaker-layout`, and their `/continue`), checks the balance against the estimate of everything it runs (the run up to its review, or the whole run; for a continue, what is left of the run or its Render final) before anything starts, and its refusal names `required` (that estimate), `balance` and `estimate: true` beside its own sentence, which states the same two figures. `estimate: true` says that `required` is the run's estimate, not its price: the run is charged what it uses. It names none of them on a deployment-payer instance, when the balance it read is a web surface's free pool only (a pay-as-you-go account), or when what the run holds while it renders is more than its price. |
| 402 | `budget_exceeded` | — | (Cloud edition, organizations) Workspace-paid work: the workspace's allocated budget can't cover the reservation. Ask a workspace admin for headroom. Rollout-gated: availability may lag this document. |
| 402 | `member_cap_exceeded` | — | (Cloud edition, organizations) Workspace-paid work: your per-member spending cap in this workspace is reached. Rollout-gated. |
| 402 | `user_allowance_exceeded` | `required`, `remaining` (top-level, on the pre-run check) | (Cloud edition, deployment-payer instances) Your per-user allowance on this deployment can't cover this run — distinct from `insufficient_credits`, which means the deployment's own pool is empty. Only the deployment's billing account can raise an allowance. Fires only on a deployment that has switched allowance **enforcement** on; until then your allowance is shown (`GET /v1/user/credits` → `allowance.enforced: false`) but never refuses a run. |
| 402 | `instance_cap_reached` | — | (OAuth tokens of a connected self-hosted instance only) The instance has spent its monthly cap on the account that connected it. Raise or remove the cap under the account's **Connected Instances**; a personal API key used as the relay credential has no such cap. |
| 403 | `forbidden` | — | The token is limited to some workflows, and the request is outside them ("This API key is limited to specific workflows, and this request is outside them. Use a key without a workflow limit for anything else."; see [Tokens limited to some workflows](#tokens-limited-to-some-workflows)) — or the route is session-only and refuses API/OAuth tokens: `/v1/api-tokens` management ("API token management is only available from a logged-in session."), node-preset writes, the `/v1/billing/*` purchase routes (checkout, load sessions, auto-recharge, purchase history, Stripe portal). Repeat the call with your browser session's JWT. |
| 403 | `access_blocked` | — | (Business and Cloud editions) An administrator blocked the account — or, for a browser session, the network the request comes from. Every credential of the account is refused (session, API token, OAuth app token), its schedules and triggers stop running, and a run of its published apps or components answers `404 not_found`. Contact support if you think this is a mistake. |
| 403 | `spending_paused` | — | (Cloud edition) A run that would spend credits was refused because spending is paused on the account for now. Nothing is blocked: the account signs in and reads its work as before. It ends by itself, so show the message and do not retry right away. |
| 403 | `purchase_locked` | — | (Cloud edition) A purchase was refused because purchases are paused on the account for now: a checkout, a credit load, a plan change that is not a step down, the billing portal, an organization pack. It ends by itself. |
| 403 | `member_suspended` | — | (Cloud edition, organizations) Workspace-paid work: your membership in the paying workspace is suspended. Rollout-gated. |
| 403 | `not_a_member` | — | (Cloud edition, organizations) The request names a workspace you are not an active member of. Rollout-gated. |
| 403 | `insufficient_scope` | `missingScope` (+ `message`) | (OAuth tokens only) The token is missing a scope the route requires. Re-run the OAuth consent with the broader scope. See [OAuth Flow §4](./oauth-flow.md#4-scope-vocabulary). |
| 403 | `model_disabled` | — | (Cloud edition only) The platform's admin has switched this model off — or the platform switched it off automatically because its runs were costing more than they were charged, until its price is fixed. Nothing was reserved or charged. Not a balance problem — buying credits does not lift it; pick another model, or try again once the admin switches it back on. |
| 403 | `model_not_available` | — | A model this deployment does not offer: outside its `models.allow`, in its `models.deny`, left off in Admin → Availability, or switched off by its admin. A request is judged on the model it runs on — the one it names, or, on a deployment that restricts models, the default its route would run when it names none (the image default for its aspect ratio, a feature's default LLM, a route's one fixed model). Refused before anything is created or charged; name a model `GET /v1/models` lists. |
| 403 | `sso_required` | — | (Deployments that restrict sign-in to their identity provider) A session JWT for an account that was not provisioned through that provider. Sign in through the provider; API tokens and OAuth app tokens are not affected. |
| 403 | `edition_required` | `required_edition: "<edition>"` (+ `message`) | Endpoint needs a higher edition than the caller has. `required_edition` is the minimum: `"cloud"` for pipeline (`POST /v1/pipelines/:id/branch`) + scene-helper routes; `"business"` for API-token management (`POST /v1/api-tokens`, `GET /v1/api-tokens`). |
| 403 | `api_tokens_payer_only` | — | On a deployment-payer instance only the billing account may create a personal API token; every other user is refused. Existing tokens stay listable and revocable by their owner. |
| 403 | `payer_balance_jwt_only` | — | (Deployment-payer instances only) A credit-balance read (`GET /v1/credits/balance`, `GET /v1/user/credits`, `GET /v1/credits/check`) authenticated **as the billing account** with an API token or an OAuth app token. The deployment's pool is the operator's number and is answered only to that account's own browser session — see [§3](#3-public-api-endpoints). No other identity is affected. |
| 403 | `subscription_required` | — | (Cloud edition only) A pay-as-you-go account tried to spend from a first-party consumer surface (browser session in the studio or another Nodaro app). Payg credits are redeemable via the API/SDK/CLI/MCP — this never fires for token-authenticated calls. Rollout-gated: availability may lag this document. |
| 403 | `suno_task_not_yours` | — | `POST /v1/suno/cover` named a task (`taskId`) that another account's run made, with no `uploadUrl`. Refused before anything is charged. With an `uploadUrl` the file is covered, as always. See [Suno Cover → Cover by id](./nodes/suno-music/suno-cover.md#cover-by-id). |
| 403 | `node_not_available` | — | A run of a node this deployment does not offer you (it is hidden or not yet released). Every route that spends credits is checked as the node it runs, whatever its path (`POST /v1/suno/generate` as `suno-generate`; a trend run, `POST /v1/trends/:slug/runs` and `/estimate`, as `cast-swap`, Video Remake; `POST /v1/video-director/run` as `video-director`, the Video Director; `POST /v1/pipelines` and the pipeline routes that start or continue work as `film-pipeline`, the film pipeline — see [§14](#14-pipelines)). On Tighten Episode, Trailer, Clip Pack and Speaker Layout (`POST /v1/tighten-episode`, `POST /v1/episode-trailer`, `POST /v1/clip-pack`, `POST /v1/speaker-layout` and their `/estimate`) also a request with several recordings (`mediaUrls`) or a Master audio (`masterAudioUrl`) while Speaker Map, which they need, is not available to you. Refused before anything is probed or charged; send one recording. See [Tighten Episode → Several cameras](./nodes/processing-video/tighten-episode.md#several-cameras), [Trailer → Several cameras](./nodes/processing-video/episode-trailer.md#several-cameras) and [Clip Pack → Several cameras](./nodes/processing-video/clip-pack.md#several-cameras) and [Speaker Layout → Several cameras](./nodes/processing-video/speaker-layout.md#several-cameras). |
| 404 | `not_found` | — | Workflow, execution, or token not found. |
| 404 | `workspace_not_found` | — | (Cloud edition, organizations) The workspace named by workspace-paid work does not exist (or was deleted mid-flight). Rollout-gated. |
| 409 | `workspace_archived` | — | (Cloud edition, organizations) Workspace-paid work into an archived workspace. Unarchive it or move the work. Rollout-gated. |
| 409 | `retained_image_in_use` | — | A delete would remove protected image bytes, or a production has active jobs using retained images. Finish or cancel active jobs before deleting the production. |
| 409 | `workflow_conflict` | `currentVersion`, `currentUpdatedAt`, `currentRecord` | `PATCH /v1/workflows/:id`: the workflow changed since your `expectedVersion` / `expectedUpdatedAt` — merge onto `currentRecord` and save again (see [`workflows.update`](./sdk-reference.md#updateid-input)). An edges-only save (`edges` without `nodes`) that wires a [Video Overlay](./nodes/processing-video/video-overlay.md) layer rewrites that node and returns `409 workflow_conflict` (with `currentVersion` / `currentRecord`) if the workflow changed since it was read — even when you sent no `expectedVersion`; nothing is overwritten and the save is not retried. |
| 409 | `job_cancelled` | — | A synchronous metered LLM request whose job was cancelled after its credits were held but before its call was sent. The call is never sent and nothing is charged (the hold is refunded). Do not retry it as-is: the job was cancelled on purpose. |
| 409 | `idempotency_key_reused` | — | A use-case run or its continue (`POST /v1/tighten-episode`, `POST /v1/episode-chapters`, `POST /v1/episode-trailer`, `POST /v1/clip-pack`, `POST /v1/speaker-layout`, and their `/continue`): the `Idempotency-Key` already belongs to one of your jobs that is not a run of that node — a run of another use-case node, or any other kind of job (an image generation, say). Refused; nothing is created or charged. Send a new key. A key that already belongs to a run of the same node answers that run (`202`, `deduped: true`). |
| 409 | `not_applicable` | — | (Cloud edition, deployment-payer instances) A free-signup-credit route on a deployment where one billing account pays for every run: `POST /v1/credits/claim-signup-grant`, `POST /v1/credits/welcome-offer/claim` and `POST /v1/credits/welcome-offer/seen`, and an administrator's restore or take-back of a free grant. Free signup credits do not apply there, so nothing is read, recorded or granted. Nothing to retry: a client that claims on every page load can ignore it. |
| 409 | `batch_in_progress` | — | A batch route (an [image batch](#4g-several-images-in-one-call-count-models); `/v1/generate-character`, `/v1/generate-creature`, `/v1/generate-location` and `/v1/generate-object` with `count` 2 or more; `/v1/video-sfx` with `versions` 2 or more) received a second request with the same `Idempotency-Key` while another request is still creating the batch's jobs (or took the batch over from this one). Nothing more was created or charged by this request. Retry it shortly: it returns the same jobs. |
| 422 | `idempotency_key_reused` | — | A batch route's `Idempotency-Key` already belongs to a different request: another route's jobs, or the same route's jobs for a different body while any still waits. Nothing is created, charged or queued. Send the same request again, or use a new key. (Use-case runs answer the same situation as a `409`, above.) |
| 422 | `job_blocked` | — | A job policy or content guard registered by this deployment refused the generation before it ran. `message` is user-facing text written by the deployment's policy (or by the platform, when the policy supplies none) — show it as-is. No job was created and nothing was charged. The platform does not retry a refused request; whether the same request would be judged differently is the deployment's policy's business. Only occurs on deployments that register a job policy — see [deployment.md](./deployment.md#surface-profile-nodaro_surface_profile). Two bookkeeping inserts are the honest exception: the Suno voice-persona ownership rows and the connected-cloud LLM mirror row treat a block as best-effort — the operation proceeds and its row is simply not recorded — so a policy blocking one of those neither stops the call nor reaches you as a 422. |
| 422 | `route_cannot_take_request` | `reason`, `identifier` | (Cloud edition only) A video request this deployment cannot run on the chosen model right now. It is refused, never sent anywhere else, and nothing is created, held or charged. `message` says why in words you can show as-is, and `reason` says it as a value: `draft_edit` (a draft cannot be an edit or an extension on this model right now: turn off draft, or try another model), `reference_unreadable` (a reference video could not be read: check that it is still available, for example that a temporary upload was not deleted), `size_or_length` (this resolution or length is not offered on the model right now), `choice_not_offered` (a setting of the request is one the model is not offered right now: the answer names it in `choice`, `{ "setting": "resolution", "value": "1080p" }`, and `message` says which and to pick another; the model's `GET /v1/models` lists and `models.hiddenChoices` of `GET /v1/surface/availability` leave it out, and a workflow or app run that holds it is refused before its first node runs) or `other` (try another model or setting). `identifier` is the credit id the request was priced under. The run route, `POST /v1/quote`, `POST /v1/credits/estimate-workflow`, the reference-video and Generate Video Pro estimates and a workflow run's node all answer the same refusal for the same request, so a quote that is refused this way would be refused by the run. So do the other estimates of a workflow with such a node — `POST /v1/component/estimate-credits`, `POST /v1/workflows/:id/render-final/estimate` and each use-case node's `…/estimate` — the checks a run makes before it starts: a run of named nodes that continues an execution (a Render final, a continue-from-failed), an app run's Retry (`POST /v1/app/:slug/runs/:runId/resume`, its `dryRun` quote included) and a use-case node's run and continue; and a publish (`POST /v1/apps/publish`, `POST /v1/templates/publish`) whose saved settings are refused, or a component's or template's whose user can make a refused choice. An app publish leaves such a choice out instead (see the listed range under [Public API endpoints](#3-public-api-endpoints)), and a run of the app that makes it (its run, Retry, Retry quote or Render final) is refused with this code and the `reason` the route gave at publish. Nothing is created, held or written. `GET /v1/present/:token` and `GET /v1/api/schema` describe the workflow anyway, without its price (see [A model with no price yet](#a-model-with-no-price-yet-llm_model_unpriced)). Retrying the same request does not help: change the setting, the input or the model. |
| 409 | `large_upload_unavailable` | — | `POST /v1/uploads/large/start` (or `/complete`) on a deployment that checks every upload's bytes with an upload policy: the large-upload lane would bypass it, so it is closed there. Send the file with `POST /v1/upload` instead. See [Large uploads straight to storage](#large-uploads-straight-to-storage). |
| 422 | `media_too_long` | — | The file is longer than 30 minutes, the most media imported into the editor may be (`POST /v1/uploads/large/complete`, and `POST /v1/download-video` for a direct file whose header says so). A stored copy was removed and nothing was counted against storage. A direct file that turns out too long once downloaded fails the same way, on its progress stream. |
| 422 | `media_too_large` | — | The file is over 10 GiB, the most a file imported into the editor may be (`POST /v1/uploads/large/start`, `POST /v1/download-video`). |
| 422 | `share_not_allowed` | — | `PUT /v1/shares` turned on the link of an item that cannot be shared now; `reason` says why (`not_completed`, `no_media`, `private_output`, `content_filtered`, `restricted`, `workspace`, `sharing_disabled`). No link was made or turned on. See [§ 4h](#4h-share-links). |
| 422 | `share_not_allowed` | — | `POST /v1/workflows/:id/view-link` (or its `/export`) on a workflow in a workspace (`reason: "workspace"`) or on a deployment that does not allow public work (`reason: "sharing_disabled"`). No link was made. See [§ 4i](#4i-a-workflows-view-link). |
| 413 | `export_too_large` | — | `POST /v1/workflows/:id/view-link/export`: the workflow's copy would be over 8 MB. Nothing was saved. See [§ 4i](#4i-a-workflows-view-link). |
| 422 | `media_bitrate_implausible` | — | The file is far larger than its stated length allows (over 2,500 Mbit/s on average for video, 50 Mbit/s for audio, the first 16 MiB not counted). See [Large uploads straight to storage](#large-uploads-straight-to-storage). |
| 429 | `too_many_open_uploads` | — | `POST /v1/uploads/large/start` while 3 of your large uploads are still open. Complete or abort one; an abandoned one frees itself when its token expires. |
| 422 | `upload_blocked` | — | An upload policy registered by this deployment refused the upload before it was stored (every byte-carrying ingestion lane: `POST /v1/upload*`, the proxy PUT and the handoff POST). `message` is the deployment's own reason — show it as-is. Nothing was written. Only occurs on deployments that register an upload policy. |
| 429 | `rate_limited` | — | You've exceeded the per-minute bucket. Back off. |
| 500 | `internal_error` | — | Server bug or downstream dependency failure. Retry with backoff. When a request is answered this way because a job or a run could not be queued to start, that job or run is failed at once — a job with its credits refunded (the jobs of a batch are refunded and removed: an [image batch](#4g-several-images-in-one-call-count-models), or the candidates or versions of `/v1/generate-character`, `/v1/generate-creature`, `/v1/generate-location`, `/v1/generate-object` and `/v1/video-sfx`) — and its `Idempotency-Key` is freed, so a retry with the same key starts a new job or run. A batch whose jobs only partly started names the running ones in `error.startedJobIds`: follow those, and send the same request with the same key again, which returns them and starts only the rest. In the rare case that the failure cannot be confirmed, either it did not land, and a retry with the same key is answered with that job or run (if it then fails, send the request again with a new key), or it landed with only its answer lost, and the key was freed with it, so a retry with the same key starts a new one. The use-case runs (`POST /v1/tighten-episode`, `/v1/episode-chapters`, `/v1/episode-trailer`, `/v1/clip-pack`, `/v1/speaker-layout`, and their `/continue`) do the same: the run's job is failed with its fee refunded and its key freed, so a retry with the same key starts a new run. Only when it is not known whether the queue took the run (the rare unconfirmed case) is the request answered `202` like a started run, with the key kept, so the retry answers that run and never starts a second one beside it. Routes served by the Nodaro Cloud plugin, such as [Video Remake](#13f-video-remake-cloud-edition) and the trend runs that start it, answer a repeated key as their own sections say. |
| 503 | `provider_key_missing` | — | A use-case run or its estimate (`POST /v1/tighten-episode`, `/v1/episode-chapters`, `/v1/episode-trailer`, `/v1/clip-pack`, `/v1/speaker-layout`, and their `/estimate`) whose chain transcribes (its Transcribe step, or Add Captions set to transcribe) on a self-hosted install that has no key for that transcription provider and no nodaro.ai connection covering it. The message names the key. Refused before anything is created. |
| 503 | `job_start_failed` | — | A synchronous metered LLM request could not record that its call is starting. The call was not sent and nothing was charged (the hold is refunded). Retry it. |
| 503 | `price_not_configured` | — | (Cloud edition only) No pricing row exists for the requested model — the server hard-fails rather than silently mis-billing. Operator must seed the price; the call is not retryable as-is. |
| 503 | `route_cannot_take_request` | `reason: "unavailable"`, `identifier` | (Cloud edition only) The chosen video model cannot run at all on this deployment right now, whatever the request. Nothing was created, held or charged, and the request is not sent anywhere else. Try another model, or try again later. The same code as the `422` above, which covers a request the model can run with other settings. |
| 503 | `lane_busy` | `Retry-After` header (seconds) | A request answered while you wait (not with a job id) could not get a free slot of your account's concurrency limit within its wait — see [Busy answers](#busy-answers-503-lane_busy). Retry after the header's delay. Occurs only once an administrator turns concurrency limits on, which cannot be done yet in this release. |

Treat anything in the 5xx range as transient — retry with exponential
backoff. Treat 4xx as terminal — don't retry without fixing the request.

### Job failure hints (`error_hint`) and credit status

The table above covers request-level errors — a call that never produced a
job. A **job** that later fails carries its own detail in `error_message`
plus, for five classes of failure, a structured `error_hint`.

One failure is retried before the job fails, on the models whose provider
reports it: when the provider says it timed a generation out on its own side,
before producing anything, the platform sends the same request once more by
itself. The job fails only when the second attempt fails too. The second
attempt costs no extra credits; the job takes longer to finish, and
`error_message` reads as it always did when both attempts fail. Not every
model's provider reports this, and a job the platform had to pick up again
after a restart is not sent a second time, so a timeout can still fail a job.

A provider content-policy block:

```json
{ "kind": "safety-block", "class": "copyright" | "likeness" | "safety", "retried": boolean, "suggestedProvider"?: string, "subject"?: "input_video" | "input_image" | "prompt" | "audio" }
```

`subject: "input_video"` is present when the provider refused the job's input
video itself — not the prompt, a reference image or the output; send a
different clip. `subject: "input_image"` (always with `class: "copyright"`) is
present when the provider refused one of the job's input images as possibly
copyrighted; send a different picture — rephrasing the prompt will not help.
`subject: "prompt"` is present when the provider's own words named the prompt;
changing the prompt is the fix. `subject: "audio"` is present when the
provider's own words blamed the generated audio, not the picture.
Treat a `subject` you do not know as absent.

Or, on a deployment that registers a job policy, a rejection by that policy:

```json
{ "kind": "policy-block", "policyId": string, "reason": string, "hookPoint": "request" | "result", "creditsKept"?: true }
```

Or, when the job ran out of credits partway — a step that reserves its own
credits (for example a step of a Video Remake or trend run) was
refused:

```json
{ "kind": "credits", "code": string }
```

`code` is the refusal's own code, a lowercase snake_case token:
`insufficient_credits` (the balance could not cover it), or a plan or
workspace cap such as `free_video_limit`, `instance_cap_reached`,
`budget_exceeded`, `member_cap_exceeded` or `user_allowance_exceeded`. Treat an
unknown code like `insufficient_credits`. The job's credits are refunded; ask
the person to top up (or raise the cap) and run it again — the same request
fails the same way until then.

Or, when the provider refused the job's input video without naming a
content-policy class (its message is about the file, not a policy):

```json
{ "kind": "input-refused", "subject": "input_video" }
```

Treat it like any other failure — no fallback model is offered — except that
the input to change is known: send a different clip.

Or, when the provider refused the request as it was sent, naming a fault of it
(a setting, a file's format or size, the prompt's length):

```json
{ "kind": "request-refused", "subject": "input_video" }
```

`subject` is there only when the provider's words name the input video as the
fault (its length or size, or no character found in it), so a different clip is
what can change.

The same request is refused the same way, so do not run it again unchanged:
change the input images, the video, the prompt or the settings. It is not a
content-policy block. On a job made of steps (a Video Remake or trend run) this
is one step's refusal.

Or, when the platform refused the job's input file from what the file is,
before any provider call:

```json
{ "kind": "input-unusable", "reason": "image" | "no-sound" | "too-large" }
```

`reason: "image"` — a picture or a GIF where audio or a video with sound is
needed (an Audio Separation or Suno Separate source); `"no-sound"` — a video
with no sound in it, where its sound is what the job uses; `"too-large"` — a
video over the size the job can take its sound out of. The same file is refused
the same way on every run, so do not run it again unchanged: send a different
file (for `"too-large"`, a shorter clip or its audio). The job's credits are
refunded. Treat an unknown `reason` as a refusal of the input file.

Or, when the job never got one of your account's concurrency slots, so it did
not run:

```json
{ "kind": "queue-timeout", "reason": "timeout" | "lost" | "live-wait", "waitedMinutes": number }
```

`reason: "timeout"` — the job waited longer than the platform's queue timeout
for a free slot; `"lost"` — its place in line was lost and could not be put
back; `"live-wait"` — a synchronous call could not get a slot within its wait
limit. `waitedMinutes` is the whole minutes it waited, rounded down. The job's
credits are refunded; run it again. Treat an unknown `reason` like `"timeout"`.
This hint only occurs once the deployment enforces concurrency limits (an admin
setting, off by default, that cannot be turned on yet in this release); until
then no job waits for a slot.

`reason` is user-safe text written by the deployment's policy (or by the platform, when the policy supplies none) — show it as-is.
`hookPoint` says whether the request was refused before the job ran or the
output was rejected after it was produced (including a reviewer rejecting a
job that had been held in `pending_review`). The reservation is refunded. (The
rare exception is a job whose credits were already settled before the gate
spoke — there is then nothing left to return, and no platform message claims
otherwise.) The other exception is a result blocked by the deployment's content
check in `enforce` mode: its charge is kept. The job is charged what its
completion would have been charged, `creditsKept` is `true`, and `reason` says
the credits are not returned. `creditsKept` is absent on every block that was
refunded. Unlike `safety-block`, the platform does not retry a policy rejection
and offers no fallback model: whether the same request would be judged
differently is the deployment's policy's business, not the platform's.

`error_hint` is `null`/absent on every other failure — including a **request
reject**, where the provider answered the submission with a 4xx because the
settings or input media are invalid for that model. That one has no structured
hint, but its `error_message` says the provider *rejected these settings for
this model* and `retryable` is `false`: change the settings or the media before
re-running. When the provider's 4xx carries no reason at all (only its
catch-all "Generation failed. Please try again later."), the `error_message`
instead says the provider *gave no reason* and that the cause may be temporary
or in the input media (such as its size or format); `retryable` is `true` for
it — re-run it once, and change the input media if it fails again. A provider 5xx stays retryable however validation-shaped its
wording is. For `safety-block`,
`class` distinguishes a
deterministic block (`copyright`, `likeness` — retrying the identical request
never helps) from `safety`, whose filter is known to be non-deterministic for
some models: `retried` reports whether the platform already spent its one
automatic retry on the same request, and `suggestedProvider` — present only
when the model's catalog entry declares a fallback — is a real model id you
can retry the same prompt/references on. `error_hint` is included on every
job payload that carries `error_message`: `GET /v1/jobs`, `GET /v1/jobs/:id`,
`GET /v1/jobs/:id/status`, `GET /v1/jobs/status`, and
`POST /v1/jobs/batch-status`.

(Cloud edition only.) A video job can also fail after it was accepted, before
anything was generated, with the message *This model can't run right now. Your
credits have been returned. Try again later, or try another model.* The model
had no way to run this request at that moment. Nothing was generated or
charged, and the hold is returned in full. A segment of a multi-segment run
(Generate Video Pro) can fail the same way, and is not generated or charged
either. Re-run it later, or pick another model. A deployment can also have the
same happen when the only way left to run the request would cost more than the
price it was charged at (`DEFAULT_SEND_COST_CHECK` in
[deployment](./deployment.md)).

#### The provider's own words (`error_detail`)

For a failed ffmpeg render, `error_detail` can include the exit code or signal
and the earlier diagnostic lines that explain the failure. This field is capped
at 500 characters and follows the same reader permissions as a provider error.
Local paths appear as basenames. Continue to use `error_message` for the job's
user-facing message.

Beside `error_message` — the platform's sentence about what went wrong — a
failed job carries `error_detail`: what the provider itself said, as the
server stored it when the job failed. Links in it are cut to their host and
secrets are removed; otherwise the words are the provider's, verbatim (for
example `task failed: [400] Request blocked: The uploaded image may contain
protected or restricted IP content.`). It is `null` when the failure had no
provider text (a refusal before anything was sent, a timeout, a queue wait that
ran out) and absent on an older server. Display it next to `error_message`;
branch on `error_hint`, never on these words. The same job payloads carry it
(`GET /v1/jobs`, `GET /v1/jobs/:id`, `GET /v1/jobs/:id/status`,
`GET /v1/jobs/status`, `POST /v1/jobs/batch-status`, and the job inside a
`job.failed` webhook event), and a failed node of a
workflow run carries it as `errorDetail` on its entry in `nodeStates`
(`GET /v1/workflow-executions/:id`); a node that fails inside a sub-workflow
hands its words to the sub-workflow node's entry. The words go only to whoever
may read them. A trend run's are withheld along with its text. A run's node states carry them only for a caller who can
open the workflow the run executed (its creator, or someone it is shared with),
since they can quote that workflow's prompt: a published app's runner never
receives them (the app run endpoints answer without `errorDetail`), and neither
does a person running someone else's share link, on the share link's run status
(`GET /v1/present/:token/status/:execId`) or on the run reads above. The same
goes for the jobs of a run: the person who started it owns them, but a job that
belongs to a workflow run carries its words, on every job payload above and in
the `job.failed` webhook event, only when its owner can open the run's
workflow — so running someone else's share link gives you its jobs with
`error_detail: null`. A job that belongs to no run (one node run on its own)
carries its words to its owner, as before. The hidden run a use-case node such
as Tighten Episode starts executes no saved workflow: when a node of a workflow
run started it, it is linked to that run and judged by its workflow, on its node
states and on its jobs alike (a hidden run inside another follows the links to
the nearest run of a workflow); one run on its own is its owner's. Some jobs
are their owner's even when a workflow run started them: those of a few node
types, which are not linked to that run; a use-case node's hidden run made
before these links were recorded, and its jobs; and the jobs of a run whose
workflow has since been deleted (the run is deleted with it). Their words go to
their owner, as a job that belongs to no run does — except a linked hidden run
whose run is gone, which keeps its words from everyone but administrators. The share
page (`GET /v1/present/:token`) leaves the words its creator's editor saved out
of every node it shows anyone but the creator. A deployment can also keep these
words for its administrators (`jobs.errorDetail` in its surface profile, see
[deployment.md](./deployment.md#surface-profile-nodaro_surface_profile)): there
every caller who is not an administrator gets `error_detail: null` on each of
these payloads and no `errorDetail` on a node's entry — exactly what a failure
with no provider text looks like, so a client needs no change. For some
features a failed job's technical detail is always kept for the deployment's
administrators, whatever that setting says: such a job reaches every other
caller the same way, with its failure told by `error_message` and `error_hint`,
and an administrator reads the detail with `[admin only]` at its start.

`POST /v1/text-to-video` takes an optional `contentPolicyRewrite` boolean. Absent
or `true`, a `copyright` refusal is retried once with a reworded prompt (the job's
output then carries `contentPolicyRewrite: { original, rewritten }`);
`false` = a copyright refusal fails the job instead of retrying once with a
reworded prompt.

`GET /v1/jobs/:id/status` carries `completed_at` — when the job finished, on
the server's clock (`null` until it has) — as `GET /v1/jobs/:id` does.

A child job (one a job started internally as a step of its own work) is not
listed by `GET /v1/jobs`; output keys whose name starts with `__` are
server-only and no job read ever returns them; and cancelling a job
(`POST /v1/jobs/:id/cancel`) also cancels its still-running child jobs — a
finished child is left as it is, and one already at the provider finishes, as
any in-flight job does.

**A job already sent to its model is never refunded on a cancel.** Once a
job's call has gone out to its provider (a provider task exists, a video's
send has started, or a synchronous call is under way), the provider bills that
call whatever we do, so no cancel takes it back:
`POST /v1/jobs/:id/cancel` answers `{ success: true, cancelled: 0, inFlight: true }`,
and cancel-all (`POST /v1/jobs/cancel-all`), a workflow cancel
(`POST /v1/workflow-executions/:id/cancel`, in every mode), the canvas Stop,
an app run's cancel and a node's timeout leave it running. It finishes into My
Library and is charged; if it then fails, it is refunded, as every failure is.
A job cancelled before its call goes out is refunded.

Cancelling a running **metered LLM job** (an LLM call priced per model — see
[the model catalog](#model-catalog)) depends on whether its call has started:

- `POST /v1/jobs/:id/cancel` on a job whose call has started answers
  `{ success: true, cancelled: 0, inFlight: true }`. The job finishes and is
  charged only the credits it used.
- The canvas Stop, cancel-all (`POST /v1/jobs/cancel-all`) and a workflow
  cancel (`POST /v1/workflow-executions/:id/cancel`) cancel it. It is charged
  what the provider already billed for it, and the rest of its hold is
  refunded.
- A job stopped before its call starts is refunded, whichever way it was
  cancelled. The exception is what an earlier attempt of the same job already
  used (a retry after a billed attempt): that is charged.

`GET /v1/jobs`, `GET /v1/jobs/:id`, `GET /v1/jobs/:id/status`, and
`GET /v1/jobs/status` also carry `credit_status: "reserved" | "committed" |
"refunded" | null` — the job's credit reservation lifecycle, derived
server-side from the usage log. `null` when the job has no usage log to
report; never present on `POST /v1/jobs/batch-status`.

A job's `credits` is the amount **held** when it was accepted, and it never
changes. `GET /v1/jobs` and `GET /v1/jobs/:id` also carry `credits_charged:
number | null` — what the job actually cost once its hold settled, read from
the same usage log. It can be lower than `credits` (some jobs hold more than
they end up using — a possible re-render, a length measured after the run —
and the rest goes back to your balance). When the job's own hold was refunded
it is `0` plus any steps that settled (below: a refunded Video Remake run some
of whose steps settled reads `credit_status: "refunded"` with
`credits_charged: 165`). It is `null` while the job's own hold is still open
(`credit_status: "reserved"`) — even when some of its steps have already
settled — and when nothing in the run was reserved. To total what jobs cost, sum
`credits_charged`, not `credits`. Example: a job that held 888 and settled at
444 reads `credits: 888`, `credits_charged: 444`, `credit_status: "committed"`.

`credits_charged` is the charge of the job **as a run, its steps included**.
Some jobs run other jobs for you — a Video Remake run runs several steps of
its own, each never listed on its own — and each step is charged once it settles. A step whose
hold is still open adds nothing yet; a refunded step adds `0`;
`credits_charged` stays `null` until the job's own hold settles. Beside it,
`credits_held` is the run's hold (the job's own `credits` plus its steps'
holds; the same as `credits` for a job with no steps), and `credits_released`
is what went back from it (`credits_held − credits_charged`) once every hold in
the run has settled — `null` until then. `credits` and `credit_status` stay the
job's own. Example: a Video Remake preview whose own hold was 44, with steps
that held 3,729 in all and settled at 1,019, reads `credits: 44`, `credits_charged: 1063`, `credits_held: 3773`,
`credits_released: 2710`. A podcast use-case run (Tighten Episode, Chapters,
Trailer, Clip Pack, Speaker Layout) holds only its per-run fee as `credits`;
its steps are the jobs of its own run — Transcribe, Edit Plan, each render and
caption — so its `credits` is the fee alone, and its `credits_charged` and
`credits_held` are the fee plus every step. A Continue of such a run is a run of
its own: it counts the steps it ran, never the ones it reused from the run it
continues (those stay with that run). If the steps cannot be read for a moment,
`credits_charged`, `credits_held` and `credits_released` read `null` (unknown),
never a lower figure. A workflow run counts a node the same way: its credits
(and so the run's `totalCreditsUsed`, and the creator's percentage on a
monetized app) include the settled steps of the node's job — a failed node's
too — and a step that settles after its node finished is counted when the run
ends. A generation that ends in
a safety-filter block or a policy block is refunded — see
[§12 Credits](#12-credits-cloud-edition) — except a result blocked by a content
check in `enforce` mode, which keeps its charge (`creditsKept: true` on its
`policy-block` hint). A job a deployment's policy has
**held** for human review reports `status: "pending_review"` — an in-flight
status, not a terminal one; keep polling rather than treating it as a failure
— with `credit_status: "reserved"` for the whole hold; it then resolves to
`completed`, `failed` (with the `policy-block` hint above) or `cancelled`
(a held job is cancellable like any in-flight job). A hold can also time
out: on a deployment that sets a review deadline (`JOB_HOLD_TTL_HOURS`), a
job nobody reviews in time is auto-rejected — `failed` with the
`policy-block` hint (`hookPoint: "result"`), the reservation refunded and
the withheld output deleted; it is never auto-approved. Without that
setting a hold waits for a reviewer indefinitely.

A job reports `status: "queued"` while it is **waiting for a free slot**
(when your account's concurrency limit is reached): your plan runs a set
number of jobs at once, and a job past that waits in line until one of yours
finishes. `queued` is an in-flight status like `pending` — keep polling; the
job then moves to `processing` and on as usual, and it is cancellable while it
waits. Your credits stay reserved (`credit_status: "reserved"`) for the whole
wait. A job that waits longer than the platform's queue timeout, or that loses
its place in line, ends `failed` with the `queue-timeout` hint
([above](#job-failure-hints-error_hint-and-credit-status)) and is refunded —
run it again. Measure your client's own deadlines from when the job started
running, not from when it was created. Both `queued` and the `queue-timeout`
hint occur only once an administrator turns concurrency limits on (an admin
setting, off by default, that cannot be turned on yet in this release); until
then every job starts at once and never reports `queued`.

#### Background scrapes

A Web Scrape or Meta Ads Library scrape that asks for a job id
(`respondAsync: true`), and every Site Capture and Instagram scrape, answer
`{ "jobId": "…", "status": "pending" }` at once and run as a background job:
poll `GET /v1/jobs/:id` until it ends. Such a job is picked up again after a
server restart; one that was already running re-attaches to the scrape it
had started and recorded, rather than starting another. Your credits are
never charged twice for one scrape.
Each server runs a limited number of scrapes at once, so under heavy load a
scrape may start a little later; it waits without failing and stays
cancellable.

#### Busy answers (`503 lane_busy`)

What is true today: approving a character's portrait or an entity's main
image is never held up — the approval completes at once — and model training
(character training) and the Workflow Copilot run outside any concurrency
limit.

> **Not active yet.** Everything below applies only once an administrator
> turns concurrency limits on, which cannot be done in this release. Until
> then no request or job waits for a slot and none is answered `lane_busy`:
> every call runs at once, exactly as before.

Once limits are on, the same per-account limit covers work a request does
while you wait for its answer. Such a request waits for a free slot before it
reserves any credits, and if none frees in time it is answered
`503 lane_busy` with a `Retry-After` header (`60`, in seconds) — nothing was
created or charged; retry after the delay:

```json
{ "error": { "code": "lane_busy", "message": "Busy right now — try again in a few minutes." } }
```

**How long a request waits** depends on how it is answered: the platform's
live-wait limit, but never longer than its connection can stay open — about
a minute for a plain JSON request, about 45 seconds for a tool call through
the MCP server, and up to 10 minutes for a streamed answer
(`Accept: text/event-stream`). These per-transport figures are provisional
and may change before limits become available.

**Which requests wait.** Only requests that call an AI provider or a text
model *before* they answer: the text-model routes that answer in the request
(Generate Text, AI Agent, Image to Text, Describe to Picker and the other
creative helpers), a Web Scrape or Meta Ads Library scrape held open for its
result, the Suno voice and style-boost calls, and the image and asset routes
that write a missing description with a text model before they start. A
request answered with a job id never waits in the request: the job itself
waits in line as `queued` ([above](#job-failure-hints-error_hint-and-credit-status)).
The background scrapes ([above](#background-scrapes)) wait in line like any
other job and keep a single slot for the whole scrape, its per-ad or per-post
AI analysis included. A workflow node never answers `lane_busy`: inside a run
it waits for its slot like the run's other jobs. An approval's AI caption is
skipped when no slot is free, as it is when the account is out of credits.

## 8b. Pay-as-you-go accounts

You do not need a subscription to use the API. Buying any credit pack —
or loading an arbitrary whole-dollar amount ($5–$1,000) from the Billing
page; larger loads earn a better per-credit rate — activates the
pay-as-you-go tier: balance responses report
`effectiveTier: "payg"`, all models are unlocked, outputs are not
watermarked, and there is no daily spending cap. Credits are valid for 90 days from purchase.
Pay-as-you-go credits are redeemable through the developer surfaces —
API, SDK, CLI, and MCP; using the web studio requires an active
subscription. Subscriptions remain available and always include a lower
per-credit rate at sustained volume.

**Auto-recharge** (optional): in Billing you can set "when my balance drops
below X credits, load $Y" — the amount is charged off-session to your saved
card (any manual load saves it) at the same rate as manual loads. Three
failed charges disable auto-recharge until you re-enable it. Every charge
(manual or automatic) emails a Stripe receipt, and receipt links appear in
the Billing page's Credit Activity. Rollout-gated:
availability may lag this document.

Two behaviors to know:

- **Outputs are public by default.** Private mode is a subscription
  feature (Standard plan and above) — pay-as-you-go outputs appear in
  the public gallery like free-tier outputs do. (Jobs created through
  the MCP server are always private, regardless of tier.) Turning
  private mode on also takes everything you already made out of the
  public gallery, in the same step: other people can no longer see those
  items, open them from their favorites, or use them as an input. A
  generation that finishes during the switch is caught by a second pass
  right after it, and one that finishes later stays private. Turning
  private mode off again applies to new outputs only: items the switch
  hid stay private, even if a moderation hold on one is lifted later.
  Leaving a plan with private mode for one without it (a downgrade to Free
  or Basic, a cancelled or expired subscription) turns it off the same way:
  new outputs are public again, and everything made while private stays
  private.
- **Media retention follows account activity.** Your generated files are
  stored while your account is active; after roughly 3 months without a
  purchase or any credit spend, files older than 60 days may be cleaned
  up. Returning and spending credits stops future cleanup. Cleanup takes
  the files a generation stored as its own result, including ones its result
  holds inside a structured output (a list of variants, a track file), and
  only those: an input the result repeats is left alone, and a file one of
  your library items still holds (a result you saved, say) stays until that
  item is cleaned up too. Side files a generation keeps next to its result
  are cleaned up with it, including the unstitched clip of a video
  extension. (An older extension stored that clip under a name of its own,
  not the job's; those clips are not cleaned up.) A later extension keeps
  its own copy of the clip it continues from (`chainReferenceUrl` in its
  result), so cleaning up the earlier one never breaks it. An extension that
  fails partway deletes the copies it had made. When a
  file is cleaned up, its link is cleared (set to `null`) in every job
  result that holds it, including results that repeated it as an input, so
  no result keeps a link to a file that is gone. Nothing else in those
  results changes. If storage fails to remove a file, whether during this
  cleanup or when you delete something yourself, the platform tries again on
  later days (a few times at most, on every edition, self-hosted included),
  and the file's link stays in place until the file is really gone. A file
  you deleted yourself (a library item or an upload) whose removal failed is
  kept, and not tried again, when a generation made after the failure links
  it. A file cleanup took is tried again even then.

## 9. Characters

Character routes let you fully script character creation, identity edits,
asset generation, and the portrait-approval pipeline that drives Character
Studio. All routes require an authenticated bearer token (`ndr_…` /
`ndr_app_…` / Supabase JWT) and are scoped to the calling user.

### Lifecycle

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/characters` | List characters (cursor-paginated). Query: `projectId`, `archived=true`, `q` (search — see [below](#search-q)), `limit` (default 100, max 500), `cursor`. Returns `{ characters, nextCursor }` — see [pagination](#get-v1characters--pagination) below. Each row also carries its Keepers shelf state (`catalog`, `catalogSort`, `catalogCategory`), like `GET /v1/characters/:id`. |
| `GET` | `/v1/characters/:id` | Get full character + in-flight portrait/asset jobs. Query: `candidates=all` also returns the current portrait's own take in `previousCandidates`, flagged `isPortrait: true` (default `alternates` leaves it out); the flagged take is absent when its job is older than 7 days or the portrait was not generated by a job. The row also carries its [Nodaro Keepers](#nodaro-keepers--the-shared-catalog) shelf state — `catalog`, `catalogSort`, `catalogCategory` (admin-set; `false` / `0` / `null` on everyone else's rows and on every copy); `/v1/creatures/:id`, `/v1/locations/:id` and `/v1/objects/:id` carry the same three. |
| `POST` | `/v1/characters` | Upsert (create if no `id`, update otherwise). |
| `POST` | `/v1/characters/:id/duplicate` | Fork to a new row with `(copy)` suffix. |
| `POST` | `/v1/characters/:id/restore` | Un-archive a soft-deleted character. |
| `DELETE` | `/v1/characters/:id` | Soft-delete (archive). Restorable. |
| `GET` | `/v1/characters/:id/usage` | List workflows that reference this character. |

The upsert body is documented in `backend/src/routes/characters.ts`. On
UPDATE, only the fields you supply are written; omitted keys are left alone
so partial saves don't clobber asset arrays a worker is concurrently
appending to.

### `GET /v1/characters` — pagination

The list is cursor-paginated. One call returns **at most `limit` rows**
(default 100, max 500), so treating a single response as "all characters"
silently truncates the list for anyone above that count.

```jsonc
{
  "characters": [ /* … */ ],
  "nextCursor": "eyJjcmVhdGVkQXQiOiIyMDI2LTA3LTMxVDEwOjAwOjAxWiIsImlkIjoi…"
}
```

| Field | Meaning |
|---|---|
| `nextCursor` | Opaque token. Pass it back as `?cursor=` to fetch the next page. |
| `nextCursor: null` | You have reached the end — there are no more rows. |

Keep requesting until `nextCursor` is `null`:

```bash
CURSOR=""
while :; do
  RESP=$(curl -s -H "Authorization: Bearer $TOKEN" \
    "$BASE/v1/characters?limit=100${CURSOR:+&cursor=$CURSOR}")
  echo "$RESP" | jq -r '.characters[].id'
  CURSOR=$(echo "$RESP" | jq -r '.nextCursor // empty')
  [ -z "$CURSOR" ] && break
done
```

Notes:

- The cursor is a **keyset** over `(created_at, id)` — the ordering is
  `created_at DESC, id DESC`. Pairing the id with the timestamp is what keeps
  rows created in the same transaction (identical `created_at`) from being
  skipped at a page boundary.
- The cursor is **opaque**: do not parse, construct, or persist it across
  releases. Only ever echo back a `nextCursor` the server gave you.
- A malformed cursor is a `400 validation_error`, not a silent reset to the
  first page.
- `archived=true` pages the same way, over the archived set, and so does a
  search (`q`): keep sending the same `q` with each `cursor`.
- Rows created *while* you are paging (newer than page 1's boundary) are not
  picked up by the walk — restart from no cursor to see them.

### Search (`q`)

`GET /v1/characters?q=red%20car` lists only the characters whose **name or
description** contains every word of `q`, ignoring case — so `red car` finds
"Car, red". `GET /v1/locations`, `GET /v1/objects`, `GET /v1/creatures` and
`GET /v1/faces` take the same `q` and match the same two fields, and
`GET /v1/library` takes it for the filename ([Your media library](#your-media-library)).

- **Words.** `q` is split on spaces into words, and only the first 5 are
  searched. Each word may be in the name or in the description; all of them
  must be there, in any order.
- **Every character of a word is matched as itself**: `%`, `_` and `*` are not
  wildcards, and punctuation is kept — `Smith,` needs the comma. Commas,
  quotes, brackets and backslashes need no escaping beyond ordinary URL
  encoding (`?q=100%25` searches for `100%`).
- Leading and trailing spaces are ignored, and a blank `q` is no search.
  More than 200 characters, or a NUL character, is a `400 validation_error`.
- `q` combines with every other filter and with pagination — `projectId` on
  all five, `archived=true` on all but `/v1/faces`, which has no archive —
  and results keep the list's order (newest first).
- The generated caption (`canonicalDescription`) is not searched.
- Saved posts and collection records also take `q` as up to 5 words that must
  all appear; there, punctuation is removed before the words are matched.

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/v1/characters?q=maya&limit=20"
```

### Generation

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/generate-character` | Generate 1 / 2 / 4 portrait candidates. |
| `POST` | `/v1/generate-character-asset` | Generate one expression / pose / angle / lighting variant. |
| `POST` | `/v1/generate-character-motion` | Animate the character's portrait into a motion clip. |

All generation routes return at minimum `{ jobId }`. `/v1/generate-character`
additionally returns `{ jobIds: string[] }` so multi-candidate runs are
trackable. With `count` 2 or more, `/v1/generate-character`,
`/v1/generate-creature` and `/v1/generate-location` (like `/v1/generate-object`,
and `/v1/video-sfx` with `versions` 2 or more) make the candidates as one
batch, the way an [image batch](#4g-several-images-in-one-call-count-models)
does: the balance is
checked against the whole batch, each candidate is charged its own price, and
a failure before they are queued refunds and removes them all. With
`Idempotency-Key: K`, candidate *i* is keyed `K:i`, so repeating the request
with the same key returns the same job ids and never charges a candidate
twice. When every candidate exists and is running or done, the repeat is
answered from them before any balance check (`deduped: true` and
`X-Dedup-Hit: 1`), so it cannot answer `402` for candidates that are already
paid for; a batch that was only partly made is completed, checked and charged
for the candidates still missing. Two requests with the same key at once do
not split the batch: the second waits for the first, or answers
`409 batch_in_progress` if the first is still working after 15 seconds (retry
it). A key belongs to one request: repeating it with a different body while
any of its candidates still waits, or on a different route (the key already
belongs to that route's jobs), answers `422 idempotency_key_reused`, and
nothing is charged or queued. Without a key every request is a
new batch; `count: 1` is a single job, keyed `K` as before. When a run's
candidates cannot all be queued to start, the route answers
`500 internal_error` with `error.startedJobIds` naming the candidates that did
start (follow those; the list is empty when none did); the others are failed,
their credits refunded and their rows removed, and the same request with the
same key returns the started ones and starts only the rest. Pass `attachToCharacterId` to auto-attach the result to the
character row when the job completes — no separate `approve` step needed
for single-candidate runs. Add `attachPortrait: false` to keep each take a
candidate instead: only `approve-portrait` then sets the portrait.

`/v1/generate-character` and `/v1/generate-creature` also take an optional
`subject` — WHO the picture shows as picker-catalog ids (a person's age, hair
and styling, a held prop, a material, an animal), the same object, keys and
bounds as [`/v1/generate-image`'s](#structured-subject-subject). The platform
writes the wording and folds it into the prompt it sends (right after
`seedPrompt` or `description` and the row's own person and wardrobe picks; a
pick both carry with the same wording is phrased once), so send the ids rather
than writing the words into `seedPrompt` yourself — a Keepers shelf, Studio
and a Create Image tile then phrase one pick identically. It is not a prompt
source on its own (`/v1/generate-character` still asks for `seedPrompt`,
`referencePhotos` or `description`), it costs nothing extra, and a `subject`
whose age is a minor's arms the same minor-age floor as the row's own person
value does. These two routes use the still-image wording and never shorten
the clauses — the fold order and prompt-length trimming described under
[Structured subject](#structured-subject-subject) belong to the image and
video routes.

The image-generating routes (`/v1/generate-character`,
`/v1/generate-character-asset`, and the location equivalents
`/v1/generate-location` / `/v1/generate-location-asset`) also accept optional
`quality` (`"medium"` / `"high"` / `"basic"`) and `resolution` (`"1K"` /
`"1.5K"` / `"2K"` / `"4K"` / `"8K"` / `"0.5 MP"` / `"1 MP"` / `"2 MP"` / `"4 MP"`). These are
**credit-affecting** and price exactly like `/v1/generate-image` (composite
ids such as `gpt-image:high` / `nano-banana-pro:4K`) — a 4K / high run
reserves more credits than the same model at its base tier. A value the chosen
model doesn't support is **corrected to one it does** (the same mechanism as
"Parameter corrections" above), never a 400 — and the credits reserved match
the corrected value, not the one you asked for. These four routes apply the
correction but, unlike `/v1/generate-image`, `/v1/image-to-image` and
`/v1/edit-image`, do **not** return an `adjustments` array — the corrected
value is visible only in the job's persisted `input_data` (`GET /v1/jobs/:id`),
not in the route's own response body.

### Portrait approval

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/characters/:id/approve-portrait` | Set the row's `source_image_url` from a completed candidate job AND fire the LLM caption. |
| `POST` | `/v1/characters/:id/llm-caption` | Re-run the LLM caption against the current portrait. |

`approve-portrait` body: `{ candidateJobId: <uuid> }`. The candidate must be
`status="completed"` and belong to the caller. The route returns
`{ portraitUrl, canonicalDescription }` — `canonicalDescription` is `null` if
the LLM caption sub-failed (portrait still set; retry via `llm-caption`).

The caption is billed: a Claude Sonnet 4.6 vision call charged for the tokens
it used, at that model's rate (≈20 credits<!-- credits: prompt-helper:claude-sonnet-4.6 --> typical, under
`prompt-helper:claude-sonnet-4.6`; [LLM model rates](pricing/llm-models.md)) —
on `approve-portrait`, on `llm-caption`, and on every location, object and
creature `approve-main-image` / `llm-caption`. An approval is never refused for
credits: with too little balance for the caption, the image is still approved,
the caption is skipped (`canonicalDescription` `null`, or `""` for objects) and
`llm-caption` writes it later. A caption the provider billed is charged even
when it comes back empty; one it did not bill is refunded.

Both routes change the character, so an OAuth app token needs `assets:write`
(`403 insufficient_scope` without it), the same as creating or deleting one.
The same holds for `approve-main-image` and `llm-caption` on locations,
objects and creatures. Your own session and API keys need no scope.

### Worked example: create → generate → approve

```bash
TOKEN="ndr_..."
BASE="https://nodaro.example.com"

# 1. Create the character row.
CHAR=$(curl -s -X POST "$BASE/v1/characters" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "nodeId": "scripted",
        "name": "Kira",
        "description": "young protagonist with auburn hair",
        "style": "realistic",
        "seedPrompt": "kira portrait, warm natural lighting"
      }' | jq -r .id)

# 2. Generate 4 portrait candidates, auto-attaching to the row.
JOB_IDS=$(curl -s -X POST "$BASE/v1/generate-character" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
        \"name\": \"Kira\",
        \"seedPrompt\": \"kira portrait, warm natural lighting\",
        \"count\": 4,
        \"attachToCharacterId\": \"$CHAR\"
      }" | jq -r '.jobIds | join(" ")')

# 3. Poll each job until done, then approve your favorite.
for JOB in $JOB_IDS; do
  while true; do
    STATUS=$(curl -s -H "Authorization: Bearer $TOKEN" \
      "$BASE/v1/jobs/$JOB" | jq -r .status)
    [[ "$STATUS" == "completed" || "$STATUS" == "failed" ]] && break
    sleep 3
  done
done

PICK=$(echo "$JOB_IDS" | awk '{print $1}')
curl -s -X POST "$BASE/v1/characters/$CHAR/approve-portrait" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"candidateJobId\": \"$PICK\"}" | jq .

# 4. Generate an "smile" expression off the approved portrait.
curl -s -X POST "$BASE/v1/generate-character-asset" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
        \"name\": \"Kira\",
        \"assetType\": \"expressions\",
        \"variant\": \"smile\",
        \"attachToCharacterId\": \"$CHAR\",
        \"attachToColumn\": \"expressions\",
        \"attachName\": \"smile\"
      }"
```

A complete walkthrough — including motion generation and using character
assets as references in downstream image/video calls — is in
[Character Platform](./character-platform.md).

## 10. Objects

Object routes let you fully script object (prop / product / vehicle / etc.)
creation, identity edits, asset generation, and the main-image approval
pipeline that drives Object Studio. All routes require an authenticated
bearer token (`ndr_…` / `ndr_app_…` / Supabase JWT) and are scoped to the
calling user.

### Lifecycle

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/objects` | List objects. Query: `projectId`, `archived=true`, `q` (the name-or-description [search](#search-q) of `/v1/characters`); optional `limit` (max 500) + `cursor` opt into the same cursor pagination as `/v1/characters` and add `nextCursor` to the response — without `limit` the full legacy listing returns, unchanged. `/v1/creatures`, `/v1/locations` and `/v1/faces` accept the identical parameters. Each row also carries its Keepers shelf state (`catalog`, `catalogSort`, `catalogCategory`), like the by-id read. |
| `GET` | `/v1/objects/:id` | Get full object + in-flight asset jobs. Archived rows return uniform 404 `not_found`. Carries the row's Keepers shelf state (`catalog`, `catalogSort`, `catalogCategory`) like `/v1/characters/:id`. |
| `POST` | `/v1/objects` | Upsert (create if no `id`, update otherwise). Optimistic-concurrency via `expectedUpdatedAt`. |
| `POST` | `/v1/objects/:id/restore` | Un-archive a soft-deleted object. |
| `DELETE` | `/v1/objects/:id` | Soft-delete (archive). Restorable. |
| `DELETE` | `/v1/objects/:id?permanent=true` | Permanent destroy. Row must already be archived (400 `not_archived` otherwise). |

**What a permanent delete removes from storage.** A permanent delete of an
object, creature, location or library item removes the row, and deletes the
stored files it names only when they are provably yours and no one else's: a
file one of your generations made, a file you uploaded, or one in your upload
folder — and not a file another user's generation made, one in their upload
folder, or one another user's library still holds. Any other file the row names
stays in storage. The row is still removed; its size is credited back to your
storage quota only for the row that was counted against it when the file was
stored. Storage retention cleanup follows the same rule: an expired row whose
file another user's library still holds lets go of the file and is credited
back like a deleted one, and an expired row naming a file no one can be shown
to own keeps it (the file stays in storage). These four kinds of rows, and
characters, are written only through the API: a direct database write from a
signed-in browser session is refused.

The upsert body is documented in `backend/src/routes/objects.ts`. On
UPDATE, only the fields you supply are written; omitted keys are left alone
so partial saves don't clobber asset arrays a worker is concurrently
appending to. Worker-owned asset buckets (`angles` / `materials` /
`variations` / `motion_clips`) are intentionally dropped on UPDATE — a
stale-snapshot save would clobber the worker's atomic
`append_object_asset()` writes.

### Generation

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/generate-object` | Generate 1 / 2 / 4 candidate main images. |
| `POST` | `/v1/generate-object-asset` | Generate one angles / materials / variations / custom variant. Studio-gated LLM draft when `attachToObjectId` set + `description` omitted. |
| `POST` | `/v1/generate-object-motion` | Animate the object's main image into a motion clip (i2v). Defaults: provider `kling-turbo`, aspect ratio `1:1`. |

`/v1/generate-object` returns a discriminated union: `{ jobId }` for
`count: 1` (default) and `{ jobIds: string[] }` for `count: 2 | 4` — branch
on `"jobIds" in response`. Several candidates are made as one batch under
per-candidate keys (`K:i`), as [character generation](#9-characters) describes:
a repeat with the same key returns the same jobs (`deduped: true` when they
all already existed) and starts only what is missing. When a run's candidates
cannot all be queued to start, `/v1/generate-object` answers
`500 internal_error` with `error.startedJobIds` naming the candidates that did
start (follow those; the list is empty when none did); the others are failed,
their credits refunded and their rows removed, and the same request with the
same key returns the started ones and starts only the rest. The asset / motion routes always return
`{ jobId }`. Pass `attachToObjectId` to auto-attach the result to the
object row when the job completes — no separate approval step needed for
single-candidate runs.

### Main-image approval

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/objects/:id/approve-main-image` | Set the row's `source_image_url` from a completed candidate job AND fire the LLM caption. Accepts `expectedUpdatedAt` for optimistic-concurrency. |
| `POST` | `/v1/objects/:id/llm-caption` | Re-run the LLM caption against the current main image. Idempotent retry — does NOT accept `expectedUpdatedAt`. |

`approve-main-image` body: `{ candidateJobId: <uuid>, expectedUpdatedAt? }`.
The candidate must be `status="completed"` and belong to the caller. The
route returns `{ sourceImageUrl, canonicalDescription }` —
`canonicalDescription` is `""` (not null) when the LLM caption sub-failed
(main image still set; retry via `llm-caption`). The `llm-caption` route
502s on LLM failure and 400 `main_image_required` when no main image is
set yet. OAuth app tokens need `assets:write` for both routes.

### Worked example: create → generate → approve

```bash
TOKEN="ndr_..."
BASE="https://nodaro.example.com"

# 1. Create the object row.
OBJ=$(curl -s -X POST "$BASE/v1/objects" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "nodeId": "scripted",
        "name": "Antique Lantern",
        "description": "Weathered brass lantern with hand-engraved filigree",
        "category": "tool",
        "style": "realistic"
      }' | jq -r .id)

# 2. Generate 4 main-image candidates, deferring auto-attach.
JOB_IDS=$(curl -s -X POST "$BASE/v1/generate-object" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
        \"name\": \"Antique Lantern\",
        \"count\": 4
      }" | jq -r '.jobIds | join(" ")')

# 3. Poll each job until done, then approve your favorite.
for JOB in $JOB_IDS; do
  while true; do
    STATUS=$(curl -s -H "Authorization: Bearer $TOKEN" \
      "$BASE/v1/jobs/$JOB" | jq -r .status)
    [[ "$STATUS" == "completed" || "$STATUS" == "failed" ]] && break
    sleep 3
  done
done

PICK=$(echo "$JOB_IDS" | awk '{print $1}')
curl -s -X POST "$BASE/v1/objects/$OBJ/approve-main-image" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"candidateJobId\": \"$PICK\"}" | jq .

# 4. Generate a "gold" materials variant off the approved main image.
curl -s -X POST "$BASE/v1/generate-object-asset" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
        \"name\": \"Antique Lantern\",
        \"assetType\": \"materials\",
        \"variant\": \"gold\",
        \"attachToObjectId\": \"$OBJ\",
        \"attachToColumn\": \"materials\",
        \"attachName\": \"gold\"
      }"
```

A complete walkthrough — including motion generation, the Studio-gated LLM
draft on `generate-object-asset`, the 5-tab Studio surface, and using
object assets as references in downstream image/video calls — is in
[Object Platform](./object-platform.md).

### Nodaro Keepers — the shared catalog

A shelf of characters, creatures, locations and objects that the platform's
admins curate from their own items and everyone can use (Business and Cloud
editions — the ones with sharing). Using one copies it into your own account
through the same rule as cloning a community listing: a row of your own
(editable in Studio, listed with your other items, deletable) with the public
text, the main image and the variant assets that keep its renders consistent
(angles, expressions, poses, …) — every file copied into your own storage and
counted against it; a premade or library voice carried, a custom or cloned
voice reduced to its name and sample; the owner's picker selections,
reference photos and trained-model fields never carried. The original is
never changed, a later change to it does not reach the copies, and taking it
off the shelf removes no copy. Reading and copying cost no credits.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/keepers/catalog` | The shelf. **Public** — no credential, like `/v1/node-presets/factory`, so a guest browses it. Query: `kind` (`character` / `creature` / `location` / `object`; omitted, the page runs through the kinds in that order), `limit` (1–200, default 50), `cursor` (a previous page's `next`). Returns `{ data: [{ id, kind, name, description, imageUrl, previewUrl, category, sort, createdAt }], next }` — `previewUrl` is a 480px-wide copy of `imageUrl` for a tile; `category` the shelf heading, `sort` the shelf order (lowest first; then newest first). Display fields only: never a user id, a prompt, a reference photo or a LoRA field. An unreadable `cursor` is a 400 `validation_error`, never page 1. Served with `Cache-Control: public, max-age=60` (an admin's change shows within a minute) and limited to 60 requests a minute per address (429 past it). |
| `POST` | `/v1/keepers/catalog/:kind/:id/copy` | Use one: your own copy of it. Returns `{ id, name, kind, created }` — `id` is your row (`GET /v1/characters/:id` and the others read it). One copy per caller and item: a second call (or two at once) returns the same copy with `created: false`; a copy you archived comes back un-archived — and a copy you already have is yours whether or not the item is still on the shelf. The copy lands in your default project with a fresh canvas id. 404 `not_found` for an item that is not on the shelf (and that you have no copy of); 413 `storage_limit_exceeded` when its files do not fit your storage (nothing is kept then); 403 `personal_space_disabled` when your organization closed the personal space a copy lands in — the community clone's answers. OAuth apps need `assets:write`. |
| `PUT` | `/v1/characters/:id/catalog` (and `/v1/creatures/`, `/v1/locations/`, `/v1/objects/`) | **Admin only**, on the admin's own items: `{ catalog: boolean, sort?: integer, category?: string \| null }` puts the item on the shelf or takes it off (`sort` an integer within ±1,000,000; `category` up to 80 characters; both kept when omitted; `category: null` or a blank string clears it). Returns `{ id, kind, catalog, sort, category }`. 403 `forbidden` for anyone who is not a platform admin, or for an OAuth app token (a session or the admin's personal token only); 404 `not_found` for an item that is not the admin's. An item with no main image stays off the shelf even when marked. Cloud and Business editions (the ones with an admin). The same switch is in the editor: an admin's Studio header (character, creature, location, object) has a Keepers shelf button that reads the item's own state and writes through this route. |

```bash
# A guest reads the shelf
curl "$API/v1/keepers/catalog?kind=character&limit=20"

# A signed-in user takes one
curl -X POST "$API/v1/keepers/catalog/character/$ITEM/copy" -H "Authorization: Bearer $TOKEN"
# → { "id": "…", "name": "Mira", "kind": "character", "created": true }

# An admin puts one of their own characters on the shelf
curl -X PUT "$API/v1/characters/$MINE/catalog" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{ "catalog": true, "sort": 1, "category": "Heroes" }'
```

## 11. Node discovery

`GET /v1/nodes` and `GET /v1/nodes/:type` let clients enumerate every
node type the server has registered without hard-coding a list.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/nodes` | Return the full node registry (`{ data: NodeDescriptor[] }`). Responses are cached for 5 minutes (`Cache-Control: public, max-age=300`). |
| `GET` | `/v1/nodes/:type` | Return a single descriptor by node type string. 404 `not_found` when the type doesn't exist. |

`NodeDescriptor` fields (subset): `type`, `label`, `category`,
`outputType`, `creditCost` (the credits a run is charged, the same figure as the node's Run button: one number for a flat price, a `"min-max"` range for a node priced per model or setting — Cloud only; community and business installs have no credit system and omit the field), `estimate` (`true` when `creditCost` is a metered LLM node's typical call on its default model — charged its actual usage, shown `≈N`; Choose Best states its free strategies up to its AI judge's typical call on the default judge, a `"0-N"` range marked `estimate`; absent for a fixed price; a metered LLM node whose default model has no price yet lists `creditCost: "unpriced"` — a run on it is refused `validation_error` with `reason: "llm_model_unpriced"`), `creditRate` (a node charged per unit of its own measure, whose `creditCost` is a word rather than a number — Speaker Frames, `"per-1000-frames"`: `{ identifier, unit, creditsPerUnit, minUnits, rounding, note }`. `creditsPerUnit` is the exact charged credits of one unit, not rounded — 2.2<!-- credits-rate: speaker-frames --> for a Speaker Frames block of 1,000 sampled frames — and `rounding: "ceil-run-total"` means a run of N units (at least `minUnits`) is charged `ceil(N × creditsPerUnit)`, rounded up once: 11 blocks are 25<!-- credits: speaker-frames@11 -->, not 11 × the one-block price. `identifier` is the price id, `unit` a token naming the unit. Cloud only, like `creditCost`), `inputSchema`
(JSON Schema for the node's config fields), `providers` (supported
provider slugs), `capabilities` (feature flags the node exposes). Nodes
with per-model constraints carry additional discovery fields —
`maxDurationSec` (hard duration ceiling), `sparseProviders` (models whose
segment-duration menu is sparse; off-menu values snap to the nearest
entry), `providerResolutions` (per-model resolution tiers, e.g.
`{ "minimax-h3": ["2K", "768P"] }`), `providerResolutionWire` (display
resolution → the literal wire value the API expects — send `"768P"`, not
`"768p"`, to reach minimax-h3's cheap tier), and `soundtrack` (Generate
Video Pro: the deployed engine accepts the original-audio `soundtrack`
input). The exact shape grows over time — treat unknown fields as
forward-compatible.

Every AI prompt node also lists `promptPrefix` and `promptSuffix` (`text`) in
`inputSchema` — see [Prompt pre & post text](./prompt-pre-post-text.md).

Neither endpoint requires authentication; they expose only registry
metadata and prices. No scopes required. Both describe what a USER of the
instance can use: a node the deployment withholds from users is absent, and
Web Scrape's description leaves out any source it withdraws (its Instagram
source follows the Instagram node's availability).

### Which models have a content filter forced on

`GET /v1/provider-safety/locks` answers `{ "forcedOn": ["seedance-2"] }`: the models a deployment administrator has forced the content filter on for. A client that offers a filter choice for one of these models should show it on and locked; empty when none is forced.

### Model catalog

`GET /v1/models` — the REST twin of the MCP `list_models` tool, for plain
SDK/HTTP clients. Public (model availability is not a secret), cached 5
minutes (`Cache-Control: public, max-age=300`). A model this deployment does
not offer is not listed — a model its admin switched off included: the same
switch refuses a run of it (`403 model_not_available`), so a client that
caches the list for the five minutes may still name one. Returns
`{ sections, recommendations, totalModels }`: models grouped by kind
(`image` / `video` / `audio`) and vendor family, each with capability
sheets (`modes`, `features`, `aspectRatios`, `resolutions`, `qualities`,
`backgrounds`, `durations`, the size rules and the output formats below),
per-variant credit `pricing` — the credits a run is charged, the price
`GET /v1/credits/model-cost` returns for that variant (Cloud only — like
`creditCost` on `/v1/nodes`, editions without a credit system omit it), compact
`promptTips`, and the
`doctrineCovered` truth flag (`true` only when a sourced per-family prompt
doctrine exists — gate "vendor doctrine" badges on it; never overclaim).
A video model that takes a [reference task type](#seedance-25-reference-task-type)
lists the values it takes in `referenceTaskTypes` (`["reference", "edit", "extend"]`
on `seedance-2-5`; absent on every other model).

(Cloud edition only) A video model lists only the choices it is offered right
now. Where a deployment cannot serve some of a model's values for the time
being (a resolution, a length, an aspect ratio, sound, a reference task type, a
kind of input or a mode), they are left out of its lists (`resolutions`,
`durations`, `aspectRatios`, `referenceTaskTypes`, `modes`), the matching
`features` (`audio`, `end-frame`, `reference-image`, `video-reference`) are
dropped, a `defaultResolution`, `defaultDuration` or `autoDuration` that is one
of them is left off, and the `pricing` rows of a hidden resolution, length or
reference video are not listed. A request that still makes one is refused with
`422 route_cannot_take_request`, `reason: "choice_not_offered"` (see
[Error envelope](#8-error-envelope)); it is never changed to another value. The
same values are listed per model in `models.hiddenChoices` of
`GET /v1/surface/availability`. MCP `list_models` lists models the same way.
Only a generation request (image-to-video or text-to-video) is judged on its
size, length, shape, sound and inputs; an edit or an extend it declares, a
voiced request, an Extend Video, a Lip Sync and a Video to Video edit are
judged by the mode they make alone (an edit set to Auto length is offered and
runs), and a draft also by the size its 1080p finalize renders at (a draft
whose finalize size is hidden is refused up front, naming 1080p). A setting a
request leaves out is judged as the value the run asks for it (the model's
default). `GET /v1/models` is cached for 5 minutes (`Cache-Control: public, max-age=300`),
so a list read in that window can still show a value hidden since, or leave out
one offered again; the request itself is always judged on the hidden choices of
the moment. `GET /v1/surface/availability` is not cached: read it again to follow
them (the editor and published apps read it again when the page regains focus,
every 5 minutes while shown, and at once after a `choice_not_offered` refusal).

Every model also names its **maker** and carries the maker's mark, except a
model offered under the instance's own label, which names no maker (`maker` is
absent and `logoUrl` is `null`):

| Field | Type | Meaning |
|---|---|---|
| `maker` | `{ id, name }`, absent on a model offered under the instance's own label | The company that made the model. `id` is stable — one per company, the company's name lowercased and hyphenated (`google`, `black-forest-labs`, `bytedance`) — so an app can key its own assets on it; a newer server can add makers, so handle an id you do not know. It is not always the `family` the model is grouped under: a few families name a lab, a product line or a cloud brand (Tongyi-MAI and HappyHorse are Alibaba's, Depth Anything and Volcengine are ByteDance's, InfiniTalk is Meituan's). |
| `logoUrl` | string \| `null` | The maker's official mark (an SVG) on this instance's own media CDN, or `null` when the instance does not publish one for that maker — draw a fallback then (the maker's name or initial). Use the address as given: it carries its file's version (`?v=…`), so a replaced mark arrives under a new address. |

A mark is published by the instance's operator, and the server lists its
address only once the file is in storage — never before it is uploaded (see
[Model maker marks](./deployment.md#model-maker-marks-logourl)).

A few image models render fewer sizes at some aspect ratios, or a transparent
background at one size only, and a few models declare the size a request
naming none lands on. Their capability sheets say so, with these fields
(absent on every other model, and on an older server):

| Field | Type | Meaning |
|---|---|---|
| `defaultResolution` | string | The size a request that names no `resolution` lands on, spelled as in `resolutions`, where the model declares one: `1K` on FLUX 3 Klein (`flux-3-klein`, `flux-3-klein-i2i`), on Nano Banana 2, 2.1 and 3 (`nano-banana-2`, `nano-banana-2-1`, `nano-banana-3`) and on GPT Image 2 and 2.5 (`gpt-image-2`, `gpt-image-2-5-flare`, `gpt-image-2-5-sunburst`, and their `-i2i` edit models), `2K` on Seedream 5.5 and MiniMax H3 Image (and their `-i2i` edit models), `720p` on PixVerse V6 Max. Read it instead of assuming the first entry of `resolutions` is the default. |
| `resolutionsByAspectRatio` | `{ [ratio]: string[] }` | The aspect ratios at which the model renders fewer sizes than `resolutions`, each with the sizes it renders there, spelled as in `resolutions`. A ratio not listed renders every entry of `resolutions`. A request for a size its ratio does not render runs, and is charged, at the largest size the ratio renders at or below it, and the response's `adjustments` say so ([4d](#4d-parameter-corrections-adjustments)). |
| `transparentResolution` | string | The one size a transparent background (`background: "transparent"`) renders at. A transparent request at another size runs, and is charged, at this one, reported in `adjustments`. |
| `backgroundOnlyAtTransparentResolution` | `true` | The model takes a background setting only at `transparentResolution`: at any other size none is sent, so `opaque` there renders as `auto` (reported in `adjustments`). |

GPT Image 2.5 (`gpt-image-2-5-flare`, `gpt-image-2-5-sunburst` and their
`-i2i` edit models) renders 27:16, 16:27, 9:8 and 8:9 at 1K only, and a
transparent background at 1K:

```json
{
  "id": "gpt-image-2-5-flare",
  "aspectRatios": ["auto", "1:1", "16:9", "9:16", "27:16", "16:27", "9:8", "8:9"],
  "resolutions": ["1K", "2K", "4K"],
  "resolutionsByAspectRatio": { "27:16": ["1K"], "16:27": ["1K"], "9:8": ["1K"], "8:9": ["1K"] },
  "backgrounds": ["auto", "opaque", "transparent"],
  "transparentResolution": "1K",
  "backgroundOnlyAtTransparentResolution": true
}
```

(Abridged: only the fields this section is about, and not every ratio.) A
size menu offers, at the chosen ratio, `resolutionsByAspectRatio[ratio]` when
the ratio is listed there, else `resolutions`. GPT Image 2 (`gpt-image-2` and
`gpt-image-2-i2i`) lists no `resolutionsByAspectRatio`: it renders every ratio
it offers, `auto` and 1:1 included, at 1K, 2K and 4K. GPT Image 2.6 Flare and
Sunburst list `transparentResolution: "1K"` and no `resolutionsByAspectRatio`.

A model that writes more than one kind of file lists them (absent on every
other model, and on an older server):

| Field | Type | Meaning |
|---|---|---|
| `outputFormats` | string[] | The files the model writes (`png`, `jpeg`, `webp`, `gif`, `svg`), its default first: the values `outputFormat` takes. |
| `gifFrameSize` | number | With `gif` listed: the pixel size of every frame (square). A GIF ignores `aspectRatio` and `resolution`. |
| `gifFrames` | `{ min, max, default, values? }` | With `gif` listed: the frames `gifFrames` takes, a whole number from `min` to `max`, or one of `values` where the model takes only some. |
| `gifFrameDurationMs` | `{ min, max, step, default }` | With `gif` listed: how long each frame shows, in ms. |
| `svgLevels` | string[] | With `svg` listed: the levels of detail `svgLevel` takes, the default first. |

```json
{
  "id": "gpt-image-2-6-flare",
  "outputFormats": ["png", "jpeg", "webp", "gif", "svg"],
  "gifFrameSize": 512,
  "gifFrames": { "min": 2, "max": 16, "default": 9 },
  "gifFrameDurationMs": { "min": 20, "max": 2000, "step": 10, "default": 200 },
  "svgLevels": ["standard", "detailed", "max"]
}
```

`GET /v1/model-makers` returns only the makers, for an app that draws marks
and does not need the catalog: `{ makers: [{ id, name, logoUrl }] }`, every
maker the platform knows (the same `id`, `name` and `logoUrl` as above, so the
two never disagree), public and cached 5 minutes like `GET /v1/models`. It
lists a maker even when none of its models is offered for discovery.
The MCP `list_models` tool carries `maker` but not `logoUrl`.

A speech model (`mode: tts`, and the dialogue models) lists a second
`pricing` row, `<model>:per-100-chars`, on an instance that prices speech
by length: the credits of one started 100 characters of the text sent. A
request is priced as a whole and rounded once, so `N × that row` (with
`N = max(8, ceil(characters / 100))`) is only an upper bound of what it
costs. The exact price is the identifier `<model>:per-100-chars:<N>u`,
which `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost`
answer — the figure the request is charged; quote that rather than
multiplying. A client that does not see the row (it is absent where length
pricing is off, and so is every `:<N>u` identifier) quotes the model's flat
row, and the two never appear together with different meanings.

The same holds for every run priced per unit: the minutes of an Apply EDL
or Speaker View render, the 5-second units of Trim Video, Loop Video,
Combine Videos, Assemble Narrated Video and Mask Composite, the
seconds of an LTX 2.3 Pro extend or retake, and the started minutes of a
dub (`elevenlabs-dubbing`, Hebrew `elevenlabs-dubbing-v2`), and the started
blocks of 1,000 sampled frames of a Speaker Frames run (`speaker-frames`, at
least one block). The row is the
price of one unit, and a run is priced as a whole and rounded once, so
`N × the row` can come to more than the run costs. The exact price of N
units is the identifier `<row>:<N>u` — for example `apply-edl:4u`,
`elevenlabs-dubbing:3u`, `speaker-frames:11u`, or `ltx-2.3-pro-retake:per-second:2.5u` (N is
fractional where the run's units are; a dub is charged whole minutes, 1 to
30, and Speaker Frames whole blocks) — which both endpoints answer. A row not charged per unit, or a unit
count no run of it can have, lands in `missing`.

A Seedance 2.5 Extend Video run is priced the same way, on its resolution's
two-second row (`seedance-2-5-extend:<resolution>:per-2s`), at units =
(seconds of the source sent + seconds added) ÷ 2, and so is a Seedance 2.5
Flash Extend run, on its own rows (`seedance-2-5-flash-extend:<resolution>:per-2s`,
480p or 720p). `@nodaro/shared`'s
`seedanceExtendSourceCreditId(sourcePictureSec, duration, resolution, provider)`
(`provider` defaults to `seedance-2-5-extend`) builds that identifier for a source whose picture length you have measured, by the
rule the charge reads; with no known length it names the whole 10-second
window, the most a run of that length costs, and for a source shorter than
the 1.8 seconds an extend needs (2 seconds on Seedance 2.5 Flash Extend) it names none (the extend refuses it) (see
[Extend Video](nodes/ai-video/extend-video.md#seedance-25-extend-credits)).

A Gemini Omni Flash 1.2 Extend run (`gemini-omni-flash-1-2-extend`) is
charged per second sent and added on two rows of its own — the seconds of the
source sent (`gemini-omni-flash-1-2-extend:source:per-second`) and the seconds
added at its resolution (`gemini-omni-flash-1-2-extend:<resolution>:per-second`),
the total rounded up to the next 10 before the pricing settings apply — so a
whole run is priced under its own identifier,
`gemini-omni-flash-1-2-extend:<resolution>:sent-<S>s:added-<A>s` (`<S>` the
seconds of the source sent, at most 10; `<A>` the seconds added), which both
endpoints answer with exactly what the run is charged. `@nodaro/shared`'s
`geminiOmniExtendQuoteCreditId({ sourcePictureSec, duration, resolution })`
builds it (no known length: the whole 10 seconds) and
`parseGeminiOmniExtendQuoteCreditId` reads it back (see
[Extend Video](nodes/ai-video/extend-video.md#gemini-omni-flash-12-extend-credits)).

So `GET /v1/credits/model-cost?model=speaker-frames` answers ONE block's
price, 3<!-- credits: speaker-frames --> — the least a run is charged, never
a run's price: a run of 11 blocks is charged 25<!-- credits: speaker-frames@11 -->,
where 11 × 3<!-- credits: speaker-frames --> would say 33<!-- credits: 11*speaker-frames -->. A Speaker Frames run's blocks are counted by the
server from the edit it samples, so to quote a run before it starts, send the
workflow to `POST /v1/credits/estimate-workflow` (`{ nodes, edges? }` →
`{ data: { totalCredits, … } }`; `estimate: true` rides along when a metered LLM
node is in the total — its model's typical call, charged its actual usage, so
the total is shown `≈N`: the estimates plus the fixed prices, never a hold): it counts the wired edit's frames the way the
[editor's estimate](./nodes/processing-video/speaker-frames.md#what-the-estimate-shows-before-you-run)
does. With the block count in hand, `speaker-frames:<N>u` is its exact price,
and `GET /v1/nodes/speaker-frames` serves the per-block rate as `creditRate`
([§11](#11-node-discovery)).

For an exact quote of a step priced by its clip's length, an `upload-video`
node in the `estimate-workflow` body may carry the clip's `duration` (seconds)
and `fps` in its `data`, beside its `url`: Video Mask is then quoted at its
frame-rate-priced length, the rule its run is charged by
([Video Mask](./nodes/ai-video/video-mask.md)) — also after a Trim Video or a
Loop Video, which keep the rate, and after a Combine Videos whose clips all
declare the same one.

A Voice Changer Pro convert (`POST /v1/voice-changer-pro`) is priced the
same way: each recast voice is priced in base units and the convert is
charged the sum, rounded once, so per-voice prices do not add up to it.
Its exact price is the identifier `voice-changer-pro:<slot>,<slot>,…`, one
slot per recast voice — `sts-<seconds>` (a speech-to-speech voice, by its
stem length), `respeak-<characters>` (a Re-speak voice on v3),
`respeak-v4-<characters>` (on v4), `respeak-v4t-<characters>` (on v4,
speaking a translation — send the transcript's characters; the server adds
the allowance for a re-rendered line), or the bare kind for an unknown
measure — for example `voice-changer-pro:sts-26.76,respeak-v4-1200`. Both endpoints answer it with
the credits the convert reserves; more than 8 slots, a stem past an hour or
a malformed slot lands in `missing`. See
[Voice Changer Pro](./nodes/ai-audio/voice-changer-pro.md#credit-pricing).
The analyze step (`POST /v1/voice-changer-pro/analyze`) is priced by the
clip's length; its exact price is `voice-changer-pro-analyze:<seconds>s`
(for example `voice-changer-pro-analyze:271.8s`), answered the same way.

An LLM call is charged for the tokens it actually used, at the model's rate
on the lane that served it ([LLM model rates](pricing/llm-models.md)), so it
has no fixed price. Its identifier is the metered price key
`<feature>:<model>`, plus `:direct` when the call runs on the provider's own
API — `llmPriceKey(feature, model, reasoningEffort?, advancedMode?)` from
`@nodaro/shared/llm-models` builds it (for example `llm-chat:gemini-3.6-flash`,
`describe-to-picker:claude-opus-5.5:direct`). Both endpoints answer it with an
**estimate**, a typical call of that feature on that model (Generate Text on
Gemini 3.6 Flash: ≈3 credits<!-- credits: llm-chat:gemini-3.6-flash -->), and say so:
`POST /v1/credits/model-costs` lists such identifiers in `estimates: string[]`
(omitted when a batch asks only fixed prices, so a fixed-price batch answers
exactly as before) and `GET /v1/credits/model-cost` adds `estimate: true` to
its `data` (that answer is never cached). Show an estimate as `≈N`. A model
with no rate on the lane it would be served on cannot be run: the batch lists
its key in `errors`, with `errorCodes: { "<key>": { code: "llm_model_unpriced",
message } }`, and the run itself is refused `400 validation_error` with
`reason: "llm_model_unpriced"` before anything is reserved. A metered key that lands in `missing` means the
server is not pricing LLM calls per model — show no price for it. A Meta Ads
or Instagram scrape with AI analysis is held as its fixed scrape plus one
analysis call per item. Ask for the whole analysis as one id,
`<analysis key>:<items>u` (`scrapeAnalysisQuoteId` in `@nodaro/shared/social`).
The answer is that run's figure: the estimate times the items, rounded up and
marked up once. The served one-call estimate times the items can come to more.

**In the deployment's own unit.** A deployment can show its own unit instead of
credits. There `POST /v1/credits/model-costs` also answers
`display: { unit, decimals, data }` — `data` maps the same identifiers to their
price in that unit, converted by the server (`null` = unavailable) — and
`GET /v1/credits/model-cost` adds `display: { unit, decimals, creditCost }` to
its `data`. An identifier listed in `estimates` is an estimate in both. Render
these as they are rather than converting credits yourself. Where the deployment
names its unit per interface language, `display` also carries
`unitLabels: { "<locale id>": "<word>" }`: show the entry for your interface
language, else `unit` (the server does not know that language, so it sends the
words and you pick). `display` is absent where no unit is configured, and every
other field is unchanged.

Cancelling a metered LLM job never charges its whole hold. A job whose call
has started is charged what it used and the rest is refunded. A job cancelled
before its call starts is refunded, except for what an earlier attempt of the
same job already used. A single
`POST /v1/jobs/:id/cancel` of a running one answers `inFlight: true` and lets
it finish (see [credit status](#job-failure-hints-error_hint-and-credit-status)).

A synchronous metered LLM request (Generate Text, AI Writer, Prompt Helper,
`POST /v1/llm/structured` and the other per-model-priced helpers) that is
cancelled after its credits are held but before its call is sent is never
sent. It answers `409 job_cancelled`. If the server cannot record that the
call is starting, it answers `503 job_start_failed`; retry that one. Neither
charges anything: the hold is refunded.

| Query param | Values | Purpose |
|---|---|---|
| `kind` | `image` / `video` / `audio` | Filter to one media kind. |
| `mode` | e.g. `t2i`, `i2v`, `t2v`, `tts`, `video-analysis` | Filter by operation. `lip-sync` lists every model the Lip Sync node takes (decided 2026-11-24): the lip-sync models and the video models it runs a portrait and a voice through (the Seedance 2 family, MiniMax Hailuo 3, LTX 2.5 Fast). The latter keep their own video `modes` in the entry. |
| `family` | string | Vendor / lab name, e.g. `Google`, `Bytedance`. |
| `featuredOnly` | boolean | Featured models only. |

### What this deployment offers the caller

`GET /v1/surface/availability` — what an app should show the person signed
in: the node types, models, Web Scrape sources and worlds this deployment
offers them. Unlike the two discovery endpoints above, the answer depends on
who asks: an admin is still offered a node the admin switch (Admin →
Availability) withholds from users. So it is answered `Cache-Control:
private, no-store`. A token is optional; signed out, the answer is a user's.
No scopes required.

```json
{
  "nodes": { "denied": ["social-publish"], "hiddenFromUsers": [] },
  "models": { "denied": ["flux-flex"], "restricted": true, "deniedModes": [] },
  "webScrapeSources": { "denied": [], "hiddenFromUsers": [] },
  "worlds": [
    { "id": "image", "enabled": true },
    { "id": "video", "enabled": false }
  ]
}
```

| Field | Meaning |
|---|---|
| `nodes.denied` | Node types the caller is not offered. Saving or running one is refused with `node_not_available`. |
| `nodes.hiddenFromUsers` | For an admin only (empty for anyone else): node types the admin can use and the deployment's users cannot. |
| `models.denied` | Model ids nobody on this deployment is offered (`model_not_available`). |
| `models.restricted` | `true` when the deployment restricts models: its [surface profile](./deployment.md#keys-read-by-client-apps) lists `models.allow` or `models.deny`, or a models override in Admin → Availability leaves a model off. A model an admin switched off on the models page is listed in `models.denied` without being a restriction. The workflow editor starts a new node on a model its menu offers only where this is `true`. A server that predates the field omits it: read that as `false`. |
| `models.deniedModes` | Modes of a model the deployment offers that it cannot run, each written `<model id>:<mode>`. Today the one it can list is `nodaro-video-upscale:transparent`, on a deployment that cannot run Nodaro Video Upscale's Transparent mode: there a request with no `mode` runs (and is priced) in Sharp, and an explicit `"mode": "transparent"` is refused with `503 provider_unavailable`. Empty where every mode runs. A server that predates the field omits it: read that as none. |
| `models.ugcClipCeilingSec` | The longest clip, in seconds, that the video models this deployment renders [UGC Clip](./nodes/ai-video/ugc-clip.md) with can make. An estimate made before a run plans each UGC clip at this length: the step after it (Combine Videos, Trim, Loop, Video SFX, Video Depth and the other steps priced by their input's length) is quoted from it, as the server's own estimate and listed price are. It is present only where the deployment names those models. When it is absent, plan each clip at the longest clip any video model in `GET /v1/models` can make. A server that predates the field omits it. |
| `models.hiddenChoices` | (Cloud edition only) Per model id, the values of each setting the model is not offered right now, for example `{ "<model id>": { "resolution": ["1080p"], "duration": ["15", "auto"], "sound": ["on"] } }`. Each value is text: a length is whole seconds or `auto`, `sound` is `on` or `off`, `aspectRatio` and `referenceTaskType` are the values a request sends, an `input` is `first-frame`, `last-frame`, `reference-image`, `reference-video`, `reference-audio` or `keyframes`, and a `mode` is a model mode (`t2v`, `i2v`, `v2v`, `extend`, `lip-sync`). Do not offer these values: a request that makes one is refused with `422 route_cannot_take_request` (`reason: "choice_not_offered"`, naming the choice), never changed to another value. Present only where some model hides something: absent means every value is offered. |
| `webScrapeSources.denied` / `.hiddenFromUsers` | Web Scrape sources withdrawn with the node that governs them (the Instagram source follows the Instagram node), in the same two views. |
| `worlds` | Every world of the shared site header — `explore`, `image`, `video`, `music`, `trends`, `motion`, `voice`, `app` (the workflow editor) and `studio` — in the deployment's display order (`worlds.order` in its [surface profile](./deployment.md#keys-read-by-client-apps)). A newer server may add a world; handle an id you do not know. |
| `worlds[].enabled` | `true` when the deployment's `worlds.allow` lets the world through (or sets none) and every node type the world runs is available to the caller: `image` runs `generate-image`, `video` runs `generate-video` and `text-to-video`, `music` runs `suno-generate`, `trends` and `motion` run `cast-swap`, `voice` runs `voice-changer-pro`; `explore`, `app` and `studio` run no node of their own. The table is published as `WORLD_REQUIRED_NODE_TYPES` in `@nodaro/shared/runtime-config`. |

`worlds` reports a deployment's availability settings only. Whether the
edition serves a node at all is decided where its route is registered.

Before this answers, and when it cannot be read, an app can judge the
deployment by its own lists in its runtime configuration (`surface.nodes`,
`surface.models`, `surface.worlds`), with the rule the server applies before
any Admin → Availability setting: `nodeListsWithhold`, `listsWithhold` and
`worldOffered` in `@nodaro/shared/runtime-config`. The workflow editor does
(see "Before the viewer's answer" under `nodes.allow` in
[deployment.md](./deployment.md#surface-profile-nodaro_surface_profile)).

### Edit Plan modes

`GET /v1/edit-plan/capabilities` — the [Edit Plan](./nodes/processing-video/edit-plan.md)
modes this server can plan. Authenticated; `Cache-Control: private, no-store`
(a server update can change the answer). The SDK reads it with
`client.edit.editPlanCapabilities()`, the CLI with `nodaro edit capabilities`.

```json
{ "modes": ["tighten", "clips", "chapters", "trailer"], "source": "server", "perMinute": true }
```

`perMinute` says whether this server charges Edit Plan **per started minute**
of the recording (`true`) or at the 15/30/60/90/120/180-minute step its length
rounds up to (`false`, and on a self-hosted install). The editor's estimates
follow it; the formula and examples are on the
[Edit Plan](./nodes/processing-video/edit-plan.md#credit-cost) page. A client
that predates the field can ignore it.

`tighten`, `clips` and `chapters` are always listed. `trailer` is listed only
when the server can plan a trailer; until then the editor greys the Trailer
option out, with a reason that depends on `source`, which says who answered:

| `source` | Who answered | Reason the editor shows |
|---|---|---|
| `server` | This server: nodaro.ai, or a self-hosted install that is not connected | "needs a plugin update" |
| `nodaro.ai` | A self-hosted install connected to nodaro.ai, with nodaro.ai's answer | "Available once nodaro.ai supports it" |
| `nodaro.ai-unreachable` | A self-hosted install connected to nodaro.ai that can't reach it | "Couldn't reach nodaro.ai — try again later" |

A mode the server does not list, and a
mode that is not one of the four, is refused before anything is charged, on
every lane, except Trailer on a self-hosted install connected to nodaro.ai that
can't reach it, where the job is retried instead (see below). Every refusal
carries one message (for Trailer: *Trailer mode is not available on
this server yet. Choose another mode, or try again after the next update. You
were not charged.*):

- `POST /v1/edit-plan` answers `400` with
  `{ "error": { "code": "mode_not_available", "message": "…" } }` before any
  credits are reserved. The check applies to a `mode` the request sends.
- A workflow or app run fails the Edit Plan node. An unknown mode fails before
  any credits are reserved. On nodaro.ai, a run in Trailer mode is refused
  until the server plans trailers, and any reservation is refunded.
- The MCP `plan_edit` tool refuses before dispatch and names the modes the
  server plans.

On a self-hosted install (Community, Business) connected to nodaro.ai, Edit
Plan runs on nodaro.ai and is charged to the connected nodaro.ai account, so
the install answers with the modes nodaro.ai plans: it asks nodaro.ai's
`GET /v1/edit-plan/capabilities` over its existing connection and reuses the
answer for up to a minute. `trailer` is listed there as soon as nodaro.ai plans
trailers, and Trailer is refused there only when nodaro.ai answers that it
does not plan trailers yet. When nodaro.ai can't be reached, the install lists
only `tighten`, `clips` and `chapters` (`source: "nodaro.ai-unreachable"`), but
it does not refuse a run in Trailer mode: the outage is temporary. `POST
/v1/edit-plan` creates the job (MCP `plan_edit` is offered on nodaro.ai only, not
on a self-hosted install), and the job is retried under
the usual job retry policy, failing with *could not reach nodaro.ai* only when
nodaro.ai still can't be reached on the last attempt. Nothing is relayed to
nodaro.ai until the install has asked it which modes it plans, so nothing is
charged to the connected nodaro.ai account for a failed attempt. An unknown
mode is still refused at once. An install that is not connected lists the same three modes,
and cannot run Edit Plan at all until it connects.
The editor asks this route again when an Edit Plan node's settings open or the
browser tab regains focus, at most once a minute, so a change in the answer
shows up without a page reload.

### Seedance 2 video capabilities

The video routes (`/v1/text-to-video`, `/v1/generate-video`) accept these on
the Seedance 2 family — `resolution` / `aspectRatio` are pass-through strings,
so a value the model doesn't support is ignored, never a 400:

- **`seedance-2`** (full) supports `resolution: "4k"` and
  `aspectRatio: "adaptive"` (plus `"21:9"`). `seedance-2-fast` and
  `seedance-2-mini` are **480p / 720p only** (no 1080p, no 4K);
  `seedance-2-5` is **480p / 720p / 1080p / 4K** (1080p added 2026-08-17, native 4K
  2026-11-25; only an explicit 4K renders 4K: `"4k"`, `"2160p"` or `"UHD"` in any case, read as `"4k"`; any other size it does not list keeps landing below 4K — until 2026-11-25 such a
  request rendered and was charged at 1080p).
- **`seedance-2-5`** (Seedance 2.5) generates up to **30s in one call** — every
  other Seedance 2 SKU stops at 15s — and raises the reference caps to
  **30 images / 10 videos / 10 audio** (audio ≤ 30s per clip). With a start
  frame it always renders at that frame's aspect ratio; an explicit
  `aspectRatio` is coerced to `adaptive` rather than sent. `referenceTaskType`
  says what its reference media is for (see
  [Seedance 2.5 reference task type](#seedance-25-reference-task-type)).
- **`seedance-2-5-flash`** (Seedance 2.5 Flash) is the faster, lower-cost tier
  of Seedance 2.5: also up to **30s in one call**, at **480p / 720p** (default
  720p; `1080p` renders and bills 720p), with **10 images / 5 videos / 5 audio**
  references — more is a `400 too_many_references` naming the limit, before
  anything is reserved (a node run in the editor or a workflow run sends the
  first ones instead). Reference audio is 2–30s a clip and 30s in total (a
  `400` otherwise, before anything is reserved); a clip that is not WAV or MP3
  is converted to MP3 before it is sent. A prompt with reference audio alone
  is a valid request. A
  start frame forces `adaptive` as on `seedance-2-5`, and `referenceTaskType`
  works the same. It has no `draft` (ignored) and takes no seed. On
  `POST /v1/video-to-video` it is an edit model beside `seedance-2-5`,
  `happywan` and `happywan-prime`.
- **`minimax-h3`** (MiniMax H3) takes the same reference fields with the
  same 9 / 3 / 3 caps and renders at `resolution: "2K"` (default) or `"768P"`
  (the cheaper per-second rate) — any other resolution value renders and bills
  as 2K. `aspectRatio: "adaptive"` is the default; a pure text-to-video call
  needs a concrete ratio (adaptive coerces to 16:9 there). Reference audio
  must ride with an image or video reference; input images beyond the first 5
  add a per-image surcharge.
- **`wan-3` / `wan-3-prime`** (Wan 3.0 / Wan 3.0 Prime) take
  `referenceImageUrls` (≤ 10), `referenceVideoUrls` (≤ 5) and
  `referenceAudioUrls` (≤ 5); every reference video and audio clip is 1–15 s
  with a ≤ 15 s combined cap per media type (the per-clip **audio** cap is the
  only one checked before submission; the video caps are the provider's and
  surface mid-run). On the Wan wire the reference arrays are mutually exclusive
  with the start/end frame fields (`imageUrl` / `endFrameUrl`), so — exactly as
  on Seedance 2 and MiniMax H3 — sending both **folds** rather than fails: the
  frame is appended to `referenceImageUrls` after your own images (their
  ordinals are unchanged) and named in the prompt as the opening/closing frame.
  The two are never sent together and the call is not rejected.
  `duration` is a whole number of seconds from **2 to 30** (default 5); with
  a reference video wired, input duration + output duration must be ≤ 30 s.
  `resolution` is `480p` / `720p` / `1080p` —
  send the lowercase display value like every other model; the provider's own
  enum is uppercase and the platform normalizes it for you, and an omitted or
  unsupported value renders and bills at **720p**. `aspectRatio` defaults to
  `"adaptive"` and the model's own set is `adaptive` / `16:9` / `4:3` / `1:1` /
  `3:4` / `9:16` (no `21:9`). Prime is the faster, pricier SKU on an identical
  schema. A run with reference videos is billed the price of
  `ceil(output seconds + total reference-video seconds)` seconds (at most
  30) at the run's resolution. Each reference video must be 1–15 s,
  15 s together, and reference + output seconds ≤ 30 s, else the request
  is refused with `400 video_too_long` before anything is charged. Up to
  5 reference videos are sent; a sixth or later one is left out, and is
  neither measured nor charged.
- **`happywan` / `happywan-prime`** (HappyWan / HappyWan Prime) are a
  different model from Wan 3.0 that takes the same request shape:
  `referenceImageUrls` (≤ 50), `referenceVideoUrls` (≤ 10, MP4 or MOV) and
  `referenceAudioUrls` (≤ 10); every reference video and audio clip is
  2–45 s, 45 s together per media type, and with a reference video
  reference + output seconds must be ≤ 90 s, else the request is refused
  (`400 video_too_long`, `video_format_unsupported`, `audio_too_short`,
  `audio_too_long` or `audio_total_too_long`) before anything is charged.
  Frames and references are exclusive on its wire, so a frame sent beside
  references folds into `referenceImageUrls` exactly as on Wan 3.0. An
  `endFrameUrl` with no `imageUrl` is the clip's closing frame. `duration` is
  a whole number of seconds from **2 to 45** (default 5), or `-1` (Auto, see
  [On the video routes](#on-the-video-routes)); `resolution` is `480p` /
  `720p` / `1080p` (lowercase; an omitted or unsupported value renders and
  bills at **720p**); `aspectRatio` is `adaptive` (default) / `21:9` / `16:9`
  / `4:3` / `1:1` / `3:4` / `9:16`; audio is on by default and can be switched
  off; no seed; prompt up to 20,000 characters. A run with reference videos
  is billed the output's row plus a row for the reference clips' whole
  seconds (at most 45) at the run's resolution — on `happywan-prime` at a
  lower per-second input rate. `referenceTaskType: "edit"` with ONE
  reference video edits that clip (decided 2026-12-09; see
  [Seedance 2.5 reference task type](#seedance-25-reference-task-type)); with
  two or more it is a `400 too_many_references` before anything is held. It is
  also an edit model of `POST /v1/video-to-video` (see
  [Video to Video → HappyWan Edit](nodes/ai-video/video-to-video.md#happywan-edit)).
  These routes do not extend a clip: a `referenceTaskType: "extend"` is
  dropped and the run declares nothing. Extending runs through Extend Video
  (`happywan-extend` / `happywan-prime-extend`, see
  [Extend Video](nodes/ai-video/extend-video.md)). Prime is the higher tier on
  an identical schema.
- **`vidu-q4`** (Vidu Q4) has **no text-to-video mode**: it needs an
  `imageUrl` (start frame) or at least one `referenceImageUrls` entry, and
  `POST /v1/text-to-video` answers `image_required`. One id serves two
  provider endpoints, picked by what you send: `imageUrl` alone animates that
  frame (`prompt` optional; the output keeps the frame's shape, so
  `aspectRatio` is ignored); any `referenceImageUrls` (≤ 15) or
  `referenceAudioUrls` (≤ 3) selects reference mode, where `prompt` is
  **required** (an empty one is a `400` before anything is reserved),
  `aspectRatio` is `16:9` (default) / `9:16` / `1:1` / `4:3` / `3:4`, and an
  `imageUrl` sent alongside is appended to the reference images after your own
  and named in the prompt as the opening frame. Reference audio must ride with
  an image, and must be **MP3, 3–12 s per clip** — any other format or length
  is refused before the job is created (`audio_format_unsupported`,
  `audio_too_short`, `audio_too_long`). No `referenceVideoUrls`, no
  `endFrameUrl`, no `seed`. `duration` is a whole number of seconds from **3 to
  16** (default 5) and `resolution` is `540p` / `720p` / `1080p` / `2k` / `4k`
  (`2K` / `4K` accepted); an omitted or unsupported resolution renders and bills
  at **720p**. Priced per second on one ladder for both modes and audio on or
  off (see the [Generate Video node](nodes/ai-video/generate-video.md)); the 4K
  tier is not available on the free tier.
- **`kling-4`** (Kling 4.0) is text-to-video with no materials, or runs from
  `referenceImageUrls` (≤ 10), `referenceVideoUrls` (≤ 5, each 2–30 s; a 6th
  is a `400` `reference_videos_over_limit` before anything is reserved),
  `characterReferences` (≤ 7, as named subjects — see below) and
  `referenceAudioUrls` (≤ 3, as named voices `@Voice1` …), **at most 15
  materials in all** — more is a `400` before anything is reserved
  (`character_references_quota` when the request carries
  `characterReferences`, `validation_error` otherwise). An `imageUrl` / `endFrameUrl` counts as
  an image: it is appended to the reference images after your own and named in
  the prompt as the opening / closing frame. `keepOriginalSound` (boolean)
  keeps a reference video's own sound and is ignored without one. In the
  prompt, name materials `@image_N`, `@video_N`, a character `@<name>`, a voice
  clip `@audio_N`; a mention of a material the request does not carry has its
  `@` removed so the run still starts. A reference-video run is billed per
  second of **output + max(output, total reference-video seconds)** at the
  `-ref` rate (see the [Generate Video node](nodes/ai-video/generate-video.md)).
  **Audio soundtrack (on by default):** the first `referenceAudioUrls` clip plays as the result's soundtrack. It is sent as one more reference video (a still frame carrying the audio, as long as the audio, at least 2 s and at most the output) with its sound kept, so the people perform to the exact track; any further clips stay named voices (`@audio_2` becomes `@Voice1`). It takes one of the 5 reference-video places and the run is billed as a reference-video run. `audioSoundtrack: false` keeps every clip a voice sample. With the soundtrack, Kling also keeps the sound of any reference videos you send.
- **`kling-4-keyframes`** (Kling 4.0 Keyframes) takes an `imageUrl` (start
  frame), up to **8** in-between frames as `referenceImageUrls` (in order) and
  an `endFrameUrl` (an end frame alone is allowed; no frame at all is
  text-to-video). The frames in all are capped by `duration` — 3 s → 4, 4 s → 5,
  5 s → 6, 6 s → 7, 7 s → 8, 8 s → 9, 9 s or longer → 10 — and more (or over 8
  in-between frames) is a `400` `validation_error` before anything is reserved.
  Prompt names: `@first_frame`, `@keyframe_N`, `@last_frame` (`@image_N` is
  rewritten to `@keyframe_N`). `aspectRatio` applies only with no frame
  attached. No reference videos, audio or characters.
- **Both Kling 4.0 ids:** `duration` is a whole number of seconds from **3 to
  30** (default 5); `resolution` is `720p` (default), `1080p` or `4k` (`4K`
  accepted), and anything else renders and bills 720p (a `4k` sent before this
  release rendered and billed 720p; it now renders and bills 4K); `aspectRatio`
  is `auto` (default — follows the materials, 16:9 with none) / `16:9` / `9:16`
  / `1:1` / `21:9` / `4:3`; native audio is always on (`sound` is ignored); no
  `seed`; `prompt` up to 8,000 characters. Priced per second on one ladder per
  resolution. Not available on the free tier.
- **HDR on both Kling 4.0 ids:** `dynamicRange` is `sdr` (default) or `hdr`
  (on `POST /v1/generate-video` and `POST /v1/text-to-video`). `hdr` renders
  HEVC 10-bit, BT.2020, HLG, at `1080p` or `4k` only. `hdr` at `720p`, or with
  no `resolution` (which renders 720p), is a `400`
  `hdr_resolution_unsupported` before anything is reserved; the quote
  endpoints (`POST /v1/quote`, `POST /v1/credits/seedance-ref-estimate`)
  refuse it the same way. HDR is priced as its own add-on on the output
  seconds (`kling-4-hdr:<N>s:<resolution>`), added to the clip's price and
  charged once with it; a reference video's seconds never move it. The job's
  stored original keeps the HDR file (`output_data.originalVideoUrl`; none on a
  watermarked run), and the
  `videoUrl` the browser plays is an SDR copy; editing nodes produce SDR. A 4K
  or HDR task the provider cannot deliver fails and is refunded; it never
  falls back to 1080p SDR. Every other model ignores `dynamicRange` (it is not
  sent and not billed). Kling 4.0 Flash has no 4K and no HDR.
- **`kling-4-flash`** (Kling 4.0 Flash) is one id over two provider
  endpoints, picked by what is sent: an `imageUrl` with no
  `referenceImageUrls`, no `referenceVideoUrls` and no `characterReferences`
  is the **exact opening frame** (`aspectRatio` is not used; the prompt names
  the frame `@first_frame`); anything else — a prompt alone, references,
  characters, or a start frame beside them — runs in reference mode, where an
  `imageUrl` joins the reference images after your own, as on `kling-4`.
  Reference mode takes `referenceImageUrls` (≤ 10), `referenceVideoUrls` (≤ 5,
  **2–20 s together** — a set outside that, or a 6th video, is a `400` before
  anything is reserved) and `characterReferences` (≤ 7 named subjects, as on `kling-4`),
  **at most 15 materials in all**. There are no standalone voices:
  `referenceAudioUrls` clip N (≤ 7) becomes the voice of `characterReferences`
  entry N, in order. A character needs 2–4 images, or a `videoUrl`, to carry a
  voice: a clip whose character has one image and no video, and any clip past
  the last character, is dropped (the run still starts). A clip takes no material seat, and an
  `@audio_N` mention has its `@` removed. `keepOriginalSound` works as on
  `kling-4`; there is no `audioSoundtrack`. `duration` 3–20 (default 5);
  **720p only** — any `resolution` renders and bills 720p; `aspectRatio` as on
  `kling-4`; native audio always on; no `seed`; `prompt` up to 8,000
  characters. **No end frame:** an `endFrameUrl` beside an `imageUrl` or
  references is not sent to the model, and an `endFrameUrl` alone on
  `POST /v1/generate-video` is a `400` (`imageUrl is required`). Priced per
  second, one ladder for both endpoints; a reference-video run bills
  **output + max(output, total reference-video seconds)** at its `-ref` rate.
  Unlike the other Kling models it runs on free credits, as a 3 or 4 second
  clip.
- **`pixverse-v6-max`** (PixVerse V6 Max) is one id over two provider
  endpoints: `POST /v1/generate-video` with an `imageUrl` runs image-to-video,
  where the image is the **exact first frame** and the clip takes its shape
  (`aspectRatio` is not sent); `POST /v1/text-to-video` runs text-to-video at
  `aspectRatio` `16:9`, `4:3`, `1:1`, `3:4`, `9:16`, `2:3`, `3:2` or `21:9` —
  16:9 when none is sent, and another ratio is moved to the nearest of them. `duration` 1–15
  (default 5); `resolution` `360p` / `540p` / `720p` (default) / `1080p`, and
  anything else renders and bills 720p; `seed` a whole number 0–2147483647
  (anything else, `-1` included, is left out); `prompt` up to 5,000
  characters. **Native audio is on unless `sound: false`** (or, with no
  `sound`, `generateAudio: false`; `sound` wins when both are sent), and it
  changes the price: each length and resolution has a silent row and an
  `:audio` row, read from the same fields as the model's switch. No end frame and no
  `referenceImageUrls` / `referenceVideoUrls` / `referenceAudioUrls`: they are
  not sent to the model. Runs on free credits at 360p for 1–4 s.
- **`ltx-2.5-fast`** and **`ltx-2.5-pro`** (LTX 2.5 Fast / Pro) are one id per
  tier over two provider endpoints: `POST /v1/generate-video` with an
  `imageUrl` runs image-to-video (the image is the first frame and the clip
  keeps its shape; `aspectRatio` is not sent), and `POST /v1/text-to-video`
  runs text-to-video at `aspectRatio` `16:9` (default), `9:16`, `1:1`, `3:2` or
  `2:3` — another ratio is moved to the nearest of them. The picture and its
  sound are made in one pass on every run: there is no audio field, and
  `sound` / `generateAudio` are not read. `duration`: Fast 6–20 in 2 s steps,
  Pro 6 / 8 / 10 (default 10 on both); `resolution`: Fast `720p` / `1080p`
  (default) / `1440p`, Pro `720p` / `1080p` (default), and anything else
  renders and bills 1080p; **`fps`** `24` (default) / `25` / `48` / `50` — the
  price is the same at each, another value runs at 24 and is reported in
  `adjustments`. **On Fast, a clip at `1440p` or at 48 / 50 fps is at most
  10 s**: a longer `duration` is priced, reserved and sent as 10 s and reported
  in `adjustments`. `seed` a whole number 0–2147483647 (anything else, `-1`
  included, is left out); `prompt` up to 5,000 characters, quoted text spoken
  as dialogue. A `negativePrompt` is dropped, not folded into the prompt; no
  end frame and no `referenceImageUrls` / `referenceVideoUrls` are sent, and on
  Pro no `referenceAudioUrls`. Text and image runs are paid credits only (the
  shortest clip is 6 s).
  **Audio-to-video (Fast only, decided 2026-11-23):** one `referenceAudioUrls`
  entry (MP3, WAV, M4A, AAC, OGG or FLAC, up to 50 MB) on either route makes the
  picture to that clip, with or without an `imageUrl` (without one it is 16:9).
  The server measures the clip before anything is held: it must be 2.05–20 s (at
  most 10 s at `1440p` or 48 / 50 fps), the run is sent the measured length, and
  it is charged the length rounded up to a whole second
  (`ltx-2.5-fast:<N>s:<resolution>`, every whole second from 2 s; `duration`
  is not read). A shorter or longer clip, a second clip, or a file whose length
  cannot be read is a 400 before the hold (`audio_too_short`, `audio_too_long`,
  `audio_unreadable`, `audio_has_video` for a video file, `validation_error`). On free credits it runs at 720p for
  audio up to 4 s. An audio clip sent with `ltx-2.5-pro` is not sent and does
  not change the model.
  The `fps` field is read only by a model with a frame-rate setting; every
  other model ignores it, and it is not recorded on their jobs.
- **`magi-2`** (MAGI-2, by Sand AI) is one id over three provider task
  models, picked by what the request carries: `POST /v1/text-to-video` with
  nothing else runs text-to-video at `aspectRatio` `16:9` (default), `21:9`,
  `4:3`, `1:1`, `3:4` or `9:16` (another ratio is moved to the nearest of
  them); `POST /v1/generate-video` with an `imageUrl` (and an optional
  `endFrameUrl`) guides the clip with the image — it is not guaranteed to be
  the clip's exact first frame: on the alternate route
  ([Video route](features/video-route.md)), which takes no frame, the image
  (and the end frame) joins the reference images and is named in the prompt
  as the opening (and closing) frame; and any
  `referenceImageUrls` (≤ 10), `referenceVideoUrls` (≤ 5) or
  `referenceAudioUrls` (≤ 5) on either route runs reference-to-video at
  `aspectRatio`, with frames joining the reference images after yours and
  named in the prompt (an `endFrameUrl` alone is folded the same way). A
  prompt with reference audio alone is a valid request. Reference videos must
  be MP4 or MOV, each 2–30 s and 30 s together; reference audio 2–30 s a clip
  and 30 s together (audio that is not MP3 or WAV is converted to MP3). A
  request over these limits or the counts is a 400 before anything is held
  (`too_many_references`, `video_format_unsupported`, `video_too_long`,
  `audio_too_short`, `audio_too_long`, `audio_total_too_long`). `duration`
  4–30, any whole second (default 5); `resolution` is always `1080p` (anything
  else renders and bills 1080p); no seed (a `seed` sent is ignored, never
  refused); `prompt` up to 15,000 characters, quoted
  text spoken as dialogue. Sound is made with the picture unless
  `sound: false` (or `generateAudio: false`), at the same price either way. A
  `negativePrompt` is dropped. Priced per second of output video
  (`magi-2:<N>s:1080p`) on either route: reference images, videos and audio
  do not change the price (`POST /v1/quote` returns the run's own figure).
  Runs on free credits as a 4 s clip. Not offered by Generate Video Pro.
- **`grok-imagine-video-1.5`** (Grok Imagine 1.5) needs an `imageUrl`: it is
  the exact first frame. An `endFrameUrl` is the exact last frame, and the
  **same URL as both** makes a seamless loop. Up to **4** in-between frames go
  in `referenceImageUrls`, in order; they are spread evenly over the clip at
  whole seconds inside it (two frames on an 8 s clip land at 3 s and 5 s), so a
  D-second clip takes at most D − 1 of them — frames past that are left out,
  never refused. They are frames only, never loose references, and a run with
  them but no `imageUrl` is a `400` (`image_required`), as is an `endFrameUrl`
  alone. `duration` 1–15 (default 8); `resolution` `480p` (default) / `720p` /
  `1080p`, anything else renders and bills 480p; no `seed`; no reference
  videos, audio or characters. Priced per second by resolution; the frames add
  nothing. **At `1080p` it takes the `imageUrl` alone:** a run that would also
  send an `endFrameUrl` (the same URL included, a loop) or in-between frames
  (`referenceImageUrls` and the images of `connectedReferences`, counted after
  the D − 1 limit) is a `400` with code `start_frame_only_resolution` before
  any credits are reserved: "Grok Imagine Video 1.5 takes a start frame only at
  1080p: no end frame, loop or in-between frames. Choose 720p, or remove the
  end frame and the in-between frames. Nothing was charged." 480p and 720p take
  every frame.
- **`gemini-omni-flash`** takes exactly the same fields as
  `gemini-omni-video` on the same 720p / 1080p / 4K tiers, the same 4 / 6 / 8 /
  10 `duration` menu (an omitted duration renders and bills as 8 s), the same
  16:9 / 9:16-only `aspectRatio`, and the same 7-unit input quota (each image
  1 unit, a source video 2). It is the cheaper, faster SKU of the pair.
- **`gemini-omni-flash-1-2`** is the newest Omni Flash, priced per second: any
  whole-second `duration` from 3 to 15, `360p` / `720p` / `1080p` / `4k`,
  `aspectRatio` `16:9` / `9:16` / `auto`, and up to 6 reference images (5 beside
  a source video). A start frame alone, or a start and end frame up to 10 s, are
  exact frames; with references wired, or past 10 s, the frames join the
  reference list and are named in the prompt, where they guide the clip but are
  not exact frames. A source video is edited and
  charged by its own length, up to 15 s (`videoTrimStart` / `videoTrimEnd` pick
  the stretch, a window of up to 15 s; otherwise a longer clip uses its first
  15 s). It takes no `characterReferences`. See
  [Gemini Omni Flash 1.2](nodes/ai-video/generate-video.md#gemini-omni-flash-12).
- **Frames + references coexist** (Seedance 2 and MiniMax H3 — **not** Wan 3.0,
  whose arrays are exclusive, see above). When any reference (image / video /
  audio) is wired alongside a start/end frame, the frames become
  prompt-directed `Image N` references rather than pinned endpoints — the
  resolver decides the mode, there is no toggle.
- **Reference videos are billed `unit × (input + output)` duration.** The
  runtime ffprobes each `referenceVideoUrls` clip and scales the per-second
  `-ref` rate (see the [Generate Video node](nodes/ai-video/generate-video.md)
  for the live per-resolution rates) by the input-video duration plus the
  output duration, so longer source clips reserve proportionally more credits.
  `kling-4` and `kling-4-flash` count the input differently: they bill output +
  max(output, total reference-video seconds), so a clip shorter than the output
  counts as the output's length.

#### Seedance 2.5 reference task type

`POST /v1/generate-video` and `POST /v1/text-to-video` take an optional
`referenceTaskType` that tells `seedance-2-5` what the request's reference
media (`referenceImageUrls`, `referenceVideoUrls`, `referenceAudioUrls`) is
for, instead of leaving the model to guess it from the prompt:

| Value | What it does |
|---|---|
| `auto` (the default, also when absent) | Nothing is declared; the model decides from the prompt. |
| `reference` | The media only guides a new clip. Nothing else changes: the request keeps the aspect ratio and length it was sent with. |
| `edit` | The clip is an edit of the reference video, in the video's own shape and length: `aspectRatio` becomes `adaptive` and `duration` becomes Auto (`-1`). Needs at least one reference video, and **every** reference video 4–30 s long as the platform measures it (a clip whose length cannot be read does not qualify). Otherwise nothing is declared and the request goes out with the ratio and length it was sent with. |
| `extend` | The clip continues the reference video, in the video's own shape (`aspectRatio` becomes `adaptive`), at a set length: an Auto or missing `duration` becomes the model's default length (`defaultDuration` in `GET /v1/models`, 8 s on Seedance 2.5). The platform returns the model's clip as delivered and does not join the source clip to it, so expect the continuation only; for the source and the continuation as one video, use [Extend Video](nodes/ai-video/extend-video.md). Needs at least one reference video; otherwise nothing is declared. |

- **HappyWan and HappyWan Prime** (`happywan`, `happywan-prime`) take `edit`
  only (`auto` declares nothing, as everywhere; `reference` is ignored: a
  HappyWan run with references is sent as a reference generation anyway). An
  `edit` needs exactly ONE reference video, 2–45 s (a clip whose length cannot
  be read is declared, and held at the worst case): the run goes out at
  `adaptive` and Auto, and is held for the clip's length rounded up plus one
  second of output (at most 45) and the clip's seconds of input, and charged
  the output seconds it delivers (see
  [Video to Video → HappyWan Edit — credits](nodes/ai-video/video-to-video.md#happywan-edit--credits)).
  With two or more reference videos an `edit` is refused before anything is
  held (`400 too_many_references`: "happywan takes at most 1 reference video
  for an edit (the clip it edits); this request sends 2. Remove 1."), on the
  run routes, on `POST /v1/quote` and on `POST /v1/credits/seedance-ref-estimate`;
  with none it declares nothing.
- **Ignored, never an error,** on any other model (the models that take it
  list the values they take in `referenceTaskTypes` in
  [`GET /v1/models`](#model-catalog)) and on a request with no reference
  media. A start or end frame (`imageUrl`,
  `endFrameUrl`) is not reference media, so a first-frame or
  first-and-last-frame request without references declares nothing. A value
  other than the four above is a `400 validation_error`.
- **What it changes is reported.** A ratio or length that `edit` or `extend`
  replaces comes back in `adjustments` (on `/v1/generate-video` also in
  `warnings`), like any other [correction](#on-the-video-routes). An `Auto`
  ratio is not replaced: with a reference video it already runs at `adaptive`. The run is
  priced, reserved and sent at the values it runs at, and `POST /v1/quote`
  with the same body as its `params` prices it the same way. An Auto length is reserved and
  settled as described for `duration: -1` under
  [On the video routes](#on-the-video-routes).
- **A draft declares it too.** A `draft: true` request declares, and is
  forced, exactly as the same request without `draft`, at 480p: the same
  ratio, length, reservation, quote and settlement as that request at 480p.
  An `edit` draft's 1080p finalize (`POST /v1/video-upscale` with `provider:
  "seedance-2-5-hd"`) re-renders the same edit, at the source clip's length.
- **A dropped declaration is not reported.** A request that asked for a type
  and did not get it (missing reference media, a clip outside 4–30 s for
  `edit`) answers like any other, so a response with no adjustment does
  not mean the type was declared. The job's `input_data.referenceTaskType` is
  set only when one was.
- **`POST /v1/video-to-video`** with `provider: "seedance-2-5"` (or another
  reference-lane edit model: `seedance-2-5-flash`, `happywan`,
  `happywan-prime`) asks for `edit` itself, whatever `referenceTaskType` the
  body carries. On HappyWan the clip is `videoUrl` alone: a
  `referenceVideoUrls` list beside it is the `400 too_many_references` above.
  On Seedance the edit is declared when every clip, the source `videoUrl` and
  any `referenceVideoUrls`, is 4–30 s long (a draft included); otherwise it
  goes out undeclared and the model reads the prompt. On HappyWan the clip is
  2–45 s, as every HappyWan reference video must be, and the edit is always
  declared.
- **Stored on a workflow node, it is kept only where a model takes it.** Every
  write that stores a workflow graph keeps a Generate Video, Image to Video,
  Text to Video or Video to Video node's `referenceTaskType` only while a model
  the node runs lists the value; otherwise that key is removed and nothing else
  on the node changes. `auto` and any value no model lists are removed too.
  That covers `POST /v1/workflows`, `PATCH /v1/workflows/:id` (with or without
  `delta`), `POST /v1/workflows/import`, the editor's saves, copies, template
  clones and the published snapshot of an app or a template; the editor also
  removes such a value when it opens a workflow. The MCP writes
  (`create_workflow`, `update_workflow_json`, `import_workflow`) and Copilot
  edits also report the removal.

MCP: `reference_task_type` on `generate_video`.

### `{image:N}` tokens on the image routes

On `POST /v1/generate-image` (MCP `generate_image`) an `{image:N}` /
`{image:N:label}` token in `prompt` addresses the N-th reference image:

- **Without connected references** (no `connectedReferences`, an empty list, or
  only `describedReferences` / MCP `described_references` beside your photos),
  N counts the flat `referenceImageUrls` in order — `{image:1}` is the first URL
  you sent.
- **With at least one `connectedReferences` entry**, N counts the
  `connectedReferences` entries, in order. Flat `referenceImageUrls` sent in the
  same request are still attached (ahead of the connected ones), but `{image:N}`
  does not address them: to name a photo in the prompt, pass it as a
  `connectedReferences` entry rather than in `referenceImageUrls`.
- A token with no image at its position renders as its label (`{image:1:person}`
  reads as `person`); a bare `{image:1}` is left out.

The canvas editor and a workflow run number tokens the same way. An image that
reaches a Generate Image node only through a passthrough node (a Text node in
between) is sent and addressed as `{image:1}` on both.

### Structured references (`connectedReferences`) on video

`POST /v1/generate-video`, `POST /v1/text-to-video`, and `POST /v1/extend-video`
accept an optional `connectedReferences` array — the SAME structured-reference
shape `/v1/generate-image` takes — so a direct API / SDK / MCP caller gets the
identical reference assembly the editor performs client-side, instead of
hand-building a prose "Image N is …" guide. When present, the route
assembles them server-side (via the shared video resolver the canvas and
orchestrator already use):

- **Unmentioned wired references auto-attach.** Each ref's `url` is appended to
  the worker's `referenceImageUrls` (deduped, and capped at the provider's
  image-ref limit — references beyond the limit are dropped *before* numbering,
  so an `@image_N` directive never binds a reference that wasn't sent) and gets
  a per-ref directive — `@image_N (reference): <label>` for
  images/objects/locations, a "Use these characters:" identity bullet for
  `wired-character` refs.
- **`{image:N:label}` tokens in `prompt` expand** to `the <label> from @image_N`,
  numbered against the attached references (front-of-list order).
- **`{ref:<id>}` / `{ref:<id>:label}` address a reference by its own id.** Write
  the `id` you gave the entry in `connectedReferences` and the platform substitutes
  its `@image_N` seat *after* it has numbered the references (flat
  `referenceImageUrls` first, then unmentioned wired characters, then the other
  entries, in order) — so you never compute `N` yourself, and a later change to
  the numbering can't misbind your picture. Ids are opaque and may contain `:`
  and `/` (an image URL is a fine id). A token whose reference was not attached
  (capped out, or a provider without reference support) drops to its label, else
  the entry's `defaultName`, else nothing — it never reaches the model raw.
  `{ref:}` follows the reference through `referenceOrder`; `{image:N}` keeps its
  literal `N`. The canvas editor keeps writing `{image:N}`.
- **A named mention is read as its entry's `{ref:<id>}`.** For an image,
  location, creature or object entry that has an `id`, `@<name-slug>:<index>`
  (the slug of its `defaultName`: `"Old Town"` → `@old-town:1`) and
  `@<name-slug>:<index>:<role>` mean `{ref:<id>}` and `{ref:<id>:<role>}`, so
  the mention becomes the entry's seat, or its name when it takes none, and
  never reaches the model as typed. The index is not read. A name a character
  entry also answers to stays the character's, and of two entries with one
  name the first is meant.
- **`referenceOrder`** (an optional string array of stable ref ids) reorders the
  reference list and renumbers the `@image_N` bindings to match.
- **`identityLock` (per-reference, opt-in — default off).** Each
  `connectedReferences[]` entry may carry
  `identityLock?: { enabled: boolean; text?: string }`. With `enabled: true`, the
  prompt builder prepends a short identity-lock fidelity line for that reference
  (pinning its exact identity); `text` overrides the built-in per-source wording,
  and `{ref}` in that text is the placeholder for the reference's binding
  (`reference image A` on image, `@image_N` on video). Left off — the default —
  nothing identity-locking is injected. Honored when the route assembles in the
  hybrid reference format. CLI callers pass it inside the `connectedReferences`
  JSON via `--params-file` (no dedicated flag). See the
  [Reference Roles guide](./reference-roles-guide.md) for the role-label + lock
  model.
- **Provider-gated, per-provider caps.** Only models with verified image-reference
  support attach references; on any other model the `{image:N}` tokens are stripped
  to their bare labels and nothing is attached. Supported models and their
  image-reference caps: **Seedance 2** family (9), **HappyHorse Ref2V** (9),
  **Gemini Omni** / **Kling 3 Omni** / **Grok i2v** (7), **VEO 3.1 Fast and
  Lite** (`veo3.1` / `veo3_lite`, 3). **VEO 3.1 Quality (`veo3`) is not on the
  list** — the provider serves reference-to-video on Fast and Lite only, so
  references sent with `veo3` are ignored and the run proceeds with its frames.
  This set is kept in lock-step with the model catalog by a drift guard, so it
  can't silently fall out of sync.
- **References-only runs (no `imageUrl`).** On `POST /v1/generate-video` the
  start frame is optional whenever at least one supplied reference kind is
  supported by the selected provider (per the caps above) — e.g. Kling 3 Omni
  with `referenceImageUrls` alone. VEO 3.1 Fast / Lite references-only runs
  are auto-normalized to `REFERENCE_2_VIDEO`, so passing `generationType` is
  not required; `veo3` (Quality) carries no references, so a references-only
  run on it still needs `imageUrl`. Reference kinds the provider can't carry don't lift the
  requirement: a provider with no reference support still needs `imageUrl`,
  and e.g. audio-only references on an images-only model are rejected with a
  400 rather than silently dropped. An **end frame alone** is accepted the same
  way on the models that fold it into their references (Seedance 2.x, MiniMax
  MiniMax H3, Wan 3) — send `endFrameUrl` once, without repeating the same
  picture in `referenceImageUrls`. That membership is the exported predicate
  `videoProviderFoldsLoneEndFrame(provider)` in
  [`@nodaro/shared`](https://www.npmjs.com/package/@nodaro/shared) — the same
  one this route reads, so a client can gate its own UI on it instead of
  hand-mirroring the family list.
- **`image_required` vs `validation_error` on a missing start frame.** When
  `POST /v1/generate-video` gets no `imageUrl`, no `REFERENCE_2_VIDEO`
  `generationType` and no reference kind the provider can carry, the response
  depends on the model. Any model whose catalog `modes` omit `text-to-video`
  (e.g. Kling 3 Omni, HappyHorse Ref2V, Hailuo 2.3 — the set is derived, so
  `GET /v1/models` is the authority, not this list) returns
  `400 image_required` naming the model; every other provider returns
  `400 validation_error` telling you to use `POST /v1/text-to-video` for a
  prompt-only run. The `image_required` message also says whether references
  are an alternative for that model — derived from the same reference caps the
  guard above uses, so a model with no image-reference capability is told it
  needs a start frame.
- **A model with one id per mode runs as the id of the route's lane.** Some
  models have a text-to-video id and an image-to-video id (today Grok Imagine
  `grok` / `grok-i2v`, Wan `wan` / `wan-i2v`, Wan 2.7 `wan-2.7-t2v` /
  `wan-2.7-i2v` and HappyHorse `happyhorse` / `happyhorse-i2v`).
  `POST /v1/generate-video` is the image-to-video lane, so a request naming the
  text-to-video id runs as the image-to-video one (`grok` with an `imageUrl` or
  reference images runs as `grok-i2v`): it is priced, recorded on the job and
  sent as that id, and `POST /v1/quote` quotes it the same way. A prompt-only
  request naming either id gets the `400 validation_error` above, before
  anything is reserved. On `POST /v1/text-to-video` name the text-to-video id:
  an image-to-video id there is a `400 validation_error`, also before anything
  is reserved.
- **Backward compatible.** Omit `connectedReferences` and the route behaves
  exactly as before — a pre-assembled `prompt` + flat `referenceImageUrls` pass
  through unchanged. `connectedReferences` feeds the **image** channel only;
  `referenceVideoUrls` / `referenceAudioUrls` stay as explicit flat inputs.
- **Extend Video: the Seedance providers only, with one seat reserved.** On
  `POST /v1/extend-video` both `connectedReferences` and the flat
  `referenceImageUrls` are accepted when `provider` is `seedance-2-5-extend`
  (Seedance 2.5), `seedance-2-5-flash-extend` (Seedance 2.5 Flash) or
  `seedance-2-0-extend` (Seedance 2.0) — the only extend
  transports with a reference path; any other extend provider refuses them with
  a 400 rather than silently dropping. The image budget, on both, is the
  Seedance 2.0 cap **minus one** (up to **8** user references): Seedance 2.0's
  extension itself occupies one reference seat with the source's last frame (the
  continuation anchor), appended AFTER the user references so `@image_1…@image_8`
  ordinals never shift; Seedance 2.5 and 2.5 Flash send no anchor and keep the same budget.
  The source's end rides as `@video_1`: its last 10 seconds on Seedance 2.5
  (declared as an extension, priced per second sent and added — see
  [Extend Video](nodes/ai-video/extend-video.md#seedance-25-extend-credits)),
  its last 2 seconds on Seedance 2.0. Reference images add no extra credits.

Each ref's `url` rides the same SSRF gate as the flat `referenceImageUrls`, so a
ref pointing at a private address / non-http(s) scheme is rejected at the route
boundary. See the [Generate Video node](nodes/ai-video/generate-video.md#referencing-wired-assets-in-the-prompt-imagen--videon--audion-tokens)
page for the token syntax and worked examples.

> **Display renditions are replaced by their originals.** An image input on
> `POST /v1/generate-video` / `POST /v1/text-to-video` (`imageUrl`,
> `endFrameUrl`, `referenceImageUrls`, a connected or character reference)
> that is a resized display copy of a Nodaro CDN image
> (`https://cdn.nodaro.ai/cdn-cgi/image/<options>/<path>`) is recorded and sent
> as the original file, `https://cdn.nodaro.ai/<path>`. The same applies to the
> pictures of a trend run and of a Video Remake run. Other hosts' URLs are
> used as sent.
>
> **Embedded metadata is removed before a model sees an image.** An input image
> that carries embedded data (Content Credentials, EXIF, XMP, IPTC, PNG text
> chunks) is re-encoded without it, in its own format, before it is sent to the
> model; a clean image is sent as is. Your stored file is not changed.

> **`referenceOrder` on images too.** `POST /v1/generate-image` accepts the same
> optional `referenceOrder` (parity with video) to reorder its assembled
> reference list and renumber the `@image_N` bindings.

### Described references (`describedReferences`) — a name you have no picture for

`POST /v1/generate-image`, `POST /v1/generate-video`, `POST /v1/text-to-video`
and `POST /v1/extend-video` also accept an optional `describedReferences` array
— up to **10** entries of `{ name, description }` (name ≤ 80 chars, description
≤ 2000). It is the channel for a subject you can NAME and DESCRIBE but have no
media for: a cast role no entity is bound to yet, a character that exists only
in the script, a slot a video analysis identified.

- **No url, so nothing is attached.** A described reference consumes no
  image-reference budget and claims no `@image_N` seat; the numbering of your
  `connectedReferences` is untouched.
- **It reaches the model as prose** — one `<Name> — <description>.` line per
  entry, alongside the reference directives the route assembles. Correlation is
  BY NAME: leave the name in your prompt text (`Natalie walks down the pier.`)
  and the line tells the model who Natalie is. Do NOT write an `@name:1` mention
  for a described reference — that grammar addresses an attached image.
- **It is a reference channel on its own.** Send `describedReferences` with no
  `connectedReferences` at all and the route still assembles — that is the
  normal case for a story that has been written before any entity exists.
- **Entries missing a name or a description are dropped**, and a repeated name
  renders once. An empty list behaves exactly like omitting the field.
- On `POST /v1/extend-video` described references are NOT gated on the
  reference-capable transport the way `connectedReferences` are: they carry no
  url, so every extend provider accepts them.

### Per-use descriptions (`descriptionOverride`) and rail captions

Two smaller channels for the same problem — telling the model what a reference
IS, for this run only:

- **`descriptionOverride` (per `connectedReferences[]` entry, ≤ 2000 chars).**
  The reference's identity description for THIS run. It fills the description
  slot the assembled directive already has, winning over the entity's stored
  canonical description and over the entry's own `description` (which stays the
  reference's label). Where the hybrid reference format renders no description
  at all, it adds one `reference image A — <text>.` / `@image_1 — <text>.` line —
  so the model is told once, never twice. Omit it and the entity's own wording
  is used, exactly as before.
- **`referenceVideoCaptions` / `referenceAudioCaptions` (`POST /v1/generate-video`
  and `POST /v1/text-to-video`, each entry ≤ 500 chars).** Captions for the
  video / audio rail references, **index-aligned** with `referenceVideoUrls` /
  `referenceAudioUrls` — `referenceVideoCaptions[0]` describes
  `referenceVideoUrls[0]`. Each renders as `@video_N: <caption>.` /
  `@audio_N: <caption>.`, and the list is bounded by the number of rail
  references that actually ship, so a caption can never bind a slot the payload
  dropped. Leave an entry blank to skip it without breaking the alignment.
- **`characterReferences` (`POST /v1/generate-video` and `POST /v1/text-to-video`,
  up to 3 on `gemini-omni-video` / `gemini-omni-flash`, 2 on `gemini-omni-flash-1-2`, 7 on Kling 4.0 and Kling 4.0 Flash).** Identity inputs that keep a real person's face on models with a
  dedicated character channel — today `gemini-omni-video`,
  `gemini-omni-flash`, `gemini-omni-flash-1-2`, `kling-4` and `kling-4-flash`. Each entry is `{ imageUrl, description, bodyImageUrl?,
  extraImageUrls?, name?, voice?, videoUrl? }`: a portrait URL, a description of the person (appearance, clothing,
  style; ≤ 2000 chars), an optional full-body image and an optional name (≤ 100
  chars). Unlike `referenceImageUrls`, which a multimodal model treats as loose
  context, this is the input that holds the face. Any other model answers `400`
  `character_references_unsupported`; combining it with a start frame (`imageUrl`) or an end frame (`endFrameUrl`)
  answers `400` `character_references_with_start_frame` /
  `character_references_with_end_frame` (a current Nodaro limit: the platform does not
  combine characters with a start or end frame on the Gemini Omni models); and on `gemini-omni-video` /
  `gemini-omni-flash` the request must fit
  the model's 7-unit input budget — `images + 2 × videos + characters ≤ 7`, a
  character counting 1 unit (2 with a `bodyImageUrl`) — or it answers `400`
  `character_references_quota` (on `gemini-omni-flash-1-2` characters count toward
  no budget, and a `voice` answers `400` `character_voice_unsupported`). It adds no credit charge. The references are
  recorded on the job's input. `voice` — `{ preset, description?, exampleLine? }`, `preset` one of the 30
  Gemini voice ids — pins one voice to that character across clips (up to 3
  distinct voices a request, else `400` `character_voices_over_limit`; `description` ≤ 2000 chars, `exampleLine`
  ≤ 120); see [Pinning a voice](nodes/ai-video/generate-video.md#pinning-a-voice-to-a-character-reference) for the presets. See [Character references
  (Gemini Omni)](nodes/ai-video/generate-video.md#character-references-gemini-omni).
  On `kling-4` each entry is a **named subject** instead: `imageUrl`,
  `bodyImageUrl` and up to 3 `extraImageUrls` are its 2–4 images (an entry
  with one image is sent as a plain reference image), the prompt calls it
  `@<name>`, a start or end frame is allowed, and it counts against the
  15-material budget rather than the 7-unit one. A `voice` is refused there
  (`400` `character_voice_unsupported`) — send voice clips as
  `referenceAudioUrls`. See [Kling 4.0](nodes/ai-video/generate-video.md#kling-40-references-characters-and-keyframes).
  `kling-4-flash` takes them the same way, and `referenceAudioUrls` clip N
  becomes entry N's voice when that entry has 2–4 images or a `videoUrl`
  (otherwise the clip is dropped) — see
  [Kling 4.0 Flash](nodes/ai-video/generate-video.md#kling-40-flash).
  **Video subjects (`kling-4`, `kling-4-flash`):** an entry's optional
  `videoUrl` — a 3–8 s single-shot clip of the character — makes it a subject
  built from that video instead of its images (`imageUrl` and `description`
  are still required). The platform adds the clip to the run's reference
  videos, so it is measured and limited as a reference video:
  - at most 3 such entries;
  - at most 5 videos with `referenceVideoUrls`;
  - all videos together within 20 s on Flash and 30 s on Kling 4.0;
  - no two entries on one clip.

  On both models it is priced like an entry with images only, so it adds
  nothing: its seconds are not reference-video seconds, and a run whose only
  video is a character's keeps the plain per-second price.

  A clip already in `referenceVideoUrls` is the character only, and is not
  billed as a reference video either. Out of range is
  a `400` before anything is reserved (`character_videos_over_limit`,
  `reference_videos_over_limit`, `character_video_shared`, or `video_too_long`
  for a clip outside 3–8 s). A clip the platform cannot read is a `400`
  `character_video_unreadable`, since its length cannot be checked. Any other
  model answers `400` `character_video_unsupported`. See [Video
  subjects](nodes/ai-video/generate-video.md#video-subjects-kling-40-and-kling-40-flash).

### Naming an image reference in the prompt (`@<name-slug>:<index>[:<role>]`)

On `POST /v1/generate-image` a **media** reference (`source: "wired-image"` or
`"manual"`) can be addressed inline by the slug of its name, the same way
characters and locations already are — so you can say *where in the sentence*
the picture belongs instead of relying on the trailing auto-attach block.

- **The slug is derived from the entry's `defaultName`**, lower-cased with every
  run of non-alphanumerics collapsed to a single `-` (`"Old Town"` →
  `old-town`). There is no separate slug field to set, and nothing changes on
  the wire: give the reference a name and it becomes mentionable.
- **Grammar:** `@<name-slug>:<index>` renders that reference's binding at the
  position you typed it (`reference image C`); `@<name-slug>:<index>:<role>`
  renders the role phrase (`the background from reference image C`). The
  `<index>` is a **correlation number only** — it is never echoed into the
  prompt, and the platform binds by its own numbering walk, so you never
  compute a seat.
- **Roles** are the curated media set — `object`, `person`, `face`, `clothes`,
  `background`, `style`, `pose`, `texture` — or any custom single-word role,
  which passes through verbatim. Omit the role and the entry's own
  `defaultRole` applies; with neither, you get the bare binding.
- **`~lock` / `~nolock`** work here exactly as on character and location
  mentions (`@town:1:background~lock`): a trailing sentinel forces that
  reference's identity lock on or off for that mention.
- **Precedence is character → location → image → creature → object.** A name
  shared by a character and an image resolves as the character. Duplicate names
  within one kind bind first-wins.
- **A name that can't be a slug is never mentionable** — `"3D Render"` slugs to
  `3d-render`, which starts with a digit and is outside the grammar, so no
  token can bind it. Rename the reference to mention it.
- Honored when the route assembles in the hybrid reference format. Under the
  legacy format the token stays literal text and the reference auto-attaches
  exactly as before. A token whose reference was capped out by the provider's
  image-reference limit likewise stays literal. A model with an image limit of
  its own caps nothing out of a request: a request that would send Seedream 5.5
  or FLUX 3 Klein more than 10 images, or GPT Image 2.6 Flare, GPT Image 2.6
  Sunburst or MiniMax H3 Image more than 16, a base image counted, is refused
  with a `400` (`validation_error`) saying how many to remove ("Seedream 5.5
  takes at most 10 input images, the source or base image included, and this
  run would send 12: remove 2."), before anything is charged. Flat
  `referenceImageUrls`, `connectedReferences` and the base all count. On these
  models `connectedReferences` and `referenceOrder` take up to 16 entries, as
  `referenceImageUrls` does, so the count that decides is the images the
  request would send, entries that share an image counted once (15 mentions of
  10 different images run on Seedream 5.5); a request past 16 that would send
  more than the model takes gets the same message, and one that would not gets
  the bare limit on the list. On every other model, and
  on a `models` request naming any other model, `connectedReferences` and
  `referenceOrder` keep their bound of 14 entries, as before. A request that
  names no model is held to the model it runs on, the default for its ratio:
  GPT Image 2.6 Sunburst at a ratio GPT Image 2 does not draw (21:9 among
  them). `POST /v1/image-to-image`
  answers the same way, its `imageUrl` counted. A workflow run on Seedream 5.5,
  GPT Image 2.6 or MiniMax H3 Image still sends the first 10 or 16 and leaves
  the rest out; FLUX 3 Klein refuses there too.

Mentioning a reference **re-seats** it: its URL moves from the trailing
auto-attach block into the mention block, which re-letters the references after
it. That is the point of the feature — the letters follow the sentence.

### Naming a creature or object in the prompt (same grammar)

`source: "wired-creature"` and `source: "wired-object"` entries use the **same
grammar**, the same slug derivation from `defaultName`, the same `~lock` /
`~nolock` sentinels, and the same hybrid-only, capped-ref and unmentionable-slug
rules as the media mention above. Two things differ:

- **The roles are the entity sets** — creature: `creature`, `anatomy`,
  `markings`, `pose`, `color`, `style`; object: `object`, `shape`, `material`,
  `color`, `texture`, `style` — or any custom single-word role, verbatim. Omit
  the role and the entry's `defaultRole` applies; with neither you get the
  source default, `the creature from …` / `the object from …`.
- **A mention SUPPRESSES that entry's trailing auto-attach phrase.** Unlike a
  media reference, an unmentioned creature or object already contributes a
  trailing line (`the creature from reference image D`). Without a mention the
  entity's *name* sits in your prose as plain text while its binding dangles at
  the end — two halves of one intent. Mention it and the phrase renders once,
  inline, where you typed it.

```jsonc
{
  "prompt": "a wide shot of @nessie:1 rising beside @dock:2:material",
  "connectedReferences": [
    { "id": "cr-1", "defaultName": "Nessie", "source": "wired-creature", "url": "https://…/nessie.png" },
    { "id": "ob-1", "defaultName": "Dock",   "source": "wired-object",   "url": "https://…/dock.png" }
  ]
}
// → "a wide shot of the creature from reference image A rising beside
//    the material from reference image B"
```

### Reference lock (`referenceLock`) on generate-image

`POST /v1/generate-image` accepts an optional `referenceLock` token — an id,
not text — that opts a run into the platform's measured reference-compliance
wording, prepended ahead of the scene it governs (hybrid reference format):

- `"standard"` — default-deny + likeness + compose (the population winner in
  the platform's measurements). Reach for it on multi-reference composition.
- `"multi-person"` — adds the face clauses (never alter face structure, never
  blend faces). Reach for it when two or more faces are in play and elements
  cross between them; on a single subject it is dead weight.

Free-text lock wording is deliberately not accepted: the wording is
platform-owned and improves without a client release. Omitting the field keeps
the platform-wide default — no lock is ever injected unrequested. Under the
legacy reference format the token is accepted but inert.

### Cinematic direction (`direction`) on generate-image

`POST /v1/generate-image` accepts an optional `direction` object: a flat map of
**catalog ids**, one key per cinematic dimension, which the platform folds into
the prompt as its own hint clauses. Send ids, not prose — the wording stays
platform-owned, so a saved production picks up improved phrasing instead of
freezing whatever text your client wrote the day it was saved.

```json
{
  "prompt": "a knight on a hill",
  "provider": "nano-banana",
  "direction": {
    "shotSize": "wide-shot",
    "lightingStyle": "rembrandt",
    "style": "anime",
    "mood": ["happy", "joyful"]
  }
}
```

- **The keys are the platform's own picker field names** — `shotSize`, `angle`,
  `coverage`, `composition`, `vantage`, `pose`, `compositionEffect`,
  `cameraFormat`, `lens`, `aperture`, `shutterSpeed`, `isoValue`, `timeOfDay`,
  `lightingStyle`, `lightingDirection`, `lightingRatio`, `colorTemperature`,
  `colorLook`, `atmosphere`, `postProcess`, `style`, `mood`, `aesthetic`,
  `photoGenre`, `photographer`, `renderQuality`, `setting`, `era`, `backdrop`.
  (The registry also defines motion dimensions — `cameraMotion`, `actionFx`,
  the `temporal*` keys, `transition`, `loopSubject` — which fold on the video
  routes; see [the next section](#cinematic-direction-on-the-video-routes).)
  Valid ids come from
  [`GET /v1/picker-catalogs`](#picker-catalogs) — the same catalogs the canvas
  pickers read. One caveat on deployments that register catalog **packs**: that
  endpoint returns the pack-composed catalogs while the fold reads the base
  catalogs, so a pack-added id is listed and accepted but renders no clause.
- **Single id or an array.** Multi-pick dimensions (`mood`, `aesthetic`,
  `photographer`, `atmosphere`, `postProcess`, `composition`, `lightingStyle`)
  honor up to their own cap; a single-pick key given an array takes the first
  entry. Exceeding a *dimension's* cap truncates rather than 400ing. The two
  *wire* bounds do reject with a `validation_error`: at most **8** entries per
  key, and at most **100** characters per id.
- **Absent ≠ empty.** A missing key means "no hint", never a default. An empty
  string or an empty array contributes nothing, and a `direction` that renders
  no clause leaves your `prompt` byte-for-byte untouched.
- **Unknown keys and unknown ids are skipped silently**, not rejected — a newer
  client on an older API degrades to fewer hints rather than erroring, which is
  why you should deploy the platform before the client that starts sending new
  dimensions.
- **Your own palettes and moodboards.** `colorLook` also takes
  `"palette:<id>"` (its colours, named, go into the prompt) and `style`
  `"moodboard:<id>"` (its description goes into the prompt and its images go
  to the model as style references, after your own references and up to the
  model's limit). Unlike a catalog id, one of these is never skipped: a
  malformed or misplaced one answers `400 validation_error`, one that is not
  yours `404 direction_not_found`, and a request that also applies a preset
  (`presetId`) answers `400 validation_error` for now — see
  [Palettes and moodboards](./palettes-and-moodboards.md).
- **The clauses land in a trailing `[style]` section**, not inline in your
  prose. The assembled prompt is your prompt (plus any `subject` clauses and
  the `structured` fragment, `". "`-joined, in that order) — then a blank line,
  then:

  ```
  [style]:
  <film line>
  <scene line>
  ```

  The **film line** carries the dimensions that describe the capture —
  `cameraFormat`, `colorLook`, `style`, `era` (and the legacy `cameraFormatId`)
  — and the **scene line** every other selected dimension. Both are
  `". "`-joined, and a line with nothing on it is omitted entirely. Telling the
  model structurally which sentences are the LOOK stops a broad direction from
  burying the shot in a dozen same-register sentences.
- **Fold order is the platform's**, not your object's key order: it decides
  which clause is rendered first within a line, and it is also the order things
  shed in (below). Repeated identical clauses collapse to one. A direction that
  renders no clause emits **no section at all** — no header, no extra newline —
  so your `prompt` comes back byte-for-byte untouched.
- **Over the provider's prompt cap, direction clauses are the first thing to
  go — never your references or your prose.** A maximal `direction` renders
  more than a low-cap model accepts (seedream = 3000 characters), so the
  assembler sheds hint clauses from the END of the fold order, one at a time,
  until the prompt fits: the dimensions the platform folds first outlive the
  ones it folds last. `subject` clauses (below) fold ahead of every direction
  clause and therefore shed last — who is in the shot outlives how it was lit. That fold order is the platform's own compatibility order,
  not a ranking of which dimension matters most — survival is position, not
  importance. Everything else outranks a hint — reference directives and
  the role phrases that bind them, `@`-mention-resolved text, your prose, the
  `structured` fragment, and the appended `Style:` / `Avoid:` lines all survive
  intact. Nothing is shed while the prompt fits, so an under-cap request is
  byte-for-byte what it always was. Only when the body still overflows with
  ZERO hints left — very long prose, or many bound references on their own —
  does the last-resort tail clamp cut mid-text and end the prompt with `...`.
  Send the dimensions that carry the shot rather than everything at once and
  you will never reach either stage. **The video routes shorten first and shed
  in their own order** (look clauses before scene, framing and motion picks), at much tighter caps
  and with one extra thing in the budget; see
  [the next section](#cinematic-direction-on-the-video-routes).

### Cinematic direction on the video routes

`POST /v1/generate-video` and `POST /v1/text-to-video` accept the SAME
`direction` object, with the same tolerance rules, the same wire bounds and the
same "absent ≠ empty" semantics as generate-image above — including the
truncation ordering, which sheds direction clauses before your prose or your
references. Four things differ — the dimension set, how motion renders and the
wording `style` folds, below, and what the truncation budget has to cover (after
the example). Your own
palettes and moodboards (`"palette:<id>"`, `"moodboard:<id>"`) are
generate-image only: these two routes answer `400 validation_error` for one
rather than fold nothing.

**The dimension set is the video surface.** Every look dimension listed above
folds here too, minus the seven stills-only ones (`aperture`, `shutterSpeed`,
`isoValue`, `postProcess`, `photoGenre`, `photographer`, `renderQuality`), plus
the motion dimensions: `cameraMotion`, `actionFx`, `temporalSpeed`,
`temporalFreeze`, `temporalDirection`, `temporalShutter`, `transition`,
`loopSubject`. `cameraMotion` folds FIRST, ahead of every look clause — and,
being motion, it also READS first, in the body. A
stills-only key sent to a video route is **accepted and simply contributes no
clause** — surface is a rendering concern, not a validation one — so one
client-side look map can be sent to either route unchanged.

**Motion dimensions render `term (hint)`, and stay in the body.** Look
dimensions inject their full clause. Every motion dimension injects its short
professional term FOLLOWED by the model-facing description in parentheses —
`"crane up (the camera rises on a jib arm in a sweeping arc, … no zoom, no
sideways drift)"`, `"avalanche (a massive avalanche tumbling down a
mountainside, …)"`, `"slow motion (footage slowed down with smooth deliberate
movement)"`. The term alone is not enough to steer a video model: in side-by-side
tests a bare `"truck left"` was read as a vehicle driving into frame, `"crane up"`
as the camera sinking, `"avalanche"` and `"bullet time"` produced no recognisable
effect, and the same picks with their description rendered the move or the
effect as intended. The rule is per catalog:

| Dimension | What the prompt reads |
|---|---|
| `cameraMotion` | `term (hint)`. Moves whose catalog description is a long physics paragraph use a concise video description instead (at most 300 characters: direction of travel, fixed or changing focal length, parallax, and what must NOT happen), so no camera fragment exceeds ~350 characters. The long description is unchanged and is what a canvas Camera Motion picker in `full` mode still injects; a `compact` picker wired into a video node injects the same `term (hint)` as this field. |
| `actionFx` | `term (hint)` per pick (up to 2). |
| `temporalSpeed` / `temporalFreeze` / `temporalDirection` / `temporalShutter` | `term (hint)`. |
| `transition` | `term (hint)`; a pick made only of instant cuts also carries an explicit anti-blend clause (see [Transition](nodes/parameters/transition.md)). |
| `loopSubject` | `term (hint)`. |

Inside the parentheses, a leading `"<label>:"` heading and any comma item that
only restates the term are dropped, so the term is not said twice. The motion
rendering is the same whatever verbosity is requested — only the look family is
verbosity-sensitive. (Character FX, which is not a `direction` key, keeps its
compact term.) Over the model's prompt limit, `cameraMotion`, `actionFx`, the
`temporal*` keys and `loopSubject` shorten back to the bare term, after the look,
scene and framing clauses have taken their compact forms (see the truncation
rules below).

That same split decides WHERE a clause reads. Camera motion is part of the
shot, not part of the look, so the motion clauses stay in the prompt body with
your prose — `". "`-joined (a single space instead when the text before already
ends a sentence, so a prompt ending in a period never reads `..`), after it,
before the `structured` fragment — and
only the look clauses lift into the trailing `[style]` section described above.
The two rules read the same column (`family`),
deliberately, so a dimension can never be body prose for one and look for the
other.

**`style` folds its video wording.** Every style carries two wordings: the image
wording generate-image folds (the option's `promptHint` in the
[picker catalogs](#picker-catalogs)) and a video-only wording, which these routes
fold in its place, in the same `[style]` section. The video wording is written
for moving shots: it names the medium first, then its techniques, and a
photographic style names a live-action or photographic medium, so it stays
photographed. The same `"style": "anime"` therefore reads differently on a video
route than on generate-image, and `jobs.input_data.prompt` records the text the
model received. Like every clause it is platform-owned: the catalog endpoints
return only the image wording. The canvas behaves the same way: a Style node
folded into a video node as a picker injects the video wording, and into a
still the image wording.

```json
{
  "imageUrl": "https://…/frame.png",
  "provider": "seedance-2",
  "prompt": "she turns toward the window",
  "direction": {
    "cameraMotion": "dolly-in",
    "shotSize": "medium-shot",
    "timeOfDay": "dawn",
    "temporalSpeed": "slow-motion"
  }
}
```

The fold happens **before** reference assembly, so your direction clauses sit
inside the body that the reference resolver frames — the identity directives for
a bound character still wrap the whole description. In the hybrid reference
format the resolver extends the END of that body with a bound character's
canonical role phrase, inserted ahead of the `[style]` section: the section
stays last and carries look clauses only, so a binding never reads as one. (The
legacy format PREPENDS its character block instead, ahead of everything.)
`jobs.input_data` records both
halves: `prompt` is what the model received, `userPrompt` is the text you
submitted (empty string if you sent `direction` with no prompt at all), and
`direction` is your ids verbatim.

**Truncation is the fourth thing that differs — the budget, and a shortening
step before the shed.** Video prompt ceilings are provider-specific and far lower
than image ones (kling clamps at 1000 characters), so a broad `direction` can
exceed one on its own. Over the ceiling the route SHORTENS before it drops
anything, then drops in a fixed order, then puts back whatever fits again. Each
step is taken only while the prompt is still too long:

1. **Every pick takes its shorter form, in three stages**: first the look
   clauses take their compact form (`cinematic` instead of the full style
   paragraph); then the scene and framing clauses (`close-up` instead of
   `close-up shot, the subject's face fills the frame`); then motion falls back
   to its bare term (a `cameraMotion`, `actionFx`, `temporal*` or `loopSubject`
   clause reads `crane up` instead of `crane up (…)`). Within a stage, of every
   combination of these swaps, the route takes the one that keeps the most
   text and fits; a tie goes to fewer swaps, then to the clauses later in the
   prompt. When no combination fits, every one of them takes its shorter form
   and the next stage goes on. With more than eight shorter forms in one stage
   (possible when many look dimensions, or many scene and framing dimensions,
   are set) the swaps are taken one at a time instead: of those that make the
   prompt fit, the one that saves the least; when none fits alone, the one that
   saves the most. That can keep less text than weighing them all would. A
   clause whose compact form is its full text has nothing to give and stays as
   it is.
2. **A `subject` folded in full** ([below](#structured-subject-subject); a run
   without a start frame) falls back to its short term.
3. **Whole clauses are dropped, by kind**, until it fits:
   - **Looks first**: `style`, `lightingStyle`, `colorLook`, `mood` and every
     other look key, from the end of the prompt as it reads (the `[style]`
     section's scene line, then its film line, each from its last clause back).
   - **Then scene, framing and motion, as one rank: the fewest picks.** The
     route drops the fewest of these picks that make the prompt fit. Among sets
     of the same size it follows a fixed order of importance, first to go to
     last to go:
     1. scene picks: `timeOfDay`, `atmosphere`, `era`, `setting`, `backdrop`,
        and the older `lightingId` when its id is a time of day (`golden-hour`;
        any other Lighting id there drops with the looks);
     2. framing: `shotSize`, `angle`, `coverage`, `composition`, `vantage`,
        `pose`, `lens`;
     3. effects: `loopSubject`, `transition`, the `temporal*` keys, `actionFx`;
     4. the camera move, `cameraMotion`, last.

     Within one of these kinds the clause later in the prompt goes first. Of
     the sets that fit, the route keeps the one whose most important dropped
     pick is the least important (then the next, and so on), so a camera move
     outlasts every other pick of a set as large. Length never decides. Fewest
     comes first, though: when the camera move is the only single pick whose
     loss makes the prompt fit, it goes, even if two scene picks together would
     also have made room. The search tries every set of one pick, then of two,
     and so on, up to 255 sets: with eight such picks or fewer it is always
     exact, and with more it is exact while the fewest drops that fit are few
     (up to four of nine picks, three of ten or eleven, two of twelve to
     twenty-two). Past that the picks go one at a time in the fixed order
     until the prompt fits.
   - **The `subject` last of all**, from the end. A `subject`-only request is
     budgeted the same way.
4. **What fits again is put back**: every dropped clause that fits in the room
   left, in the reverse of the order they were dropped (the subject, then the
   scene, framing and motion picks, then looks from the start of the prompt);
   then every shortened clause's fuller form that fits, the most important
   first (the subject, the camera move, effects, framing, scene picks, looks),
   each from the start of the prompt and the fullest form first. A clause
   dropped late can leave room for a short one dropped before it, or for a
   fuller form.

This differs from generate-image, which drops from the end of its fold order: on
video every look clause is dropped before any scene, framing or motion pick (a
short look clause can then come back in step 4, in room a later drop left).

No clause is ever cut in the middle, and your prose, your references and the
role phrases that bind them are never dropped, with one exception: when the
prose and the reference framing alone are over the ceiling, the route drops
every clause it can and the provider's tail clamp then cuts the end of what is
left, a binding included (see the end of this section). Every length is measured
on the prompt as the model receives it, so the steps are deterministic: the same
request always sends the same text.

The canvas (a workflow run, a single-node run and the editor's final-prompt
preview) folds through the same steps with the same ceiling, so an over-limit
canvas video prompt shortens the same way instead of being cut at the limit. A
picker wired into the video node ranks with the stored keys of its kind, and
shortens before it is dropped. A wired look picker (Style, Mood, Color Look and
the like) first takes its compact form when it was set to full, together with
the stored looks, and is dropped with the looks. A wired Setting, Atmosphere,
Era or Backdrop ranks with the scene picks, a wired Framing, Pose or Lens with
framing; each takes its compact form together with the stored scene and
framing keys. A wired Lighting ranks with the scene picks when it sets a time of
day, and with the looks otherwise. A wired Action FX, Temporal, Loop Subject or
Transition ranks with the effects, a wired Camera Motion with the camera move:
every motion clause's first step down is weighed together (a stored clause's
bare term, a full motion picker's compact `term (description)`, a compact one's
bare term, a full Transition's compact form), and only then does a full motion
picker go to its bare term. Your own words in a wired picker are never shortened or dropped, and
stay, in the order they read, when the picker goes: its pre/post text, and
whatever is wired into a Camera Motion's or Transition's start and end state
that is not a picker's catalog text — a Text Prompt or a Tone whole, a picker
with no drop group (Person, Styling and the like) whole, and a nested look,
framing or motion picker's own pre/post text. Never dropped: the node's own
Motion setting, a character's elements, a text node or an AI Writer wired in,
and anything you placed with a `{Label}` reference, since those are your
words, not a picker's.

Two video-specific details are worth knowing:

- **The budget includes the reference framing.** The fold runs before reference
  assembly (above), and the resolver then ADDS text — the `Use these characters:`
  block, or, in the hybrid format, the lock lines and the canonical role phrases
  that end the body. None of it is sheddable and all of it counts, so the shed is
  decided on the length AFTER framing. The fold never drops reference text.
- **The ceiling is the one the negative prompt leaves.** For a provider with no
  native `negative_prompt` parameter the negative is folded into the prompt as an
  `Avoid: …` suffix whose room is reserved FIRST, so the base prompt's real
  ceiling is `cap − suffix`. The shed budgets against that number, which means a
  longer `negativePrompt` costs you hint clauses rather than prose. The suffix is
  separated by a blank line when the prompt ends with the `[style]` section, so
  the negative never reads as a look clause.

Two things stay outside the budget and fall back to the order-blind clamp (a
bare tail cut, with no trailing `...`): the opt-in identity injection
(`injectCharacterContext`), which appends a character's canonical description
after assembly, and a body that still overflows with ZERO hints left — very long
prose, or many bound references on their own. As on the image side, nothing is
shed while the prompt fits, so an under-cap request is byte-for-byte what it
always was.

`POST /v1/extend-video` deliberately has no `direction` field: its prompt
continues an existing clip, where re-stating the look is the wrong lever.

### Structured subject (`subject`)

`POST /v1/generate-image`, `POST /v1/generate-video`,
`POST /v1/text-to-video`, `POST /v1/generate-character` and
`POST /v1/generate-creature` accept an optional `subject` object — the same
doctrine as `direction`, one channel over: a flat map of **catalog ids**
describing WHO is in the shot (the person, how they are styled, and the props
in frame) which the platform folds into the prompt as its own clauses.

```json
{
  "prompt": "on the seawall at dusk",
  "provider": "nano-banana",
  "subject": {
    "type": "woman",
    "age": "age-30s",
    "ethnicity": "east-asian",
    "hairBase": "base-short-straight",
    "makeup": "makeup-smoky",
    "outerwear": "outerwear-trench",
    "heldProp": "smartphone"
  }
}
```

- **The keys are the platform's own picker field names**, exactly as with
  `direction` — every Person dimension field (`type`, `age`, `ethnicity`,
  `frame`, `faceShape`, `eyeColor`, `hairBase`, `hairColor`, `skinTone`,
  `lipState`, `distinctiveFeature`, …), every Styling dimension field
  (`makeup`, `hairCut`, `jewelry`, `outfit`, `top`, `bottom`, `outerwear`,
  `footwear`, `fabric`, `wardrobeState`, …), the three prop keys `heldProp`,
  `material` and `animal`, and the one number below. Valid ids come from
  [`GET /v1/picker-catalogs`](#picker-catalogs) — the `person`, `styling`,
  `held-prop`, `material` and `animal` catalogs.
- **`subject` and `direction` never overlap.** The two key sets are disjoint by
  contract, so one selection can never emit two clauses. `pose` rides
  `direction`.
- **`customAge` is the one number.** Send `"age": "age-custom"` with
  `"customAge": 34` for a literal age in years; it is rounded and clamped to
  0–120. Without `age-custom` it contributes nothing.
- **Single id or an array**, with per-dimension caps the catalogs and the
  prop rows define: `jewelry`, `wardrobeState` and `distinctiveFeature` take 3;
  `ethnicity`, `regionalAesthetic`, `hairColor`, `eyeColor`, `lipState`,
  `eyeState`, `skinTexture`, `hairState`, `heldProp` and `material` take 2
  (two held props read as two clauses, two materials fold into one "made of A
  and B"); every other dimension — `animal` included — is single-pick. Over a
  dimension's cap the extra ids are dropped, not rejected. The wire
  bounds that DO reject with a `validation_error` are the same shape as
  direction's: at most **8** entries per key and **100** characters per id,
  plus at most **128** keys in the object and **64** characters per key.
- **Unknown keys are stripped and unknown ids are skipped**, never rejected —
  the same version-skew tolerance as `direction`, and the same reason to deploy
  the platform before the client that starts sending new fields. What
  `jobs.input_data.subject` records is your bag after that strip, i.e. exactly
  the ids that folded.
- **A deployment-registered person pack folds too.** Unlike `direction` (whose
  getters read the base catalogs), the person fold reads the pack-composed
  taxonomy, so a pack dimension's field is accepted and renders its clause.
- **Fold order is the platform's**, and `subject` lands ahead of `direction`:
  the subject is the noun phrase the cinematography then modifies. Subject
  clauses are BODY text — they read in your prose, never in the `[style]`
  section, because who is in the shot is not part of the look. Person
  arrives as ONE comma-joined clause and Styling as another — those catalogs
  are authored as compound clauses, not sentences. Overlapping selections
  collapse rather than doubling (picking the Person `lip-state-bold-red` and
  the Styling `makeup-bold-lips` emits the lipstick once).
- **Verbosity is per surface, and on video per lane.** generate-image folds the
  full clause for every dimension. On the video routes it depends on whether
  the run carries a start frame: with one (`/v1/generate-video` with
  `imageUrl`), the subject folds as its short professional term, because the
  frame already carries the subject's identity into the clip; without one
  (`/v1/text-to-video`, or `/v1/generate-video` driven by references alone),
  the prompt is the only place the subject is described, so it folds the full
  clause. The canvas video nodes follow the same rule.
- **Absent ≠ empty**, and a `subject` that renders no clause leaves your
  `prompt` byte-for-byte untouched. Under a provider's prompt cap — on
  generate-image and on both video routes alike — subject clauses ARE shed
  candidates, exactly like direction clauses, but they are the LAST hints to
  go: the whole direction fold leaves before the first subject clause does, and
  neither channel is ever shed before your prose, your references or the
  `structured` fragment (see the direction sections above). On the video routes
  the same reference framing and negative-prompt reservation are inside the
  budget, so a subject-only fold is budgeted exactly like a direction one.

`POST /v1/extend-video` deliberately has no `subject` field, for the same
reason it has no `direction`.

### Picker catalogs

`GET /v1/picker-catalogs` and `GET /v1/picker-catalogs/:nodeType` expose the
valid values for **parameter-picker** nodes (setting, mood, person, lens, …) —
the curated catalogs whose selection contributes a descriptive clause to a
downstream node's prompt. Public, no auth, same 5-minute cache as node
discovery (`Cache-Control: public, max-age=300`).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/picker-catalogs` | Directory of every picker (`{ data: PickerCatalogSummary[] }`) — each `{ nodeType, label, catalogId, kind, valueField?, fields?, optionCount, imageCount }`; `imageCount` is how many of its options carry an `imageUrl` (0 = no pictures, as for every picker on a deployment that turned pictures off). |
| `GET` | `/v1/picker-catalogs/:nodeType` | One picker's catalog (`{ data: PickerCatalog }`). 404 `not_found` for an unknown type. |

`GET /v1/picker-catalogs/:nodeType` accepts these query params (a bad value
returns 400 `validation_error`):

| Param | Values | Purpose |
|---|---|---|
| `detail` | `compact` (default) / `full` | `compact`: `id`, `label`, `category`, `term`, `icon`, `imageUrl` (when the option has a picture). `full`: additionally includes each option's `description` and `promptHint` (the prompt fragment it injects; for a `style` option, the image wording — a video prompt injects the style's video-only wording, which no catalog endpoint returns: see [Cinematic direction on the video routes](#cinematic-direction-on-the-video-routes)). |
| `category` | string | Single-dim pickers: filter options to one category. |
| `field` | string | Return only this dimension's field — multi-dim pickers (person / styling / framing), and the secondary parameters of a single-dim picker (transition / character-fx: `position` / `duration` / `intensity`; character-motion: `position` / `pace`). |

A single-dim catalog carries `options`; a multi-dim catalog carries
`dimensions` (one `{ field, label, options }` per field). A single-dim catalog
with secondary parameter fields beside its main picker — `transition` and
`character-fx` (`position` / `duration` / `intensity`) and `character-motion`
(`position` / `pace`), whose dropdowns are catalogs in their own right —
carries **both**: `options` for the picker and `dimensions` for the secondary
fields. Every option carries a
`term` at **both** detail levels — the short professional phrase to inject into
a prompt when you want a compact instruction (`"whip pan left"`), where `label`
is display-only and `promptHint` is the full mechanism sentence. It is `""` for
a no-op (`auto` / `none`) option that injects nothing. These are the same
catalogs that ship as pure data in [`@nodaro/shared`](https://www.npmjs.com/package/@nodaro/shared)
— prefer importing the package when you can bundle it (see
[Parameter Picker Catalogs](picker-catalogs.md)); the REST endpoints exist for
clients that can't.

#### Image and video styles (`media`)

A `style` option offered for one kind of output only carries `media`, at both
detail levels: `["video"]` on the five video-only styles (`felt-puppet`,
`knitted-yarn`, `toy-figure-3d`, `painterly-3d`, `painted-clay`). An option
without `media` is offered for images and video. An image style list leaves out
an option whose `media` lacks `"image"`; a style sent to an image route anyway
is still accepted and words the image with its image wording.

A `style` option that does not hold up as a restyle of filmed footage carries
`restyle: false`, at both detail levels: today `fantasy`, `surrealism` and
`concept-art`. A list of styles for restyling a clip leaves it out; video
generation still offers it, and a restyle that names it is still accepted.

#### Pictures (`imageUrl`, `sections`)

Every option that has a picture carries an **absolute** `imageUrl`, at both
detail levels, in `options` and in `dimensions[].options` alike; an option
without one simply has no `imageUrl`. (The one exception is a deployment's own
picture kept on its own site, which the REST routes give as a path: see the
last item below.) These are the pictures the editor's pickers show:

| Pickers | Picture |
|---|---|
| `person`, `styling`, `held-prop`, `material`, `animal` | A photo, WebP, up to 480px wide. |
| `music-genre`, `music-mood`, `instrumentation`, `voice-character`, `voice-delivery` | Nodaro Cloud: a square photographic render from the Nodaro CDN (a 480px still, plus `imageSrcSet` up to its full size; a language or accent render carries its flag). A self-hosted install: a 3D emoji (WebP, 128px) or a flag (WebP, 120px wide). |
| Look pickers (`style`, `color-look`, `lens`, `framing`, `lighting`, `mood`, `camera-format`, `camera-motion`, …) | Nodaro Cloud only: a 480px still of the rendered preview from the Nodaro CDN (a frame of the clip for `camera-motion`), plus `imageSrcSet`. A self-hosted install returns none. |

- **Host.** Self-hosted pictures are served by the installation itself under
  `/picker-art/`, so `imageUrl` uses its public address — `PUBLIC_URL`
  (Nodaro Cloud: `https://app.nodaro.ai`; a self-hosted install: its own
  `PUBLIC_URL`, e.g. `http://localhost:3000`). Use the URL as given; never
  build one from an option id.
- **Caching.** File names carry a content hash, so a changed picture gets a
  new URL; they are served with `Cache-Control: public, max-age=31536000,
  immutable` and `Access-Control-Allow-Origin: *` (usable from `<img>`,
  `fetch` and canvas on any origin).
- **Sizes (`imageSrcSet`).** A picture from the Nodaro CDN also carries
  `imageSrcSet` on the REST routes: the same picture at 240, 480, 960 and
  1920px wide (the CDN never enlarges, so the largest is at most the
  source's size), as an HTML `srcset` value. The MCP tools leave it out. Give it to
  `<img srcset>` with a `sizes` that says how wide the tile is, and the
  browser fetches the smallest copy that stays sharp on that screen;
  `imageUrl` is its 480px member. Self-hosted pictures have one size and
  no `imageSrcSet`.
- **Topics.** `person` and `styling` also return `sections`: the topics the
  editor groups their settings under, in order — each `{ label, fields,
  imageUrl? }`, where `fields` are the node-data fields of the settings in
  that topic (`Identity` → `type`, `age`, `ethnicity`, `regionalAesthetic`)
  and `imageUrl` is the topic's round picture.
- **A deployment without pictures.** A deployment can turn the platform's
  pictures off (`catalogs.images` in its surface profile; see
  [deployment.md](./deployment.md#keys-read-by-client-apps)). Its replies then
  carry no picture at all: no `imageUrl` or `imageSrcSet` on any option, no
  `imageUrl` on a topic, and an `imageCount` of `0` for every picker in the
  directory. The same holds for `GET /v1/catalogs` and the MCP
  `get_picker_catalog` tool. Everything else is unchanged, so a client that
  draws a label when an option has no `imageUrl` needs nothing more.
- **A deployment's own pictures (`imageLargeUrl`).** A deployment can show
  pictures of its own instead (`catalogs.images: "own"`, with pictures it
  registered). Then an option's `imageUrl` is the deployment's picture, and
  only an option it gave a picture has one; `imageCount` counts those. No
  option carries `imageSrcSet` and no topic carries an `imageUrl`. Where the
  deployment also gave an **enlarged** picture, the REST replies carry it as
  `imageLargeUrl`: the larger version to show where your picker shows the
  option big (on hover, zoomed, in a detail view). Draw `imageUrl` everywhere
  else, and wherever an option has no `imageLargeUrl`. The MCP tool leaves
  `imageLargeUrl` out, as it leaves out `imageSrcSet`. Only such a deployment
  ever sends `imageLargeUrl`.
- **A path on the deployment's site.** A deployment's own picture is either an
  absolute URL on its media host or a file it ships on its own site. For the
  latter, the REST routes (`/v1/picker-catalogs`, `/v1/catalogs`, so the SDK)
  give `imageUrl` and `imageLargeUrl` as a **path on the site**
  (`"/brand/style/noir.webp"`), the same on every host the deployment serves
  the app on. A page that site serves uses it as given; any other client
  resolves it against the address it called the API at
  (`new URL(imageUrl, "https://studio.example.com")`). The MCP tool gives it
  absolute, on the host the client connected through. Never send it through
  a resize or proxy address: it is the site's own file.

```bash
curl -s https://app.nodaro.ai/v1/picker-catalogs/person | jq '.data.sections[0], .data.dimensions[0].options[0]'
```

```json
{ "label": "Identity", "fields": ["type", "age", "ethnicity", "regionalAesthetic"],
  "imageUrl": "https://app.nodaro.ai/picker-art/character/sections/identity.2d5ec1a4.webp" }
{ "id": "man", "label": "Man", "term": "man",
  "imageUrl": "https://app.nodaro.ai/picker-art/character/person/man.441363db.webp" }
```

A look picker on Nodaro Cloud (`/v1/picker-catalogs/mood`):

```json
{ "id": "happy", "label": "Happy", "category": "positive", "term": "happy expression",
  "imageUrl": "https://cdn.nodaro.ai/cdn-cgi/image/width=480,format=auto,quality=80/picker-renders/710df65a-3c1e-485b-b8b7-29f7b3baf479.png",
  "imageSrcSet": "https://cdn.nodaro.ai/cdn-cgi/image/width=240,format=auto,quality=80/picker-renders/710df65a-3c1e-485b-b8b7-29f7b3baf479.png 240w, https://cdn.nodaro.ai/cdn-cgi/image/width=480,format=auto,quality=80/picker-renders/710df65a-3c1e-485b-b8b7-29f7b3baf479.png 480w, https://cdn.nodaro.ai/cdn-cgi/image/width=960,format=auto,quality=80/picker-renders/710df65a-3c1e-485b-b8b7-29f7b3baf479.png 960w, https://cdn.nodaro.ai/cdn-cgi/image/width=1920,format=auto,quality=80/picker-renders/710df65a-3c1e-485b-b8b7-29f7b3baf479.png 1920w" }
```

```html
<img src="{imageUrl}" srcset="{imageSrcSet}" sizes="160px" alt="Happy">
```

### Catalogs (server-driven projection)

`GET /v1/catalogs` returns **every** picker catalog in one call, projected to a
single flat wire shape — the server-driven counterpart to the per-picker
`/v1/picker-catalogs/:nodeType`. Its purpose is deployment curation: a
self-hosted or managed deployment can register *vendored catalog packs*
(replace / extend / deny a catalog's options), and this endpoint reflects the
**registered, pack-composed** set. A thin client that renders its own pickers
therefore honors the deployment's curation without shipping its own copy of the
catalogs. Public, no auth, same 5-minute cache (`Cache-Control: public, max-age=300`).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/catalogs` | Every registered catalog: `{ curated, packs, version, data? }`. `data: ProjectedCatalog[]` is present when the deployment registered catalog packs (`curated: true`). With none (`curated: false`) the catalogs are the bundled ones, served per picker by `/v1/picker-catalogs/:nodeType`, and `data` is absent — unless the deployment shows its own picker pictures (`catalogs.images: "own"` with pictures registered): then `data` is present with `curated: false`, the bundled catalogs carrying the deployment's pictures. |

Query param (a bad value returns 400 `validation_error`):

| Param | Values | Purpose |
|---|---|---|
| `detail` | `compact` (default) / `full` | `compact`: `id`, `label`, `category`, `term`, `icon`, `imageUrl` (when the option has a picture), `imageSrcSet` / `imageLargeUrl` (see [Pictures](#pictures-imageurl-sections)). `full`: additionally includes each option's `description` and `promptHint`. |

Each `ProjectedCatalog` is `{ nodeType, label, catalogId, kind, valueField?, defaultValue?, categoryOrder?, categoryLabels?, detail, options?, fields?, dimensions?, sections? }` — single-dim catalogs carry `options`; multi-dim catalogs carry `dimensions` (one `{ field, label, options }` per field); a single-dim catalog with secondary parameter fields (`transition`, `character-fx`: `position` / `duration` / `intensity`; `character-motion`: `position` / `pace`) carries both. Each option is `{ id, label, category?, term, icon?, imageUrl?, description?, promptHint? }` — `imageUrl` and `sections` follow the [picture rules above](#pictures-imageurl-sections); `term` rides at **both** detail levels so a thin client can render `label` and inject the compact professional term without a second `detail=full` fetch. The shape is deliberately tag/policy-free.

### Text → pickers (AI Fill)

`POST /v1/text-to-picker` fills pickers from a free-text scene/shot
description — the "AI Fill" behind Nodaro Cine. Authenticated,
credit-billed (one LLM call per family batch, one charge per run) under its
own `text-to-picker` feature: the run is charged for the tokens its batches
actually used, at the selected model's rate on the lane that served each one
([LLM model rates](pricing/llm-models.md)) — the same rule as
[Describe to Picker](nodes/ai-image/describe-to-picker.md#credit-cost), on this
route's own key, `text-to-picker:<model>[:direct | :effort-<level>]`. A default run reads every
picker's catalog, several times the text of one image read. Before the run a
hold is reserved — each batch's first attempt at the model's output cap — and
a balance below it is refused (`402`, "Needs up to N credits"). What the server
quotes beforehand (`POST /v1/credits/model-costs`, listed under `estimates`):

- no `llmModel` (Gemini 3.8 Flash at Auto) → `text-to-picker:gemini-3.8-flash`, ≈16 credits<!-- credits: text-to-picker:gemini-3.8-flash -->;
- `llmModel: "claude-sonnet-5.5"` → ≈53 credits<!-- credits: text-to-picker:claude-sonnet-5.5 -->;
- `llmModel: "claude-opus-5.5"` with no effort (it runs at `"high"` on
  Anthropic's own API) → `text-to-picker:claude-opus-5.5:direct`, ≈262 credits<!-- credits: text-to-picker:claude-opus-5.5:direct -->;
- `llmModel: "claude-fable-5"` (offered on this route) → ≈262 credits<!-- credits: text-to-picker:claude-fable-5 -->.

Every batch the provider billed is charged, a failed one included; a run
whose batches the provider did not bill is refunded.

Body: `{ text, targetPickers?, instructions?, origin?, llmModel?,
reasoningEffort? }` — omit `targetPickers` to analyze ALL analyzable
pickers (the server fans out per family and merges). With no `llmModel` and
no `reasoningEffort` the run is Gemini 3.8 Flash at Auto, the same default as
describe-to-picker. `llmModel: "claude-opus-5.5"` with no effort runs at
`"high"` on Anthropic's own API; any other model with no effort keeps Auto. Returns
`{ jobId, pickerJson, gaps? }`: `pickerJson` is
`pickerType → dimension → chosen catalog id(s)` (the same shape as
describe-to-picker — hydrate pickers from it verbatim), and `gaps` lists
attributes the text described that no catalog id represents well (surface
as "we couldn't infer X"). SDK: `client.pickerCatalogs.analyzeText(...)`;
CLI: `nodaro pickers analyze "<text>"`.

### Structured LLM output (any schema)

`POST /v1/llm/structured` runs one LLM call whose answer is forced to the
JSON Schema you supply, validated against it, and handed back as an object.
Authenticated and credit-billed under its own `llm-structured` feature: the
call is charged for the tokens it actually used — your system prompt, input
and schema, every validation re-ask and lane fallback, and the answer — at the
model's rate on the lane that served it ([LLM model rates](pricing/llm-models.md)),
the same rule as [Describe to Picker](nodes/ai-image/describe-to-picker.md#credit-cost).
The hold is the first attempt at the model's output cap; a balance below it is
refused (`402`, "Needs up to N credits"). What the server quotes beforehand for
a typical call: ≈18 credits<!-- credits: llm-structured:gemini-3.6-flash --> on the default, Gemini 3.6 Flash;
≈31<!-- credits: llm-structured:claude-sonnet-5.5 --> on Claude Sonnet 5.5; ≈62<!-- credits: llm-structured:claude-opus-5.5 --> on Claude Opus 5.5 with no effort;
≈154<!-- credits: llm-structured:claude-fable-5 --> on Claude Fable 5, which this route offers. A failure the
provider billed (an answer that never validated after its retries, a refusal,
an answer cut off at the cap) is charged for that usage and the error says how
much; one it did not bill is refunded. It is
the generic primitive behind schema-authoring clients — Nodaro Studio composes
a whole production plan with it.

Body: `{ system, input, jsonSchema, schemaName?, llmModel?, reasoningEffort?,
maxRetries?, origin?, advancedMode?, temperature?, maxTokens? }`. `system` and
`input` are plain text: `system` at most 200,000 characters (room for a
vocabulary your schema writes in), `input` from 1 to 100,000 characters.
`schemaName` names the forced-output tool the provider
sees and caps at 64 characters. Omit `llmModel` and the call runs on
`gemini-3.6-flash`, the generic `llm-chat` default. `jsonSchema` is a JSON
Schema **object** (`type: "object"`, at most 64 KB serialized and 20 levels of
nesting) written in the keyword subset the server can convert:
`properties` / `required` / `additionalProperties` (including the record
form), `items`, `string` / `number` / `integer` / `boolean`, `enum`, `const`,
`anyOf` / `oneOf` of concrete types (both convert to a union, below the root
only), `minimum` / `maximum` / `minItems` / `maxItems` /
`minLength` / `maxLength`, `multipleOf`, `exclusiveMinimum` and `description`.
`not`, `if` / `then` / `else`, `dependent*` and external `$ref` are refused
with 400, and so is `anyOf` / `oneOf` / `allOf` **at the top level** — the
root must be a plain object (that is what a forced-tool schema is to the
provider); put the alternatives under a property. One caveat worth reading twice:
**below the root**, an `anyOf` of bare `required` branches — the usual "at
least one of these fields" idiom — is **accepted and not enforced** (at the
root it is refused like any other combinator). Express cross-field rules in
your own validator.

Returns `{ jobId, output, usage: { inputTokens, outputTokens } }`, where
`output` has your schema's shape. `maxRetries` (0–3, default 2) is how many
times an invalid answer is fed back to the model together with its validation
error before the call gives up; `maxTokens` must not exceed the chosen model's
own output limit (400 otherwise). The two sampling levers are **not
symmetric**: `maxTokens` applies on every call — a deliberate departure from
the LLM routes that put both levers behind the Advanced-mode gate —
while `temperature` is **silently ignored** unless you also send
`advancedMode: true`. Advanced mode pins the call to the vendor's own API,
where those levers take effect, and charges the call at that lane's rate;
asking for it on a model with no direct lane is a 400
`advanced_mode_unsupported`.
When the model's own provider cannot take requests at that moment, an
Advanced-mode request is refused rather than run on the default lane, where
its levers would not take effect: `400 advanced_mode_unavailable` before
anything is charged, or `502 advanced_mode_unavailable` if the refusal arrives
mid-call (refunded unless the provider billed the attempt). Turn Advanced mode off to run
the model on its default lane. The call is
**synchronous and a single call may run several minutes**: each attempt is
allowed up to 240 seconds *per provider lane*, and a call that cannot reach its
primary lane falls back to one alternate, so the ceiling is
`(maxRetries + 1) x 2 x 240 s` — 24 minutes at the default `maxRetries: 2`, 32 at
the maximum. Give your HTTP client a timeout sized against that, or use the
asynchronous twin below and stop holding a connection open.
Errors: 400 `validation_error`, 400 `advanced_mode_unavailable`, 401, 402
(credits), 500 `internal_error` (the job row could not be created), 502
`llm_error` once the retries are spent, 502 `advanced_mode_unavailable`, 503
`provider_unavailable`. SDK: `client.llm.structured(body)` — mind the client's
`timeoutMs`: the default 60 s is far shorter than this call can run, and even
`timeoutMs: 300_000` only covers a fast draft, not the ceiling above. Size it
against your own `maxRetries`, or use the asynchronous twin below.

### Asynchronous structured drafts (`POST /v1/llm/structured/jobs`)

The same call as a job. `POST /v1/llm/structured/jobs` takes the body above
plus three optional fields and answers `{ jobId }` at once. Poll
`GET /v1/jobs/:id/status`: on `completed`, `output_data` is
`{ output, inputTokens, outputTokens }` with `output` in your schema's shape;
on `failed`, `error_message` says why. The row is yours to find again —
`GET /v1/jobs?type=llm-structured&origin=<your slug>` lists every draft you
started — so a client can leave and come back. (The synchronous route stores
its result on a job row too, but only tells you the id with the answer.)

- `label` (≤ 120 chars) — a display label stored on the job, for run lists.
- `videoUrl` — draft **from a video**. The platform analyzes it first through
  `POST /v1/video-analysis` (the same probe, duration policy, tiers and price
  as calling it yourself; the analysis is a separate job you also own,
  `output_data.analysisJobId`) and appends the analysis — compact JSON with
  its server-derived fields removed — to your `input` before the LLM call.
  While the analysis runs `output_data.stage` is `"analyzing"` and `progress`
  mirrors it; then `"drafting"`. The finished row carries `analysisJobId`
  and `analysisCredits` beside the output.
- `videoAnalysis` — `{ llmModel?, selectionMode? }`, handed to the analysis
  route unchanged (its tier names and vocabulary; only with `videoUrl`).

Credits: the LLM step's hold is reserved at creation under `llm-structured:<model>`
(`:direct` on the provider's own API) and settled on what the draft used,
exactly as the synchronous route; for a movie run the hold counts the
analysis text a video of the longest accepted duration can add; a movie run's analysis is reserved by the
analysis route under its own id. Errors at creation: the synchronous route's
400 / 401 / 402 / 503, plus — when `videoUrl` is set — the analysis route's
own answers, verbatim: `422 video_too_long` / `live_stream_not_supported` /
`invalid_video_duration`, or `402` for the analysis price; in every refused
case nothing stays reserved — a refused analysis refunds the parent's
reservation. A draft that cannot be queued to start is answered `500
internal_error`: the job reads `failed` with its credits refunded and its
Idempotency-Key freed, so a retry with the same key starts a new draft, and a
still-running analysis it started is cancelled with it (an `analysisJobId` you
passed is never touched). Cancelling the draft
(`POST /v1/jobs/:id/cancel`) cancels a still-running analysis with it; a
finished analysis stays. A retry is a new job. On an instance that proxies
its LLM calls to nodaro.ai the route answers `503 provider_unavailable` —
use the synchronous route there. SDK: `client.llm.structuredJob(body)` and
`client.jobs.list({ type: "llm-structured", origin })`.

### Direct uploads

`POST /v1/upload` (multipart: `file` + `type` of `image` / `video` /
`audio`) stores a file on the instance's media host and returns its URL.
Accepted audio formats include MP3, WAV, M4A/AAC, OGG, WebM and FLAC
(`audio/flac` / `audio/x-flac`); size caps are enforced per media type
(50 MB for audio and for JSON). One exception: a Speaker Frames face-track
file — JSON whose multipart `purpose` field, sent before `file`, is
`speaker-tracks`, and whose content is a face-track set — is taken up to
64 MiB, the size a track file may be; a connected self-hosted install sends
its track files this way when it relays a Speaker View render. The SDK wraps this as `client.uploads`; MCP clients use
`prepare_audio_upload` / `request_audio_upload` and friends.

**The declared content type does not have to be the canonical one.** The
server resolves the part's `Content-Type` before validating it: parameters are
stripped (`audio/webm;codecs=opus` → `audio/webm`), well-known vendor
spellings map to the format they mean (`audio/vnd.dlna.adts` — what Windows
calls a plain `.aac` — → `audio/aac`; `image/jpg` → `image/jpeg`;
`video/mov` → `video/quicktime`), and an uninformative type
(`application/octet-stream`, or none at all) is resolved from the **filename
extension**. A type that still resolves to nothing we accept is rejected with
`400 validation_error` listing the accepted formats. The resolved type is what
comes back as `mimeType` and what the stored object is served as.

**HEIC, HEIF and AVIF images are converted before they are stored.** Few
browsers display them and the image models do not accept them, so every image
upload lane — `POST /v1/upload`, `POST /v1/upload/image`, the proxy PUT behind
`prepare_image_upload`, the handoff page and widget behind
`request_image_upload`, and the server-side import of an image URL — stores
such a file as a JPEG, or as a PNG when the picture has transparency, and
`mimeType` reports the stored type. A lane that handed out the file's URL
before the upload (the proxy PUT and the handoff page) keeps that URL; only
its content type changes. This covers 10-bit AVIF and iPhone HEIC photos;
those two are read by a decoder that does not keep transparency, so a
transparent area in them comes out opaque (an 8-bit AVIF keeps it). A file
that cannot be decoded at all is refused with `400`.

**MP4 and MOV videos are stored with their index in front ("faststart").**
A recording from OBS or a phone often keeps the MP4/MOV index (the `moov`
box) at the end of the file, so the first seek into a large upload has to fetch
the tail first. Every video upload lane — `POST /v1/upload`, the proxy PUT
behind `prepare_video_upload`, the handoff page and widget behind
`request_video_upload`, and the server-side import of a recording URL —
rewrites such a file once, before it is stored, by copying its streams into a
new container: no re-encode, the picture and sound are byte-identical, and the
duration and stream count are checked against the original. A file that is
already faststart, fragmented, or not an MP4/MOV is stored exactly as sent, and
so is any file the rewrite does not verify, has no room to run (it needs
free disk of at least twice the file's size), or arrives while the server is
already rewriting its limit of files at once. Because a
rewritten file is re-wrapped, the stored size can differ slightly from the
number of bytes you sent: `sizeBytes` (and the byte count the upload returns) is
always the stored object's final length, so do not compare it to your local
file size or checksum. Files uploaded before this change are not rewritten. A self-hosted install can turn the rewrite off with `UPLOAD_FASTSTART_ENABLED=false` (see the deployment guide); every upload is then stored exactly as sent.

#### Large uploads straight to storage

`POST /v1/upload` holds the whole file on the server and takes at most 500 MB.
For a long video or audio file there is a second lane, where the bytes go from
the client **straight to object storage in parts** and never through the API
server. Media imported this way is limited mainly by **length**: at most
**30 minutes**. A file may also be at most **10 GB** (10 GiB).

1. `POST /v1/uploads/large/start` with `{ filename, mimeType, sizeBytes }` —
   video and audio only (the type is resolved as above). Answers
   `{ token, partSize, partUrls }`. Nothing is counted against your storage
   yet: the quota is only checked here. Refusals:
   - `413 storage_limit_exceeded`: the file would not fit. Same body as
     `POST /v1/upload`.
   - `422 media_too_large`: the file is over 10 GiB.
   - `429 too_many_open_uploads`: you already have 3 uploads open. An upload
     stays open until it is completed or aborted, or its token expires.
   - `429 rate_limited`: more than 20 starts in the current hour.
   - `503 large_upload_busy`: the server cannot count open uploads right now.
     Try again in a moment.
2. Send part *i* — bytes `[(i-1)·partSize, i·partSize)` of the file (the last
   part is the remainder) — as the body of a plain `PUT` to `partUrls[i-1]`.
   Each URL has its part's **exact length** signed in. Storage refuses a part
   of any other size, so cut the file at exactly `partSize`. Send no headers
   of your own: a browser or HTTP client sets `Content-Length` from the body,
   and that is the only signed header besides `Host`. You never read a
   response header, because the server collects the parts itself. Parts may go
   in parallel and in any order, and a failed part can be sent again to the
   same URL. The part URLs stay valid for 6 hours, the token for 7. `partSize`
   is max(16 MiB, ⌈`sizeBytes` / 9,000⌉), so a 10 GiB file is 640 parts.
3. `POST /v1/uploads/large/complete` with `{ token }` joins the parts, checks
   that the stored size equals `sizeBytes`, and reads the file's length. It
   answers the same `data` as `POST /v1/upload` (`url`, `thumbnailUrl`,
   `assetId`, `category`, `filename`, `mimeType`, `sizeBytes`, `metadata`,
   `r2Key`), and only now is the file counted against your storage. Refusals
   (each removes the stored file, and nothing is counted):
   - `422 media_too_long`: over 30 minutes.
   - `422 media_unreadable`: its length cannot be read, so it would not play in
     the editor either.
   - `422 media_bitrate_implausible`: the file is far larger than its stated
     length allows, as with a short duration written into a big file's header.
   - `400 size_mismatch`.
   - `413 storage_limit_exceeded`: storage filled up meanwhile.

   For the bitrate check, the average bitrate is size ÷ length, with the first
   16 MiB of the file not counted (headers, cover art). It may be at most
   **2,500 Mbit/s for video** and **50 Mbit/s for audio**. These ceilings are
   generous. High-quality 4K60 phone or camera footage is 50–200 Mbit/s,
   ProRes 422 HQ at 4K60 about 1,770, and ProRes 4444 at 4K30 about 2,000.
   Uncompressed 24-bit/192 kHz stereo audio is about 9 Mbit/s, and 32-bit
   float 8-channel audio at 192 kHz about 49.

   `400 upload_incomplete` means parts are missing: send them and complete
   again. Calling complete twice is safe. A repeat answers the first call's
   result, or `409 upload_completing` while the first is still running, and
   never stores or counts the file twice. A completed or refused upload frees
   its open-upload slot; `upload_incomplete` keeps it.
4. To give up, `POST /v1/uploads/large/abort` with `{ token }`. It is
   best-effort, answers `{ data: { aborted } }`, and frees the slot. An upload
   that is neither completed nor aborted frees its slot when its token expires,
   and its parts are removed by the storage's expiry rule one day later.

The token belongs to the account that started the upload (another account's
answers `403`). A deployment that checks the bytes of every upload (an upload
policy) cannot see this lane's bytes, so there `start` answers
`409 large_upload_unavailable` — there, a file within 500 MB goes through
`POST /v1/upload`, and a bigger one cannot be uploaded. A file sent this way is
stored exactly as sent (no faststart rewrite, no HEIC conversion), so use this
lane only for what `POST /v1/upload` cannot take. The SDK's
`client.uploads.uploadLarge(file)` does exactly that: a file of 500 MB or less
goes through `POST /v1/upload` as before, and only a bigger one through this
lane (on a server without it, it throws `LargeUploadUnavailableError`).

### Your media library

`GET /v1/library` lists your media, newest first: by default the files you
saved to your library plus the shared library; with `owned=true`, every file
you own (uploads and generations, saved or not). Query:

| Param | Meaning |
|---|---|
| `type` | `all` (default), `image`, `video` or `audio`. |
| `q` | Search: only the files whose filename or name contains every word of `q` (up to 5), ignoring case — the [`q` rule](#search-q) of the entity lists. A file's name is the one it is shown by when the job that made it gave it one (`metadata.name`): a song made with Suno is found by its title. Each word may match either. Every character of a word is matched as itself (`%`, `_` and `*` are not wildcards); a blank `q` is no search; up to 200 characters. `search` is the earlier name of this parameter and still works. A `q` that is not blank wins over `search`; a blank `q` counts as no `q`, so `?q=&search=poster` searches for `poster`. |
| `owned=true` | Every file you own instead of the library view. |
| `source` | Only media from one surface: `internal`, `mcp`, `app`, `cli`, `sdk`, `extension`, `web` or `api`. Files from before origin tracking have none, so they appear only when this is left out. |
| `favorited` | `true`: only the files you favorited; `false`: only the ones you did not. A file a job made counts by its job's favorite (`POST /v1/gallery/favorite`) while that job is out of the Trash — the same rule as `GET /v1/favorites`, so the two lists agree; an upload, or a file whose job is in the Trash, counts by its own star (`POST /v1/library/:id/favorite`). Combines with every other parameter and the cursor, however many favorites you have. On a server whose database does not have upload favorites yet it is `503 not_available`. |
| `limit` | Page size, 1–100 (default 40). |
| `cursor` | The `nextCursor` of the previous page. |

The answer is `{ data, nextCursor, totalCount }`: each item carries `id`,
`type`, `filename`, `mimeType`, `sizeBytes`, `url`, `thumbnailUrl`,
`metadata` (with `name`, the name a file is shown by, when its job gave it one: a song's title), `isLibraryItem`, `uploadSource`, `source`, `sourceDetail`,
`jobId` (the job that made the file; `null` for an upload), `favorited` (whether you favorited the file, by the rule of the
`favorited` parameter; left out when it could not be read — treat a missing field as unknown, never as `false`) and `createdAt`; `nextCursor` is `null` on the last page; `totalCount`, the number
of matching files, comes with the first page only. A library row whose file is
missing (its stored copy is gone) is not listed and not counted, so every item
has a `url`. SDK:
`client.library.list(params)`. The MCP tool `browse_uploads` reads the
`owned=true` view, with the same search as its `search` argument.

`POST /v1/library/:id/favorite` stars a file of your library by its asset id —
one of your own, or a shared library item (anyone else's is `404 not_found`).
Body `{ favorited: true | false }` sets it — idempotent: two calls asking for
the same state at once both end in it; an empty body toggles it, like
`POST /v1/gallery/favorite` (send the state you want when you know it). A file
a job made shares that job's favorite (the job's `favorited` changes with it);
an upload, which no job made, has its own, and so does a file whose job is in
the Trash (its job's favorite counts again once the job is restored).
Unstarring clears both. Returns `{ favorited, jobId }` (`jobId` `null` for an
upload). OAuth apps need `assets:write`; 60 writes a minute. On a server whose
database does not have upload favorites yet, starring an upload answers
`503 not_available` (a generation still stars on its job), the library reads
every upload as not favorited, and the `favorited` filter answers
`503 not_available`. SDK: `client.library.favorite(assetId, favorited?)`.

Saving a file to your library (`POST /v1/library/save-generated`, body
`{ url, type }`) takes a file on Nodaro storage only when it is yours: one of
your generations, a file you uploaded, or one in your upload folder. Any other
file on Nodaro storage is refused with `403 forbidden`, the same answer whether
or not the file exists. A link to any other site is saved as given. A take of a
song you generated is saved under the song's title (`metadata.name`) unless the
body's `metadata` names it, so the search finds it by that title. A permanent
delete of a library item removes its stored file only under the same rule (see
"What a permanent delete removes from storage" in the objects section).

#### Linking a user to one file

To send a signed-in user to one file in the app's file library (My Files),
link to `/library` with one of two query parameters:

| Link | Opens |
|---|---|
| `https://app.nodaro.ai/library?job=<jobId>` | The file that job made: the `id` your generation call returned. |
| `https://app.nodaro.ai/library?asset=<assetId>` | That file: an `id` from `GET /v1/library?owned=true`. (Without `owned=true` the list also holds shared library items owned by someone else, which My Files never shows.) |

The page shows "Looking for the file…" while it searches, then scrolls to the
file, marks it and opens its preview. It looks through the user's newest
1,000 files or so (25 pages of the list); a link to an older file opens My
Files without it. When the file cannot be shown, a short message says why and
the page opens as usual: the id is unknown or not the user's, the job is
still running, or the job failed or made no file. If the lookup itself fails
(a server error or no connection), the message says to try the link again
rather than that the file is gone. Changing the type filter while it looks
stops the search. The parameter is removed from the address once read, so a
refresh or Back does not open it again. A user who is not signed in signs in
first and then lands on the file. A self-hosted install answers the same
paths on its own address.

### Media processing (free, synchronous)

`POST /v1/media/process` cuts or crops a stored file: body
`{ sourceUrl, type: "video" | "audio", trim?: { startTime, endTime }, crop?: { x, y, width, height }, format?, deleteSource? }`,
answer `{ data: { url, thumbnailUrl, assetId, sizeBytes, mimeType, metadata } }`.
`deleteSource: true` removes the source object afterwards when it is yours
and nothing else references it — the cut replaces the original. The free
sibling of the priced `trim-video` node. SDK: `client.media.process(input)`.

`POST /v1/media/discard` throws away a file you just made and no longer need
(a link download replaced before use, a cut superseded by a newer one, a
picture imported then cancelled): body `{ url }`. It is not a general delete.
The file goes only when it is your own, was made by `/v1/download-video`,
`/v1/media/process` or a URL import, is under 24 hours old, and no job of
yours uses it (as an output, or as an input such as a run's `videoUrl`); the
answer is then `{ data: { discarded: true } }`. Otherwise nothing is touched
and the answer is `409 not_discardable`. `{ data: { discarded: false } }`
means there was nothing of yours at that address (already gone, or not
yours). SDK: `client.media.discard({ url })`.

## 12. Credits (Cloud edition)

Three endpoints surface the caller's credit balance and transaction
history. All three are **Cloud-edition only** — on Community/Business they
are not registered and return 404.

The price each run is charged comes from the price list administrators keep in
Admin → Models; its history, its locks and its administrator-only routes are
described in [Price list history and locks](./features/admin-price-history.md).

| Method | Path | Query | Purpose |
|---|---|---|---|
| `GET` | `/v1/credits/balance` | — | Return `{ total, subscription, topup, tier, effectiveTier }`. `total = subscription + topup`. `effectiveTier` is the entitlement tier actually enforced — `"payg"` = no subscription but purchased credits (all models unlocked, no watermark, no daily cap). On a deployment-payer instance this is the caller's own pool, which does not fund their runs — read the allowance below instead; `tier` and `effectiveTier` there are the deployment's plan, the billing account's grade (a pay-as-you-go billing account reads `free` / `payg`). |
| `GET` | `/v1/user/credits` | — | The fuller balance payload. It carries `firstGenerationAt`: when the account's first generation completed (the `completed_at` of its earliest completed job, ISO-8601 UTC; a step a run makes inside itself counts only through that run, so a run that fails is no generation; a message to the in-app assistant is no generation either; it never changes once set), `null` while it has none, and absent when it could not be read this time — treat only a string as a fact, never absent as `null`. It carries `freeVideoLimits: { enabled, maxSeconds }` only while the free-credit video limits apply to the account (it never paid, and the deployment has them on): lock the video options they refuse with `@nodaro/shared/free-video-limits` ([Free credits § Video on free credits](./features/free-credits.md#video-on-free-credits)); absent, nothing is locked. On a deployment-payer instance `tier`, `effectiveTier` and `features` report the deployment's plan (the billing account's grade, `tier` in its stored form), `dailyLimit` is `null` (no daily cap applies there), and it adds `allowance: { granted, remaining, enforced } \| null` — the caller's per-user allowance in credits, `enforced` telling you whether the deployment refuses runs beyond it (`false` = shown, not enforced). `null` for the billing account itself (it holds the real pool) or when the figure could not be read; never treat `null` as zero. On a deployment that shows its own unit instead of credits it also carries `display`: the same figures converted by the server, `{ unit, decimals, total, subscription, topup, dailySpent, dailyLimit, monthlyAllocation, appCreditsAllowance }` plus `allowance: { granted, remaining }`, `externalWallet: { available }` and `welcomeOffer: { credits }` exactly when the raw keys are present. `unit` is the unit's label and `decimals` the places its figures carry; render them as they are and never convert credits yourself (`null` = unavailable). Where the deployment names its unit per interface language it also carries `unitLabels` (locale id → word): show the entry for your interface language, else `unit`. Absent where no unit is configured, and for the billing account's own read on a deployment-payer instance (its balance is the deployment's pool, kept in credits). Every raw field is unchanged. |
| `GET` | `/v1/credits/transactions` | `limit` (1–50, default 20), `cursor` (ISO timestamp for page-forward) | Return `{ data: Transaction[], nextCursor }`. Cursor is the `created_at` of the last row; pass it as `?cursor=` on the next request. `nextCursor` is `null` when there are no more rows. |
| `GET` | `/v1/credits/usage-summary` | `from` / `to` (an ISO timestamp, or a date alone — `2026-10-01` is that whole UTC day; inclusive; default the last 30 days up to now; at most a year apart, else `400`), `bucket` (`day`, `week` or `month`; default `day`) | The period's usage summed for a billing screen: `{ data: UsageSummary }`. On a deployment-payer instance the billing account's own session only (`403 payer_balance_jwt_only` to its tokens). |

**Prices.** `POST /v1/credits/model-costs` with `{ "models": [<identifier>, …] }`
answers the credits each identifier is charged, as `{ data, missing, errors }`
(public: prices are not per user). It takes 1 to 5000 identifiers in one call,
so a page can ask for its whole price list at once (every length, size and
sound setting of every model it offers) and price each change from memory;
more than 5000 is a `400 validation_error`. An identifier with no price lands
in `missing` and never fails the call. `GET /v1/credits/model-cost?model=<id>`
answers one identifier. The SDK's `client.credits.modelCosts(ids)` sends up to
5000 ([SDK reference](./sdk-reference.md)).

**`UsageSummary`** (`GET /v1/credits/usage-summary`): `{ period: { from, to,
bucket }, totals, mostUsed, byModel, byCategory, overTime, bySession,
byWorkflow, truncated, partial }`. Personal money only: a workspace-paid run
and an organization's ledger are another wallet. `totals` is `{ used,
purchased, granted, refunded, runs, avgPerRun }` — `used` sums each run's
charge (a running hold counts, a refunded run does not), `purchased` the
packs, loads and subscription grants, `granted` the free credits net (a grant
taken back subtracted), `refunded` what came back for a refunded run or from
Stripe (a hold released when a run settled below it is not a refund), `runs`
the runs charged or still running (a side hold beside a run is not a run).
`byModel` rows are `{ model, provider, credits, runs, share }` (by spend,
`share` of `used`, 0–1; `mostUsed` is the first, `null` with no runs);
`byCategory` rows `{ category, credits, runs }` with `image`, `video`, `audio`
or `other` (from the job's node type, else the model id); `overTime` one row
per bucket of the period, empty ones included, oldest first: `{ bucket, used,
purchased, runs }` where `bucket` is the UTC day (`2026-10-26`), the week's
Monday, or the month (`2026-10`) — the first bucket may be a partial week or
month. `bySession` and `byWorkflow` are `{ id, name, tool, credits, runs,
models, lastAt }` by spend — what each "project" cost (`name` is the session's
title or the workflow's name, `null` when it has none or is gone; `tool` on a
session only). `truncated` is `true` when a read hit the server's row cap
(5,000) and the figures under-report: narrow the period. `partial` is `true`
when a side read failed (the jobs, or a session's or workflow's name): a
grouping is missing or unnamed, the totals are whole.
| `GET` | `/v1/credits/history` | `limit` (1–100, default 50), `cursor` (the previous page's `nextCursor`, opaque; another string is `400`), `kind` (`usage` / `purchase` / `grant` / `refund` / `app` / `adjustment` / `expiry`), `model` (a model identifier, exactly), `from` / `to` (ISO timestamps, inclusive), `q` (words in the description), `format` (`json`, or `csv` for the whole filtered history as a file, at most 5,000 rows, no paging) | Every movement of the balance, newest first: `{ data: HistoryEntry[], nextCursor }`. On a deployment-payer instance the billing account's own session only (`403 payer_balance_jwt_only` to its tokens), like every balance read. |

**`HistoryEntry`** (`GET /v1/credits/history`) is one movement of the
balance: `{ id, at, kind, source, amount, balanceAfter, pool, description,
model, provider, charge, status, job, receiptUrl }`. `amount` is signed (a
run's hold negative, a purchase positive) and `balanceAfter` the balance right
after it; `pool` is `"subscription"`, `"topup"` or `"mixed"`; `source` is the
ledger's own word (`usage`, `one_time_purchase`, `subscription_renewal`,
`signup_grant`, `refund`, `app_earnings`, `admin_adjustment`, `expiry`, …;
`kind: "app"` is credits earned from or paid for a published app, and
`adjustment` is an admin's correction and anything else). On a row with a job,
`model` is the model that ran and `job` is `{ id, type, status, startedAt,
completedAt, durationMs, workflowId, sessionId }` (`type` and the rest `null`
when the job is gone or not the person's). A job's **reserve row** (the hold
taken when the run was accepted) alone carries `charge` — what the run cost in
the end: the settled charge, the hold while it runs, `0` once refunded — and
`status` (`reserved` / `committed` / `refunded`); a refund row or a metered
overrun line of the same job carries `null`, so summing `charge` over a list
counts each job once. Read `charge`, not `amount`, for spend. `receiptUrl` is
Stripe's hosted receipt on a purchase that has one. The CSV carries the same
fields, one line per movement (numbers as numbers), and says on its last line
when it was cut at 5,000 rows.

**The welcome offer.** While a deployment has the welcome offer switched on,
`GET /v1/user/credits` carries `welcomeOffer: { popupDue, popupSeen, consentPending, credits }`
beside `freeGrantState`; the key is absent while it is off (no popup, no banner,
no block). `credits` is the number of credits a claim grants — show that figure
rather than a constant, so the offer follows the server when the grant changes.
With `consentPending: true` it is what the account was granted, which can be
more than a claim grants today (an earlier, larger grant is kept).
`popupDue` says whether to open the welcome popup by itself now, and the server
decides it: the grant is unclaimed, "Maybe later" was never answered, and the
popup has opened by itself fewer than three times, none of them in the last 24
hours. Only "Maybe later" answers the popup; a close without an answer (the ×,
Escape, a click outside) lets it open by itself again on a later visit, and an
app should not open it by itself twice in one visit. The count is kept on the
account, so every app shares it. `popupSeen` is `!popupDue`, kept for apps
written before `popupDue`.

The welcome credits are one figure, for a yes to product emails; nothing is
ever given for a yes to cookies or measurement. `POST /v1/consent/measurement`
with `{ granted, sourceApp?, locale?, version? }` records a change of the
measurement-cookie choice on the account, from a signed-in browser session, and
moves no credits. `version` (an integer from 1 to 99; anything else is a `400`)
is the privacy popup's wording the choice was made in, sent only for a choice
made while the popup was asking; it is kept with the record. A choice made
anywhere else sends none, and the record then keeps none.

`GET /v1/consent/region` (no credential) answers which privacy choices the
visitor is asked for: `{ mode, recording, emailDefault }`, where `mode` is
`"in"` (nothing optional before a yes), `"no"` (a notice on entry) or `"out"`
(everything can be turned off), and `recording` says whether page recording may
start without a yes. A place that is not known answers `"in"`. `emailDefault`
says whether an "email me" box (the sign-in window's) starts ticked for this
visitor: `"off"` where a yes to marketing email must be given by the person
(by default the places `mode` asks first, Israel, all of Canada and
Australia; an administrator may set another list of two-letter country codes,
`welcome_email_optin_off_countries`, which replaces it whole and cannot be
empty) and wherever the place is not known,
`"on"` elsewhere. A server released before it leaves `emailDefault` out: read
that as `"off"`.

`POST /v1/consent/count` (no credential, and no cookie needed) counts one show
or one answer of the privacy popup, so that its wordings can be compared. The
body is `{ version, mode, event }`, sent as JSON with `Content-Type:
application/json` or `text/plain`:

- `version`: the popup's wording, an integer from 1 to 99;
- `mode`: the popup, `"in"` (the banner that asks first) or `"no"` (the
  notice); nothing is counted where `mode` is `"out"`;
- `event`: `"shown"` (drawn for a visitor with no earlier answer), `"accept"`
  or `"reject"` (its buttons), `"custom-measure"` or `"custom-none"` (the
  choices saved with measurement on or off), `"browsed"` (the notice: browsing
  on turned measurement on) or `"welcome"` (measurement allowed by the welcome
  credits' claim).

A body it cannot count (not JSON, another key, a value outside these) is a
`400` with `error.code = "validation_error"`. Any other request answers `204`,
whatever happens to the write, so a page never waits on it. What is stored is
only a count per day (UTC), environment (production or staging; another
install stores nothing), version, popup, country (the one the network edge
names, `??` where it names none) and event: no account, no identifier of the
browser and no address. Rate limited to 30 a minute per network. An
administrator reads the counts on Admin → Site analytics, through
`GET /v1/admin/consent/counts?from&to&env` (UTC days, by default production's
last 30, today included), which is not part of the public API.

`POST /v1/site/step` (no credential needed, and no cookie) counts one visitor
step of a Nodaro site (Cloud only), once a day per browser and without knowing
who it is. The body is `{ mark, service?, reason?, signedIn? }`, sent as JSON
with `Content-Type: application/json` or `text/plain;charset=UTF-8` (a page
that is not signed in sends plain text with `credentials: "omit"` and
`keepalive: true`, so the browser sends it without asking the server first):

- `mark`: `"visit"`, `"signin_shown"` (a sign-in was offered),
  `"signin_tried"` (the visitor pressed a way to sign in), `"signin_error"` (a
  try came back with an error), `"signin_closed"` (the sign-in window was
  closed, or its page left, with no try), `"pricing_open"`, `"service_open"`, `"service_touch"` (something was picked,
  typed or uploaded in a service), `"generate_blocked"` (a run was stopped to
  ask for a sign-in) or `"resumed_run"` (the run kept through the sign-in was
  started);
- `service`: the service the step is about, such as `"create-video"`: lower-case
  letters, digits and dashes, at most 40, starting with a letter or digit. A
  `"visit"`, a `"signin_shown"`, a `"signin_tried"`, a `"signin_error"`, a
  `"signin_closed"` and a `"pricing_open"` are counted without one,
  whatever is sent. The server keeps a closed list (the Tools job origins
  `create-image`, `create-video`, `create-music`, `create-speech`, `video-remake`,
  `video-dub`, `trends`, and the Tools page ids `explore`, `image`, `video`,
  `music`, `speech`, `speech-studio`, `speech-dialogue`, `ads`, `apps`, `share`,
  `account`); any other is counted as `"other"`, not refused;
- `reason`: the same shape; for a `"signin_shown"` it says why the sign-in was
  offered, one of `"gift"`, `"login-button"`, `"signup-button"`,
  `"product-action"`, `"header"` or `"app-login-page"`, and a
  `"signin_closed"` carries the reason its window was offered for. For a
  `"signin_tried"` it is the way tried, one of `"google"`, `"password"` or
  `"sso"`; for a `"signin_error"` the kind of error, one of `"wrong-password"`,
  `"provider-refused"`, `"network"`, `"blocked"` or `"in-app-browser"`. A
  reason of these three outside its list is counted as `"other"`, not refused.
  For a `"generate_blocked"` it is one of `"generate"`, `"keep"`, `"keeper"`,
  `"cast-swap"`, `"sign-in"` or `"unknown"`, and any other is counted as
  `"other"`;
- `signedIn`: `true` when the page knows its visitor is signed in.

The site is never in the body: it is the request's `Origin`, with a staging
copy's `next.` dropped and `www.nodaro.ai` read as `nodaro.ai`, and a page
that is not one of Nodaro's own sites counts nothing. A staging copy's page
counts only on the staging install, never on production. A page that is signed in
may send its session as `Authorization: Bearer <token>` (then without
`keepalive`, which some browsers refuse on a request that has to ask first);
the step is then counted as signed in, and a `"pricing_open"` also records
that the account opened the pricing, once a day. A session that does not
verify is simply ignored.

A body that is not this shape (not JSON, another key, a value outside these, a
reason a sign-in is not offered for) is a `400` with
`error.code = "validation_error"`; it is over 1 KB a `413`. Any other request
answers `204 No Content` at once, and the counting runs after the answer, so a
page never waits on it or sees it fail. Nothing is counted for a crawler, for a
request whose address cannot be known, on an install other than production or
staging, for a staging page on production, or in a place the administrator turned
the counting off for. If the counter's store cannot be reached nothing is counted,
except that a signed-in `"pricing_open"` still records the account's own step. One
network may bring at most 50 new visitor-days a UTC day: a new browser past that
is not counted, only added to a held-back total the administrator sees (a request
with a valid session is not capped; one that only says `signedIn: true` is). Anything that is not a browser can send any
`Origin`, so the counts can be made up; this cap bounds how much. What is
stored is only a count per day (UTC), environment, site, signed out or in,
mark, service, reason, country (the one the network edge names, `??` where it
names none) and kind of device: no account, no address and no identifier of
the browser (see [counting visits without cookies](design/cookieless-site-steps.md)).
Rate limited to 60 a minute per network signed out, per account signed in.

An administrator reads the steps on Admin → Funnel, through
`GET /v1/admin/journey/site-steps?from&to` (production's sites only), which is
not part of the public API ([described below](#the-acquisition-journey-business-and-cloud)).

Two writes answer the offer:

| Method | Path | Body | Purpose |
|---|---|---|---|
| `POST` | `/v1/credits/welcome-offer/claim` | `{ sourceApp?, locale?, browserKey?, deviceKey?, source?, preTicked? }` (all optional; a malformed `sourceApp`, `locale` or key is stored as absent, never a 400; a `parts` list that does not name `"email"` is refused with `400` and records nothing). `source: "sign-in-checkbox"` with `preTicked: boolean` says the yes came from the sign-in window's "email me" box, and whether the box was ticked as the window opened; both are recorded with the consent. Such a claim never opts in a person who already answered about email (the popup's "Maybe later", a close of the popup from before "Maybe later" was recorded apart, or product emails declined or withdrawn, including one written while the claim runs): it records nothing, claims nothing and answers `{ consent: "unchanged", grant, credits }`. `preTicked: true` is taken only where the box may start ticked for the request's place (`emailDefault: "on"`); elsewhere, and where the place is not known, the claim is `"unchanged"` too. A person whose yes is already on record keeps that record, and the claim goes on. Any other `source`, `source` without a boolean `preTicked`, or `preTicked` without `source` is a `400` that records nothing | The user's "yes": records the marketing-email consent, then claims the free signup grant with it. `locale` is the interface language the yes was given in — the id of a language Nodaro ships (`"en"`, `"ja"`, `"pt-BR"`, …), matched exactly and case-sensitively, so `"en-US"` or `"pt-br"` is stored as absent; it is recorded with the consent as the language of the latest one. Returns `{ consent: "granted", grant, credits }` (`"unchanged"` for a box's claim that met an earlier answer, above) — `grant` is where the free grant stands afterwards — `"granted"` (the grant has landed: this claim topped the subscription credits up to `credits`, or it had landed before), `"withheld"` (the abuse checks refused it), `"revoked"` (taken back earlier; the claim moves nothing) or `"unclaimed"` (nothing moved, e.g. the consent was not yet visible to the claim — treat it as a failure and let the user retry). `credits` is the grant's figure: a grant tops the subscription credits UP TO it, it is not added on top. An account already decided only has its consent recorded; when it was already granted, `credits` is what it was given, which can be more than a claim grants today. Rate limited to 10 a minute. |
| `POST` | `/v1/credits/welcome-offer/seen` | `{ event?: "shown" \| "later" }` | What happened to the popup. `"shown"`: it opened by itself; this counts one showing while the popup is due, and nothing otherwise (a second one within 24 hours, after "Maybe later", after the third; still `200`). `"later"`: the user answered "Maybe later", and the popup does not open by itself again. No body, or an `event` that is neither, is read as `"later"`, which is what apps written before the event send on any close. A close without an answer is reported by not calling this. Returns `{ ok: true }`. Rate limited to 10 a minute. |

Both are **browser session only**: the consent is a person's choice in a
browser, so they answer a Supabase session from a first-party web app and
refuse an API token or an OAuth app token with `403 forbidden`. Both answer
`409 welcome_offer_disabled` while the offer is off. On a deployment where one
billing account pays for every run, both answer `409 not_applicable` instead and
record nothing, not even the consent: free signup credits do not apply there
(`GET /v1/user/credits` carries no `welcomeOffer` there either). SDK:
`client.credits.claimWelcomeOffer(input)` and
`client.credits.markWelcomeOfferSeen(event?)`.

**The monthly statement email.** A person who turns on `monthlyStatementEmail`
(`GET` / `PATCH /v1/user/settings`, default `false`) gets, on the 1st, a short
email with last month's payment documents, when they paid in that month: what
was paid in dollars (net of refunds), the invoices and receipts by count, a
link to the newest one that has a link (the Stripe invoice's PDF, or the
receipt's page — the paid documents among those `GET /v1/billing/invoices`
lists), and the balance.
Months are UTC calendar months; a month with no payment sends nothing. Nodaro
Cloud only, and only where the deployment has a
statement template configured (`LOOPS_MONTHLY_STATEMENT_ID`); a deployment
without one sends nothing.

**User settings.** `GET /v1/user/settings` answers the signed-in person's own
settings, `{ data: { tier, publicOutputs, privateOutputsAllowed, privateOutputsEndedByPlanAt, promptTemplates, textTemplates,
preferredLocale, mcpPreferences, showRecentNodes, showMostUsedNodes,
variableDisplayMode, nodeDoubleClickAction, monthlyStatementEmail } }`, and
`PATCH /v1/user/settings` changes the fields sent (any subset of the same,
without `tier`) and answers them as saved. On a deployment-payer instance
`tier` is the deployment's plan (the billing account's grade), and turning
`publicOutputs` off follows that plan. `promptTemplates` and
`textTemplates` replace the stored value whole; `mcpPreferences` merges one
axis at a time (`image`, `video`, `audio`, `flows`): a field left out keeps its
stored value, and a field sent as `null` is cleared, so the MCP tools fall
back to their own default for it (`{ "mcpPreferences": { "image": { "model": null } } }`). `publicOutputs: false` needs the Standard plan or above on
Nodaro Cloud (`403`); an invalid value is `400 validation_error`, a patch with
nothing to change `400`, a missing profile `404`. SDK:
`client.userSettings.get()` / `update(patch)`.

`publicOutputs: false` also takes every one of the person's items that is
still in the public gallery out of it, in the same transaction as the setting
and before any other field of the patch is written. The item and its file
stay, and the person still sees and uses it; other people can no longer see
it (in the gallery, through their favorites) or use it as an input. Once that
transaction has committed, the server makes one more pass for an item that
finished generating while it was running (that item read the setting as it
was before), and from then on every result of the person's is kept private
as it completes. The answer's `hiddenFromGallery` is the total of both passes;
it is `0` for any other patch, and for a repeat of `false` when nothing was
public. If either pass fails, the answer is `500` (or `503` while the
deployment's database does not support it yet), never the settings as saved,
and no other field of the patch is written; sending `false` again is safe and
finishes the job. `publicOutputs: true` republishes nothing: every item the
switch hid stays private, including one under a moderation hold that is
lifted later.

When the person's plan drops from one with private mode (Standard, Pro,
Business) to one without (Free, Basic) on Nodaro Cloud — a plan change down, a
cancelled or expired subscription, an admin moving the account —
`publicOutputs` returns to `true` in the same write as the plan, with the same
effect: new results are public again, and nothing made while private is
republished. Any other plan change (an upgrade, Pro to Standard, a renewal)
leaves the setting as it was. A change arriving from Stripe out of order
resets it only when the subscription is still on the lower plan.

What the person made while private stays private for good, whichever way the
setting went back to public (their own switch or a plan drop): an item
created before that moment is never made public, including a generation that
was still running then and finishes later. Items created after it follow the
setting. `privateOutputsAllowed` says whether the account's plan may switch
outputs to private at all. `privateOutputsEndedByPlanAt` is the time a plan
drop returned the outputs to public, while the account is still public on a
plan without private mode (`null` otherwise); the Settings page shows it with
a link to the plans. On Nodaro Cloud that drop also sends the person one email
saying so (when the deployment has the template, `LOOPS_OUTPUTS_PUBLIC_ID`),
once per drop.

`Transaction` fields: `id`, `created_at`, `credits_charged`,
`credits_reserved`, `credits_used`, `action`, `provider`, `status`,
`metadata`, `payer` (`"user"` or `"workspace"`) and `workspaceId`
(`string | null`). Rows with `payer: "workspace"` were paid by a class or team
budget, not your balance.

**Which amount to read.** A run first HOLDS credits (the reservation) and is
then settled: it is charged all or part of the hold, and the rest goes back to
your balance. Some runs routinely settle below their hold — a hold that covers
a possible re-render, a length measured after the run, a metered run — so the
hold is not what you paid.

| Field | Meaning |
|---|---|
| `credits_charged` | What the run cost you, once settled. Can be lower than the hold; `0` when the hold was refunded; `null` while the hold is still open (`status: "reserved"`). **Sum this field for spend.** |
| `credits_reserved` | The hold taken when the run was accepted. Never changes. |
| `credits_used` | The same hold as `credits_reserved`, under its original name, kept for existing integrations. It never changes after a partial settle, so it reads above the charge for those runs. Prefer `credits_charged`. |

Example: a run that held 888 and was charged 444 reads `credits_charged: 444`,
`credits_reserved: 888`, `credits_used: 888`, `status: "committed"`; the other
444 is back on your balance.

`status` is the reservation's billing lifecycle: `"reserved"` (credits held,
not yet resolved), `"committed"` (charged — the run delivered; the charge is
`credits_charged`), or `"refunded"` (the reservation was released — e.g. a
provider safety-filter block, see [Generate Image](./nodes/ai-image/generate-image.md#when-the-providers-safety-filter-blocks-a-request)).
The same lifecycle is exposed on job payloads as `credit_status`
([§8](#8-error-envelope)), with the settled amount as `credits_charged`, so you
don't have to look up the transaction to know what a given job cost.

`metadata` is an object carrying the run's billing mechanics, projected to a
fixed set of keys. Present when the ledger recorded them: `model`, `from_sub`
and `from_topup` (which of your credit pools funded the run), `is_app_run`,
`allowance_delta`, `web_free_mode`, `status`, `loop_trim_refunded`,
`surround_refine_refunded`. Any other key is omitted, and `metadata` is always
an object — `{}` when nothing applies — so it is safe to read without a null
check. Credits, not currency, are the billing unit the API exposes.

All three routes use the same bearer-token auth as every other endpoint
(`ndr_…` / `ndr_app_…` / Supabase JWT).

Top-up credits are **valid for 90 days** from purchase; credits bought
before this rule keep the 12 months they were sold with. Credits an admin
grants are top-up credits too, valid for 90 days from the day they are
added. Credits refunded for a failed result go back to the balance as if
they had never been spent: a refund is not a new grant and starts no new
90 days. Credits earned from your published MiniApps are added to the
top-up balance with no expiry date: they never expire. Spending from the
top-up balance is counted against the credits that expire soonest, so
credits about to expire are used before later ones, and earned credits
last. Subscription
credits reset to the plan's monthly allocation **every month — on a yearly
plan too** — and unused subscription credits do not roll over into the next
month. If a renewal payment fails, the subscription credits left for that period are put on hold; they come back when the renewal is paid. Spending draws
subscription credits first.

When a subscription ends, the plan's remaining credits end with it: the
account moves to the free tier with **0** subscription credits, and it keeps
its top-up credits. Ending a plan adds no free credits — but an account that
never claimed its one-time free grant can still claim it afterwards. Free
credits still unspent when the account subscribed are not lost: subscribing
moves them into its top-up credits, valid for 90 days from the day they
move, like any top-up.

The plans on sale and their prices are public — see
[§12c](#12c-plans-and-prices-cloud-edition), which also covers
`GET /v1/billing/subscription`, the account's own subscription. The routes that
buy and manage billing answer a **signed-in session only** (a Supabase JWT, the
credential a first-party web app holds): they reject API and OAuth-app tokens
with `403 forbidden`. A person manages billing at
[app.nodaro.ai/billing](https://app.nodaro.ai/billing), or in a first-party app
that calls these through the SDK (`client.billing`).

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/billing/create-checkout-session` | Opens Stripe Checkout for a plan or a credit pack: `{ priceId, mode?, embedded?, returnPath?, uiMode?, replacesSessionId?, gaClientId?, gaSessionId? }` → `{ data: { url } }`. A plan's Checkout accepts promotion codes; a credit pack's does not, and a pack purchase that settles for nothing grants no credits. `409` for a plan while the account already has a subscription (active or past due): change it with `change-plan` instead. `403` with `{ error: { code: "purchase_locked", message } }` while purchases are paused on the account; the pause ends by itself. |
| `POST` | `/v1/billing/create-load-session` | Opens Stripe Checkout to load a whole amount as credits: `{ amountUsd, embedded?, returnPath?, uiMode?, replacesSessionId?, gaClientId?, gaSessionId? }` → `{ data: { url, credits } }`. `403` `purchase_locked` while purchases are paused on the account, as on checkout. |
| `GET` | `/v1/billing/checkout-session/:sessionId` | The status of one of your own Checkout sessions: `{ data: { status, paymentStatus, mode, granted, paymentUnderWay } }`; `status` `open` / `complete` / `expired`, `paymentStatus` `paid` / `unpaid` / `no_payment_required`, `mode` `payment` / `subscription`. `paymentUnderWay` `true` means a create naming this session as `replacesSessionId` would answer `409 checkout_in_progress` (the session is open and its payment has been submitted). `false` means no submitted payment is seen on the session (also once it is complete or expired); a replacement can still be refused, so a client asks again only on the person's action or spaces its retries, and a create for another purchase than the session's answers the `404` whatever it reads. `granted` is true once the purchase's credits (or the plan) have been recorded, which happens when Stripe tells the platform, usually seconds after payment and later for a payment method that settles later. After `granted`, read the balance again (a plan's `granted` can lead its credits by a moment). `404 checkout_session_not_found` for a session that is not yours or does not exist; `429` past 60 reads a minute. |
| `POST` | `/v1/billing/change-plan` | Moves an active subscription to another plan: `{ newPriceId }` → `{ data: { subscriptionId, tier } }`. **Upgrade:** the price difference for the rest of the billing period is charged at once, and the new plan applies only when that payment succeeds; the credits added are the difference between the two plans' monthly credits, once per billing period — moving down and back up within one period adds nothing more. An upgrade invoice settled for 0 (a 100%-off coupon, or a balance that covered it) adds no credits. If the payment does not go through, the plan is unchanged and the answer is `409` with `{ error: { code: "plan_change_payment_required", message, invoiceUrl } }` — `invoiceUrl` is Stripe's page for paying that invoice, and the change applies if it is paid before it expires; the same answer comes back while an earlier change is still waiting for its payment. **Downgrade:** the unused time is credited on the next invoice and the current credits stay until the period ends. **Monthly ↔ yearly:** switching restarts the billing period but adds no credits; the next monthly credits come a month after the switch. `409` when the subscription is not active (for example a failed renewal payment); `404` with no subscription; `429` after 5 plan-change requests from one account in 24 hours (refused ones count). `403` `purchase_locked` while purchases are paused on the account, for any change that is not a step down (an upgrade, or a move between two prices of one plan); a downgrade is not affected. |
| `POST` | `/v1/billing/manage-subscription` | A link to the Stripe Customer Portal: `{ returnPath? }` → `{ data: { url } }`. `404` before a first purchase (Stripe does not know the account yet). `403` `purchase_locked` while purchases are paused on the account, as on checkout. |
| `GET` | `/v1/billing/auto-recharge` | The automatic top-up setting: `{ data: { enabled, thresholdCredits, amountUsd, failureCount, lastAttemptAt, hasSavedCard } }`. |
| `PUT` | `/v1/billing/auto-recharge` | Changes it: `{ enabled, thresholdCredits?, amountUsd? }` (both required to enable). |
| `GET` | `/v1/billing/transactions` | Purchase history, newest first (the latest 50): `{ data: [{ id, stripe_transaction_id, type, amount_usd, credits_granted, tier, created_at, receipt_url }] }`; `type` is `subscription`, `topup` or `refund` (`credits_granted` negative). |
| `GET` | `/v1/billing/payment-method` | What is on file with Stripe: `{ data: { card, billingDetails } }` — `card` is `{ brand, last4, expMonth, expYear }` or `null`; `billingDetails` is `{ name, email, country }` or `null`. Never an error for an account that has not bought yet: both `null`. |
| `GET` | `/v1/billing/invoices` | Every payment as a document, newest first (the latest 100 of each source): `{ data: [{ id, kind, number, at, amount: { amount, currency }, credits, status, description, pdfUrl, url }] }`. `kind` is `"invoice"` (a subscription payment: `number`, `pdfUrl` and the hosted `url` are Stripe's) or `"receipt"` (a credit pack or a load: `credits` granted and the hosted receipt as `url`; no PDF; a refund is a receipt with `status` `"refunded"`, `amount` and `credits` negative). `status` is `"paid"`, `"open"`, `"void"`, `"uncollectible"` or `"refunded"`. Every document Stripe writes (the invoice PDF and page, the receipt) is in English, whatever language the person paid in. |

`uiMode` (checkout, load) is `"hosted"` (the default: Stripe's Checkout page)
or `"embedded"`, which opens Stripe's embedded Checkout inside the app's own
page instead: the answer is `{ data: { url: null, clientSecret, sessionId } }`
(load: plus `credits`). Mount it with Stripe.js and the `stripePublishableKey`
from `GET /v1/billing/plans`. The form never redirects (payment methods that
need a redirect are not offered), so `returnPath` and `embedded` are not used
(they are still validated: an invalid `returnPath` is still a `400`), and the
purchase is granted by Stripe's webhook as usual — read
`GET /v1/billing/checkout-session/:sessionId` for `granted`. Any other value is a
`400`. Where the deployment has no publishable key the answer is
`503 { error: { code: "embedded_checkout_unavailable", message } }`: use the
page.

`replacesSessionId` (checkout, load) names a Checkout session of yours that
this request replaces, for example when an embedded form is given up for the
Checkout page. Before creating anything the platform reads that session:
- already paid (or paying by a method that settles later):
  `409 checkout_already_complete`;
- its payment submitted and still being confirmed: `409 checkout_in_progress`
  (read `GET /v1/billing/checkout-session/:sessionId` and ask again once its
  status reads `open` with `paymentUnderWay: false`, or `expired`; it can
  still be refused then, so ask again on the person's action or space the
  retries);
- open and not being paid: expired, then the new session is created;
- expired: the new session is created;
- not yours or not found: `404 checkout_session_not_found`;
- not a session of this same purchase (a plan request names a plan's session;
  a pack request a session for the same pack; a load request a load session
  of the same amount): the same `404 checkout_session_not_found`, whatever
  state it is in, and it is left as it is.

A `replacesSessionId` that is not a string, is empty, or is longer than 255
characters is a `400` with
`{ error: "replacesSessionId must be a Checkout session id" }`. Any other failure while reading or expiring
that session is the route's ordinary `500`, and nothing is created. Absent,
nothing changes.

`returnPath` (checkout, load, portal) is a path on the **calling origin**
(`/billing`, `/settings/credits?tab=history`) that Stripe sends the person back
to, so a first-party app on its own origin lands on its own screen: one leading
`/`, a query allowed, no host, no backslash, no `#` — anything else is refused
(`400`). Checkout and load add `checkout=success` or `checkout=cancelled` to
its query; it wins over `embedded`. Without it the app's own `/billing` and
`/pricing` pages are used.

`gaClientId` / `gaSessionId` (checkout, load) are optional: the visitor's
Google Analytics client and session ids (read from the `_ga` cookies). They are
kept on the payment so that, once it settles, it is reported to the site's
analytics against the visit that started it (see `GA4_MEASUREMENT_ID` in the
deployment guide). A malformed value is ignored, never refused. The country and
device type of the browser that opens the checkout are kept with them.

### The acquisition journey (Business and Cloud)

Two first-party routes record how a visitor reached the product, for the admin
panel's journey view and funnel. Neither ever fails a page: `collect` always
answers `204` with no body, whatever happens to the write, and `identify` answers
`{ "linked": true }`, or `{ "linked": false }` when nothing of the browser is
stored yet or the write failed (the sites' header then asks again on its next page).

`POST /v1/journey/collect` (no sign-in needed; 60 a minute, counted per account
for a signed-in session and per network otherwise, whatever `Authorization`
header comes with it) takes the pages a browser saw on a Nodaro site:

```json
{
  "visitorId": "<uuid>",
  "sessionId": "<uuid>",
  "consent": true,
  "arrival": { "landingUrl": "https://nodaro.ai/?utm_source=google&utm_medium=cpc", "referrer": "https://www.google.com/" },
  "pages": [{ "url": "https://nodaro.ai/pricing", "title": "Pricing", "at": 1764151200000 }]
}
```

`consent` must be `true`, and states that the sender collects under the site's own analytics rule: the Nodaro sites' shared header sends it only where the sites' analytics run, never in a frame, and never when the browser asks not to be tracked (Global Privacy Control). A batch holds at most 10 pages. `arrival` goes with a visit's first batch. Only pages of Nodaro sites
are kept, and of each page only its host and path (never the query string, and never the token of an invitation, share or embed address, nor a long id: those segments are stored as `…`). A page title is kept for the public sites only, never for the app.
From the landing page the server keeps the UTM tags and the kind of ad click id
(and Google's click id itself), and works out the visit's channel the way GA4's
default channel grouping does, plus `ai-assistant` for ChatGPT, Perplexity,
Gemini, Claude and Copilot. A visitor who came from one of the Nodaro sites
(the site, the app, the tools) is no new arrival; any other address under
nodaro.ai counts as a referral. Sent with a signed-in browser session, the visit
is filed under the account; sent with any other credential (an app's token, a
personal API token), it is kept as a guest's. A batch whose `User-Agent` is a
crawler's, a script's or an automated browser's is answered `204` and dropped.

A batch with no pages and an `activeAt` (the time of the last real interaction, in milliseconds) is a heartbeat: the visit lasts until that time, so a visit spent on one page (the editor) is measured by use, not by page changes. The shared header sends one at most every 5 minutes, only while its tab is visible and was used since the last one, and one more when the tab is hidden or closed. A heartbeat never starts a visit and counts no page; a batch with neither pages nor `activeAt` is dropped.

```json
{ "visitorId": "<uuid>", "sessionId": "<uuid>", "consent": true, "pages": [], "activeAt": 1764151500000 }
```

`POST /v1/journey/identify` (a signed-in browser session only) takes
`{ "visitorId": "<uuid>" }` right after a sign-in (the Nodaro sites' shared header sends it). The server records it as the account's signup when the account was made in the last 24 hours, and as a login otherwise; an older `kind` field is accepted and ignored. Then the browser's earlier visits move to the account, and the account's
first touch (its first visit's channel) and last touch (its last visit with a
channel other than direct before its first payment) are worked out from them.
A browser whose visits already belong to another account keeps them there.

The admin panel reads the journey back through six administrator-only routes, which are not part of the public API: `GET /v1/admin/users/:id/journey` (one account's arrival, visits and steps; to an administrator's signed-in browser session only, `403 in_app_only` to a key or a token), `GET /v1/admin/journey/funnel?from&to&channel&source&campaign&landing` (the funnel of visitors who allowed tracking, by default the last 30 days, at most 366; `visitsSince` is when the first visit of a production site was recorded, `null` before any), `GET /v1/admin/journey/accounts?from&to&window&product` (the account funnel, below), `GET /v1/admin/journey/chain?from&to&window&product&asOf` (the same accounts as one chain, in order, below), `GET /v1/admin/journey/site-steps?from&to` (the visitor steps, below) and `GET /v1/admin/journey/touches?ids=…` (first and last touch for the Users table). Before the journey tables reach the database, each answers `{ "unavailable": true }`.

`GET /v1/admin/journey/accounts` counts every account that signed up in the range, read from the account records whether or not its visitor allowed tracking, the company's own accounts left out.

- `from`, `to`: the range of sign-ups, as for the funnel (by default the last 30 days, at most 366; a reversed or longer range is `400 validation_error`).
- `window`: `7`, `14` or `30` (default `7`), the days after sign-up a step is counted within.
- `product`: the product the accounts signed up on (lowercase letters, digits and hyphens); empty or left out is every product.

The answer:

- `range`: `from`, `to` and `previousFrom` as ISO times; `window`: the days used.
- `steps`: `signed_up`, `credits_granted`, `first_generation`, `pricing_opened`, `checkout_started` and `paid`, in that order, each `{ key, count, coverage, measuredFrom }` within `window` days of signing up. `credits_granted` adds `withheld` (grants the abuse check held back) and `offerNotTaken` (shown the welcome offer and not taken by the window's end); the two can overlap. `first_generation` is the first thing the account asked for itself: a run of its own, a workflow run it started by hand, through an assistant, through the API or as an app's run, or a film no workflow started, deleted since or not; a step inside a workflow or a film, a component's run and a scheduled or webhook run are not. `checkout_started` leaves out test-mode checkouts.
- `coverage` says how much of the range a step covers: `whole` (counted from before the range began), `since` (counted only from `measuredFrom`, a time after the range began), `none` (not recorded at all yet) or `unknown` (from when could not be read this time). Steps read from the account records (`signed_up`, `credits_granted`, `first_generation`) are always `whole` with `measuredFrom` `null`; `pricing_opened`, `checkout_started` and `paid` carry the time their first row was recorded.
- `ever`: the same steps at any time since sign-up (`offerNotTaken`: never taken), with the same `coverage`.
- `revenue`: `[{ currency, amount }]`, what the payments within the window came to, per currency. `revenueMeasured`: `{ coverage, measuredFrom }` of the first payment with an amount of its own.
- `stepsSince`: `{ pricing_opened, checkout_started, paid, revenue }`, the time each was first recorded (ISO, `null` for not yet), or `null` when that could not be read.
- `unfinished`: how many of the accounts signed up less than `window` days ago; their steps can still grow.
- `products`: every product the range's accounts signed up on that `product` accepts, for the filter.
- `weeks`: one row per sign-up week (`week`, its Monday in Israel time as `YYYY-MM-DD`), with `signedUp`, `creditsGranted`, `firstGeneration`, `checkoutStarted` and `paid` within the window, and `finished` once every account of the week has had the whole window. The rows are whole weeks, from the Monday at or before `from` to the Monday at or after `to`, so the first and last can include sign-ups just outside the range. Weeks cover every product, whatever `product` is.
- `weeksMeasured`: `{ coverage, measuredFrom }` for each step, as in `steps`, but measured from the first week's Monday (00:00 in Israel) instead of `from`: the weeks start before the range, so a step first recorded between that Monday and `from` is `whole` in `steps` and `since` here.
- `biggestDrop`: `{ from, to, lost, rate }`, the step to the next that loses the most accounts (`rate` is the share of `from` that reached `to`, 0 to 1), or `null`. Only steps whose `coverage` is `whole` are compared: one that is not is skipped, and the step after it is compared with the last one counted over the whole range.

`GET /v1/admin/journey/chain` reads the same accounts as one chain. The account funnel counts each step on its own; here a step counts only the accounts that took it at or after the step before it: the free credits, then a first generation, then the pricing opened, then a live checkout, then a payment. Each is the first of its kind after the step before it, so an account that opened the pricing before it made anything and again after is counted by the second time.

- `from`, `to`, `window`, `product`: as for the account funnel.
- `asOf`: an ISO time. The accounts are read as they stood then: only the ones that had signed up by then, and only the steps that had happened by then. Left out is now. A range of last week read as of a week ago has had the same time as this week's range has had today.

The answer:

- `range`, `window`: as for the account funnel; `asOf`: the moment read at as an ISO time, `null` for now.
- `steps`: `signed_up`, `credits_granted`, `first_generation`, `pricing_opened`, `checkout_started` and `paid`, in order, each `{ key, count, coverage, measuredFrom }` within `window` days of signing up. A step is counted only from when every step before it is, so its `coverage` is the least of its own and of the steps above it.
- `ever`: the same chain at any time since sign-up (up to `asOf`).
- `own`: each step on its own at the same moment, as the account funnel counts it, with its own `coverage`.
- `unfinished`: the accounts whose `window` days had not all passed at that moment.
- `biggestDrop`: as for the account funnel, between the steps of the chain.

Before the function reaches the database it answers `{ "unavailable": true }`.

`GET /v1/admin/journey/site-steps` counts the steps of every visitor of the production sites, whether or not they allowed tracking. It holds counts only: each browser is counted once a day per step without anything that says who it is, so every number is of visitor-days (one person on one day; a person who comes on three days counts three times).

- `from`, `to`: UTC days as `YYYY-MM-DD`, both included (by default the last 30 days, today included, at most 366; anything else is `400 validation_error`).

The answer:

- `markCoverage`: one entry per mark (`visit`, `signin_shown`, `signin_tried`, `signin_error`, `signin_closed`, `pricing_open`, `service_open`, `service_touch`, `generate_blocked`, `resumed_run`, `signup`, `held_back`), each `{ coverage, countedFrom }`. `coverage` is `"whole"` (counted from the range's first day or before), `"since"` (counted only from `countedFrom`, a later day in the range: the page says "counted since" that day beside the step or column), `"later"` (first counted after the range's last day: "not counted in this range"), `"none"` (not counted on production yet) or `"unknown"` (from when could not be read this time). `countedFrom` is the mark's first production day (`YYYY-MM-DD`), `null` for `none` and `unknown`.
- `visitors`: signed-out visitor-days; `returning.visitors`: signed-in ones.
- `pricingOpened`: signed-out visitor-days that opened the pricing.
- `heldBack`: visitor-days held back by the per-network cap: not counted because their network had already brought 50 new ones that day. Every request without a valid session is capped. `heldBackClaimedSignedIn`: how many of them came from a page that said its visitor was signed in, with no session.
- `reachedSignIn`: signed-out visitor-days that were offered a sign-in. `signInReasons`: `[{ reason, count }]`, why (`gift`, `login-button`, `signup-button`, `product-action`, `header`, `app-login-page`), summed over the sites: a visitor offered a sign-in on two sites or for two reasons counts on each, so the reasons do not add up to `reachedSignIn`.
- `signInOutcomes`: what those visitors did once the sign-in was offered, in signed-out visitor-days: `tried` (pressed a way to sign in), `errors` (a try came back with an error; also counted in `tried`) and `closed` (the window was closed, or its page left, with no try), with `triedBy`, `errorsBy` and `closedBy`, each `[{ reason, count }]` summed over the sites (the way tried, the kind of error, and why the closed window had been offered). A browser that closes its tab reports nothing, so the visitors who never tried are `reachedSignIn` less `tried`, and `closed` is the part of them a page saw.
- `signups`: `total`, every new account met at its first signed-in request; `countedVisitor`, those whose browser was counted signed out the same day; `afterBlocked`: `[{ service, count }]`, those blocked on a service that day.
- `services`: one row per Tools service a visitor step names (a job origin such as `create-video`, or the page's id where its runs carry none), most opened first; the runs only fill in these rows and never add one: `opened`, `touched` and `blocked` (asked to sign in for any gated action) in signed-out visitor-days; `signedUpAfterBlocked`; `ranAfterSignIn`, signed-in visitor-days that ran the draft kept while they signed in; `newAccountsRan`, accounts that signed up in the range (by UTC day) and ran the service within 7 days, the company's own left out; an account younger than 7 days can still add to it. It is `null` with `newAccountsRanMissing` saying why: `"counted-under"` with `ranCountedUnder` naming the service their runs are counted under (Remake's runs are Create Video's; `ranIncludes` lists, on the other row, the services whose runs it holds too), or `"not-a-run-origin"` for a service that is not a job origin (such as `apps`, `explore` or `other`), whose runs carry no origin of its own; `flagged` when visitors were blocked and none signed up after; and `biggestDrop`, `{ from, to, lost }` between those steps, or `null`.
- `consentRate`: the distinct visitor-days recorded for visitors who allowed tracking in the range (one visitor on one UTC day, production's sites), divided by every visitor-day, `visitors` plus `returning.visitors`. An estimate (the two are counted apart), not capped, so it can pass 1. `null` with `consentRateMissing` saying why: `"too-few"` under 50 visitor-days, `"not-read"` when the consented visitor-days could not be counted; `consentRateMissing` is `null` when there is a rate.
- `unique`: the different people behind the visitor-days (`null` when it could not be read): `range` (`accounts`, the different accounts active in the days asked for, exact; `returning`, how many of them signed up before those days; `accountDays`), `accountsFrom` (the first UTC day an account's activity was recorded, `null` when none is) and `periods`, one entry per UTC week (from its Monday) and month the days touch, the weeks first: `{ period, start, visitors, visitorsFrom, accounts, returning }`. `visitors` is the different signed-out browsers counted in the period, `null` when none was (the count is off unless the admin setting `site_steps_unique_periods` is `true`); `visitorsFrom` is the day its first one was counted when that is after `start`. A period is given whole, also where it reaches past the days asked for.

Before the counts table reaches the database the route answers `{ "unavailable": true }`.

The admin's page for one account reads four more administrator-only routes, also outside the public API. Each answers empty lists, never an error, while a journey table has not reached the database yet. All four answer an administrator's signed-in browser session only (`403 in_app_only` to a key or a token).

- `GET /v1/admin/users/:id/visits?days=2|3|7|30|all` (default `30`): the account's visits, newest first and at most 200. Each has its start, its end (the last time the person used the page), its length in seconds, the channel, source, site and landing page, the number of pages seen, how many images, videos, audio files and other results the person started during it, and the credits those runs used. A run counts in a visit when it started between the visit's start and five minutes after its end. If two visits overlap, the run counts in the one that started later. A summary gives the period's totals: visits, total and average length, results by kind (including runs started outside any visit, for example through the API), and credits used.
- `GET /v1/admin/users/:id/overview`: the top of the page in one answer.
  - The marketing-email consent: its status, the dates it was given, declined, withdrawn or stopped, how many times the prompt was shown, the consent version, the app that asked, and whether the answer still has to reach the mailing list.
  - The account's jobs: how many there are, how many failed, and when the last one ran, for all time and for the last 30 days. It also gives the path of the admin Jobs page filtered to this account.
  - Milestones, each with `reached` and `at`: made something that succeeded, first video, shared a result (downloads are not recorded, so they do not count), came back on another day, used up the free credits (Cloud only), saved a workflow (`fromTemplate` when it started from a template), ten results within seven days, and invited a teammate.
  - A health score from 0 to 100. Fixed rules make it: how recently the person was active, visits this week against last week, results in the last seven days, failed runs in a row, no credits left, and the share of the plan's credits used before renewal. Each rule that applies gives a reason sentence with its numbers. The answer also suggests one next step, and gives the score as it was a week ago (`null` when there is none: the account is newer, or no score was kept then). In Cloud the score is the [customer numbers](./features/customer-numbers.md)' own: each reason is also in Hebrew (`textHe`, `labelHe`), and the answer adds the stage and the risk of leaving, the score of each day of the last eight weeks, the newest failed runs a reason points at (id, time, model, kind as the code has it and as it reads, and what happened), the step that goes with staying and whether the account reached it (`aha`), and the experiments the account is in.
- `GET /v1/admin/users/:id/profit?period=this-month|last-month|all` (Cloud only; `404` elsewhere): a per-account money summary for admins over the period: what the account paid and was refunded, the credits it received (from a plan, top-ups, the free grant or other sources) against the credits it used, a row for each kind of result, and the last six months month by month.

  A payment is left out only when it is known to be a Stripe test-mode payment. Every other payment counts; `revenueUnverified` says how much of it could not be confirmed as live (from before payments were tracked, or with no record of the live payment). A refund counts unless it is known to be a test one.

  `fees` is what Stripe took from the period's payments, as it says itself: it is read once a night with the [customer numbers](./features/customer-numbers.md), and is `null` until then. `provider` says whether everything the app recorded for the account is what Stripe has, to the cent, up to that read.
- `GET /v1/admin/users/:id/purchases` (Cloud only; `404` elsewhere): each payment and refund, newest first. Each one has its date, its kind (`plan`, `credits`, `auto-recharge` or `refund`), a description, the amount and currency, the credits it granted, its status, whether it is confirmed live (`liveness`: `live`, `test` or `unverified`, with `unverifiedWhy`), the invoice or receipt link, and a link to that payment, invoice or subscription in the Stripe dashboard (or to the customer when the object has no page there, as for a refund). Only an object known to be in test mode links to the dashboard's test view. Auto-recharge is known only from the journey's record of the payment, so an auto-recharge from before the journey started shows as `credits`. The answer also gives the customer's dashboard link and the current subscription: its link, when it was bought and when it renews. If Stripe cannot be reached, the stored payments are still listed without their invoice links, and `invoicesUnavailable` is `true`.

The [customer numbers](./features/customer-numbers.md) (Cloud only) have administrator-only routes of their own, also outside the public API: `/v1/admin/analytics/*` (the numbers, the sources, the customers at risk, an account's scores and export, ad spend, provider invoices, the experiment and a run), `/v1/admin/analytics/weekly/*` (the weekly summary, everyone behind a finding and its failed runs) and `GET /v1/admin/organizations`, `GET /v1/admin/organizations/:id` (an organization as a customer). Those that name a person, or change something, answer an administrator's signed-in browser session only (`403 in_app_only` to a key or a token); the numbers also answer the administrator's own key (`403 own_credential_only` to an app's token). A run and a week are started only where scheduled work runs (`409 not_here`), a week that has a summary is not made again once it has been over for a day (`409 too_late`), and an experiment is changed only from a state that allows it (`409 not_now`). A week is made only once its payments were read to its end (`409 not_ready`), and a run only while none is under way (`409 already_running`). `POST /v1/admin/mcp` serves the same numbers, without names, to an administrator's own assistant, one request at a time (`400 one_at_a_time` to a list of them), by a numbers key (`ndr_num_…`) and nothing else (`401 numbers_key_only`). An administrator signed in to the app makes, lists and takes away those keys on `/v1/admin/analytics/keys`, five each at most (`409 too_many_keys`); anywhere else such a key is refused as unknown.

On a deployment-payer instance the billing account manages the
deployment's pool and per-user allowances through
`/v1/deployment-billing/*` (its `/billing-admin` page). Those routes exist
only where a payer is configured (`404` elsewhere) and answer
`403 payer_required` to anything but the billing account's own browser
session — a personal token or OAuth token gets that code even when the
billing account owns it. `POST /v1/deployment-billing/checkout` answers
`503 stripe_not_configured` on a deployment that takes no card; the
account is then topped up by the platform operator instead.

A billing integration key (`ndr_bill_…`, minted on `/billing-admin`)
reaches only `/v1/deployment-billing/*`. A **read-only** key
(`ndr_bill_ro_…`) may only `GET` there — any other verb answers
`403 billing_key_read_only` before the route runs. `GET
/v1/deployment-billing/balance` includes the billing account's
auto top-up status (`autoRecharge`, or `null` when it cannot be read).

### A model with no price yet (`llm_model_unpriced`)

An LLM node is charged per model, at the rate of the lane that serves it. A
model with no rate on that lane cannot be run, and every route that would
price or run it says so with the same answer, `400` with
`{ "error": { "code": "validation_error", "reason": "llm_model_unpriced", "modelId": "<model>", "message": "The model \"<model>\" has no price yet, so it cannot be run. Choose another model." } }`:

- **Estimates.** `POST /v1/credits/estimate-workflow`, `GET /v1/credits/model-cost`
  (for the model's price key), `POST /v1/component/estimate-credits`,
  `POST /v1/workflows/:id/render-final/estimate`, and each use-case node's
  `…/estimate` route. `POST /v1/credits/model-costs` answers per key instead,
  listing it in `errors` with its `errorCodes` entry.
- **Publishing.** `POST /v1/apps/publish` and `POST /v1/templates/publish`
  refuse before anything is written: a republish leaves the current version
  live under its slug, and a template that keeps its run copies nothing.
- **Runs.** `POST /v1/workflows/:id/run`, `POST /v1/app/:slug/run`,
  `POST /v1/app/:slug/runs/:runId/resume`, `POST /v1/component/execute`,
  `POST /v1/api/run`, `POST /v1/present/:token/run`, and each use-case node's
  run and continue routes. The check runs before the run is created, over the
  nodes it executes, with your input overrides applied (an override that sets
  a priced model runs). No node runs, so nothing is charged. MCP `run_app`,
  `run_workflow` and `run_component` reach the same routes.
- **Triggers.** A webhook fire answers the same `400`. Schedule, Telegram and
  plugin-trigger fires are skipped. Each lane leaves one failed execution with
  `error_message: "llm_model_unpriced"` in the workflow's history, and repeated
  fires do not add more. Only the branch the trigger runs is checked.
- **Inside the run.** The server checks again when a run starts, before any
  node runs. This covers the graphs of the sub-workflows and components the run
  executes, so an upstream node is never charged for a model one of them holds.
  A run refused here ends `failed`, with the message above as its
  `error_message`. A model inside a sub-workflow adds
  `Found inside Sub-workflow node <id>.`, and one inside a component adds
  `Found inside Component node <id>.`

Two read-only routes describe the workflow anyway and leave the refusal to
the run. `GET /v1/present/:token` returns the page with `estimatedCost`
omitted and `estimatedCostUnpriced: { reason: "llm_model_unpriced", modelId, message }`.
`GET /v1/api/schema` returns the schema with `estimatedCredits` omitted and
`estimatedCreditsUnpriced` in the same shape. On a deployment running the
tier-pricing rollback (`LLM_TIER_PRICING_ROLLBACK`), every model has a tier
price and none of this applies.

The same two routes do the same for a video node whose model's route cannot
take its request ([`route_cannot_take_request`](#8-error-envelope), for
example a routed model left on Auto length): the price is omitted and
`estimatedCostUnpriced` / `estimatedCreditsUnpriced` is
`{ reason: "route_cannot_take_request", refusal, identifier, message }`, where
`refusal` is the refusal's own `reason` (`draft_edit`, `reference_unreadable`,
`size_or_length`, `unavailable` or `other`), `identifier` the credit id the
request was priced under and `message` the sentence the run's refusal says.
So `estimatedCost` / `estimatedCredits` can be absent: show no price, and the
reason if you like.

## 12b. Billing surface

Two endpoints let a client render cost and usage views without hard-coding
"is this deployment metered?" — the deployment tells you which billing
provider is registered and answers per-job / per-account cost lookups
through it.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/v1/billing/surface` | **Public** (no token) | Deployment-level projection — no per-user data, cacheable. Returns `{ data: { contract, providerId, displayUnit, canReport, canQuote, canAccount, mountCostTab, deploymentPayer } }`. On a keyless / community install `providerId` is `"none"` and `mountCostTab` is `false` (no cost view). `deploymentPayer` is `true` when one billing account funds every user on the instance (see `payer_balance_jwt_only`, `api_tokens_payer_only` and `user_allowance_exceeded` in [§8](#8-error-envelope)); which account that is is never exposed. `providerDetailsHidden: true` is added only on a deployment that hides which provider served a generation and what it cost ([`HIDE_PROVIDER_DETAILS`](deployment.md#hiding-provider-details-hide_provider_details)); elsewhere the field is absent. |
| `GET` | `/v1/billing/account` | Bearer token | Per-user account summary (`AccountSummary`) from the registered provider: `{ data: AccountSummary \| null }`. `data: null` means the metering authority could not answer — clients MUST render that distinctly and never as a zero balance. |

`contract` is the billing-surface contract version (an integer, currently `2`).
`displayUnit` is the unit a cost view should default to (e.g. `"usd"` or
`"credits"`) — it follows the registered metering authority, not the edition.

**`AccountSummary` shape.** The four base fields are always present: `plan`
(a plain string; `"unknown"` is a real answer), `balance` (`number | null`),
`dailyAllowance` (`number | null`), and `unit`. Contract v2 adds a set of
**optional, nullable** rich fields a provider MAY expose; a provider that omits
one is saying "no such concept", and a client renders only the fields it
receives:

- `periodStart` — ISO start of the current usage period.
- `generations` — count of generations this period.
- `spent` — money spent this period, as `{ amount, currency }` (an ISO-4217
  currency code); `null` = unavailable.
- `payg` — pay-as-you-go state `{ enabled, reserve, rate, monthlyCap }`
  (`monthlyCap` is a `{ amount, currency }` money figure); omitted/`null` when
  the provider has no PAYG concept.
- `daily` — structured daily cap `{ limit, used, remaining, resetsAt }`
  (`resetsAt` is an ISO-8601 instant). `limit: 0` is a real value meaning
  "blocked", never "no limit"; when `daily` is present, prefer it over the
  scalar `dailyAllowance`.
- `reserveValue` — money value of the PAYG reserve, as `{ amount, currency }`;
  `null` when not priced.
- `byCategory` — per-category usage rows
  `{ category, count, amount, spent }[]`, where `amount` is `number | null` and
  `spent` is a `{ amount, currency }` money figure or `null`.

Every money figure and per-category `amount` is `number | null` / a nullable
money object: a `null` means **unavailable**, never `0`. Render a `null`
distinctly (e.g. an em dash), never as a free/zero cost.

**Cost summary response (`POST /v1/jobs/cost-summary`).** The credit field
`total_credits` (top-level and per breakdown row) is `number | null`, the
response carries `unit` — the registered provider's display unit the credit
figures are denominated in — and an `unavailable` count (jobs the metering
authority could not price). A `null` total means **no** job in the batch had a
known charge — it is NOT `0`. Render a `null` value distinctly (e.g. an em
dash), never as a free/zero cost. `total_cost_usd` (top-level and per row) is
**admin-only**, like every USD figure across api/sdk/mcp: for a non-admin
caller the key is absent (not `null`).

The SDK reads both as `client.billing.surface()` and `client.billing.account()`.

## 12c. Plans and prices (Cloud edition)

`GET /v1/billing/plans` lists the plans and the credit packs on sale, with what
each costs. It is **public**: no token is needed, so a pricing page can call it
signed out, and every caller gets the same answer, sent with
`Cache-Control: public, max-age=300`. It answers whoever checkout lets through,
by checkout's own rule: on a deployment that does not sell to its users, only
its billing account (signed in) gets the list, with
`Cache-Control: private, max-age=300`, and anyone else gets checkout's `403`
(`self_serve_disabled`). Every answer carries `Vary: Authorization`. Nodaro
Cloud only — on Community and Business the route is not registered and
answers 404. SDK:
`client.billing.plans()`; CLI: `nodaro billing plans` (no sign-in needed).

Each figure is read from what charges or grants it: a plan's prices are the
Stripe prices its checkout charges; the credits a price grants, a plan's
parallelism and its storage are the limits the platform applies; and a pack's
price is the rate the top-up checkout charges, confirmed against the price the
fixed-pack checkout sells it for. `parallelism` is how many nodes of one
workflow run at once; once Nodaro Cloud enforces its concurrency limits it is
instead the plan's limit on generations running at once, shared by all of an
account's runs. The shape, with placeholders for the figures:

```text
{
  "data": [
    { "id": "free", "name": "Free", "prices": null,
      "signupCredits": <credits>,
      "freeVideoLimits": { "enabled": <boolean>, "maxSeconds": <seconds> },
      "parallelism": <n>, "storageBytes": <bytes> },
    { "id": "basic", "name": "Basic",
      "prices": {
        "monthly": { "amount": <amount>, "currency": "USD",
                     "credits": { "amount": <credits>, "per": "month" } },
        "yearly":  { "amount": <amount>, "currency": "USD", "perMonth": <amount>,
                     "credits": { "amount": <credits>, "per": "month" } }
      },
      "signupCredits": null, "freeVideoLimits": null,
      "parallelism": <n>, "storageBytes": <bytes> },
    …
  ],
  "topUps": [
    { "id": "topup-10", "credits": <credits>, "price": { "amount": <amount>, "currency": "USD" } },
    …
  ],
  "topUpRange": { "min": <amount>, "max": <amount>, "currency": "USD" },
  "stripePublishableKey": "<key>" | null
}
```

| Field | Meaning |
|---|---|
| `data` | The plans: the free plan first, then the paid plans from the smallest. `id` is stable (`free`, `basic`, `standard`, `pro`, `business`). |
| `prices` | `null` for the free plan. Otherwise `monthly` and `yearly`: `amount` in the currency's major unit, `currency` an ISO-4217 code, and `yearly.perMonth` the yearly amount spread over its months. A price Stripe cannot sell right now (it could not be read, or it is archived) is `null` — show it as unavailable, never as free. |
| `prices.*.credits` | What the price grants: `{ amount, per }`, `per` being `"month"` or `"year"`. A yearly price grants the plan's credits every month, as a monthly price does; unused subscription credits expire at each monthly reset, and top-up credits are untouched. `null` when the price does not state it. |
| `signupCredits` | The free plan's one-time grant at sign-up; `null` on a paid plan, whose credits come with each price. |
| `freeVideoLimits` | The free plan's video limits: what an account that never paid may generate as video ([Free credits § Video on free credits](./features/free-credits.md#video-on-free-credits)). `{ enabled, maxSeconds }`; `enabled: false` means no limits. `null` on a paid plan, since any payment lifts them. Readable signed out, so a page can lock the same options before sign-in; once signed in, `GET /v1/user/credits` says whether they apply to that account. |
| `parallelism` | How many nodes of one workflow run at once. |
| `storageBytes` | Storage for your media, in bytes. |
| `topUps` | The credit packs, `{ id, credits, price }`, smallest first. Top-up credits are valid for 90 days. `price` is `null` when it cannot be stated right now. |
| `topUpRange` | `{ min, max, currency }`: any whole amount in this range can be loaded as credits in the app, at the same rate as the packs. |
| `stripePublishableKey` | The Stripe publishable key for the in-page payment form (Stripe's embedded Checkout), or `null` where the deployment has none, in which case an app sends the person to the Stripe Checkout page. |

| Status | `error.code` | When |
|---|---|---|
| `403` | `self_serve_disabled` | The deployment does not sell to its users — the same answer its checkout gives. |
| `503` | `stripe_not_configured` | The deployment takes no card payments. |
| `503` | `plan_prices_unavailable` | The prices could not be read; retry shortly. Once read, the last prices keep being served for up to an hour while they cannot be read again. |

Buying stays in the app (the first-party routes in [§12](#12-credits-cloud-edition)):
to sell a plan, send the user to the Nodaro app's pricing page.

**The pricing page's data.** `GET /v1/billing/pricing-page` answers everything
a pricing page draws, for its plans tab and its credits tab, in one call. It is
public and answers whoever the plans list answers (the same `403
self_serve_disabled` elsewhere), every caller the same, with
`Cache-Control: public, max-age=60` and `Vary: Authorization, Accept-Encoding`;
a parameter sent anyway is ignored. A client that sends `Accept-Encoding: gzip`
gets the answer gzipped (`Content-Encoding: gzip`; it lists every model, so this
makes it far smaller). Each network address may ask it 60 times a
minute (`429` past it); a page asks once. Nodaro Cloud only.
SDK: `client.billing.pricingPage()`; the
types are `PricingPage` and its parts (`@nodaro/shared/pricing-page`, also
exported by `@nodaro/sdk`). The Nodaro app's own pricing page shows the plans,
prices, credits and packs of this answer, and those of the plans list until it
arrives, when it does not arrive within 8 seconds or in this shape, or when it
lists no plan; a plan's button buys the price id of the answer its price is
from.

Every figure is read from what charges or grants it, as above: the plans and
packs are the ones on sale, a model's `credits` is what a run of that request
is charged (the figure the Run button shows), and each count is the plan's
monthly credits (or the pack's credits) divided by it, rounded down. What an
administrator sets (Admin → Pricing page) is only which models the cards list,
in what order and how each is worded, the models left out of the full table,
the recommended plan, struck prices with their labels, and the fixed starting
values. The shape, with placeholders:

```text
{
  "contract": 1,
  "currency": "USD",
  "recommendedPlanId": "pro" | null,
  "plans": [
    { "id": "basic", "name": "Basic", "credits": <credits a month>,
      "monthly": { "price": <amount>, "priceId": "<id>", "struck": <struck> | null } | null,
      "yearly":  { "price": <amount a year>, "perMonth": <amount>, "priceId": "<id>",
                   "struck": <struck> | null, "savesPerYear": <amount> | null } | null,
      "features": { "watermark": <boolean>, "privateCreations": <boolean>, "allModels": <boolean>,
                    "videoSecondsLimit": <seconds> | null, "parallelRuns": <n>, "storageBytes": <bytes> } },
    …
  ],
  "freePlan": { "signupCredits": <credits>, "features": { … } } | null,
  "packs": [ { "id": "topup-10", "price": <amount>, "credits": <credits>, "priceId": "<id>" | null, "struck": <struck> | null }, … ],
  "customAmount": { "min": <amount>, "max": <amount>, "points": [ { "price": <amount>, "credits": <credits> }, … ] },
  "cardModels": [ <model> + { "planPlace": "headline" | "shown" | "more", "packPlace": "shown" | "more" }, … ],
  "tableModels": [ <model>, … ],
  "startingValues": { "makes": "image" | "video" | "both", "imagesPerMonth": <n>, "videosPerMonth": <n>, "source": "usage" | "admin" },
  "facts": { "packValidityDays": <days>, "packsNeedPlanForSiteTools": <boolean>, "failedResultRefunded": <boolean> },
  "generatedAt": "<ISO-8601>"
}

<model> = { "priceId": "<price id>", "modelId": "<catalog id>",
            "maker": { "id": "<maker id>", "name": "<name>" } | null, "logoUrl": "<url>" | null,
            "kind": "video" | "image" | "voice" | "music" | "other",
            "resultKind": "image" | "video" | "audio" | null,   (only where "kind" is "other")
            "name": <text>, "note": <text>,
            "setting": { "seconds": <n> | null, "resolution": "<size>" | null, "quality": "<level>" | null,
                         "withReference": <boolean>, "withAudio": <boolean>, "isDefault": <boolean>,
                         "from": "text" | "image" },   ("from" only where its own row says so)
            "unit": { "kind": "result" } | { "kind": "characters" | "seconds" | "minutes", "per": <n> }
                    | { "kind": "minutes", "per": 1, "estimate": { "from": "characters", "charactersPerMinute": 1000 } },   (voice by length)
            "credits": <credits per unit>,
            "perPlan": { "<plan id>": <n>, … }, "perPack": { "<pack id>": <n>, … } }

<struck> = { "price": <amount>, "source": "admin" | "monthly-price", "label": <text> }

<text> = { "default": "…", "byLocale": { "he": "…", … } }
```

| Field | Meaning |
|---|---|
| `plans` | The paid plans on sale, smallest first. `monthly` or `yearly` is `null` while that price cannot be sold: show it as unavailable, never as free. `yearly.savesPerYear` is twelve monthly payments less the yearly price (`null` when yearly billing saves nothing). |
| `<text>` | A wording: `default` for every page language (`en`, `de`, `es`, `he`, `ja`, `ko`, `pt-BR`), and `byLocale` only for a language worded otherwise (a translation is sent only where it differs). A language's wording is `byLocale[locale] ?? default`; `pricingPageTextIn(text, locale)` (`@nodaro/shared/pricing-page`) reads it. `""` is nothing to show; a model's `name` is never empty (its own name where nobody wrote another). |
| `struck` | A price to show struck through beside the actual one, only ever higher than it. `source: "admin"` is the price an administrator set, with its `label` (`""` where none); on yearly billing with none set, the plan's monthly price shows struck (`source: "monthly-price"`, no label). |
| `features` | What the plan includes, each read from the rule that applies it: results carry a `watermark` (free plan only), creations can be kept private (`privateCreations`), no active model is held back from the plan (`allModels`), the longest video it allows (`videoSecondsLimit`, `null` for no limit), generations running at once (`parallelRuns`) and storage (`storageBytes`). `freePlan` carries the same, to compare with. |
| `packs`, `customAmount` | The packs on sale, and the custom amount: any whole amount from `min` to `max` buys credits on a straight line between `points`, at the first point's rate below it and the last point's rate above it, rounded to the nearest credit — exactly what checkout grants. `pricingPageCustomCredits` (`@nodaro/shared/pricing-page`) computes it. |
| `cardModels` | The models on the cards, in the administrator's order (a row whose model or request cannot be priced right now, or whose request the page cannot word, is left out). While nothing is saved, a default set of models is listed, each at a real price id the price list can show now. On a plan card the first four are shown, the first of them the big number (`planPlace: "headline"`), and the rest are under "more"; on a pack card the first four are shown too. |
| `tableModels` | Every model a customer can run today at each request its catalog lists, except the models an administrator left out: no switched-off price, no retired model or old spelling of a price id, no choice the model is not offered right now, and no row that would read the same as another. Grouped by `kind`. |
| `resultKind` | Only on a row whose `kind` is `"other"` (a tool: an upscale, a lip sync, a voice changer): what one result of it is, `"image"`, `"video"` or `"audio"`, or `null` where it is none of the three (a transcript, timings, an analysis). Absent on every other row, whose `kind` says it. A size the tool makes (an upscale to 4K) is in `setting`, as on any row. |
| `setting`, `unit` | The request a price is for, as data to word in each language. `isDefault` marks the price of a request that names no setting. Its `credits` is what such a request is charged, which is not always the price of the model's own id: a video model's request is charged at the length and size it renders when none is named (through the API, the SDK and MCP that can be a larger size than the editor fills in, Seedance 2.5 at 720p rather than 480p: the page states the dearer), a text-to-video run of some models at a price of its own, and an image model that only edits at its run with one source image. Its `seconds`, `resolution` and `quality` say what that charge is for ("1MP" on FLUX 2, the size a request naming none renders); where the charge names nothing this page can word, they are the defaults the catalog declares for the model (`defaultDuration`, `defaultResolution` in `GET /v1/models`, e.g. "1K"), else `null`, and the request is worded as the default settings. Where a model's request that names no setting is charged differently from text and from an image, the full table lists it once for each, `from` saying which (`"text"` or `"image"`), under the id each is charged at; a card states the dearer, with no `from`. `from` is absent on every other row. `unit.kind` other than `result` is a rate: `credits` is the price of each started `per` characters, seconds or minutes, and the counts count those units. A voice model priced by length is shown per minute of voice, an estimate: its `unit` is `{ "kind": "minutes", "per": 1, "estimate": { "from": "characters", "charactersPerMinute": 1000 } }` (`PRICING_PAGE_VOICE_CHARS_PER_MINUTE`: deliberately more characters than a minute of speech usually holds, so a minute is never stated cheaper than it is), its `priceId` stays the model's rate (`<model>:per-100-chars`, or `:per-1k-chars`), and its `credits` is exactly what a request of 1,000 characters is charged: a request is charged every started 100 characters (at least 8 of them), so a minute is 10 hundreds, `<model>:per-100-chars:10u` in `GET /v1/credits/model-cost` (ElevenLabs v3: 44 credits<!-- credits: elevenlabs-v3:per-100-chars@10 --> a minute). Its counts are minutes. Word a count in the unit it is really for: voice per request as voice clips, voice by length as about that many minutes of voice, a rate in characters that is not voice as thousands of characters (`pricingPageCharacterThousands`), music as music generations — never songs, which the platform does not price. |
| `perPlan`, `perPack` | How many the plan's monthly credits (or the pack's credits) make at `credits`, rounded down; `0` on a plan the model is held back from, and on a pack for a model held back from credits held with no plan. |
| `startingValues` | Where "What do you make?" starts: `source: "usage"` is the median number of images and videos that customers on an active paid plan (not a trial) generated over the last 30 days, counting only finished generations they started themselves (never an upscale, a depth map or other processing, nor a step inside another run); `source: "admin"` is the administrator's fixed values, used while too few customers can say. How many customers were counted is never part of the answer. |
| `facts` | `packValidityDays`: credits bought in a pack or as a custom amount stay valid this many days from purchase. `packsNeedPlanForSiteTools`: without a plan, credits from a pack do not run the site's tools (they run through the API, the SDK, the CLI and MCP). `failedResultRefunded`: a generation the model fails gives its credits back; a run whose result the model delivered and that failed only after it (while being stored) is charged, and so is a refusal the provider billed on a job whose product is a language model's answer. A page words it as "A generation the model could not produce gives its credits back". |

| Status | `error.code` | When |
|---|---|---|
| `403` | `self_serve_disabled` | As for the plans list. |
| `503` | `stripe_not_configured` | The deployment takes no card payments. |
| `503` | `plan_prices_unavailable` | The plan prices could not be read; retry shortly. |
| `503` | `price_list_unavailable` | The price list could not be read; retry shortly. |

**The signed-in account's plan.** `GET /v1/billing/subscription` (Cloud only)
answers a signed-in session, a personal API token without a workflow limit, or
an app's OAuth token; a workflow-limited key gets `403 forbidden` and a billing
integration key `403 billing_key_scope`. It answers `{ data, effectiveTier }`.
`data` is the account's live subscription (one whose `status` is `active`, `trialing`, `past_due` or `unpaid`), or its latest one when none is live — `tier`, `status` (`active`,
`trialing`, `past_due`, `unpaid` (payment retries ended without payment), `paused`, `canceled`, `incomplete`, `incomplete_expired` or `expired`),
`current_period_start`, `current_period_end`, `cancel_at_period_end`,
`cancel_at`, `canceled_at` and its Stripe ids — or `null` when it never
subscribed. `effectiveTier` is the tier the account's entitlements follow:
usually a plan `id` from the list above; `"payg"` (no subscription, credits
bought — every model, no watermark); or a tier that is not on sale, such as
`"enterprise"`. Match it against `data[].id` to mark the current plan — no
match means pay-as-you-go or such a tier. On a deployment-payer instance
`effectiveTier` is the deployment's plan (the billing account's grade), and
`data` is the caller's own subscription, normally `null`. SDK:
`client.billing.subscription()`; CLI: `nodaro billing subscription`.

## 13. Job batch polling

The listing, plus two endpoints that poll multiple job statuses in a single round trip
(useful for workflow UIs that track many concurrent jobs):

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/jobs?limit=&cursor=&status=&type=&origin=&source=&favorited=&rating=&batchId=&attachToCharacterId=` | Your jobs, newest first, cursor-paginated: `{ data: Job[], next }` (`limit` ≤ 100; pass `next` back as `cursor`). `status` is one or more job statuses (`pending`, `queued`, `processing`, `pending_review`, `completed`, `failed`, `cancelled`); an unknown one is `400 validation_error`. `type` is one or more `input_data.type` values — the route that created the job (`llm-structured`, `video-analysis`, …), up to 20. Both take a comma-separated list (`status=failed,cancelled`) or a repeated parameter (`type=a&type=b`). `origin` matches `input_data.origin` — the client app that sent it (`studio`, …). `source` is one or more of the surfaces that created the job (`mcp`, `cli`, `sdk`, `web`, `extension`, `app`, `api`, `internal` — the job's `source` field), comma-separated or repeated; `source=mcp` lists what your MCP clients made, and an unknown value is `400 validation_error`. `favorited=true` keeps the jobs you favorited (`false`: the ones you did not), and `rating` is `good`, `bad`, `rated` (any rating) or `unrated` — see [§13a](#13a-favorites-and-ratings). `batchId` matches `input_data.batchId` — the jobs of one generate-image batch ([§ 4g](#4g-several-images-in-one-call-count-models)). Every filter is exact-match and they combine with AND. Every job carries `favorited`, `rating`, `title` (the owner's own name for it, `null` until named — `PATCH /v1/jobs/:id`) and `coverUrl` (its picture: the owner's cover, else the provider's art, else `null`). A page may hold fewer than `limit` rows — even none — and still carry a `next`; page on `next`, never on `data.length`. `attachToCharacterId` is the per-character archive described under characters. |
| `GET` | `/v1/jobs/status?ids=a,b,c` | Comma-separated IDs, max 100. Returns `{ jobs: { id, status, output_data, error_message, error_hint, credit_status, queue? }[] }`. Cross-user / non-existent IDs are silently omitted — reconcile locally. |
| `POST` | `/v1/jobs/batch-status` | Body `{ jobIds: string[] }`, max 100. Returns `{ data: { id, status, output_data, error_message, error_hint, queue? }[] }` (no `credit_status` on this route). |

An Apply EDL job's `output_data` says what the render was cut from: `quality` (`"proxy"` is a preview), `clipKey` (the plan clip, when one was given), `planBasis` (the plan value, when one was given: `POST /v1/apply-edl` accepts an optional `planBasis` of 16 lowercase hex digits, `renderReadBasis` in `@nodaro/shared`) and `renderBasis` (always: the server's fingerprint of the render's `output`, `crossfadeMs` and the effective source URLs). See the SDK's [`applyEdl`](./sdk-reference.md#applyedlinput) for the full parameter list.

An Apply EDL job recorded before `output_data.quality` was written reads back with the quality it was ordered at filled in on every job read above, plus `GET /v1/jobs/:id` and `GET /v1/jobs/:id/status` (`"proxy"` is a preview, anything else the final). The stored job is unchanged.

A completed Video Remake job whose clip was made in parts and delivered only up to a part carries `output_data.partial` (`{ deliveredSec, sourceSec, parts: { delivered, planned }, reason, message }`), and its `durationSec` is the delivered length: the video is not the whole clip (see [A clip delivered in part](#13f-video-remake-cloud-edition)).

A completed Grok Imagine video job (`grok` or `grok-i2v`) whose request named a resolution also carries it in `output_data.recordedResolution`, exactly as the request recorded it, beside its `providerTaskId`; a Grok Extend of that video is priced by that resolution.

All three require `jobs:read` scope when using an OAuth token; admin tokens may
see cross-user jobs. These endpoints are public API — they are used by the
editor but are equally suited to external polling clients. `input_data` and
`output_data` are public projections: server-only fields such as Recast's
private pre-watermark remux base are removed recursively for every caller,
including administrators.

<a id="waiting-for-a-slot"></a>
### Waiting for a slot (`queue`)

A job, a workflow run or a pipeline that is waiting for a free slot says where
it stands in a `queue` field. The field is present **only while it waits**. It
is absent on every other read, and absent when the server could not read the
line at that moment.

**This release never makes anything wait for a slot, so `queue` never
appears yet.** Clients can handle the field now. Nothing else in these answers
changes.

| Read | When `queue` is present |
|---|---|
| `GET /v1/jobs/:id`, `GET /v1/jobs/:id/status`, `GET /v1/jobs/status`, `POST /v1/jobs/batch-status` | The job's `status` is `queued`. |
| `GET /v1/workflow-executions/:id` | The run is waiting for its turn. Its `status` stays `pending`. A single-node job read through this route carries it as on `GET /v1/jobs/:id`. |
| `GET /v1/api/status/:execId` | The run is waiting for its turn. Its `status` stays `pending`. |
| `POST /v1/api/run?wait=true` | The wait timed out while the run was still waiting for its turn: the `202` answer (`status: "pending"`) carries it. |
| `GET /v1/pipelines/:id` | The pipeline is waiting for its turn. Its `status` stays `queued`. |

```json
"queue": {
  "lane": "provider",
  "position": 2,
  "limit": 4,
  "running": 4,
  "reason": "user_lane",
  "waitedSeconds": 37,
  "upgradeHint": "plan"
}
```

- `lane` is the kind of work it waits to run as: `provider` (a call to an AI
  provider), `llm` (a text model call), `local` (processing on our servers) or
  `run` (a whole workflow run or pipeline).
- `position` is its place in line: `1` runs next.
- `limit` is how many of that kind the line it waits in runs at once, and
  `running` how many run in that line now. The line is yours, or the
  workspace's when the work is billed to a workspace; a workspace line is
  shared by its members, so `running` counts their work too. Both are `0` when
  it waits for the server rather than in a line (`reason: "server_busy"`).
- `reason`: `user_lane` (the line is full: work of that kind already fills its
  slots), `provider_ceiling` (the provider is busy across the platform) or
  `server_busy` (the server is busy across the platform).
- `waitedSeconds` is how long it has waited so far, counted from when it
  first started waiting for a slot.
- `upgradeHint` is set only when the line itself is full
  (`reason: "user_lane"`), and says what would let more run at once.
  `"workspace"`: the work is billed to a workspace, whose plan sets the line's
  slots. `"plan"`: a bigger plan would help — work billed to you (or to the
  account that pays for your install) on a plan below Business. It is `null`
  for a wait on the provider or the server (a bigger plan does not shorten
  those), on Business and above, when the plan could not be read, and always
  on a deployment without self-serve billing (`billing.selfServe: false`, see
  [Deployment](deployment.md)), where no plan is sold.

The field carries counts only, never who else is in the line. The batch reads
answer every waiting job of the request from one read of the line.

A single-node job listed by `GET /v1/workflows/:id/executions` or
`GET /v1/workflow-executions` (and read by `GET /v1/workflow-executions/:id`)
shows as `pending` while it waits; its one
entry in `nodeStates` then also carries `"queued": true` and, when known,
`"waitedSeconds"`, counted the same way. Both keys are absent once it starts,
and absent in this release.

<a id="your-lanes"></a>
### Your lanes (`GET /v1/me/lanes`)

`GET /v1/me/lanes` says whether concurrency limits are enforced on this server
and how many jobs of each kind your own lines run at once.

**Who may call it.** It answers a signed-in session, a personal API key, and
an app's OAuth token (`ndr_app_…`, no particular scope needed), each for the
account it signs in as. A personal API key limited to some workflows is
refused with `403 forbidden`, as on every route outside its workflows, and a
billing integration key with `403 billing_key_scope`.

**Query.** `workflowId` (optional, a uuid): answer for the line that
workflow's jobs count in. The workflow's own workspace then decides it, ahead
of the workspace header, exactly as when a generation names that workflow. It
is used only for a workflow you may run; any other id — one you cannot reach,
or one that does not exist — is ignored, and the answer is the same as
without it. An id that is not a uuid is `400 validation_error`.

```json
{
  "data": {
    "enforced": false,
    "lines": [
      { "payer": "user:<your user id>", "current": false, "sizes": { "provider": 4, "llm": 8, "local": 8, "run": 4 } },
      { "payer": "workspace:<workspace id>", "current": true, "sizes": { "provider": 12, "llm": 24, "local": 24, "run": 12 } }
    ]
  }
}
```

- `enforced`: whether work over a line's limit waits for a slot. **Concurrency
  limits are not enforced in this release, so this is always `false`.** Once
  they can be turned on it follows the server's switch, refreshed every 30
  seconds; while the server cannot reach its Redis, it keeps the last value it
  read.
- `lines`: your personal line first. When the request is billed elsewhere, the
  line it is billed to follows: the workflow's workspace (with `workflowId`),
  the workspace you selected (the workspace header), or `deployment:install` on
  an install whose usage one account pays for. Only your own lines are listed;
  a workspace line is shared by its members.
- `current`: `true` on exactly one line, the one the request (or the
  `workflowId` workflow's jobs) is billed to. It is the last line.
- `sizes`: per lane (`provider`, `llm`, `local`, `run`, as in
  [`queue`](#waiting-for-a-slot)), how many run at once. On Nodaro Cloud they
  follow the plan of whoever pays for the line; a self-hosted install sets one
  size per lane for every line (`LANE_*_PER_USER`, by default
  `provider 12 · llm 24 · local 24 · run 12`).

### Image size on image jobs

Every job whose `output_data` publishes an `imageUrl` (generations, edits,
image-to-image, studio images, collages, overlays, extracted frames, …) also
carries the image's pixel size, so a client can lay out a grid before the images
load, or show and sort by size:

| Field | Type | Meaning |
|---|---|---|
| `width`, `height` | integer | The size of `imageUrl` in pixels, as the file is **stored** — what you download, a free-tier watermark included — with EXIF orientation applied, so it is the size a browser shows. |
| `images` | `{ url, width, height }[]` | Beside `imageUrls` (a job that made several images): one entry per image, in `imageUrls` order. An entry whose size could not be read has only its `url`. `imageUrls` itself is unchanged (an array of strings). |

```json
{
  "imageUrl": "https://cdn.nodaro.ai/images/<jobId>.png",
  "imageUrls": ["https://cdn.nodaro.ai/images/<jobId>.png", "https://cdn.nodaro.ai/images/<jobId>-v1.png"],
  "width": 1024,
  "height": 1536,
  "images": [
    { "url": "https://cdn.nodaro.ai/images/<jobId>.png", "width": 1024, "height": 1536 },
    { "url": "https://cdn.nodaro.ai/images/<jobId>-v1.png", "width": 1024, "height": 1536 }
  ]
}
```

The file's extension and content type are its real format: a PNG, JPEG, WebP
or GIF result is stored as `…/<jobId>.png`, `.jpg`, `.webp` or `.gif` and
served as `image/png`, `image/jpeg`, `image/webp` or `image/gif` (an image over
the size limit is re-encoded to WebP and stored as `.webp`). Read the
extension off `imageUrl` rather than assuming `.png`. Results stored before
this rule keep their old names and content types, so an older `….png` may hold
WebP or JPEG bytes; read the file's own signature when the format matters.

Treat all three as optional: jobs completed before the size was recorded carry
none of them, and a size the server could not read (a file it cannot decode, a
storage read that did not answer in time) is left out, never guessed. A node that
already reported its own size (Image Overlay, and its `variants[]`) keeps it.
The same fields are on every job read above, on `GET /v1/jobs/:id` and
`GET /v1/jobs/:id/status`; the MCP job envelope (`get_job`, `wait_for_job`,
`get_asset`) carries `width` / `height` beside `outputUrl`.

### How long a component run may take

`POST /v1/component/execute` answers `202 { jobId }` and runs the component in the
background; poll that wrapper job like any other. On a deployment that does not
allow public work it runs only your own components, or a component inside a full
run of a workflow that holds it (see the marketplace note above). With an OAuth app token it needs
`workflows:execute` (and the wait-limit read below, `jobs:read`). The server gives the run 90 minutes,
plus the time budget of any long render inside it (today: an Apply EDL final render,
whose budget is sized from its edit), plus any time the run spends waiting for a free slot. A client that polls with its own time limit can ask
how long the server will wait:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/component/execute/:jobId/wait-limit` | `{ data: { budgetExcessMs, waitLimitMs, pendingBudgetedNodes, queuedMs } }` — `waitLimitMs` is the server's wait on this run (90 minutes + `budgetExcessMs` + `queuedMs`); `budgetExcessMs` is `0` until the run has started a long render. `queuedMs` is how long the run has waited so far for a free slot (its own start and its jobs', when concurrency limits are on — see [Concurrency lanes](./deployment.md#concurrency-lanes)); time spent waiting never counts against the wait, and it is `0` while nothing waits. `pendingBudgetedNodes` is `true` while the run still has a long render it has not started yet (and while the run has not started at all), so a `0` excess does not yet mean "nothing long inside". Both can change while the run goes on, so ask again when `waitLimitMs` is reached. Owner-only (404 on a foreign or non-component job); `jobs:read` scope with an OAuth token. |

The editor keeps its own 30-minute wait for a run with nothing long inside. When the run
has started a long render it waits `waitLimitMs`; when a long render is still to come
(`pendingBudgetedNodes`) it waits at least the server's 90 minutes, and asks again then.

### Video Pro segment estimates

`POST /v1/credits/video-pro-estimate` accepts `provider`, `resolution`, `duration`, `aspectRatio`, `renderMethod`, `anchorMode`, `contextTailSec`, `planOnly`, and the Video Pro segment controls. It reads prices without creating a job or reserving credits.

```json
{"provider":"gemini-omni-flash","resolution":"720p","duration":12,"renderMethod":"keyframes","segmentMode":"short"}
```

The response is `{ "data": { "credits": 760, "upperBound": true } }` in an example configuration with a 760-credit<!-- credits: n/a --> reservation. Read the live response for current prices. For Short/Long, `upperBound` identifies the pre-plan reservation limit; settlement follows the actual plan. A plan-only estimate covers the planning fee and returns `upperBound: false`.

`segmentMode` accepts `short`, `long`, or `max` and cannot be combined with numeric `preferredSegmentSec` or explicit `segmentDurations`. Short/Long first assign complete actions to source spans. A plan-only result’s `sourceSegmentDurations` and `planCheckpoint` can be passed back as `sourceSegmentDurations` and `seedPlan` with the same mode and generation settings. See [Generate Video Pro](nodes/ai-video/generate-video-pro.md#how-segmentation-works).

### Video Upscale with Topaz Rhea

`POST /v1/video-upscale` with `provider: "topaz-rhea"` upscales a clip with Topaz's Rhea model. It is an API provider: the editor's Video Upscale node does not offer it, and `GET /v1/models` does not list it.

```json
{ "provider": "topaz-rhea", "videoUrl": "https://…/take-480x854.mp4", "targetResolution": "720p" }
```

- **Size.** `targetResolution` is `720p`, `1080p` or `4k` (default `1080p`), the short side the output reaches. The server reads the clip's size and scales it by the factor that brings its short side to the target, up to 4×: 480 → 720 is 1.5×, 720 → 1080 is 1.5×, 1080 → 2160 is 2×. A clip that would need more than 4× is scaled 4× and comes out below the target. The model rounds the output's sides its own way, so the frame is close to the target's, not exact: a 480×854 clip to 720p comes back 720×1284.
- **What is kept.** The clip's own frame rate, length and sound. The output is H.264, cropped to exactly source × factor (each side rounded to an even number) if the model returns its picture with padding. It takes no `targetFps` and no `upscaleFactor`; either is a `400 validation_error`.
- **Price.** Per second of the clip, by `targetResolution`: 5.5<!-- credits-rate: topaz-rhea:720p:per-sec --> credits a second at 720p, 11<!-- credits-rate: topaz-rhea:1080p:per-sec --> at 1080p and 33<!-- credits-rate: topaz-rhea:4k:per-sec --> at 4K. The clip's EXACT length is billed, counted in steps of 1/64 s (rounded up), and the total is rounded up once to a whole credit; the shortest clip costs at least one credit. A 4.04 s clip is billed 4.046875 s: 24 credits<!-- credits: topaz-rhea:720p:per-sec@4.046875 --> at 720p, 46 credits<!-- credits: topaz-rhea:1080p:per-sec@4.046875 --> at 1080p, 135 credits<!-- credits: topaz-rhea:4k:per-sec@4.046875 --> at 4K. A 10.04 s clip: 57 credits<!-- credits: topaz-rhea:720p:per-sec@10.046875 -->, 112 credits<!-- credits: topaz-rhea:1080p:per-sec@10.046875 --> and 333 credits<!-- credits: topaz-rhea:4k:per-sec@10.046875 -->. A 30 s clip to 4K is 990 credits<!-- credits: topaz-rhea:4k:per-sec@30 -->. The clip is measured before anything is reserved, and the amount reserved is what the run is charged.
- **Estimates.** `POST /v1/quote` with `{"type":"video-upscale","params":{"provider":"topaz-rhea","videoUrl":…,"targetResolution":…}}` measures the clip as the run does and answers the target's row (`topaz-rhea:<target>:per-sec`) with `reserve` the exact charge. `GET /v1/credits/model-cost?model=topaz-rhea:1080p:per-sec:10u` prices 10 seconds at 1080p, and the units may be the fractional seconds a run bills (`…:4.046875u`). A workflow estimate prices a `video-upscale` node set to `topaz-rhea` at the length of the clip wired into it (10 seconds when the graph does not know it). A workflow run does not run such a node: it is refused with `provider_not_supported` before anything is reserved.
- **Limits and refusals.** Every refusal comes before anything is charged: `400 video_already_at_target` for a clip whose short side is already at or above the target; `400 video_too_long` past 10 output gigapixels (width × height × frames: about 40 s at 4K and 30 fps, 160 s at 1080p, 360 s at 720p; the message names the longest the clip may be); `400 video_unreadable` for a clip that cannot be read; `403 link_imports_disabled` for a link to another site where the deployment turned such links off; and `503 provider_unavailable` on an install with no fal key.
- **Run time.** A 4 s clip to 720p took about 35 s end to end.

### Video Upscale with Nodaro Video Upscale: Transparent and Sharp

`POST /v1/video-upscale` with `provider: "nodaro-video-upscale"` takes a `mode`: `"transparent"` (the default when none is sent) keeps the clip's original colours and look, the safer choice for people and faces, at 720p, 1080p, 2K or 4K; `"sharp"` adds crisp detail, suiting objects, products, scenery and text more than people, at 1080p, 2K or 4K (a `720p` sent with Sharp runs at 1080p). A request that names no mode runs Transparent, so to keep the look every earlier request had, send `"mode": "sharp"`. With no mode, a clip Transparent cannot serve at that resolution (it already fills the frame, would need more than 4×, is past Transparent's length limit, or Transparent is not available on the deployment) runs as Sharp at Sharp's price instead of being refused; an explicit `"transparent"` keeps the refusals below. Any other `mode` is a `400`, and so is a `mode` sent with another provider.

Transparent enlarges the clip by the largest factor that fits it inside the resolution's frame (1280×720, 1920×1080, 2560×1440 or 3840×2160, turned for a portrait clip), up to 4×: a 21:9 1680×720 clip at 1080p comes back 1920×822. It is priced on its own rows (`nodaro-video-upscale:transparent:<tier>:per-sec`), per second of the clip at its exact length (in steps of 1/64 s, rounded up; the total rounded up once): 5.5<!-- credits-rate: nodaro-video-upscale:transparent:720p:per-sec --> credits a second at 720p, 11<!-- credits-rate: nodaro-video-upscale:transparent:1080p:per-sec --> at 1080p, 33<!-- credits-rate: nodaro-video-upscale:transparent:2k:per-sec --> at 2K and 33<!-- credits-rate: nodaro-video-upscale:transparent:4k:per-sec --> at 4K (a 10 s clip at 2K: 330 credits<!-- credits: nodaro-video-upscale:transparent:2k:per-sec@10 -->). Sharp keeps its rates, per whole second: 4.125<!-- credits-rate: nodaro-video-upscale:1080p:per-4s@0.25 --> at 1080p, 8.25<!-- credits-rate: nodaro-video-upscale:2k:per-4s@0.25 --> at 2K, 16.5<!-- credits-rate: nodaro-video-upscale:4k:per-4s@0.25 --> at 4K (a 10 s clip at 2K: 83 credits<!-- credits: nodaro-video-upscale:2k:per-4s@2.5 -->). Both take clips of up to 60 s and 50 MB, measured before anything is held, and hold exactly the charge. Transparent also refuses a clip that already fills the resolution's frame (`400 video_already_at_target`) or one that would need more than 4× (`400 video_too_small`, naming the largest resolution it reaches), and answers `503 provider_unavailable` where it cannot run. Every lane reads the mode the same way: the run, `POST /v1/quote`, a workflow run and its estimate, and MCP `video_upscale` (`mode`). See [Video Upscale](nodes/processing-video/video-upscale.md#nodaro-video-upscale) for the frames and worked examples.

### Seedance 2.5 HD finalize estimates

`POST /v1/credits/seedance-hd-estimate` returns the credits to finalize a Seedance 2.5 draft at 1080p (Video Upscale with `provider: "seedance-2-5-hd"`). It reads prices without creating a job or reserving credits. Cloud only; requires authentication.

Name the draft the way the finalize does, by `sourceJobId` (its job id) or `taskId` (its `providerTaskId`):

```json
{"sourceJobId":"<the draft's job id>"}
```

The response is `{ "data": { "credits": 1580, "minimum": false } }` for a 4 s draft without a reference video. Read the live response for current prices. `credits` is exactly what `POST /v1/video-upscale` reserves for the same draft — the same checks, the same billable length, the same pricing. The billable length is the draft's take, never more than the length the draft's own run reserved: a take that came back longer is billed at that length. A draft the finalize would refuse is refused here with the same status and code (`403 forbidden`, `404 draft_not_found`, `409 draft_not_ready` / `draft_not_finalizable`, `422 not_a_draft` / `not_a_seedance_draft` / `invalid_media_duration`), and nothing is charged. A workflow estimate made for you (`POST /v1/credits/estimate-workflow`, the `estimatedCredits` of `GET /v1/api/schema`) prices the finalize of a draft you already have at this same figure, when the draft's node does not run again in the estimated run (it is frozen) or the finalize names the draft itself; a draft that is not yours stays at the provider's 8-second row.

With no draft named, send `plannedDraft` — the request of a draft that does not exist yet, in the fields of [Seedance reference-video estimates](#seedance-reference-video-estimates) — for the finalize of that draft at the length its run reserves for, plus its reference clips. A finalize is never charged for more output than its draft's run reserved, so this is the most a finalize of that draft can be charged, whatever take it delivers; it is what the workflow's cost estimate quotes for a run that makes the draft and finalizes it. A named draft wins: a request with `sourceJobId` or `taskId` is answered as above, whatever `plannedDraft` holds. Rate-limited to 60 requests a minute (only requests with a `plannedDraft` and no draft named).

```json
{"plannedDraft":{"provider":"seedance-2-5","resolution":"480p","duration":5,"draft":true,"referenceTaskType":"edit","referenceVideoUrls":["https://…/clip.mp4"]}}
```

| `plannedDraft` field | Type | Meaning |
|---|---|---|
| `provider` | string | The draft's model: `seedance-2-5`. Any other model is a `400 validation_error`. |
| `resolution` | string? | As the draft's run sends it (a draft renders at 480p; it does not change the finalize's price). |
| `duration` | number or string? | The draft's output seconds (a numeric string reads as its number); `-1` = Auto. Omitted = the model's default. |
| `draft` | `true`? | Optional: a planned draft is always a draft (`false` is a `400`). |
| `referenceTaskType` | string? | The draft's [reference task type](#seedance-25-reference-task-type), resolved as its run resolves it; an unknown value is ignored. |
| `referenceVideoUrls` | string[]? | The draft's reference clips, in order; omitted = none. They are measured, and a clip the draft's run would refuse is a `400 video_too_long`. |
| `unknownReferenceVideos` | number? | Wired clips whose file does not exist yet: each counted as the longest clip the model accepts. |

The finalize's output is the draft's held length — with no reference video, its `duration` (Auto: the model's longest take); with reference videos, the hold the draft's own run reserves for those clips (see [Seedance 2.5 HD (from draft)](nodes/processing-video/video-upscale.md#seedance-25-hd-from-draft) for the rule and worked examples) — and its input is the clips' seconds, priced as a finalize is priced. The response is `{ "data": { "credits": …, "minimum": false } }`.

Send `{}` (no draft) for the lowest price any draft can finalize for, returned with `minimum: true` — the editor's "from N". That is **1568**<!-- credits: seedance-2-5-hd:4s-ref@1.5 -->: the shortest reference clip Seedance 2.5 accepts (2 s) with the shortest draft (4 s), priced as 2 + 4 seconds. See [Seedance 2.5 HD (from draft)](nodes/processing-video/video-upscale.md#seedance-25-hd-from-draft) for the formula.

### Seedance reference-video estimates

`POST /v1/credits/seedance-ref-estimate` returns the credits a Seedance 2, Kling 4.0, Wan 3.0 or HappyWan generation with reference video(s) reserves (`seedance-2`, `seedance-2-fast`, `seedance-2-mini`, `seedance-2-5`, `kling-4`, `kling-4-flash`, `wan-3`, `wan-3-prime`, `happywan`, `happywan-prime`) — Generate Video with reference videos wired, or Video to Video's Seedance 2.5 Edit lane, whose source clip is reference video 1. Such a run is billed for the reference clips' seconds plus the output seconds (on `kling-4` and `kling-4-flash`, the output plus the longer of the output and the clips; on `wan-3` and `wan-3-prime`, the ladder row of the output plus the clips rounded up to a whole second, at most 30; on `happywan` and `happywan-prime`, the output's row plus a row of the clips' seconds rounded up, at most 45), so the price depends on the clips' real lengths: the server measures them and prices them exactly as the run's reservation does. It also prices `magi-2` with reference video(s), though a MAGI-2 run is priced per second of output video on either route and its reference videos do not change the price: the answer is the price of its output length. It reads prices without creating a job or reserving credits. Cloud only; requires authentication; rate-limited to 60 requests a minute.

```json
{"provider":"seedance-2-5","resolution":"720p","duration":8,"referenceVideoUrls":["https://…/clip.mp4"]}
```

| Field | Type | Meaning |
|---|---|---|
| `provider` | string | A Seedance 2 model, `kling-4`, `kling-4-flash`, `gemini-omni-flash-1-2` or `magi-2`. Any other model is a `400 validation_error` whose message names the models this estimate prices. |
| `resolution` | string? | As the run sends it; omitted = the model's default. |
| `duration` | number? | Output seconds; `-1` = Auto, priced as the run reserves it: the longest clip's length rounded up to a whole second plus one second (never above the model's longest clip), or the model's longest clip while a clip is unmeasured or unknown, or when `referenceTaskType` is `reference`. Omitted = the model's default. |
| `draft` | boolean? | Seedance 2.5 Draft: priced at 480p. |
| `referenceTaskType` | string? | Seedance 2.5: the [reference task type](#seedance-25-reference-task-type) the run will send — `auto` (the default), `reference`, `edit` or `extend` — decided as the run decides it. `reference` with an Auto `duration` is priced at the model's longest output; `edit` and `extend` at the length they run at: an `edit` whose clips are all 4–30 s runs at Auto, and an `extend` at Auto runs at the model's default length. HappyWan and Prime take `edit` for ONE clip (2–45 s), priced as their edit is held; with two or more clips (counting `unknownReferenceVideos`) the estimate refuses it as the run and `POST /v1/quote` do (`400 too_many_references`). A clip not produced yet counts as the model's longest clip. A draft is quoted as the same request at 480p without `draft`. Ignored by other models; an unknown value is ignored, not refused. |
| `referenceVideoUrls` | string[] | The reference clips the run will send, in order. |
| `unknownReferenceVideos` | number? | Wired clips whose file does not exist yet (their upstream node has not produced them). |

The response is `{ "data": { "credits": …, "min": …, "exact": true } }`. With every clip named, `credits` is exactly what the run reserves — the same measurement, the same billable seconds (see [Generate Video → Reference videos bill input + output duration](nodes/ai-video/generate-video.md)), the same rounding — and `min` equals it. A clip that cannot be measured counts as the model's longest accepted clip, as the run counts it. With `unknownReferenceVideos`, `exact` is `false`: `credits` prices each unknown clip at the longest clip the model accepts (never below what the run can reserve), and `min` is the least the run can reserve, whatever length the unknown clips turn out to be (with a `referenceTaskType`, a longer clip can make a cheaper run, and `min` accounts for it). Both figures are reservations: a run whose length the model decides (Duration Auto, an `edit`, or `reference` with an Auto `duration`) is charged what it makes, which can be below `min`. A clip the run would refuse is refused here with the run's own `400 video_too_long`, and nothing is charged.

### Run quotes

`POST /v1/quote` returns what a node run will reserve, before you start it. Send the node type and **exactly the body you would send to its run route**: the server prices it with the run route's own code — the same body validation, the same reference-clip measurement, the same credit id and the same arithmetic — so the quote is what the run reserves. Nothing is started and nothing is charged. Cloud only; requires authentication; rate-limited to 30 requests a minute. SDK: `client.nodes.quote(type, params)`.

Quotable today: `text-to-video`, `generate-video`, `video-to-video`, `extend-video` (including its source clip and the requested extension), `video-upscale` (including a Seedance 2.5 draft's 1080p finalize, priced from the draft and the clips it was made with), `edit-image` (every edit model), `ai-avatar` (the duration bucket of the audio it measures, as the run measures it, or of the script's estimated length in text mode; audio it cannot read is the run's own `400`), `cinematic-avatar` (its exact resolution and duration; Auto at the 15-second ceiling), `switchx` (the frame-block tier of the clip's frames, measured as the run measures them; the 240-frame tier when they cannot be read), `lip-sync` (a model priced by its audio's length is quoted on the audio it measures, as the run measures it — `ltx-2.5-fast` on its voice's length rounded up to a whole second; LatentSync's `reserve` is the most the run can cost, marked `settles_to_actual`: it is charged what its run used, never more), `split-into-layers`, `long-image` (the price of its mode, page length, size and the pictures it sends; a run is charged what it holds) and, on Nodaro Cloud, `edit-video-pro` (the most the span can cost, marked `settles_to_actual`; a span the run refuses, under 4 seconds, over the maximum or past the end of the video, is refused by the quote too). Any other type is a `400 quote_unsupported` that lists the types this server can quote. A refusal a route gives under a code of its own (Relight & Switch's `MISSING_STYLE_INPUT` and `MISSING_ALPHA`) is the quote's too, under that code. On `video-to-video`, a Video Remake engine as the `provider` (`nodaro-prism`, `nodaro-pulse`) is quoted as Video Remake quotes it (`reserve` its hold, `expected` its expected charge, a `quote_only_provider` warning: the run route answers that quote too and starts nothing; and, when the quote carries `motionRoute`, a `motion_route` warning saying why the price is higher; see [Video Remake's engines as providers](nodes/ai-video/video-to-video.md#video-remakes-engines-as-providers-api)). A Seedance edit on `video-to-video` is priced with every reference clip it is sent (`videoUrl` plus `referenceVideoUrls`); see [Video to Video → Seedance 2.5 Edit](nodes/ai-video/video-to-video.md#seedance-25-edit) for the reference lists and their numbering.

```json
{"type":"text-to-video","params":{"prompt":"edit {video:1} as follows:
make it black and white","provider":"seedance-2-5","duration":-1,"aspectRatio":"adaptive","referenceVideoUrls":["https://…/clip.mp4"]}}
```

The response is `{ "data": { identifier, reserve, expected?, adjustments, warnings } }`:

| Field | Meaning |
|---|---|
| `identifier` | The credit id the run is charged under. |
| `reserve` | Credits the run holds when it starts. |
| `expected` | Credits the run should actually cost, when that can be worked out from the measured inputs. A Seedance reference-video run is reserved at its worst case (input seconds plus the longer of the requested length and the longest clip, since Seedance can treat the run as an edit; for an Auto-duration run with every clip measured, input seconds plus the longest clip's length rounded up to a whole second plus one second, unless it declares `referenceTaskType: "reference"`, which is reserved at the model's longest output); `expected` is input plus the length it will most likely render — the source clip's length (`{video:1}`, the first clip) for an Auto-duration run, the requested seconds otherwise. A HappyWan edit, whose length follows its clip, prices its output and its clip on their own rows: `expected` is the charge of a result as long as the clip, its seconds rounded up as the run's charge rounds them (an overhang under a quarter second ignored), plus the clip's seconds rounded up. `expected` is priced from the same prices as `reserve`. Never above `reserve`. |
| `adjustments` | `{ code, message, credits? }` — why the price is what it is: `ref_video_length` (priced by the clips' lengths), `extra_reference_images` (MiniMax Hailuo 3 images past the first 5), `auto_duration`, `loop_trim_addon` / `voiced_audio_addon` (with their credits), `params_adjusted` (a resolution or ratio snapped to one the model offers), `output_size` (an image upscale priced by the size of the picture it makes), `max_images` (Split into Layers: priced as the most images the run can return). |
| `warnings` | `{ code, message }` — `settles_to_actual` (`reserve` is the most the run can cost: it is charged for what it delivers and the rest of `reserve` is refunded), `ref_video_unmeasured` (a clip could not be measured and is priced as the longest the model accepts), `image_size_unmeasured` (a picture's size could not be read before the run). |

Without a `settles_to_actual` warning, `reserve` is what the run is charged when it completes. An invalid body gets the run route's own `400`, a clip the run would refuse gets its `400 video_too_long`, a model this deployment does not offer gets the run's `403 model_not_available`, and a node it does not offer you gets the run's `403 node_not_available`. A video request this deployment cannot run on the chosen model right now (for example a draft that is also an edit) gets the run's `422 route_cannot_take_request`, with a `reason` and a sentence that says why, or `503 route_cannot_take_request` when the model cannot run at all right now (see [Error envelope](#8-error-envelope)). A clip stored on Nodaro (an upload or a generated result) is remembered for 15 minutes once measured, so quoting and then running the same body measures it once. A quote checks the body and the price, not your balance or plan: the run can still answer `402`, and a few checks only the run makes (for example a model that needs a start frame) can still refuse a body that was quoted.

**Nodaro Image Upscale** (`edit-image` with `provider: "nodaro-image-upscale"`) is priced by the size of the picture it makes, so its quote reads the picture you send — checked (this deployment's upload checks included) and measured exactly as the run does it, with nothing stored — and answers that size's exact price. A link to another site follows this deployment's link-import setting (`403 link_imports_disabled` when it is off), and a picture the run would refuse (too large, unreadable) gets the run's own `400`. A quote gives an outside picture 15 seconds to arrive: past that it answers `503 input_timed_out` (try again, or upload the picture). Where this deployment does not offer the model, the quote gets the run's `403 model_not_available`, before the picture is read.

```json
{"type":"edit-image","params":{"provider":"nodaro-image-upscale","imageUrl":"https://…/photo-1024x1024.png","upscaleFactor":"2"}}
```

answers

```text
{"data":{"identifier":"nodaro-image-upscale:2K","reserve":<credits>,"adjustments":[{"code":"output_size","message":"Priced by the output's size: 2,048 × 2,048 (4,194,304 pixels)."}],"warnings":[]}}
```

with `reserve` 5<!-- credits: nodaro-image-upscale:2K --> credits, what the run is charged (no `settles_to_actual` warning). The same picture at `"upscaleFactor":"4"` is `nodaro-image-upscale:4K` at 11<!-- credits: nodaro-image-upscale:4K --> credits, and at `"8"` `nodaro-image-upscale:8K` at 33<!-- credits: nodaro-image-upscale:8K --> credits. A picture whose size cannot be read is quoted at the hold, 33<!-- credits: nodaro-image-upscale --> credits, with the warnings `image_size_unmeasured` and `settles_to_actual`: the run is then charged the step of the picture it delivers. The other edit models are quoted at their own price: the background removal and prompt-edit models at their flat price, and the upscaler priced by its factor at the factor's price, or more for a very large output (an `output_size` adjustment says so; `image_size_unmeasured` when its size could not be read before the run).

**Split into Layers** is quoted at its hold: the most images the run can return (`maxLayers` + 1, the base included) at the size's price. That is the most the run can cost — it is charged only for the images it returns — so the quote carries the warning `settles_to_actual` and a `max_images` adjustment that says how many images it holds.

```json
{"type":"split-into-layers","params":{"imageUrl":"https://…/poster.png","maxLayers":5,"size":"1K"}}
```

answers

```text
{"data":{"identifier":"split-into-layers:1k:6","reserve":<credits>,"adjustments":[{"code":"max_images","message":"Priced as the most images the run can return: 6 (5 layers and the base), at the price 1K and 1.5K share."}],"warnings":[{"code":"settles_to_actual","message":"This is the most the run can cost: it is charged only for the images it returns, and the difference is refunded when it finishes."}]}}
```

with `reserve` 64<!-- credits: split-into-layers:1k:6 --> credits; a run that returns 3 layers is charged 44<!-- credits: split-into-layers:1k:4 --> and the rest is refunded. With no `maxLayers` the hold is 104<!-- credits: split-into-layers:1k:10 --> credits at 1K, and 179<!-- credits: split-into-layers:2k:10 --> credits at 2K or `auto`. With `"provider": "nano-banana-3"` the hold is 10 images at its `resolution` (`identifier` `nano-banana-3-layers:<resolution>:x10`, 220<!-- credits: nano-banana-3-layers:1K:x10 --> credits at 1K): Nano Banana 3 decides how many layers it returns, and a run is charged per image returned, never more than the hold.

## 13a. Favorites and ratings

Two marks you keep on your generations, readable on every job and usable as
list filters:

- **Favorites** — a bookmark on a job: one of your own (any status), or anyone's
  public completed one in the gallery. `POST /v1/gallery/favorite` toggles one.
- **Ratings** — your verdict on one of your own jobs, `good` or `bad`.
  `PUT /v1/jobs/:id/rating` sets or clears it.

`GET /v1/jobs` and `GET /v1/jobs/:id` carry both on every job: `favorited`
(`true` / `false`) and `rating` (`"good"`, `"bad"` or `null`) — the job owner's
own marks. If the server cannot read them for a moment, the jobs still answer
and the two fields are left out: treat a missing field as unknown, never as
`false` (a toggle on an unknown favorite could remove it). `GET /v1/jobs`
filters on them with `favorited=true|false` and `rating=good|bad|rated|unrated`
(see the table in [§13](#13-job-batch-polling)).

| Method | Path | Query / Body | Purpose |
|---|---|---|---|
| `PUT` | `/v1/jobs/:id/rating` | body `{ rating: "good" \| "bad" \| null }` | Rate one of your jobs, or clear its rating with `null` (`rating` is required, so clearing is explicit). One rating per job, its owner's: anyone else's job — an admin's request included — is `404 not_found`. A rating other than `good`, `bad` or `null` is `400 validation_error`. Returns `{ data: { jobId, rating } }`. |
| `PATCH` | `/v1/jobs/:id` | body `{ title?: string \| null, cover?: { assetId } \| { url } \| null }` (at least one) | Name one of your jobs — "Wedding toast, final" on a picture, a clip, a track or a speech take — or clear its name with `null` (or `""`); and/or set its cover picture, or clear it with `null`. The name: trimmed; one line of plain text, 1–120 characters, any language. The cover: one of your own images on this platform, a file you uploaded or generated — `{ "assetId": … }` (a library asset) or `{ "url": … }` (its address on this platform's storage, at most 2048 characters); any other address, or a file you did not make, is refused; a PNG, JPEG, WebP or GIF of at most 10 MB, 64–8192 pixels on each side, whose pixels decode. The job keeps its own copy; it is deleted with the job, and a cover whose original falls under a content restriction is no longer shown. `400 validation_error` for anything outside these rules. Two changes to one job's cover at the same moment: one lands, the other is `409 conflict` and writes nothing (read the job and send again). A request that sends `cover` is limited to 20 a minute per account (`429 rate_limit_exceeded` with a `Retry-After` header), beside the route's own limit; MCP `update_job` counts against the same limit. The owner only: anyone else's job — an admin's request included — is `404 not_found`. Free; any job type and status, the Trash included; nothing else about the job changes (no reordering of results). The name reads back as `title` wherever the job is returned: `GET /v1/jobs/:id`, `GET /v1/jobs`, a session's items, `GET /v1/trash`, the gallery's cards (public, beside the prompt) and the library's rows (`title` = the name of the job that made the file; not its `filename`). The picture reads back as `coverUrl` on the same job reads, a session's items, the Trash, the library's rows and a share: your cover, else the art the provider made with the result (a Suno song's), else `null` — one name for every kind of result; clearing your cover brings the provider's art back. Returns `{ data: { jobId, title?, coverUrl? } }`, each field it was sent. OAuth apps need `assets:write`. |
| `POST` | `/v1/gallery/favorite` | body `{ jobId }` | Favorite a job, or un-favorite it when it already is. Returns `{ favorited: boolean }` — the job's state after the toggle. Another person's private job is `404 not_found` (nothing is stored); removing a favorite always works. |
| `GET` | `/v1/gallery/favorites` | none | Your favorited job ids, newest first: `{ data: string[] }`. |
| `GET` | `/v1/gallery` | `type` (`image` \| `video` \| `audio`), `userId`, `favoritesOnly=true`, `limit` (1–50, default 20), `cursor` | The public gallery, newest completed first: `{ data: GalleryItem[], nextCursor, totalCount? }` (`totalCount` on the first page only; pass `nextCursor` back as `cursor`). No token needed. With `userId`, only that person's work — your own id lists your private items too, anyone else's their public ones. `favoritesOnly=true` narrows **your own** items (your `userId`, with your token) to the ones you favorited; asked for anyone else's favorites it is refused — `401` without a token, `403` with another person's `userId` or none. Each item is `{ id, type, jobName, outputUrl, thumbnailUrl, createdAt, prompt, model, title?, preview? }` (`id` is the job id; `title` is the owner's own name for it — `PATCH /v1/jobs/:id` — `null` until named, public beside the prompt and judged by the same word lists) — never whose it is. |

OAuth app tokens need `assets:write` for the two writes, and `assets:read` or
`jobs:read` to list your favorites (no-op for user / API-key auth); the job
reads stay `jobs:read`. A deployment that hides the gallery serves none of the
`/v1/gallery` routes (they answer `404`). A deployment that does not allow
public work (`outputs.allowPublic: false`, see
[Deployment](./deployment.md)) answers every `GET /v1/gallery` view but your
own with an empty page, `{ data: [], nextCursor: null, totalCount: 0 }`: your
own `userId` with your token still lists your work. There, `POST /v1/gallery/favorite`
adds only your own jobs (anyone else's is `404 not_found`; removing a favorite
always works), and `POST /v1/gallery/report` answers every item
`404 not_found`. On a server whose database does not
have ratings yet, the rating write and a `rating=` filter answer
`503 not_available`, and every job reads `rating: null`.

```bash
# Rate a job good and favorite it, then list your good favorites that completed
curl -s -X PUT "https://app.nodaro.ai/v1/jobs/$JOB/rating" \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rating": "good"}' | jq .
curl -s -X POST "https://app.nodaro.ai/v1/gallery/favorite" \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"jobId\": \"$JOB\"}" | jq .
curl -s "https://app.nodaro.ai/v1/jobs?rating=good&favorited=true&status=completed" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq '.data[] | {id, favorited, rating}'
```

### Favorites for everything you keep

Each kind of favorite is starred where it lives — a generation with
`POST /v1/gallery/favorite`, a library file (an upload too) with
`POST /v1/library/:id/favorite`, a voice with `PUT /v1/voices/favorites/:voiceId`,
a node preset with `POST /v1/node-presets/favorites`, a picker option with the
routes below — and one read lists them all.

| Method | Path | Query | Purpose |
|---|---|---|---|
| `GET` | `/v1/favorites` | `kinds` (comma-separated: `job`, `asset`, `voice`, `preset`, `catalog`; default all), `limit` (1–100, default 50), `cursor` | Every favorite you keep, newest first (by when it was starred), with one cursor: `{ data: FavoriteItem[], nextCursor }` — pass `nextCursor` back as `cursor`. |
| `GET` | `/v1/favorites/catalog` | `catalog` (optional) | Your favorite picker options, newest first: `{ data: [{ catalog, optionId, label, createdAt }] }`. |
| `PUT` | `/v1/favorites/catalog/:catalog/:optionId` | none | Star a picker option. Idempotent. Returns `{ data: { catalog, optionId, label, favorited: true, createdAt } }` with the stored spelling. |
| `DELETE` | `/v1/favorites/catalog/:catalog/:optionId` | none | Unstar it. Idempotent: removing one that is not starred succeeds. Returns `{ data: { catalog, optionId, favorited: false } }`. |

A `FavoriteItem` is `{ kind, id, favoritedAt }` plus the one detail its kind
names, enough to show it with no second call:

| `kind` | `id` | Detail |
|---|---|---|
| `job` | the job id | `job: { id, type, status, mediaType, url, thumbnailUrl, createdAt }` — a generation: yours, or a public one. One in the Trash, or one you may no longer see, is left out. |
| `asset` | the asset id | `asset: { id, type, filename, url, thumbnailUrl, createdAt }` — an upload, or a library file whose job was in the Trash when you starred it. Any other library file a job made lists as its `job`. |
| `voice` | the voice id | `voice: { voiceId, voiceType, name, previewUrl }`, as it was starred. |
| `preset` | the preset id | `preset: { nodeType, presetId }` — a factory preset or one of yours. |
| `catalog` | `<catalog>/<optionId>` | `catalog: { catalog, optionId, label }` — `label` is `null` when the catalog no longer has the option. |

A page may hold fewer than `limit` items — even none — while `nextCursor` is
set (an item left out above); keep paging until it is `null`, never on
`data.length`. The combined list is not counted (there is no `totalCount`).

**Picker options.** `catalog` is a catalog's own id: every picker catalog
`GET /v1/picker-catalogs` serves, by its `catalogId` — `style`, `color-look`,
`mood`, `camera-motions`, `lens`, `framing`, `person`, `music-genre`,
`music-mood`, `instrumentation`, `voice-character`, `voice-delivery` and the
rest (a catalog's node type is accepted too, `camera-motion` →
`camera-motions`, and stored as the `catalogId`) — plus two catalogs served
elsewhere: `shot-shapes` (the shot-sequence blueprints) and `style-presets`
(the Style Gallery looks). `optionId` is the option's `id`; an option of one
field of a multi-field catalog (every option of Person, Framing, the music
pickers; a transition's duration) is `<field>:<id>`, e.g. `genre:jazz` — a bare
id that names exactly one option is accepted and answered in that form. Both
are checked against the catalogs this server serves (its catalog packs
included): an unknown catalog or option is `400 validation_error`. At most
1000 favorite options, held even for stars sent at the same moment; past that
a star is `409 limit_reached` (starring one you already have still succeeds).

Owner-only: every read and write is yours, `401` without a token. The two
reads allow 120 requests a minute, the writes 60. OAuth apps:
the writes need `assets:write`; `GET /v1/favorites/catalog` needs
`assets:read`; `GET /v1/favorites` reads the kinds the app's grant reads
through each kind's own route — `assets:read` for jobs, uploads, voices and
picker options (jobs also with `jobs:read`), `presets:read` for presets.
Without `kinds` an app gets the kinds it may read; naming one it may not is
`403 insufficient_scope`. On a server whose database does not have upload and
picker-option favorites yet, `GET /v1/favorites` lists the other kinds, the
catalog list is empty, and the catalog writes answer `503 not_available`.

SDK: `client.favorites.list({ kinds, limit, cursor })`,
`client.favorites.listCatalog(catalog?)`, `client.favorites.addCatalog(catalog, optionId)`,
`client.favorites.removeCatalog(catalog, optionId)`. MCP: `list_favorites` with
`kinds`, `favorite_asset` (a `job_id` or an `asset_id`), `favorite_catalog_option`.

```bash
# Star a music genre and a camera move, then list every favorite option and media favorite
curl -s -X PUT "https://app.nodaro.ai/v1/favorites/catalog/music-genre/genre:jazz" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq .
curl -s -X PUT "https://app.nodaro.ai/v1/favorites/catalog/camera-motions/$MOVE_ID" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq .
curl -s "https://app.nodaro.ai/v1/favorites?kinds=job,asset,catalog" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq '.data[] | {kind, id}'
```

### Recording an image edited in the browser

An image edited in your own app (cropped, annotated, filtered) is an upload,
not a job, so on its own it cannot be rated, favorited, filed in a session or
handed to a tool that takes a job id. Record it as one:

1. Store the edited image with `POST /v1/upload` and keep its `assetId`.
2. Optionally store the editor's design state with `POST /v1/upload-json`
   (any JSON body, up to 25 MB; returns `{ url }`), so the edit can be reopened.
3. `POST /v1/jobs/from-upload`.

| Method | Path | Body | Purpose |
|---|---|---|---|
| `POST` | `/v1/jobs/from-upload` | `{ assetId, sourceJobId?, sourceImageUrl?, sourceAssetId?, editStateUrl?, sessionId? }` | Records the upload as an `image-edit` job, completed at once. Returns `{ data: Job }`: `201` when it records it, `200` when this `assetId` was recorded before (the same job). |

- **Free and private.** Recording the job charges nothing (the file's storage
  was counted when you uploaded it), and the job is never public: it lists in your own job history,
  gallery and library views, never in the public gallery.
- **What it holds.** `output_data.imageUrl` is the upload, with `thumbnailUrl`
  and its `width` / `height`. `input_data` carries `type: "image-edit"`, the
  `assetId`, and the source: `sourceJobId` or `sourceAssetId`, plus
  `sourceImageUrl` — the source's image, read by the server (for a job that
  made several images, send the one you edited as `sourceImageUrl`; it must
  be one of them). An edit of a character, object, creature or location image
  keeps that link, so it lists with the entity and the main-image approvals
  accept it for that entity only. `GET /v1/jobs?type=image-edit` lists them.
- **One upload, one job.** Sending the same `assetId` again answers the same
  job, so a retry or a double click never makes two. A retry also finishes a
  job an earlier attempt left unfinished, so a `2xx` always carries a
  completed job. The job keeps the source, design state and session of the
  request that created it: a retry's own are not applied. To show it in a
  second session, add it there with `POST /v1/sessions/:id/items`.
- **Refusals.** `404 not_found` when the asset, the source or the session is
  not yours. `400 validation_error` when the asset is not an image, is not a
  file you stored, the source job has no finished image, `sourceImageUrl` is
  not one of its images, both sources are sent, or `editStateUrl` is not a url
  `POST /v1/upload-json` returned. `409 conflict` when you already used
  `image-edit:<assetId>` as the `Idempotency-Key` of another request.
  `422 job_blocked` when a job policy of this deployment refuses the image,
  on every retry.
- **Deleting.** Deleting the job leaves the uploaded file in your uploads.
  Deleting the upload from your library keeps the file while this job still
  shows it.

OAuth app tokens need `assets:write` (no-op for user / API-key auth).

```bash
# Record an edited image next to the job it was made from, in a session
curl -s -X POST "https://app.nodaro.ai/v1/jobs/from-upload" \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"assetId\": \"$ASSET\", \"sourceJobId\": \"$JOB\", \"sessionId\": \"$SESSION\"}" | jq '.data | {id, status, output_data}'
```

## 13b. Generate Video Pro run control (Cloud; self-host via the nodaro.ai connection)

The segmented long-video engine ([Generate Video Pro](./nodes/ai-video/generate-video-pro.md)) generates one segment at a time and checkpoints between segments, so a run can be stopped gracefully and continued later:

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/generate-video-pro/:jobId/stop` | Graceful stop of a **processing** run: the active segment may finish, subsequent segments stay unstarted, and the job delivers the completed portion. The unused reservation is released. Responds `{ jobId, stopping: true }`; keep polling the job — it completes with `output_data.pro.stopped = true` and `stoppedAtSegment`. A **pending** job is cancelled with a full refund instead (the generic cancel response is forwarded). |
| `POST` | `/v1/generate-video-pro/continue` | Body `{ fromJobId, fromSegment? }`. Starts a **new job** that reuses the parent run's plan and delivered segments below `fromSegment` (1-based; default = first not-yet-delivered) and regenerates from there, billed only for the regenerated segments plus the flat pro fee. The parent must be terminal (stopped / failed with ≥1 delivered segment / completed — an explicit `fromSegment` on a completed run re-rolls its tail). Responds `{ jobId, continuedFromJobId, fromSegment, segmentCount }`. Honors the `Idempotency-Key` header. |

Both enforce ownership (404 on a foreign job) and 400 on non-pro jobs. Pricing details and worked examples: the node page's [Stopping and continuing a run](./nodes/ai-video/generate-video-pro.md#stopping-and-continuing-a-run).

## 13c. Recast (Cloud edition)

`POST /v1/recast` (regenerate an analyzed source video with your own cast — the engine behind [recast.nodaro.ai](https://recast.nodaro.ai)) **requires `workflowId`**: the uuid of an existing workflow you own, which the recast run attaches to. Omitting it is a `400 workflow_id_required`; an unknown or foreign id is a `404 workflow_not_found`.

The full run lane (all Cloud-only; SDK: `client.recast`, MCP: the
`start_recast` / `get_recast_status` / `resolve_recast_gate` verbs):

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/recast/estimate` | Quote the run in credits (`{ totalCredits, breakdown }`) before buying. Free. Body mirrors create: `analysisJobId`, `fidelity`, `resolution`, `segmentSec`, `renderMethod`, `interactive?`, `provider?`. |
| `POST` | `/v1/recast` | Create the run — **buys the plan**. Returns `{ recastId }`. |
| `GET` | `/v1/recast/:id` | Poll the run: `{ status, interactive?, capabilities?, audio? }` — `interactive.next` names the pending step or gate on interactive runs. A server with revisioned audio returns `capabilities.audioLayers: 1`. |
| `POST` | `/v1/recast/:id/start` | Start rendering a `planned` run (idempotent; the plan's quote covered it). Returns `{ gvpJobId? }`. |
| `POST` | `/v1/recast/:id/select` | Answer a pending pick — body `{ gate: "cast" \| "sheet" \| "anchors" \| "music", picks? / anchorPicks? / musicPick?, segment? / section?, finishAuto? }`. The pick itself is free. |
| `POST` | `/v1/recast/:id/estimate-rescore` | Quote a revisioned Music replacement and/or complete desired mix. Free; returns `{ credits, audioRevision, noOp }`. |
| `POST` | `/v1/recast/:id/rescore` | Apply the quoted audio operation. V2 returns `{ recastId, jobId }`, or `{ recastId, noOp: true, audioRevision }` without creating a job. |

Interactive runs are **server-driven**: a platform cron advances every
non-gate step, so a client only polls `GET /v1/recast/:id` and answers
gates via `/select`. Gates only open for gate kinds the run's create
declared in `clientCapabilities` (e.g. `"clientCapabilities":
["sheet-gate"]`) — a client that doesn't declare a capability never sees
that gate; the platform decides it automatically instead. Pass
`finishAuto: true` on `/select` to hand this and every remaining gate to
the automatic critic.

### Revisioned audio layers

Only enable an audio-layer UI when status includes
`capabilities.audioLayers: 1` and the selected completed take has an `audio`
manifest. The manifest is server-authored:

```ts
interface RecastAudioManifestV1 {
  version: 1
  revision: string
  mode: "bed" | "replace"
  present: { music?: true; video?: true }
  layers: { music?: { url: string }; video?: { url: string } }
  bakedEffectiveGain: { music?: number; video?: number }
  pendingRescore?: {
    jobId: string
    requestId: string
    state: "pending" | "running"
    expectedAudioRevision: string
    requestedEffectiveGain: { music?: number; video?: number }
  }
}
```

`present` is the logical layer set; `layers` is only the subset with a
browser-ready audio derivative. Do not infer that a missing derivative is absent
from the downloadable video. `bakedEffectiveGain` is the effective integer
percentage already rendered into the current result. The only generated video
URL exposed to clients remains `resultUrl`; private remux bases are not part of
this contract.

Quote and Apply use the same prospective operation:

```json
{
  "expectedAudioRevision": "server-revision",
  "sections": [{ "index": 0, "brief": "Sparse analogue pulse" }],
  "mix": {
    "music": { "gain": 60, "muted": false },
    "video": { "gain": 85, "muted": false }
  }
}
```

Send at most one Music replacement: either `audioUrl`, or one or more
`sections`. A mix-only request is also valid. Gains are finite linear
percentages; the server rounds and clamps them to 0–200, and a muted lane has an
effective gain of zero. Address only lanes in `present` (or Music introduced by
this request); replace-mode takes do not have a Video lane. The resolved
operation cannot leave every layer silent.

For Apply, add a UUID `requestId` and send the same
`expectedAudioRevision`. Keep that UUID stable only while retrying the identical
transport request. A successful no-op reserves no credits and creates no job.
Otherwise poll status: `audio.pendingRescore` survives reloads and disappears
when the new revision is published or the operation fails. Refresh status before
another operation.

Expected validation failures are `400` (`validation_error`,
`duplicate_section`, `unknown_section`, `all_audio_silent`). State conflicts are
`409` (`audio_layers_unavailable`, `audio_layer_unavailable`,
`audio_preview_unavailable`, `rescore_sections_unavailable`,
`legacy_mix_mismatch`, `stale_audio_revision`, `rescore_in_progress`,
`idempotency_conflict`).
`audio_preview_unavailable` means the layer is logically present but its
browser/ffmpeg-ready derivative is not available for an honest custom mix. A
stale-revision or in-progress response includes the current revision or live job
when available. Quoting never reserves credits and still returns the final
price when the current balance is insufficient; the paid route can return the
normal `402 insufficient_credits` response.

Revisioned replacement requests should normally send the complete desired
`mix`, even when its gains equal the current bake. Omitting `mix` is accepted only
when the resolved output exactly matches the fixed legacy recipe: Music 35 +
Video 100 in bed mode, or Music 100 in replace mode. Any other baked state returns
`409 legacy_mix_mismatch` instead of publishing gains that do not match the file.

Compatibility: a request with no `requestId`, `expectedAudioRevision`, or `mix`
and exactly one of `audioUrl` / `sections` uses the legacy rescore behavior. New
clients should use the revisioned contract above.

## 13d. Authored script import (Cloud edition)

Turn an LLM-authored screenplay JSON into a recast — **no source video**. All three endpoints are **free**.

- `POST /v1/video-analysis/import/validate` — body `{ "script": { … } }`. Returns
  `{ valid, errors: [{ path, message, hint? }], warnings: [] }`. The errors are written for an
  LLM repair loop: fix each `path` using its `hint` and repeat until `valid: true`.
- `POST /v1/video-analysis/import` — body `{ "script": { … }, "rightsAttested": true }`.
  Stores the validated document as a **completed analysis job**; returns
  `{ jobId, created, warnings, json }`, where `json` is the document **with the server-derived
  fields** (`sceneNumber`, `slotRefs`, `visualResolved`) — always use it, never your input, as
  the document of record. Re-importing an identical script returns the same `jobId`
  (`created: false`). `rightsAttested: true` is required (403 `rights_attestation_required`
  otherwise): authored recasts render **Faithful — exactly as written**, so the assertion that
  the script is your own work is the gate.
- `GET /v1/video-analysis/authoring-skill` — the generated authoring guide (markdown): the
  field contract, enum vocabularies, bounds, audio rules, and a validated worked example.
  Hand it to the LLM that writes your script.

**The document.** `meta` (`durationSec`, `width`, `height`, `aspectRatio` of `"16:9"` or
`"9:16"` — width/height must agree — and a required `title`, which names the project),
optional `look`, `slots[]` (`role`: `person` | `object` | `background`), and `scenes[]`
(contiguous from 0, each ≤ 8s, total from 4s up to the platform run cap; over-cap documents
are rejected, never truncated). Do **not** write `sceneNumber`/`slotRefs`/`visualResolved` —
the server derives them and ignores supplied values, which is also why pasting a full
exported analysis (the editor's "Copy JSON") works as-is.

The returned `jobId` is a standard analysis job: create a recast from it per §13c with
`analysisJobId` + `fidelity: "faithful"` + `rightsAttested: true`.

## 13e. UGC video nodes (Nodaro Cloud only)

The six UGC video nodes ([UGC Creator](./nodes/ai-video/ugc-creator.md),
[UGC Script](./nodes/ai-video/ugc-script.md), [UGC Clips](./nodes/ai-video/ugc-clips.md),
[UGC Clip](./nodes/ai-video/ugc-clip.md), [UGC Finish](./nodes/ai-video/ugc-finish-clips.md),
[UGC Cards](./nodes/ai-video/ugc-cards.md)) call
these routes when they run, in the editor and in a workflow or app run alike. They are served
on Nodaro Cloud only; elsewhere every UGC node fails before anything is reserved, with "UGC
videos are a Nodaro Cloud feature and are not served on this deployment." Their request and
answer shapes are the nodes' own business and may change between versions: to make a UGC
video through the API, run a workflow or an app that holds the nodes. Every route needs an
authenticated caller.

| Route | What the node uses it for | Answers |
|---|---|---|
| `POST /v1/ugc/creator` | UGC Creator: what to draw for an AI creator (its image jobs and the checks on them), or the check for a photo. An API run draws one creator and never waits for a pick. | JSON |
| `GET /v1/ugc/categories` | The product categories UGC Creator offers; also UGC Cards' first call, free, so nothing is paid where the routes are not served. | JSON |
| `POST /v1/ugc/script` | UGC Script: writes the script. | a job id |
| `POST /v1/ugc/clips` | UGC Clips: with `surface: "canvas"` (and the node's `voiceId`), the answer carries one clip per take, the script with its clips marked, and the transcript. | JSON |
| `POST /v1/ugc/clip` | UGC Clip: renders one clip. In the editor, a clip whose content has not changed hands back its earlier job. A published app's run never hands back a clip another app run made; its [Retry](#retry-of-a-failed-app-run) is the same run going on, so it hands back the clips that run finished. | a job id |
| `POST /v1/ugc/cards` | UGC Cards: with `surface: "canvas"`, the screenshot cards, the captions and the Notes, from the word timings and the clips' notes. | JSON |
| `POST /v1/ugc/quote` | What a UGC video costs (below). Free: nothing is reserved. | JSON |

**`POST /v1/ugc/quote`** (30 calls a minute) has two forms:

- **Tickets** — `{ "tickets": [ … ], "hasCards": true }`: the clips UGC Clips handed on (1 to
  11), priced as UGC Clip and the steps after it will be. This is the figure UGC Clips shows.
  `finishes` (optional, `true`): the clips go through UGC Finish's job (a Hebrew video, whose UGC
  Clips answer hands UGC Finish a finish call); the quote then has a "Finish the clips" line
  (key `finish`), charged once, at the price that job is charged. The join line (key `join`) is
  priced as the UGC template's Join clips node is quoted: its settings, and each clip at its
  ticket's length plus 0.15 seconds, less the 0.15-second grace every Combine Videos
  clip gets. A run measures each finished clip and charges the join that length (less the same
  grace); a finished clip is at most its ticket's length and about a frame, so the join line is
  never below what the run charges for it.
  `reusedClips` (optional): the clips the run expects handed back from an earlier render, each as
  `{ "clip": <its place in tickets, from 1>, "jobId": "<the UGC Clip job of its take>", "nonce": <the
  Re-render count the run sends> }`. The server checks every one: a clip is handed back only when
  its job is the caller's own finished UGC Clip job, made from exactly that ticket at that count with
  no run key (an editor run, or a run that is not an app run's), and an earlier attempt of the same
  clip would not be admitted again first. Each clip that holds is a clip line at 0 credits marked
  `"reused": true`, counted in neither `expected` nor `ceiling` (nor the clip part of `parts` and
  `holdParts`); a clip that does not hold (another user's job, a deleted or failed one, another
  count) is priced in full, as is every clip when the check cannot be made. The join line still
  takes every clip. The editor sends it for a run of UGC Clip whose UGC Clips does not run, naming
  the takes of its last run that record their job and count. A clip above the tickets' count, one
  named twice, or a `jobId` that is not a job id is a `400`.
  `runEstimate` (optional): the estimate input of the video the clips belong to (the estimate
  form's `targetDurationSec`, `screenshotCount`, `source` and `language`); the answer then also has
  `runHold`, the most that video's estimate holds for its clips and the steps after them (its
  `worstCase` without the script, the creator, the speech, its word timings and its split), priced
  with the same `hasCards` and `finishes`.
- **Estimate** — `{ "estimate": { "targetDurationSec": 15, "screenshotCount": 3, "source": "sampled" } }`:
  a whole video before anything runs, the script and the creator included, at the target length
  and at 0.8× and 1.2× of it. `targetDurationSec` is 4 to 300; `screenshotCount` 0 to 8 (1 or 2
  price as none, since the script drops them); `source` is `"sampled"` (an AI creator) or
  `"photo"`.
  - `rendersEveryCandidate` (optional): price every creator option, as an editor run draws them.
    Without it, one creator, as an app or API run draws it.

Both forms answer `lines` (each with an English `label`, its `credits` and a stable `key`; a clip
line also its number `n` and its `seconds`; a line that holds a metered LLM call — a creator check,
a clip's frame check while the UGC plugin meters it — is marked `"estimate": true`: charged its
actual usage, show it `≈N`), `expected` (what the video is expected to cost),
`ceiling` (what it holds while its clips render: each clip at twice its price), `parts` (the
expected credits per part of the video: `script`, `creator`, `clip`, `cards`, `join`, `overlay`
and `captions`, adding up to `expected`) and `holdParts` (what each part holds; they add up to
the ticket form's `ceiling`). `estimateParts` (present only when one is) lists the parts whose figure
holds such an estimate, so a price that counts one of those parts is shown `≈N`; the editor's Execute
and Run from here buttons and the server's own workflow estimate read it. The estimate also answers `range` (what it is expected to cost at
0.8× and 1.2× the length) and `worstCase` (what it holds at the longer length; its `holdParts`
add up to it), and, when the server supplies all three, `limits`: the script's line limits in
characters, `{ "hook": …, "beatLine": …, "closerLine": … }` (each a whole number), which the
editor holds a script's edited lines to. An item that cannot be priced answers `422 unpriceable`; where the UGC routes are not
served, `503 not_available`.

For a Hebrew video (`language: "he"`) the recorded speech decides how many clips there are, so
the estimate has no 0.8× and 1.2× runs: `expected` and `ceiling` are the clips the speech is
expected to need, `range` runs to the most clips that speech usually needs, and `worstCase` holds
the dearest way any speech the video may record can be cut, every clip at twice its price. A
recording may hold at most 1.2 times the target length, and never more than 21 seconds (a 15-second
video: 18 seconds; 17.5 seconds and longer: 21 seconds), so the worst case grows with the target up
to six clips of up to 7 seconds. The speech, its word
timings, its split and the finish are lines of their own, each charged once.

**Before a Hebrew video's clips render**, UGC Clips (in the editor, in a published app and in an API
run alike) asks the ticket form with `runEstimate` for the clips the split handed on. When their
`ceiling` is over `runHold` (the clips would hold more than the run was checked for before it
started), or no figure can be had, the run stops at UGC Clips before any clip renders; the speech,
its word timings and its split stay charged, and the node fails with
`The clips for this recording would cost more than this run was checked for, so none was rendered. Run UGC Clips again to record the speech again.`

**A published app's run** of a UGC video is checked, before it starts, against what the video
can hold while its clips render: a run whose payer cannot cover that is refused with
`402 insufficient_credits`,
`This video can hold up to about <n> credits while it renders; your balance is <balance>.`,
before anything runs or is billed (on a deployment that pays for its users,
`This deployment is out of credits. Contact your administrator.`, with no
figure: that balance is the deployment's own). What a published UGC video carries,
and the photo an app set to My photo needs, are in
[UGC videos in a published app or template](#ugc-videos-in-a-published-app-or-template).

## 13f. Video Remake (Cloud edition)

Video Remake replaces the people, pets, products and/or the location in a
short video with your own reference images, keeping its motion, framing,
timing and sound: the clip's audio is kept, and the result is the clip's
length. Its routes are part of Nodaro Cloud and answer 404 on
self-hosted installs
(SDK: [`client.videoRemake`](./sdk-reference.md#clientvideoremake), MCP: the
[`video_remake`](./mcp/tools.md) verb).

**Use Video Remake to edit a video, to restyle a video, and for motion transfer
or motion control on a whole clip.** It keeps the clip's motion, camera and
timing and changes what you ask: the cast, a prop, the place, the look or the
art style. Your own words alone (`prePrompt` or `postPrompt`) are a valid
change; an art style (`direction`) is taken by Nodaro Prism only; `preview`
renders 4 seconds first. Related lanes: `POST /v1/motion-transfer` makes ONE
still character image perform the moves of a reference video;
`POST /v1/video-to-video` is an edit by instruction with a model you choose;
[Recast](#13c-recast-cloud-edition) recreates a whole video from zero, at any
length, with its own cast and new music, and can change the motion itself.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/video-remake/estimate` | Quote a run in credits before starting it. Free: nothing is created or reserved. Returns `{ engine, totalCredits, expectedCredits, breakdown, privacyCredits?, settlesLower, firstRemakeOffer?, resolution?, motionRoute? }`: `totalCredits` is held when the run starts, `expectedCredits` is what it is expected to be charged (`firstRemakeOffer`: see [First Remake on us](#first-remake-on-us); `resolution`, the size the run delivers: see The size delivered below; a request that names `quality` is also answered `quality`, `qualityOffered` and `engineResolution?`: see Quality below; `motionRoute`, only on a quote for a routed run: see Why a quote is higher below). |
| `POST` | `/v1/video-remake` | Start the run. Returns `202 { jobId }`; follow the job like any other (`GET /v1/jobs/:id`). Takes an `Idempotency-Key` (see below). |
| `GET` | `/v1/video-remake/style-choice` | Whether you choose a run's `style`, per engine, or it is fixed as Motion (`"precise"` sets only what Nodaro's own apps run), whether the engine takes a style-only run, whether a Precise run takes an art style (see Style below), whether a run may state a 3D previz clip (`previz`, see A 3D previz clip below), whether such a clip's roles can be planned (`planRolesPreviz`, see Roles planned from the prompt below), whether a person role may keep its own face (`roleFace`, see The Face chip below), whether each engine's Flash choice is offered (`flash`, see Flash choices below), and the sizes each engine choice delivers here (`resolutions`, see The size delivered below), the sizes where a run has a Quality choice (`quality`, see Quality below), whether a run takes a part of the clip (`portion`), whether a clip of 2 s or more is accepted (`shortClips`) and whether a whole clip longer than 30 s runs in parts (`longClips`; all three under A part of the clip, short clips and long clips below), and whether a typed motion change is priced its own way here (`motionRoute`, see Why a quote is higher below). Public: no sign-in needed. |
| `GET` | `/v1/video-remake/advanced` | Whether the Video Remake page shows its Advanced options (see below). Public: no sign-in needed. |
| `POST` | `/v1/video-remake/describe-style` | Put an image's visual style into words, for a run's custom style (see A custom style below). Body `{ imageUrl, note? }`; returns `{ text, medium?, tones? }`. Free: no job, nothing charged. Signed in; 10 calls a minute per account. |
| `POST` | `/v1/video-remake/plan-roles` | Plan a run's roles from a request in the person's own words and loose reference images (see Roles planned from the prompt below). Body `{ videoUrl, prompt, images, engine?, roles?, references?, preview?, previewStart?, portionStart?, portionSec?, clipKind?, previz? }`; returns `{ prompt, roles, references, postPrompt, removed, unresolved }`. Free: no job, nothing charged. Signed in; 6 calls a minute and 60 a day per account. |
| `POST` | `/v1/video-remake/intent` | Check, before a run, whether the request's typed words ask for something Video Remake does (see Checking the request first below). Same body as the estimate and the run (plus an optional `loosePictures`); returns `{ checked, fits, code?, missing?, flex? }`. Free: no job, nothing charged; never refuses a run. Signed in; 12 calls a minute per account. Only where the deployment has it switched on (elsewhere `checked: false`). |
| `GET` | `/v1/video-remake/art-styles` | The art styles the Video Remake page offers, each with its name and preview clip (see below). Public: no sign-in needed. |
| `GET` | `/v1/video-remake/previews` | Before-and-after previews of what Video Remake does, each with its clips, stills, title and caption (see below). Public: no sign-in needed. |
| `POST` | `/v1/video-remake/:jobId/side-by-side` | A finished run's original clip and its result in one video, to download (see [Side by side](#side-by-side) below). Free. Signed in; your own runs. A developer app needs `jobs:read` and a `:write` or `:execute` scope. |

Both take the same body: `videoUrl` (the source clip), `roles` (at most 15 in
all, in any mix of
`{ kind: "person", name?, images, body?, outfit?, hair?, face? }`,
`{ kind: "location", name?, images }`,
`{ kind: "pet", name?, images, body?, coat? }` and
`{ kind: "product", name?, images, shape?, finish? }`, each with 0–3 images; more
than one location role is allowed, each naming a different setting of the
video, so each needs its own `name`; a run sends at most 30 images in all,
counted as sent: with `prepareReferences` on, a person, pet or product role
sends one prepared picture whatever the number given, a location role and
every role with it off sends its pictures as given, and the fixed references'
pictures count too; when a role's picture cannot be prepared its own pictures
are sent instead, and a run that this takes past the engine's limit (30, or 10
on Nodaro Pulse) fails with the code `too_many_images_prism` (on Nodaro Pulse,
`too_many_images`) — the run's own fee is
refunded, and the pictures already prepared stay charged; a
trend's run keeps its trend's own slots; a role with no images keeps that subject or place as
in the video; a person, pet or product role may leave `name` out (or empty):
it is then named by its first picture, matched to the subject in the video it
fits best, and needs at least one image; each trait is `"new"` — the default, from your images — or
`"original"`, kept from the video; any role may also take `previewName`, the
name used instead of `name` in a preview, and `inPreview: false`, which leaves
it out of a preview — not sent, prepared or charged; a full run ignores both),
and optionally `references` (see below), `prePrompt` (your own
instructions for the run, read before the rest; it mentions roles as
`{role:N}`, like `postPrompt`), `postPrompt`, `preview`,
`previewStart`, `portionStart` and `portionSec` (a part of the clip, where the
deployment offers it: see A part of the clip, short clips and long clips below), `engine` (see below), `style` (see below), `direction` (an art
style from the catalog, or a custom style in your own words, see below), `resolution` (the size the video is delivered at: `"720p"` — the default —
`"1080p"` or `"4k"`; on a Flash choice `"720p"` — the default — or `"1080p"`;
see The size delivered below), `draft` (off by default; `true` makes a
480p draft whose same take [Full Quality](#full-quality) can finish at 1080p;
`true` above 480p is refused, and Nodaro Pulse has no draft), `prepareReferences` (default
`true`, see below), `sessionId`, `origin` and, on the run only, `intent`
(see Checking the request first below).
`quality: "draft"` is still accepted and means 480p draft; it is deprecated:
use `resolution` + `draft`. The field-by-field shape is in the
[SDK reference](./sdk-reference.md#clientvideoremake).

**Engines.** `engine` chooses the engine: `"nodaro-prism"` (Nodaro Prism,
the default when `engine` is left out) or `"nodaro-pulse"` (Nodaro
Pulse). Prism delivers 720p (the default), 1080p or 4K, makes a 480p draft
with `draft: true`, and its Full Quality re-renders a draft's own take at
1080p. Pulse makes a new take guided by the clip and your images: it delivers
720p (the default), 1080p or 4K, with no draft (`draft: true` answers
`400 draft_unsupported`, and 480p is refused), so it has no Full Quality: run
it again at a larger size instead.
Pulse renders whole seconds, so the clip is cut to whole seconds:
`motionLength` says where — `"cut-end"` (the default: the fraction of a second
at its end is dropped) or `"cut-start"` (at its start); Prism ignores it. A
preview is still 4 s from `previewStart`. A trend run's job may record
`input_data.sourceAsset` (see [Trends](#13g-trends-cloud-edition)). The job records its engine in
`input_data.engine`, and a completed job's output in its `engine`. The trend
routes name the engine by the ids above. For now a job's record, and this
route's quote, may still name it by the id it had before the rename (the
SDK's `estimate()` answers the current id). Each
engine's own limits apply (Pulse takes fewer images per run than the 30 Prism
allows), and the route refuses what it cannot run.

**Run defaults.** Admin → Video Remake → Run defaults sets the starting style,
quality, and resolution for Prism and Pulse. `GET /v1/video-remake/style-choice`
returns them in `defaults` by engine ID. Direct runs and estimates, including
SDK and MCP calls, use these defaults for omitted fields. Prism starts in Flex
(`"motion"`); Pulse starts in Precise. Quality defaults apply only at sizes
where both Quality modes are offered. Pass a field explicitly to choose a
different value, subject to the existing forced-style rules.

**The size delivered.** `resolution` is the size you receive. Nodaro Prism
and Nodaro Pulse deliver `"720p"` (the usual fallback), `"1080p"` or `"4k"`
(lower-case); their Flash choices `"720p"` (the default) or `"1080p"`. A
deployment may offer fewer: `GET /v1/video-remake/style-choice` answers
`resolutions`, per engine choice the sizes it offers there, smallest first:

```json
{
  "resolutions": {
    "nodaro-prism": ["720p", "1080p", "4k"],
    "nodaro-pulse": ["720p", "1080p", "4k"],
    "nodaro-prism-flash": ["720p", "1080p"],
    "nodaro-pulse-flash": ["720p", "1080p"]
  }
}
```

List exactly those. Whether a Flash choice is offered at all is `flash`'s to
say (below). A run or estimate asking for a size its engine choice does not
offer is refused `400 resolution_not_offered`, naming the sizes it does:

```json
{ "error": { "code": "resolution_not_offered", "message": "…", "offered": ["720p", "1080p", "4k"] } }
```

A size it offers that this request cannot have is refused
`409 resolution_unavailable`: choose a smaller one. Nothing is held for
either. The estimate's `resolution` is the size the run delivers, and so is a
completed job's `output_data.resolution`: rarely smaller than the size asked
for, when that size could not be finished, and then it says the size the
video has. A draft (`draft: true`) is a 480p take. Where `resolutions` is `{}`
(a server from before it leaves it out: read that as `{}`), the deployment's
engine does not deliver resolutions yet, and `resolution` is the size it
makes: Nodaro Prism `"480p"` (the default), `"720p"` or `"1080p"`, Nodaro
Pulse `"720p"` (the default) or `"1080p"`, Nodaro Prism Flash `"480p"` (the
default) or `"720p"`, Nodaro Pulse Flash `"720p"`.

**Quality.** `quality` on a run and its estimate says how the size delivered
is made:

- `"economy"` (the default): the video is rendered one size below, then
  upscaled to `resolution`. Faces and motion can look processed.
- `"full"`: the video is rendered at `resolution` itself, with no upscale
  step. It costs more.

The choice exists where `GET /v1/video-remake/style-choice` lists the size
under `quality`, per engine choice:

```json
{ "quality": { "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["1080p"] } }
```

Show a Quality control for exactly those sizes; `{}` (a server from before it
leaves it out: read that as `{}`) means there is none. Anywhere else a size is
made one way only and the request is made that way: `quality` is never
refused for it. It is not read on a draft or a trend run. At 480p, and at a
size the engine makes itself with no upscale step, the two ways are the same
run, so no size like that is listed.

4K is listed only for an engine choice that renders 4K itself, where the
deployment has turned that on. Where `resolutions` offers 4K and `quality`
does not list it, a 4K video is rendered at 1080p and upscaled, whatever
`quality` says: tell the person that Full is not available at 4K for that
engine choice.

To price the two, call the estimate once per value. Only an estimate whose
request names `quality` answers how its quote is made:

| Field | Meaning |
|-------|---------|
| `quality` | `"economy"` or `"full"`: how this quote is made. Where the size can be made one way only, it says that way, whatever was asked. |
| `qualityOffered` | `true` only when both ways exist for this request. Read it on the `"economy"` estimate; when it is `false`, only the way `quality` names can be had for this request (say so beside the control). |
| `engineResolution` | Only with `"economy"`: the size the video is rendered at before the upscale (`"480p"`, `"720p"` or `"1080p"`). |

A run whose request named `quality` records it in `input_data.quality`, and
its completed `output_data` says `quality` as it was made. On its owner's own
reads of the job (`GET /v1/jobs/:id`, `GET /v1/jobs`, the status polls, the
job's webhook events, and the MCP `get_job`, `wait_for_job`, `list_jobs` and
task results), an Economy run whose upscale step was applied also carries the
video before that step: `engineVideoUrl`, `engineWidth`, `engineHeight` and
`engineResolution` (show it beside `videoUrl`, as "Before upscale"). Nobody
else reads them, not even on a public job. The version before upscaling is
kept with the result and counts toward your storage; permanently deleting
the result from your Library deletes it too and gives that storage back. A request that names no `quality`
is run, quoted and answered exactly as before, with none of these fields.

**Why a quote is higher (`motionRoute`).** Where the deployment routes such
requests, a request with no role whose typed text (`prePrompt` / `postPrompt`)
asks a person in the clip to move, look or feel differently, for example "she
turns and walks to the door", may be made with each person in the clip kept by
their own face, which costs more. Its estimate then carries one more field,
`motionRoute: { routed: true, people, token }`, where `people` is how many
people in the clip are kept by their own faces (1–4). Every other estimate has
no `motionRoute`, and neither does an estimate from a server that does not
route runs. Show it beside the price, so the person knows why the figure is
higher than a plain edit of the same clip.

`token` is the routing decision itself, sealed by the server. To run the
request the way it was quoted, send that `motionRoute` back in the run's body,
as it was answered (`"motionRoute": { "routed": true, "people": 2, "token":
"…" }`; only `token` is read). The decision holds for the same account, clip,
preview window and typed text, for 24 hours. A run that does not carry it, or
whose request differs from the quoted one in any of those, is never routed: it
is made the plain way and charged the plain price. A run with no estimate (an
API call that never asked for the price) is never routed either. An estimate
from a server before the token has no `token`. Never send `motionRoute` on an
estimate, except `false`: `"motionRoute": false`, on the estimate and the run
alike, says never to price or make the request as a motion change. The first estimate of a request with no
role and typed text usually takes 10–30 seconds while the request is read, and
stays under a minute, whether or not it ends up routed; asking again for the
same request is quicker. A client with its own timeout below 60 seconds should
allow about a minute for it. `POST /v1/video-to-video` with a Video Remake
engine (below) passes the estimate's `motionRoute` on in `videoRemake.quote`,
and `POST /v1/quote` for such a request as a `motion_route` warning.

Whether a deployment routes such requests at all is another `motionRoute`, the
one on `GET /v1/video-remake/style-choice`: `{ "live": true }` where it does,
`{ "live": false }` where it does not. Where it is live, the price of a
request with no role can turn on its typed text, so ask for a new estimate
when the text changes, and never start a run on the estimate of other text.
Where it is not live, the text never changes a price and the estimate in hand
still holds. A server or engine from before the field leaves it out: read that
as "not said", never as `false` (it may still route such requests), and keep
asking again as the text changes.

**A part of the clip, short clips and long clips.** Three choices a deployment
may turn on for its engine. Each is off unless `GET /v1/video-remake/style-choice`
answers it (`true`, or for `longClips` a length); read every other answer, a
missing one included, as off: the clip is then 4–30 s, whole, as above.

- **A part of the clip** (where `style-choice` answers `portion: true`; one
  boolean, not per engine; a server from before it leaves it out, read that as
  `false`). A run, its estimate and `POST /v1/video-remake/plan-roles` take
  `portionStart` (where the part starts, in seconds, at least 0) and
  `portionSec` (its length, in seconds), always together. The run is an
  ordinary run of that part, not a preview, and is priced by the part's
  length: quote with the same two fields you will run with. With a part (or a
  4 s `preview`) the source clip may be longer than 30 s, up to 10 minutes. The
  job records both fields in `input_data`, and the completed job's output
  `durationSec` is the part's length. Refusals, each `400` before anything is
  held: `portion_unavailable` (not offered here), `portion_incomplete` (one
  field without the other), `portion_with_preview` (with `preview: true`),
  `portion_not_for_trends` (a trend run), `portion_out_of_range` (the part does
  not fit the clip, or its length is outside a run's limits),
  `source_too_long` (a source over 10 minutes) and `long_source_unpriceable`
  (a source over 30 s whose length could not be read to price the part).
- **Short clips** (where `style-choice` answers `shortClips: true`; one
  boolean; an engine that does not say leaves it `false`). The clip may be 2–30 s instead of 4–30 s. A clip
  shorter than the engine's shortest output is lengthened, run and cut back to
  its own length, and is priced at the lengthened length (the estimate shows
  it). A 4 s preview of a clip shorter than 4 s is still refused
  `preview_out_of_range`. The estimate is the authority on the length a clip
  may have: a clip outside it answers `clip_out_of_range`.
- **Long clips** (where `style-choice` answers `longClips: { maxSourceSec }`;
  one answer for the deployment, `null` elsewhere; a server from before it
  leaves it out, read that as `null`). A whole run, with no `preview`, no
  part of the clip and not a trend run, on one engine (`"nodaro-prism"`, not
  its Flash choice) with the Precise style takes a source longer than 30 s, up
  to `maxSourceSec` seconds. It needs
  no field of its own: the run is made in parts, which are joined into one
  result of the source's length, and the estimate prices the run that will be
  made. A whole clip over `maxSourceSec` is refused `400 long_clip_too_long`
  before anything is held (and so is planning its roles); any other engine,
  style or run keeps the 30 s limit (`clip_out_of_range`). Full Quality is
  not offered for such a run: `409 long_clip_no_full_quality`. Such a job may
  take longer than a run of 30 s or less, and may complete with only its first
  parts: see A clip delivered in part below.

**A clip delivered in part.** When a later part of a long clip fails after its
retries (or its take cannot be joined whole), the job still completes, with
the clip from its start up to that part (never with a gap), and its
`output_data` carries `partial` beside `videoUrl`:

```json
{
  "videoUrl": "https://…/remake.mp4",
  "durationSec": 48.25,
  "partial": {
    "deliveredSec": 48.25,
    "sourceSec": 120,
    "parts": { "delivered": 2, "planned": 5 },
    "reason": "part_failed",
    "message": "We remade the first 0:48 of 2:00. The rest could not be made, and its video was not charged."
  }
}
```

`durationSec` is then the delivered length (`partial.deliveredSec`), not the
source's; `reason` is `"part_failed"` (a part failed after its retries),
`"short_take"` (a part's take came out too short for its window) or
`"joined_length"` (the joined take did not have its parts' length), and may
grow; `message` is one English sentence to show the person. The undelivered
parts' renders are released, not charged; the run's own fee is the one its
quote stated. Nothing retries the rest on its own. If the first part fails,
the job fails as any run does, with nothing delivered. A whole result has no
`partial`. The record reaches every read of the job (`GET /v1/jobs/:id`, the
job lists, the status routes, webhooks) and the MCP job tools, which also say
it in words.

**A result in which nothing changed.** Where Nodaro checks it, a completed run
whose video came back in effect a copy of its clip, although the request asked
for a change, is not charged for its video (the run's `creditsCharged`, or
the job's charge, says what was), and its `output_data` carries
`unchanged` beside `videoUrl`: `{ "message": "<one English sentence to show the
person>" }`. A run you made directly gets your own clip back, and the sentence
says to describe the change differently. A trend run keeps its result, and the
sentence says the person could not be put in the video and to try another photo.
A result that changed has no `unchanged`. Such a draft has no Full Quality
(`409 unchanged_no_full_quality`).

**Flash choices.** Where Nodaro offers it, each engine also has a Flash
choice beside it: `"nodaro-prism-flash"` (Nodaro Prism Flash) and
`"nodaro-pulse-flash"` (Nodaro Pulse Flash). Each one is a faster,
lower-cost choice of its engine, at its own price: the estimate
(sent with the same body) shows it. The engine's settings (its style, art styles and
preparation) apply unchanged.
`GET /v1/video-remake/style-choice` answers
`flash: { "nodaro-prism": boolean, "nodaro-pulse": boolean }`. Offer a Flash
choice only where it is `true`. A run or estimate naming one anywhere else is
refused `409 flash_not_offered` ("Nodaro Prism Flash isn't available right now.
Choose Nodaro Prism."), and a server from before it leaves `flash` out (read
it as `false`).

- Nodaro Prism Flash delivers 720p (the default) or 1080p and takes at most 10
  images per run.
- Nodaro Pulse Flash delivers 720p (the default) or 1080p, at most 20 seconds of
  output and 20 seconds of reference video in all.

Neither has a draft or Full Quality. What a Flash choice cannot take (a draft,
too many images, too long) is refused `400 flash_model_unsupported`,
naming the engine that takes it, and nothing is held for any refusal. A trend
may be made on a Flash choice: its page then names the choice (`engine`,
`engineName`) and its resolutions, and its runs and quotes are refused
`409 flash_not_offered` while Nodaro does not offer that choice.
`POST /v1/video-to-video` also takes the two ids as named providers, quoted the
same way as the engines (see the Video to Video node page). The job
records the choice in `input_data.engine`, and a completed job's output in its
`engine`.

**Style.** `style` says how the run follows the clip: `"precise"` follows the
clip exactly; `"motion"` follows
the clip's movement and takes the looks of the people, pets and products from
your images, more freely than Precise. Both keep the clip's sound and length.
Motion may cost a different amount than Precise: the estimate (sent with the
same `style`) shows the exact price. The job records the `style` sent in
`input_data.style` (older runs may omit it for Precise). A trend
run ignores it: the trend decides.

**A forced style.** Nodaro may fix the style of an engine for everyone as
Motion: every run and estimate on that engine then uses it, whatever `style`
says. `GET /v1/video-remake/style-choice` (public, no
sign-in needed) says which, per engine:
`{ engines: { "nodaro-prism": Choice, "nodaro-pulse": Choice } }` (with the
`styleOnly`, `preciseArtStyle`, `preciseArtStyleAlone` and `customStyle` maps
described below), where
`Choice` is `"user"` (you choose, as above), `"precise"` or `"flex"` (Motion,
`style: "motion"`, fixed as above). `"precise"` changes no request: Nodaro's
own apps run Precise on that engine and hide their style choice, and every run
and estimate there takes the `style` it sends, as on an engine answered
`"user"`. An app shows its style choice only for an engine answered
`"user"`. The same answer carries
`styleOnly: { "nodaro-prism": boolean, "nodaro-pulse": boolean }`: whether the
engine takes style-only runs (below),
`preciseArtStyle: { "nodaro-prism": boolean, "nodaro-pulse": boolean }`:
whether a Precise run takes an art style there (below), and
`preciseArtStyleAlone: { "nodaro-prism": boolean, "nodaro-pulse": boolean }`:
whether an art style alone is a Precise run's change there, with no role,
reference or prompt; it answers `false`
until the engine takes such runs. All three follow the engine alone, so read them with `engines`: on an
engine answered `"flex"` every run is a Motion run.
Nodaro Pulse is always `false` in all three, and a server from before
them leaves them out: read that as `false` for every engine.
The answer may be up to a minute old. Trends are not
affected.

**Restyling a whole clip (style only).** A Motion run (`style: "motion"`) on
Nodaro Prism may take an art style, `direction: { style: "<id>" }`,
where the id is one of the `style` picker catalog's (the same ids an image's
`direction.style` takes). With an art style and nothing to swap (no role with
images and no fixed reference), the run is still accepted: the art style is
its change, and a `prePrompt` or `postPrompt` is still added. It restyles the
whole clip, keeping the people, the places, the motion and the sound. It is
charged for what it runs; the estimate (sent with the same body) shows the
price and its parts. A black-and-white art style usually comes out monochrome.
A preview takes the same path as its full run: whether a run is style only is
judged on all its roles, so a preview that leaves out every role with images
(`inPreview: false`) takes its full run's path, with the art style counting as
the preview's change. Read `styleOnly` from `GET /v1/video-remake/style-choice`
before offering it: while Nodaro Prism is answered `false`, an art style
with nothing else to change is refused as `400 validation_error`, and one with
a `prePrompt` or `postPrompt` is accepted as an ordinary art-style run. `styleOnly: true` says the engine takes such runs, and a
run must still be Motion; an engine answered `"precise"` changes no request, so
a Motion run there restyles the clip as on an engine answered `"user"` (see A
forced style). Nodaro Pulse takes no art style
(`400 art_style_needs_prism`). `400 art_style_needs_flex` answers an art style
on a trend run, on a Motion run where the engine takes none at the moment, and
on a Precise run where the engine takes none (below); `style-choice` does not
show the Motion case.

**An art style on a Precise run.** Where `GET /v1/video-remake/style-choice`
answers `preciseArtStyle` `true` for the engine (Nodaro Prism only), a
Precise run (no `style`, or `style: "precise"`) also takes an art style,
`direction: { style: "<id>" }`, from the same catalog and refused the same way
(`400 unknown_art_style`, `400 art_style_not_supported`). It may be quoted and
charged as a Motion run: read the estimate (sent with the same body). The job
records the style you sent (`input_data.style` absent, or `"precise"`), so
reading it back, or sending the same body again, asks for the same run. Its
estimate, its price, its Full Quality and Style only above are then a Motion
run's, and with nothing else to change it is accepted, as a style-only run.
`style-choice` does not show which applies: read the estimate for what a run
costs. (Such jobs from before the style was kept record
`input_data.style: "motion"`.) Otherwise it is a Precise run, drawn in the art
style. There it is not a change on its own: a Precise run with nothing else to change (no role with
images, no fixed reference, no `prePrompt` or `postPrompt`) is still refused as
`400 validation_error`; restyling a whole clip alone is a Motion run's (Style
only, above). The art style may change the price; the estimate (sent with the
same body) shows it. The job records it in `input_data.direction`. Where
`preciseArtStyle` is `false` (or a server from before it leaves it out), a
Precise run with an art style answers `400 art_style_needs_flex`. Nodaro
Pulse takes none (`400 art_style_needs_prism`, on a Precise run as on a Motion
one).

**Video Remake is the recommended way to edit, modify, restyle or transfer
the motion of a clip.** Its two engines are also named providers of
`POST /v1/video-to-video`: a request there with `provider: "nodaro-prism"` or
`"nodaro-pulse"` starts nothing and answers `200` with this section's quote
and the request to send here:
`{ "quoteOnly": true, "message": "…", "videoRemake": { "quote": { engine, engineName, totalCredits, expectedCredits, breakdown, privacyCredits?, settlesLower, resolution?, motionRoute? }, "run": { "method": "POST", "path": "/v1/video-remake", "body": { videoUrl, roles: [], postPrompt, engine, resolution?, draft?, motionRoute? } } } }` (`run.body.motionRoute` is `{ token }`, the quote's motion-route decision, when the quote carries `motionRoute.token`: send the body as it is and the run is made as quoted).
There is no `jobId` and nothing is held. The run is `POST /v1/video-remake`
with `videoRemake.run.body`. The request's `prompt` becomes `postPrompt`; the
other Video to Video fields are ignored, and a reference list is a
`400 validation_error`. A request that names no provider is unchanged (a
Seedance 2.5 edit). See
[Video to Video → Video Remake's engines as providers](nodes/ai-video/video-to-video.md#video-remakes-engines-as-providers-api).

**A custom style.** Where `GET /v1/video-remake/style-choice` answers
`customStyle` `true` for the engine (Nodaro Prism only), a direct run takes the
style in your own words in place of a catalog art style:
`direction: { customStyle: "<text>" }`. Describe the visual style only: the
medium (drawn, 3D-rendered or filmed), line, colour, lighting and texture; not
who or what is in the video. At most 600 characters, never blank. It goes
wherever a catalog art style goes and counts as the run's change wherever one
does (style only and an art style on a Precise run, above), and the estimate
(sent with the same body) answers what it would for a catalog art style: the
words change no price. The text is used as written, and the job records it as
sent in `input_data.direction.customStyle`. Send `style` or `customStyle`,
never both.

`customStyle: { "nodaro-prism": boolean, "nodaro-pulse": boolean }` in the
`style-choice` answer is `true` only where the engine takes a custom style and
Nodaro offers it on this deployment; Nodaro Pulse is always `false`, and a
server from before it leaves it out (read that as `false`).

`POST /v1/video-remake/describe-style` writes such a text from an image: body
`{ imageUrl, note? }`, where `imageUrl` is a public http(s) PNG, JPEG, WebP or
GIF of at most 10 MB and `note` is a wish about the style of at most 600
characters ("like this, but darker"). It answers `{ text, medium?, tones? }`:
`text` is the image's visual style in words, never its content, at most 600
characters, ready to show, edit and send as `customStyle`; `medium` (`"2d"`,
`"3d"` or `"photo"`) and `tones` (`"colour"`, `"black-and-white"` or
`"one-colour"`) are a hint for an interface only (a run works out its style's
medium itself, from the words it is sent). It starts no job, charges nothing
and keeps nothing of the image; it needs a signed-in account and is limited to
10 calls a minute per account.

Refusals, all before anything is charged. On a run and its estimate:
`400 custom_style_with_art_style` (both `style` and `customStyle` sent),
`400 custom_style_empty` (blank, or nothing left once its curly braces are
taken out), `400 custom_style_too_long` (more than 600 characters),
`403 custom_style_not_available` (not offered here: choose a catalog art
style), `400 raw_reference_token` (the text holds `{image:…}`, `{video:…}` or
`{audio:…}`), and where a catalog art style could not go either
`400 art_style_needs_prism` (Nodaro Pulse) or `400 art_style_needs_flex` (a
trend run). On `describe-style`: `401 unauthorized`, `400 validation_error`,
`400 unsafe_url` (not a public http(s) address), `403
custom_style_not_available`, `400 image_unreadable` (the image could not be
fetched, is too large or is not a picture), `502 describe_style_failed` (try
again), `422 style_not_described` (try another image, or write the style
yourself) and `429 rate_limit_exceeded` past the limit.

**Roles planned from the prompt.** Where `GET /v1/video-remake/style-choice`
answers `planRoles: true` (one boolean, not per engine: `true` only where the
engine plans roles and Nodaro offers it on this deployment; a server from
before it leaves it out, read that as `false`), a person can write what they
want in their own words and add loose reference images, and
`POST /v1/video-remake/plan-roles` answers which subject of the video each
image replaces. Nothing runs: the answer is ordinary `roles` and
`references` and a `postPrompt`, for you to show and then send to the
estimate and the run as any others.

Body (strict): `videoUrl` (the clip, 4–30 s, or as A part of the clip, and
short clips above allows); `prompt` (the request, at most 4000
characters, in any language; it may say nothing of an image, be empty or be
left out, the images alone being enough; e.g. "put the first photo in place of the
woman on the left, use the second as the room, and make it rain"); `images` (1–30
public http(s) PNG, JPEG, WebP or GIF pictures of at most 10 MB each, in the
order the person gave them); and, optional, `engine` (as a run takes it;
Nodaro Pulse sends fewer images), `roles` and `references` (what you already
have, as a run takes them: never changed or repeated, and counted against a
run's limits), `preview` / `previewStart` (as a run takes them: a preview is
planned from its own 4 s), `portionStart` / `portionSec` (as a run takes them,
where `style-choice` answers `portion: true`: the plan is made from that part
alone).

```json
{
  "prompt": "put the first photo in place of the woman on the left, use the second as the room, and make it rain",
  "roles": [
    { "kind": "person", "name": "the woman in the red scarf on the left", "images": ["https://example.com/anna.png"] },
    { "kind": "location", "name": "the living room", "images": ["https://example.com/beach.png"] }
  ],
  "decisions": [
    { "role": 0, "basis": "request", "evidence": "put the first photo in place of the woman on the left" },
    { "role": 1, "basis": "request", "evidence": "use the second as the room" }
  ],
  "references": [],
  "postPrompt": "make it rain",
  "removed": ["put the first photo in place of the woman on the left", "use the second as the room"],
  "unresolved": [{ "images": ["https://example.com/other.png"], "imageIndexes": [2], "reason": "not_placed" }]
}
```

`roles` and `references` are the NEW ones only, each exactly as a run takes
it (a role's `name` says which subject of the video it replaces): add the
roles after your own, so a `{role:N}` you already use keeps its number.
`postPrompt` is what is left of the request once the parts the roles and
references now say are taken out (`removed`): only the request's own
characters, in order, in its own language; `""` when nothing is left, the
whole request when nothing was planned. `unresolved` lists every image that
became no role and no reference, with its positions in `images`
(`imageIndexes`, from 0) and a `reason`: `"ambiguous_subject"` (more than one
subject of the video fits; `candidates` names them), `"subject_not_in_clip"`,
`"kind_unclear"`, `"same_subject_unclear"`, `"over_limit"` or `"not_placed"`
(left out of the plan, or the request asked for something its words do not
show). Every image sent
is in exactly one of the three, and a plan with no role at all is still a
`200`.

`decisions` says how each of `roles` was decided, one entry per role in the
same order (kept out of the role so that `roles` goes to a run as it is):
`{ role, basis, evidence?, confidence?, alternatives? }`. `role` is the role's
position in `roles`, from 0. `basis` is `"request"` (the request's own words
asked for it; `evidence` is those words) or `"inferred"` (the request said
nothing about its images, which were placed by what they show and what the
clip shows). An inferred role has a `confidence`: `"clear"` (exactly one
subject of its kind fitted) or `"guess"` (the best fit among several, the
others named in `alternatives`). Show a guess to the person before running.

The plan may be checked again before it is answered; a check can move an image the request said nothing about, or
leave it out (`unresolved`), and can make a plan take longer: up to about
three minutes, so wait at least 200 s for the answer. The answer has
the same shape either way, and a role the request's own words asked for is
never changed by a check.

It starts no job, charges nothing and keeps nothing of the clip or the
images. It needs a signed-in account and is limited per account to 6 calls a
minute and 60 in 24 hours (both `429 rate_limit_exceeded`, with
`Retry-After`). Refusals: `401 unauthorized`, `400 validation_error`,
`400 unsafe_url` (not a public http(s) address), `403
plan_roles_not_available` (not offered here: set the roles yourself),
`403 model_not_available` / `403 node_not_available`, `400 video_unreadable`,
`400 clip_out_of_range` (not 4–30 s, or 2–30 s where `shortClips` is `true`),
`400 preview_out_of_range`, a run's own refusals of a part of the clip
(`400 portion_unavailable`, `portion_incomplete`, `portion_with_preview`,
`portion_out_of_range`, `source_too_long`, `long_source_unpriceable`),
`400 long_clip_too_long` (a whole clip on Nodaro Prism over `longClips.maxSourceSec`,
where `style-choice` answers one; a whole Nodaro Prism clip up to that length is
planned, as its run may be made in parts),
`400 image_unreadable` (an image could not be fetched, is too large or is not
a picture; `error.details.index` is its position in `images`, from 0) and
`502 plan_roles_failed` (try again, or set the roles yourself).

**Planning the roles of a 3D previz clip.** Where `style-choice` answers
`planRolesPreviz: true` (one boolean, not per engine: `true` only where the
engine plans such a clip's roles and both `planRoles` and `previz` are `true`;
a server from before it leaves it out, read that as `false`), the plan body
also takes `clipKind: "previz"` and `previz`, as a run takes them (see A 3D
previz clip below). The plan is then made for stand-in models, and each
planned role comes back as a previz run's role: its `name` is the **locator**
of its model in the clip (its colour, its shape or size, its position) and
its `subject` says who or what the model becomes, taken from the request
where it says so and otherwise from what the role's images show. A role no
subject could be had for comes back without one (the result's script then
calls it by its picture). `previz` is checked as a run's and changes nothing
of the plan. Send the planned roles to the estimate and the run as they are,
with the same `clipKind` and `previz`.

```json
{
  "videoUrl": "https://example.com/previz.mp4",
  "clipKind": "previz",
  "prompt": "the pink model is the detective from the first photo, at night",
  "images": ["https://example.com/detective.png"]
}
```

```json
{
  "prompt": "the pink model is the detective from the first photo, at night",
  "roles": [
    { "kind": "person", "name": "the pink model on the left", "subject": "the detective", "images": ["https://example.com/detective.png"] }
  ],
  "decisions": [{ "role": 0, "basis": "request", "evidence": "the pink model is the detective from the first photo" }],
  "references": [],
  "postPrompt": "at night",
  "removed": ["the pink model is the detective from the first photo"],
  "unresolved": []
}
```

Such a plan is refused as a run refuses such a clip, with the same codes:
`403 previz_not_available`, `400 previz_needs_prism` (Nodaro Pulse), `400
previz_needs_clip_kind` (`previz` without `clipKind: "previz"`), `400
previz_role_needs_locator` (a role you already have has pictures and no name)
and `400 previz_not_for_trends`. Where `planRolesPreviz` is not `true`, send no
`clipKind` to the plan: a server that does not plan such a clip refuses the
field with `400 validation_error`. `clipKind: "footage"` (or the field left
out) is an ordinary clip, the plan as before.

**Checking the request first.** `POST /v1/video-remake/intent` is a quick,
free check of whether the words a person typed (`prePrompt`, `postPrompt`, a
custom style in `direction`) ask for something Video Remake does, made before
the run so you can point the person to the tool that does what they asked.
It takes exactly the body of `POST /v1/video-remake/estimate`, starts no job,
charges nothing and keeps nothing. **It never blocks a run**: whatever it
answers, the run's own route decides.

It answers `200 { checked, fits, code? }`:

- `{ "checked": false, "fits": true }`: not checked — switched off on this
  deployment, it took too long, or there were no words to read. Go ahead.
- `{ "checked": true, "fits": true }`: the words fit what Video Remake does.
- `{ "checked": true, "fits": false, "code": "wants-extend" }`: the words ask
  for something else, and `code` says what.

Treat `checked: false`, a timeout, any answer that is not a `200` and a `code`
you do not know (a newer server may add some) as "go ahead". The check exists
only where the deployment has it switched on; elsewhere it answers
`checked: false`. It needs a signed-in account (`401` without one) and is
limited to 12 calls a minute per account (`429 rate_limit_exceeded`, with
`Retry-After`); a deployment that does not offer Video Remake answers it with
`403 node_not_available` (or `403 model_not_available`), as its other routes.

The codes that have a better place to go (Nodaro's own apps say so before the
run):

| `code` | The words ask for |
|---|---|
| `wants-extend` | The clip continued past its end. |
| `wants-voice-change` | Other voices for the people in it. |
| `wants-dub` | The speech in another language. |
| `wants-recast` | A different story, or people moving differently than they do in the clip (see [Recast](#13c-recast-cloud-edition)). |
| `wants-new-video` | A new video that is not an edit of this clip. |
| `wants-join` | Several clips joined or reordered. |
| `wants-reframe` | Another shape or aspect ratio. |
| `wants-shorter` | The clip trimmed or cut. |

The codes that are reported only (Nodaro's own apps show nothing and let the
run go ahead):

| `code` | The words ask for |
|---|---|
| `wants-lipsync` | Someone saying or singing other words. |
| `wants-upscale` | Only a sharper or larger video, nothing else changed. |
| `wants-captions` | Subtitles or captions. |
| `wants-sound` | Other music, sound effects or sound. |
| `wants-speed` | Faster, slower, reversed or looped. |
| `wants-watermark-removal` | A watermark or logo taken off. |

The codes that say the request is set up short of its own words (Video Remake
does what they ask; Nodaro's own apps offer to fix the request before the run).
Only where the deployment has this part of the check switched on, and only when
the check found no other code:

| `code` | The words ask for |
|---|---|
| `needs-pictures` | More new subjects than the request has pictures for. `missing` (`{ person?, pet?, product?, location? }`) says how many of each kind still need one, and `flex: true` that the words also ask to use the clip only for its motion (see `suggest-flex`). A subject without a picture stays as the clip shows it, unless the words describe its new look themselves. |
| `suggest-flex` | The clip used only for its motion, with everything seen made new, on a Precise run: a Flex run (`style: "motion"`) does that better. |

For `needs-pictures`, the check counts the pictured roles and the fixed
references with pictures; send `loosePictures` (a whole number, 0–30) in the
check's body for pictures your app will place into roles before the run (as
`POST /v1/video-remake/plan-roles` does), so they count too. The run's own
body takes no such field.

A run that went ahead after a `fits: false` answer may say so: the run's body
(`POST /v1/video-remake`) takes the optional
`intent: { code, action }`, where `code` is the check's code as answered
(kebab-case, at most 40 characters) and `action` is `"continued"` (the person
was shown the answer and went on anyway) or `"unserved"` (the app shows
nothing for that code and the run went ahead). It changes nothing about the
run, and an `intent` of any other shape is dropped, never refused.

**The Face chip.** A person role also takes `face`: from the picture
(`"new"`, the default, also when `face` is left out) or from the video
(`"original"`). From the video keeps the person's own face; use it to change
only clothes, hair or build. It is
offered where `GET /v1/video-remake/style-choice` answers `roleFace: true`
(one boolean, not per engine; a server from before it leaves it out, read that
as `false`). Elsewhere a run or estimate with `face: "original"` on any role is
refused with `409 engine_unsupported` before anything is held or charged;
`face: "new"` runs everywhere, as a role without it does. A run (or estimate,
or preview) in which every role keeps everything from the video, the face
included, has nothing to change and is refused with `400 roles_keep_everything`.

**A 3D previz clip.** Where `GET /v1/video-remake/style-choice` answers
`previz: true` (one boolean, not per engine: `true` only where the engine
takes such a clip and Nodaro accepts it on this deployment; a server from
before it leaves it out, read that as `false`), a run and its estimate take
`clipKind: "previz"`. It says the clip is a 3D previz: simple untextured
("clay") models moved and filmed as the video to make will be. Nothing detects
it; you state it. Such a clip is not edited: its camera, rhythm, blocking and
motion are followed, and its look is not. It is rendered into the run's art
style or custom style (`direction`) and, with neither, into real-world,
live-action footage. `clipKind: "footage"` (or the field left out) is an
ordinary clip, the run as before.

On a previz run:

- each role's `name` is the **locator** of its model in the clip: its colour,
  or its shape and position (`"the pink model"`, `"the tall model on the
  left"`). A role with pictures and no name is refused;
- each role may say in `subject` what its model becomes in the finished video
  (1–200 characters), which the result's script calls it by; left out, the
  script calls it by its picture. Write the finished thing, not the previz
  model, and leave out the model's colour unless the real thing has it:
  `"a jockey on a bay racehorse"`, not `"the driver of the red car"`. Any
  other run ignores `subject`;
- `previz` holds its options: `lighting: true` also follows the clip's
  lighting direction and lighting changes (default `false`); `sound` is
  `"clip"` (keep the clip's own sound) or `"generated"` (the engine makes
  environmental and action sounds, no music), and left out it is the clip's
  sound when the clip has an audio track and generated when it has none. An
  engine from before the sound choice refuses `previz.sound` with
  `400 validation_error`.

```json
{
  "videoUrl": "https://example.com/previz.mp4",
  "clipKind": "previz",
  "previz": { "lighting": true },
  "roles": [
    { "kind": "person", "name": "the pink model", "subject": "the detective", "images": ["https://example.com/detective.png"] },
    { "kind": "product", "name": "the blue box on the table", "subject": "a delivery parcel", "images": ["https://example.com/parcel.png"] }
  ],
  "postPrompt": "At night, in the rain.",
  "resolution": "720p"
}
```

It runs on Nodaro Prism only, never as a draft, and has no Full Quality (run
it again at the resolution you need). The job keeps `clipKind` and `previz`
in `input_data`. Refusals, on the run and the estimate: `403
previz_not_available` (not accepted here: send an ordinary clip), `400
previz_needs_prism` (Nodaro Pulse), `400 previz_not_for_trends`, `400
previz_no_draft`, `400 previz_role_needs_locator` (a role with pictures and no
name) and `400 previz_needs_clip_kind` (`previz` without `clipKind:
"previz"`); a Full Quality asked of such a run answers `409
previz_no_full_quality`.

**The Advanced options on the Video Remake page.** The Video Remake page
offers two of the body's fields, `prepareReferences` (see Reference
preparation below) and `prePrompt`, only under its Advanced options, which
stay hidden unless Nodaro turns them on. `GET /v1/video-remake/advanced` (public, no sign-in
needed) answers `{ show: boolean }`, so an app built on this API can show or
hide the same options. It describes the page only: every run and estimate
takes `prepareReferences` and `prePrompt` as described here, whatever it
answers. The answer may be up to a minute old.

**The art styles the Video Remake page offers.**
`GET /v1/video-remake/art-styles?locale=<id>` (public, no sign-in needed)
lists the art styles the Video Remake page's art style picker offers, in its
order, so an app or a menu can show the same list:

```json
{ "data": [{ "id": "anime", "label": "Anime", "clipUrl": "https://…", "stillUrl": "https://…" }] }
```

`id` is what a run takes as `direction.style` (an id of the `style` picker
catalog). `label` is the style's name in `locale`, a Nodaro language id (`he`,
`ja`, `ko`, `pt-BR`, …): English when `locale` is left out, is not one of
Nodaro's languages, or the language does not name the style. `clipUrl` is a
short clip of real footage wiping into the style and `stillUrl` a still frame
cut from it, both absolute `https` addresses. The list is the styles of the
`style` picker catalog that are offered for video, hold up as a restyle of
filmed footage and have such a clip. It is empty (`{ "data": [] }`) on a
deployment that does not show Nodaro's previews, or one without Video Remake
or its art styles. It lists what the picker shows: whether a run takes an art
style on an engine is `style-choice`'s to say (above). The answer may be up to
five minutes old.

**Before-and-after previews.**
`GET /v1/video-remake/previews?locale=<id>` (public, no sign-in needed) lists
the before-and-after previews Nodaro's pages show of what Video Remake does,
in their order, so an app or a menu can show the same ones:

```json
{ "data": [{ "id": "…", "kind": "restyle", "title": "…", "caption": "…", "sourceUrl": "https://…", "resultUrl": "https://…", "sweepUrl": "https://…", "stackedUrl": "https://…", "posterUrl": "https://…", "stackedPosterUrl": "https://…", "href": "/video/remake?art-style=anime" }] }
```

`kind` says what the preview shows Video Remake doing: `restyle`, `motion`,
`object`, `background` or `edit`. `title` and `caption` are in `locale`, a
Nodaro language id (`he`, `ja`, `ko`, `pt-BR`, …): English when `locale` is
left out, is not one of Nodaro's languages, or the language has no copy for
the preview. `sourceUrl` is the original clip and `resultUrl` the remade one;
`sweepUrl` shows the original wiping into the result, and `stackedUrl` the
original above the result, frame for frame. Every clip is silent and 16:9.
`posterUrl` and `stackedPosterUrl` are still frames of `sweepUrl` and
`stackedUrl`, to show before a clip plays or instead of it. `href` is the page
of the Nodaro tools site the preview leads to, as a path (`/video/remake`, or
`/video/remake?art-style=<id>` for a restyle). Every address but `href` is an
absolute `https` address. It is empty (`{ "data": [] }`) on a deployment that
does not show Nodaro's previews, or one without Video Remake. The answer may
be up to five minutes old.

**`faceMasking`** (sent by older clients) is accepted and ignored.

**Face check.** On an engine where Nodaro checks faces (not on every engine
yet), a run's result may be checked before it is delivered. If a face in it
was not replaced, that result is discarded and made again; the video is
charged once only, however many times it was made. If the faces still cannot
be replaced, the run fails with "The video engine rejected some faces in this
clip. Try a different clip." and the video is not charged.

**Fixed references.** `references` (at most 5) are things the video should
show that no role replaces, each `{ images, line }`: 1–3 images of ONE thing
and the line that says what it is (1–500 characters, e.g.
`"the glass she drinks from"`). `{image}` in a line stands for that
reference's first image (`"Use {image} for the sky"`); a line without it gets
it appended. They are used as given (never prepared), and their images count
toward the 30. A reference alone is enough for a run: no role needs images.

**Reference preparation.** Unless `prepareReferences` is `false`, Nodaro first
prepares each person, pet and product role's pictures. It costs extra credits
(`breakdown.references`), charged when it runs even if the video then fails.
It adds about a minute, and falls back to your own pictures for a role it
could not prepare. Locations are not prepared.

The quote names two totals. `totalCredits` is what is held when the run
starts; `expectedCredits` is the charge the run is expected to come to, never
above `totalCredits`. On Nodaro Prism the hold covers the longest video
the run can make, and the final charge is expected to come out lower, at
about `expectedCredits`; `settlesLower: true` says so. On Nodaro Pulse the two totals are equal and
`settlesLower` is `false`: Pulse renders exactly the length asked for. The run
is charged what it actually costs. `breakdown` names the quote's parts, for
display only: `base` (the run itself), `references` (the reference
preparation, 0 when it is off or there is nothing to prepare), `motion` (what
the video holds; on Pulse what it costs), `motionExpected` (what the video is
expected to be charged, never above `motion`; Prism only), `privacy` (a part
of the run, for display: in both totals when it is part of every run, in
neither when it is the conditional second attempt, `privacyCredits`), and
further parts of the run (`prompt`, `referenceAudio`), each named only when it
applies to the run (other parts may appear). `motion` and `motionExpected` are
alternatives, so read the totals, never the sum. `privacyCredits` is credits
charged only if the run needs a second attempt; it is in neither
`totalCredits` nor `expectedCredits`, and starting the run needs credits for
both the hold and it (`402 insufficient_credits` otherwise). `engine` is the
engine the quote is for. A completed job's output carries
`privacy: { applied, reason }`: whether that part applied to this run, with a
short reason code.

**Repeats.** Send the same `Idempotency-Key` (8–200 characters) when you
retry a run. A repeat within the credit guard's dedup window (about 10 s)
answers `200 { jobId, deduped: true }` with an `X-Dedup-Hit: 1` header; a
later one answers `202 { jobId }` with the first run's job. Either way nothing
new is started or charged. Without a key every request is a new run.

Refusals, all before anything is charged (bodies are
`{ error: { code, message } }`):

| Status | `code` | When |
|---|---|---|
| `400` | `validation_error` | The body does not validate: no role with images, no reference, no `prePrompt` or `postPrompt` and no art style ("Add images to at least one role, a fixed reference, a pre or post prompt, or an art style (Flex on Nodaro Prism)."; an art style counts only where `styleOnly` is answered `true`, and an engine from before style-only runs words this message without it), more than 5 references, a reference with no image or more than 3, more than 15 roles in all ("At most 15 roles in all (people, pets, products and places together)."), more than 3 images on a role, more than 30 images sent in all ("At most 30 images in all."), `draft: true` with `resolution` `"720p"` or `"1080p"` ("Draft is 480p only."), a `prePrompt` or `postPrompt` over 4,000 characters, an invalid `origin`, or a `style` other than `"precise"` or `"motion"`. |
| `400` | `draft_unsupported` | `draft: true` with `engine: "nodaro-pulse"`, which has no draft. |
| `400` | `resolution_not_offered` | A `resolution` the engine choice does not offer on this deployment (see The size delivered). The error's `offered` lists the sizes it does, smallest (the default) first. |
| `400` | `resolution_unsupported` | `resolution: "480p"` with `engine: "nodaro-pulse"`, where the deployment's engine does not deliver resolutions yet. |
| `400` | `output_format_unsupported` | A MOV output asked of `engine: "nodaro-pulse"`. |
| `400` | `too_many_images` | More than 10 images in an `engine: "nodaro-pulse"` run, across every role and fixed reference. |
| `400` | `place_roles_need_names` | Two location roles with the same `name`. An unnamed location role is "the setting", so two unnamed ones collide: give each its own name, saying which setting of the video it replaces. A previz clip (`clipKind: "previz"`) takes several location roles too, each named by the words its set is found by. |
| `400` | `raw_reference_token` | A role's `name` or `previewName`, a reference's `line`, the `prePrompt` or the `postPrompt` contains a raw reference token (`{image:`, `{video:` or `{audio:`, in any case). |
| `400` | `invalid_role_mention` | `prePrompt` or `postPrompt` mentions `{role:N}` with N outside 1..`roles.length`. N counts every role in `roles`, empty ones included (`{role:1}` is `roles[0]`). Also any `{role:N}` in a reference's `line`: a line describes the thing itself. |
| `400` | `unsafe_url` | `videoUrl`, a role image or a reference image is not a public http(s) address. |
| `400` | `video_unreadable` | The clip's length could not be read (not a playable video). |
| `400` | `clip_out_of_range` | The clip is shorter than 4 s or longer than 30 s (where `style-choice` answers `shortClips: true`, shorter than 2 s; with a part of the clip or a preview where it answers `portion: true`, a source over 30 s is judged by the part or the preview instead, up to `source_too_long`; where it answers `longClips`, a whole run on Nodaro Prism with the Precise style takes a source up to `longClips.maxSourceSec`, see Long clips above). |
| `400` | `long_clip_too_long` | A whole run that would be made in parts (Nodaro Prism, the Precise style, where `style-choice` answers `longClips`) whose source is longer than `longClips.maxSourceSec`. |
| `400` | `portion_unavailable` | `portionStart` or `portionSec` where this deployment does not run a part of the clip (`style-choice` answers `portion` false or leaves it out). |
| `400` | `portion_incomplete` | One of `portionStart` and `portionSec` without the other. |
| `400` | `portion_with_preview` | A part of the clip with `preview: true`: a part is an ordinary run, not a preview. |
| `400` | `portion_not_for_trends` | A part of the clip on a trend run. |
| `400` | `portion_out_of_range` | The part does not fit the clip (`portionStart` + `portionSec` past its end), or its length is outside a run's limits. |
| `400` | `source_too_long` | A source clip over 10 minutes. |
| `400` | `long_source_unpriceable` | A source clip over 30 s whose length could not be read to price the part. |
| `400` | `unnamed_role_needs_picture` | A person, pet or product role with no `name` (left out or empty) and no image: an unnamed role is named by its first picture, so it needs one. |
| `400` | `role_name_required` | A trend run with an unnamed role: a trend's roles are always named (only a direct run's may leave `name` out). |
| `400` | `no_roles_in_preview` | A preview that would change nothing, judged on what it sends: no role kept in it (`inPreview` not `false`) that has images, no fixed reference, no `prePrompt` or `postPrompt` and no art style. Each of those counts, so a preview with every role left out is still run when it has a reference, a prompt or, where `styleOnly` is answered `true`, an art style (an engine from before style-only runs refuses that last one, with a message that does not name an art style). "The preview would change nothing: keep a role with images in it (inPreview), or add a fixed reference, a pre or post prompt, or an art style (Flex on Nodaro Prism)." |
| `400` | `prompt_too_long` | The prompts are too long for this run once their `{role:N}` mentions are read as role names, so prompts within their own 4,000 characters can still add up past the engine's limit (Nodaro Pulse: 8,000 characters in all). Many roles or long role names count toward it too; shorten them. |
| `400` | `clip_too_long_for_style` | `style: "motion"` only: a full run (not a preview) whose clip is over 27.9 s (on Nodaro Pulse, once cut to whole seconds), on an engine whose Motion runs have that limit at the moment. "This clip is too long for Motion. Use a shorter clip or choose Precise." |
| `400` | `prompt_parts_not_allowed` | The body sends `promptParts`: only the Nodaro platform itself may. |
| `400` | `prompt_style_not_allowed` | The body sends `promptStyle`: only the Nodaro platform itself may. |
| `400` | `preview_out_of_range` | A preview runs past the clip's end (`previewStart` + 4 must be at most the clip's length). |
| `401` | `unauthorized` | No authenticated user. |
| `402` | `insufficient_credits` | Your credits cannot cover the run (`POST /v1/video-remake` only; with a `privacyCredits` in the quote, the hold plus it). In a workspace the cap that refused it may answer instead: `budget_exceeded`, `member_cap_exceeded` or `user_allowance_exceeded`. An account that never bought anything is not refused for that: the [free-credit video limits](features/free-credits.md#video-on-free-credits) do not apply to a Video Remake run or its Full Quality. An account that may still take its [first Remake on us](#first-remake-on-us) is not refused either when the run is one the offer covers. |
| `402` | `first_remake_in_progress` | Any run, on any route, while your [first Remake on us](#first-remake-on-us) covers part of a run still going: your credits are held for it. Start the run again once it has finished. |
| `402` | `first_remake_option_locked` | `POST /v1/video-remake` only: your credits cannot cover the run, your [first Remake on us](#first-remake-on-us) would, but the run is not one it covers (a 4-second preview delivered at 720p on Nodaro Prism or Nodaro Pulse, estimated at under 800 credits<!-- credits: n/a -->; see [First Remake on us](#first-remake-on-us)). Carries `required` and `balance` like `insufficient_credits`. Add credits, or run a covered preview. |
| `404` | `not_found` | `sessionId` names a session you may not use (`POST /v1/video-remake` only). |
| `409` | `resolution_unavailable` | A `resolution` the engine choice offers that this request cannot have (both routes): choose a smaller one. |
| `422` | `job_blocked` | The request was blocked by the job policy (`POST /v1/video-remake` only). |
| `503` | `host_too_old` | This platform version cannot run Video Remake (both routes). |
| `503` | `estimate_unavailable` | The price cannot be quoted right now (`/estimate` only); try again shortly. |

### First Remake on us

An account that has never bought anything — no credit pack and no paid
subscription, now or before (a free trial that ended unpaid is not a
purchase) — gets its **first** Video Remake run even when its credits cannot
cover the run's price. The run is priced, held and charged
exactly as any run; the offer only covers the part of the price the
account's credits do not, and when the run finishes the balance is 0 (or a
little above when a step settles lower than its hold). A direct
run and a [trend run](#13g-trends-cloud-edition) are both Video Remake runs.

- **The runs it covers:** a 4-second preview (`preview: true`) delivered at
  720p, on Nodaro Prism or on Nodaro Pulse (`resolution: "720p"`, or left out).
  A Nodaro Prism draft preview (`draft: true`, 480p) is covered too. Where the
  deployment's engine does not deliver resolutions yet (an empty `resolutions`
  in the style choice), and on a trend whose page does not say
  `deliveredResolution`, `resolution` is the engine's size and the covered runs
  are Nodaro Prism at 480p and Nodaro Pulse at 720p. Everything else in the run is allowed: its roles, pictures, style,
  art style and every extra step, as long as the run stays under the price limit below.
- **Only a run estimated at under 800 credits<!-- credits: n/a -->.** The
  estimate's `expectedCredits` (the "about" figure shown for the run) must be
  below 800. A covered preview whose roles and steps bring it to 800 or more is
  answered as any other run the offer does not cover (`402
  first_remake_option_locked`). This also bounds what the offer can cover in
  one run. A run whose estimate carries no `expectedCredits` is held to its
  `totalCredits`.
- **It is your first run, needed or not.** Your first Video Remake run that
  finishes uses the offer, also when your credits paid all of it (the offer
  then covered nothing). A first run your credits can pay is paid with them,
  as any run.
- **A Full run on Nodaro Prism at 720p is not covered.** The offer covers the
  Economy run (`quality` left out, or `"economy"`): a request that names
  `quality: "full"` there is answered as any other run the offer does not
  cover (`402 first_remake_option_locked`).
- **The offer's credits are held for that run alone.** They are not added to
  your balance: only the run's own steps draw on them, and only for what your
  own credits cannot pay (your credits are used first).
- **While the offer covers part of a running run, your credits serve that run
  alone.** Any other run you start meanwhile is refused with `402
  first_remake_in_progress` ("Your first Remake is running on your credits.
  Try again when it has finished."), so it cannot leave the Remake short. This
  ends as soon as the run has drawn the whole offer, or finishes. A first run
  your own credits pay for entirely holds nothing back, and a run paid by a
  workspace is never refused for it.
- **What is left goes back.** The run holds its quote and is usually charged
  less (`settlesLower`). What a step leaves unused goes back to the offer, and
  once the run's last charge settles the part of the offer it did not need is
  dropped, so your balance ends at 0 (or a little above), never below.
- **A first run that fails costs you nothing.** When the run that took the
  offer fails (`status: "failed"`), everything your own credits paid in it —
  its fee, every step it ran (a prepared reference picture, for example), an
  overrun of a step's hold included — goes back to your balance, to the
  credits it came from, once its last charge has settled. Your balance is then
  what it was before the run (plus any credits that arrived meanwhile), your
  credit history shows one `refund` row per charge given back, and the run's
  job reads `credits_charged: 0` with `credit_status: "refunded"`
  (`GET /v1/jobs/:id`, `GET /v1/jobs`). This happens for at most 3 failed first
  runs per account (the deployment may set another number, or turn it off);
  after that, a failed first run keeps what its finished steps cost, as any
  run. It applies only to a run estimated at under 800 credits<!-- credits: n/a -->
  (its `expectedCredits`, the offer's price limit): a first run estimated at
  800 or more, which only your own credits can pay, keeps what its finished
  steps cost when it fails, as any run, and does not count toward the 3.
  Whatever the offer had not spent is dropped. If the offer paid nothing
  yet, the run does not use it and your next run can. If it had already paid
  for part of the run (a step the run had sent out billed itself), the offer
  is used.
- **A first run you cancel.** It keeps what its finished steps cost your own
  credits, as any run; whatever the offer had not spent is dropped, and the
  offer is used or left for your next run by the same rule as a failed run.
- **A run whose last step never settles.** One still open 24 hours after the
  run ended is closed then: the offer is used if that step drew on it, the
  step, when it settles, gives back only what your own credits paid, and the
  run is not given back as a failed first run is.
- **Until the offer has ended, the run cannot be moved to the Trash or
  deleted** — also a cancelled run, while a step it started is still
  finishing: `DELETE /v1/jobs/:id` answers `409 first_remake_run_active`, and
  deleting the workflow or project that holds it (`DELETE /v1/workflows/:id`,
  `DELETE /v1/projects/:id`) answers `409 first_remake_run_held`. Once the run
  and its steps have finished, both work as usual. Deleting your account is
  never refused.
- **In your credit history** the offer is one grant row when the run ends
  (`first_remake_cover`, under the `grant` kind of `GET /v1/credits/history`):
  what the offer paid for that run, naming its job. Your balance does not move
  with it. A failed first run given back adds its `refund` rows, each naming
  the job it was charged for.
- Only your own credits: a run paid by a workspace or by a deployment's single
  payer is never covered.

While the offer is yours to take:

- `GET /v1/user/credits` carries `firstRemakeOffer: { status, allowed, allowedDelivered? }` —
  `status` is `"available"`, `"in_use"` while a run holds it, or
  `"needs_claim"` while the account has not claimed its
  [signup credits](features/free-credits.md) yet: it gets the offer once it
  does, and until then no run is covered (the estimate carries no
  `firstRemakeOffer`, and a run its credits cannot pay is refused with `402
  insufficient_credits`).
  `allowedDelivered` lists the runs it covers by the size delivered
  (`[{ engine: "nodaro-prism", resolution: "720p", preview: true }, { engine: "nodaro-pulse", resolution: "720p", preview: true }]`):
  read it for requests that name the size delivered. It is present only where
  the deployment's engine delivers resolutions. `allowed` names the same runs
  by the engine's size, the size an engine without delivered resolutions takes
  (`[{ engine: "nodaro-prism", resolution: "480p", preview: true }, { engine: "nodaro-pulse", resolution: "720p", preview: true }]`).
  It is absent once the offer is used, or after any purchase. The Video Remake
  page offers only those runs while it is present; the others are shown and
  disabled until the account has credits.
- `POST /v1/video-remake/estimate` and `POST /v1/trends/:slug/estimate` carry
  `firstRemakeOffer: { allowed, coverCredits }`: whether this request is a
  covered run (its options are covered, and its `expectedCredits` is below
  800<!-- credits: n/a -->), and the credits the offer would cover of this quote — its
  `totalCredits` plus `privacyCredits` and `referencesRetryCredits`, less your
  balance (0 when your balance covers it, or the run is not covered).
- A run that needs the offer but is not a covered run is refused with `402
  first_remake_option_locked` (see the refusals above).

### Full Quality

A finished Nodaro Prism DRAFT run (a Video Remake or trend run made
at 480p with `draft: true`) can be finished at Full Quality: the same take
re-rendered at 1080p, at the clip's length, with the clip's audio, as
a new job linked to it. The draft itself stays.

Only a draft has one. A plain run (a 480p run made without `draft: true`
included) is refused with `409 not_a_draft`; to finish a 480p take at 1080p
later, make it with `draft: true`. Nodaro Pulse makes no drafts, so it
has no Full Quality: run it again at 1080p instead. A Pulse Full Quality made
before that changed stays listed as a run of its own.

The quote's `kind` is `"same-take"` (an older server leaves it out: a same
take; `"new-take"` was Pulse's). It is available for 7 days after the draft completed
(SDK: [`client.videoRemake.fullQuality`](./sdk-reference.md#clientvideoremake),
MCP: [`estimate_full_quality` / `full_quality`](./mcp/tools.md), CLI:
`nodaro video-remake full-quality estimate|run`).

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/video-remake/:jobId/full-quality/estimate` | Quote it. Free: nothing is created or reserved. Returns `{ kind, totalCredits, breakdown, availableUntil, renderReused }`. |
| `POST` | `/v1/video-remake/:jobId/full-quality` | Start it. Returns `202 { jobId }`, or `200 { jobId, existing: true }` when this run's Full Quality is already running or done (nothing new is started or charged). Optional body `{ sessionId }`. |

`:jobId` is the draft's job id. The quote
is `totalCredits`: `breakdown.base` (the Full Quality run itself)
plus `breakdown.motionHd` (the 1080p render of the draft's take).
`renderReused` is `true` when an earlier
failed try of this draft already finished that render: it is reused, and only
the finishing is charged (an older server leaves `renderReused` out and answers
`motionHd` 0 instead). `availableUntil` is when the 7 days end. Quote first:
the price depends on the draft. The quote does not look for a Full Quality
already running; when one is, the start answers it (`existing: true`) free.

One Full Quality per draft: the job is keyed by the draft, so a repeated or
concurrent request answers the same job, and a client `Idempotency-Key` is
not used. A failed or cancelled one may be asked again, a few times. The new
job keeps the draft's `origin`; `sessionId` files it in a session of yours.

Refusals, all before anything is charged (bodies are
`{ error: { code, message } }`). Only `full_quality_pending` ends on its own
(its body also carries `retryable: true`); tell it from the final
`full_quality_unavailable` by its code:

| Status | `code` | When |
|---|---|---|
| `401` | `unauthorized` | No authenticated user. |
| `402` | `insufficient_credits` | Your credits cannot cover it (start only). In a workspace the cap that refused it may answer instead: `budget_exceeded`, `member_cap_exceeded` or `user_allowance_exceeded`. |
| `404` | `not_found` | Not your job, or not a Video Remake run; also a `sessionId` you may not use (start only). |
| `409` | `not_completed` | The run has not finished. |
| `409` | `not_a_draft` | The run is not a Nodaro Prism draft: a plain run (480p made without `draft: true` included; make a draft with `draft: true`), or any Nodaro Pulse run (Pulse makes no drafts: run it again at 1080p). |
| `409` | `full_quality_pending` | **Not final — try again later** (`retryable: true`): an earlier try of this run's Full Quality is still in progress, or has not started yet. |
| `409` | `full_quality_unavailable` | **Final:** the run cannot be finished at Full Quality — nothing kept to re-render, no readable completion time, or this run cannot be finished at Full Quality. On the start only, also when every try failed ("failed too many times") or no try can be started for this run. |
| `409` | `long_clip_no_full_quality` | The run was a clip longer than 30 s made in parts (see Long clips above): it has no Full Quality yet. Run it again at the resolution you want. |
| `409` | `unchanged_no_full_quality` | The draft's video came back unchanged (its `output_data.unchanged`; a trend run's `unchanged`): there is nothing to finish. Run it again with the change described differently, or, for a trend run, with another photo. |
| `410` | `draft_expired` | More than 7 days after the draft completed, or the draft can no longer be finished at Full Quality. |
| `422` | `job_blocked` | The request was blocked by the job policy (start only). |
| `503` | `job_read_failed` | The draft could not be read just now (`retryable: true`); try again. |
| `503` | `estimate_unavailable` | The 1080p render cannot be quoted right now; try again shortly. |
| `503` | `host_too_old` | This platform version cannot run Full Quality. |

### Side by side

`POST /v1/video-remake/:jobId/side-by-side` makes one
MP4 of a finished run's original clip and its result together, for showing the
change:

- **The original** is the exact stretch of the clip the run was made from (a
  preview's 4 seconds from its start, a Nodaro Pulse run's cut, else the whole
  clip; a Full Quality version's is its draft's), at the result's size and frame
  rate. A clip of another shape is fitted inside its half (black around it),
  never stretched or cropped.
- **The size**: each half is the result's own size, up to the pixels of a
  1080p picture (1920 × 1080, or 1080 × 1920 for a tall run). A larger result
  (a 4K Precise run) is scaled down to that, its shape kept, so a 3840 × 2160
  run gives a 1920 × 2160 file. `width` and `height` in the answer are the
  file's.
- **The layout** follows the result's shape: a run wider than square is
  stacked, the original on top; a square or tall run sits side by side, the
  original on the left.
- **The length and sound** are the result's: every frame of it, with its own
  sound track. Each half carries a small label, "Original" and "Remake" (in
  English, whatever the language of the page).
- **The quality** matches the result's: H.264 at twice the result's picture
  bitrate (two halves of its size; a half scaled down gets its share of that by
  area), 4:2:0.

It is free. The file is rendered in the background: the first call answers
`202 { data: { status: "making" } }` (or `"waiting"` while another of your runs
is rendered first, one at a time per account); call again every few seconds
until it answers `200 { data: { status: "ready", url, fileName, width, height,
layout } }`. Once made, the file is kept with the run, so a later call answers
`200` at once. Calls are limited to 60 a minute
per account.

| Status | `code` | When |
|---|---|---|
| 403 | `insufficient_scope` | A developer app's token without `jobs:read`, or with no `:write` / `:execute` scope. Signed-in sessions and personal API tokens are not scoped. |
| 404 | `not_found` | No such run of yours (or it is in the Trash). |
| 409 | `side_by_side_unavailable` | `reason`: `not_video_remake` (another kind of job), `not_finished` (not finished, or no video), `trend_run` (a trend run: its original is the trend's), `no_clip` (the original clip is not available). |
| 500 | `side_by_side_failed` | The render failed. Ask again in a moment. |

SDK: `client.videoRemake.sideBySide(jobId)`.

## 13g. Trends (Cloud edition)

A trend is a ready-made [Video Remake](#13f-video-remake-cloud-edition) recipe: a
short clip with slots (the people, pets, products and place you can replace).
Fill its slots with your own pictures and run it to get the clip back with
them in it. The routes are part of Nodaro Cloud and answer 404 on self-hosted
installs (SDK: [`client.trends`](./sdk-reference.md#clienttrends), MCP: the
[`list_trends`, `get_trend`, `estimate_trend` and `run_trend`](./mcp/tools.md) verbs).

Only **published** trends exist here: a draft, an unpublished, an archived or
an unknown slug is a `404` on every route.

In **Admin → Trends**, Face masking supports depth blur on a Faces hidden
depth fill or a Full depth map, before colouring and mesh drawing. With the
face mesh on, admins can select a preset or choose individual mesh layers.
After changing either control, make and approve a new mask before publishing.
The new options require support in both the platform and the Video Remake engine.

**Guests read the catalog.** `GET /v1/trends`, `GET /v1/trends/tags` and
`GET /v1/trends/:slug` take no credential, so an app can show every published
trend to a visitor and ask them to sign in only to run one. A guest gets the
same published data with `isFavorite: false`; `favorites=1` is an account read
and answers `401`. The server keeps a guest's answer for the next guest until
the catalog changes (a search, `q`, is never kept), so a change shows within
seconds. Cache headers:

- A guest whose language came from `Accept-Language`:
  `Cache-Control: private, max-age=60` (`Vary: Accept-Language, Authorization`).
  Only the browser keeps it, since a shared cache keyed by the address would
  serve one language to everyone.
- A guest who names the language with `?locale=`:
  `Cache-Control: public, max-age=60` (`Vary: Authorization`), so a shared cache
  may keep it. A deployment that drops its edge's copies on every change to the
  catalog (`CLOUDFLARE_API_TOKEN`, [deployment](./deployment.md)) sends
  `public, max-age=60, s-maxage=86400` instead: the edge keeps it a day. For
  guests, pass `locale`.
- Signed in: `Cache-Control: private, no-store`.

Each of the three allows 60 requests a
minute per address for a guest, and per account when signed in (`429`
`rate_limit_exceeded` past it). A request with an invalid or expired token is
answered as a guest. Every other route below needs a signed-in caller.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/trends` | The catalog, in the catalog's own order: `{ data: TrendCard[], next }`. Each card is `{ id, slug, name, description?, tags, badges, cover, original?, examples, needs, durationSec, isFavorite }`: `cover` is the first example, else the original; `original` is the original's display copy `{ videoUrl, posterUrl?, width, height }` (the same address as the page's `original`, absent on a version without one); `examples` is every example's video in order, `{ videoUrl, posterUrl?, width, height }` each, without the pictures its slots used (those are on the page; `[]` on a trend with only its original). Every video (`cover`, `original`, each of `examples`, and the page's `original` and `examples`) may also carry `webUrl` and `webSizeBytes`: a light copy the platform made for playback (H.264 ~2.5 Mbit/s, AAC 160 kbit/s), to play as it is with no CDN transform, and its size in bytes; both are absent until it is made (a version published before it), and `videoUrl` is then the one to play. A trend can hide its original clip: its `original` is then its first example, and `examples` starts from its second example, so the original clip is never sent. Query: `q` (search), `tag`, `favorites=1` (only yours), `locale`, `cursor`, `limit` (1–60, default 30). |
| `GET` | `/v1/trends/:slug` | A trend's page: `{ data: TrendDetail }` (its original, slots, examples, preview length, `engine` and `resolutions`). `original` is the clip every run starts from, as you may show it: `{ videoUrl, posterUrl?, width, height, durationSec, previewStartSec? }`, a browser-safe (H.264 MP4) copy, with where the 4 s preview starts when the trend has one (`0` included). `examples` may be empty (a trend with only its original); the card's `cover` is then the original. On a trend that hides its original clip, `original` is its first example (that example's video, poster, size and length, with the trend's own `previewStartSec`) and `examples` starts from its second example; the original clip is never sent. `engine` is the engine every run of the trend uses (`"nodaro-prism"` or `"nodaro-pulse"`, with its name in `engineName`: "Nodaro Prism" or "Nodaro Pulse"; the trend chooses it, never the person running it), and `resolutions` the resolutions a run may ask for, its default first: `["480p", "720p", "1080p"]` on Nodaro Prism (480p is plain; a run makes a draft only with `draft: true`), `["720p", "1080p"]` on Nodaro Pulse (no draft). Where the page says `deliveredResolution: true`, `resolutions` are instead the sizes a run is delivered at for the trend's engine choice on this deployment, exactly as [`GET /v1/video-remake/style-choice`](#13f-video-remake-cloud-edition) lists them in its `resolutions` (for example `["720p", "1080p", "4k"]`), and a run's `resolution` names the size the video comes back at; without the field (and from a server before it) the sizes are read as listed above. Each slot is `{ key, label, kind, required, hint?, hintImageUrl?, defaultImages?, emptyFill?, chips, defaults? }` (`hintImageUrl`: a picture of who or what the slot is in the original; `defaultImages`: an optional slot's original look, 1–3 https pictures of that role as it is in the original, the ones a run sends for it when you leave it empty; on a trend that hides its original, the pictures of the example shown as its `original` for that slot (the slot's own are never shown there); absent on a required slot; `emptyFill`, on an optional slot only: what a run takes when you leave it empty, `"default"` its original look, `"example"` the chosen example's pictures for it (none when that example has none: then it stays as in the original), or `"original"` no pictures, the role as in the original): `chips` lists the chips you may set on it, in the kind's order (`[]` = none, so show no chips row), and `defaults` the starting value of those. Query: `locale`. |
| `POST` | `/v1/trends/:slug/estimate` | Quote a run before starting it. Free. Returns `{ data: { expectedCredits, holdCredits, engine, engineName, breakdown, privacyCredits?, firstRemakeOffer? } }` (`firstRemakeOffer`: see [First Remake on us](#first-remake-on-us)): `holdCredits` is reserved when the run starts, `expectedCredits` is what it is expected to be charged. `engine` is the engine the run was priced on, the trend's own (`"nodaro-prism"` or `"nodaro-pulse"`, as on its page), with its name in `engineName` ("Nodaro Prism" or "Nodaro Pulse"). `breakdown` names the quote's parts for display only (some sit outside the totals: read the totals, never the sum). `privacyCredits`, on some trends: credits charged only if the run needs a second attempt; in neither `expectedCredits` nor `holdCredits`; 0 when none can apply. |
| `POST` | `/v1/trends/:slug/runs` | Start a run. Returns `202 { data: { jobId } }`; follow the job like any other (`GET /v1/jobs/:id`). Takes an `Idempotency-Key`: a repeat with the same key answers with the first run's job and starts nothing new. |
| `GET` | `/v1/trends/runs` | Your trend runs, newest first: `{ data: TrendRun[], next }`. Query: `trend` (a slug), `cursor`, `limit` (1–60, default 30). A run stays readable after its trend moves on to a new version, is unpublished or is archived. |
| `GET` | `/v1/trends/runs/:jobId` | One of your trend runs, in the same shape: `{ data: TrendRun }`. `404` for a job that is not your own trend run (another user's, a step inside another job, any other kind of job). |
| `GET` | `/v1/trends/tags` | The tags in use on published trends, most used first: `{ data: [{ tag, label, count }] }`. `label` is in `?locale=` (as below), else English, else the tag itself; pass `tag` to `GET /v1/trends?tag=`. |
| `PUT` | `/v1/trends/:slug/favorite` | Add the trend to your favorites. `204`. |
| `DELETE` | `/v1/trends/:slug/favorite` | Remove it from your favorites. `204`. |

Names, descriptions, slot labels and hints come in `?locale=` when it is a
platform language, else your profile's language (a guest: the first platform
language the request's `Accept-Language` asks for, by its weights; `pt` or
`pt-br` reads as `pt-BR`), else English.

The estimate and run body is
`{ slots, example?, details?, preview?, resolution?, draft?, sessionId?, projectId?, origin?, previewJobId? }`:

- `slots`: slot key → `{ images?, …chips }`, 1–3 images per slot. Every
  required slot needs images; an optional slot left out uses its original look
  (the slot's `defaultImages` on the trend's page) when it has one, whatever
  its kind (the slot records `fromDefault: true`). Without one, a person takes
  the pictures of example `example` (1-based, numbering the examples as the
  trend's page lists them in `examples`; default 1), or stays as in the
  original when that example has none for it (`fromExample: false`), and a
  place, product or pet stays as in the original. On some trends an optional
  slot left out never takes an example's pictures: it takes its `defaultImages`
  if set, else stays as in the original, and the run records `example: 0`. A trend that hides its original clip fills every
  optional slot left out, whatever its kind, with the pictures of the example
  shown as its `original` for that slot (its `defaultImages` there,
  `fromDefault: true`), whatever `example` names, or none. On a trend with
  no example, leave `example` out: a slot with no original look then stays as
  in the original, and the run records `example: 0`. On a trend that hides its original clip, the
  page's `original` is the trend's own first example and its `examples` list
  starts after it: `example` still numbers that list (`1` is its first entry),
  and leaving `example` out names the example shown as the original. The chips are the ones the slot's
  `chips` lists (of its kind's own: a person `body` / `outfit` / `hair` /
  `face`, a pet `body` / `coat`, a product `shape` / `finish`, a location
  none), each `"new"` (from your pictures) or `"original"` (as in the clip). A
  chip the slot does not list is fixed by the trend (at its default, else
  `"new"`); sending it is refused with `chip_not_offered`. `face` is listed
  only on a trend that offers it and only where the engine keeps faces: from
  the picture (`"new"`) or from the video (`"original"`, the person keeps
  their own face; use it to change only clothes, hair or build). A run that
  keeps one person's face while another person takes a new one can be refused
  with `400 role_face_with_stored_mask` when the trend cannot run that mix of
  faces; set Face to `"new"` for everyone, or keep every
  face.
- `details`: your own words, at most 1,000 characters; mention a slot as
  `{slot:<key>}`.
- `preview: true` runs 4 seconds (only when the trend's `previewSec` is 4).
- `resolution`: one of the trend's `resolutions`, default its first
  (`"480p"`, or `"720p"` on a Nodaro Pulse trend; on a trend whose page says
  `deliveredResolution`, its first size delivered); another is a `400`
  `resolution_unsupported`. `"4k"` is a size only on a trend with
  `deliveredResolution` (elsewhere a `400` `validation_error`). `draft`
  (default `false`, so a 480p run is plain): `true` makes a 480p draft whose
  same take [Full Quality](#full-quality) can finish at 1080p, only on a Nodaro
  Prism trend, whatever its `resolutions` list (leave `resolution` out or send
  `"480p"`; another is a `400` `validation_error`); `draft: true` on a Nodaro
  Pulse or Flash trend is a `400` `draft_unsupported`.
- `sessionId`: one of your generation sessions. Accepted (one you may not
  use is still a `404`), but not yet applied: trend runs are not filed into
  sessions yet.
- `projectId`: accepted, but not used by the run today.
- `origin`: your app's slug (lowercase letters, digits and dashes), as on
  any job: the run's job carries it (`input_data.origin`, what
  `GET /v1/jobs?origin=` filters on), and records the surface you called
  from. Not a slug is a `400` `validation_error`. Without it the run has no
  origin.
- `previewJobId` (a uuid): on a full run, the `jobId` of your own completed
  preview run of this trend. The full run is then quoted and made with
  the settings that preview ended up with. Any other job (not yours, another trend's,
  not a preview, not finished) is ignored, without an error.

An OAuth app needs `jobs:read` to read, `workflows:execute` to estimate or
run (plus `assets:write` to pass a `sessionId`), and `assets:write` for
favorites.

**Preview source.** Every preview of a published trend version starts from
the same clip. A run's job records what it was made from, visible through
`GET /v1/jobs/:id` as `input_data.sourceAsset` — `{ kind: "preview" | "full",
sha256?, startSec?, durationSec?, recipe? }` — with
`input_data.preparedPreview: true` on a preview made from the trend's stored
preview clip. It is copied to `output_data.sourceAsset` when the run
completes. It is provenance only, names no URL, and is not part of the
`TrendRun` shape in `GET /v1/trends/runs`; a job may carry none.

Refusals (bodies are `{ error: { code, message } }`; the slot errors also
carry the slot's key as `slot`, and `chip_not_offered` the chip as `chip`). The `400`s on estimate and run come before
anything is charged:

| Status | `code` | When |
|---|---|---|
| `400` | `validation_error` | The body or a query does not validate, the `cursor` is not one this list gave, or (`/runs`) `origin` is not a slug. |
| `400` | `missing_slot` | A required slot has no images. (An optional slot left empty that nothing fills is not refused: it stays as in the original.) |
| `400` | `unknown_slot` | `slots` names a key the trend does not have. |
| `400` | `invalid_choice` | A chip the slot's kind does not take (a `coat` on a person, any chip on a location). |
| `400` | `draft_unsupported` | `draft: true` on a trend whose engine has no draft (Nodaro Pulse, or a Flash trend). |
| `400` | `resolution_unsupported` | A `resolution` the trend does not offer (480p on a Nodaro Pulse trend; on a trend with `deliveredResolution`, a size not in its `resolutions`). The message names the sizes it offers. |
| `400` | `too_many_images` | A Nodaro Pulse trend's run would send more than 10 pictures (yours, the slot's original look or the example's for slots you left empty, and the trend's own): send fewer per slot. |
| `400` | `role_name_required` | A role of the trend has no name (the trend's own data; a trend's roles are always named). |
| `400` | `chip_not_offered` | A chip of the slot's kind that the trend does not offer on that slot (not in its `chips`): the trend fixes it. Carries `slot` and `chip`. |
| `400` | `role_face_with_stored_mask` | The run keeps one person's own face (Face `"original"`) while another person takes a new one, and the trend cannot run that mix of faces: set Face to `"new"` for everyone, or keep every face. |
| `400` | `roles_keep_everything` | Every role keeps everything from the original (each chip, Face included, `"original"`): there is nothing to change. Set at least one chip to `"new"`. |
| `400` | `example_out_of_range` | `example` names an example the trend page does not list (any `example` on a trend with none; on a trend that hides its original, more than the length of its `examples`). |
| `400` | `preview_unavailable` | `preview: true` on a trend that offers no preview. |
| `400` | `invalid_slot_mention` | `details` mentions `{slot:<key>}` with a key the trend does not have. |
| `400` | `prompt_too_long` | `details` is too long for this trend; shorten it. |
| `400` | `validation_error` | (`/runs`) The `Idempotency-Key` is not 8–200 characters. |
| `401` | `unauthorized` | No authenticated user, on every route but the catalog, its tags and a trend's page (and on `GET /v1/trends?favorites=1`). |
| `404` | `not_found` | The trend is not published, or `sessionId` names a session you may not use (`/runs` only). |
| `429` | `rate_limit_exceeded` | More than 60 catalog, tag or page reads in a minute from one address (a guest) or one account. |
| `409` | `trend_unavailable` | (estimate and run) The trend's setup is out of date: it cannot run until it is updated. A retry gets the same answer. |
| `502` | `engine_error` | Video Remake answered unexpectedly (estimate and run). |
| `503` | `engine_unsupported` | This platform version cannot run trends yet. |
| `503` | `trend_unavailable` | The trend cannot be run right now. |
| `503` | `not_available` | This server has no trend catalog yet (every route but `GET /v1/trends/runs` and `GET /v1/trends/runs/:jobId`). |

When Video Remake refuses an estimate or a run, the trend routes answer
with their OWN codes and fixed messages; the engine's message and any
`issues` are never passed on:

| Status | `code` | When |
|---|---|---|
| `400` | `trend_run_rejected` | The engine refused these inputs, for any reason not listed below. |
| `400` | `clip_out_of_range` / `preview_out_of_range` / `video_unreadable` | This trend's own clip cannot be run as it is. |
| `400` | `unsafe_url` | A picture is not a public http(s) address. |
| `400` | `raw_reference_token` | `details` contains `{image:`, `{video:` or `{audio:`. |
| `400` | `resolution_unsupported` | (a trend with `deliveredResolution`) The size is not delivered for the trend's engine choice on this deployment right now. |
| `402` | `insufficient_credits` | Your credits (or a workspace cap: `budget_exceeded`, `member_cap_exceeded`, `user_allowance_exceeded`) cannot cover the run. Passed on as the engine gave it. |
| `402` | `first_remake_option_locked` | Your credits cannot cover the run and your [first Remake on us](#first-remake-on-us) would, but the run is not a 4-second preview it covers (Nodaro Prism at 480p, Nodaro Pulse at 720p; on a trend with `deliveredResolution`, a preview delivered at 720p on either), estimated at under 800 credits<!-- credits: n/a -->. Passed on as the engine gave it. |
| `409` | `resolution_unavailable` | (a trend with `deliveredResolution`) The size is offered but cannot be made for this run right now: choose a smaller one, or try again later. |
| `413` | `storage_limit_exceeded` | Your storage is full. |
| `422` | `job_blocked` | The job policy blocked the run. |
| `429` | `rate_limited` | Too many requests; try again shortly. |
| `503` | `engine_unsupported` | This platform version cannot run trends yet. |
| `503` | `estimate_unavailable` | The price cannot be quoted right now; try again shortly. |
| `502` | `engine_error` | Anything else. |

A run in `GET /v1/trends/runs` that did not finish has
`error: { code, message }`: the message is always the same fixed sentence
(the job's own failure text is never passed on), and the code is
`safety-block` or `policy-block` when the job was blocked, `credits` when the
run ran out of credits partway (it was refunded: top up, then run it again),
`input-refused` when the trend's own clip could not be run,
`request-refused` when the run was refused as it was sent (the same run is refused
again: change the images or the settings), else `cancelled` or `failed`. The
message stays the fixed sentence for every
code, `credits` included — branch on the code, not the text. A run that did
not fail or get cancelled has `error: null`.
A Full Quality version the provider refused, or blocked for a copyright or a
likeness, also carries `refused: true`: another try fails the same way, and
deleting it offers Full Quality again.

A run's `example` is the example whose pictures filled its empty optional
slots, numbered as the trend page listed its examples for the version the run
ran on (`trend.version`); `0` means none was used. On a version that hides its
original, a run that used the example shown as the original has no `example`
key.

Each run carries its `engine` (`"nodaro-prism"` or `"nodaro-pulse"`) and
`engineName`. A completed Nodaro Prism draft (a run made with
`draft: true`) has `fullQualityUntil` (the end of its 7 days) and can be
finished at [Full Quality](#full-quality). A plain run and every Nodaro
Pulse run have `fullQualityUntil: null`.

A completed run whose video came back unchanged carries `unchanged`, with
one English sentence to show the person, for example
`"unchanged": { "message": "We couldn't put you in this video. You weren't charged; try another photo." }`.
The person could not be put in the video, and its video was not charged
(`creditsCharged` says what the run was). Such a draft has `fullQualityUntil: null`: there is nothing to finish
(asking anyway is refused `409 unchanged_no_full_quality`). Every other run
has no `unchanged` key. It is read from the run's job, whose `output_data`
carries the same `unchanged` (see
[A result in which nothing changed](#13f-video-remake-cloud-edition)).

A run's `creditsCharged` is what the whole run cost once settled: its own
charge plus every step it ran, each added once it settles. It is `null` until the run's own hold
settles. `creditsHeld` is the run's hold (its own plus its steps'), and
`creditsReleased` what went back from it once every hold in the run settled
(`null` until then).

A Full Quality version of a draft run (or of a Nodaro Pulse 720p run, made while Pulse had Full Quality) is a run of its own in
`GET /v1/trends/runs` and `GET /v1/trends/runs/:jobId`: its own `jobId`,
`status`, `videoUrl` and `creditsCharged` (at `resolution: "1080p"`,
`draft: false`), with `fullQualityOf` set to the draft's job id (`null` on any
other run). It stays listed after its draft is deleted. The newest Full Quality
try per draft is the one listed (running, done, or its last failure): when a
try failed or was cancelled and the draft was tried again, the older tries are
left out of `GET /v1/trends/runs` (with or without `?trend=`), and
`GET /v1/trends/runs/:jobId` still reads one by its id. The draft's
`fullQuality` is only a pointer to that newest try (`{ jobId, status }`, with
`refused: true` when the provider refused it, or blocked it for a copyright or a
likeness, so another try fails the same way, or
`null` when none was started): its video and charge are read from its own run,
never from the draft.

`runs` and `tags` are never trend slugs. A tag is a plain string on
its trends; its label per language is set by an admin, and a tag with no label
reads as itself.

## 13h. Trend Radar (Cloud edition, admin session only)

The daily run that finds candidate trends — a short clip several different
creators recast within a few weeks — and the admin's decisions on them. The
run reads template sites' sitemaps and public posts (through Social Search,
as the runner admin), keeps ids, names, counts and links, and an admin
approves a candidate into a DRAFT trend: the top post's clip is downloaded
into it as the source, and the trend page builds the rest.

**Every route answers a signed-in ADMIN session only.** An API key or an
app's OAuth token gets `403 forbidden` (as the billing routes do); a
signed-in account that is not an admin gets `403 forbidden` too. A
first-party app calls them through the SDK
([`client.trendRadar`](./sdk-reference.md#clienttrendradar)). A deployment
whose storage does not have the radar yet answers `503 not_available`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/trend-radar/summary` | `{ data: { lastRun, counts: { candidates, watching, slowing }, searchesToday, dailySearchBudget, reading } }`. `reading` is `{ searchesPerRead, creditsPerRead, runnerCredits, maxSearchesPerDay, deepSearchesMax, creditsPerDeepSearch }`: the searches one candidate's reading takes (one per platform), the credits that reading is charged at the search's current charged price (`null` when a price cannot be read), what the account the run searches as holds now (`null` before a runner is set), the highest daily search budget the settings take, and the deeper count: a platform whose search came back full is searched again in other orders so a big trend's people are counted past one search's ceiling, at most `deepSearchesMax` extra searches per candidate, each charged `creditsPerDeepSearch`, out of the same daily budget — enough to set the budget in candidates per day and see what a day costs. `lastRun.stoppedEarly` says why the last run stopped before reading every candidate it could afford (the account it searches as ran out of credits; it stops at the first refused search and leaves the rest for the next run; or the server restarted during the run more often than it is continued), `null` or absent when it did not. |
| `GET` | `/v1/trend-radar/candidates` | `{ data: TrendCandidateCard[], next }`. Query: `status` (`watching`, `candidate`, `slowing`, `approved`, `rejected`, `archived`; left out = everything but the last two), `sort` (`creators` default, `dayChange`, `firstSeen`, `plays`), `cursor`, `limit` 1–200. |
| `GET` | `/v1/trend-radar/candidates/:id` | `{ data: TrendCandidate }`: the card plus `posts` (up to 8: each platform's most-played post, then the most-played overall), `readings` (one per day, oldest first: `{ date, creators, plays, posts, growthPct }`), `templatesElsewhere`, `search`, `history`, `checklist` and `rejectReason`. `404 not_found`. |
| `POST` | `/v1/trend-radar/candidates/:id/approve` | Creates a draft trend named after the candidate and marks it `approved`: `{ data: { trendId, clip } }`. `clip` is `"attaching"` when the top post is being downloaded (as the approving admin) and stored as the draft's source clip in the background — the candidate's `history` then gains `source_attached`, or `source_failed` with why — else `"none"`. Approving again answers the same trend. `409 slug_taken` when no free slug was found. |
| `POST` | `/v1/trend-radar/candidates/:id/watch` | Back to `watching`: `{ data: TrendCandidateCard }`. |
| `POST` | `/v1/trend-radar/candidates/:id/reject` | Body `{ reason? }` (1–500 characters, optional: without one the candidate is marked not interesting). `rejected`: `{ data: TrendCandidateCard }`. |
| `GET` | `/v1/trend-radar/settings` | `{ data: { sources, thresholds, alerts, retentionDays, runAt } }`. |
| `PUT` | `/v1/trend-radar/settings` | Any subset of the same keys; `sources` replaces the list whole. Whoever saves becomes the account the daily searches run as. Answers the settings after the change. |
| `POST` | `/v1/trend-radar/run` | Starts today's run now: `202 { data: { runId, startedAt } }`. One run at a time. A run of today that a server restart cut short is continued: the sources and candidates it had already read are not read again. |

A card: `{ id, name, slug, status, label, soundName, durationSec, creators,
creatorsCapped, plays, dayChangePct, firstSeen: { kind, name, url, firstSeenAt },
topPost, platforms, firstPostedAt, lastReadAt, passedAt, trendId, createdAt,
updatedAt }`. A post: `{ platform, url, author, postedAt, plays, likes,
soundName, stillUrl, embedUrl, durationSec }` — on Instagram `plays` is `null`
(views are hidden to a logged-out reader) and `likes` is the count to show.
`stillUrl` is a small copy the read kept on this deployment's storage (the
platforms' own stills stop answering within hours), or, when no copy could be
made, the platform's own short-lived link. Kept stills are for the admin's
review only.
Labels: `new`, `watching`, `rising`, `hot`, `slowing`.

**How a candidate is read.** Each read searches the candidate's name plus
"ai" on TikTok, Instagram and YouTube (Shorts): three searches against the
daily search budget (`thresholds.dailySearchBudget`, default 900: every open
candidate read every day), for up to
60 posts on TikTok and Instagram and 20 on YouTube. A candidate is read only
when the day's budget still covers all three; candidates never read come
first (newest first), then the ones read longest ago, so every open candidate
gets its turn. A platform whose search fails is skipped for that read and the
others are kept.

- `creators` counts distinct accounts across the platforms (the same handle on
  two platforms counts twice). `creatorsCapped` is `true` when a platform's
  search returned as many posts as it may: more creators likely posted it, so
  show the count as "n+".
- `platforms` holds each platform the last read found posts on:
  `{ posts, creators, plays, capped, top }`, `top` being its most-played post.
- `firstPostedAt` is the earliest post date any read saw (how old the trend
  is); `lastReadAt` is when the run last read the candidate.
- `growthPct` on a reading is the plays growth per day, in percent, over the
  posts that reading and the previous one both saw — the same posts, so a
  search that answers different posts on another day does not move it. Over
  a gap of several days it is the daily rate, compounded. It is `null` on the
  first reading, when no post was seen twice, and on readings from before it
  was measured. `dayChangePct` on the card is the latest reading's
  `growthPct`; when that is `null`, it is the change in summed plays from the
  previous reading. The labels read the same figure.

## 13i. Content rights (import confirmations)

Before a link to someone's video is imported (`POST /v1/download-video`, and
the audio lanes `POST /v1/youtube-audio` and `POST /v1/extract-youtube-audio`,
which take the same `confirmationId`), the
person importing it confirms a declaration: that they hold the rights to the
content, or the rights holder's permission, and are responsible for how they
use it. The server keeps a record of every confirmation (who, which link, which
text, when, from where) and of the download made under it.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/content-rights/declaration` | The current declaration: `{ data: { version, text } }`. Public — a client shows it before anyone signs in. |
| `POST` | `/v1/content-rights/confirm` | Records that the signed-in account confirmed the declaration for one link (`{ url, declarationVersion }`) → `201 { data: { id, declarationVersion, expiresAt } }`. Any `http(s)` link an import takes can be confirmed: a video's page, a file, a picture, a page the dubbing service reads (a link with a backslash or a control character is a `400`). `409 rights_confirmation_stale` when the declaration changed since the client read it: read it again and ask again. |
| `GET` | `/v1/content-rights/authorization` | The account's standing authorization for imports through its API keys and AI agents: `{ data: { id, declarationVersion, createdAt } }`, or `{ data: null }` when there is none (never given, revoked, or given under an older declaration). |
| `POST` | `/v1/content-rights/authorization` | Records one for the current declaration (`{ declarationVersion }`) → `201 { data: { id, declarationVersion, createdAt } }`. The person's own session only: a key, an agent or a connected app answers `403 forbidden`. `409 rights_confirmation_stale` when the declaration changed since. |
| `DELETE` | `/v1/content-rights/authorization` | Revokes it (the record stays) → `{ data: { revoked } }`. The person's own session only. |

The flow in a client: read the declaration, show its `text` with a checkbox
that starts unticked, call `confirm` with the link once it is ticked, and send
the answered `id` as `confirmationId` on `POST /v1/download-video`. One
confirmation opens one download of that link (normalized: the same video with
different decoration matches, another video never does), by the same account,
under the current declaration, within an hour; the download then carries it on
the stored file. Checked and consumed before anything is fetched — a refused
import never starts.

`POST /v1/download-video` answers `403` with one of these codes when the
confirmation does not fit (`rights_authorization_required` is the import of a
key or an agent with no confirmation and no standing authorization, below):
`rights_confirmation_not_found`,
`rights_confirmation_mismatch` (another account, or another link),
`rights_confirmation_stale` (the declaration changed), `rights_confirmation_expired`,
`rights_confirmation_used` (a download was made under it already).

The confirmation is checked (read) before anything else can refuse the import
and spent only once the download is about to start, so a `429 too_many_downloads`
or a refused address never uses one up. `POST /v1/content-rights/confirm`
answers `409` for a stale version; `POST /v1/download-video` answers `403` for
every confirmation problem, the code above saying which.

Whether a download WITHOUT a confirmation is refused is the deployment's
setting `content_rights_required` (off by default; `403 rights_confirmation_required`
once on). The server accepts before it requires, so every client adds its
checkbox at its own pace; a client always sends one. Every lane that fetches a
link runs the same check: the video download, the two audio routes above,
`POST /v1/trim-audio` given a social link, the picture and recording imports
`POST /v1/media/import-url` and `POST /v1/media/import-recording` (all three
take `confirmationId` too), a run's own fetch of a Video URL node (video and
sound), a transcription or a Suno cover given a link, and the MCP audio tool
(it posts to `/v1/extract-youtube-audio`). A file uploaded from the person's
own device is not an import of a link and runs no such check.

A run's own fetch of a Video URL node takes its confirmation from the run
request alone: `rightsConfirmationId` in `inputOverrides` on the node
(`POST /v1/workflows/:id/run`, `POST /v1/app/:slug/run`, the SDK's `apps.run` /
`workflows.run`), from a `confirm` of that same link, made for that run. It is
a run-only field: one saved on a node is dropped before the run reads the
graph (a confirmation is one download's, within an hour, so a saved one could
only refuse a later run), and a link swap in `inputOverrides` drops it with
the rest of the old link's fields. The run spends the confirmation under
`<executionId>:<nodeId>`, so the same fetch tried again (an execution picked
up after a deploy) passes the one-use lock. The Video URL node's and the app
page's own downloads confirm as they go, one confirmation per download; a published app's
page confirms a link whose sound the run fetches when Run is pressed, for that
run.

**The standing authorization (API keys, connected apps, AI agents).** An
import made through a personal API key or billing key, a connected OAuth app,
or an AI agent over MCP (`run_app`, `run_workflow`, the audio tool, and every
import a run so started makes) has nobody to tick a box per link. The person
authorizes those imports ONCE, in their own session: Settings → "Imports
through API keys, connected apps and AI agents", or
`POST /v1/content-rights/authorization` from a session (the SDK's
`contentRights.authorize`). Every such import is then recorded as a
confirmation DERIVED from that authorization — one per download, as a ticked
box would be — and the import passes without a `confirmationId`. A
`confirmationId` sent along is still honored first. The authorization names
the declaration version it was given for: a new declaration asks for a new
one, exactly as it asks for a new tick, and until then the account counts as
not authorized. Revoking keeps the record and ends the cover from then on.

A connected app imports, and confirms, only with a scope that lets it write
for the account (any `:write` or `:execute` scope, the line a generation
draws): an app granted read scopes alone is answered `403 insufficient_scope`
by the import routes and by `POST /v1/content-rights/confirm`, before any
rights check, so it neither imports nor stands on the authorization. A run a
key, an app or an agent started carries its way in to every import the run
makes: the Video URL node's fetches, the routes its nodes call, and the
worker-run nodes that fetch a link (a transcription, a Suno cover or extend,
a trim of a link's sound).

With `content_rights_required` on, an import through a key, an app or an agent
with neither a confirmation nor a standing authorization is refused with
`403 rights_authorization_required` (the SDK's `ImportRefusedError` carries the
code); the remedy is the person authorizing in their settings, never the key
or the agent itself (`POST /v1/content-rights/authorization` answers
`403 forbidden` to anything but a session). A run or a request that reaches an
import from no way in at all (a schedule's or a webhook's run, a server's own
relay) is covered by no authorization and, with the setting on, refused like a
person who did not tick.

**Transcription and Suno given a link.** `POST /v1/transcribe` (its
`audioUrl`) and the Suno cover and upload-extend routes (`POST /v1/suno/cover`,
`POST /v1/suno/upload-extend`, their `uploadUrl`) given a link to a video's
page fetch that link's sound first, so they take the confirmation the same
way: `confirmationId` in the body, checked before the job is created (a
refusal is a `403` with the gate's code, and nothing is charged) and spent by
the job right before the sound is fetched. A direct file link needs none. A
link is a video's page when its host is one of the platforms' own hosts; a
host that merely contains a platform's name is a plain file. A transcription
of any of these platforms' pages is fetched by the server and then
transcribed. On an install that runs Suno through its connection to the
cloud, the confirmation is spent when the job is handed to the cloud, which
fetches the link for the connected account.

**Dubbing given a link.** `POST /v1/dubbing` with a `sourceUrl` hands that link
to the dubbing service, which fetches it itself: an import of that link, held
like the Video URL node's own download (a video's page and a direct file
alike). Any `sourceUrl` that is not a file of the deployment's own storage
takes `confirmationId`, read before anything touches the link (the length
probe included; a refusal is a `403` before the job is created) and spent
right before the service is asked. A run's Dubbing node given a link is held
the same way before its job is created: its confirmation comes from the run
request (`rightsConfirmationId` in `inputOverrides` on the node, as for a
Video URL node), or from the account's standing authorization for a run
started through a key or an agent. A repeated node dubs its one link in every
iteration, all under that one confirmation for that run. An `audioUrl` or
`videoUrl` is a media input like any node's: the server fetches it as a file.
In the editor, the Dubbing node shows the content rights box under its Source
link: a run stops until it is ticked for that link, and each run confirms the
link anew (a run of the node in the page sends `confirmationId` with its
request; a run on the server carries the node's `rightsConfirmationId`). The
tick covers the link it was given for: a run whose request puts another link
in its place does not start. When the page finds the declaration changed (a
confirmation, or the standing authorization in Settings, answered that it
moved), every box on the page is unticked, not only that node's: each was
ticked under the old text. A frozen Dubbing node is never run, so it is not
asked about. A published app's run has no box for a Dubbing node's own link,
and neither does a Dubbing node inside a sub-workflow (its box is in the
sub-workflow's own editor, not on the canvas that runs it), so with the
setting on either is refused.

**Links two parsers read differently.** These routes refuse a link with a
backslash or a control character (a tab, a line break) with
`400 validation_error`, before anything reads it: no real link contains one,
and the rights check must judge the link that is fetched.

**A private plugin's own download.** A private plugin that fetches a link
itself (a video analysis given a link, or a source fetched again because its
stored copy is gone) passes the account's measures and the site's policy like
every other import, and nothing else: the plugin lane is exempt from the
declaration, with the setting off or on. No confirmation is read or spent for
it (one a plugin passes is ignored), and such a download is not counted among
the imports without a confirmation. A plugin's download outside any job has no
account behind it: the site's policy alone decides. The exemption is for the
plugin's own fetch of a link; a plugin's request to one of the import routes
above, or a job it queues on the server, is held to the declaration like any
other import.

**A link to where a video is, as a node's sound.** Transcribe and Suno Cover
take a link to where a video is through a Video URL node: that node asks for
the declaration and fetches the sound under it, and a run, in the editor or on
the server, reads that track and never fetches the link again. In the editor a
run stops, before anything starts, when one of these nodes would be given such
a link directly: in its own link field, or from a Text node mapped into Suno
Cover's link. The message names the node and says to connect a Video URL node
in place of the link. A value made during a run (an AI step's answer, say), a
link written into Suno Upload Extend (which takes an audio file, and into
which the canvas wires no Video URL node), and a request through the API or an
agent are the server's to answer: a confirmation, or the account's standing
authorization for a key or an agent, and with the setting on it is otherwise
refused.

**The Music node's reference link and the Reference Audio node.** Both fetch
a link's sound in the editor: the Music node when you press Get, the
Reference Audio node on its own as soon as its box is ticked (on its card or
in its panel, whoever wrote the link) and again when you press Extract. Each
such fetch is an import of the link, so it waits for the content rights box
under the link, ticked for that link, and confirms the declaration for that one
fetch: the `confirmationId` of `POST /v1/youtube-audio` and of
`POST /v1/extract-youtube-audio`. A changed declaration unticks the box and
nothing is fetched. A Reference Audio node saved while it was extracting (a
copy of it, a reload) waits for its box again. A run, and a published app, read
the stored file and never fetch these links. An uploaded file or a direct file
link needs no box.

**A picture added from a link.** The Upload Image node and a published app's
picture input copy a pasted picture link into storage
(`POST /v1/media/import-url`) before it opens in Adjust Image: an import of
the link, so the content rights box shows under the link and the copy waits
for it, ticked for that link. In the editor, ticking the box starts the copy;
on an app page, Set waits for it. The copy confirms the declaration for that
one link right before it (`confirmationId`), and the box covers the link that
is fetched (a resized variant the editor rewrites to its original is
confirmed as that original). A tick is one copy's: the next link asks for the
box again. A link whose box is not ticked is not added at all. A changed
declaration (found when the confirmation is made, or by the copy itself)
unticks every box on the page, and the link waits for a new tick. A link the
copy refuses (`403`: the site's policy, the account's measures, a
confirmation it does not accept) is not added either, and the page says so.
A link that cannot be copied for another reason (unreachable, too large, not
a picture, full storage) is still added as it is, with a notice. An uploaded
file needs no box.

**Import source policies.** Before the confirmation is checked, the link's
site is held to what an administrator decided about it (Admin → Settings →
Content rights → Import sources): a site that is not listed is approved; a
site set to disabled or permission-required refuses the import outright with
`403 import_source_disabled` and one generic message that names no site (there
is no way to ask for a permission yet). The site is the host of the link as
submitted, before any redirect; a listed site covers its subdomains. A change
takes effect within a minute. The list is the deployment's own and is not part
of the public API.

**A deployment that turned link imports off.** A deployment can refuse imports
from links to other sites altogether (`imports.links: false` in its surface
profile, [deployment.md](./deployment.md)). Every import lane then answers
`403 link_imports_disabled`, before any job, reservation or fetch, for a link
that is not a file of the deployment's own storage: `POST /v1/download-video`,
`POST /v1/youtube-audio`, `POST /v1/extract-youtube-audio`,
`POST /v1/media/import-url`, `POST /v1/media/import-recording`,
`POST /v1/save-to-storage`, `POST /v1/media/process`, `POST /v1/trim-audio`,
`POST /v1/transcribe`, Suno's cover and upload-extend, a dub's `sourceUrl`, and
`POST /v1/video-metadata`. A workflow's Video URL node is refused before the run
starts, and the media of an imported workflow is left as it was and reported as
skipped. The refusal has one body everywhere:

```json
{ "error": { "code": "link_imports_disabled", "message": "Importing media from a link to another site is turned off on this deployment. Upload the file instead." } }
```

**Media inputs given as links.** Such a deployment can also make the media a
request takes in follow the same switch (`imports.inputLinks` in its surface
profile, [deployment.md](./deployment.md#media-inputs-given-as-links-importsinputlinks)):
a reference picture, a source clip, a sound, a mask or a page given to a
generation, processing, entity or length-probe route as a link. Under
`"refuse"`, a request whose body carries a link to anything but a file of the
deployment's own storage answers the same `403 link_imports_disabled`, with
the same body, before anything is created, reserved, fetched or sent to a
provider (`POST /v1/generate-video`'s `imageUrl`, `POST /v1/trim-video`'s
`videoUrl`, `POST /v1/characters`' reference pictures and the like). Fields are
read by name (`…Url`, `…Urls`, `…image`, `…video`, `…source`, a list's items as
the list); a prompt, an id and an endpoint the request posts to (a webhook, a
callback) are not judged. An upload, a generated result and any other file of
the deployment's own storage are allowed, and so is a `data:` URI. In a
workflow run (including a published app's run, a component's and a use-case
node's steps) the node whose input is refused fails with the error code
`link_imports_disabled`, before its credits are held. Under `"report"`, or with
link imports on, nothing changes for the caller.

**How many imports carry a declaration.** Admin → Settings → Content rights
shows, for the last 7, 30 or 90 days, how many imports of a link started and
how many of them carried a confirmation (a ticked box, or one derived from a
standing authorization), and the imports without one by way in (a person's
session, an API key, a connected app, an agent, or none), by where they were
made (a direct request, a workflow run, an agent's inputs, an administrator's
import) and by connected app. With the setting on, each
import without a confirmation is refused: this is what to read before turning
it on. A private plugin's own downloads are not counted: that lane is exempt
from the declaration, so the setting never refuses them. Counting
began when the count was added to the deployment: a window that reaches back
past that day starts there, and the screen says so. An import without a
confirmation is never counted twice for the same request and site (a job tried
again is the same import); only the host of its link is kept, with no account,
for 90 days, and the request only as a keyed hash that cannot be matched to a
job or a run. One account adds at most 120 imports a minute to the count of
each server process, so a flood from one account is counted only
in part. The
screen shows counts only, never a link, a site or an account. Like the import
source list, it is the deployment's own and not part of the public API.

**An account's measures.** Before the site's policy, the account itself is
asked: while imports of links are blocked on the account under the
deployment's repeat-infringer policy (see
[Repeat infringers](#13m-repeat-infringers)), every import of a link, in every
lane above, is refused with `403 imports_blocked` and a message saying until
when (a date in UTC, or until an administrator lifts the block). A run's
import fails the same way, and so does a private plugin's download in a job
(one outside any job has no account to ask).
The account is asked again right
before the fetch starts, so a block placed while a download waited for its
turn refuses it too; a block lifted takes effect at once. A suspended account,
and a closed one (whose account is blocked), is refused every request first,
imports included, with `403 access_blocked`; an import already under way when
it is suspended or closed fails with `imports_blocked`, as does every import
of a closed account whose block could not be placed.

## 13j. Content complaints (the public form)

The form at `/copyright-complaints` on the app's host, where anyone reports
content on the platform that they believe infringes their rights: a
**copyright infringement notice** (the fields and the two statements the
copyright policy names), or **another complaint** (unauthorized use of an
image or likeness, unauthorized voice use, impersonation or identity misuse,
a privacy violation, or another legal complaint). The routes are public: a
complainant has no account here. They are the form's own contract and have
no SDK method, CLI command or MCP tool — a complaint is a person's legal act,
made on the page. The form is linked from the sign-in page and the sidebar
(and, on a deployment with its own white-label header, that header's account
menu) wherever the deployment has an administrator's screen to handle the
cases and shows the platform's legal pages; elsewhere it stays at its address,
unlinked.

| Method | Route | What it does |
|--------|-------|--------------|
| `GET` | `/v1/content-complaints/statements` | The two statements a copyright notice affirms, verbatim: `{ data: { goodFaith, accuracy } }`. The form shows them and never carries their text. |
| `POST` | `/v1/content-complaints` | Opens a case. `{ kind: "copyright", name, email, address, phone, claimantRole: "owner" \| "agent", originalWork, originalWorkUrl?, reportedContent, explanation, signature, goodFaith: true, accuracy: true }`, or `{ kind: "other", category, name, email, reportedContent, explanation, address?, phone? }` with `category` one of `likeness`, `voice`, `impersonation`, `privacy`, `other`. → `202 { data: { reference, verificationRequired: true } }`. `400 validation_error` for a missing field or an unaffirmed statement; `429` after five submissions from one network in ten minutes; `503 complaints_unavailable` on a deployment with no encryption key. |
| `GET` | `/v1/content-complaints/verify?token=` | The one-time link in the email: proves the complainant's address and sends the person back to the form with `?verified=ok`, or `?verified=invalid` for a link already used, expired (72 hours) or unknown. |

**What a submission does.** The case is opened at once, before any email,
with a reference number (`CR-<year>-<number>`) the complainant quotes from
then on; nothing a complainant sends is ever dropped. The complainant's
personal details are stored encrypted, bound to the deployment's key, and
what they submitted (the work, the explanation, the statements affirmed) is
frozen: the case moves (its status, its handler, its decision) but the
submission never changes, and a case is never deleted. The links the
complainant gives are matched, as text, against the platform's own records
(a confirmation made for that link, a file imported from it, a file whose
own address it is); nothing a complainant writes is ever fetched. The answer
is the same whether or not the links name anything the platform holds: the
form reveals nothing about what is stored.

**Verification and the acknowledgment.** The complainant is emailed a link
good for 72 hours; opening it marks the case verified and sends the
acknowledgment with the reference number, once: the same link opened again
(a mail scanner's prefetch, a second click) lands on the same page and sends
nothing more. One address is sent at most three verification emails a day;
the cases beyond that are still opened. A deployment with no mailer, no
template (`LOOPS_COMPLAINT_VERIFY_ID` and `LOOPS_COMPLAINT_RECEIVED_ID`,
Cloud) or no `PUBLIC_URL` still opens and keeps the case; the case's log says
the email never went, and the handler reaches the complainant from the case.
Once the case exists, nothing that follows (the email, the log) turns the
answer into a failure. A complaint never removes or restricts content by
itself: every case is handled by a person.

**Handling a case.** An administrator handles the cases from the admin's
Complaints screen (`/admin/complaints`): the queue (the open cases by
default, searchable by reference or by the complainant's email), and each
case with what the complainant sent, what their links matched in the
platform's records (the files, the import confirmations, the accounts behind
them and each account's other cases, verified apart from unverified), the
restrictions the case led to, and its log. The count beside the screen's
name in the admin navigation is of the open cases whose sender has verified
their email. From the case the administrator moves its status (with a
decision kept on the case), adds a note, names the account the case is
about (one of the accounts its links matched), matches the links again
(which adds what they match now and never removes an earlier match),
restricts a file the case matched (see [Content
restrictions](#13k-content-restrictions)) or lifts a restriction, and handles
the counter-notifications the case receives (see
[Counter-notices](#13l-counter-notices)).

**The case's emails.** From the case the administrator also sends the
policy's two notices, each shown first as it will be sent and sent only
from that preview: the send names the preview's digest, and an email that
changed since (another administrator saved a decision, the account's
address changed) is refused with `409` until it is previewed again.
**Content access restricted** goes to the account whose content a
restriction from a copyright complaint covers: its own restricted file (its
name, kind and the day it was stored; several files by count; another
account's copy of the same bytes is never named), the link it was imported
from (or "Not available"), a reason the administrator writes for the
account (the restriction's own reason is the record's and is never sent),
the case's reference, and the page the account sends a counter-notification
from. It is offered for each restriction in force on a copyright case that
is not closed (a closed case takes no counter-notification); another
complaint's account is written to with a general message from the users'
screen. **Complaint update** goes to the complainant once they have proven
their email and the case has a decision: the reference, the case's status in
words, and the decision as what was done. Neither is ever sent on its own.
Each send is written to the case's log without the address it went to:
sent (with the mail service's id), not sent (with why), or unknown when the
mail service did not answer in time and may have taken it, which is never
counted as a failure (`504`, so the administrator checks before sending it
again). A notice delivered to the account moves a case that stands earlier
on to "user notified". A deployment with no mailer, no template
(`LOOPS_CONTENT_RESTRICTED_ID` and `LOOPS_COMPLAINT_UPDATE_ID`, Cloud) or no
`PUBLIC_URL` (the counter-notification link) answers that the email cannot
be sent (`503`), and the mail service refusing it is a `502`; the case is
unchanged either way. A change
to the status, the decision or the account is made from the case as the
administrator saw it: when another administrator changed the case
meanwhile, it is refused and the screen reads the case again (a note is
added either way). Each step on the case is written to its log, and each
administrator's action (a move, a restriction, a lift, and every read that
shows a complainant's details) to the administrators' audit, which names
the cases by their references and never copies the complainant's details
or what was searched for. Closing a case (resolved or closed) ends its hold
on the files it matched; a case is not closed while a counter-notification
on it waits for a decision (see [Counter-notices](#13l-counter-notices)).
These are the deployment's own routes
(`/v1/admin/complaints…`) and are not part of the public API: they answer
an administrator signed in to the app only (an API key or an app's token of
an administrator's account is refused with `403` and `code: "in_app_only"`),
and nothing they answer is cached. What is typed into the search is sent in
a request's body, never in an address.

## 13k. Content restrictions

After a complaint, an administrator can **restrict** a stored file or a job's
output. A restriction is of the bytes: every stored row that names them (the
file, the job that made it, a copy another account saved, by storage key and
by content hash) is marked in one step, and a job that is still running is
refused until it finishes. From then on each of those rows reads, for every
caller including its owner, as one that does not exist: out of the library
and every listing, out of the gallery and of any share, unresolvable by an
agent, and a restricted job answers with no output. The two byte proxies
answer `451` with `code: "content_restricted"` and one sentence for an
address of a restricted file:

| Method | Route | On a restricted file |
|--------|-------|----------------------|
| `GET` | `/v1/download?url=` | `451 content_restricted`, before any fetch. |
| `GET` | `/v1/image-proxy?url=` | `451 content_restricted` in every mode (download, image, video), for an address of the platform's own storage; another host's address is not the platform's to restrict. |

A restricted file is not an input to any new job or model call: a request
naming its address (by any address of the platform's own storage, a
rendition or transform of it included) is refused `422 job_blocked` (as any
job policy refusal is, see the error table of section 5) with `policyId`
`platform:content-restriction` and the sentence above; a workflow run whose
node would read it fails that node with `content_restricted`; and
`POST /v1/llm/chat` with such a file among its references answers the same
`422`. Each server reads the restrictions once a minute, so a restriction
placed a moment ago can still be missed for up to a minute.

**Legal hold.** From the moment a file is matched to a complaint whose
sender has verified their email, and while it is restricted, its bytes are
kept as evidence: the file cannot be deleted, by its owner or by storage's
own retention (a copy of the same bytes under another key included), and a
job whose output is restricted is neither deleted nor rejected or withdrawn
from a review. `DELETE /v1/library/:id` of such a file answers `409` with
`code: "content_held"` and the message "This file cannot be deleted right
now."; so does any other delete that reaches such a file or job; a request
that deletes several files skips it (reason `held`). An account holding such
a file is not removed either: an administrator's hard delete of it answers
`409 content_held` until the complaint is closed or the restriction lifted.
The hold ends by itself when the last verified complaint naming the file is
resolved or closed and no restriction covers it. A complaint holds the files
it was matched to when it was received, and those an administrator's
matching again adds to it; a job output with no library row of its own is
held once an administrator restricts it.

A restriction is lifted by an administrator (a mistake, a complaint
withdrawn, or a counter-notification: see [Counter-notices](#13l-counter-notices)),
which restores each row to what it was, in one step; a lift is refused while
a court action recorded on the restriction's counter-notification holds the
content. The records of
restrictions and lifts are the deployment's own and are not part of the
public API: their routes answer an administrator signed in to the app only,
like the Complaints screen's. An administrator restricts and lifts from a
complaint's case on the Complaints screen (see [Handling a
case](#13j-content-complaints-the-public-form)). A restriction made in a
case's name is of a file the case matched (or the job that made one), never
of anything else, and it and its lift are written on that case's log.

**The bytes.** A restriction also moves each file it names out of reach:
the object leaves its address on the content network for an evidence
address that nothing publishes (the byte proxies and the job gate refuse
it, no listing or record a user can read names it, and only the
restriction's record, which administrators alone read, holds it; a
self-hosted bucket denies reads of it outright, and a deployment on
Cloudflare should add a rule refusing the `evidence/` path on its media
hosts, see [deployment](./deployment.md)), and the edge is asked to drop
its copies of the address where the deployment has the keys for it. An
address copied before the restriction then answers not found, and so do
the renditions made from it. Three limits hold: a browser that already
holds the file keeps it until its own cache expires (the files are served
as immutable for a year); a copy the edge keeps under an address with a
query string is a separate copy, dropped only when it expires or when the
deployment's cache rule ignores query strings; and the addresses copied
into workflow documents, run states and published apps are not rewritten
(a run that reads one is refused, as above). A lift moves the bytes back
to the same address, unless another restriction still covers them: then
they wait in evidence until that one is lifted too. What happened to each file and to the purge is written on the
restriction's record, per phase, so a deployment without purge keys, or an
edge that did not answer, is on record rather than assumed; a move left
unfinished (a file that could not be moved, an edge that did not answer)
is finished again by the server's hourly reconcile, and by an
administrator's own action (`POST /v1/admin/content-restrictions/:id/bytes`).

## 13l. Counter-notices

A person whose content was restricted after a copyright notice can answer it
with a **counter-notification** (17 U.S.C. § 512(g)(3)), from Settings →
Content restrictions (`/settings/content-restrictions`). The page lists the
restrictions a complaint led to on their own content: what was restricted
and when, the complaint's reference, and the kind of complaint (a copyright
notice, or a complaint under the content rules); never who complained, and
never an administrator's own notes. The Settings page shows the way there
only to a person who has one.

A counter-notification gives the sender's full name, physical address, phone
number and email, identifies what was restricted and where it was before,
carries their signature (their typed full name), and affirms the
declaration, shown verbatim, each statement on its own: the good-faith
belief, under penalty of perjury, that the material was removed or disabled
by mistake or misidentification; and the consent to the jurisdiction of the
applicable United States Federal District Court and to service of process
from the person who complained. Before the person sends it, the page says
that their name, address, phone number and email are sent to the person who
complained, as the law requires. One counter-notification answers one
restriction, and only a restriction that a copyright complaint led to, that
still stands, and whose complaint is open; it is sent by the person, signed
in to the app (an API key, an app's token or an agent is refused with `403`
and `code: "in_app_only"`). The details are plain text, sent to the
complainant as typed: the one-line details (name, email, phone, signature)
take no line break, and no detail takes a control character or an invisible
direction mark (`400 validation_error`). What was restricted and where it
was are prefilled in English, since the counter-notification is sent beside
the declaration's English wording. The sender's details are stored
encrypted, and nothing they submitted changes afterwards.

**The restore window.** Content may be restored "not less than 10, nor more
than 14, business days" after the counter-notification is received. The
statute is read more than one way (whether a US federal holiday is a
business day, and whether the 10th business day itself counts or only the
day after ten full business days), so the window is where every reading
agrees: it opens on the 11th business day after receipt with federal
holidays not counted (ten full business days have then passed under any
reading), and its last day is the 14th business day counting every weekday.
Days are New York calendar dates, and day 1 is the first business day after
the day of receipt. The window is fixed when the counter-notification is
received, and always holds at least two weekdays. For example, a
counter-notification received on Monday 23 November 2026 can be restored
from Wednesday 9 December 2026 to Friday 11 December 2026 (Thanksgiving,
26 November, is not counted for the opening).

**Handling it.** The counter-notification appears on its complaint's case
on the Complaints screen, with the sender's details, the day it was
received in New York, and where today stands in the window. An
administrator takes each step once, and each is written to the case's log:

- **Sent to the complainant.** The administrator forwards the
  counter-notification (its text, copied from the case, says when the
  content will be restored unless a court action is reported first) and
  records that it was sent. Nothing is sent automatically.
- **Court action received.** When the complainant reports a court action to
  restrain the activity, the administrator records it, with an optional
  note (kept encrypted on the counter-notification; the log says only that
  there is one). The content stays restricted on every route, a lift of the
  restriction itself included, until the court action is recorded as ended;
  the case moves to "Awaiting legal action".
- **Court action ended.** When the court action ends (dismissed, withdrawn,
  decided), the administrator records it, with an optional note. The
  content may then be restored, whatever the window says, or kept
  restricted as the outcome says.
- **Declined.** A counter-notification that is not a valid one (it
  identifies nothing that was restricted, say, or misses an element the law
  requires) is declined, with a reason the sender is shown. The content
  stays restricted.
- **Restore.** The administrator restores the content from the
  counter-notification (see [Content restrictions](#13k-content-restrictions)).
  A restore is refused while anything holds it back: the
  counter-notification was declined; a court action holds the content; it
  was not yet sent to the complainant; the window has not opened (unless a
  court action has ended); the case is closed; another restriction, of
  another case, stands on the same content; or another open case concerns
  the same content. Past the window's last day a restore is still allowed,
  and the case says it is late. Once every counter-notification on the case
  is restored or declined, the case moves to "Content restored" and stays
  open.

Lifting the restriction itself, from the case's restrictions, restores the
content at once and settles its counter-notification, outside the steps
above; it is refused while a court action holds the content. A case is not
closed (resolved or closed) while a counter-notification on it waits for a
decision (neither restored, held by a court action, nor declined), so a
window never runs out on a closed case.

The case's log also notes, by itself, the day the window opens and the
weekday before its last day, for a counter-notification still waiting;
where the deployment has an administrators' Slack, the same two moments are
posted there, naming the counter-notification and its case by reference
only. These routes are the deployment's own and are not part of the public
API: the person's in their own session (`/v1/content-restrictions/mine`,
`/v1/counter-notices/declaration`,
`/v1/content-restrictions/:id/counter-notice`), and the administrator's
signed in to the app (`/v1/admin/counter-notices/:id/forwarded`,
`…/court-action`, `…/court-action-ended`, `…/decline`, `…/restore`).

## 13m. Repeat infringers

A complaint is not an infringement. When an administrator finds a complaint
substantiated, they record an **infringement** against the account the case
names, from the case on the Complaints screen: one per case, and only from a
case whose complainant proved their email, with the administrator's
reasoning (kept for the record, never shown to the account). An infringement
can be withdrawn, with a reason (an appeal upheld, or the content restored
after a counter-notification: the case shows that beside the infringement),
and a withdrawn one no longer counts.

**The policy.** The repeat-infringer policy, on the Complaints screen, sets
the **measure** that applies at each count of an account's standing
infringements, counted over a rolling window. The default:

| Standing infringements within the last 24 months | Measure |
|---|---|
| 1 | A warning |
| 2 | Importing links blocked for 30 days |
| 3 | The account closed |

An administrator can change the window and the steps: a step can also
suspend the account for a number of days (the default has none), and closing
the account, when it is a step, is the last one. The window ends now and
starts the same day and time its months back (a day the earlier month does
not have is that month's last day); an infringement counts while it stands
and was recorded within it.

A measure is never taken automatically. The case shows the step the policy
names for the account's count, prefilled, and an administrator takes it, or
takes another measure and says why it departs from the policy. Each measure
keeps the step it followed as the policy read then (a later change to the
policy never rewrites it), the account's count at the time, what the
account's owner is told, and the administrator's own note. Where the
deployment has an administrators' Slack, an infringement that brings an
account to the step where the policy names closing it is posted there,
naming the case by reference only.

**The measures.**

- **A warning** is shown to the account's owner while it is within the
  policy's window. It is a record, not a restriction, and it is never lifted.
- **Importing links blocked**, for the step's number of days or until lifted,
  refuses every import of a link by the account with `403 imports_blocked`
  (see [Content rights](#13i-content-rights-import-confirmations)). A file
  uploaded from the person's own device is not an import and is not refused.
  One import block is in force on an account at a time.
- **The account suspended**, for the step's number of days (a suspension
  always has an end), refuses the account's sign-in and every request until
  then, as a block does and with the same answer (`403 access_blocked`): its
  scheduled runs and its published apps stop meanwhile, and its imports are
  refused. It ends by itself at its end, and an administrator can lift it
  early with a reason, which lets the account back in. Like a closure, it is
  refused before anything is written for an administrator, the platform's
  owner and operators, and the deployment's billing account, and one whose
  role changes in the moment between is taken back at once. One suspension is
  in force on an account at a time. A suspension and an administrator's block
  never move each other: an unblock leaves a suspended account suspended until
  its end, and lifting a suspension leaves a blocked account blocked.
- **The account closed** records the decision, then blocks the account as an
  administrator's block does (sign-in and every request refused, imports
  too), so an account is never blocked this way without the record of why.
  An administrator, the platform's owner and operators, and the deployment's
  billing account are never closed: the closure is refused before anything
  is written, and one whose role changes in the moment between is taken back
  at once, lifted with the reason. If the block cannot be placed, the closure
  stands, the answer says so and the case shows it, and the account's imports
  are refused meanwhile. Lifting a closure records that the decision was
  reversed and leaves the account's block as it is: the case shows whether the
  account is still blocked, and why (the block's own reason, which names the
  case for a closure's block), and offers to unblock it. An unblock from the
  account's page likewise leaves the closure on the record, where the case
  shows the account as not blocked.

Each move taken from a case names the account the screen showed the case
naming: a case that names another account since is refused, so a move never
lands on an account the administrator did not see.

An import block, a suspension or a closure is lifted early by an
administrator, with a reason; a measure that has ended is not lifted after the
fact. Every step is written to the case's log and audited, and the records are
never deleted.

**What the account's owner sees.** Settings → Content restrictions shows the
measures in force on their account with what they were told and until when,
the warnings and the infringements recorded within the policy's window (each
by its case's reference), and the window's length; never an administrator's
note, nor who took a step. `GET /v1/account-measures/mine` answers the same
(`{ data: { inForce, warnings, infringements, windowMonths } }`), to the
person in their own session only (`403 in_app_only` to a key, an app or an
agent). While the account is suspended its owner cannot sign in, and the app
answers as it does for a blocked account, so the suspension's reason and end
do not reach them in the app; one that has ended is not listed.

These routes are the deployment's own and are not part of the public API:
the person's (`/v1/account-measures/mine`), and the administrator's signed
in to the app (`/v1/admin/complaints/:id/infringement`,
`/v1/admin/infringements/:id/withdraw`, `/v1/admin/complaints/:id/measure`,
`/v1/admin/measures/:id/lift`, `/v1/admin/repeat-infringer-policy`).

## 14. Pipelines

Story-to-Video pipelines orchestrate multi-stage AI production: script → characters
→ objects → locations → shot list → scene images → animate + audio + edit → post merge.

### Availability

A deployment offers the film pipeline or withholds it like a node: its
availability id is `film-pipeline` (`nodes.allow` / `nodes.deny`, Admin →
Availability — see [Deployment](./deployment.md)). Where it is not offered to
you, `POST /v1/pipelines` and every `POST` under `/v1/pipelines/:id/…` that
starts or continues a pipeline's work — branch, fork, stage approve, edit,
reject and chat, applying a chat proposal, scene and shot regenerations,
retries, entity, sub-gate and scene-helper actions — answer `403 node_not_available`, before
anything is reserved or charged. The reads (`GET`), switching a run to manual
(`PATCH /v1/pipelines/:id`) and `POST /v1/pipelines/:id/cancel` stay open, so a
pipeline you started before can still be followed and stopped. A pipeline
already running when the feature is withheld does not start its next stage (an
automatic run included): it ends `failed` with `failure_reason:
"node_not_available"`, and its unspent reservation is refunded. One paused at an
approval gate stays paused.

### Branch (re-run from stage)

#### `POST /v1/pipelines/:id/branch`

Create a new pipeline by re-running from a completed stage. The original pipeline
must be in `status='completed'`. Upstream stages clone forward (status='approved'),
the branch stage starts running, downstream stages are created fresh by the
orchestrator.

**Body:** `{ fromStage: "script" | "characters" | "objects" | "locations" | "shot_list" | "scene_images" | "animate_audio_edit" | "post_merge" }`

**Response (201):** `{ pipelineId: string, clonedStages: string[], clonedEntities: number }`

**Errors:** 400 (pipeline_not_completed, invalid_stage) · 404 (pipeline_not_found, also for a pipeline that is not yours) · 401 (unauthorized)

**Scope (OAuth):** `pipelines:execute`

Asset rows are NOT duplicated — pipeline entities reference the same asset_ids
(assets are content-addressed by R2 path; safe to share across pipelines).
Chat turns (Guided Mode, Phase 1D.2) explicitly do NOT clone — the branched
pipeline starts with empty chat history per chat-enabled stage.

## 15. Prompt Wizard

AI assistance for writing prompts for generation nodes. One endpoint, three
actions — discriminated by the `action` field. Each call is charged for the
tokens it used at the model's rate on the lane that served it (a hold first,
then the real charge; ≈4 credits<!-- credits: prompt-helper:gemini-3.6-flash --> typical on the default Gemini 3.6 Flash —
[LLM model rates](pricing/llm-models.md)); a refusal the provider billed is
charged for that usage.

### `POST /v1/prompt-helper/wizard`

| Action | Body | Response |
|---|---|---|
| `analyze` | `{ action, nodeType, prompt?, provider?, style?, aspectRatio?, duration?, llmModel?, reasoningEffort?, advancedMode?, temperature?, maxTokens?, nodeContext?, userPreference? }` | `{ jobId, questions }` |
| `generate` | `{ action, nodeType, selections[], originalPrompt?, ... }` | `{ jobId, prompt, recommendedModel? }` |
| `enhance` | `{ action, nodeType, prompt?, ... }` (no selections) | `{ jobId, prompt, recommendedModel? }` |

- **`analyze`** — turns a rough idea into guided questions. Each question is
  `{ category, label, options[], selected, allowCustom, multi? }`. Omit
  `prompt` to build the questions from scratch.
- **`generate`** — builds a single optimized prompt from the chosen answers.
  Each selection is `{ category, value, isCustom }`. `originalPrompt` is woven
  in when supplied.
- **`enhance`** — one-shot "improve this prompt": skips the questions
  round-trip and returns the optimized prompt directly.

`recommendedModel` is present on `generate` / `enhance` when the wizard can
suggest a provider/model for the target node type.

**Errors:** 400 `validation_error` · 401 `unauthorized` · 503
`provider_unavailable` · 502 `malformed_response` · 500 `llm_error`.

The same endpoint is wrapped by the SDK (`client.promptHelper.{analyze,
generate,enhance}`), the MCP tools (`analyze_prompt` / `generate_prompt` /
`enhance_prompt`), and the CLI (`nodaro prompt wizard/analyze/generate/enhance`).

## 16. Presets

Your saved node presets — create, update, delete, import, reorder and file them
in folders — your favorites, and the built-in factory catalog. A preset's
`data` is captured node config; merge it into a node's data when you build a
workflow to "apply" it.

**Auth/scope:** same bearer-token auth as every other endpoint
(`ndr_…` / `ndr_app_…` / Supabase JWT) — except the built-in catalog,
`GET /v1/node-presets/factory`, which needs **no auth at all**: it is the
deployment's own list, the same for everyone and holding no user data, so a
client app can show it (names, example pictures, how many photos each preset
needs) to visitors who are not signed in and ask for a login only when they
generate. Public, same 5-minute cache as the model catalog
(`Cache-Control: public, max-age=300`); an invalid or expired token sent with
it is ignored. For
everything else: an OAuth app token needs `presets:read` for the reads and
`assets:write` for the writes; your own API key needs neither. A personal key
limited to some workflows cannot reach your own presets (`403 forbidden`) — the
factory catalog it reads as anyone can.

### Reads

| Method | Path | Query | Purpose |
|---|---|---|---|
| `GET` | `/v1/node-presets` | `nodeType` (optional) | Your custom presets (newest first). |
| `GET` | `/v1/node-presets/factory` | `nodeType` (**required**) | The built-in catalog for a node type. **No auth needed.** |
| `GET` | `/v1/node-presets/factory/groups` | `nodeType` (**required**) | The built-in catalog's categories, in the order a picker shows them (shelf by shelf; a shelf's named groups in the design's order, the rest in catalog order): `{ data: [{ group, shelf, count, previewUrl, previewUrls }] }`, each group's name, the shelf a picker files it under (`video`, `marketing`, `photos`, `creative`, `life`, `pro`, or `more` for a group no shelf names yet), how many presets it holds, the example picture of its first preset that has one (or `null`) and its first three example pictures in catalog order (`previewUrls`, each once; empty when none has one). A few KB, for a menu or a shelf that lists the categories without the whole catalog. **No auth needed.** |
| `GET` | `/v1/node-presets/favorites` | `nodeType` (**required**) | Your favorite preset ids (see [Favorites](#favorites)). |
| `GET` | `/v1/node-preset-groups` | `nodeType` (optional) | Your preset folders/sections. |

A custom preset has `{ id, nodeType, name, description?, data, groupId?, tags, sortOrder, minReferences, needsImage, previewUrl, createdAt, updatedAt }`. The factory response is `{ data: [...] }`, where each entry has `{ id, name, description?, group?, groupKind?, section?, platforms?, data, minReferences, needsImage, references?, sheet?, previewUrl, previewSrcSet? }`.

**Where a preset is filed — `group`, `section`, `platforms`.** `group` is the folder
(the Create Image tiles' groups are the everyday ones: YouTube, Shorts · TikTok, Social &
Ads, Business, Life & Events, Layout, Text). `section`, when present, is a sub-heading inside
the group — a YouTube topic such as `"Finance & Crypto"`, or `"Instagram feed"`. `platforms`,
when present, is where the result is meant to be posted, most fitting first
(`["TikTok", "Reels", "Shorts"]`, `["LinkedIn"]`, `["Print", "Etsy"]`). Both are left out
on a preset that has neither (a look, a layout, a studio folder), so group and filter by them
only when they are there.

**Photos a preset works from — `minReferences` / `needsImage`.** `minReferences`
is how many connected reference images the preset works from (0 = none), and
`needsImage` is `true` when it is at least one. Run such a preset with that
many reference images attached — with `presetId` on `POST /v1/generate-image`
(§4f), send them as `referenceImageUrls`; without them it describes a photo
that is not there. The Reference Sheet, Cast & Consistency, Edit by Name, Face Privacy,
Edits, Portrait Transformations and Stylized Subject presets need one (Cast Mega
Grid two), and so does every template whose prompt uses `{image:N}` tokens —
its count is the highest N. A preset of your own is counted the same way, from
the `{image:N}` / `{image:N:label}` tokens in its prompt, its pre/post text and
its negative prompt.

**Photos with a job each — `references`.** On a factory preset whose photos differ,
`references` lists them in the order to send them: `[{ "role": "face", "required": true },
{ "role": "body", "required": false }]` is a face photo, then a full body photo if there is
one. Absent when any photo will do.

**A grid to split — `sheet`.** On a factory preset that makes a regular grid of views,
`sheet` is `{ cols, rows, panels }`: `panels` names each view, row by row, left to right
(`face-front`, `face-45`, `face-profile`, `body-front`, `body-side`, `body-back`). Cut the
result into `cols` × `rows` parts with `POST /v1/split-image` to use each view on its own:
`{ imageUrl, gridCols, gridRows, names, rowCut: "gap" }`. The model is asked for an even grid
but does not always draw one; `rowCut: "gap"` cuts at the empty band between the rows (the
default, `"equal"`, cuts equal heights; columns are always equal). The answer is
`{ images: [{ name, url }], rowsFound }`: `rowsFound: false` means a boundary had no clear
band and was cut at the equal height. Show the parts before you use them.

**Example pictures — `previewUrl`.** For a factory preset, an absolute URL on the
server you asked (`https://<host>/preset-previews/<nodeType>/<slug>.<hash>.webp`),
or `null` while the preset has no picture yet. The name changes whenever the
picture does, so a URL can be cached for good. A preset the deployment ships of
its own carries the picture it named: an absolute URL, or a **path on the
deployment's site** (`/brand/presets/harbor.webp`) for a file it ships there.
The REST routes (`/factory`, `/factory/groups`'s `previewUrl` and `previewUrls`)
give that path as it is, the same on every host the deployment serves the app
on: a page that site serves uses it as given, any other client resolves it
against the address it called the API at. The MCP tools give it absolute, on
the host the client connected through. For a preset of your own, the preset's
own copy of the image you gave it (see Writes), or `null`.

**Sizes — `previewSrcSet`.** A factory preset's picture comes in two sizes: the
tile picture (`previewUrl`, 512px wide) and a full-screen one (up to 1024px
wide, under `/preset-previews/1024/…`). `previewSrcSet` names both with their
real widths, ready for an `<img srcset>`, so the browser picks by the room it has:

```html
<img src="{previewUrl}" srcset="{previewSrcSet}" sizes="(min-width: 900px) 80vw, 100vw" alt="{name}">
```

It is present only on a preset that has both files, and never on a preset of
your own. The MCP listing leaves it out.

**Shape — `previewWidth`, `previewHeight`.** The tile picture's real width and
height, so a client draws each picture in a box of its own shape before it
loads (a preset's `data.aspectRatio` is what it generates, which is not always
its picture's shape). Present on a factory preset with a committed picture;
never on a preset of your own.

### Writes

| Method | Path | Body / Query | Purpose |
|---|---|---|---|
| `POST` | `/v1/node-presets` | `{ nodeType, name, description?, data, groupId?, tags?, sortOrder?, previewUrl? }` | Create a preset. Answers `201` with the preset. |
| `PATCH` | `/v1/node-presets/:id` | any of `name`, `description`, `data`, `groupId`, `tags`, `sortOrder`, `previewUrl` (`null` removes it); optional `expectedUpdatedAt` | Rename, replace the config, move or set the preview. |
| `DELETE` | `/v1/node-presets/:id` | optional `expectedUpdatedAt` query parameter | Delete a preset (and its favorite entries). |
| `POST` | `/v1/node-presets/import` | `{ presets: [{ nodeType, name, description?, data, previewUrl? }] }` (up to 500) | Create many at once. Returns `{ data: { imported } }`. |
| `POST` | `/v1/node-presets/reorder` | `{ groups?: [{ id, sortOrder }], presets?: [{ id, groupId?, sortOrder }] }` | Positions, and moves between folders. Returns `{ data: { ok: true } }`. |
| `POST` | `/v1/node-preset-groups` | `{ nodeType, name, kind?, sortOrder? }` | Create a `folder` (default, collapsible) or a `section` (a flat header). |
| `PATCH` | `/v1/node-preset-groups/:id` | `{ name?, sortOrder? }` | Rename or move a folder. |
| `DELETE` | `/v1/node-preset-groups/:id` | — | Delete a folder; its presets move out of it, none are deleted. |

- A preset's `name` is unique per node type, ignoring case: create and update answer `409 name_taken`; import keeps both by naming the newcomer "… (imported 2)".
- `data` is at most 64 KB. Runtime keys (results, job ids, the node's label) are stripped; an imported preset with nothing left is skipped.
- `groupId` must be one of your folders (`400 invalid_group`).
- `previewUrl` must be one of your own images on this platform — an upload or a finished generation result (png, jpg, webp, gif or avif) — and the file must already exist. Anything else answers `400 validation_error` naming the field (`presets[3].previewUrl` on import). Set it once the job that makes the picture has completed.
- The preset keeps its **own copy** of that picture, and the response's `previewUrl` is the copy's address (under `node-presets/`), not the one you sent: deleting the original from your library never breaks the preset. Setting the same picture again reuses the copy; the copy is deleted once no preset of yours uses it.
- `expectedUpdatedAt` (the `updatedAt` you read) makes an update or delete refuse with `409 conflict` when the preset changed since.
- A preset or folder that is not yours, or an id that is not a uuid, answers `404 not_found` (with `expectedUpdatedAt` too: ownership is checked before the revision).
- Each account keeps at most 5,000 presets, 500 folders and 2,000 favorites. Past that, a create, an import or a favorite answers `409 limit_reached` and writes nothing (an import that does not fit whole imports none).
- One reorder moves at most 2,000 presets and 500 folders from the editor, and 500 presets and 100 folders from an API key or an OAuth app; more answers `400 validation_error` — send the rest in another call.
- Writes are limited to 60 a minute per credential (import: 10), then `429 rate_limit_exceeded`.

```bash
# Your custom generate-image presets
curl -s https://app.nodaro.ai/v1/node-presets?nodeType=generate-image \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq '.data[].name'

# Built-in catalog: the presets that need a photo, and their example pictures (no token needed)
curl -s "https://app.nodaro.ai/v1/node-presets/factory?nodeType=generate-image" \
  | jq '.data[] | select(.needsImage) | {id, minReferences, previewUrl}'

# Save a preset of your own, with one of your images as its picture
curl -s -X POST https://app.nodaro.ai/v1/node-presets \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"nodeType": "generate-image", "name": "Studio portrait", "data": {"provider": "gpt-image-2", "aspectRatio": "3:4", "prompt": "{image:1:person}, studio portrait, soft key light"}, "previewUrl": "https://cdn.example.com/images/<jobId>.png"}' | jq '.data | {id, minReferences, previewUrl}'

# Rename it, refusing if it changed elsewhere since you read it
curl -s -X PATCH https://app.nodaro.ai/v1/node-presets/<presetId> \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Studio portrait (warm)", "expectedUpdatedAt": "<updatedAt>"}' | jq .data.name
```

### App settings presets

The same personal library supports app settings under logical namespaces. `recast-render` stores Recast generation settings; it is not an executable node type. Factory entries are read-only and personal entries remain private to their owner across devices.

Its `data` is a strict complete snapshot:

```json
{
  "schemaVersion": 1,
  "provider": "seedance-2-5",
  "resolution": "480p",
  "segmentSec": "max",
  "renderMethod": "extend",
  "anchorMode": "upfront",
  "citeStyle": "bare",
  "promptTiming": true,
  "textOnly": false,
  "interactive": true,
  "anchorGates": false,
  "musicGates": true,
  "musicSource": "generated"
}
```

`segmentSec` accepts `max`, `scenes-max` (Long), or `scenes` (Short). `resolution` accepts `480p`, `720p`, `1080p`, or `4k`; `renderMethod` accepts `extend` or `keyframes`; `anchorMode` accepts `upfront`, `progressive`, or `none`; `citeStyle` accepts `bare` or `rich`; `musicSource` accepts `generated`, `original`, or `upload`. All switches are booleans. Unknown fields and schema versions are rejected on create, replacement and import. Source media, cast references, prompts, uploaded track URLs, rights attestations and results are excluded. Applying an Original or Upload music choice uses the target project's own media; it never prepares or uploads audio automatically.

These are written with the same routes as any preset — create with `POST /v1/node-presets`, rename or replace data with `PATCH /v1/node-presets/:id`, and delete with `DELETE /v1/node-presets/:id` — and they need no photos and carry no preview (`minReferences: 0`, `previewUrl: null`). Send the `updatedAt` returned by the library as `expectedUpdatedAt`: a concurrent change returns `409 conflict` and requires a refresh. Applying a preset updates settings and refreshes the quote; it does not submit generation. Validate the target model's current capabilities before generating.

A preset may carry `promptPrefix` / `promptSuffix`; the MCP generation verbs wrap
the caller's prompt with them when `presetId` is passed (see
[Prompt pre & post text](./prompt-pre-post-text.md)).

### Favorites

Per-user **favorites** let you star presets (factory or custom) so they surface
at the top of the editor's preset dropdown. The read needs `presets:read` from
an OAuth app token, the writes `assets:write`.

| Method | Path | Query / Body | Purpose |
|---|---|---|---|
| `GET` | `/v1/node-presets/favorites` | `nodeType` (**required**) | Your favorited preset ids for that node type, most-recent first. Returns `{ data: string[] }`. |
| `POST` | `/v1/node-presets/favorites` | body `{ nodeType, presetId }` | Add a favorite (idempotent). Returns `{ data: { success: true } }`. |
| `DELETE` | `/v1/node-presets/favorites` | `nodeType`, `presetId` (**required**) | Remove a favorite (idempotent). Returns `{ data: { success: true } }`. |

A favorite id is either a **factory preset id** (e.g.
`generate-image/character-board`) or a **user-preset uuid**. Because factory ids
contain a `/`, url-encode `presetId` in the `DELETE` query string.

```bash
# Your favorited generate-image presets (most-recent first)
curl -s "https://app.nodaro.ai/v1/node-presets/favorites?nodeType=generate-image" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq '.data'

# Favorite a factory preset
curl -s -X POST "https://app.nodaro.ai/v1/node-presets/favorites" \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"nodeType": "generate-image", "presetId": "generate-image/character-board"}' | jq .

# Remove it again (url-encode the "/" in the factory id)
curl -s -X DELETE "https://app.nodaro.ai/v1/node-presets/favorites?nodeType=generate-image&presetId=generate-image%2Fcharacter-board" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq .
```

## 16b. Saved posts (inspiration wall)

Save a post you found (a [Social Search](./nodes/input/social-search.md) result)
with a note and tags, then come back to it on the **Inspiration** page or feed
it into a workflow. A save keeps a snapshot of the post, because links and
numbers on the platform change, and the post's still is copied into your
storage so the wall outlives the platform's expiring image links. The copy
counts toward your storage and stays out of the media picker. One save per
post: saving the same post again updates its note and tags.

| Method | Path | Query / Body | Purpose |
|---|---|---|---|
| `GET` | `/v1/saved-posts` | `platform`, `tag`, `q`, `cursor`, `limit` (1-100, default 40) | Your saves, newest first. Returns `{ data: SavedPost[], nextCursor }`. |
| `POST` | `/v1/saved-posts` | body `{ post, note?, tags?, source? }` | Save a post (`post` is a `SocialPost`, exactly as Social Search returns it). `201` with the new save; `200` with the existing save when the post was already saved. |
| `POST` | `/v1/saved-posts/lookup` | body `{ postIds }` (up to 200) | Which of these posts you saved. Returns `{ saved: [{ postId, id }] }`. |
| `PATCH` | `/v1/saved-posts/:id` | body `{ note?, tags? }` | Change a save's note or tags. |
| `DELETE` | `/v1/saved-posts/:id` | none | Remove a save and its copied still. Returns `{ success: true }`. |

Tags are stored lower-case without a leading `#`: at most 10 per save, 40
characters each. A comma in any script splits a tag (`"hooks, openers"` is two
tags), and braces, quotes and backslashes are removed. A note is up to 2,000
characters. `q` finds words in the note, the post's text and its title.
`nextCursor` is an opaque token; pass it back as `?cursor=` for the next page
(`null` on the last page). A cursor the list did not give out is refused with
`400 invalid_cursor`.

The post is checked before it is stored. A post without an id, a supported
platform, an `http(s)` link, an author (`handle` and `name`) or text is refused
with `400`; any other field of the wrong kind (a count that is not a number, a
link that is not `http(s)`) is dropped. A post snapshot over 64 KB is refused
with `413 post_too_large`.

`thumbnailUrl` is the copied still, or `null` when there is none (the copy
failed, or it was cleaned up under the account's
[media retention](#8b-pay-as-you-go-accounts)); the post's own
`media.thumbnailUrl` is then the only, expiring, link. Saving the post again
copies the still again.

OAuth app tokens need `assets:read` for the reads and `assets:write` for the
writes (no-op for user / API-key auth: you own the resources). Saving is
limited to 30 requests a minute per token (`429`). On a server that does not
have saved posts yet, the reads answer empty and the writes answer
`503 not_available`.

```bash
# Save one post from a Social Search run (post.json holds that post)
curl -s -X POST https://app.nodaro.ai/v1/saved-posts \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$(jq -n --slurpfile p post.json '{post: $p[0], note: "strong hook", tags: ["hooks"]}')" | jq .

# Your saved TikTok posts tagged "hooks"
curl -s "https://app.nodaro.ai/v1/saved-posts?platform=tiktok&tag=hooks" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq '.data[] | {url, note}'
```

The same routes are wrapped by the SDK (`client.savedPosts`), the MCP tools
(`save_post` / `list_saved_posts`) and the CLI (`nodaro saved-posts`).

## 16d. Collections

Where a workflow's records live: named sets of records a workflow saves to and
reads back (see [Collections](./features/collections.md)). A record holds a
title, a text (up to 20,000 characters), a link, media links (as given — never
fetched, never copied), up to 50 scalar `fields` and a `source`. Text and links
only, never files. Available on every edition.

| Method | Path | Query / Body | Purpose |
|---|---|---|---|
| `GET` | `/v1/collections` | none | Your collections, newest first, each with `recordCount`. Returns `{ data: Collection[], available, caps: { collections, records } }` — `available: false` on a server whose database does not have collections yet (then `data` is empty), `caps` are yours (`null` = no limit). |
| `POST` | `/v1/collections` | body `{ name, description? }` | Create a collection. `201`; `409 name_taken` when you already have one by that name (case-insensitive); `403 collection_limit_reached` at your plan's cap. 30 a minute. |
| `GET` | `/v1/collections/:id` | none | One collection, with `usedCount` (how many of its live records are used) and `trashCount` (how many sit in the Trash) — both left out on a server whose database predates the usage release. `recordCount` counts every record, the Trash included: that is what the cap sees. |
| `PATCH` | `/v1/collections/:id` | body `{ name?, description? }` | Rename or re-describe (`409 name_taken` when the new name is already yours). |
| `DELETE` | `/v1/collections/:id` | none | Remove a collection and every record in it. Returns `{ success: true }`. |
| `GET` | `/v1/collections/:id/records` | `q`, `since` / `until` (an ISO date **and** time, e.g. `2026-10-06T00:00:00Z`; `until` is exclusive), `usage` (`all`, the default, `unused` — not used yet — or `used`), `status` (`active`, the default — the live records — or `trash`), `order` (`newest`, the default, or `oldest`), `cursor` **or** `offset` (0–1,000,000; a numbered page is `offset = (page − 1) × limit`), `limit` (1-100, default 50) | The records. Returns `{ data: CollectionRecord[], nextCursor, total? }` — `total`, how many match the filters in all, comes with a page asked for by `offset` (a cursor walk never pays for the count). Each record carries `usedAt` (null until it is used), `usedBy` (who used it, the shape of `source`) and `deletedAt` (null while it is live); `source` and `usedBy` carry `workflowName` and `projectId` when the workflow is yours. |
| `PATCH` | `/v1/collections/:id/records/:recordId` | body `{ used: boolean, source? }` | Mark a record used (`usedAt` now, `usedBy` = `source`, which defaults to `{ via: "api" }`) or not used again (`used: false`). Returns the record. `404 not_found` for a record that is not yours; `503 not_available` on a server whose database predates the usage release (an older server has no such route and answers 404, and ignores `usage` / `until` / `order` on the list). |
| `POST` | `/v1/collections/:id/records` | body `{ title?, text?, url?, media?, fields?, dedupeKey?, source?, item? }`; header `Idempotency-Key` (optional, up to 200 characters) | Save one record. `201 { record, outcome: "inserted", evicted }`; `200` with `outcome: "duplicate"` (the same dedupe key is already there — the existing record comes back) or `"replayed"` (a write with the same `Idempotency-Key` already happened); `409 conflict` when a rule fired but that record was removed in the same instant (send it again). 120 a minute. |
| `DELETE` | `/v1/collections/:id/records/:recordId` | none | Move one record to the collection's **Trash** — it leaves every list, node read, export and MCP read, keeps its dedupe key (the same story saved again is a duplicate of it and stays in the Trash), and still counts toward the cap. Returns `{ success: true }`; `503 not_available` on a server whose database predates the Trash (nothing is deleted in its stead). |
| `DELETE` | `/v1/collections/:id/records/:recordId/permanent` | none | Delete a record that is already in the Trash, for good. `409 not_in_trash` for a live record (move it to the Trash first), `404 not_found` when it is not yours. |
| `POST` | `/v1/collections/:id/records/:recordId/restore` | none | Bring a record back from the Trash. Returns the record; `404 not_found` when it is not yours; `503 not_available` on a server whose database predates the Trash. |
| `POST` | `/v1/collections/:id/records/bulk` | body `{ ids: string[] (1–100), action: "trash" \| "restore" \| "delete" }` | Move many records to the Trash, bring them back, or (`delete`) remove records already in the Trash for good, in one call. `404 not_found` for a collection that is not yours; only the ids that are yours in that collection and not already in the asked state change. Returns `{ updated }`. 120 a minute. |
| `GET` | `/v1/collections/:id/export` | `format` (`csv`, the default, or `json`), `since`, `until`, `usage`, `q` | The whole collection as a file, newest first (`Content-Disposition: attachment`); the CSV ends with `used_at` and `used_by` columns. 10 a minute. |

**Mapping an item.** Instead of (or besides) the explicit fields, send `item`:
any JSON — a Telegram post, a Social Search result, an article object an LLM
wrote — and the server maps it: title ← `title` / `headline` / `name`; text ←
`text` / `body` / `caption` / `description`; link ← `url` / `postUrl` / `link`;
media ← `media[]` and the `imageUrl` / `videoUrl` / `audioUrl` keys; every other
scalar lands in `fields`. An explicit field wins over the mapping. A record with
no title, text, link or medium is refused (`400 empty_record`).

**One record per story.** The dedupe key is `dedupeKey` when given, else the
link, else the item's `slug` / `id` / `postId`; it is trimmed, lower-cased and
unique within the collection. Keys and idempotency keys are both optional — a
record with neither is always inserted.

**Caps.** Your plan's caps come back on the list (`caps`; pay-as-you-go
accounts get Basic's). Past the records cap the oldest records are evicted
after the write; `evicted` says how many. On a self-hosted server the caps are
the operator's two env ceilings (unset = `null`, no limit). A cap the server
cannot determine for a request (a failed plan lookup) is `null` for that
request — nothing is ever evicted on a guess.

`q` finds words in the title, the text and the link. `nextCursor` is an opaque
token; pass it back as `?cursor=` (`null` on the last page); a cursor the list
did not give out is refused with `400 invalid_cursor`. In the CSV export, a
cell starting with `=`, `+`, `-` or `@` is prefixed with `'` so a spreadsheet
opens it as text.

OAuth app tokens need `assets:read` for the reads and `assets:write` for the
writes (no-op for user / API-key auth). On a server that does not have
collections yet, the list answers `available: false`, the other reads answer
`404` and the writes answer `503 not_available`.

```bash
# Create a collection, then save one feed post into it
curl -s -X POST https://app.nodaro.ai/v1/collections \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"News","description":"Articles the pipeline wrote"}' | jq -r .id

curl -s -X POST "https://app.nodaro.ai/v1/collections/$COLLECTION_ID/records" \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: run-42-item-0" \
  -d "$(jq -n --slurpfile p post.json '{item: $p[0], fields: {topic: "tech"}}')" | jq '{outcome, evicted, id: .record.id}'

# What was saved in the last two days, as CSV
curl -s "https://app.nodaro.ai/v1/collections/$COLLECTION_ID/export?since=$(date -u -d '2 days ago' +%FT%TZ)" \
  -H "Authorization: Bearer $NODARO_TOKEN" -o news.csv
```

The same routes are wrapped by the SDK (`client.collections`), the MCP tools
(`list_collections` / `read_collection` / `add_collection_record`) and the CLI
(`nodaro collections`).

## 16e. Palettes and moodboards

Your own colour palettes and moodboards, used on generate-image as a
direction: `direction.colorLook: "palette:<id>"` names the palette's colours in
the prompt, and `direction.style: "moodboard:<id>"` adds the moodboard's
description to the prompt and sends its images as style references after your
own references, up to the model's reference limit. The whole contract — what
the prompt gets, how the images are capped, the `moodboard_images_not_sent`
warning, pricing and errors — is on its own page:
[Palettes and moodboards](./palettes-and-moodboards.md). Available on every
edition.

| Method | Path | Query / Body | Purpose |
|---|---|---|---|
| `GET` | `/v1/palettes` | `limit` (1-100, default 50), `cursor` | Your palettes, newest first. Returns `{ data: ColorPalette[], nextCursor }`. |
| `POST` | `/v1/palettes` | body `{ name, colors, description? }` | Create a palette: 1–80-character name, 2–12 `#RRGGBB` colours (stored upper case), a note of up to 500 characters. `201`. |
| `GET` | `/v1/palettes/:id` | none | One palette. |
| `PATCH` | `/v1/palettes/:id` | body: any of `name`, `colors`, `description` | Only the fields sent are written; `description: null` clears it. |
| `DELETE` | `/v1/palettes/:id` | none | Returns `{ success: true }`. |
| `GET` | `/v1/moodboards` | `limit`, `cursor` | Your moodboards, newest first. Returns `{ data: Moodboard[], nextCursor }`. |
| `POST` | `/v1/moodboards` | body `{ name, description?, images }` | Create a moodboard: a description of up to 1,000 characters (the words that go into the prompt) and 1–12 images `{ url, caption? }` — `http(s)` links, never `localhost` or a private address, kept as links (never copied). `201`. |
| `GET` | `/v1/moodboards/:id` | none | One moodboard. |
| `PATCH` | `/v1/moodboards/:id` | body: any of `name`, `description`, `images` | Only the fields sent are written; `images` replaces them all. |
| `DELETE` | `/v1/moodboards/:id` | none | Returns `{ success: true }`; the linked images are untouched. |

Another person's palette or moodboard answers `404` like one that does not
exist. OAuth app tokens need `assets:read` for the reads and `assets:write` for
the writes; writes are limited to 30 requests a minute. On a server that does
not have them yet, the lists answer empty and the writes answer
`503 not_available`. The same routes are wrapped by the SDK (`client.palettes`,
`client.moodboards`), the MCP tools (`list_palettes` / `save_palette` /
`list_moodboards` / `save_moodboard`; `generate_image` takes `palette_id` /
`moodboard_id`) and the CLI (`nodaro palettes`, `nodaro moodboards`).

## 16c. Competitors (Nodaro Cloud)

Track brands (your competitors, or your own) and get action cards: what
happened, why it matters, what to do, each with the posts it rests on. A
scan reads the brand's accounts and searches posts that name it, one Social
Search page per search; see [Competitors](./features/competitors.md).

| Method | Path | Body | Purpose |
|---|---|---|---|
| `GET` | `/v1/competitors` | none | Every tracked brand: `{ data: TrackedCompetitor[], historyMonths, limits }`, where `historyMonths` is how many months of scans your plan keeps (see **Over time**) and `limits.searchTerms` how many search terms your plan allows per brand (`0` = the name only, `null` = no cap). Each lists in `searchPlan` what its next scan searches (`{ kind, platform, term }`: `own` for an account, `about` for a term, or the name, searched on a platform), its `searchTerms` and the `pages` a scan runs. |
| `POST` | `/v1/competitors` | `{ brand, website?, accounts?, aboutPlatforms?, searchTerms?, isOwn?, schedule? }` | Track a brand. `brand` is its display name; `website` is optional (it only helps find the accounts). `accounts` takes a handle or link per platform: `tiktok`, `instagram`, `youtube` (`@handle` or `youtube.com/channel/…`; an old `youtube.com/c/…` or `/user/…` link is refused), `x`, `linkedin` (a company page, or a person's profile `linkedin.com/in/…`), `meta_ads` (advertiser). An account that cannot be read answers `400 invalid_account`, naming it and what its field takes. A repeated `aboutPlatforms` entry counts once. `searchTerms` (phrases or `#hashtags`, up to 100 characters each, repeats ignored without regard to case) are searched instead of the name; more than your plan allows answers `403 search_terms_limit` with `limit`. A brand whose scan would run more than 100 searches (one per account, plus one per platform for each term the plan lets it use) answers `400 too_many_searches`, saying how many it would run. `201` with the brand; `409 too_many_competitors` past 50 brands. |
| `GET` | `/v1/competitors/:id` | `?scan=<id>` optional | One brand with its latest scan (posts and cards), that scan platform by platform (`platforms`, see **Who is where**; `null` before its first scan) and its scan history (counts only). With `scan`, the brand as of that scan (`404 scan_not_found` for a scan that is not this brand's). |
| `GET` | `/v1/competitors/:id/history` | none | The brand's scans oldest first (free): `{ scans: [{ id, at, platforms: [{ platform, own, about, followers, usual, unit }] }] }` — per platform what each scan found and read; a scan stored before these were kept answers `null` for `own`, `about` and `followers`. |
| `GET` | `/v1/competitors/:id/compare` | `?from&to[&vsFrom&vsTo]` (ISO datetimes) | The brand over a period, and a second one to compare with (free): `{ periods: [{ from, to, platforms: [{ platform, own, about, usual, unit, followers, change, lessons, best }] }], posts }`. See **Over time**. `400 validation_error` when a period ends before it starts, is longer than a year, or `vsFrom` comes without `vsTo`. |
| `PATCH` | `/v1/competitors/:id` | any field of the above | Change it. `accounts` replaces the whole set: send every account to keep. A new `schedule` restarts its clock, so send it only to change it. While a scan of the brand runs, a change to `brand`, `accounts`, `aboutPlatforms` or `isOwn` answers `409 scan_running` (the scan was priced on them). A change to `accounts`, `aboutPlatforms` or `searchTerms` that would make the next scan run more than 100 searches answers `400 too_many_searches`. |
| `DELETE` | `/v1/competitors/:id` | none | Stop tracking it (its scans and cards go too). |
| `GET` | `/v1/competitors/cards` | none | Every card from each brand's latest scan, most urgent first: `{ cards, posts, record, brands }`, where `posts` holds the posts the cards rest on, `record` is your track record (see **Did it work?**) and `brands` gives each brand's latest scan platform by platform (see **Who is where**). |
| `GET` | `/v1/competitors/:id/lessons` | none | What works for the brand (free): `{ lessons, posts }`. `lessons.platforms[]` gives, per platform, the brand's own posts counted (`posts`), their median reach (`usual`, `null` below `lessons.minPosts` posts), the best and weakest post ids, and `lessons[]`: a trait its best posts share (`kind`: `short_videos`, `long_videos`, `format`, `question_hook`, `number_hook`, `short_caption`, `long_caption`, `hashtag`, `sound`, `weekday`), its `params` (`lift`, `posts`, `winners`, `unit` and the trait's value), the `evidence` post ids and an English `text`. `posts` holds every post they name. |
| `GET` | `/v1/competitors/actions` | none | The cards you marked done, newest first, with how each went (free): `{ actions, record, posts }`. See **Did it work?** |
| `POST` | `/v1/competitors/actions` | `{ cardId, postUrl? }` | "I did this" on a card on your wall (`cardId` from `/cards`), optionally with the full link to your post that came of it. `201` with `{ action, posts, created: true }`; a card marked before answers `200` with its mark (`created: false`; a link sent then fills an empty one). `404 card_not_found` when the card left the wall, `400 not_measurable` when its advice is not a post of yours, `400 short_link` for a short link, `409 too_many_actions` past 500 marks. |
| `PATCH` | `/v1/competitors/actions/:id` | `{ postUrl }` or `{ seen: true }` | Link the post that came of it (`null` removes the link; another post is judged afresh, the same post under another link keeps its verdict), or mark its verdict seen. |
| `DELETE` | `/v1/competitors/actions/:id` | none | Undo the mark (its verdict leaves your record). |
| `POST` | `/v1/competitor-discover` | `{ website }` | Find a brand's accounts from its website (free). Each account says whether the site linked it or it is a guess to check. |
| `POST` | `/v1/competitor-scan` | `{ competitorId }` | Scan now. Answers `{ jobId }` at once; poll the job. |

**Price.** A scan runs one Social Search page per account, and per platform
for each search term (or for the name, without terms): `TrackedCompetitor.pages`.
It is charged per page at the credit id `competitor-scan:per-page`,
22 credits<!-- credits: competitor-scan:per-page --> a page, summed (a quote for
`n` pages is `competitor-scan:per-page:<n>u`). The scan runs the searches it
was priced on, even if the brand changes before it starts. Searches that
fail are not charged; if every search fails the scan fails and nothing is
charged. Adding, reading and website lookups are free. On a server whose
per-page price is not set yet, a scan of up to 12 searches is charged at
`competitor-scan:<n>` and a larger one answers `503 price_not_configured`.

**Search terms.** With `searchTerms` set, the about-searches look for the
terms instead of the name, and a post counts as about the brand only when
it names one of them (or one of the brand's handles) as a whole word,
phrase, hashtag or mention; without terms the name is used the same way.
Plans allow Standard 3, Pro 5 and Business 10 terms; Free, Pay as you go and
Basic search the name only. After a downgrade the stored terms stay and a
scan uses the first ones the plan allows. When your plan cannot be read just
then, a write with search terms and a scan of a brand with terms answer
`503 plan_unavailable` (try again), and the list leaves out `limits` and
`historyMonths`.

**Schedule.** `weekly` (the default) or `daily` scans start on their own
and are charged like a manual scan; `off` scans only on request. A scan
that could not start (no credits, the feature not offered on your account)
is reported on the brand as `lastScanError`.

**Cards.** Each card has a `kind` (`outlier`, `launch`, `complaints`,
`spreading`, `sound`, `mentions_up`, `pace`, `market_sound`,
`top_in_sources`), a `priority` (1 act now, 2 opening, 3 good to know),
`params` (the numbers to phrase it with), the ids of the posts it rests on,
English `title` / `why` / `action`, and a `strength` from 0 to 1. The list
comes ordered: priority, then a fixed order of kinds, then strength, across
all your brands. Competitor scans do not produce `top_in_sources`. A scan's
`counts.okSearches` names the searches that returned (`own:tiktok`,
`about:reddit`); a post is new only against scans that could read its
platform.

**Who is where.** `brands` (on `/cards`, keyed by brand id: `{ scanId, at, platforms }`) and `platforms` (on `/:id`) list, per platform the latest scan searched or found posts on: `own` (the brand's own posts it kept there) and `about` (posts about the brand), `searched` (which of its searches ran there: `own` for the account, `about` for the name) and `failed` (which of those failed; `null` for a scan stored before failed searches were recorded by name that had failures, so it cannot say which), plus what works there: `usual` (the brand's typical reach there, in `unit`: `views`, `likes` or `points`), and `top` (its strongest lesson there, shaped as in `/lessons`). `usual`, `unit` and `top` are worked out when a brand is scanned, from the same scans `/lessons` reads, so they match `/lessons` until the next scan, and are `null` until a brand's first scan after they were added. Every tally also carries `followers` (the account's followers at that scan; `null` on YouTube and Reddit, which give none, or when no post of its own was read). `brands`, `platforms`, `searchPlan` and `followers` are absent from a server older than them.

**Over time.** Scans are kept for a window that follows your plan (`historyMonths` on the list: Free, Pay as you go and Basic a month; Standard 3; Pro 6; Business 12); older scans are deleted when the brand is next scanned. `/history` is the series. `/compare` reads the stored scans for one period (`from`–`to`) or two (`vsFrom`–`vsTo` as well): a post belongs to a period by the day it was published (a scan reads a month back, so one post shows up in several scans and is counted once, with its newest numbers; a post the platform gave no date for counts on the day the first scan saw it). Per platform: `own` and `about` (posts in the period), `usual` (the median reach of its own posts, `null` below three), `followers` (`{ value, at }` from the newest scan inside the period, `null` when none read them) and `change` (against the newest scan before the period, `null` when either side is unknown), `lessons` (what worked there, shaped as in `/lessons`; they need eight posts) and `best` (up to four post ids, best first). `posts` holds every post named.

**Did it work?** A mark keeps what the card said (`card`: its words,
`params`, `priority`, brand, platform, evidence) and its `outcome`, judged
from the scans of your own brand (the one with `isOwn`): `state` is `worked`,
`flat` or `missed` (a verdict on the one post tied to the card, with
`ratio`, `reach` and the `usual` it was compared with), `waiting` (too new,
or not scanned yet), `not_found`, `older_than_advice`, `no_baseline`,
`posts_since` (nothing tied; your posts since, no verdict), `no_posts_yet`
or `no_brand`. A post is tied by your link, or for a sound card by your
first post with that sound after the advice (`matchedBy`). `candidates`
lists your recent posts to pick the one from. The first verdict is kept in
`verdict` and does not change; `seenAt` is when you first saw it; `onWall`
is false once the card left the wall (it can then be marked anew). `record`
sums verdicts per family of advice (`sound`, `outlier`, `launch`,
`complaints`): `tried`, `worked`, `flat`, `missed`, `avgRatio`; `shown`
when there are enough to say, and `tier` (`proven`, `weak`, `neutral`): on
`/cards`, cards of a `proven` family come first within their priority and
`weak` ones last.

OAuth app tokens need `assets:read` for the reads and `assets:write` for the
writes, the marks and the website lookup; a scan spends credits, so it also needs a
`:write` or `:execute` scope. While the tables are missing on a server the
reads answer empty and the writes answer `503 not_available`; the marks
(`/v1/competitors/actions*`) answer `503 not_available` until their table
exists, and `/cards` then answers with an empty `record`.

```bash
# Track a brand from its website, then scan it
curl -s -X POST https://app.nodaro.ai/v1/competitor-discover \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -d '{"website": "acme.example"}' | jq .
curl -s -X POST https://app.nodaro.ai/v1/competitors \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -d '{"brand": "Acme", "accounts": {"tiktok": "acme", "instagram": "acme"}}' | jq '.id'
curl -s -X POST https://app.nodaro.ai/v1/competitor-scan \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -d '{"competitorId": "<id>"}' | jq .

# What to do now
curl -s https://app.nodaro.ai/v1/competitors/cards -H "Authorization: Bearer $NODARO_TOKEN" | jq '.cards[] | {id, title, action}'

# Did it work? Mark a card done with your post, then read how it went
curl -s -X POST https://app.nodaro.ai/v1/competitors/actions \
  -H "Authorization: Bearer $NODARO_TOKEN" -H "Content-Type: application/json" \
  -d '{"cardId": "<card id>", "postUrl": "https://www.tiktok.com/@you/video/123"}' | jq '.action.outcome'
curl -s https://app.nodaro.ai/v1/competitors/actions -H "Authorization: Bearer $NODARO_TOKEN" | jq '.record'
```

The same routes are wrapped by the SDK (`client.competitors`), the MCP tools
(`list_competitors`, `competitor_cards`, `competitor_lessons`,
`competitor_tried`, `mark_card_done`, `add_competitor`, `scan_competitor`)
and the CLI (`nodaro competitors`).

## 16d. Topics (Nodaro Cloud)

Follow a hashtag or phrase with no brand around it ("ai video"): each scan
searches it on the platforms you pick, keeps the posts that really name it,
and makes cards about what is spreading. Topics share the Competitors
schedule and history; see [Topics](./features/topics.md).

| Method | Path | Body | Purpose |
|---|---|---|---|
| `GET` | `/v1/topics` | none | Your topics: `{ data: TrackedTopic[], limits: { topics }, historyMonths }`. `limits.topics` is how many your plan allows (`0` = none, `null` = no cap). Each topic has `name`, `term`, `platforms`, `postCount`, `schedule`, its last scan, and `pages` (Social Search pages one scan runs). |
| `POST` | `/v1/topics` | `{ name, term?, platforms?, postCount?, schedule? }` | Follow a topic. `term` defaults to the name; `platforms` to TikTok, Instagram, YouTube and X (Reddit and LinkedIn too); `postCount` is `20` (the default), `40` or `60` posts per search; `schedule` `weekly` (the default), `daily` or `off`. `201` with the topic; `403 topic_limit` with `limit` past your plan's topics; `409 already_tracked` for a name you already follow. |
| `GET` | `/v1/topics/:id` | none | One topic with its latest scan (`posts`, `cards`, `counts`) and its scans (counts only, newest first). |
| `PATCH` | `/v1/topics/:id` | any field of the above | Change it; `409 scan_running` while a scan of it runs. |
| `DELETE` | `/v1/topics/:id` | none | Stop following it (its scans go too). |
| `GET` | `/v1/topics/:id/history` | none | Its scans oldest first (free): `{ scans: [{ id, at, platforms: [{ platform, posts, reach }] }] }`, the posts kept per platform and their summed reach (`null` where the platform gives none). |
| `GET` | `/v1/topics/cards` | none | The cards of every topic's latest scan, most urgent first: `{ cards, posts }`. Cards are the Competitors kinds that read posts about a subject (`spreading`, `complaints`, `mentions_up`), with `subjectId` the topic's id. |
| `POST` | `/v1/topic-scan` | `{ topicId }` | Scan now. Answers `{ jobId }` at once; poll the job. `403 topic_limit` when you follow more topics than your plan allows now (after a downgrade only the oldest ones scan). |

**Price.** A topic scan searches the term once per platform, reading
`postCount` posts: 20 is one Social Search page, 40 two, 60 three (YouTube
and Reddit read one page whatever is asked). It is charged per page at the
credit id `topic-scan:per-page`, 22 credits<!-- credits: topic-scan:per-page -->
a page, summed: four platforms at 60 posts, where YouTube reads one page,
is 3 + 3 + 3 + 1 = 10 pages, 220 credits<!-- credits: topic-scan:per-page@10 -->.
Searches that fail are not charged.

**Plans.** Standard follows up to 10 topics, Pro 30 and Business 50; Free,
Pay as you go and Basic none. OAuth app tokens need `assets:read` for the
reads and `assets:write` for the writes; a scan spends credits, so it also
needs a `:write` or `:execute` scope. On a server whose database does not
have topics yet, or whose topic price is not set, the routes answer
`503 not_ready`. When your plan cannot be read just then, adding a topic and
a scan answer `503 plan_unavailable` (try again), and the list leaves out
`limits` and `historyMonths`.

## 17. Community

The Community Library is an **admin-curated** catalog of shared characters,
locations, and objects. Admins publish; any logged-in user browses and **clones**
listings into their own library as independent copies. See
[Community Library](./community-library.md) for the feature overview, the
cloning model, and the likeness/consent safety rules.

> **Multi-user editions only.** These routes are registered on **Business** and
> **Cloud** instances. On a **Community** (single-user) instance they are not
> registered and return `404`.

`entity_type` is one of `character` / `location` / `object`. Listing records
returned by the read routes are sanitized to public columns: `id`,
`entity_type`, `creator_display_name`, `slug`, `title`, `description`,
`category`, `style`, `tags`, `preview_media_url`, `preview_images`,
`clone_count`, `favorite_count`, `created_at`.

### User routes (session auth)

All user routes require an authenticated bearer token (`ndr_…` / `ndr_app_…` /
Supabase JWT) and are scoped to the calling user.

| Method | Path | Purpose |
|---|---|---|
| `GET`  | `/v1/community/browse` | List public listings. Returns `{ data: Listing[], nextCursor }`. |
| `GET`  | `/v1/community/detail/:slug` | Fetch a single listing by `slug`. Returns `{ data: Listing }`; 404 `not_found` if missing/inactive. |
| `GET`  | `/v1/community/favorites` | The listings you've favorited. Returns `{ data: Listing[] }`. |
| `POST` | `/v1/community/listings/:id/clone` | Copy a listing into your library. Body `{ entityType }`. Returns `{ entityType, id }`. |
| `POST` | `/v1/community/listings/:id/favorite` | Toggle favorite. Returns `{ favorited }` (`true` after adding, `false` after removing). |
| `POST` | `/v1/community/listings/:id/report` | Flag a listing for moderation. Body `{ reason }`. Returns `{ ok: true }`. |

**`GET /v1/community/browse` query params:**

| Param | Type | Notes |
|---|---|---|
| `entityType` | `character \| location \| object` | Filter to one asset kind. |
| `q` | `string` | Full-text search across title / description / tags. |
| `category` | `string` | Filter to a single category. |
| `sort` | `popular \| newest` | Order by most-cloned or newest. Defaults to `newest`. |
| `cursor` | `string` | Opaque cursor from a previous page's `nextCursor`. |
| `limit` | `number` | Page size, capped at 50 (default 20). |

`nextCursor` is an opaque token; pass it back as `?cursor=` to page forward.
It is `null` when there are no more results.

**`POST /v1/community/listings/:id/clone`** copies the listing's assets into
**your own storage** — the clone is an independent snapshot that survives the
original being changed or taken down. Body is `{ entityType }` (must match the
listing's kind). When called with an **OAuth app token** it requires the
`assets:write` scope (no-op for user / API-key auth — you own the resources).
If your account is over its storage limit the route returns
`413 storage_limit_exceeded`.

**`POST /v1/community/listings/:id/report`** accepts a `reason` of
`real_person_no_consent` (depicts a real person without consent),
`inappropriate`, `ip_violation`, or `other`.

On a deployment that does not allow public work (`outputs.allowPublic: false`)
no listing is served: `GET /v1/community/browse` and `GET /v1/community/favorites`
answer empty lists, and a listing's card (`GET /v1/community/detail/:slug`), its
full detail (`…/full`) and a clone answer `404 not_found`.

```bash
# Browse the newest shared characters
curl -s "https://app.nodaro.ai/v1/community/browse?entityType=character&sort=newest" \
  -H "Authorization: Bearer $NODARO_TOKEN" | jq '.data[] | {slug, title}'

# Clone one into your library
curl -s -X POST "https://app.nodaro.ai/v1/community/listings/$LISTING_ID/clone" \
  -H "Authorization: Bearer $NODARO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"entityType": "character"}' | jq .
# → { "entityType": "character", "id": "<new-asset-id>" }
```

### Admin routes (admin auth)

Publishing and moderation are **admin-only** — these routes require an admin
token. `entityType` in the path is one of `character` / `location` / `object`.

| Method | Path | Purpose |
|---|---|---|
| `POST`   | `/v1/admin/community/:entityType/:id/publish` | Publish one of your own assets to the catalog. Returns `{ slug, id }`. |
| `DELETE` | `/v1/admin/community/listings/:id` | Unlist + deactivate a listing and purge its preview blobs. Returns `{ ok: true }`. |
| `GET`    | `/v1/admin/community/reports` | List open (unresolved) reports. Returns `{ data: Report[] }`. |
| `POST`   | `/v1/admin/community/listings/:id/takedown` | Take a reported listing down: deactivate it, resolve its open reports, purge preview blobs. Returns `{ ok: true }`. |

**`POST /v1/admin/community/:entityType/:id/publish` body:**

| Field | Type | Required | Notes |
|---|---|---|---|
| `title` | `string` | yes | 1–120 chars. |
| `description` | `string` | no | Up to 2000 chars. |
| `category` | `string` | no | Up to 60 chars. |
| `style` | `string` | no | Up to 60 chars. |
| `tags` | `string[]` | no | Up to 20 tags, 40 chars each. |
| `attestation` | `true` | yes | Must be literally `true` — the admin attests they have rights to share the asset. |
| `likenessAttestation` | `boolean` | conditional | **Required (`true`) for `entityType === "character"`** — confirms any real person depicted consented and is 18+. Optional for locations/objects. |

The source asset (`:id`) must be one the admin owns; otherwise the route returns
`404 not_found`. A character publish without `likenessAttestation: true` is
rejected with `400 validation_error`. See
[Community Library → Safety](./community-library.md#safety-likeness-and-consent)
for why the likeness attestation is mandatory for characters.

```bash
# Publish a character (likeness attestation required)
curl -s -X POST "https://app.nodaro.ai/v1/admin/community/character/$CHARACTER_ID/publish" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "title": "Detective Mara",
        "description": "Noir-styled investigator",
        "category": "people",
        "tags": ["noir", "detective"],
        "attestation": true,
        "likenessAttestation": true
      }' | jq .
# → { "slug": "detective-mara", "id": "<listing-id>" }
```

## 18. Studio timeline export

> **Cloud edition only.** Export a Studio production timeline to a portable
> editing-project file so you can finish the cut in an external NLE. Registered
> on Cloud instances; on Community/Business it is not registered and returns
> `404`.

### `POST /v1/freecut-export`

Serialize a timeline (your scene composites + the cut decisions between them)
into either a **FreeCut JSON** (`freecut-v1`) or a **FCPXML** (`fcpxml-v1.10`)
project file, upload it to your storage, and return the file URL.

This endpoint is **0 credits** and rate-limited to **10 requests / minute**.
Auth is the same bearer token as every other endpoint (`ndr_…` / `ndr_app_…` /
Supabase JWT); no scope is required.

**Body:**

| Field | Type | Required | Notes |
|---|---|---|---|
| `format` | `"json" \| "fcpxml"` | yes | `json` → FreeCut JSON (`freecut-v1`, `application/json`); `fcpxml` → Final Cut Pro XML (`fcpxml-v1.10`, `application/xml`). |
| `timeline` | object | yes | The timeline to serialize (see below). |
| `name` | `string` | no | Up to 200 chars. A human label for your records. |

**`timeline` object:**

| Field | Type | Required | Notes |
|---|---|---|---|
| `scenes` | `Scene[]` | yes | ≥ 1 scene, in playback order. One video clip is emitted per scene. |
| `musicAssetUrl` | `string` | no (default `""`) | URL of the music track. Empty string skips the music track/lane entirely. |
| `narrationAssetUrl` | `string` | no | URL of a narration track. When present, emitted as a **separate** audio track/lane (not pre-mixed with music). |
| `fadeOutDurationSec` | `number` | no (default `0.8`) | Tail fade-out applied to the music clip (JSON only; FCPXML carries no fade primitive). |

**`Scene` object** (each entry of `timeline.scenes`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `sceneEntityId` | `string` | yes | Non-empty id for the scene. |
| `compositeUrl` | `string` (URL) | yes | The pre-merged scene composite video — becomes one clip on the video track. |
| `shots` | `Shot[]` | yes | ≥ 1 shot. Drives the scene's duration and, via the first/last shot's `cut_decision`, its head/tail trim and out-transition. |

**`Shot` object** (each entry of `scene.shots`):

| Field | Type | Required | Notes |
|---|---|---|---|
| `shot_id` | `string` | yes | Non-empty shot id. |
| `duration_seconds` | `number` (≥ 0) | yes | The shot's length; the scene clip's full duration is the sum of its shots. |
| `cut_decision` | object | no | The transition leaving this shot + in/out trims (see below). |

**`cut_decision` object:**

| Field | Type | Required | Notes |
|---|---|---|---|
| `in_offset_sec` | `number` | yes | Head-trim into the scene composite (applied from the **first** shot's `cut_decision`). |
| `out_offset_sec` | `number` | yes | Tail-trim off the scene composite (applied from the **last** shot's `cut_decision`). |
| `transition_to_next` | `"hard_cut" \| "dissolve" \| "match_cut" \| "overlap"` | yes | Transition into the next scene. `dissolve`/`overlap` overlap the timeline by their duration; `hard_cut`/`match_cut` butt-join (no overlap). |
| `transition_duration_sec` | `number` | no | Overrides the per-type default (`hard_cut`/`match_cut` → 0, `overlap` → 1.0, `dissolve` → 0.5). |

**Response (200):**

```json
{ "url": "https://…/exports/<userId>/freecut-<uuid>.json", "format": "json", "assetId": "<uuid-or-null>" }
```

- `url` — the R2 URL of the uploaded project file.
- `format` — echoes the requested `format` (`"json"` or `"fcpxml"`).
- `assetId` — the id of the `assets` row created for the file, or `null` if the
  asset-row insert failed (the file upload still succeeded, so `url` is valid).

**Errors:** 400 `validation_error` (the `issues` array carries the Zod
details) · 401 `unauthorized`.

**Concatenation note:** when none of a timeline's shots carry a `cut_decision`,
the export is a **simple concatenation** — one clip per scene laid end-to-end at
cumulative positions, all joins are hard cuts, and the music (if any) is a single
track spanning the whole timeline. Per-shot trims **within** a scene are not
honored; only the first and last shot's `cut_decision` of each scene contribute
(head trim / tail trim / out-transition), because the scene composite is already
pre-merged.

```bash
TOKEN="ndr_..."
BASE="https://app.nodaro.ai"

# Export a two-scene timeline as FreeCut JSON (simple concatenation —
# no cut_decision on any shot).
curl -s -X POST "$BASE/v1/freecut-export" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "format": "json",
        "name": "My Cut",
        "timeline": {
          "musicAssetUrl": "https://…/music.mp3",
          "scenes": [
            {
              "sceneEntityId": "scene-1",
              "compositeUrl": "https://…/scene-1.mp4",
              "shots": [{ "shot_id": "s1", "duration_seconds": 4 }]
            },
            {
              "sceneEntityId": "scene-2",
              "compositeUrl": "https://…/scene-2.mp4",
              "shots": [{ "shot_id": "s2", "duration_seconds": 6 }]
            }
          ]
        }
      }' | jq .
# → { "url": "https://…/exports/<userId>/freecut-<uuid>.json", "format": "json", "assetId": "<uuid>" }
```

## 18b. Video-editor projects (Cloud edition)

> **Cloud edition only.** The video editor saves a project to the signed-in
> person's account: its content, a revision counter, and labelled versions
> the person can go back to. On Community and Business the routes are not
> registered (`404`). On a Cloud deployment without a private bucket for
> project files, or a database without the project tables yet, every route
> answers `503 not_available`.

Every route needs a signed-in caller (a session, an API token or an OAuth app
token) and acts only on the caller's own projects. Once a route lets the
caller in, another person's project, a deleted one and a malformed id all
answer `404 not_found`, so a project that is not yours looks the same as one
that does not exist. An OAuth app token without the editor scope a route needs
is refused `403 insufficient_scope` before that, whatever the id (below).

**OAuth apps need the editor scopes.** An OAuth app token needs `editor:read`
for the reads (`GET`), and `editor:write` together with `editor:read` for
everything else: creating, renaming, deleting, claiming, releasing, saving,
cutting versions and restoring. These are
[consent-only scopes](oauth-flow.md#consent-only-scopes): a person grants them
only on the consent screen, so an app must ask for them there. The library
scopes `assets:read` and `assets:write` do not open these routes. A token
without the scope a route needs is refused `403 insufficient_scope`, naming the
missing scope (`missingScope`), and nothing changes. Your own session and a
full-access personal API token (one without a workflow limit) are not
scope-checked and reach every route; a personal API token
[limited to some workflows](#tokens-limited-to-some-workflows) is refused
`403 forbidden` on every one.

### One tab at a time

A project is edited from one browser tab at a time. A tab picks a holder id
(8 to 64 of `A-Z a-z 0-9 _ -`), claims the project before it edits, and sends
that holder id with every save and version request. Only the holder saves;
any other holder is refused `409 not_holder`. A claim whose holder has not
claimed or saved for 90 seconds can be taken by another tab; `takeover: true`
takes it at once. `GET /v1/editor-projects/:id` tells a tab whether a live
holder has the project (`held`).

A tab gives the claim up with `POST /:id/release`, or with its last save:
a save carrying `x-release: 1` releases the claim once it is stored (see
[Saving](#saving)). A page that is closing should use the save: the browser
sends both requests at once, and a release that reaches the server first makes
the save behind it `409 not_holder`. The claim answer's `release_on_save: true`
says the deployment takes `x-release`; on one that does not, the header fails
the browser's preflight check for a request from another origin, so send it
only after a claim answer has said so.

### Content, hashes and limits

A project's content is one JSON value. Its hash is the SHA-256, as 64
lowercase hex characters, of its **canonical text**: `JSON.stringify` with the
keys of every object sorted by UTF-16 code unit at every depth, arrays in
order, and no whitespace. The server re-canonicalises what it receives and
checks the hash itself; a request whose content does not have the hash it
names is refused `422 hash_mismatch` and nothing is stored.

| Limit | Value |
|---|---|
| Whole save body (`PUT`, gzip) | 5 MB |
| Patch save body (`PATCH`, gzip) | 1 MB |
| A patch, inflated | 5 MB |
| A project's content, inflated (and its canonical text): saves, patch results, version reads, restores | 8 MB |
| Operations in one patch | 20,000 (`add`, `remove`, `replace`, `test` only) |
| `add` / `remove` operations on an array position in one patch (a path whose last part is a number, empty, or `-`) | 2,000 (`422 too_complex` past it) |
| Saves per credential | 120 a minute for each of `PUT`, `PATCH` and restore, counted per route (`429` past it) |
| Version cuts per user | 30 a minute, `POST /:id/versions` and `x-cut-version` counted together (see [Versions](#versions)) |
| File reads per credential (`GET /:id/file`) | 120 a minute for the saved content, and, counted apart, 60 a minute for `?version=n` (`429` past it) |
| Project creates per credential (`POST /v1/editor-projects`) | 30 a minute (`429` past it) |
| Live projects per person | 500 (`409 too_many_projects` past it; deleted projects do not count) |
| Stored project files per person | 2 GB: the saved content of every live project plus all their versions (`413 project_storage_full` past it; deleted projects do not count). A save counts its new file less the file it replaces, and a save of the content already saved is never refused |
| Heavy requests per user at a time | 1 save, cut, restore or version read (`429 busy` for a second, see below); a save carrying `x-release` waits up to 5 seconds for its turn, at most 4 of a user's at a time on each server instance |
| Version request body (cut, restore) | 16 KB |
| Versions per project | 50, then up to 200 in all (see [Versions](#versions)) |
| Names and labels | 1 to 120 characters; a version's author 1 to 60 |

Over a size limit is `413 too_large`, whether the body itself or what it
inflates to.

**One heavy request at a time.** A user's save, version cut, restore and
version read each run alone: while one runs, another from the same user is
refused `429 busy` with `retry-after: 1`, and is safe to send again after that
second. Send saves one at a time (wait for each answer before the next), as
the editor does; reading the saved content (`GET /:id/file` without
`?version`) is never refused `busy`. `busy` is also the answer, rarely, when
the server has no capacity free for the work within 10 seconds.

A save carrying `x-release` is the exception: it is what a page sends as it
closes, and nobody is left to send it again. It waits up to 5 seconds for the
request running before it to finish, then runs after it. Past those 5 seconds, when 4 of your saves with `x-release`
already wait on the same server instance, or when the bodies of every user's waiting saves on that instance would
pass 64 MB, it is `429 busy` like any other. The limits are kept by each instance of the API: requests that reach
different instances do not wait for each other.

**Work that would cost too much.** Parsing, patching, hashing and comparing
content runs under a time and a memory limit. A save whose own work passes
them is refused `422 too_complex` and nothing is stored: send the content
whole with `PUT`, or make it smaller. A version read that passes them is
`500 version_unreadable`.

### Routes

| Method | Path | Body | Answer |
|---|---|---|---|
| `GET` | `/v1/editor-projects` | query `limit` (1–100, default 50) | `{ projects: [{ id, name, updated_at, size_bytes, revision }] }`, most recently updated first |
| `POST` | `/v1/editor-projects` | `{ name }` | `{ id, name, revision }` |
| `GET` | `/v1/editor-projects/:id` | — | `{ id, name, revision, updated_at, held, versions }` |
| `PATCH` | `/v1/editor-projects/:id` | `{ name }` | `{ id, name }` |
| `DELETE` | `/v1/editor-projects/:id` | — | `{ deleted: true }` |
| `POST` | `/v1/editor-projects/:id/claim` | `{ holder, takeover? }` | `{ held: true, release_on_save: true }`, or `409 held_elsewhere` |
| `POST` | `/v1/editor-projects/:id/release` | `{ holder }` | `{ released }` (`false` when that holder did not hold it) |
| `GET` | `/v1/editor-projects/:id/file` | query `version` (optional) | the content's gzip |
| `PUT` | `/v1/editor-projects/:id/file` | the whole content, gzip | `{ revision, saved, version?, released? }` |
| `PATCH` | `/v1/editor-projects/:id/file` | a JSON Patch, gzip | `{ revision, saved, version?, released? }` |
| `POST` | `/v1/editor-projects/:id/versions` | `{ label, author, holder }` | `{ number }`, or `{ number: null, unchanged: true }` |
| `POST` | `/v1/editor-projects/:id/versions/:n/restore` | `{ holder }` | `{ revision }`, `{ revision, unchanged: true }`, or `{ revision, repaired: true }` |

Names, labels and authors are trimmed. `versions` in `GET /:id` lists the
project's versions newest first, each `{ number, label, author, created_at,
size_bytes, kind }` (`kind` is `full` or `patch`, how the version is stored).
Deleting a project deletes its saved content and every version's content.

### Reading the content

`GET /v1/editor-projects/:id/file` answers the gzip of the saved content's
canonical text (`content-type: application/gzip`, `cache-control: no-store`)
with the header `x-revision`: the revision those bytes belong to. A project
that was never saved is `404 not_found`.

`?version=n` answers version `n`'s whole content the same way, with
`x-revision` (the project's current revision) and `x-version: n`. The answer
is always checked against the hash the version was cut with; a version whose
stored content is missing or does not match answers `500 version_unreadable`,
never other content. An unknown version is `404 not_found`; a `version` that
is not a whole number from 1 up is `400 validation_error`.

Both headers are readable by a page on another origin
(`access-control-expose-headers`).

### Saving

Both saves send `content-type: application/gzip` and these headers:

| Header | Required | Meaning |
|---|---|---|
| `x-holder` | yes | The tab's holder id. |
| `x-content-hash` | yes | The hash of the content the project will have after this save. |
| `x-base-hash` | `PATCH` only | The hash of the saved content the patch was computed from. |
| `x-cut-version` | no | A version label, URI-encoded, 1 to 120 characters once decoded and trimmed (blank is `400 validation_error`): after the save, a version of this save's content is cut with this label and author `you` (see [Versions](#versions)). |
| `x-release` | no | `1`: once the save is stored (and its version cut, with `x-cut-version`), the claim is given up for this holder. Any other value is `400 validation_error`. |

- **`PUT`** sends the gzip of the whole content.
- **`PATCH`** sends the gzip of an RFC 6902 JSON Patch (an array of
  operations) against the saved content. It is refused `409 base_mismatch`
  when `x-base-hash` is no longer the saved content's hash (another save
  landed first): send the whole content with `PUT` instead. Operations other
  than `add`, `remove`, `replace` and `test`, more than 20,000 of them, or a
  patch that does not apply, are `422 patch_failed`. More than 2,000 `add` or
  `remove` operations on an array position (a path whose last part is a
  number, empty, or `-`) are `422 too_complex`, before anything is applied:
  send the whole content with `PUT` instead.

The answer is `{ revision, saved }`. `saved: false` means the content was
already the saved content (nothing was written; the revision is unchanged),
which is also what a retry of a save that already landed answers. With
`x-cut-version`, the answer also carries `version` (the new version's number)
when a version was cut, and that version always holds this save's content. It
is absent when the saved content already was the newest version, when
another save landed before the version was cut, when the user has already
cut 30 versions in the last minute, or when a version would take the user's
stored project files past 2 GB (the save still stands either way). A version that
cannot be cut never fails the save.

With `x-release: 1`, the answer also carries `released`: `true` when the claim
was given up, `false` when this holder no longer held it (or the release
failed; the save still stands). Only a save answered `200` releases, `saved:
false` included; a refused save (`not_holder`, `base_mismatch`, `too_large`,
`hash_mismatch`, anything else) keeps the claim, which then lapses after 90
seconds. Since a save from a holder that no longer holds the claim is refused
`not_holder`, a save that reaches the server after the release is never stored
over the last one. Two uses at close:

- **A save is still on its way:** send its content again with `x-release`. Once
  the first copy has landed, the second finds its content already saved
  (`saved: false`) and releases; if the first never arrives, the second stores
  it.
- **A newer edit while a `PATCH` is on its way:** send it as two `PATCH`es,
  both with `x-release`: first the one from the saved content, then the one
  from the content on its way. Each is fenced by its `x-base-hash`, as is the
  `PATCH` on its way, so at most one applies and the others are refused.
  Read in that order, one applies however the save on its way lands (before
  both, between them, after both, or never); read the other way round, both
  are refused when that save lands between them. While a `PUT` is on its way,
  send the `PATCH` from its content, or the whole content when there is no
  difference: never the `PATCH` from the saved content, since a `PUT` carries
  no base and could land over it.
- **Nothing new to save:** a `PATCH` with an empty patch (`[]`) whose
  `x-base-hash` and `x-content-hash` are both the saved content's hash changes
  nothing, cuts the version `x-cut-version` names, and releases. It takes its
  turn like any save, so its release never lands beside another save of yours
  still running on that instance: with `x-release` it waits for that save (up
  to 5 seconds, then `429 busy`); without it, it is `429 busy` at once. In its
  turn it is answered from the project's record without reading the saved
  content, so it is never `422 too_complex`, `422 upload_blocked` or
  `500 file_missing` (its version is not cut when the saved file is gone). If
  the saved content is not that hash when its turn comes, it is
  `409 base_mismatch` and releases nothing.

### Versions

A version is cut by the server from the content already saved, never from
anything the request sends. `POST /v1/editor-projects/:id/versions` needs the
holder; it answers `{ number }` (versions are numbered 1, 2, 3… per project),
or `{ number: null, unchanged: true }` when the saved content is already the
newest version's. A project that was never saved is `404 not_found`; one whose
saved file is missing from storage is `500 file_missing`; one deleted while
the version was being cut is `404 not_found`. `author` is free text: the
editor uses `you` for a person's own versions and another name for a version
an agent made.

A user may cut 30 versions a minute, counting `POST /:id/versions` and
`x-cut-version` together. Past that, the `POST` is `429` in the rate-limit
envelope (`{ "statusCode": 429, "error": { "code": "rate_limit_exceeded", … } }`,
with `retry-after` in seconds), and a save's `x-cut-version` cuts nothing.

A version is stored as a difference from an earlier whole version (`kind:
patch`) only when the content is at most 2 MB and the difference is small;
otherwise it is stored whole (`kind: full`). Either way it reads back the same.

Each new version keeps the project within two limits, removing the oldest
versions first:

- **50:** past 50 versions, versions authored `you` and not labelled
  `Exported` are removed. A version by any other author, or labelled
  `Exported`, is kept.
- **200 in all:** past 200 versions, the oldest go even when they are another
  author's or labelled `Exported`.

The newest version is never removed, and neither is a version that another
kept version is stored against (it is removed only after them).

`POST /v1/editor-projects/:id/versions/:n/restore` makes version `n`'s content
the project's content:

1. A version `n` that does not exist is `404 not_found`.
2. When version `n` is the content saved now, the answer is
   `{ revision, unchanged: true }` and nothing else happens.
3. Version `n` is read and checked; one that cannot be read is
   `500 version_unreadable` and nothing has changed.
4. The current content is kept as a version labelled `Before restore`
   (author `you`), unless it already is the newest version. If that fails,
   the restore fails and nothing has changed. The one exception is a project
   whose current file is missing or unreadable (`500 file_missing`): there is
   no state to keep, so the restore replaces it with the chosen version
   without first keeping a `Before restore` version. This repairs the
   project only when version `n` holds different content from what the
   project names: when version `n` is that same content, step 2 answers
   `unchanged` and the project stays unreadable. Repair it then with a `PUT`
   of different content, or by restoring a different version.
5. Version `n`'s content is saved like any save: the revision goes up and the
   answer is `{ revision }`, or `{ revision, repaired: true }` whenever the
   project's current file was missing or unreadable. If another save landed after the restore began, the restore is
   refused `409 base_mismatch` and that save stays. Only after this save has
   landed are old versions removed past the limits above, so a restore that
   fails removes no version, version `n` included.

### Errors

Every refusal is `{ "error": "<code>" }`, with these exceptions:

- No signed-in caller (`401`, `{ "error": { "code": "unauthorized", … } }`), a
  missing scope (`403`, `{ "error": { "code": "insufficient_scope", … } }`)
  and a rate limit (`429`, `{ "statusCode": 429, "error": { "code": "rate_limit_exceeded", … } }`,
  the cut limit included) are answered in the API's general error envelope
  ([§8](#8-error-envelope)).
- A JSON body that does not parse is `400` in the web framework's own shape
  (`{ "statusCode": 400, "code": "FST_ERR_CTP_INVALID_JSON", "error": "Bad Request", "message": … }`).
- A save (`PUT` / `PATCH /:id/file`) with no `content-type`, or one the API
  does not parse, is `415` in the web framework's own shape
  (`{ "statusCode": 415, "code": "FST_ERR_CTP_INVALID_MEDIA_TYPE", … }`).
  Send `content-type: application/gzip`.

A client therefore meets `429` in two shapes: `{ "error": "busy" }` (another
heavy request of yours is running; retry after the `retry-after` second) and
the rate-limit envelope (too many requests this minute; retry after
`retry-after` seconds).

| Status | Code | What it means for a client |
|---|---|---|
| 400 | `validation_error` | A body, query or header that does not parse (for a body or query, the `message` field says which part). |
| 400 | `invalid_holder` | A holder id that is not 8 to 64 of `A-Z a-z 0-9 _ -`. |
| 400 | `invalid_content` | An `x-content-hash` or `x-base-hash` that is not 64 lowercase hex characters. |
| 400 | `invalid_gzip` / `invalid_json` | A save body that is not gzip, or does not inflate to JSON. |
| 401 | `unauthorized` | No signed-in caller (in the general envelope). |
| 403 | `insufficient_scope` | An OAuth app token without the editor scope the route needs: `editor:read` for a read, `editor:write` and `editor:read` for any other route. `missingScope` names the one to ask for (in the general envelope). |
| 404 | `not_found` | No such project of the caller's (including another person's), no such version, or content not saved yet. |
| 409 | `not_holder` | This holder does not hold the project: claim it (or take it over) first. |
| 409 | `held_elsewhere` | The claim was refused: another live tab holds the project. |
| 409 | `base_mismatch` | The saved content changed since the patch, or the restore, began: read the project again or send the whole content. |
| 409 | `too_many_projects` | Creating a project past the 500 live projects one person may hold: delete one first. |
| 413 | `too_large` | Over a size limit above. |
| 413 | `project_storage_full` | A save, version cut or restore would take your stored project files past 2 GB. Nothing was stored. Delete projects you no longer need, then try again. A save's `x-cut-version` past it cuts nothing, and the save still stands. |
| 422 | `hash_mismatch` | The content does not have the hash `x-content-hash` names: nothing was stored; send the whole content. |
| 422 | `patch_failed` | The patch takes a disallowed operation, has too many, or does not apply. |
| 422 | `too_complex` | The save would cost too much: a patch with more than 2,000 `add` / `remove` operations on an array position (a path whose last part is a number, empty, or `-`), or work past the time or memory limit (rarely, a version cut whose check of the saved content passes them). Nothing was stored: send the whole content with `PUT`, or smaller content. |
| 422 | `upload_blocked` | This deployment does not accept the content. |
| 429 | `busy` | Another save, cut, restore or version read of yours is running (or, rarely, the server had no capacity free within 10 seconds): retry after `retry-after` (1 second). |
| 500 | `file_missing` | The saved content's file is missing from storage or unreadable (on a read, a cut, a save of the same content, or a `PATCH` whose base file is gone). Saving different content with `PUT` repairs it, and so does restoring a version whose content differs from the content the project names (restoring one with that same content answers `unchanged` and repairs nothing). |
| 500 | `version_unreadable` | A version's stored content is missing or does not match what was cut, or rebuilding it passed the time or memory limit. A version stored against an unreadable version is unreadable too; other versions are unaffected. |
| 503 | `not_available` | Video-editor projects are not available on this deployment. |

## 18c. Editor agent sessions (Cloud edition)

> **Cloud edition only.** An agent connected over MCP can work in the
> video-editor tab a person has open: read its timeline, apply edits, undo
> its own, add media and look at frames. On Community and Business the routes
> are not registered (`404`). The agent's side is the MCP
> [editor session tools](mcp/tools.md#editor-session-tools); the tab's side is
> the editor's Edit with AI panel.

A session joins one agent to one editor tab:

1. The agent opens a session and gets a **link** to the editor, valid one
   hour and usable once. The person opens it in the browser where they are
   signed in.
2. The editor's Edit with AI panel **pairs** with the link. Only the account
   the session was opened for can pair (`403 wrong_account`); a link that was
   used or has expired answers `410 link_used_or_expired`. Pairing hands the
   panel two secrets: a **panel secret**, which every later call of that page
   carries in the `X-Editor-Panel` header (so a second tab that knows only the
   session id cannot join: `403 not_this_panel`), and a **rejoin token**,
   which the tab keeps for itself.
3. The panel holds an event stream the agent's commands come down, answers
   the stream's pings with heartbeats (below), and posts each answer back. A
   call of the agent waits at most 45 seconds for the tab.

**Command budgets.** Each kind of command has a wait on the server, counted
from the moment the agent's call starts: `timeline` 15 s, `apply` 30 s,
`undo` 15 s, `add_media` 25 s, `frames` 40 s, `show` 10 s (33 s for a show
that carries an edit: an apply's wait plus up to 3 s for its gesture), and,
where the deployment turns agent-started runs on (see **Edit with AI runs an
agent starts** below), `run_quote` 15 s, `run_start` 15 s, `run_answer` 10 s
and `run_stop` 10 s. The tab is given 5 seconds less (`timeline` 10 s,
`apply` 25 s, `undo` 10 s, `add_media` 20 s, `frames` 35 s, `show` 5 s, or
28 s with an edit, `run_quote` and `run_start` 10 s, `run_answer` and
`run_stop` 5 s), so it gives up before the server does. Each `editor_command` carries in
`budgetMs` what is left of the tab's budget as the stream hands it on; the
server does not hand on a command whose budget has already run out. The panel
counts `budgetMs` from the moment it reads the command, must not start a
command whose budget has run out, and must not commit an edit after it. Even
so, the agent treats an edit that timed out as one that may have been made
(below).

**Staying connected: pings and heartbeats.** The tab counts as connected
while its stream is live. The server pings the stream as soon as it opens and
every 10 seconds after (`editor_ping { streamId, seq }`, `seq` counting from
1); a stream is named live when it opens and, for 60 seconds, by each
heartbeat that names it. The panel:

- answers each ping (and each command) with
  `POST /v1/editor-agent/sessions/:sid/heartbeat { projectId, streamId, commandKinds, drawsCrew }`
  (what it runs and draws: see **Command kinds and the crew** below),
  sent from the callback that reads the stream (a browser slows a background
  tab's timers, but keeps reading a stream it holds), with one heartbeat in
  flight at a time and at most one every 8 seconds;
- keeps a 10-second timer of its own as a backstop;
- aborts and reopens the stream when no ping has come for 45 seconds (a
  background tab's reads of the stream can arrive up to half a minute late).

A heartbeat names a stream live again only while that stream is still the
session's newest: one from a stream that has closed, or been replaced, keeps
the session but names nothing live.

**A reloaded tab rejoins its session.** The reloaded page has lost its panel
secret; it sends the rejoin token to `POST /v1/editor-agent/sessions/:sid/rejoin`
and gets a new panel secret and a new rejoin token. The old ones stop working
(a second tab holding the same token is refused `403 rejoin_refused`), and any
stream the old page still held closes. Another account is answered as for a
session that does not exist (`404 session_not_found`), whatever token it
sends. A tab may rejoin within **3 minutes** of
its last heartbeat; after that the session has ended (`tab_closed`). While the
tab is away, an agent's call is refused at once with `409 tab_not_connected`,
which says when the session ends unless the tab comes back. Store only the
newest rejoin token, and keep it to the one tab (a page's session storage).

A session lasts at most 24 hours. It ends when the person presses Disconnect
or opens another project in the tab, when the agent closes it, when its link
expires unused, or when the tab has been gone for 3 minutes (closed, or not
back after a reload). An ended session is kept an hour so the agent can read
why it ended, and can no longer be rejoined. Sessions live only in Redis (one
instance, not a cluster: a session's steps change several of its keys in one
script): if the store cannot be reached, every route refuses
(`503 store_unavailable`) rather than going on without it. Ending a session never gives up the tab's
edit claim on its project.

The link points at the tools site's video editor. A deployment whose app is
not on an `app.` host names that site in `TOOLS_SITE_URL` (see
[Deployment](deployment.md)); without one, opening a session answers
`503 not_available`.

### The editor tab's routes

Only the person's own signed-in session may call these: an API token, an
OAuth app token or the internal lane is refused `403 forbidden`. Every route
after pairing but rejoin needs the `X-Editor-Panel` header, and another
account's session reads as `404 session_not_found`. The end is the one
exception: the session's own `X-Editor-Panel` secret ends it whoever is signed
in to the tab, so when another person signs in, the tab can still end the
first person's session, as their Disconnect would. An unknown session, a
missing secret and a wrong one all answer the same `404 session_not_found`
there, so ending tells nothing about a session to anyone without its secret.

| Method | Path | Body | Answer |
|---|---|---|---|
| `POST` | `/v1/editor-agent/pair` | `{ token, projectId: string \| null, editorReady: boolean, commandKinds?: string[], drawsCrew?: boolean }` | `{ sessionId, panelSecret, rejoinToken, clientName, agentName: string \| null, grant: "read" \| "edit", expiresAt, crew }` (`clientName` is `""` and `agentName` `null` when the name cannot be shown: see **The names the tab is shown**); with `runLimit: { set, credits, spent, left }` for a tab whose `commandKinds` name a run command, where agent-started runs are on (**The person's spending limit**, below) |
| `POST` | `/v1/editor-agent/sessions/:sid/rejoin` | `{ rejoinToken, projectId: string \| null, editorReady: boolean, commandKinds?: string[], drawsCrew?: boolean }` (no `X-Editor-Panel`) | The same as pairing, with a new `panelSecret` and `rejoinToken`; or `403 rejoin_refused`, `404 session_not_found` (also another account's session), `409 project_mismatch` (no project open yet: rejoin once it is), `410 session_ended` with `{ reason, by }` |
| `GET` | `/v1/editor-agent/sessions/:sid/stream` | — | Server-sent events, sent with `Cache-Control: no-store`: `editor_crew { crew }` (first), `editor_ping { streamId, seq }`, `editor_command { commandId, kind, args, budgetMs, streamId }` and `editor_session_ended { reason, by: "person" \| "agent" \| "system" }`; where agent-started runs are turned off while one was going, `editor_agent_runs_off { interrupted: [runId] }` before the first ping (**Edit with AI runs an agent starts**, below) |
| `POST` | `/v1/editor-agent/sessions/:sid/heartbeat` | `{ projectId: string \| null, streamId?: string, commandKinds?: string[], drawsCrew?: boolean }` (`streamId`: the stream the pings name) | `{ state: "connected" \| "tab_away" }` (for a tab whose `commandKinds` name a run command: with `agentRuns: "off"` where agent-started runs are off, and with `runLimit: { set, credits, spent, left }` where they are on), or `410 session_ended` with `{ reason, by }` |
| `POST` | `/v1/editor-agent/sessions/:sid/replies` | `{ commandId, ok, result?, error?: { code, message, details? }, images?: { frames: string[], sheet?: string } }` (at most 4 MB) | `204`; `410 late_answer` when nobody waits for the answer any more; `413 answer_too_large` when the answer is over 2 MB (the agent is told the same) |
| `POST` | `/v1/editor-agent/sessions/:sid/media` | `{ requestId, items: [{ assetId, ref, state, mediaId?, reason? }] }` | `204`, or `404 unknown_request` |
| `POST` | `/v1/editor-agent/sessions/:sid/end` | `{ reason: "disconnect" \| "project_changed" }` (any signed-in person, with the session's `X-Editor-Panel` secret) | `204` (also for a session that already ended); `404 session_not_found` for an unknown session or a missing or wrong secret |

Only the newest stream of a session receives commands: when the panel opens
a new one (after a network drop, say), the older stream closes. A tab whose
open project changes from the one it paired with ends the session
(`project_changed`, also when a rejoin names another project); a tab that had
none open takes the first one it opens. A page never ends the session as it
unloads: it cannot tell a reload from a close, and a closed tab ends by
itself after 3 minutes.

**Frames.** A `frames` command's answer carries exactly the frames asked
for: one base64 JPEG per second asked, in order, and a contact sheet only when
one was asked (`args.sheet`). Each is at most 512 KiB, at most 1280 pixels
wide and 2048 tall, and must decode as a JPEG. The server stores a copy it
encoded again itself (nothing but the picture is kept), at the best quality
that keeps it within 512 KiB (a picture that does not fit even at the lowest
is refused), asks the deployment's upload policy about that copy, and stores
it for a day under `editor-frames-tmp/` (served with
`Cache-Control: private, no-store`), then removes it; frames never count
against the person's storage. An answer with more or fewer frames, a missing
sheet or one not asked for, or frames the server cannot take answers
`422 frames_refused` (`403 upload_blocked` when the policy refuses them), and
the agent is told the same. The server writes `urls`, `sheetUrl`, `expiresAt`
and `image` into the agent's answer itself: the same keys in the tab's own
`result` are dropped.

**Command kinds and the crew.** The panel says what it runs and draws with
its pairing, its rejoin and every heartbeat, and what it said last holds:

- `commandKinds`: the command kinds the panel runs, for example
  `["timeline", "apply", "undo", "add_media", "frames", "show"]`. Kinds the
  server does not know are dropped (the run kinds are known only where the
  deployment turns runs on). A panel that names none is taken to run every
  kind but `show` and the run kinds: one of those sent to it is refused
  `409 tab_outdated` before it reaches the tab.
- `drawsCrew`: whether the panel draws the crew in its view now. Leaving it
  out means `false`. A panel that runs shows but whose view cannot draw the
  crew at the moment says `false`, and `true` again once it can.

Because every heartbeat says both again, a tab is right again within one
heartbeat (about 10 seconds) whichever way it was wrong, with no reload: during
an update a server process older than this list may take a tab's pairing or
rejoin and store none of it, or take an older panel's rejoin and leave a newer
page's kinds in place. A show that reaches a panel that does not know it is
answered by the panel with `unknown_command` before it does anything, and the
agent is told `409 tab_outdated` as well.

Pairing and rejoining answer the session's **crew** (`[]` when none is
declared), read in the same step: when it cannot be read, nothing is paired
or rotated (`503 store_unavailable`). The stream sends `editor_crew { crew }`
when it opens, before the first ping, and again every time the agent declares
a new crew (a stream held by a server process older than crews never sends
it). Each entry is `{ agent, name, color, role, home }`: `agent` its id,
`name` up to 24 characters, `color` a `#rrggbb` colour, `role` up to 80
characters or `null`, and `home` the lane it rests at (`lane.video`,
`lane.audio`, `lane.subtitle`, `lane.text`, `lane.image` or
`lane.adjustment`). Names and roles are plain text: the panel shows them as
text, never as a link or as formatting. An entry's `agent` is never one of the
editor's own agents' ids. Unknown events on the stream are ignored.

**The names the tab is shown.** Pairing and rejoining hand the tab the
session's `clientName` (the OAuth app's name, which the panel shows as where
the agent comes from) and `agentName` (the agent's own title) only when they
pass the same checks as a crew name (see **Declaring a crew**): one that is or
imitates a name of the editor's own agents or holds the platform's name, mixes
scripts, holds a letter drawn as nothing, holds a web address, or has no
letter or digit is handed as `clientName: ""` (the panel shows its own words
for an outside app) or `agentName: null`. One rule differs for the app's
name: it may begin with ONE dotted word, alone or followed by plain words (an
app whose name contains a dot, such as "Example.ai" or "Example.ai Studio",
reaches the tab as it is). Only a full stop counts as that dot (a full-width
or leader dot, or an ellipsis, does not), and the name is still withheld with
a second dotted word, a dotted word after the first ("Get the fix at
evil.com"), a scheme (`https:`, `javascript:` and the like), a path (`/` or
`\`) or an `@` anywhere, `www.` or an IP address. The panel shows both names as
plain text, never as a link. The agent's view of the session keeps both as
they were given.

**How the panel draws a crew and a show.** The editor's Edit with AI panel
says it runs `timeline`, `apply`, `undo`, `add_media`, `frames` and `show`,
and draws the crew like the editor's own agents:

- Each declared agent is a character in its own colour, resting at its
  `home` lane while it has nothing to show, and walking to what a show points
  at. Its cursor id is `agent:<id>` (its highlights `agent:<id>:h<n>`), so the
  editor never takes it for one of its own agents. An agent that shows
  something without being declared is drawn under the panel's own words for
  an outside agent and a neutral colour, never under its id or in one of the
  editor's own agents' colours; nothing is drawn for an agent that never
  shows anything. At most the 4 undeclared agents that showed something last
  are drawn (an older one goes when a fifth shows something), so a session
  draws at most 12 characters, and at most 24 highlights, shared out so each
  agent keeps its newest ones.
- While a crew is declared and the panel's own Edit with AI run is idle, the
  panel's own agents resting at their lanes step aside; they come back when a
  run starts, when the crew is cleared (`[]`) and when the session ends. A run
  and an agent session never wipe out each other's picture.
- An agent's mood is `working` while one of its commands runs or its gesture
  plays, `done` for a few seconds after one of its edits lands, else
  `waiting`; a `mood` given in a show holds until the agent's next show, or
  until its next other command ends.
- A show without an edit says its `say` line first, then draws. A show with
  an edit draws first, waits while its gesture plays (at most 3 s, and never
  so long that the edit could no longer be applied in time), then applies the
  batch exactly as an `apply` (the same revision check and batch id); its
  line is said only once the edit landed. A batch that would never reach the
  editor (no `expectRevision`, sent already) is refused before anything is
  drawn, a show that comes too late draws nothing and answers `too_late`, and
  a named place or a gesture in an editor that cannot draw them answers
  `editor_too_old` with nothing drawn. A show answers `{ shown: true }` (with
  an edit, the apply's `applied`, `batchId`, `revision` and `results` too),
  and `noteHeld: true` as well when its `note` is not drawn yet (see the notes
  below).
- Every command's `agent` is checked again in the panel, with the server's own
  pattern; a command whose `agent` is not an agent id is refused before
  anything is done. One that names none is filed under `agent`.
- Under the badge, the panel shows a card for each declared agent: its colour,
  name, role, mood in words, the last line it said, the last thing it did,
  and the app it comes from (`clientName`, or the panel's own words for an
  outside app). Every name and text is plain text, never a link; a colour is
  used only as `#rrggbb`.
- A note is never written into the editor's log. The editor has the
  `presence-notes-unlogged` capability: it is sent `notesUnlogged: true` on
  every presence post from the first one an agent session draws into, for the
  rest of the page (the editor keeps it once sent), and draws notes without
  logging them; a page that never had an agent session drawing is never sent
  it. As a fallback for an older or cached editor without the capability,
  which logs notes until its parent first writes a line there, the panel
  holds a note back until a line has been written to the log (by the panel's
  own run or by a show's `say`), draws it as soon as one is, and answers the
  show that brought it with `noteHeld: true` meanwhile. Once an agent session
  has drawn on the page, the editor no longer logs the notes of the panel's
  own run either; its own lines are logged as before.
- Every name and text is cleaned again before it is drawn, as the server
  cleans names (invisible and direction characters and letters drawn as
  nothing dropped, other unprintable characters made a space, combining marks
  capped at 4, cut by character).
- Disconnect, and any end of the session, takes the crew off the editor at
  once, and nothing is drawn or said for the session after it, even for an
  edit the editor finishes later.

The page that frames the panel may say what is on screen, in the panel's
INIT: `pageLayout { device: "desktop" | "phone", panelShown, editorCrewShown }`,
sent again whenever it changes. While it does, the panel reports
`drawsCrew: true` exactly when the editor's crew bar is on screen (with an
editor that draws agents at their homes, `presence-targets`) or the panel is
on screen showing its cards. A page that says nothing (or a malformed
`pageLayout`) leaves the panel to read it for itself: `true` while its own view
is on screen, and while the editor keeps the crew on screen itself (an editor
with the studio layout and named places, on a screen that is not a phone's),
so the person sees the crew even with the panel hidden; on a phone the editor
draws no crew bar, so with the panel hidden there it reports `false`. When
the value changes (a new `pageLayout`, the panel's frame shown or hidden), a
heartbeat carries it at the earliest moment one may go (8 seconds after the
last one at most), not at the next regular one; however often it changes in
between, one heartbeat waits, carrying the newest value.

Limits: pairing 20 a minute per person; rejoining 20 a minute per session;
heartbeats 30 a minute per session; answers 600 a minute per person. A limit
per session counts each account apart, so another account's requests never use
up the person's.

### The agent's routes

`/v1/editor-agent/internal/sessions/*` serve the MCP server's editor tools
and answer only its own internal calls: any other caller gets `404`. The MCP
tools are the way to use them, from an MCP client connected through an OAuth
app (Nodaro's sign-in for apps). Every call is checked:

- **The credential.** Only an MCP connection made with an OAuth app's token
  may use them. A client connected with an API key is refused
  `403 personal_key_refused`; one connected with a person's own sign-in token
  is answered `404`, as any other caller.
- **The grant.** The connection's grant must hold `editor:read`, else
  `403 editor_not_granted`. A session is opened for editing only when the
  grant also holds `editor:write`: asked for `grant: "edit"` without it, the
  session is opened `read`, and the answer's `grant` says so. Every edit
  (`apply`, `undo`, `add_media`, and a `show` that carries an `edit`) asks
  again: without `editor:write` it is refused `403 editor_not_granted`, and in
  a session opened `read` it is refused `403 read_only_session`. Declaring a
  crew, and a `show` without an edit, need only `editor:read`. The two scopes are offered to OAuth apps
  together with the editor tools.
- **The app.** A session belongs to the account and to the OAuth app that
  opened it: to another app's connection it reads as
  `404 session_not_found`.

| Method | Path | Body | Answer |
|---|---|---|---|
| `POST` | `/v1/editor-agent/internal/sessions` | `{ projectId?, clientName, agentName?, grant: "read" \| "edit" }` | `{ sessionId, link, expiresAt, sessionExpiresAt, projectId, grant }` |
| `GET` | `/v1/editor-agent/internal/sessions/:sid` | — | The session: `{ sessionId, state: "waiting_for_tab" \| "connected" \| "tab_away" \| "ended", clientName, agentName, grant, projectId, editorReady, lastSeenAt, linkExpiresAt?, rejoinableUntil?, endedReason?, endedBy?, expiresAt, mediaAdds, crew?, run?, personRun? }` (`rejoinableUntil` while the tab is away: when the session ends unless it comes back; `crew` while one is declared and the session has not ended; `run` — the session's newest Edit with AI run `{ runId, state }`, or `null` — and `personRun` only where the deployment turns runs on) |
| `POST` | `/v1/editor-agent/internal/sessions/:sid/close` | — | `{ closed: true, alreadyEnded }` |
| `POST` | `/v1/editor-agent/internal/sessions/:sid/commands` | `{ kind, args }` | `{ result, batchId?, requestId?, renamed? }` |
| `PUT` | `/v1/editor-agent/internal/sessions/:sid/crew` | `{ agents: [{ agent, name, color?, role?, home? }] }` (at most 8; `[]` clears the crew) | `{ crew, shown, note? }` |

Command kinds: `timeline { withOperations }`, `apply { label, agent, ops,
expectRevision }` (`expectRevision` is required: the revision the batch was
built on, so a batch sent twice cannot land twice; the server adds the
`batchId` the edit is undone and found by, and answers it), `undo { batchId, agent? }` (`batchId` is required:
the `batchId` the `apply` answered; the tab undoes that batch only while it is
the newest change, refusing `409 not_newest` otherwise, and answers
`409 batch_not_found` when the batch is no longer in the editor's history,
which means it was undone already), `add_media { items: [{ assetId, url, name,
mime, nameFrom?, madeName? }], place?, label, agent }` (the server adds the
`requestId` the tab reports the import on, and answers `renamed` for files it
added under their made name; each `url` is an `https` file of the deployment's
own storage; see **An added file's name** below), and `frames { seconds, width: 320 | 480 | 640, sheet }` (at most
12 times; the answer adds `urls`, `sheetUrl`, `expiresAt` and the sheet, or
the single frame, as `image: { mimeType, data }`). `agent` is a short id
(lowercase letters, digits and dashes) and defaults to `agent`. An `agent`
follows the rule for names (see **Declaring a crew**): no command may be filed
under one of the editor's own agents' ids (`lead`, `cutter`, `captions`,
`sound`, `broll`, `picture`, `color`, `framer`, `director`) or a look-alike of
one (`1ead`), under an id that folds, or reads by its look-alike skeleton, as
one of their names in any of the editor's languages, alone or beside
numbers and tags only, with a dash where an id's words break (`assistant`,
`asistente`, `b-roll`, `d1rector`, `assistant-2`, `assistant-ai`), or under an id holding the
platform's name, however it is spelled (`n0daro`, `noda-ro`)
(`400 reserved_agent`,
`details.field: "agent"`): the person must always tell an outside agent from
the editor's crew. An `undo` that names no `agent` is never refused for this,
and undoes its batch whoever it was filed under. A
`label`, and the `name` of each `add_media` item, are shown to the person (see
**Text the person is shown** and **An added file's name** below). The
`clientName` and
`agentName` a session is opened with are cleaned instead: invisible characters
(default-ignorable ones, such as a zero-width space) are removed, each run of
other characters that are not printable becomes a space, more than 4
combining marks on one character are cut to 4, and the name is cut to 100 and
60 characters; it is refused only when nothing printable is left. A letter
drawn as nothing (a Hangul filler or the braille blank) is kept, so the tab is
handed neither name with one in it (see **The names the tab is shown**). Times are
milliseconds since the epoch.

**Text the person is shown.** Every text an agent sends for the editor to show
— an edit's `label` (`apply`, `add_media`, and a show's `edit`), and a show's
`note`, `say`, `type` text and `drag` or `progress` label — must be printable
characters as sent (no control, format or line-separator character), with no
letter that is drawn as nothing (a Hangul filler, U+115F, U+1160, U+3164 or
U+FFA0, or the braille blank U+2800), at most 4 combining marks on one
character, and no web address; otherwise the command is refused
`400 validation_error`, naming the field. Text is read for a web address in a folded form: width and
compatibility forms undone, accents and other combining marks and invisible
characters dropped, and lowercased. A web address is anything with `://`;
`javascript:` or `vbscript:`; `data:`, `file:`, `mailto:`, `tel:`, `sms:`,
`ftp:`, `http:` or `https:` with no space after it; `www.`; four numbers joined
by dots; and a dot between a letter or digit and two or more letters, which
also refuses a name written with a dot, such as "Name.js" (write "Name JS";
"Trim 2.5 s. Then fade" is fine). A character that only looks like a dot (`。`,
`·`, `・`, the Syriac, stenographic, Vai and runic stops and the like) counts
as one only before Latin, Cyrillic or Greek letters, so the punctuation of
Japanese or Korean text is not read as an address.

A text may name a media file: a word whose last extension is one of `mp4`,
`m4v`, `mov`, `qt`, `webm`, `mkv`, `avi`, `mpeg`, `mpg`, `mp3`, `wav`, `wave`,
`m4a`, `aac`, `adts`, `ogg`, `oga`, `opus`, `weba`, `flac`, `aiff`, `aif`,
`png`, `jpg`, `jpeg`, `jpe`, `gif`, `webp`, `avif`, `heic`, `heif`, `tiff`,
`tif`, `svg`, `srt` or `vtt` (any case) is not read as an address when it is
a bare file name: taken as the whole word between spaces (a bracket, a quote
or a stop of the sentence around it does not count), with a real dot before
its extension, no `/`, `\`, `@`, `:`, `?`, `#` or look-alike dot in it, and a
stem (everything before the extension) that is not itself an address. So
"Trimmed intro.mov" and "Cut take.2.mov, then faded" pass, while "see
evil.mov/login", "www.intro.mov", "https://a.b/intro.mov", "intro.mov:8080",
"intro.mov.com", "secure.example.com.mov" and two words run together with
something that is not a space ("evil.com—intro.mov") are refused. Names and
roles in a crew, and the agent's own title, are not read this way: a dotted
word is refused in them.

Known limits of the rule, which refuse some ordinary text: an abbreviation run
into the next word ("Dr.Smith", "St.Louis", "EE.UU."); a file name with an
extension outside the list (".jfif", ".wma", ".bmp", ".json", ".pdf") or a
dotted stem ("final.cut.mov"); four numbers joined by dots ("2.0.1.3"); and
Japanese text with no space or bracket after a file name ("intro.movを…").
Write such a word with a space ("Dr. Smith", "final cut.mov").

**An added file's name.** Each `add_media` item's `name` is the name the
editor shows in its media, and its `nameFrom` says whose it is. A name the
agent gives (`nameFrom: "agent"`, the default) is shown only as written: it
must pass every rule of a text above, hold a letter or digit, and have at most
255 characters (counted as characters, not UTF-16 units); otherwise it is
refused `400 validation_error` at `items.N.name`, saying which rule. The stored
file's own name (`nameFrom: "stored"`) is untrusted text as well (an agent can
choose it, by making a file from an address whose last part is the name), but
it is never refused, since the person's own file is being added: it comes
with `madeName`, a name made for the file from its kind (or the generation's
type), its id and a media file's extension, which must itself pass every rule
(`items.N.madeName` otherwise). The stored name is read as written, trimmed
and cut to 255 characters, by the rule of a text with one difference: a
dotted stem counts as an address only where a dot in it comes before a real
top-level domain (on the public suffix list), so "interview.raw.mp4" and
"clip.backup.mov" keep their names, while "examplebank.com.raw.mp4" does not,
nor does a stem ending in a top-level domain that is also an ordinary word
("interview.final.mp4", "my.video.mp4"). Each part after a dot is read whole,
letters, marks, digits and dashes, and also up to its first dash, and looked
up as written as well as folded, so a punycode or accented top-level domain
counts too ("evil.xn--p1ai.png", "evil.онлайн.png", "examplebank.com-login.mp4"),
while "clip.v2-final.mov" keeps its name. When the stored name fails any rule
(an invisible or direction-changing character, a line separator, a letter
drawn as nothing, a pile of marks, no letter or digit, an extension outside
the list such as `.jfif`, or a downloaded file named after its site), the tab
gets the file under `madeName`, and the answer lists it in
`renamed: [{ assetId, name }]`. A name the agent gives keeps the strict rule:
"interview.raw.mp4" is refused there.
The MCP `editor_add_media` tool marks every name it sends `stored`: it
resolves each file by its id and takes no name from the agent.

**The crew and shows over MCP.** The MCP `editor_set_crew` tool declares a
crew through the crew route, and `editor_show` sends a `show` command (see
[Editor session tools](mcp/tools.md#editor-session-tools)); the editor's
panel draws both (see **How the panel draws a crew and a show**). Both need
`editor:read`; a show that carries an `edit` needs `editor:write` as well,
which the tool checks before it sends anything and the server checks again. Both, and the
two things they reach, exist only where the deployment has turned crews on
(`EDITOR_AGENT_FEATURES` lists `crew`, see [Deployment](deployment.md)):
elsewhere the crew route is not registered (a call finds no route, `404`), a
`show` command is refused as a kind the route does not know
(`400 validation_error`), the session view names no crew, and the pairing,
the rejoin and the stream (`editor_crew`) hand the tab an empty crew, even
one declared while crews were on (the stored crew is kept, and handed again
once they are back on).

A `show { agent, at?, gesture?, mood?, note?, say?, highlights?, edit? }`
shows the person what an agent is doing, drawn in the editor as that agent's
character; it must carry at least one of the fields after `agent`:

- `at`: where the character stands: `{ target }` (a named place in the
  editor, `area.word[.word…][:id]` with the area one of `lane`, `tool`,
  `rail`, `panel`, `prop`, `workspace`, `tabs`, `timeline`, `transport`,
  `preview` or `media`, for example `timeline.item:<id>`; never an address),
  `{ itemId }`, `{ frame, trackId? }` or `{ preview: { x, y } }` (shares of
  the picture, 0 to 1). Frames are the timeline's own, as the `timeline`
  command gives them.
- `gesture`: one of `click`, `drag { to, label? }`, `type { text }`,
  `marquee { trackId, from, to }`, `lasso { points }` (2 to 200),
  `slide { from, to }`, `cut { trackId, from, to }`, `frame { from, to }`
  (rectangles `{ x, y, w, h }`) or `progress { value, label? }`, each with
  `kind` and, where it moves, `durationMs` (at most 3000).
- `mood`: `working`, `waiting`, `done` or `needs-you`.
- `note` (up to 80 characters, a bubble over the character, never written
  into the editor's log: see **How the panel draws a crew and a show**) and
  `say` (up to 120, one line in the editor's log): text the person is shown
  (above).
- `highlights`: up to 8 of `{ itemId }` or `{ trackId, from, to }`; they
  replace the agent's own, and `[]` clears them.
- `edit`: `{ label, ops, expectRevision }`, an `apply`'s batch, applied after
  the gesture under the same revision check. The server adds a `batchId` and
  answers it, as for an `apply`.

A show filed under an `agent` the rule above reserves (an id or a name of the
editor's own agents, or an id holding the platform's name) is refused
`400 reserved_agent`, as any command is. Shows are held to 60 a minute per
session (`429 shows_rate_limited`, with `details.retryAfterSeconds`; a refused
show is not counted).

**Declaring a crew.** The crew route replaces the session's crew whole. An
agent's `agent` is a short id as above, and follows the same rule: not one of
the editor's own agents' ids or a look-alike of one, not one of their names
(folded, or by its look-alike skeleton), and not holding the platform's name
(`400 reserved_agent`, `details.field: "agent"`). A name or role with a letter
drawn as nothing (a Hangul filler or the braille blank) is refused first,
before it is cleaned. Names (1 to 24 characters) and roles are then cleaned as
`clientName` is. A name is compared in one folded form: width and
compatibility forms undone, accents and other combining marks and invisible
characters dropped, lowercased, and everything but letters and digits
dropped, so "Ｎｏｄａｒｏ", "Nödaro" and "Nodaro" with a zero-width space
inside all read "nodaro"; and on a look-alike skeleton, where every character
that reads as a Latin letter (a Cyrillic, Greek, Armenian, Cherokee, Lisu or
Coptic look-alike, a small capital, "0" for "o", "1" or "I" for "l", "3" for
"e", "5" for "s") is that letter, and "i" and "l" are one, so "Nоdaro" with a
Cyrillic "о", "NODAR0", "D1rector" and "B-rolI" read as the names they
imitate. In either form a name may not be one of the editor's own agents'
names in any language of the editor, nor hold the platform's own name
("Nodaro Helper"): both `400 reserved_agent`. A built-in agent's name beside
numbers and generic tags only is reserved as well, by one rule for every
language: every word that is a number or a tag is left out, words breaking at
spaces, dashes, underscores and trade mark signs, and a name is refused when
what is left is one of their names ("The Official Assistant", "AI Assistant
2"). A number is digits, glued to the name or not ("Assistant 2",
"Assistant2", "ディレクター2"), a version ("Assistant v2", "2.0"), an ordinal
("2nd", "2º") or a roman numeral up to XX ("II"); a tag is one of `ai`, `bot`, `pro`, `app`, `the`, `a`, `an`, `my`, `your`, `new`, `official`, `ki`, `der`, `die`, `das`, `ein`, `eine`, `mein`, `meine`, `neu`, `neue`, `offiziell`, `ia`, `el`, `la`, `los`, `las`, `un`, `mi`, `nuevo`, `nueva`, `oficial`, `o`, `os`, `as`, `um`, `uma`, `meu`, `minha`, `novo`, `בוט`, `שלי`, `חדש`, `חדשה`, `רשמי`, `ボット`, `公式`, `新`, `さん`, `くん`, `봇`, `공식`, `새` or `님`
(compared folded). So "Assistant AI", "The Director", "Official Assistant",
"Das Bild", "Cutter Pro", "Asistente IA", "Regie KI", "עוזר AI", "עוזר בוט",
"감독 AI" and "B롤 2" are refused. A Latin tag glued to the name counts where
the written word changes case ("AIAssistant", "DirectorPro"; "Anton" and
"Cora" pass); in a word of Japanese, Chinese or Korean written without a
space, a number or tag at its start or end counts ("AIアシスタント",
"公式アシスタント", "アシスタントボット", "감독님"); and the Hebrew article,
written as a word's first letter, is read off a name and a tag alike
("העוזר הרשמי"). A trade mark sign reads as a space ("Assistant™"). Beside
any other word, a name or a team, in any script, a built-in name is not
reserved: "Tom Cutter", "Ana Cor", "Sound Lab", "Sound FX", "Cutter דנה",
"עוזר כהן", "דנה עוזר", "田中 ディレクター", "김 감독" and "색감 팀" pass, and
so do two built-in names together ("Director Assistant", "Cutter עוזר") and a
name with a word beside its tag ("Cutter Pro Max"). The same holds for the
app's name, the agent's title and an id (whose words break at dashes; an id
has no case, so a tag glued to it is not read apart: `aiassistant` passes). A role may name the editor's agents as ordinary
words ("Sound editor", "Color", "Sound 2"), but may not hold the platform's
own name, read the same two ways (`400 reserved_agent`,
`details.field: "role"`).
A name must keep a letter or digit, and be written in one script: one
script, or Japanese and Korean as they are written (Han, Hiragana, Katakana,
Hangul, with Latin letters: "AIガイド"), or, between words only, Latin
beside ONE other script that cannot spell Latin words, such as Hebrew,
Arabic, Thai or Devanagari ("מיכל AI", "דנה Cohen"). Latin beside Cyrillic,
Greek, Armenian, Cherokee, Lisu or Coptic (the scripts whose look-alikes in
the table read as six or more Latin letters) is refused. Every word, a run
between spaces with punctuation-joined runs ("a-b", "a_b", "a·b", "a'b")
counted as one word, is written in one script, and no one-letter word of the
other script stands beside Latin words, so "Dוrector", "N-ו-daro" and "N ו
daro" are refused, as is "עוזרAI" written as one word. The few Hebrew
letters that look like Latin ones (vav, final nun, samekh, alef, yod) and the
Arabic-Indic and Devanagari digits are read by the look-alike skeleton too.
The platform's name is looked for in a name, an id, a role,
the app's name and the agent's title, word by word, each word without its
digits and a word of digits alone left out: inside one word it counts
anywhere ("MyNodaro"), and across words only where it starts at a word's
start, so it is found split across words or by numbers ("N o d a r o", "Noda
ro", "Noda 123 ro", "N0da r0"), while words that only run into it from inside
a word ("Piano da Rossi", "Bruno da Rosa", "Juno Daro") are not refused. It
is looked for on the text, and in a text that mixes Latin with another script
on each script's words alone, so a word of another script set between its
parts ("Noda עוזר ro") does not hide it. Its spellings in other alphabets are
reserved the same way: ノダロ, 노다로, נודארו, נודרו, нодаро, νονταρο, νοδαρο
and نودارو, compared folded (case, accents and the katakana voicing mark
dropped). Neither a name nor a role may hold a web address (see **Text the
person is shown**), and no word of a role may splice scripts as above. Each
of these is `400 validation_error`, naming the entry and the field. A `color` is
`#rrggbb`, and must read on the editor's dark surfaces (a contrast of at
least 3:1, else `400 color_unreadable`) and stand apart from the colours of
the editor's own agents (0.1 apart in the OKLab colour space: closer, a small
mark reads as their colour) and of the other agents declared (0.05 apart)
(`400 color_taken`:
`details.takenBy` names the agent whose colour it reads as, with
`details.takenByEditor: true` when that is one of the editor's own, by its
public id such as `cutter`); both refusals list the colours still free in
`details.freeColors`. An agent declared without a colour gets one from the
editor's palette (the one it had, while it is still free and clear of the
editor's own agents' colours), never one that reads as an editor agent's, and
one without a `home` rests at `lane.video`, `lane.audio`, `lane.subtitle` and
`lane.text` in turn. A session's crew is kept no longer than the session, and
goes when it ends. Declarations are held to 10 a minute per session
(`429 crew_rate_limited`, with `details.retryAfterSeconds`; a refused one is
not counted).

`shown` says whether the tab draws the crew now. When it does not, `note`
says when it will:

- no tab has opened the link yet: once it does;
- the tab is not connected (away, or reloading): when it comes back;
- the tab has not said it draws crews (a panel older than crews): after a
  reload;
- the tab runs shows but cannot draw the crew in its current view: as soon as
  it can (its next heartbeat says so);
- the tab's stream is held by a server process that does not pass crews on (an
  older one during an update): when its stream reconnects.

Each item of a media request reads `requested` until the tab reports on it
(`fetching`, `importing`, `added`, `placed` or `failed`); a request never
sent (no tab connected) reads `failed`. A session lists its newest 20 media
requests in `mediaAdds`.

**Frames budget.** An account may store 240 frame images a clock hour (a
contact sheet counts as one), so at most 120 MiB of stored frames an hour;
across the turn of an hour a burst can take up to twice that. A frames
command's images are reserved before the tab is asked; only the images that
were stored stay counted. The rest is given back: all of them when the
command was never sent (`409 tab_not_connected`, `503 store_unavailable`),
when the tab answered an error, when the answer was refused
(`422 frames_refused`, `403 upload_blocked`) or not stored
(`503 frames_not_stored`, which keeps only what reached storage), and when
the call gave up before any answer was taken. Past the budget:
`429 frames_budget_exhausted`, with `details.retryAt` (the next hour). Frames
commands are also held to 10 a minute per account
(`429 frames_rate_limited`).

**When the outcome is not known.** A command the tab may have run without the
agent hearing back (`504 tab_not_responding`, `502 outcome_unknown`, or a
`413 answer_too_large` for an edit) carries `details.kind` and the ids it was
sent with: `batchId` for `apply`, `undo` and a `show` with an edit,
`requestId` for `add_media`, `agent`. Its `recovery` says what to look at
before sending it again:

- `apply`, and a `show` with an edit: look for its batch in the timeline's recent batches, and send the
  edit again only if it is not there, with `expectRevision` set to the
  revision that read returned, so it cannot land twice;
- `undo`: look for the batch it named; if it is gone, the undo went through,
  and undo is sent again (with the same `batchId`) only if it is still there;
- `add_media`: look at the request in `mediaAdds`; once any item reads
  anything but `requested`, the tab took it. A request no longer listed there
  (a session keeps its newest 20) is not known any more: do not send it again;
  read the timeline and add the files again only if they are not in it.

When the server could not hand an edit to the tab (its store failed while
sending it), the call still waits out the command's budget: the tab may have
received it all the same, and its answer, if it comes, is the outcome. Only
then is it `502 outcome_unknown`. Answers over 64 KB pass from the tab's
server to the agent's through a key kept a short while; an answer over 2 MB is
not passed on.

### Edit with AI runs an agent starts

> **Only where the deployment turns them on** (`EDITOR_AGENT_FEATURES` lists
> `runs`; see [Deployment](deployment.md)). Elsewhere none of the routes below
> is registered (`404`), a tab's run kinds are stored as kinds the server does
> not know, and the session view names no run; a tab whose heartbeat names a
> run command is answered `agentRuns: "off"`, whether or not its session ever
> had a run. Turned off while a run is going, it stops that run too: the
> server ends it `interrupted` (`reason: "runs_off"`, keeping its debit), a
> stream that attaches then says so (`editor_agent_runs_off`), and the tab
> stops every run an agent started (never the person's own). Until the tab
> hears it, each job request of that run is refused `409 run_part_refused`
> (`reason: "runs_off"`), and the tab stops the run on that answer too. The MCP tools
> `editor_run_ai_edit`, `editor_get_run`, `editor_answer_run` and
> `editor_stop_run` reach the agent's routes below, and exist only where runs
> are on (see [Editor session tools](mcp/tools.md#editor-session-tools)).

An agent can run the editor's own Edit with AI on a video in the person's
open project: the same abilities the panel's cards offer, at the same
prices. The run stays the panel's, in the person's browser: each paid part is
one of the person's own jobs, charged by its own route, and the person sees
it play out, can stop it, and can undo it with Undo all like a run of their
own. The flow is **quote → the person's say-so → start → follow → answer or
stop**.

**A plan, never words.** An agent names what the run does, so its quote is
exact and costs nothing (a request in words would first have to be read by a
paid model):

| Field | Taken with | What it is |
|---|---|---|
| `steps` | — | 1 to 16 of `pauses`, `fillers`, `mistakes`, `captions`, `music`, `broll`, `titles`, `picture`, `color`, `zoom`, `phone`, `layout`, `cameras`, `clips`, `trailer`, `chapters`, each once (run in this order) |
| `musicStyle` | `music` | What the music sounds like, up to 200 characters, shown to the person |
| `look` | `color` | `warm`, `cool`, `vivid` or `bw` |
| `picture` | `picture` (required with it) | `{ instruction, what? }`: what to change in the picture, up to 300 characters (for the video model), and what it touches, up to 80 (shown to the person) |
| `pictureShots` | `picture` | How many shots in a row the change is made on, 1 to 6 |
| `clips` | `clips` | How many short clips, 1 to 6 |
| `layout` | `layout` | `stacked`, `side` (the speakers side by side, keeping the wide frame), `grid` or `pip` |
| `brollCount` | `broll` | How many pictures on the words, 1 to 40 |
| `titleCount`, `titleLook` | `titles` | How many texts on screen, 1 to 20, and their look: `outline`, `clean` or `sticker` |

A setting without its step, an unknown step or field, or a count out of bounds
is refused `400 validation_error` before anything reaches the tab. The three
texts follow **Text the person is shown** (no web address; a media file name is
fine). The video is named by its media id in the editor (`video`, from the
timeline the agent read, never an address); without it the run uses the video
chosen in the panel.

**The person's spending limit.** An agent never spends the person's credits on
its own say-so. The first time one of its runs costs anything, the panel asks
the person to allow a spending limit for the session (it defaults to the run's
total, and the person can raise it). Only the person sets it: the tab's limit
route takes only the person's own sign-in with the session's panel secret, and
the panel sends it only from the person's Allow. Then:

- a start debits its quote's total against what is left of the limit, in the
  same step that makes the run, and starts at once (`state: "starting"`);
- a start that what is left does not cover makes the run wait for the person
  (`state: "awaiting_person"`), with nothing debited, and the panel asks the
  person again. Allow sets the new limit and starts the run in one step, or
  changes nothing when it would not cover the run; Not now declines it;
- a run that costs nothing starts whatever the limit;
- the person may lower the limit at any time, or clear it, from the panel's
  limit line (below): nothing more is then debited until what is left covers
  it, and a cleared limit makes every next run that costs anything ask the
  person again. Only the Allow dialog raises it.

The tab is told the limit as it stands (`runLimit: { set, credits, spent,
left }`) with its pairing, its rejoin and every heartbeat, when it names a run
command and runs are on; a limit that cannot be read just then is left out of
that answer (the next heartbeat tells it). So after a reload the panel shows
the standing limit, for as long as one is set, as a line: "This app may spend
up to *credits* in this session — *left* left", with **Lower** and **Clear**.
Lowering below what was already spent is allowed and leaves nothing; it is one
atomic step on the server, which refuses a figure above the limit (or any
figure while no limit is set) with `409 limit_not_lower` and changes nothing.

What is debited is the run's **quoted total**: each paid part at its price, a
part priced by use at its hold (the quote marks such a part, and the run, as
an `estimate`). Each job is charged by its own route, and **a job of the run
is never charged more than its hold**: a part priced by use settles at its
real use when that is below its hold (the rest goes back to the balance), and
at its hold when it would be above. So a run's charge (`charged`, below) is
at most its quote, plus what an agent's yes to its question added (see **The
run's jobs** below for which jobs count as the run's). A run declined while
still `starting` (before the panel reported it going) is credited back, and so
is a start the tab refused, or one that never reached a tab
(`409 tab_not_connected`, its quote kept for another start), as long as the
server never claimed a hold for the run (whatever the panel's report names);
one that did keeps its debit until its holds settle (**What an ended run gives
back** below). Any other run keeps its debit, as jobs it started may still be
charged. That
includes a start whose outcome the server could not tell
(`504 tab_not_responding`, `502 outcome_unknown`, `413 answer_too_large`):
the tab may have started it just before its own time ran out, so the run
stays `starting`, holding its debit and the tab (another start is
`409 run_busy`), and the panel's reports of it are kept. It ends when the
panel reports its end; when it is stopped (a tab that does not hold it says
so, and it ends `interrupted`, keeping its debit); when a reloaded tab names
another run, or none, as the one it holds; or with the session, which ends it
`interrupted` (`reason: "session_ended"`, keeping its debit). If the server
could not tell the agent the run's id at all (its store failed once the run
was made), the refusal still names it: `503 store_unavailable` with
`details: { kind: "run_start", runId }`, to be read first. The limit and the
quotes live with the session in Redis and are deleted when it ends; the runs'
records are kept, read-only, for the hour an ended session is kept (below).

**The agent's routes.** Held like every route of the agent's side (the MCP
hop, an OAuth app's connection, the session's own account and app). Quoting,
starting, answering and stopping need the grant's `editor:write` and a
session opened for editing (`403 editor_not_granted`, `403 read_only_session`);
reading a run needs `editor:read`. A tab that has not said it runs a run kind
is refused `409 tab_outdated` before anything is sent. An agent sees and
controls only its own session's runs: another session's run is
`404 run_not_found`, another account's or app's session `404 session_not_found`.
Once the session ended, its runs can still be read for an hour; every other
call is refused `410 session_ended`.

| Method | Path | Body | Answer |
|---|---|---|---|
| `POST` | `/v1/editor-agent/internal/sessions/:sid/runs` | `{ action: "quote", plan, video? }` | The quote: `{ quoteId, expiresAt, video: { mediaId, name, seconds } \| null, willDo: [{ step, agent }], cannot: [{ step, why }], alreadyDone: [step], parts: [{ part, credits, estimate, price, chargeIds? }], unpriced: [{ part, why }], total, estimate, limit: { set, left }, withinLimit, balance?: { available, sufficient } }`, every part priced by the server (**How a run is priced**). Free. `withinLimit` says whether a start would begin at once. `balance` is there only for a grant that also holds `credits:read`: the person's balance (`available`) and whether it covers the total (`sufficient`), `null`s when it cannot be told. For any other grant the quote carries no `balance` key and says nothing of the balance; a run the balance cannot cover is refused as its jobs start, with their usual answer for too little balance. The same holds for the new quote a `409 quote_changed` carries |
| `POST` | `/v1/editor-agent/internal/sessions/:sid/runs` | `{ action: "start", quoteId, plan, video? }` | `{ runId, state: "starting" \| "awaiting_person", limit: { set, left } }`. The plan and video must be the quote's (`409 quote_mismatch`); a quote is used once and lives 10 minutes (`410 quote_expired`); a quote with an `unpriced` part is not started (`409 run_unpriced`) |
| `GET` | `/v1/editor-agent/internal/sessions/:sid/runs/:rid?feedAfter=<seq>` | — | The run (below), read from the server's record: it answers while the tab is busy, hidden or gone, and for an hour after the session ended (`tab: "ended"`) |
| `POST` | `/v1/editor-agent/internal/sessions/:sid/runs/:rid/answer` | `{ answer: "yes" \| "no" }` | `{ runId, questionId, answer }` |
| `POST` | `/v1/editor-agent/internal/sessions/:sid/runs/:rid/stop` | `{}` | `{ runId, state: "stopping" }`; `stopped` at once for a run waiting for the person (it ends on the server, holding nothing, and the tab is told, to close its question); `interrupted` when the tab no longer holds the run; a run that ended is answered with its end |

Quotes and starts are held to 20 a minute per session together
(`429 runs_rate_limited`, `details.retryAfterSeconds`; a refused one is not
counted).

**A run as the agent reads it:** `{ runId, state, reason?, tab: "connected" | "tab_away" | "waiting_for_tab" | "ended", createdAt, updatedAt, video, plan, willDo, cannot, alreadyDone, parts, quoted, estimate, stage?, steps: [{ step, agent, state, says?, progress? }], working: [agent], feed: [{ seq, atS, agent, text }], question?, answered?, made: [{ kind, name, seconds?, sequenceId?, chapters? }], batches, summary?, latePictures, charged: { credits, settled } | null }`.
`state` is one of `awaiting_person`, `starting`, `reading`, `listening`,
`working`, `awaiting_answer`, `done`, `stopped`, `failed`, `declined` and
`interrupted` (the last five are its end). `feed` holds the run's newest 50
log lines, in English, those after `feedAfter`. `charged` is what the run
really charged, read from the holds the server bound to the run (**The run's
jobs** below), never from the job ids the panel reports: each of the run's
jobs as the person's usage shows it (its own hold, its side holds and its
steps), of the session's own account only (`settled: false` while a job of the
run is still going or any of its holds is still open; `null` when it cannot be
read). Once it has settled, the run's debit is that charge (**What an ended
run gives back** below). When the session ends,
a run still going ends `interrupted` (`reason: "session_ended"`), and the
record stays readable, by the same app and account only, for the hour the
ended session is kept (`tab: "ended"`); nothing in it changes after that, and
the session view still names it as the session's newest run.

**The run's question.** A run asks only when it finds, at run time, a step it
cannot do, or a part that would add to its charge. Whoever answers first
decides: the person in the panel, or the agent. An agent's yes to a question
that adds credits is debited against what is left of the limit in the same
step (`409 needs_person` when it does not fit: only the person can answer
then); an answer that did not count is credited back: the tab says the person
answered first (`409 already_answered` with `details.by: "person"`), or the
question is gone. A tab saying the agent answered first, or not saying who
did, keeps the answer the agent's, with its debit: it may be the one that
counted. An answer whose outcome the server could not tell
(`504 tab_not_responding`, `502 outcome_unknown`, `413 answer_too_large`)
stays given, with what its yes debited, and cannot be sent again: the tab may
have taken it. If it did not, the question still waits for the person in the
panel.

**Edits while a run is going.** The run computes its edits from the timeline
as it last read it, so an agent's own edit (an apply, an undo, a media add,
a show with an edit) waits in the tab for the run's next safe point, between
two of its steps, and is applied there; the run reads the timeline again
before its next step. Commands go to the tab one at a time, so the tab's other
commands wait behind a held edit. An edit is held at most for its own budget
(an `apply` 25 s in the tab, less the time it needs to commit): when no safe
point comes in time it is refused `409 run_busy` with nothing applied (the
details name the edit's kind, the run, and when to send it again when the tab
knows), never dropped. Reads, and shows without an edit, pass at once.

**What the tab runs.** The commands carry, in `args`:

- `run_quote { plan, video }`: the tab answers what the plan needs, and states
  no price: `{ video, willDo, cannot, alreadyDone, parts }`, each part
  `{ part, price }` (see **How a run is priced** below). The server prices
  every part and answers the agent its own figures. Or the tab refuses
  `video_not_listed` (no file it can run on for that video),
  `quote_unavailable` (it cannot say yet what a part needs) or
  `run_unavailable_here` (a panel that takes no runs).
- `run_start { runId, quote, awaitingPerson, limit: { set, credits, spent, left } }`
  (`quote` as the server priced it):
  the tab works out what the plan needs again and refuses `quote_changed`
  (with what it needs now in `details.quote`, priced by the server again) when
  a part or what a part needs changed, `run_busy` when a run is going
  (`details.by: "person"` for the person's own). Otherwise, with
  `awaitingPerson: false`, it starts the run (already debited); with
  `awaitingPerson: true`, it asks the person to allow a limit of at least
  `limit.spent + quote.total`, and starts the run only once the limit route
  answers that it is starting. A run the tab started is reported even when
  its answer came too late (`410 late_answer`): the server keeps such a run
  `starting`, with its debit, for its reports.
- `run_answer { runId, questionId, answer: "yes" | "no" }`: answered first, or
  refused `already_answered` (`details.by`: `person` or `agent`, always sent:
  without it the server keeps the agent's answer), `no_question` or
  `needs_person` (the tab checks the limit again).
- `run_stop { runId }`: stops it as the Stop button does; `run_not_found` when
  the tab no longer holds it. For a run waiting for the person, the server has
  ended it `stopped` already: the tab closes the question asking to allow it
  (its Allow would find the run ended, `409 run_ended`).

**The tab's routes.** Held like the tab's other routes: the person's own
sign-in only (an app token, an API key or the internal lane is refused
`403 forbidden`), the session's `X-Editor-Panel` secret and its own account.

| Method | Path | Body | Answer |
|---|---|---|---|
| `POST` | `/v1/editor-agent/sessions/:sid/runs/:rid` | The run's report: `{ seq, state, reason?, stage?, steps?, working?, feed?, question?: { id, kind: "cannot" \| "extra", text, extraCredits, cannot? }, answered?: { questionId, by }, made?, batches?, jobIds?, summary?, latePictures? }` (at most 128 KB) | `204`. Posted on each change, about once a second at most; kept only when `seq` is newer. A run waiting for the person may be reported only `declined` or `interrupted` (`409 run_not_started`); an ended run keeps its end (`409 run_ended`; the same end may be reported again). `jobIds` names every job the run started, its model calls included, for the panel's own record: the run's charge is never read from it. A kept report of the run's end gives back what it did not use once its holds have settled (**What an ended run gives back**), and is answered `200 { limit: { set, credits, spent, left } }`, the limit as it stands after that |
| `POST` | `/v1/editor-agent/sessions/:sid/limit` | `{ credits, runId? }` (from the person's Allow only) | `{ limit: { set, credits, spent, left }, run?: { runId, state: "starting" } }`, with what ended runs did not use given back first; with a waiting run named, all or nothing: `409 limit_below_run` (`details.required`), `409 run_not_waiting`, `409 run_ended`, `404 run_not_found` |
| `POST` | `/v1/editor-agent/sessions/:sid/limit/lower` | `{ credits: number \| null }` (from the panel's limit line; `null` clears it) | `{ limit: { set, credits, spent, left } }`, with what ended runs did not use given back first: the limit lowered to `credits` (below what was spent leaves `left: 0`), or cleared (`set: false`: every next run that costs anything asks the person again). Never raises it: a figure above the limit, or any figure while none is set, is `409 limit_not_lower` (`details.limit`, the limit as it stands) and changes nothing |
| `POST` | `/v1/editor-agent/sessions/:sid/held-run` | `{ runId: string \| null }` | `{ interrupted: runId \| null }`: after a reload, the run the tab still holds (none: a reloaded page holds none); the session's run that is going and is not that one ends `interrupted`, keeping its debit |
| `POST` | `/v1/editor-agent/sessions/:sid/person-run` | `{ on }` | `204`: whether the person's own run is on (the session view's `personRun`) |

**How a run is priced.** The server prices every paid part of a quote, from
what the tab says the part needs and with the prices the part's routes hold
with; the tab never states a figure (a quote part carrying one, or a part
code below that the server does not price, is an editor error). A part's
credits are the most it can cost, and its jobs may hold no more together. The
parts are held to the plan: each at most once, none for a step the plan does
not take (`choose` needs `broll`, `titles` or `zoom`; `pack` needs `clips`,
`trailer` or `chapters`; `faces`, the one face-tracking job the phone version,
the speaker layout and vertical clips share, needs any of `phone`, `layout` or
`clips` and is quoted once whichever of them the plan takes; every other paid
step needs itself; `listen` any plan), no
`read` (an agent's run names its plan), and no more credit ids or times than
the step can use (`broll` at most `brollCount`, `picture` at most two credit
ids each `pictureShots` times, `music` at most twice, every other part one
credit id once). A quote that does not fit its plan is an editor error.

| Part | What the tab sends (`price`) | How the server prices it |
|---|---|---|
| `choose` | `{ kind: "llm", model, effort? }` | One model call, at its ceiling: what the call is held at for a request as large as the run can make for the video's length (`video.seconds`), at most the largest request the route accepts. It is charged what it uses, never more. Without a video length it cannot be priced |
| every other part | `{ kind: "fixed", items: [{ creditId, count }] }` (at most eight items, each a whole number of times, up to a hundred) | Each credit id at the price its route reserves, `count` times; a part priced per unit names its whole-run unit id (`<rate>:<units>u`) |

A part whose route measures the video's file itself and charges per started
unit of its length (`pack` per 15 seconds, `mistakes` per minute, `faces` per
block of sampled frames) is quoted by the tab at the editor's length plus half
a second: a file the route measures up to half a second longer than the editor
says (60.02 s for a 60 s video) still fits its part, where one more unit than
quoted would be refused. The quote's `video.seconds` stays the editor's length.
What a part does not use comes back to the limit once the run's jobs have
settled.

A part the server cannot price (no price set, a model with no rate, a price
of nothing, no video length for a model call) is listed in the quote's
`unpriced` (`[{ part, why }]`), and a start of that quote is refused
`409 run_unpriced`: an agent cannot start a run with a part that cannot be
priced.

**The run's jobs.** The panel starts each paid part as one of the person's own
jobs, on the part's ordinary route, and names the run on that request with
the `X-Editor-Run: <sessionId>/<runId>` header beside the session's
`X-Editor-Panel` secret. The name is dropped (the request goes on as an
ordinary one, charged as any job is) only where it cannot name one of the
person's runs: the request is not the person's own sign-in (an app token, an
API key or the internal lane never names a run), or the name is not
`<sessionId>/<runId>`. Any other name that does not check out is refused
`409 run_part_refused` with nothing held: runs turned off on the server while
the tab still runs one (`runs_off`, answered before anything is read: a run's
jobs never go on outside its limit until the tab hears that runs are off),
no panel secret or a wrong one (`not_this_panel`), a session that ended or is
not the person's (`session_closed`), or a run that is not one of the
session's going runs (`not_live`). A request without the header is never
looked into, whether runs are on or off. On a route a run's part is started on (below) the refusal comes
before the route runs; on any other route it comes where the request would
hold credits, before anything is held, so a request that holds nothing (a
read, an upload, the panel's own reports) goes on. A name that checks out on
a route no part of a run is started on is refused there too
(`not_a_run_route`): nothing of an agent's run is held outside its quote.

Before a kept name's job holds anything, its hold is claimed for one of the
run's quoted parts: its route can be that part, a model call's part admits
only the model it was priced for, the hold fits what is left of the part's
credits, and what is held for the run's jobs stays within what is debited for
the run. Each job counts once, two jobs started at once never both take what
is left of a part, and a hold of nothing is never claimed. Before a job is
refused for room, the run's claims are brought down to what their holds were
really charged: a hold refunded since (its job failed, was cancelled or
undone) gives its claim back, and one charged below its hold keeps only its
charge; a hold still open keeps all it claimed. **A job the claim refuses is
refused** (`409 run_part_refused`, `details: { runId, reason }`, reason
`not_in_plan`, `part_spent`, `total_spent`, `not_live`, `session_closed`,
`not_this_panel`, `not_a_run_route`, `runs_off` or `zero_hold`, each told in a
sentence of its own): nothing is held, and nothing of an agent's run runs outside its
quote. A model call a job makes beside its own hold (a side hold), and a job
a job of the run starts from its worker on a hold of its own (a step), are
claimed under the job's own part in the same way, held to it like the job's
own hold, and refused `run_part_refused` when they do not fit. Neither needs
the run still going: a job started under the run may finish its work after the
run was stopped or interrupted, or its session ended, within what is left of
its part and of the run.

| Part | Route its jobs are started on |
|---|---|
| `read`, `choose` | `POST /v1/llm/structured` |
| `listen` | `POST /v1/transcribe` |
| `pack` | `POST /v1/podcast-pack` |
| `mistakes` | `POST /v1/edit-plan` |
| `music` | `POST /v1/suno/generate` |
| `broll` | `POST /v1/generate-image` |
| `picture` | `POST /v1/trim-video`, `POST /v1/video-to-video` |
| `faces` (the face tracking `phone`, `layout` and `clips` share: one job, whichever runs first) | `POST /v1/speaker-frames` |
| `cameras` | `POST /v1/camera-switch` |
| `extra` | up to what an agent's yes to the run's question added: only a route whose hold is its price (not `/v1/llm/structured`, `/v1/transcribe` or `/v1/video-to-video`) |

A job that counts as the run's is never charged more than its hold, and its
recorded source names the app that started the run (`… · editor agent
<appId>` after the caller's own detail). A run whose name
cannot be checked at that moment (the server's store does not answer) is
refused `503 store_unavailable` where it would be refused `409` above, before
anything is started or held, and a hold that cannot be claimed or bound is
refused `503 credit_reservation_failed` with its hold released.

**What an ended run gives back.** A run's debit against the person's limit is
its quote (plus what an agent's yes added) while it goes. Once it has ended
(`done`, `stopped`, `failed`, `declined` or `interrupted`), every job of it has
ended and every hold of it has settled, its debit becomes what it was really
charged (`charged` above, read from the run's own holds) and the rest goes
back to the limit, once: with a limit of 100, a run quoted 80 that was charged
30 leaves 70 to spend, so a next run quoted 60 starts without asking the
person. A debit is never raised (a run is never charged more than its holds).
What the run was charged counts each hold the server bound to the run once
(a job's own, a side hold, a step's), and the holds of its jobs' steps that
were not bound to it. The give-back is made when the panel reports the run's
end (the report's answer is the limit after it), on the agent's read of the
run, and otherwise on the session's next quote, start or Allow (a run whose
holds have not all settled is looked at again there at most every 15
seconds). Nothing comes back while any part of the charge cannot be read, when
the server's record of the run's holds was lost, or once the session has ended
(nothing is left to spend then).

**Older tabs and servers.** A run command goes only to a tab that said it runs
that kind (`409 tab_outdated` otherwise: ask the person to reload). During an
update, a server process older than runs passes a run command to the tab
unchanged, and an older panel answers it `unknown_command`, which the agent is
told as `tab_outdated`; a tab that paired through an older process says what
it runs again with its next heartbeat. An older process has none of the tab's
run routes: the panel keeps the run going and posts its report again.

### Errors

Every refusal is `{ error: { code, message, recovery, details? } }`:
`recovery` says what to do next. A refusal of the agent's routes is written for
an agent using the MCP tools, so its `recovery` names their arguments
(`batch_id`, `expect_revision`, `media_adds`); the MCP tools pass it on as it is.

| Status | Code | Meaning |
|---|---|---|
| 400 | `validation_error` | A body that does not fit the route. |
| 400 | `reserved_agent` | An agent id on any command or crew entry, or a crew name, that is one of the editor's own agents' ids (an id only) or one of their names (in any of the editor's languages, alone or beside numbers and generic tags only), folded or by its look-alike skeleton, or that holds the platform's own name (in any of its spellings); or a crew role that holds the platform's own name; `details.agent` and `details.field` (`agent`, `name` or `role`). Its `recovery` adds that an `undo` may leave out `agent`. |
| 400 | `color_unreadable` | A crew colour below 3:1 on the editor's surfaces; `details.freeColors` lists colours that may be used. |
| 400 | `color_taken` | A crew colour too close to one of the editor's own agents' colours (`details.takenBy` its id, `details.takenByEditor: true`) or to another declared agent's (`details.takenBy`); `details.freeColors` lists colours that may be used. |
| 403 | `forbidden` | Not the person's own signed-in session (the tab's routes). |
| 403 | `wrong_account` | The link was made for another account. |
| 403 | `not_this_panel` | The `X-Editor-Panel` secret is missing or wrong. |
| 403 | `rejoin_refused` | The rejoin token is not the session's newest: another tab rejoined it. |
| 403 | `read_only_session` | An edit in a session opened without edit permission. |
| 403 | `upload_blocked` | The deployment's upload policy refused the frames. |
| 403 | `personal_key_refused` | The MCP client is connected with an API key: connect it with Nodaro's sign-in (OAuth). |
| 403 | `editor_not_granted` | The MCP connection's grant does not hold the editor (`details.scope`: `editor:read`), or editing (`editor:write`) for an edit. Reconnect the client and allow it. |
| 404 | `session_not_found` | No such session of the caller's. On the tab's end route, also a missing or wrong `X-Editor-Panel` secret, whoever is signed in. |
| 404 | `project_not_found` | No such project of the caller's. |
| 404 | `unknown_request` | A media report for a request the server did not make. |
| 404 | `run_not_found` | No such run in the session (another session's included), or the tab no longer holds it. |
| 404 | `asset_not_found` | The editor could not find a file it was asked to add. |
| 409 | `not_paired_yet` | No tab has opened the link yet. |
| 409 | `project_mismatch` | The tab has another project open than the one the session is for, or (on a rejoin) none yet. |
| 409 | `tab_not_connected` | The tab is reloading, asleep, offline, closed, or in the background (bring it to the front); `details.rejoinableUntil` says when the session ends unless it comes back. Call again in a few seconds. |
| 409 | `editor_too_old` | The editor in the tab cannot take agent commands yet: reload it. |
| 409 | `tab_outdated` | The tab's panel does not run this command (a `show`), as it last said or as it answered (`unknown_command`). Nothing was done. Send it again in 15 seconds (a newer tab that connected through an older server says what it runs with its next heartbeat); if it is refused again, ask the person to reload the editor tab. |
| 409 | `revision_changed`, `media_still_importing`, `nothing_to_undo`, `not_newest` | The editor refused the command (see `recovery`). |
| 409 | `batch_not_found` | The batch an undo names is not in the editor's history: it was undone already. Nothing was undone now. |
| 409 | `too_late` | The editor could not start an edit or undo in time (the person was in the middle of a change, such as a drag, or the tab was busy). Nothing was changed, so the same call is safe to send again: for an edit, with `expect_revision` from a fresh timeline read. Not look-first, unlike `outcome_unknown`. |
| 409 | `tab_was_busy` | The tab was still working through earlier commands when this one's time was nearly up, so it did not start it. Nothing was done: the same call is safe to send again. |
| 409 | `run_busy` | An Edit with AI run is going in the tab (`details.runId`; `details.by: "person"` for the person's own): nothing was started; or an edit found no safe point between the run's steps in time (`details.kind`), and nothing was applied. Send the edit again in a few seconds. |
| 409 | `quote_mismatch` | A start whose plan or video is not the quote's. Nothing was started. |
| 409 | `quote_changed` | The run would now cost more than its quote: nothing was started; `details.quote` is the new quote, to show the person and confirm. |
| 409 | `video_not_listed` | The tab has no file it can run on for that video: add it, or leave `video` out. |
| 409 | `run_unavailable_here` | The tab's panel takes no runs now: ask the person to open its Edit with AI panel, or reload. |
| 409 | `run_unpriced` | The quote has a part the server could not price (`details.parts`: `[{ part, why }]`): nothing was started. Leave out the abilities that part belongs to and ask for a new quote. |
| 409 | `no_question`, `already_answered` | The run asks nothing now; or its question was answered first (`details.by`: `person` or `agent`). |
| 409 | `needs_person` | A yes would take the run past the person's limit: only the person can answer it, in the panel. |
| 409 | `run_not_started`, `run_ended`, `run_not_waiting`, `limit_below_run` | The tab's run routes: a waiting run reported as going; a report changing an ended run; an Allow of a run that no longer waits; a limit below the waiting run's total (`details.required`). |
| 409 | `project_not_open` | The session's project is not the one on screen in the tab (for example, a saved version is showing). Nothing was done: call again in a moment, or ask the person to open the project. |
| 409 | `tab_hidden` | The editor tab is in the background, so it could not draw the frames. Nothing changed: ask the person to bring the editor tab to the front, then call again. |
| 409 | `batch_already_sent` | The tab had already handed this batch to the editor once and did not hand it over again. Look-first, like `outcome_unknown`: `details` carries the command's kind and batch id, and `recent_batches` is read before anything else is done. |
| 502 or 503 | `editor_unreachable` | The tab could not hand the command to its editor. For a read it is `503`, and the read is safe to ask again. For an edit it is `502`, like `outcome_unknown`: `details` carries the command's kind and ids, and the edit is looked for before it is sent again (the tab reports it as not made). |
| 410 | `session_ended` | The session ended; `details.reason` says why. |
| 410 | `link_used_or_expired` | The link was used or has expired. |
| 410 | `quote_expired` | The quote is unknown, used already (a quote starts one run), or older than 10 minutes: ask for a new one. |
| 410 | `late_answer` | An answer arrived after its call gave up. |
| 413 | `too_large` | A file too large to add this way. |
| 413 | `answer_too_large` | The editor answered, but the answer is over 2 MB and was not passed on; `details.limitBytes`, and for an edit the ids to look for. For a run's start, answer or stop, read the run first, as for `tab_not_responding`: a start keeps its run and its debit, and an answer stays given. |
| 422 | `op_failed`, `out_of_range`, `unsupported_media`, `editor_error` | The editor could not do the command. |
| 422 | `revision_required` | The tab got an edit without the timeline revision it was built on, so it did not hand the batch to the editor. Nothing was applied: read the timeline and send the batch again with `expect_revision`. |
| 422 | `frames_refused` | The tab sent frames the server cannot take. |
| 429 | `too_many_sessions` | Five sessions are open for the account: close one first. |
| 429 | `frames_budget_exhausted` | The account's frames for this hour are used up; `details.retryAt` says when more can be asked. |
| 429 | `frames_rate_limited` | Frames were asked for too often: wait a minute. |
| 429 | `crew_rate_limited` | The crew was declared too often (10 a minute per session); `details.retryAfterSeconds` says when to declare it again. |
| 429 | `runs_rate_limited` | More than 20 quotes and starts a minute in the session; `details.retryAfterSeconds`. |
| 429 | `shows_rate_limited` | Too many shows (60 a minute per session); `details.retryAfterSeconds`. One show can move, gesture, highlight and say at once. |
| 500 | `render_failed` | The editor could not render the frames. |
| 502 | `outcome_unknown` | The server lost track of the command, or could not read the tab's answer to a run command, so it is not known what the editor did; `details` carries its kind and ids. Look before sending it again: for a run command, read the run first, as for `tab_not_responding`. |
| 503 | `not_available` | Editor sessions are not available on this deployment. |
| 503 | `store_unavailable` | The session store cannot be reached right now. With `details: { kind: "run_start", runId }`, the run was made and may hold its debit and the tab: read it first, as for `tab_not_responding`. |
| 503 | `quote_unavailable` | The tab has not loaded every price the plan needs yet: ask again in a few seconds. |
| 503 | `frames_not_stored` | The frames could not be stored: try again. |
| 504 | `tab_not_responding` | The tab did not answer in time; `details` carries the command's kind and ids. For an edit, look for its batch in the timeline before sending it again. For a run command, read the run first (`details.runId`): the tab may have acted on it, so a start keeps its run and its debit, and an answer stays given. |

## Voice, Voice Changer Pro & media endpoints

Everything the voice stack exposes is plain REST under `/v1/` — the same
async-job contract as the rest of the platform: `POST` returns `{ jobId }`,
poll `GET /v1/jobs/:id/status` (or batch, [§13](#13-job-batch-polling))
until `status` is `completed`, read the result from `output_data`.

### Voices & clones

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/voices` | Premade voice catalog (name, `voice_id`, gender/accent/age metadata). `?model=<speech model>`: a model that speaks only its own named voices (the `gemini-*-tts` models) lists those instead — `voice_id` and `name` are the voice's name, `use_case` what it is meant for (3.8; empty on 3.1 / 2.5); any other model, or none, lists the premade catalog. |
| `GET` | `/v1/voices/library` | Search the shared Voice Library (`?search=`, `?gender=`, `?age=`, `?accent=`, `?language=`, `?category=`, `?use_cases=` — one of `advertisement`, `characters_animation`, `conversational`, `entertainment_tv`, `informative_educational`, `narrative_story`, `social_media`; `?descriptives=` — one tone word, e.g. `calm`, `deep`, `cute`; `?featured=`, `?sort=`, `?page=`, `?page_size=`). Each voice carries its `descriptive` (the library's one-word tone, `""` when none), `language` + `locale` (primary, `""` when unstated) and `verifiedLanguages` (every language code it is verified for, primary first — the set `?language=` matches against). |
| `GET` | `/v1/voices/library/facets` | How many library voices each category, tone, language, gender, age, accent and category has, for the listing's filters (`?search=`, `?gender=`, `?age=`, `?accent=`, `?language=`, `?category=`, `?use_cases=`, `?descriptives=`, `?featured=`; no paging): `{ total, use_cases, languages, descriptives, genders, ages, accents, categories, approximate, updatedAt }`, each facet `[{ value, count }]` sorted by count, zero counts left out, each facet ignoring its own filter. Public, no credits, cacheable for five minutes. Counted over the platform's copy of the library (`updatedAt` = when it was read; `languages` counts a voice under every language it is verified for). With `?search=` the counts are a lower estimate (`approximate: true`). `503 voice_library_warming` (with `Retry-After`) for the few minutes after a deployment first reads the library; zero counts with `keyMissing: true` on a deployment without a speech key. |
| `GET` | `/v1/voices/:voiceId/preview` | A voice's preview, served from the deployment's own host — only on a deployment that sets `VOICE_PREVIEW_PROXY=true` (otherwise `404`). There, both lists above give each `preview_url` as this route's signed address (`?src=…&sig=…`) instead of the speech provider's storage address; play it as given. No bearer (an `<audio src>` sends none): the signature is the credential. Answers the audio (`206` for a byte `Range`), `404` for an address the lists did not give, `400 voice_not_available` for a voice the deployment's voice lock refuses, `502 preview_unavailable` when the provider's file cannot be served. |
| `GET` | `/v1/voices/favorites` | Your favorite voices, newest first: `{ favorites: [{ voiceId, voiceType, name, previewUrl, createdAt }] }`. `voiceId` + `voiceType` are what `POST /v1/text-to-speech` takes as `voice` + `voiceType`; `name` / `previewUrl` are the snapshot you starred the voice with. OAuth apps need `assets:read`. |
| `PUT` | `/v1/voices/favorites/:voiceId` | Star a voice — body `{ voiceType: "premade" \| "library" \| "custom", name, previewUrl? }` → `{ favorite }`. Idempotent (starring again refreshes the snapshot); `409 limit_reached` past 500 favorites. OAuth apps need `assets:write`. |
| `DELETE` | `/v1/voices/favorites/:voiceId` | Unstar a voice → `{ success: true }`. Idempotent. OAuth apps need `assets:write`. |
| `GET` | `/v1/voice-clones` | List your own voices, newest first: the designed voices you saved and the voices you cloned before cloning was retired. `{ voiceClones: [{ id, name, description, elevenlabsVoiceId, sampleAudioUrl, previewUrl, gender, accent, source, createdAt, updatedAt }], savedVoices: { enabled, upgradeRequired, limit, used } }`. `source` is `design` or `clone`. `elevenlabsVoiceId` is the voice's ID: pass it as `voice` with `voiceType: "custom"` on `/v1/text-to-speech`, as `voiceId` on `/v1/voice-changer`, or in `orderedVoices` on `/v1/voice-changer-pro`. `savedVoices` says whether a designed voice can be saved on this deployment (`enabled`), whether your account needs a subscription first (`upgradeRequired`), how many one account may keep (`limit`) and how many yours keeps (`used`). OAuth apps need `assets:read`. |
| `POST` | `/v1/voice-clones/from-design` | Save the result of a Voice Design run as a voice you can use again. Body `{ jobId, name }`: `jobId` is your own completed `/v1/voice-design` job, `name` what the voice is kept under (one line, at most 100 characters). Answers the saved voice in the shape of the list above (`201`), or the voice that job was already saved as (`200`); its `elevenlabsVoiceId` is the voice's ID. Until the job is saved, the id on the job itself (`output_data.generatedVoiceId`) is a preview handle, not a voice. No credits: the run was charged. `403 paid_plan_required` on an account with no subscription where the deployment keeps saving for accounts with one (Nodaro Cloud: a free account, or one that only bought credits, is refused), `503 plan_unavailable` when the plan could not be read just now, `409 limit_reached` when your account keeps as many saved designed voices as the deployment allows (2 by default; delete one), `409 monthly_limit_reached` when your account has saved as many times as it may in any 30 days (6 by default; deleting a voice gives no save back, and the message says from when you can save again), `410 preview_expired` when the provider no longer has the preview (run the design again), `409 preview_not_ready` while the provider is still preparing it, `404 job_not_found` / `400 not_a_voice_design_job` / `409 job_not_completed` / `409 preview_missing` for a job that cannot be saved, `403 node_not_available` where the deployment withholds Voice Design, `400 voice_not_available` under a voice lock, `503 feature_disabled` where the deployment has not switched saved voices on (`SAVED_VOICES_ENABLED`), `503 saved_voices_full` when the deployment has no room for another voice, `502 provider_error` when the speech provider could not save it. A refusal saves no voice, and gives the save back to the account's 30 days, except a `502 provider_error` after which the provider may still have made the voice. OAuth apps need `assets:write`. At most 6 requests an hour per account (`429 rate_limit_exceeded`). |
| `POST` | `/v1/voice-clones`, `/v1/voice-clones/from-url` | **Retired** — voice cloning is no longer offered. Both answer `410` with `error.code = "voice_cloning_retired"`. (A one-off clone for a single request, never saved, is `replica` on `/v1/text-to-speech` and a `/v1/text-to-dialogue` speaker with `gemini-3-8-flash-tts`, with `consent: true`.) For a new custom voice, design one with `/v1/voice-design` and save it with `/v1/voice-clones/from-design`. |
| `POST` | `/v1/voice-clone/consent` | The editor's consent box for a one-off voice clone: `{ sourceAudioUrl, consentAudioUrl }` → `{ userId, signature }`, a record of the signed-in user's consent for exactly those two recordings, which a workflow run accepts only from that user. Nothing is fetched, stored or charged; `403 node_not_available` where one-off clones are withheld. |
| `PATCH` | `/v1/voice-clones/:id` | Rename one of your own voices (`{ name }`: one line, at most 100 characters). OAuth apps need `assets:write`. |
| `DELETE` | `/v1/voice-clones/:id` | Delete one of your own voices, a saved designed voice or a clone, by its `id` (not its `elevenlabsVoiceId`). The voice is removed at the speech provider too, which frees its place in your limit. `404 not_found` for an id that is not one of your voices; `502 provider_error`, with nothing removed, when the provider could not remove it: try again. OAuth apps need `assets:write`. |
| `POST` | `/v1/voice-design` | Design a synthetic voice from a description (`{ text, voiceDescription, model?, loudness?, guidanceScale?, seed?, quality?, shouldEnhance? }`) → job. The job's `output_data.audioUrl` is the audio preview. The run alone makes no reusable voice (until the job is saved, `output_data.generatedVoiceId` is a preview handle no speech route accepts): save the job with `/v1/voice-clones/from-design` to get a voice ID. |
| `POST` | `/v1/voice-remix` | Speak a text in a described voice, no cloning (`{ text, voiceDescription }`) → job. |
| `POST` | `/v1/dubbing` | Translate-and-revoice audio OR video (`{ audioUrl \| videoUrl \| sourceUrl (exactly one), targetLanguage, sourceLanguage?, numSpeakers? (0=auto), disableVoiceCloning?, dropBackgroundAudio?, startTime?, endTime?, highestResolution?, useProfanityFilter?, targetAccent?, watermark?, confirmationId? }`) → job. Video mode delivers `output_data.videoUrl` + the dubbed `audioUrl`. Priced per minute of the dubbed span (min 1); span capped at 30 minutes (413 past it — the start/end window is the lever). A `sourceUrl` is fetched by the dubbing service on your behalf, so it is an import of that link: send the `confirmationId` confirmed for it ([Content rights](#13i-content-rights-import-confirmations)). `provider: "seed-audio-1-5-dubbing"` (Seed Audio 1.5) takes `{ provider, videoUrl, targetLanguage, outputFormat?: mp3|wav }` instead: a 4–360 s video whose speech is Chinese or English, dubbed into one of its 30 languages and priced per second of the video ([Dubbing → Seed Audio 1.5](nodes/ai-audio/dubbing.md#seed-audio-15)). |

The id to use everywhere a voice is accepted is the clone's
`elevenlabsVoiceId` (create/list responses) or the catalog's `voice_id`.

### A dub after it is made

A dub stays readable after its job completes: the lines of the original
speech, every language the dub speaks with its lines, the speakers, and the
captions of each language. Both reads are free, and go by the dub's job id.
A language can be added to it later too, charged per started minute of the
dub.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/dubbing/:jobId` | The dub's structure → `{ jobId, durationSec, source, languages, speakers, capabilities, addLanguage }` (below). |
| `GET` | `/v1/dubbing/:jobId/captions` | The captions of one language, or of the original speech, as the text of a SubRip or WebVTT file: `?language=` (a code the dub lists, or `source`) and `?format=` (`srt`, the default, or `vtt`). |
| `POST` | `/v1/dubbing/:jobId/languages` | Add a language to the dub → `{ jobId }`, the job that delivers it ([below](#adding-a-language)). |

`jobId` is the job the dub was created by, or the job of a language added to
it later: both read the same dub, whatever made it (this API, the editor, a
workflow run). The owner only: anyone else's job, an admin's request
included, is `404 not_found`. OAuth apps need `assets:read`. Each read is
limited to 60 requests a minute, and no answer is cached
(`Cache-Control: private, no-store`): what a dub answers changes while a
language is made.

```json
{
  "jobId": "0f1a…",
  "durationSec": 94.2,
  "source": {
    "language": "en",
    "segments": [
      { "id": "1", "speakerId": "speaker_0", "start": 0.4, "end": 3.1, "text": "Welcome back to the show." }
    ]
  },
  "languages": [
    {
      "code": "es",
      "jobId": "0f1a…",
      "status": "completed",
      "segments": [
        {
          "id": "1",
          "speakerId": "speaker_0",
          "start": 0.4,
          "end": 3.2,
          "sourceSegmentId": null,
          "sourceText": null,
          "text": "Bienvenidos de nuevo al programa."
        }
      ]
    }
  ],
  "speakers": [{ "id": "speaker_0", "name": null, "voice": null, "segmentCount": 1 }],
  "capabilities": {
    "editSegments": false,
    "regenerate": false,
    "setSpeakerVoice": false,
    "render": false,
    "addLanguage": true,
    "captions": true
  },
  "addLanguage": {
    "billableMinutes": 2,
    "creditId": "elevenlabs-dubbing:2u",
    "creditIdByLanguage": { "he": "elevenlabs-dubbing-v2:2u", "heb": "elevenlabs-dubbing-v2:2u" }
  }
}
```

The answer's own `jobId` is the job the dub was created by. `durationSec` is
`null` when the length is not known, and `source` is `null` when the lines of
the original speech cannot be read. Every `start` and `end` is in seconds
from the start of the media.

- **`languages`** — one entry per language. `status` is `processing` (being
  made: no lines yet), `completed` (it is made), `stale` (its lines changed
  after its media was last made) or `failed` (it was not made). `segments`
  is empty unless the language is `completed` or `stale`, and is empty as
  well where the dubbing service does not give that language's lines (its
  `status` and its dubbed media stay as they are). A language's `jobId` is
  the job whose result is its dubbed media, `null` when no job of the
  account holds it.
- **`sourceSegmentId`** — the `id` of the line in `source.segments` a dubbed
  line translates. It is `null` where the dub's lines carry no link to the
  lines of the original speech: there the two lists are read side by side,
  by time.
- **`sourceText`** — the original text a dubbed line translates, as the dub
  keeps it beside the line; `null` where it keeps none. Each of the two is
  told on its own: a line can carry its `sourceText` where
  `sourceSegmentId` is `null`.
- **`speakers`** — in the order they first speak, each with the number of
  lines it speaks (`segmentCount`). `name` and `voice` are `null` when they
  cannot be read.
- **`capabilities`** — what can be done to this dub now; offer an action only
  when its flag is `true`. `editSegments`, `regenerate`, `setSpeakerVoice`
  and `render` are `false` today. `addLanguage` tells whether a target
  language can be added to this dub, and `captions` whether its captions can
  be read.
- **`addLanguage`** — what adding a language is charged, told as a price id:
  the price is the answer of `POST /v1/credits/model-costs` for
  `creditIdByLanguage[language] ?? creditId` (see
  [Model catalog](#model-catalog)). `billableMinutes` is the whole minutes an
  added language is charged for: the longer of the length the dub was charged
  for and the length the dubbing service holds, in started minutes. It and
  `creditId` are `null` when the dub's length is only known once it runs.

The captions read answers the file's text, not JSON, with
`Content-Type: application/x-subrip; charset=utf-8` (`srt`) or
`text/vtt; charset=utf-8` (`vtt`). `language` is matched whatever its case,
and `language=source` reads the captions of the original speech. A language
is exported once its status is `completed` or `stale`, as long as the
dubbing service gives its captions.

#### Adding a language

`POST /v1/dubbing/:jobId/languages` with `{ "targetLanguage": "de" }` adds a
language to the dub and answers `{ "jobId": "…" }`: the job that delivers the
language. Follow it like any job; once it completes, the structure lists the
language with that `jobId`. `jobId` in the path names the dub as it does for
the reads, and the owner only may add to it. OAuth apps need `assets:write`,
and the call is limited to 10 requests a minute.

- **When** — offer it only where the structure's `capabilities.addLanguage`
  is `true`. A language the dub already has, or one being made, is refused; a
  language that failed can be added again.
- **What it is charged** — per started minute of the dub, at the price the
  structure's `addLanguage` names (`creditIdByLanguage[language] ?? creditId`).
  The run reserves that price before it starts, like any run
  ([§8](#8-error-envelope) for `402 insufficient_credits`); a regular dub
  whose source cannot be measured again holds the 30-minute price, as a new
  dub does, and is settled to the length dubbed.
- **How it is made** — a Hebrew dub takes the language into the same project:
  nothing is uploaded again, and it is charged for the dub's own length. Any
  other dub takes it as a new dub of the same source, with the same settings
  (`startTime`/`endTime` included), measured and charged as the create call
  measures and charges a new dub. A dub made from a link someone else holds
  takes the content rights `confirmationId` again, as the create call does.

A refusal answers the error envelope ([§8](#8-error-envelope)):

| Status | `error.code` | When |
|---|---|---|
| `404` | `not_found` | no such job, or it is not yours. A dub with a restricted job ([Content restrictions](#13k-content-restrictions)) answers the same, whichever of its jobs is asked for |
| `422` | `not_a_dubbing_job` | the job is not a dub |
| `409` | `dubbing_not_ready` | the dub is still being made — read it when its job completes |
| `422` | `dubbing_failed` | the dub failed or was cancelled, so there is nothing to read |
| `410` | `dubbing_unavailable` | the dub is no longer held by the dubbing service |
| `502` | `dubbing_read_failed` | the dubbing service did not answer — try again |
| `400` | `validation_error` | captions: `language` is missing or malformed, or `format` is neither `srt` nor `vtt` |
| `404` | `dubbing_language_not_found` | captions: the dub has no such language |
| `409` | `dubbing_language_processing` | captions: that language is still being made |
| `422` | `dubbing_captions_unavailable` | captions: that language has no captions to read (it failed, the dubbing service does not give them, or the original speech cannot be read) |
| `400` | `validation_error` | adding: `targetLanguage` is not a language code (two or three letters, and optionally a region or script: `es`, `pt-BR`, `zh-Hans`), or `confirmationId` is not an id |
| `409` | `dubbing_language_exists` | adding: the dub already has that language, or it is being made |
| `422` | `unreadable_dubbing_source` | adding: the dub's source or its length can no longer be read |
| `413` | `media_duration_exceeds_limit` | adding: the dub is longer than 30 minutes |
| `400` | `unsupported_dubbing_settings` | adding to a regular dub: its source or settings cannot be dubbed into that language (a dub into Hebrew takes an uploaded file, with automatic speakers, the original voices and background, and no start/end window) |

### Voice Changer & Voice Changer Pro

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/voice-changer` | Single-voice re-voicing of an audio track or a talking video (`{ voiceId, audioUrl? \| videoUrl?, model?, stability?, similarityBoost?, style?, useSpeakerBoost?, seed?, removeBackgroundNoise? }`) → job. Priced per started 10 seconds of the audio — a video's sound when `videoUrl` is sent (12.5 credits<!-- credits-rate: elevenlabs-voice-changer:per-10s --> each, the total rounded up to a whole credit, up to 5 min); the length is read first — `400 audio_too_long` / `audio_unreadable` before any charge. See [Voice Changer](./nodes/ai-audio/voice-changer.md#pricing). |
| `POST` | `/v1/voice-changer-pro` | Multi-speaker recast (**Cloud; self-host runs it through the [nodaro.ai connection](./community-cloud-connect.md)**): `orderedVoices` maps detected speaker N to entry N (string id, per-voice settings object, or `null` keep-slot). `output: "video"` (default) renders the finished result; `output: "stems"` returns dry per-track stems for an interactive mix. Pass a prior `analysis` to skip re-detection. → job. |
| `POST` | `/v1/voice-changer-pro/analyze` | Detect the speakers WITHOUT recasting (**Cloud only** — the interactive analyze/mix/export flow is not relayed to self-host yet): separates voice from music once and diarizes, returning `speakers` (id, segments, first-appearance, word count, snippet), detected language, and the persisted stem urls. `suggestTitle: true` adds an LLM title. → job. |
| `POST` | `/v1/voice-changer-pro/export` | Render the final video from a mixed track set (**Cloud only**): `{ videoUrl, tracks: [{ url, gain 0–200, muted, kind?: "voice"\|"background" }] (≤16), voiceFx? }`. The video stream is copied, never re-encoded; at least one track must be un-muted. → job. |
| `POST` | `/v1/voice-changer-pro/translate` | Translate the detected transcript into one target language, per segment, with a per-utterance length budget so the re-spoken line fits its slot (**Cloud only**): `{ speakers, targetLanguage, sourceLanguage?, tier?: economy\|standard\|premium }` → job. `output_data.speakers` keeps every speaker, segment and timing with the translated `text` (the original as `sourceText`) plus `untranslated` (utterance ids left in the source language). Quote them back as the recast's `analysis.speakers` with `engine: "v4", languageCode: "<target>"` on each re-spoken voice — `languageCode` is accepted on `"v4"` only (`400` on `"sts"`/`"v3"`, or for a language the model does not offer). Metered on the model's usage, floor 3 credits<!-- credits: voice-changer-pro-translate -->, ceiling per started 1K source characters by tier (~5.5 / ~11 / ~16.5). |

Credits: recast charges per **mapped** speaker; analyze and export are
flat-priced; translate is metered on the translation model's usage with a
3-credit<!-- credits: voice-changer-pro-translate --> floor under a per-tier ceiling (see the [Voice Changer Pro node page](./nodes/ai-audio/voice-changer-pro.md)
for the formulas). Off Cloud, the four `voice-changer-pro*` routes are absent (404).

### Media ingestion

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/download-video` | Import the video behind a link (the video's page, or a direct video file link) into storage (`{ url, maxHeight?, sectionStartSec?, sectionEndSec?, exactSection?, requireAudio? }`). A section is fetched with a few seconds of margin on each side, for a client that trims it afterwards; `exactSection: true` cuts it at exactly the requested range instead. A result with no audio stream fails unless `requireAudio: false`. A **direct video file** link is limited by length: at most **30 minutes**, and at most **10 GB**. The file's header is read first, before anything is downloaded, and a file whose header shows it is over either limit answers `422` right away. The codes are `media_too_long`, `media_too_large`, and `media_bitrate_implausible` for a size its stated length cannot explain (see [Large uploads straight to storage](#large-uploads-straight-to-storage) for the bitrate limits). A link that redirects to a private address answers `400`. Once downloaded, the file is checked again, and that check is the one that counts. A file over either limit, one whose length cannot be read, or one with an implausible bitrate fails before it is stored: the progress stream ends `failed` with the reason in `error` (for example "This video is longer than 30 minutes…"), and nothing is kept. A link to a video's page on a social site is not held to that length (fetch a section of a long one). At most 4 downloads run per account at once — a fifth answers `429 too_many_downloads`. Returns `{ downloadId }` — not a job. |
| `GET` | `/v1/download-video/progress/:downloadId` | Live progress as **server-sent events** (`{ phase, percent, videoUrl?, error? }` every ~500ms; stream ends on `completed`/`failed`). |
| `POST` | `/v1/video-metadata` | Probe duration/dimensions/title without downloading (`{ url }`). Direct read, not a job. |
| `POST` | `/v1/trim-video` | Trim a video (`{ videoUrl, startTime?/endTime? \| keepFirstSeconds? \| keepLastSeconds? \| trim*Frames/Seconds }`). Leave `endTime` out to cut from `startTime` to the clip's end; an `endTime` you send must be after `startTime`. The clip is measured before the charge, within 90 seconds (its header in at most 30): a clip that cannot be read is a `400 invalid_video_duration`, and a link whose host does not exist or is a private address a `400 media_link_bad_host`; a measure that runs out of time is a `503 probe_timeout`, a host that cannot be looked up at that moment a `503 source_unreachable`, and a clip the server could not read just then a `503 probe_unavailable` (all three: run it again). Full rules and price: [Trim Video](./nodes/processing-video/trim-video.md). → job. |
| `POST` | `/v1/combine-videos` | Join 2 to 100 videos in order (`{ videoUrls (2–100), transition?, transitionDuration?, audioMode?, trimStartFrames?, trimEndFrames?, … }`; more than 100 is a `400 validation_error` before any clip is read). Each clip is measured before the charge, all of them within 90 seconds (a clip's header in at most 30 seconds; a clip with no length in its header is read in full, with no size limit, in what is left): a clip that cannot be read is a `400 invalid_video_duration`, a measure that runs out of time a `503 probe_timeout`, and a clip whose host cannot be looked up at that moment a `503 source_unreachable`, and a clip the server could not read just then a `503 probe_unavailable` (all three: run it again); a clip whose host does not exist, or is a private address, is a `400 media_link_bad_host` naming the clip. A request the server sees closed while it is measured, before the charge, creates no job and charges nothing; one it does not see closed (an MCP call among them) is run and charged as usual. Full rules and price: [Combine Videos](./nodes/processing-video/combine-videos.md). → job. |
| `POST` | `/v1/trim-audio` | Trim/extract audio (`{ videoUrl? \| audioUrl?, startTime?, endTime?, audioFormat?: mp3\|wav\|aac }`) → job. |
| `POST` | `/v1/split-media` | Cut a video and/or an audio file into consecutive parts, local FFmpeg, **22 credits**<!-- credits: split-media --> per run whatever the number of parts (`{ videoUrl?, audioUrl? (at least one; both are each split on their own), chunkDuration: ≥ 1 (seconds, the longest a part may be), minPartDuration?: ≥ 0 (seconds, default 4; above `chunkDuration` is a `400 validation_error`), audioFormat?: mp3\|wav\|aac — aac parts are `.m4a` files }`; `output_data` = `{ videoUrls?: string[], audioUrls?: string[], chunkCount, partDurationsSec?: number[], audioPartDurationsSec?: number[] (only when both were split) }`). Video is cut on whole frames, each part's sound ending at most ~21 ms before its picture; audio-only parts are sample-exact in mp3/wav and on whole AAC frames in aac; sources up to 3 hours, at most 200 parts per input — a source that needs more, is shorter than the minimum, or cannot be cut into parts between the two lengths fails with a message saying so. `{ videoUrl, mode: "shots" }` instead cuts a video into one part per shot at the cuts measured from the file (no part length, a video only — a separate `audioUrl` is a `400 validation_error`; up to 30 minutes and 200 shots; the same price), and `output_data` adds `shotCount` and `shots: [{ index, startSec, endSec, durationSec }]`. Full rules: [Split into Chunks](./nodes/processing-audio/split-media.md). → job. |
| `POST` | `/v1/shot-cuts` | Where every shot of a video starts and ends, measured from the file — local FFmpeg, keyless, **2 credits**<!-- credits: shot-cuts --> flat per run, with or without frames (`{ videoUrl, frames?: boolean }`; videos up to 30 minutes and about 10.7 GiB, MP4/MOV/MKV/WebM). Every decoded frame is scored and each hard cut starts a new shot (dissolves and fades are not cuts). `output_data.json` = `{ shotCount, cutsSec: number[] (ascending, never 0, [] for one shot), durationSec, shots: [{ index, startSec, endSec, durationSec, firstFrameUrl?, lastFrameUrl? }] }` (seconds from the first frame, to the millisecond); with `frames: true` each shot's exact first and last frame are saved as PNG (up to 1,000 shots) and also listed in shot order on `output_data.firstFrames` / `output_data.lastFrames`. A file that is not a readable video, a file over about 10.7 GiB, a video past 30 minutes, or more than 1,000 shots with frames on fails and is refunded. Full reference: [Shot Cuts](./nodes/processing-video/shot-cuts.md). → job. |
| `POST` | `/v1/add-captions` | Burn captions into a video (`{ videoUrl, text? \| captions?[] \| transcript? \| auto_transcribe?, transcribe_provider?: incredibly-fast-whisper\|elevenlabs-stt\|whisper\|nemotron-3-5-transcribe, style?: subtitle\|word-highlight\|karaoke\|tiktok-words\|word-pop\|bouncy, position?, positionY?, fontSize?, color?, backgroundColor?, look?: outline\|clean, fontFamily?, fontWeight?, strokeColor?, strokeWidth?, uppercase?, maxWordsPerLine?, highlightColor?, animate?, wordLevel?, segments?[] }`) → job. Caption-source precedence: `captions[]` > `transcript` > `text` on `subtitle` > auto-transcription. On a top-level `subtitle` (no `segments`) `text` is burned as-is as ONE static block for the whole video — never transcribed over, with or without styling levers; omit it to caption the speech. On a kinetic style `text` is only the fallback (used when transcription returns nothing or `auto_transcribe` is `false`, spread evenly across the video). An unset `look` is `outline` on the kinetic styles and `clean` on `subtitle`. `maxWordsPerLine` (integer 1–20, optional) caps the words on one caption line — or one `tiktok-words` page — **on top of** the frame-width budget, sentence ends and ≥0.5 s pauses (`1`–`2` = the punchy CapCut read, unset = fit the width); it counts words, not caption entries (a phrase-level entry holding more than N words is split into sub-phrases of at most N words; on a `text` subtitle it only sets the line breaks of the one static block); it exists top-level and per `segments[]` entry (a segment inherits the top-level value) and is inert on `word-pop`. `word-highlight`, `karaoke` and `bouncy` show one held line at a time. `highlightColor` and `animate` are kinetic-only (`400` on `subtitle`); every other lever, `maxWordsPerLine` included, also styles a `subtitle`. A kinetic style needs a `transcribe_provider` that returns word timings (`incredibly-fast-whisper`, the default, `elevenlabs-stt` or `nemotron-3-5-transcribe`) — `whisper` is a `400` on `transcribe_provider` there when transcription is the render's only caption source; `subtitle` needs phrase timing only and works with any engine. On `nemotron-3-5-transcribe` a render that transcribes is one charge, the render plus the video's started minutes: the video (an https link to a public host, up to 60 minutes) is measured before anything is held and the run is charged for the length the model decoded ([Add Captions](./nodes/processing-video/add-captions.md#nemotron-35-transcribe)). A bare plain-text `subtitle` is the cheap FFmpeg burn; a kinetic style, any styling lever, timed captions, auto-transcription or `segments` renders via Remotion, bills at the kinetic price and keeps the source frame rate (whole number, 15–60 fps; a variable-frame-rate or very long source renders at 30 fps). Full reference: [Add Captions](./nodes/processing-video/add-captions.md). |
| `POST` | `/v1/silence-detect` | Detect silent spans in an audio or video source, local FFmpeg, **11 credits**<!-- credits: silence-detect -->, keyless (`{ audioUrl (an audio or video file), thresholdDb?: -90–0 (default -35), minSilenceMs?: 1–600000 (default 700), padMs?: 0–60000 (default 120), allRangesMinMs?: 20–600000 }`; `output_data.json` = `{ version, ranges: [{ startMs, endMs }], allRanges?: [{ startMs, endMs }], durationMs }` — `allRanges`, only with `allRangesMinMs`, lists every silence at least that long, unpadded). A file with no sound (a picture-only video) fails and is refunded. → job. |
| `POST` | `/v1/audio-sync` | Measure how far apart the clocks of 2–6 recordings of one conversation are, from their sound, local FFmpeg + correlation, **11 × (sources − 1) credits** (2 → 11<!-- credits: audio-sync:2src -->, 4 → 33<!-- credits: audio-sync:4src -->, 6 → 55<!-- credits: audio-sync:6src -->), keyless (`{ sources: [{ id, url }] (2–6, unique ids, audio or video), reference?: <one of the ids, default the first> }`; a repeated id or a `reference` that is not one of the ids is a `400 validation_error` naming it; `output_data.json` = `{ version, reference, offsets: [{ sourceId, offsetMs, confidence, driftMsPerHour }], notes }` with `referenceMs = sourceMs + offsetMs`; drift is measured and warned in `notes` past 33 ms over the shared stretch, never corrected). Full reference: [Audio Sync](./nodes/processing-audio/audio-sync.md). → job. |
| `POST` | `/v1/speaker-map` | Which camera each speaker is on, from the cameras' own microphones — local FFmpeg, keyless, **11 credits**<!-- credits: speaker-map --> flat per run (`{ sources: [{ id, url, kind?: "video" | "audio" }] (2–6, unique ids; `kind: "audio"` = a sound-only recording, never anyone's camera), transcript (with speaker labels), offsets?: <an /v1/audio-sync result>, masterSourceId?, wideSourceId?, marginDb?: <0–30, default 3> }`; the master and the wide are no one's camera). While a speaker talks, the camera that hears them loudest by at least `marginDb` is theirs, else `""` (shown on the wide shot, or with none on any camera with picture). `400 validation_error` (a repeated id, a master or wide id that is not a source, a wide sent as `kind: "audio"`, a wide that is also the master, fewer than 2 or more than 6 sources, `offsets` that are not an Audio Sync result) and `422 no_speakers` before anything is reserved; `output_data.json` = `{ version, speakerMap, confidence, notes, edl? }` (`edl`: the recordings as one edit, also on `output_data.edl`). Send its `speakerMap` to `/v1/camera-switch` as `speakerMap`. Full reference: [Speaker Map](./nodes/processing-audio/speaker-map.md). → job. |
| `POST` | `/v1/edit-plan` | Plan a transcript-driven edit of a recording, no media output (`{ mode: tighten\|clips\|chapters\|trailer, planTier?: economy\|standard\|premium (default standard), transcript, sources: [{ id?, url, kind?: video\|audio, role?, speakers?, offsetMs? }] (1–6), silence?, instructions?, styleGuide?, count?, targetDurationSec?, targetAspect?, platform? }`; `output_data` = an EDL for `tighten`, `{ version, clips: Edl[] }` for `clips`, `{ version, chapters }` for `chapters`, an EDL for `trailer`). A mode the server does not plan ([Edit Plan modes](#edit-plan-modes)) or does not know answers `400 mode_not_available` before anything is charged; on nodaro.ai, a request with no `mode` answers `422 unknown_mode`. Also refused before anything is charged, on nodaro.ai: no source with a media URL (`422 no_source`), a master source whose length cannot be read (`422 probe_failed`) or that reports none (`422 invalid_duration`), a source over 180 minutes (`422 source_too_long`), and a transcript with no timed words (`400 empty_transcript`). Priced per source-minute × tier — per started minute of the master source, or the 15/30/60/90/120/180-minute step its length rounds up to, as `GET /v1/edit-plan/capabilities` says (`perMinute`) — plus a flat term in `clips` and `trailer` modes: `per_minute(tier) × minutes + (clips or trailer ? clips_flat(tier) : 0)` — full formula and worked examples on [Edit Plan](./nodes/processing-video/edit-plan.md#credit-cost). Runs on nodaro.ai; a self-hosted install relays it once connected and otherwise answers `503 nodaro_connection_required`. Multicam offsets are applied by the caller before this request (the SDK's `editPlan({ offsets })` and MCP `plan_edit` do it for you). → job. |
| `POST` | `/v1/tighten-episode` | [Tighten Episode](./nodes/processing-video/tighten-episode.md): a recording tightened in one run — Transcribe, Silence Detect, Edit Plan in Tighten mode, then the render (Speaker View with framing, Apply EDL without), Add Captions when captions are on and the music bed when one is given, each its own job (`{ mediaUrls: [<recording URL>, …] (one video or audio recording, up to 3 hours, with sound — or up to six of one conversation, see [Several cameras](./nodes/processing-video/tighten-episode.md#several-cameras)), masterAudioUrl?, cameras?, musicUrl?, output?: video\|audio (default video; an audio recording makes an audio episode), framing?: { aspect: "16:9"\|"9:16"\|"1:1"\|"4:5", layout } \| null (default null, no framing), framingSource?: auto\|static\|tracking (absent = static; see [Following faces](./nodes/processing-video/tighten-episode.md#following-faces)), captions? (default true), captionStyle? (default word-highlight), reviewBeforeRender? (default false), planTier?: economy\|standard\|premium (default standard), instructions?, styleGuide?, musicDuckAmount?: 0–100 (default 75), tightness?: light\|standard\|tight (absent = standard; see [Pauses and filler](./nodes/processing-video/tighten-episode.md#pauses-and-filler)), speakerNames?: { <speaker label>: <name> } (up to 80 characters a name, at most 32 speakers; kept by the job and returned, never read by the run) }`; `output_data` = the episode (`videoUrl`, or `audioUrl` for an audio episode), `durationSec` (the cut's length, when the run knows it), `json` = the edit, `transcript`, and `quality` (`proxy` for a review run's preview, `final` otherwise); `speakers` = `[{ label, name?, talkMs }]`, each speaker first heard first, the name `speakerNames` gave them and how long they talk across the recording, in ms (see [The speakers, over the API](./nodes/processing-video/tighten-episode.md#the-speakers-over-the-api)); a run of several recordings or a Master audio adds `cameras`; a failed run keeps what completed and names the step that failed (`failedStep`)). Its steps at their own rates plus a per-run fee of **11 credits**<!-- credits: use-case-fee:tighten-episode -->. An `Idempotency-Key` makes a retry answer the same run (`deduped: true`). Several recordings or a Master audio where Speaker Map is not available to you are refused `403 node_not_available`. On a self-hosted install it needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise, nothing created). → `202 { jobId, executionId }`. |
| `POST` | `/v1/tighten-episode/estimate` | The same body; answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec } }` (plus `estimate: true` when a step is a metered LLM call's estimate) and starts nothing (the credit figures are 0 on an edition without credits). |
| `POST` | `/v1/tighten-episode/continue` | `{ jobId, mode, editedEdl? }`: `"mode": "from-failed"` runs what a failed Tighten Episode run did not complete, as a new job (finished steps are kept and not charged again; the fee is held again, the failed run's was refunded); `"mode": "render-final"` renders a review run's final, with your edit of the plan (`editedEdl`, optional) and no fee. Refusals: the [continuation codes](#continuing-a-run); a Render final of a run that was not a preview is `409 render_final_not_preview`, of an edit already rendered `409 render_final_already_rendered`. |
| `POST` | `/v1/episode-chapters` | [Chapters](./nodes/processing-video/episode-chapters.md): a recording's chapters in one run — Transcribe, then Edit Plan in Chapters mode, each its own job; nothing is rendered (`{ mediaUrls: [<recording URL>] (one, up to 3 hours, with sound), planTier?: economy\|standard\|premium (default economy), instructions?, styleGuide? }`; `output_data.text` = the show notes, one `M:SS Title` line per chapter (once a chapter starts at 1:00:00 or later, every line is `H:MM:SS`; the first at 0:00, the times strictly increasing — two chapters in the same second keep the first), `output_data.json` = `[{ startMs, title }]`, the same rows; the first starts at 0). A run that finds no chapters fails and its fee is refunded. Its steps at their own rates plus a per-run fee of **11 credits**<!-- credits: use-case-fee:episode-chapters -->. An `Idempotency-Key` makes a retry answer the same run (`deduped: true`). On a self-hosted install it needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise, nothing created). → `202 { jobId, executionId }`. |
| `POST` | `/v1/episode-chapters/estimate` | The same body; answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec } }` (plus `estimate: true` when a step is a metered LLM call's estimate) and starts nothing (the credit figures are 0 on an edition without credits). |
| `POST` | `/v1/episode-chapters/continue` | `{ jobId, "mode": "from-failed" }`: run what a failed Chapters run did not complete, as a new job (finished steps are kept and not charged again; the fee is held again, the failed run's was refunded). Refusals: the [continuation codes](#continuing-a-run); `"mode": "render-final"` is refused `409 render_final_not_preview` (nothing renders). |
| `POST` | `/v1/episode-trailer` | [Trailer](./nodes/processing-video/episode-trailer.md): a 20–40 second trailer of a recording in each chosen social format, in one run — Transcribe, Edit Plan in Trailer mode, Apply EDL, Combine Videos when an intro card is given, and one Social Media Format per format (padded, never cropped), each its own job (`{ mediaUrls: [<recording URL>, …] (one video recording, up to 3 hours, with sound — or up to six of one conversation, see [Several cameras](./nodes/processing-video/episode-trailer.md#several-cameras); an audio-only run is refused `400 media_needs_video`), masterAudioUrl?, cameras?, introCardUrl? (a video, 15 s at most: `400 intro_card_unreadable` / `intro_card_too_long`), formats?: ("9:16"\|"1:1"\|"4:5"\|"16:9")[] (at least one; default 9:16, 1:1, 4:5; an empty list is `400 validation_error`), reviewBeforeRender?, planTier?: economy\|standard\|premium (default standard), instructions?, styleGuide? }`; `output_data.formats` = `[{ format, url }]` in format order, `output_data.videoUrl` = the trailer of the first chosen format that rendered, `formats[0]` (on a review run, the preview, with `formats: []`), `output_data.failedFormats` = the formats that could not be rendered (the run completes with the others and keeps its fee; with none rendered it fails and its fee is refunded), `output_data.json` = the trailer's EDL, and on a run of several recordings or a Master audio `output_data.cameras` = who was put on which camera (none when one camera and a Master audio are already in sync)). Its steps at their own rates plus a per-run fee of **11 credits**<!-- credits: use-case-fee:episode-trailer -->. An `Idempotency-Key` makes a retry answer the same run (`deduped: true`). A Trailer fed by a List in a workflow is refused (`use_case_list_driven`). On a self-hosted install it needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise, nothing created). → `202 { jobId, executionId }`. |
| `POST` | `/v1/episode-trailer/estimate` | The same body; answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec } }` (plus `estimate: true` when a step is a metered LLM call's estimate) and starts nothing (the credit figures are 0 on an edition without credits). |
| `POST` | `/v1/episode-trailer/continue` | `{ jobId, mode, editedEdl? }`: `"mode": "from-failed"` runs what a failed Trailer run did not complete, as a new job (finished steps are kept and not charged again; the fee is held again, the failed run's was refunded); `"mode": "render-final"` renders a review run's final — the trailer at Final with the reviewer's `editedEdl` (optional), the intro card and every format, with no fee. Refusals: the [continuation codes](#continuing-a-run); a Render final of a run that was not a preview is `409 render_final_not_preview`, of an edit already rendered `409 render_final_already_rendered`. |
| `POST` | `/v1/clip-pack` | [Clip Pack](./nodes/processing-video/clip-pack.md): a recording cut into a pack of short clips in one run — Transcribe, Edit Plan in Clips mode, then once per clip a render (Speaker View with framing, Apply EDL without) and Add Captions when captions are on, each its own job (`{ mediaUrls: [<recording URL>, …] (one video or audio recording, up to 3 hours, with sound — or up to six of one conversation, see [Several cameras](./nodes/processing-video/clip-pack.md#several-cameras)), masterAudioUrl?, cameras?, count?: 1–50 (default 8), targetDurationSec?: 5–180 (default 60), framing?: { aspect: "16:9"\|"9:16"\|"1:1"\|"4:5", layout? (default stacked), switchType?, emphasisStyle? } \| null (default 9:16, stacked, pan, scale; `null` = the recording's shape), framingSource?: auto\|static\|tracking (absent = static; see [Following faces](./nodes/processing-video/clip-pack.md#following-faces)), captions? (default true), captionStyle? (default karaoke), reviewBeforeRender?, planTier?: economy\|standard\|premium (default standard), instructions?, styleGuide? }`; an audio recording makes audio clips, with no framing or captions; `output_data.clips` = `[{ url, title?, hook?, clipKey, thumbnailUrl?, captionsFailed?, sourceStartMs?, sourceEndMs?, sourceSpans? }]` in the plan's order (`sourceStartMs`/`sourceEndMs`: where the clip starts and ends in the recording, in ms; `sourceSpans`: `[{ inMs, outMs }]`, the stretches it is cut from, when there are two or more — see [The run's result over the API](./nodes/processing-video/clip-pack.md#the-runs-result-over-the-api)), `output_data.videoUrl` = the first clip (`audioUrl` for audio clips), `output_data.failedClips` = how many clips could not be rendered (the run completes with the others and keeps its fee; a clip that failed is not charged; with none rendered it fails and its fee is refunded), `output_data.failedClipList` = `[{ clipKey, title?, hook?, sourceStartMs?, sourceEndMs?, sourceSpans? }]`, those clips by name in the plan's order, `output_data.failedCaptions` = how many clips came uncaptioned (those captions are not charged), `output_data.json` = the plan's clip set). Its steps at their own rates plus a per-run fee of **11 credits**<!-- credits: use-case-fee:clip-pack -->. An `Idempotency-Key` makes a retry answer the same run (`deduped: true`). Refused before anything is created or charged: a recording that cannot be read (`400 media_unreadable`), has no sound (`400 media_has_no_audio`) or runs over 3 hours (`400 media_too_long`), and on several recordings or a Master audio `400 too_many_recordings`, `recordings_two_audio_only`, `wide_camera_out_of_range`, `invalid_cameras` and `master_audio_unreadable` (see [Clip Pack](./nodes/processing-video/clip-pack.md#several-cameras)). A Clip Pack fed by a List in a workflow is refused (`use_case_list_driven`). On a self-hosted install it needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise, nothing created). → `202 { jobId, executionId }`. |
| `POST` | `/v1/clip-pack/estimate` | The same body; answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec } }` (plus `estimate: true` when a step is a metered LLM call's estimate) and starts nothing (the credit figures are 0 on an edition without credits). |
| `POST` | `/v1/clip-pack/continue` | `{ jobId, mode, editedEdl? }`: `"mode": "from-failed"` runs what a failed Clip Pack run did not complete, as a new job (finished steps are kept and not charged again — a run that stopped before its captions captions the clips it already rendered; the fee is held again, the failed run's was refunded); `"mode": "render-final"` renders a review run's final — the clips the reviewer's `editedEdl` (optional: `{ v: 1, kind: "clips", basis, clips: [{ keep, hook? }] }`) keeps, at Final, each captioned, with no fee. Refusals: the [continuation codes](#continuing-a-run); a review that drops every clip is `409 use_case_nothing_kept`, a Render final of a run that was not a preview `409 render_final_not_preview`, of an edit already rendered `409 render_final_already_rendered`. |
| `POST` | `/v1/speaker-layout` | [Speaker Layout](./nodes/processing-video/speaker-layout.md): a whole recording framed by speaker, the same length, nothing cut, in one run — Transcribe, then Speaker View over the whole recording (Speaker Frames when following faces; Audio Sync, Speaker Map and Camera Switch on several recordings), each its own job (`{ mediaUrls: [<recording URL>, …] (one video recording, up to 3 hours, or up to six of one conversation, at most five of them cameras: a sixth place is the sound, a Master audio or one sound-only recording), masterAudioUrl?, cameras?, targetAspect?: "16:9"\|"9:16"\|"1:1"\|"4:5" (default 9:16), layout? (default stacked), switchType? (default cut), emphasisStyle? (default scale), framingSource?: "auto"\|"static"\|"tracking" (default auto), reviewBeforeRender?, speakerNames?: { <speaker label>: <name> } (as on Tighten Episode) }`; `output_data.videoUrl` = the framed video, `durationSec` its length, `json` = the edit Speaker View drew, `transcript`, `quality`, `speakers` = `[{ label, name?, talkMs }]` (see [The speakers, over the API](./nodes/processing-video/speaker-layout.md#the-speakers-over-the-api)), and `cameras` on several recordings). Its steps at their own rates plus a per-run fee of **11 credits**<!-- credits: use-case-fee:speaker-layout -->. Refused before anything is created: a run with no picture `400 media_needs_video`, one recording already as narrow as `targetAspect` `400 media_shape`, a recording that cannot be read `400 media_unreadable`, an unknown `switchType` or `emphasisStyle` `400 validation_error`, several recordings or a Master audio where Speaker Map is not available to you `403 node_not_available`, `framingSource: "tracking"` where Speaker Frames is not available to you `403 node_not_available`, and — on one recording, whose size is read before the run starts — too many such runs started in a minute `429 rate_limit_exceeded`. An `Idempotency-Key` makes a retry answer the same run (`deduped: true`). A review-on Speaker Layout fed by a List in a workflow is refused (`use_case_review_list_driven`). On a self-hosted install it needs a nodaro.ai connection (`503 nodaro_connection_required` otherwise, nothing created). → `202 { jobId, executionId }`. |
| `POST` | `/v1/speaker-layout/estimate` | The same body; answers `{ data: { totalCredits, stepsCredits, feeCredits, durationSec } }` (plus `estimate: true` when a step is a metered LLM call's estimate) and starts nothing (the credit figures are 0 on an edition without credits). It never downloads the recording. |
| `POST` | `/v1/speaker-layout/continue` | `{ jobId, mode }`: `"mode": "from-failed"` runs what a failed Speaker Layout run did not complete, as a new job (finished steps are kept and not charged again; the fee is held again, the failed run's was refunded); `"mode": "render-final"` renders a review run's final — the render alone, at Final, with no fee. It takes no `editedEdl`: one sent is refused `400 use_case_no_plan`. Refusals: the [continuation codes](#continuing-a-run); a Render final of a run that was not a preview `409 render_final_not_preview`, a second Render final of the same preview `409 render_final_already_rendered`. |
| `POST` | `/v1/podcast-pack` | Several podcast tools on one recording for one price: **22 credits**<!-- credits: podcast-pack:per-15s --> per started 15 seconds of the recording, every tool chosen included (an 8:32 recording is 35 units: **770 credits**<!-- credits: podcast-pack:per-15s:35u -->, whichever tools) (`{ mediaUrls (1–6 recordings), masterAudioUrl?, cameras?, speakerNames?, tools: { "tighten-episode"?, "episode-chapters"?, "episode-trailer"?, "clip-pack"?, "speaker-layout"? } }`: at least one tool, each with its own settings as its own route takes them, without the recording; `speakerNames` reaches the tools that take it). Every chosen tool's own refusals come first, before anything is charged (the error names its `tool`), then the recording's length (`422 media_unreadable` when it cannot be read). Each tool then runs as its own run, followed by its own job, with no fee and nothing charged for its steps; the tools share one transcription of the recording. Answers `202 { jobId, tools: [{ tool, jobId, executionId }], notStarted?, durationSec, units }`: `jobId` is the pack's own job, completed once its tools started, and the pack keeps its charge from the moment its first tool starts; the pack's own job cannot be cancelled (`POST /v1/jobs/:id/cancel` answers it as in flight, and "cancel all" leaves it), while each tool's job can. A tool that fails is continued free from where it failed (its `/continue` route, `"mode": "from-failed"`) until it succeeds, and its Render final is free too; a later pack, or a tool run on its own, is charged anew. Only a pack none of whose tools could start is refunded (`409`, with the first tool's error). With an `Idempotency-Key` header a retry answers the same pack (`deduped: true`). |
| `POST` | `/v1/podcast-pack/estimate` | The same body; answers `{ data: { tools, durationSec, units, credits } }` after the same refusals, and starts or charges nothing (`credits` is 0 on an edition without credits). |
| `POST` | `/v1/podcast-pack/:id/start` | `{ tool }`: start, free, a tool the pack `:id` paid for that did not start (one listed in its `notStarted`), on the recording and settings the pack kept; answers `202 { jobId, executionId, tool }`, the tool's run to follow. Once per tool: a tool that already has a run in its pack is refused (`409`; a failed run is continued free from its own `/continue` route). Refused while the pack is still starting its tools (`409 pack_starting`) and for a pack held for review (`409 pack_under_review`), which stops everything under it: its tools are stopped, and continuing one is refused too. |
| `POST` | `/v1/use-case-fee` | A use-case node's per-run fee, charged on its own, for a client that runs the node's planning itself and builds the result in its own editor (`{ type (a use-case node type: clip-pack, episode-trailer, episode-chapters, tighten-episode, speaker-layout, …), workflowId? }`). It is the node's own fee at the price a canvas run of the node is charged, for example **11 credits**<!-- credits: use-case-fee:clip-pack --> for Clip Pack, settled at once on a job of its own. Call it once the result is made, so a run that made nothing is never charged it. Refused before anything is held: a type that is not a use-case node `400 validation_error`, a node this deployment does not offer `403 node_not_available`, not enough credits `402 insufficient_credits`. Cloud only. → `200 { jobId }`. |
| `POST` | `/v1/camera-switch` | Put each cut of an edit on the camera of whoever is speaking — the sound never changes (`{ edl, transcript (with speaker labels), speakerMap?, speakerNames?, minShotMs?, leadMs?, lagMs?, maxShotMs?, wideEvery?, layoutHints? }`; `lagMs` (whole ms, 0–5000, default 0) delays each cut, the counterpart of `leadMs`; `output_data.json` = the switched EDL for `/v1/apply-edl`, `output_data.transcript` = the transcript with `speakerNames` applied). **11 credits**<!-- credits: camera-switch --> flat per run. Refused before anything is created: `400 invalid_edl` when `edl` is not one master-clock edit (a clip set, a chapters plan), `422 no_speakers` when the transcript has no speaker labels. Runs on nodaro.ai; a self-hosted install relays it once connected and otherwise answers `503 nodaro_connection_required`. Full reference: [Camera Switch](./nodes/processing-video/camera-switch.md). → job. |
| `POST` | `/v1/speaker-view` | Render an edit with the speakers laid out on screen, from the original cameras with the master audio (`{ edl | videoUrl, transcript?, quality?: final\|proxy, targetAspect?: 16:9\|9:16\|1:1\|4:5, layout?, switch?: { type, durationMs? }, emphasis?: { style, durationMs? }, accentColor?: "#RRGGBB", speakerRegions?: [{ source, speaker, region }], tracks?, motion?: static\|glide, clipKey?, planBasis?, renderBasis? }` — `tracks` is Speaker Frames' output descriptor, never the boxes, its labels overriding the stored file's by track id; a camera the render follows (a slot without its own crop in the EDL) whose file or offset changed since Speaker Frames ran, or tracks no Speaker Frames run of the account made, are refused `400 invalid_tracks` before anything is created — a check made by the editor's Run, by a workflow run and by the route itself, on nodaro.ai and on a self-hosted install alike (a self-hosted install makes it against its own Speaker Frames run before it relays the render, and nodaro.ai leaves the relayed render to it); `output_data` = `videoUrl` + `thumbnailUrl`, `json` = the edit as rendered, `transcript` = the wired transcript remapped through it, absent when none was wired). With no `switch` the speakers are cut, and with no `emphasis` none is drawn (the editor writes its own defaults onto a node on the canvas once it reads its edit). `accentColor` is the Border emphasis's colour; `clipKey` (`<first inMs>-<last outMs>`), `planBasis` and `renderBasis` (16 lowercase hex digits each) are stamps returned on the result as sent, as on Apply EDL. Send exactly one of `edl` and `videoUrl` (a public http(s) link to a video, cut whole at the speakers' turns, `targetAspect` defaulting to 9:16): with `videoUrl` the `transcript` is required and must name its speakers, the server measures the picture's real length once and builds the one-clip edit itself, and a clip whose length cannot be measured (`422 video_unreadable`), a file over 500 MB (`422 video_too_large`), both or neither input (`400 invalid_input`), a missing transcript (`400 transcript_required`, `422 no_speakers`) or a video already as narrow as the target aspect (`400 source_not_wider`) is refused before anything is created. Priced per minute of output in two tiers by how many speakers are on screen at once (see the [Speaker View node page](./nodes/processing-video/speaker-view.md#credit-cost)): reserved on the edit as given, charged on the rendered cut's own minutes. Runs on nodaro.ai; a self-hosted install relays it once connected (otherwise `503 nodaro_connection_required`), and first refuses `422 source_too_large`, naming the source and its size, when a source stored on the install is over the 500 MB a relay can send — use a public URL for a large camera file. A `quality: proxy` render is private. → job. |
| `POST` | `/v1/speaker-frames` | Find where each speaker's face is, per camera (`{ edl?, videoUrl?, transcript?, excludeSourceIds? }` — exactly one of `edl` (one EDL, a clip pack run once over the union of its clips, or a clip set) and `videoUrl`; `output_data.json` = the stored face-track file's descriptor: `url`, `sha256`, `bytes` and per-camera track summaries). Priced per started block of 1,000 sampled frames (at least one block), reserved from the frames the server counts itself — the edit's kept spans on the ticked cameras, or the video's measured length — and charged on the frames the run sampled. Runs on nodaro.ai; a self-hosted install relays it once connected (otherwise, or when nodaro.ai rejects the install's connection, `503 nodaro_connection_required`), sending only detection copies it builds itself of the cameras it samples — never an original: every other source of the edit (the master audio, an unticked camera) goes as a placeholder URL nodaro.ai never reads — and answers `503 speaker_frames_relay_unavailable` while nodaro.ai does not take runs from a connected install. → job. |
| `GET` | `/v1/speaker-frames/capabilities` | `{ relay, source }`: whether this server runs a Speaker Frames job relayed from a connected self-host (a self-host asks nodaro.ai's copy). `source`: `server`, `nodaro.ai`, `nodaro.ai-unreachable`, `nodaro.ai-rejected` (the install's connection was rejected) or `not-connected`. |
| `POST` | `/v1/apply-edl` | Render an edit decision list into one video or audio file, local FFmpeg, keyless (`{ edl, sources?: [url] (positional overrides of edl.sources[i].url), transcript?, output?: video\|audio, quality?: final\|proxy, crossfadeMs?: 0–5000, clipKey?: "<first inMs>-<last outMs>", planBasis?: <16 lowercase hex digits> }`; `output_data` = `videoUrl` + `thumbnailUrl` or `audioUrl`, `quality`, `clipKey` and `planBasis` when sent, `renderBasis` (the render's own settings and sources, stamped by the server), and `json` = the transcript remapped through the cut when one was sent). Priced per minute of rendered output: **11 credits**<!-- credits-rate: apply-edl --> **× ceil(output_seconds ÷ 60)** at `final`, **1.1 credit**<!-- credits-rate: apply-edl:proxy --> **× ceil(output_seconds ÷ 60)** for a `proxy` Preview, the run's total rounded up to a whole credit (minimum one minute; a Preview is always private). An EDL the renderer cannot render, or one over 180 minutes of output, is a `400 invalid_edl` naming the segment and rule before any credits are reserved. Full reference: [Apply EDL](./nodes/processing-video/apply-edl.md). → job. |
| `POST` | `/v1/replace-audio` | **Nodaro Cloud only.** Keep a video's speech and replace its music, or replace all its sound, as one job (`{ videoUrl, musicUrl? \| musicPrompt?, mode?, musicVolume?, speechVolume?, duckAmount?, sessionId?, origin? }`, plus an optional `Idempotency-Key` header: a retry with the same key answers the job it already started). Exactly one music source: `musicUrl` (an audio, or a video whose sound is used) or `musicPrompt` (an instrumental track as long as the video is made from it, up to 1,000 characters). `mode` `"keep-speech"` (default) or `"replace-all"`; `musicVolume` / `speechVolume` 0–200 (defaults 80 / 100); `duckAmount` 0–100 (default 70: how far the music dips under the speech). Refused before anything is held: a body naming no music source or two (`400 validation_error`), a video over 10 minutes (6 with `musicPrompt`) or a file over 500 MB (`413`), a file that cannot be read, a video with no picture or a music with no sound (`422`). One price per run: **165 credits**<!-- credits: replace-audio --> to keep the speech (**198 credits**<!-- credits: replace-audio:prompt --> with `musicPrompt`), **55 credits**<!-- credits: replace-audio:replace-all --> to replace all the sound (**88 credits**<!-- credits: replace-audio:replace-all:prompt --> with `musicPrompt`); a keep-speech run on a video with no sound runs and is charged as replace-all, and a failed run is refunded whole. → `202 { jobId }`; output `{ videoUrl, thumbnailUrl, width, height, duration, audioUrl, speechUrl?, musicUrl, speechKept, runSteps }` — `audioUrl` the final mix, `speechUrl` the separated speech (keep-speech only), `musicUrl` the new music, `runSteps` the steps the job ran (`[{ step, ms }]`). A server that does not run Nodaro Cloud answers `404`. Full reference: [Replace Audio](./nodes/processing-video/replace-audio.md). |
| `POST` | `/v1/still-to-video` | One still image + one audio track → MP4, local FFmpeg, **0 credits** (`{ imageUrl, audioUrl, motion?, intensity?, resolution?, aspectRatio?, fps?, fit?, padColor? }`; output duration = the audio's duration, no duration field) → job. |
| `POST` | `/v1/slideshow` | 2–100 images + one optional audio track → MP4 slideshow, local FFmpeg, **0 credits** (`{ imageUrls[], audioUrl?, imageDurations?[] (null=auto), perImageDuration?, transition?, transitionDuration?, motion?, intensity?, resolution?, aspectRatio?, fps?, fit?, padColor? }`; with audio the duration IS the audio's — pinned-row mismatches scale proportionally, disclosed in output) → job. |
| `POST` | `/v1/video-overlay` | 1–20 timed image or video layers over a video, local FFmpeg (`{ videoUrl, layers[]: { imageUrl \| videoUrl (exactly one), sound?: { volume: 0–1 } (a video layer only), start, end?, preset?: card\|corner-badge\|full-frame, corner?, anchor?, x?, y?, width?, height?, fit?: contain\|cover, opacity?, animate?, zIndex? }, outputAspect?: 16:9\|9:16\|1:1\|4:5, baseFit?: cover\|contain, backgroundColor?, baseBox?: { anchor, width, x?, y?, height?, fit? }, layout?: video-bottom\|video-top\|stack-whole\|stack-filled\|pip }`; an explicit box field overrides the preset, neither = a corner badge (bottom-right, or the `corner` it names); `end` omitted = to the end of the video; `animate` defaults on for an image, off for a video). At most 2 video layers; a video layer plays from its first frame at `start` and holds its last frame until its window ends, and is silent unless it has `sound` (mixed with the base's audio under a limiter, as AAC) — with no sound on, the base audio is untouched. `baseBox` places the base (needs `outputAspect`; the uncovered canvas shows `backgroundColor`); `layout` places the base, the first video layer or both — every layout but `pip` needs `outputAspect`, the stacks and `pip` need a video layer, and a stack takes no `baseBox` (400 `validation_error` otherwise). Price: an image-only run is **22 credits**<!-- credits: video-overlay -->; a run with a video layer is **11 credits**<!-- credits-rate: video-overlay:video --> **per started 5 s of the base**, whose length is measured first — over 60 s → 400 `video_overlay_too_long`, unreadable → 400 `invalid_media_duration`, every layer (or a stack's first video layer) starting after its end → 400 `video_overlay_starts_after_end`, before any charge; an image-only run whose layers all start after the end fails at the render and is refunded. 30 requests / minute per user → job; output `{ videoUrl, thumbnailUrl, width, height, durationSec, warnings[] }`. Full reference: [Video Overlay](./nodes/processing-video/video-overlay.md). |
| `POST` | `/v1/video-depth` | Turn a video into a depth video — near is bright, far is dark (`{ videoUrl, provider?: video-depth-anything\|depth-anything-frames, modelSize?: small\|base\|large, colormap?: grayscale\|turbo\|inferno\|magma\|viridis, resolution?: auto\|360p\|480p\|720p\|1080p, sideBySide? }`; `provider` defaults to `video-depth-anything` and `modelSize` to `large`). `video-depth-anything` honours every lever; `depth-anything-frames` (per frame, may flicker) honours `modelSize` and `colormap` `grayscale` or `inferno` only. A lever the provider does not take is ignored and a colormap it cannot render becomes `grayscale`, so switching providers never fails a request — but every value sent must still be valid (an unknown provider, model size, colormap or resolution is a `400 validation_error`). The clip is measured before anything is created and priced per whole second of its length: `400 video_too_long` over the provider's limit (2,400 frames and at most 300 s for `video-depth-anything`, a clip with no frame rate counted at 30 fps; 80 s for `depth-anything-frames`), `400 video_unreadable` when the clip cannot be read, `400 validation_error` on a malformed body, `403 model_not_available` when this deployment has turned the provider off (an omitted `provider` is checked as the default) — nothing is reserved on any of them. → `{ jobId }`; output `{ videoUrl, thumbnailUrl }`. Full reference: [Video Depth](./nodes/processing-video/video-depth.md). |
| `POST` | `/v1/generate-mask` | Text-prompted image segmentation (Grounded SAM) → a black-and-white mask image, white = the subject (`{ imageUrl, prompt (1–500 chars, e.g. "the person"), threshold?: 0–1 (default 0.3; lower selects more) }`; a malformed body is a `400 validation_error`). → `{ jobId }`; output `{ maskUrl, imageUrl }` — `maskUrl` is the mask PNG, `imageUrl` the source image passed through unchanged. Price: `GET /v1/credits/model-cost?model=generate-mask`. Full reference: [Generate Mask](./nodes/ai-image/generate-mask.md). |
| `POST` | `/v1/split-into-layers` | One image → a base picture and separate layers, each element on its own transparent PNG (`{ imageUrl, maxLayers?, size?, prompt?, sessionId?, origin? }`, plus an optional `Idempotency-Key` header: a retry with the same key answers `{ jobId, deduped: true }` for the job it already started — unless the first request was answered `500 internal_error` because its job could not be queued: that job is failed and refunded at once, and the retry starts a new run (in the rare case that the failure cannot be confirmed, either it did not land, and a retry with the same key is answered with that job — if that job then fails, send the request again with a new key — or it landed with only its answer lost, and the key was freed with it, so a retry with the same key starts a new run); `sessionId` files the job in one of your sessions and `origin` tags it with your app's slug, as on every job-creating route; `imageUrl` an http(s) URL; `maxLayers` 1–99, default 9 — more elements than that merge into fewer layers, none is dropped; `size` `"1K"\|"1.5K"\|"2K"\|"auto"`, default `"1K"` — each image's pixel budget, about one megapixel at 1K, while `"auto"` keeps the picture's own size, between 1K and 2K; `prompt` up to 2,000 characters — what to separate, optionally with `<bbox>x1 y1 x2 y2</bbox>` marks (0–1000); left empty, the main elements are found automatically. A malformed body is a `400 validation_error` before any credits are held). → `{ jobId }`; output `{ imageUrl, layers, layerData, layerCount, layersNotSaved, libraryImages }`: `imageUrl` is the base picture (an opaque PNG), `layers` each layer's file, bottom to top, and `layerData` one `{ name?, description?, zIndex, width?, height?, box?, boxNormalized?, url, baseUrl }` per layer in the same order, `baseUrl` naming the base picture the layer was cut from (the job's own `imageUrl`). `zIndex` is the stacking order (1 sits on the base, higher is drawn above); `box` (`{ x1, y1, x2, y2 }`, top-left and bottom-right) is where the layer sits on the base, in the BASE's pixels, and `boxNormalized` the same box on a 0–1000 scale of the base's width and height; `width` / `height` are the layer FILE's own pixels — a layer is cropped to its element at about the size's pixel budget, so scale it to its `box` to put it back in place. A run holds the price of the most images it may return (`maxLayers` + 1, the base included) at its size and is charged only for the images it returns (1K and 1.5K are priced alike, 2K and auto alike): the default run holds **104 credits**<!-- credits: split-into-layers:1k:10 -->, 3 layers returned at 1K are **44 credits**<!-- credits: split-into-layers:1k:4 --> (**74 credits**<!-- credits: split-into-layers:2k:4 --> at 2K or auto), and `maxLayers: 5` at 1K holds **64 credits**<!-- credits: split-into-layers:1k:6 -->. A run that finds no element completes with the base only (`layers` empty) at the one-image price. A layer that cannot be saved after a few tries is left out and counted in `layersNotSaved`, and the run is charged only for the images saved; a run whose base picture cannot be saved fails and is refunded. `POST /v1/quote` with `{ "type": "split-into-layers", "params": <this body> }` states a run's hold before it starts ([Run quotes](#run-quotes)). Full reference: [Split into Layers](./nodes/ai-image/split-into-layers.md). |
| `POST` | `/v1/long-image` | One very tall picture from a prompt: a webpage design or a product detail page (`{ mode?, prompt, resolution?, length?, productImageUrls?, styleImageUrl?, subjectImageUrl?, sessionId?, origin? }`, plus an optional `Idempotency-Key` header: a retry with the same key answers `{ jobId, deduped: true }` for the job it already started). `mode` `"webpage"` (default) or `"ecommerce"`; `prompt` 1–20,000 characters; `resolution` `"1K"\|"2K"`, default `"2K"`. A product page (`ecommerce`) takes `productImageUrls`, one to three http(s) links (the first is `@image_1` in the prompt; an entry may be `null` to keep the numbering of the ones after it), and `length` `"short"\|"medium"\|"long"`, default `"medium"`; a webpage design takes an optional `styleImageUrl` (`@style`) and `subjectImageUrl` (`@subject`). Any other `@` before a letter, digit or `_` is sent as the full-width `＠`, which the model does not read as a picture's name. A body that mixes the two modes' fields, has an empty prompt, or is a product page with no product picture is a `400 validation_error` before any credits are held. → `{ jobId }`; output `{ imageUrl, imageMimeType }`: the picture, stored as what it is (PNG or JPEG; one over the stored-image size limit is re-encoded to fit it). A run is charged the price of its mode, length, size and the pictures it sends: a webpage design at 2K with no picture is **296 credits**<!-- credits: long-image:webpage:2K -->, a medium product page at 2K with one product picture **274 credits**<!-- credits: long-image:ecommerce:medium:2K:1ref -->; a run that fails is refunded. `POST /v1/quote` with `{ "type": "long-image", "params": <this body> }` states a run's price before it starts ([Run quotes](#run-quotes)). Full reference: [Long Image](./nodes/ai-image/long-image.md). |
| `POST` | `/v1/video-mask` | Text-prompted video segmentation (SAM 3.1 / SAM 3) → a black-and-white mask video, white = the subject (`{ videoUrl, prompt (≤500 chars; commas track several subjects), threshold?: 0.05–0.95 (default 0.5), provider?: "sam-3.1" (default) \| "sam-3" (about half the price), holdLastMask?: boolean (default false — frames where the subject is lost, under 0.002 % of the picture, repeat the most recent non-empty mask; frames before the first detection stay empty; the output then carries `heldFrames`), minSubjectHeightPct?: 0–100 (default 0 = off — drops every connected region shorter than that % of the frame height, before holdLastMask; the output then carries `droppedRegions`), maxSubjectHeightPct?: 0–100 (default 0 = off — the mirror: drops regions taller than that %; with both set a region is kept when min ≤ height ≤ max, and min > max is a 400 `validation_error`), zone?: { leftPct?, rightPct?, topPct?, bottomPct? } \| null (each 0–49 % of the frame cut off that side, a side left out is 0; default null = off — keeps only the regions whose bounding-box centre is inside the rectangle left, after the size cuts and before holdLastMask), perShot?: boolean (default false — the clip's scene cuts are found first and each shot is segmented on its own: the subject is detected again after every cut, holdLastMask never crosses a cut, each shot's mask is fitted to that shot's exact frame count; on a clip with no cut it is one shot: the same mask, fitted to the clip's exact frame count), redetectEverySec?: 0 \| 1–10 (default 0 = off — the subject is also detected again every that many seconds: the clip, or each shot with perShot, is sent to the model in pieces of at most that length, a last piece under 8 frames joining the one before; holdLastMask holds across these boundaries; slower — one more request per piece — at the same price; a value between 0 and 1 or above 10 is a 400) }`). Clips up to 5 minutes at 30 fps (a faster clip counts proportionally longer; over 60 s is segmented in chunks); a clip that can't be read or is over the limit is refused with 400 `invalid_video_duration` / `video_duration_exceeds_limit` before anything is charged. Priced by length: `sam-3.1-video:<n>s` / `sam-3-video:<n>s` for n = 5, 10, 15, 30, 60, 90, 120, 180, 240, 300 (SAM 3.1: 55<!-- credits: sam-3.1-video:5s --> … 3108 credits<!-- credits: sam-3.1-video:300s -->; SAM 3: 28<!-- credits: sam-3-video:5s --> … 1555<!-- credits: sam-3-video:300s -->) → job; output `{ videoUrl, thumbnailUrl, width, height, frames, chunks, shots, coverage, kept, recipe }` (`shots` is 1 unless perShot found cuts; `recipe` is the version of the masking algorithm that made it (`VIDEO_MASK_RECIPE` in `@nodaro/shared/media`), which changes whenever the same clip and settings would give a different mask; `kept` is false only when the size / zone filters left nothing on any frame — read it rather than `coverage`, which is rounded to 4 decimals). Full reference: [Video Mask](./nodes/ai-video/video-mask.md). |
| `POST` | `/v1/mask-composite` | A foreground video over a background video through a mask video (white = foreground), local FFmpeg, keyless, **11 credits**<!-- credits-rate: mask-composite --> **per started 5 s of the result** (the video it follows measured first; over 300 s → 400 `video_duration_exceeds_limit`) (`{ foregroundUrl?, backgroundUrl, maskUrl, invertMask?, feather?: 0–20, grow?: -10–10, opacity?: 0–1 (default 1; inside the mask, opacity × fill + (1 − opacity) × background), fill?: video\|pixelate\|blur\|solid (default video; solid = one flat mid grey, #808080), pixelSizePct?: 0.2–10 (default 1.25; block = max(2, round(width × pct ÷ 100)) px), blurStrengthPct?: 0.1–20 (default 2; gaussian sigma = width × pct ÷ 100 px, at most 1024), backgroundFit?: cover\|contain\|stretch, audioSource?: foreground\|background\|mix\|none }`; the result follows the foreground's size, rate and length — the background loops, the mask holds its last frame. `foregroundUrl` is required for `fill: "video"` (400 `validation_error` without it); `pixelate` / `blur` fill the mask with the background itself and `solid` with grey; the three take no foreground (one sent is ignored), follow and are priced on the background, and the result always carries the background's sound (`audioSource` is ignored)) → job; output `{ videoUrl, thumbnailUrl, width, height, durationSec }`. Full reference: [Mask Composite](./nodes/processing-video/mask-composite.md). |
| `POST` | `/v1/site-capture` | A web page captured at phone width: full page + up to 8 section stills and a section map, **11 credits**<!-- credits: site-capture --> (`{ url, maxStills?: 3–8 }`). Always answers `{ jobId, status: "pending" }` at once; poll `GET /v1/jobs/:id`. Blocked, empty, unreachable or failed captures are refunded; a site that answers 403 or 429, or shows only a bot challenge, counts as blocked. Each still is shot with its section scrolled into view, so sections that appear as you scroll are captured too. A still that renders as one flat colour, or as mostly one empty band, is shot once more and then skipped: the next section takes its place (`still_blank_skipped:<section order>` in `warnings`). A section whose heading still does not show once it is on screen (a carousel slide that is not showing, for one) is skipped (`still_hidden_skipped:<section order>`), and the stills stop after about 45 s with what they have (`stills_time_budget`). `facts[]` are whole figures on one line (a price with its period, a count with its noun, a percentage, a date). A robots.txt disallow, an unreadable robots.txt, an address that does not resolve, or missing media storage is a 422 before any charge. Output `{ pageUrl, finalUrl, title, lang, dir, fullPage, stills[], sections[], facts[], usableStills, warnings[] }`; a failed job carries `error.code`. Served only where capture is enabled on the install (`SITE_CAPTURE_ENABLED`, on by default); elsewhere the route answers 404. |
| `POST` | `/v1/save-to-storage` | Server-side copy of an external URL into storage (`{ mediaUrl, filename?, mediaType? }`) → job. An image is stored as what its bytes are: a PNG, JPEG, WebP or GIF keeps its own extension and content type (`…/<id>.webp`, `image/webp`); any other file is stored as `…/<id>.png`. |

### Social connections & publishing

Connect flows are popup-based and meant for the web app; publishing is available to personal tokens (OAuth apps are deliberately blocked from managing connections).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/social/providers` | Registry of supported networks with per-deployment availability: `{ id, label, connectKind, editor, category, capabilities, available, missingEnv?, setupHint? }`. `category` is `social` (a feed you post to) or `publishing` (a site you publish articles on) — every network declares one. Unconfigured networks are listed with `available: false` — never hidden. |
| `GET` | `/v1/social/auth-url?platform=` | Start an OAuth connect (popup URL). `400 provider_not_configured` (with the missing env var names) when the deployment lacks that network's app credentials. |
| `GET` | `/v1/social/callback/:platform` | OAuth redirect target (public). For Facebook/Instagram logins managing multiple Pages/accounts, responds with an **account picker** page instead of silently connecting the first account. |
| `POST` | `/v1/social/connect/finalize` | Completes an account-picker selection (`{ token, accountId }`; the one-time token authorizes the call — public route, popup-internal). |
| `GET` | `/v1/social/connections` | List the caller's connected accounts. |
| `DELETE` | `/v1/social/connections/:id` | Disconnect an account. |
| `POST` | `/v1/social/telegram/connect` | Connect Telegram by pasting a bot token (`{ botToken }`). |
| `POST` | `/v1/social/connect/custom` | Connect a `custom_fields` network (`{ platform, fields }`) — Bluesky, Dev.to, Hashnode, Medium, WordPress, Lemmy. Field specs come from `GET /v1/social/providers` (`customFields`); the credential is validated against the network before saving. |
| `POST` | `/v1/social/publish` | Publish now (`{ platform, action, connectionId?, caption?, mediaUrl? \| mediaItems?, … }`) → job. 11 credits<!-- credits: social-publish -->. Retry semantics differ by failure: `503 publish_retryable` means nothing was posted and the identical request is safe to re-send, while `500 publish_failed` means the outcome is unknown — re-sending it can duplicate the post. |
| `POST` | `/v1/social/scheduled-posts` | Schedule a publish (`{ connectionId, action, scheduledAt, caption?, media?: [{type, r2Key \| url}], … }`). Media must be assets hosted on this deployment (stable refs — resolved to fresh URLs at publish time; foreign URLs are rejected). 11 credits<!-- credits: social-publish -->, charged at publish. |
| `GET` | `/v1/social/scheduled-posts?from=&to=&status=` | List the caller's scheduled posts (calendar range). |
| `PATCH` | `/v1/social/scheduled-posts/:id` | Edit while still `queued`/`draft` (`409 not_editable` once publishing). |
| `DELETE` | `/v1/social/scheduled-posts/:id` | Cancel a queued post (soft — history retained). |

### Audio primitives

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/audio-separation` | Demucs stems (`{ audioUrl, mode?: vocal_instrumental\|stems, quality?: auto\|fast\|best }`) → job. `audioUrl` may link a video (up to 500 MB): its sound is separated, at the same price; a larger video, a video without sound, or an image fails and is refunded. `provider: "seed-audio-1-5-separation"` (Seed Audio 1.5, 2–360 s of audio) splits dialogue, sound effects and music, or the tracks `prompt` names, with `outputFormat?: mp3|wav`; `mode` and `quality` are Demucs' and not read; priced per second of every track it returns ([Audio Separation → Seed Audio 1.5](nodes/ai-audio/audio-separation.md#seed-audio-15)). |
| `POST` | `/v1/audio-isolation` | Voice isolation / denoise (`{ audioUrl }`, an audio or video file; a video's sound only is sent) → job. Priced per started 10 seconds of the audio (11 credits<!-- credits: elevenlabs-isolation:per-10s@1 --> each, audio up to 30 min); the length is read first — `400 audio_too_long` / `audio_unreadable` before any charge. See [Voice Extractor](./nodes/ai-audio/audio-isolation.md). |
| `POST` | `/v1/audio-fx` | Reverb/echo/telephone/megaphone (`{ audioUrl, preset?, mix?, delayMs?, decay?, eqLow?, eqHigh? }`) → job. |
| `POST` | `/v1/mix-audio` | Sum 2–20 tracks (`{ audioUrls, trackVolumes?, duck?, endAt? }`) → job. `duck` = `{ under, amount?, thresholdDb?, ratio?, attackMs?, releaseMs? }` dips every track except `audioUrls[under]` while that track is loud (sidechain compression; `amount` 0–100 default 75, `thresholdDb` default -30, `attackMs` 20, `releaseMs` 500; `ratio` 1–20 overrides `amount`). A ducked mix sums instead of averaging. Same price with or without `duck`. `endAt` (`"longest"`, the default, or `"voice"`): `"voice"` ends the mix when the `duck.under` track ends, and needs `duck` (else `400 validation_error`). |
| `POST` | `/v1/adjust-volume` | Level/normalize/fade (`{ audioUrl? \| videoUrl?, volume?, normalize?, fadeIn?, fadeOut? }`) → job. |
| `POST` | `/v1/pitch-tempo` | Pitch shift + time-stretch with Rubber Band (`{ audioUrl \| videoUrl (exactly one), semitones?: -12..12, tempo?: 0.5..2, preserveFormants?: boolean }`) → job; a video keeps its picture (tempo fixed at 1). Priced per started input minute (22 credits<!-- credits-rate: pitch-tempo -->/min, inputs up to 30 min); the input is measured first — `400 invalid_media_duration` / `media_duration_exceeds_limit` before any charge. See [Pitch & Tempo](./nodes/processing-audio/pitch-tempo.md). |
| `POST` | `/v1/combine-audio` | Concatenate segments (`{ segments: [{ url, startTime?, endTime? }] }`) → job. |
| `POST` | `/v1/transcribe` | Speech → text (`{ audioUrl, provider?: elevenlabs-stt\|incredibly-fast-whisper\|whisper\|nemotron-3-5-transcribe, language?, diarize?, tagAudioEvents?, wordTimestamps?, targetLanguage?, confirmationId? }`) → job; `output_data` = `{ text, language?, words? (ms), json? (the normalized Transcript, ms), segments? (seconds, legacy lanes), truncated? (Nemotron) }`. All four engines are accepted. Word timings: `elevenlabs-stt` always (and it is the lane that honours `diarize` / `tagAudioEvents`), `incredibly-fast-whisper` and `nemotron-3-5-transcribe` with `wordTimestamps: true` (Nemotron adds a `speaker` per word), `whisper` never — it returns phrase segments only, and `wordTimestamps: true` on it is a `400 validation_error` on `wordTimestamps`, before the job is created (nothing charged). `targetLanguage` (`nemotron-3-5-transcribe` only, to or from English) returns a translation instead, with no word timings; on another engine or beside `wordTimestamps: true` it is a `400 validation_error` on `targetLanguage`. Nemotron is priced per started minute of the audio: the file is measured before anything is held and the run is charged for the length the model decoded (up or down; a file whose length cannot be read holds 60 minutes). Anything but an https link, a file over 60 minutes or 200 MB, or a link to a video's page is a `400` (`invalid_media_url`, `media_duration_exceeds_limit`, `media_size_exceeds_limit`, `media_page_link_unsupported`), and a link whose host does not exist or is a private address a `400 media_link_bad_host`. Omitting `provider` still runs the legacy `whisper` lane, so name an engine whenever you need word timings. `words` is the `captions[]` shape `/v1/add-captions` takes. An `audioUrl` that is a link to a video's page is an import of that link: send the `confirmationId` confirmed for it ([Content rights](#13i-content-rights-import-confirmations)). Full reference: [Transcribe](./nodes/ai-text/transcribe.md#word-timestamps-which-engine-can-do-it). |

### Worked example: recast a multi-speaker interview end-to-end

The interactive Voice Changer Pro flow — ingest → detect → recast to stems →
mix → export — over plain REST. (One-shot recast is the same second call with
`output` omitted and no prior analyze.)

```bash
BASE=https://app.nodaro.ai
AUTH="Authorization: Bearer $NODARO_ACCESS_TOKEN"

# 0. Ingest: import the interview from YouTube (or skip if you have a URL)
DL=$(curl -s -X POST $BASE/v1/download-video -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"url":"https://youtu.be/XXXX","maxHeight":720}' | jq -r .downloadId)
curl -sN $BASE/v1/download-video/progress/$DL -H "$AUTH"   # SSE until phase=completed → videoUrl
VIDEO=…                                                     # the completed event's videoUrl

# 1. Detect the speakers (charges the flat analyze price; recast not yet committed)
JOB=$(curl -s -X POST $BASE/v1/voice-changer-pro/analyze -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"videoUrl\":\"$VIDEO\",\"suggestTitle\":true}" | jq -r .jobId)
# poll until completed, then keep the whole output_data as the analysis fast-path
ANALYSIS=$(curl -s "$BASE/v1/jobs/$JOB/status" -H "$AUTH" | jq .data.output_data)
echo $ANALYSIS | jq '.speakers[] | {id, firstStartSec, wordCount, snippet}'   # pick voices per speaker

# 1b. (Optional) Translate the transcript to re-speak the video in another language
#     — metered on the translation model's usage (2-credit floor, per-tier ceiling)
JOB=$(curl -s -X POST $BASE/v1/voice-changer-pro/translate -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"speakers\":$(echo $ANALYSIS | jq .speakers),\"targetLanguage\":\"es\",\"tier\":\"economy\"}" | jq -r .jobId)
TRANSLATED=$(curl -s "$BASE/v1/jobs/$JOB/status" -H "$AUTH" | jq .data.output_data)   # review/edit .speakers[].segments[].text
ANALYSIS=$(echo $ANALYSIS | jq --argjson s "$(echo $TRANSLATED | jq .speakers)" '.speakers = $s')
# each re-spoken voice then carries engine "v4" + languageCode "es" (the target), e.g.
#   "orderedVoices":[{"voiceId":"Rachel","engine":"v4","languageCode":"es"},null,"Aria"]

# 2. Recast to dry stems, reusing the analysis (no re-detection, re-recast as often as needed)
JOB=$(curl -s -X POST $BASE/v1/voice-changer-pro -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"videoUrl\":\"$VIDEO\",\"orderedVoices\":[\"Rachel\",null,\"Aria\"],
       \"output\":\"stems\",\"analysis\":$ANALYSIS}" | jq -r .jobId)
STEMS=$(curl -s "$BASE/v1/jobs/$JOB/status" -H "$AUTH" | jq .data.output_data)  # per-track stem urls

# 3. Mix in your UI (levels / mutes / fx are free to iterate), then render once
curl -s -X POST $BASE/v1/voice-changer-pro/export -H "$AUTH" -H 'Content-Type: application/json' -d "{
  \"videoUrl\": \"$VIDEO\",
  \"tracks\": [
    { \"url\": \"<voice stem 0>\", \"gain\": 100, \"muted\": false },
    { \"url\": \"<voice stem 1>\", \"gain\": 90,  \"muted\": false },
    { \"url\": \"<background stem>\", \"gain\": 70, \"muted\": false, \"kind\": \"background\" }
  ],
  \"voiceFx\": { \"preset\": \"hall\", \"wetDryMix\": 25 }
}"   # → { jobId }; the completed job's output_data.videoUrl is the finished video
```

The same chain is one method per step in the SDK
(`client.voices.analyze` → `client.voices.recast({ output: "stems", analysis })`
→ `client.voices.exportMix`) and one command per step in the CLI
(`nodaro voice analyze` → `voice recast --output stems --analysis-file` →
`voice export` — see the [CLI reference](./cli.md)).

## 19. SDK alternative (TypeScript)

The same backend is fronted by a typed TypeScript client:

```bash
npm install @nodaro/sdk
```

```ts
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const client = createClient({
  baseUrl: "https://nodaro.example.com",
  auth: new StaticTokenAuth(process.env.NODARO_TOKEN!),
})

// Inspect a workflow.
const schema = await client.workflows.schema(workflowId)

// Run it (async — kick off + poll yourself).
const exec = await client.workflows.run(workflowId, {
  inputs: { "text-prompt-1": { text: "a cat at sunset" } },
})

// Or sync — the server holds the request for up to 10 minutes.
const result = await client.workflows.runAndWait(workflowId, {
  inputs: { "text-prompt-1": { text: "a cat at sunset" } },
  timeoutSeconds: 120,
})

console.log(result.outputs)
```

The SDK works identically with API tokens and OAuth tokens — pass either
to `StaticTokenAuth`. It also has `supabaseAuth` for browser apps. See
[SDK Quickstart](./sdk-quickstart.md) and the
[SDK Reference](./sdk-reference.md) for the full surface.

## Character LoRA training

> **Cloud edition only.** Trains a Flux LoRA on Replicate for a character so
> `generate-image` can route through the trained model for highest-fidelity
> identity match. See [Character Training](./features/character-training.md)
> for the user-facing feature doc. On other editions these three routes are not
> registered (404). SDK: [`client.characters.train` / `trainingStatus` /
> `deleteLora`](./sdk-reference.md#character-training); CLI: `nodaro characters
> train | training | delete-lora`; MCP: `train_character`, with the status on
> `get_character`.

**Scopes.** With an OAuth app token, starting a training and removing a
trained model need `assets:write` — the same gate as creating or deleting the
character — and are refused with `403 insufficient_scope` otherwise, before
anything is reserved. The status read needs no scope, like the character reads.
A session or a personal API key needs no scope.

The refusals these routes write themselves use an older body shape — the code
is a bare string, `{ "error": "<code>" }`, sometimes with a top-level `message` —
rather than the `{ "error": { "code", "message" } }` envelope (the scope, credit,
rate-limit and job-policy refusals use the envelope). A 400 for a malformed id
or body is `{ "message", "issues": [...] }`. The SDK reads both shapes into
`NodaroError.code` / `.message`.

### `POST /v1/characters/:id/train` — start training

Reserves **1,650 credits**<!-- credits: character-lora-training --> and submits a training to Replicate. Requires the
character to have **≥ 4** distinct images across:
`source_image_url`, `reference_photos`, `expressions`, `poses`, `angles`,
`body_angles`, `lighting_variations` (de-duplicated; at most 20 are used).

**Body (optional):** `{ "selectedImageUrls": ["https://…", …] }` — up to 200
URLs of the character's own images; the training uses only those (at least 4
must remain). Omitted or empty: every eligible image.

> `character_sheet` is **excluded** from the training-image count. Its
> composite views (front/side/back) overlap with `angles`/`body_angles` and
> its DB column shape cannot be reduced to a simple URL list, so the
> training helper ignores it entirely.

**Response (202):**
```json
{ "jobId": "uuid", "trainingId": "<replicate-id>", "triggerWord": "TOK_<slug>_<6hex>" }
```

The job (`jobId`) ends `completed`, `failed` or `cancelled` with the training.

**Errors:**
- `400 insufficient_training_images` — fewer than 4 distinct images:
  `{ "error": "insufficient_training_images", "count": 2, "message": "Need at least 4 reference photos to train (have 2). …" }`
- `400` — a malformed id or `selectedImageUrls` (`{ "message", "issues" }`)
- `402 insufficient_credits` — not enough credits for the reservation
  (`required` and `balance` beside the envelope)
- `403 insufficient_scope` — an OAuth app token without `assets:write`
- `409 already_training_or_not_found` — a training is already in flight (atomic
  CAS guard; double-click safe), or the character is not yours or is archived
- `422 job_blocked` — this deployment's job policy refused the training
- `429` — over the rate limit
- `500 claim_failed` — the training slot could not be claimed; nothing started
- `502 training_dispatch_failed` — the training could not be started (Replicate
  rejected it, or the images could not be packaged); the reservation is refunded
  and the orphan zip in R2 is cleaned up. Its `message` is a fixed sentence; the
  cause is kept for the deployment's admins.
- `503 public_url_not_configured` — `PUBLIC_URL` not set in this instance
- `503 price_not_configured` — this instance has no price for a training
- `503 dedup_race_winner_unresolvable` — a duplicate of the request was in
  flight and its outcome could not be read; this one reserved nothing

(`503 webhook_not_configured` is not this route's: it is what Replicate's
completion call gets when `REPLICATE_WEBHOOK_SECRET` is unset — see
[Character Training](./features/character-training.md#deployment-notes-self-hosted-cloud).)

Rate-limited to **3 / minute** per token.

### `GET /v1/characters/:id/training` — poll status

**Response:**
```json
{
  "status": "untrained" | "queued" | "training" | "succeeded" | "failed" | "cancelled",
  "trainingId": "<replicate-id>" | null,
  "error": "<message>" | null,
  "trainedAt": "ISO8601" | null,
  "version": "nodaroai/char-<id>:<hash>" | null,
  "triggerWord": "TOK_<slug>_<6hex>" | null,
  "imageCount": 12 | null
}
```

`untrained`: never trained, the trained model was removed, or a training could
not be started (`502 training_dispatch_failed` releases the slot by resetting
the status — even for a character trained before). Generation uses the trained
model **only while `status` is `succeeded`**. `trainedAt` and `version` belong
to the last successful training and stay set through a re-train, a failed or
cancelled one, or one that could not be started — the model is not used in any
of those states. `404 not_found` for a character that is not yours or is
archived.

### `DELETE /v1/characters/:id/lora` — tear down

Stops any in-flight training (it is already at the provider, so its credits
are charged, not refunded), deletes the Replicate model (`nodaroai/char-<characterId>`), and nulls out the LoRA
columns on the character row — the status then reads `untrained`. It cannot be
undone. `403 insufficient_scope` for an OAuth app token without
`assets:write`; `404 not_found` for a character that is not yours or is
archived.

**Response:** `{ "ok": true }`

### Routing decision

When you call `POST /v1/generate-image` with a prompt that `@mentions` a
single trained character (and that character is wired upstream of the node),
the orchestrator transparently swaps:

- `provider` → `replicate`
- `model` → `flux-lora-character`
- `referenceImageUrls` → `[]`
- Prompt → `TOK_<slug>_<6hex>, <your prompt with @-tokens stripped>`

The credit identifier becomes `flux-lora-character` (**22<!-- credits: flux-lora-character --> cr**). Multi-character
mentions fall back to the selected provider + ref injection.

## Cine shots — share → remix records

Small persisted records of a builder state (picker selections, prompts, chosen
models, entity refs) behind an opaque short id, powering `/s/:id` share links
and one-click remixing.

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /v1/shots` | Bearer | Create; body carries `mode`, `selectionState` (verbatim `{ pickerNodeType → valueId \| { field: valueId } }`), optional `freeText` / `negativePrompt` / `assembledPrompt` / `perModelPrompts` / `models` / `entityRefs` / `resultUrls`, and `visibility` (**default `private`**). Returns `{ id }`. |
| `GET /v1/shots/:id` | **public** | Read for the share page / remix hydration. The id is the capability; private shots return 404 to everyone but their owner. On a deployment that does not allow public work (`outputs.allowPublic: false`, see [Deployment](./deployment.md)) every shot reads as a private one: 404 to everyone but its signed-in owner. Rate-limited per IP. |
| `PATCH /v1/shots/:id` | owner | Update any subset — including flipping `visibility` to `public` (the explicit "make shareable" action). |
| `DELETE /v1/shots/:id` | owner | Delete. |

Rules: `resultUrls` accept only plain public http(s) URLs (signed URLs are
rejected — their tokens must not leak into a shareable record). Records carry
`schemaVersion`; hydrators should skip-with-note on ids referencing catalog
entries that no longer exist rather than fail the remix.

## See also

- [Character Training](./features/character-training.md) — user-facing feature doc
- [OAuth Flow](./oauth-flow.md) — third-party app authorization
- [SDK Quickstart](./sdk-quickstart.md) — TypeScript client walkthrough
- [SDK Reference](./sdk-reference.md) — full method index
- [Architecture](./architecture.md) — how requests flow through the system
- [Deployment](./deployment.md) — self-hosting your own instance

## 9. OpenAPI spec & other languages (Go, Rust, Python, …)

The REST surface works from any language — bearer token, JSON in/out, the
error envelope from section 8. For typed clients, a machine-readable
**OpenAPI 3.1** spec is served live:

```
https://app.nodaro.ai/v1/openapi.json
```

It is a **curated subset** covering the automation core: workflows (run /
executions), jobs (status polling), node discovery (`/v1/nodes`), the
flagship generation endpoints (`/v1/generate-image`, `/v1/generate-video` —
every node type follows the same `POST /v1/{node-type}` shape), OAuth token
exchange, and credit cost lookup. Generate a client:

```bash
# Go
oapi-codegen -generate types,client -package nodaro https://app.nodaro.ai/v1/openapi.json

# Rust
openapi-generator generate -i https://app.nodaro.ai/v1/openapi.json -g rust -o nodaro-rs

# Python
openapi-generator generate -i https://app.nodaro.ai/v1/openapi.json -g python -o nodaro-py
```

Per-node request fields beyond the flagship pair are documented in the
[node catalog](./nodes/README.md) (every page also exists as raw `.md`).

## 3D scenes

`GET /v1/3d-scene/capabilities` reports Basic support and an optional `advanced`
capability. When Advanced is unavailable, `advanced` is `null`. An explicitly
selected unavailable engine returns `503 SCENE_CAPABILITY_UNAVAILABLE` before
Basic credit checks; it never silently substitutes Basic authoring. Existing
requests without an `engine` field, or with `engine: "basic"`, retain Basic
behavior. Advanced engines own their admission and quote requirements.

Editable clay scenes use `POST /v1/3d-scene/generate` and `POST /v1/3d-scene/edit`, returning job IDs. Render via `POST /v1/render-video/plan` with `planType: "3d-scene"`. See [Generate 3D Scene](nodes/composition/generate-3d-scene.md) and [Edit 3D Scene](nodes/composition/edit-3d-scene.md) for inputs and revision behavior.

The node-slug aliases `POST /v1/generate-3d-scene` and `POST /v1/edit-3d-scene` use the same validation, authorization and credit handling. `POST /v1/render-video` also accepts a `planType` and `plan`, dispatching to the same composition renderer; requests without `planType` retain the template format. These paths support generic SDK node execution.

The generate node advertises `scene3d-embed-v1` in `GET /v1/nodes` when this deployment includes the [interactive 3D preview embed](scene3d-embed.md). Clients can check this capability before offering the embedded editor.

### 3D Render Pro

Two endpoints, ONE paid job.

`POST /v1/pro-3d-render/quote` prices a request without starting it and answers
`{quoteId, expiresAt, maxCredits, breakdown, pricingVersion, capabilitiesVersion,
normalizedInputHash}`. It reserves nothing and spends nothing; `maxCredits` is a
ceiling, not a charge.

`POST /v1/pro-3d-render` takes the same body plus that `quoteId` and an
`Idempotency-Key` header (8–255 characters), and returns `{ jobId }`. Admission
re-checks the quote against the request, so a body edited between the two calls
is refused rather than run at an unquoted price; an expired or stale quote is
refused before anything is reserved.

The body's `source` is a strict discriminated union — exactly one of:

- `{kind:"prompt", prompt, references?}` — author a new scene, then render it.
- `{kind:"scene", revisionId, sourceJobId}` — **render-only** export of that
  exact revision, with no authoring or build charge. Adding `editPrompt`
  revises the scene first; **omit** the field for a plain export, since an empty
  string is a different request.
- `{kind:"local-export", exportId, connectionId}` — a completed export from a
  paired desktop Blender, where that is available.

`sourceJobId` is required for Basic scenes retained only in job history. It is
optional for retained revisions, including manual edits, which the engine
authorizes through current scene permissions.

Other fields: `engine` (`blender-cloud` default, `blender-local` where paired),
`localConnectionId`, `quality`, `style` (`clay`), `maxRepairPasses` (0–2,
default 2), `durationSeconds` / `fps` / `aspectRatio` (including `21:9`),
`acceptedSceneSchemaVersions`, plus the usual `workflowId` / `nodeId` /
`forcePrivate` context. There is no model or reasoning-effort field: the planner
is fixed and server-owned.

**Source timing is not silently overridden.** A `scene` source already has its
own duration, fps and aspect ratio — omit those fields to keep them. Sending
them is an explicit re-time request, and an incompatible one is rejected.

`acceptedSceneSchemaVersions` is checked against what the source PRODUCES: a
prompt or local-export source mints a v2 manifest, so a client that omits `2` is
refused for free. A `scene` source inherits its revision's version, so a
retained v1 scene still renders for a v1-only client.

The completed job's `output_data` carries `videoUrl` (the standard resolved
video field), `scenePlan`, `sceneRevisionId`, `posterAssetId`, an optional
`shotStills` (one still per shot — `{shotIndex, frame, assetId, url}`, ordered
by `shotIndex`, at no extra credit cost), an optional `sourceArtifactId`,
`validation` (`{status, reportAssetId, warnings[]}`), `renderer` and `metadata`
(`{width, height, fps, frames, duration}`).

A run that **authored** additionally reports its own account of the answer, in
optional fields: `validation.warnings[]` entries coded
`SCENE_AUTHORING_ASSUMPTION` (the planner's assumptions, with any normalization
the engine applied), `metadata.summary` (its one-or-two-sentence description of
what it authored — on a repaired run, of the repair), top-level `repairPasses`
(repairs actually run, `0` when the scene was accepted first time) and top-level
`admissionRetries` (pre-build planner retries — a recipe the compiler would not
admit, re-asked with no build and no repair pass spent, counted apart from
`repairPasses` and never folded into it), top-level `mechanicalPasses` (repairs
the engine applied itself from the compiler's own remedy with no planner call,
counted **apart** from `repairPasses` because they spend their own quoted
allowance rather than one of your repairs; each also carries a
`REMEDY_AUTO_APPLIED` warning naming the assertion and the change) and
`restoredAssertions` (mandatory assertions put back after a planner answer
re-shaped one the feedback had not named — `{op, path, value?, assertionId,
reason}`, each also an `ASSERTION_RESTORED` warning). A render-only export
authored nothing: it reports no summary and omits the counts rather than
claiming `0`.

The one case where `mechanicalPasses` **is** a subset of `repairPasses` is a run
quoted before that allowance existed, whose quote carries no `mechanical` line.
The discriminant is the quote, not the result — read the quote you were given
rather than deriving the accounting from the two counts. The same
fields appear on a `generate-3d-scene` job served by an advanced engine; the
deterministic Basic lane carries none of them. Warning codes are open-ended —
read `code` and treat an unrecognized one as informational. See
[3D Render Pro](nodes/composition/pro-3d-render.md#warning-codes).

A **completed** authoring job may have been delivered **without the visual
review's approval**, in which case `metadata.review` carries a verdict and
`verdict` says which of two ways.

`{ verdict: "refused", objections[], observed? }` — the repair budget was spent,
every mandatory check passed, and the review still objected, so the scene was
delivered with the refusal attached rather than withheld. Each objection is
`{ category, what, correction?, frames[] }`, with no `severity` field because
only blocking findings become objections, and `validation.warnings[]` carries
one `SCENE_REVIEW_REFUSED` entry per objection, tagged with a `shotId` where the
cited frames fall inside one shot.

`{ verdict: "unavailable", reason, attempts, objections[], observed? }` — the
review produced no usable verdict. `reason` is `"provider"` when it never reached
its provider and `"unusable"` when the provider answered with nothing usable. A
repair cannot answer either, so instead of spending one the run asks the review
once more — after a bounded pause for an unreachable provider, at once for an
unusable answer, and not at all when the provider broke after it had already
streamed usage — and, if there is still no usable verdict, delivers the
assertion-passing scene unreviewed: **nobody judged it**. `attempts` is how many
times the review was asked. `validation.warnings[]` **leads** with one
`SCENE_REVIEW_UNAVAILABLE` entry, then one `SCENE_REVIEW_REFUSED` per surviving
objection — a review is batched, so objections on this arm are whichever batches
answered usably first and are **not** a verdict on the scene. A retry is never
billed on top of the asking before it: an asking that reported no usage is
unbilled, and the second asking of an unusable answer is not charged again. The
delivery bills as the refused one does.

Three readings that look right and are not: `validation.status` is still
`passed` on both (the mandatory checks *did* pass); `objections` may be
**empty**, which reports a refusal that named nothing actionable; and an empty
`objections` under an `unavailable` verdict is not approval, it is silence. Test
for `metadata.review` itself, then branch on `verdict`. A visual refusal alone
no longer fails the job; `SCENE_QUALITY_FAILED` now means a mandatory check
failed or the compiler refused the recipe, and the retained draft is on the
failed job — where a deployment does not deliver unapproved scenes, an
unreviewed one is retained there too, with `SCENE_REVIEW_UNAVAILABLE` leading
its warnings and no `metadata` block to carry a verdict. See
[When a scene that passed is delivered unapproved](nodes/composition/pro-3d-render.md#when-a-scene-that-passed-is-delivered-unapproved).

**A FAILED node in a workflow run carries what its run retained.** In
`GET /v1/workflow-executions/:id` and on its SSE stream, a node's entry in
`nodeStates` carries `output` when it `completed` — and ALSO when it `failed`
and the run retained a structured result. A refused 3D-scene authoring node
reports `status: "failed"` with its `error`, and `output.plan` holding the draft
revision it published; the job row behind it still carries the full
`output_data` described above. This is additive: a client that does not read the
field sees exactly what it saw before. Two rules for one that does — gate on the
FIELD, not on the status (a `pending` or `running` node never has one, and a
future node type may start retaining), and never read a present `output` as
success. The node failed; it simply failed holding something.

Availability is per deployment. `GET /v1/3d-scene/capabilities` reports a `pro`
block with `available` plus the engines, quality profiles, styles, aspect ratios
and repair-pass ceiling a client may OFFER; `GET /v1/nodes` omits the type where
it is unavailable, and both routes answer `503 SCENE_CAPABILITY_UNAVAILABLE`. A
deployment with no configured credit price answers `503 price_not_configured`
before anything is reserved. See
[3D Render Pro](nodes/composition/pro-3d-render.md).

### Scene versions and binary assets

New-scene requests may select retained GLBs with `inputAssets` on
`POST /v1/3d-scene/generate`, or `source.inputAssets` for a Pro prompt source.
Each selector is `{id, revisionId, assetId, label?}`; the list is limited to
eight unique logical and artifact IDs. Image/video `references` remains a
separate field. The server authorizes the exact revision pin and resolves
immutable byte metadata before quoting or reserving credits. Caller receipts
and URLs are rejected. Imports require an advanced engine with import support;
Basic and unavailable import lanes refuse without starting a generation.

`Scene3DPlan` is a discriminated union: schema version 1 stores primitives and
keyframes; version 2 stores semantic entities, immutable GLB assets, baked camera
samples and contiguous shots. Read `schemaVersion` before accessing version-specific
fields. Basic authoring continues to produce version 1. Clients requesting an
optional engine declare `acceptedSceneSchemaVersions` and check capabilities.

Version 2 manifests contain asset IDs, byte lengths and SHA-256 digests. They do
not contain storage keys or public download URLs. A retained revision provides:

- `GET /v1/3d-scene/revisions/:revisionId` — its scene manifest and asset descriptors.
- `GET /v1/3d-scene/revisions/:revisionId/assets/:assetId` — authorized playback assets.
- `GET /v1/3d-scene/revisions/:revisionId/source` — the editable native source, when retained.

Binary requests use normal bearer authentication. Playback requires permission
to view the revision's workflow; native source requires edit permission. Personal
revisions are owner-only. A deleted or inaccessible revision returns 404, and
responses use `Cache-Control: no-store`. **Internal authoring recipes and repair
checkpoints are not downloadable through the revision routes** — the one
exception is a refused run's recipe, which is reached through its delivery and is
described below. A revision with pending source materialization does not
advertise an outdated native source file.

An export that retains delivery evidence exposes it separately from its source:

- `GET /v1/3d-scene/deliveries/:jobId` returns `sourceKind`, the exact
  `sceneRevisionId`, source digests, mode, and opaque descriptors — the poster,
  the validation report, and one `shot-still` per shot where the render produced
  a contact sheet. One kind has no scene behind it: `refused-authoring`,
  published by a 3D Render Pro run whose recipe the compiler refused on every
  pass. Nothing compiled, so no revision exists and no frame was rendered —
  `sceneRevisionId` and `sourcePlanSha256` are `null`, and there is no poster.
  What that delivery lists is the refusal report and, when the run had a recipe
  to keep, a `source-json` descriptor (usage `checkpoint`): the planner's last
  admitted recipe. See [3D Render Pro](nodes/composition/pro-3d-render.md).
- `GET /v1/3d-scene/deliveries/:jobId/assets/:assetId` returns those bytes with
  bearer authentication, range support, and `Cache-Control: no-store`.

**The retained recipe needs `edit`.** A `source-json` descriptor is listed, and
its bytes served as `application/json`, only to a caller with edit access to the
job's workflow — the same access the native `.blend` source requires, and for the
same reason: a collaborator invited to watch a workflow reads what a run
produced, not the authoring input behind it. A reader with less sees no such
descriptor and gets `404` on the bytes, never a `403` that would confirm one
exists. This is the ONE place a `source-json` is readable: a delivered scene's
own recipe is pinned by its revision, and the revision routes list no checkpoint
kinds. Reading it costs no credits, like every other delivery read. The failed
job's `output_data.validation.sourceRetained` says whether there is one to fetch
before you ask.

Delivery reads require current access to both the delivery workflow and the
source workflow; personal sources remain owner-only. Deleting the source revision
does not remove delivered evidence or waive its source permissions. Delivery
metadata never includes storage keys or native source files, and no delivery
descriptor is a URL.

`POST /v1/3d-scene/revisions/:revisionId/edits` saves deterministic v2 overlays
without a generation job or LLM charge. It requires edit access to the retained
scene and `workflows:write` for OAuth apps. Send `newRevisionId`, the base
`expectedContentHash`, `operations`, and optional `lockedObjectIds`. Reuse the
same new revision ID and body when retrying a transport failure. The response is
`{ scenePlan, changeSummary }`; a stale digest or conflicting revision ID returns
409. The request accepts operations, not uploaded geometry or a replacement
manifest. Saving creates an immutable revision; the caller separately selects
it in its workflow, checking that the active revision has not changed meanwhile.

### Character Motion metadata

Character Motion catalog options include optional `motion` metadata at both compact and full detail. It carries authored `requires`, `startPose`/`endPose`, `endVisibility`, `handsAfter`, `needsFreeHands`, `kind`, `fixedPace`, `counterpart`, search `aliases`, and `deprecated`/`replacementId`. Missing fields mean unknown. Preserve retired IDs when loading saved workflows; hide them from new choices. See [Character Motion](nodes/parameters/character-motion.md) for composition, naming, review and advisory-diagnostic behavior. `client.pickerCatalogs.get("character-motion")` exposes this as `PickerOption.motion`; the structural type is `CharacterMotionMetadata` from `@nodaro/shared`.
