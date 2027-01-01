# OAuth 2.0 Flow

This guide walks through the full Nodaro OAuth 2.0 authorization-code flow:
when to use it, how to register an app, the seven steps from "Connect to
Nodaro" button to authenticated API call, scope semantics, common errors,
and where Nodaro deviates from RFC 6749.

If you only need to call the API as yourself (one Nodaro account, one
backend), OAuth is overkill — use a personal API token instead. See
[When you need OAuth](#1-when-you-need-oauth).

## 1. When you need OAuth

There are two ways to authenticate against the Nodaro API:

| Use case | Auth method | Token format |
|----------|-------------|--------------|
| Server-to-server **for your own account** | Personal API token | `ndr_<...>` |
| Third-party app acting on **other users'** accounts | OAuth 2.0 access token | `ndr_app_<...>` |

**Use a personal API token when:**
- You're scripting your own Nodaro account from a server cron, CI job, or
  internal tool.
- Only your own Nodaro user ever needs to authenticate.
- You don't need a consent screen or per-user revocation.

Personal API tokens are minted from `/settings/api-tokens` and live
indefinitely until revoked. See [API Integration](./api-integration.md)
for details.

**Use OAuth when:**
- You're building a hosted product (web app, SaaS, marketplace) and your
  end users have their own Nodaro accounts.
- You need users to grant your app a scoped subset of their account's
  capabilities.
- You want users to be able to revoke your app at any time without
  affecting other apps.

The rest of this doc covers OAuth.

## 2. Big picture: the 7-step flow

Nodaro implements the standard OAuth 2.0 authorization-code grant
(RFC 6749 §4.1) with a few modern simplifications (see
[§13](#13-differences-from-rfc-6749)).

```mermaid
sequenceDiagram
    participant Browser
    participant ThirdPartyApp as Third-party site
    participant Nodaro as Nodaro frontend
    participant Backend as Nodaro backend
    Browser->>ThirdPartyApp: User clicks "Connect to Nodaro"
    ThirdPartyApp-->>Browser: Redirect to /oauth/authorize?...
    Browser->>Nodaro: GET /oauth/authorize?client_id=&...
    Note over Nodaro: Login if needed, render consent UI
    Browser->>Backend: POST /v1/oauth/authorize (user JWT)
    Backend-->>Browser: { code, redirectUri, state }
    Browser->>ThirdPartyApp: Redirect to redirectUri?code=&state=
    ThirdPartyApp->>Backend: POST /v1/oauth/token (client_id + client_secret)
    Backend-->>ThirdPartyApp: { access_token, scope, expires_in }
    ThirdPartyApp->>Backend: API call with Authorization: Bearer ndr_app_...
    Backend-->>ThirdPartyApp: 200 { data: ... }
```

The seven steps in plain English:

1. **User clicks "Connect to Nodaro"** on the third-party site.
2. **Third-party site redirects** the browser to Nodaro's
   `/oauth/authorize` page with `client_id`, `redirect_uri`, `scope`,
   and `state` in the query string.
3. **Nodaro renders the consent screen** (after a login if needed),
   showing the app's name, logo, and the requested scopes. It also names
   the signed-in account the token will belong to — the browser's current
   session — and offers **Use a different account**, which signs out and
   returns to the same consent URL so the grant can be made from another
   account. The consent page cannot be shown inside a frame: it is served
   with `Content-Security-Policy: frame-ancestors 'none'` and
   `X-Frame-Options: DENY`, so open it as a page of its own (a redirect or a
   pop-up window), never in an iframe. If it is reached inside a frame
   anyway (another page of the app that was framed moved to it), it offers
   no Allow, only a link that opens the same request in a new window.
4. **User clicks Allow.** The frontend POSTs to `/v1/oauth/authorize`
   (authenticated as the user) and receives a one-shot authorization
   `code`.
5. **Browser is redirected** back to the third-party site's
   `redirect_uri` with `?code=...&state=...`.
6. **Third-party server exchanges the code** for an access token at
   `/v1/oauth/token`, authenticating with `client_id` + `client_secret`.
7. **Third-party server uses the token** to call the Nodaro REST API on
   the user's behalf, sending `Authorization: Bearer ndr_app_<...>`.

## 3. Step 1: Register your app

Open `/settings/developer-apps` on the Nodaro instance you're targeting
(e.g. `https://nodaro.example.com/settings/developer-apps`) and click
**New developer app**.

Fill in the form:

| Field | Required | Constraints |
|-------|----------|-------------|
| **Name** | yes | 1-100 chars. Shown to users on the consent screen. |
| **Description** | no | ≤500 chars. Shown under the name on the consent screen. |
| **Homepage URL** | no | `https://...` only (`http://localhost` allowed for dev). |
| **Logo URL** | no | Same scheme rules as homepage. Square images render best. |
| **Redirect URIs** | yes | 1-10 entries. Exact-match URIs your server will receive the code at. **Wildcards are NOT supported.** |
| **Allowed origins** | no | 0-5 bare origins (no path, no query, no hash) for CORS. Required only if your frontend ever calls Nodaro from a browser. |
| **Scopes requested** | yes | At least 1 scope. Superset of what your app might ever request — users can grant a subset, but you cannot exceed this list at authorize-time. |

On save, a modal shows your `clientId` (format `app_<32hex>`) **and**
`clientSecret` (format `sec_<64hex>`).

> **`clientSecret` is shown EXACTLY ONCE.** Copy it into your secret
> manager before dismissing the modal — Nodaro stores only a bcrypt
> hash and cannot recover the plaintext.

If you lose the secret (or want to rotate it as a security hygiene
measure), use the **Rotate secret** button on the app's detail page —
this calls `POST /v1/developer-apps/:id/rotate-secret` and returns a
new secret. **The old secret is invalidated immediately**, so any
running services need their config updated before existing tokens
expire (or refresh, if you mint new ones).

You can register up to **5 apps per user**. Only apps you registered by
hand count (`kind: "user"` in the list response); MCP clients that
registered themselves (see the next section) appear in the same list but
do not use up the cap. Admin accounts are not capped.

A deployment may let only its administrators manage developer apps (the
surface profile's `developerApps.manage: "admin"`,
[deployment guide](deployment.md#surface-profile-nodaro_surface_profile)).
There, creating, changing, rotating the secret of or deleting an app as
anyone else answers `403 developer_apps_admin_only`, and the developer-app
pages show a notice instead. Reading your own apps, and the apps you made
before, with their tokens, keep working.

## Discovery & Dynamic Client Registration (MCP clients)

Manual app registration (above) is the path for traditional web/SaaS
products. MCP clients (Claude.ai, Cursor, etc.) instead expect to
**discover** the OAuth endpoints automatically and, optionally,
**register themselves** at runtime — no human visiting a dashboard. Both
are supported.

### Discovery endpoints

Two metadata documents are served at well-known URLs:

| Endpoint | RFC | Purpose |
|----------|-----|---------|
| `GET /.well-known/oauth-authorization-server` | [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414) | Authorization-server metadata (where to authorize, get tokens, register, revoke). |
| `GET /.well-known/oauth-protected-resource` | [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) | Binds the MCP resource (`https://mcp.nodaro.ai/mcp`) to its authoritative auth server. |

Each is also served at a `/mcp`-suffixed variant
(`/.well-known/oauth-authorization-server/mcp` and
`/.well-known/oauth-protected-resource/mcp`) because some strict clients
(notably Cursor) probe the resource-path form **first** and treat a 404
there as a hard auth failure.

All four documents resolve on **both** hosts — the auth server
(`app.nodaro.ai`) and the MCP resource host (`mcp.nodaro.ai`). The
authoritative authorization-server metadata lives on the auth server, but
the MCP host mirrors it because some clients (legacy MCP discovery) probe
the resource host for it and treat a 404 as a failed handshake.

The issuer is `PUBLIC_URL` (default `https://app.nodaro.ai`). The
authorization-server document advertises:

- `authorization_endpoint`, `token_endpoint`, `registration_endpoint`,
  `revocation_endpoint`
- `response_types_supported: ["code"]`,
  `grant_types_supported: ["authorization_code"]`
- `code_challenge_methods_supported: ["S256"]` (PKCE — S256 only)
- `token_endpoint_auth_methods_supported: ["client_secret_post"]`
- every scope of the [vocabulary](#4-scope-vocabulary) in `scopes_supported`

#### On a deployment that serves MCP by path

A deployment can serve its MCP endpoint under a path on its own hosts
instead of on a dedicated MCP host ([MCP by path](deployment.md#mcp-by-path-no-dedicated-mcp-host),
default `https://<host>/v1/mcp`). There, every address in this flow is on the
host the client connected through, when the deployment declared that host as
its own (`PUBLIC_URL` or a `CORS_ORIGIN` entry); any other host gets
`PUBLIC_URL`'s:

- the endpoint's 401 challenge carries `resource_metadata`, the absolute
  address of its protected-resource document
  (`https://<host>/.well-known/oauth-protected-resource/v1/mcp`);
- that document, and the root one, name `resource: https://<host>/v1/mcp` and
  `authorization_servers: ["https://<host>"]`;
- the authorization-server document (root, and `…/v1/mcp`) has the issuer
  `https://<host>`, with the authorization, token, registration and
  revocation endpoints under it;
- `GET /v1/oauth/authorize` sends the browser to that host's consent page.

Registration, the redirect-URI checks and PKCE are the same on every host.
An access token is not tied to a host: one issued through any of the
deployment's hosts works on the others. The path endpoint replaces `/mcp`
there, so the `/mcp`-suffixed documents are not served.

### Dynamic Client Registration (DCR)

```
POST /v1/oauth/register
```

Per [RFC 7591](https://www.rfc-editor.org/rfc/rfc7591), a client can
register itself and receive a `client_id` (format `ndr_dcr_<32hex>`) plus
a `client_secret`. The endpoint is **rate-limited to 10 requests/minute
per IP**.

DCR is governed by the `MCP_DYNAMIC_REGISTRATION` operator setting (its
default was `allowlist` until 2026-12-03):

| Mode | Behaviour |
|------|-----------|
| `open` (default) | Any client may register, but there's a cap of **5 unconsumed registrations per (`client_name` + `redirect_uris`)** within a 24h window (429 `too_many_open_registrations` once exceeded). Registering grants nothing: the user's consent does. |
| `allowlist` | Only `client_name`s on `MCP_DCR_ALLOWLIST` may register; others get 403 `client_not_allowed`. A name is compared whole and case-insensitively, without a trailing "(…)": `Claude Code (nodaro)` is `Claude Code`. With the list unset, the names are those of the MCP clients the app names, plus OpenAI, Gemini, Gemini CLI and MCP Inspector. |
| `off` | DCR is disabled entirely (403 `dcr_disabled`); operators hand out a static `client_id`/`client_secret` instead. |

A deployment that lists its MCP clients (`MCP_ALLOWED_CLIENT_IDS`, see
[below](#deployments-that-list-their-mcp-clients)) answers as `off` whatever
the mode says.

A dynamically-registered MCP client carries `kind=dynamic_mcp`. (Self-hosted
community installs also register at this endpoint — with
`kind=community_instance`, governed by the separate connect flow in the
[community cloud-connect guide](community-cloud-connect.md), not by the modes
above.) Because a `dynamic_mcp` client self-claimed its name, the consent
screen renders an extra warning so the user knows the app identity wasn't
vetted by an operator. Its declared
scopes are informational — the user-controlled consent screen is the
actual gate, so any valid Nodaro scope may be requested at authorize-time.

A client that names no `scope` when it registers (or names none Nodaro
knows) is registered for every scope but the
[consent-only ones](#consent-only-scopes), `editor:read` and `editor:write`,
and the registration's answer lists that set in `scope`. A client that wants
them names them. A `dynamic_mcp` client may still ask for them on the consent
screen, where the person allows them or not; a `community_instance` client's
declared scopes are checked there, so it must have named them when it
registered.

### Deployments that list their MCP clients

An operator can set `MCP_ALLOWED_CLIENT_IDS` to the `client_id`s of the
developer apps that may use MCP on the deployment
([deployment guide](deployment.md#mcp-only-through-your-own-client)). With
such a list:

- The MCP endpoint takes only an access token issued to a listed client.
  Any other bearer — another client's token, a signed-in session, a personal
  API token — gets `403 mcp_client_not_allowed`. The check runs on every
  call, so a client taken off the list stops at its next call.
- A client that is not listed and **asks for MCP** is refused at every step
  of the sign-in, starting before the consent screen. It asks for MCP when it
  registered itself as an MCP client (`kind=dynamic_mcp`), or when its RFC 8707
  `resource` parameter names an MCP endpoint (`…/mcp`, or the path a
  deployment serves MCP at); a `resource` that is not a URL counts too.
  - `GET /v1/oauth/authorize` sends the browser back to the client's
    registered `redirect_uri` with `error=unauthorized_client`,
    `error_description` and the request's `state` (RFC 6749 §4.1.2.1). An
    unknown client, or a `redirect_uri` not registered for it, is never
    redirected to: the consent page shows its own error, as always.
  - `GET /v1/oauth/app-info` (what the consent page reads) and
    `POST /v1/oauth/authorize` (consent) answer `403`
    `{ "error": { "code": "mcp_client_not_allowed", "message": "…" } }`, and
    no code is issued. The consent page forwards the client's `resource` to
    both.
  - `POST /v1/oauth/token` answers `400`
    `{ "error": "unauthorized_client", "error_description": "…" }`, so a code
    issued before the client was refused gets no token.
- A developer app that is not listed and does not ask for MCP signs in as
  before; its token works on the REST API and is refused on the MCP endpoint.
- Dynamic registration answers `403 dcr_disabled` for MCP clients.

The `resource` parameter is read only for this rule: it is never stored, and
a token is not tied to a resource. With no list set it is ignored, as before.

### The assertion exchange: tokens for a deployment's own application {#assertion-exchange}

A deployment whose own application already signs its people in (its chat
application, say, which is also the identity provider of the deployment's
[external SSO](sso.md)) can let that application's **server** obtain an MCP
access token for any of those people **without a consent screen**: it sends a
signed assertion naming the person to the token endpoint and gets a token
back (the RFC 7523 JWT-bearer grant). The operator turns it on for one listed
client; see [the deployment guide](deployment.md#mcp-without-a-consent-click-the-assertion-exchange)
for the settings and what they mean for the deployment's security.

Where it is off — on every deployment that has not turned it on, and for every
client but the one it was turned on for — the token endpoint answers this grant
exactly as it answers a grant type it does not know (`400`
`{"error":"invalid_request","error_description":"Invalid input: expected \"authorization_code\""}`),
and `/.well-known/oauth-authorization-server` lists only `authorization_code`
in `grant_types_supported`. Where it is on, that list also names
`urn:ietf:params:oauth:grant-type:jwt-bearer`.

**The request.** `POST /v1/oauth/token`, form-encoded (JSON works too), from
your server only:

| Parameter | |
|-----------|-|
| `grant_type` | `urn:ietf:params:oauth:grant-type:jwt-bearer` |
| `assertion` | The signed assertion (below). In the body, never in the URL. |
| `client_id`, `client_secret` | The client the exchange is on for. A confidential client: the secret is required. |
| `resource` | The MCP endpoint the token is for, exactly as this deployment states it: `MCP_PUBLIC_URL` + `/mcp`, or on a deployment that serves [MCP by path](deployment.md#mcp-by-path-no-dedicated-mcp-host) the endpoint on the host you call the token endpoint through (`https://<host>/v1/mcp`). A trailing slash is ignored; nothing else is. |
| `scope` | Optional, space-separated. Never wider than the client's `scopesRequested`, and never a [consent-only scope](#consent-only-scopes): a request naming `editor:read` or `editor:write` is refused with `invalid_scope`. Omitted = all of the client's `scopesRequested` but the consent-only ones. |

A complete example, every value made up:

```http
POST /v1/oauth/token HTTP/1.1
Host: app.example.com
Content-Type: application/x-www-form-urlencoded

grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer
&client_id=app_0123456789abcdef0123456789abcdef
&client_secret=sec_example-not-a-real-secret
&assertion=<the signed assertion>
&resource=https%3A%2F%2Fmcp.example.com%2Fmcp
&scope=jobs%3Aread%20assets%3Aread
```

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Cache-Control: no-store
Pragma: no-cache

{
  "access_token": "ndr_app_<64 hex characters>",
  "token_type": "Bearer",
  "scope": "jobs:read assets:read",
  "expires_in": 3600
}
```

The token is an ordinary app token for that person and your client: send it
as `Authorization: Bearer …` to the MCP endpoint. It lives one hour (the
operator may set 5 minutes to 24 hours, `expires_in` says which). There is no
refresh token: exchange again whenever you need one — before the token
expires, or when a call answers `401`.

**The assertion.** A JWT your server signs with HS256 and the provider's
`secret` (the same secret as the provider's sign-in assertions), carrying:

| Claim | |
|-------|-|
| `aud` | The provider's **`exchangeAudience`** — never its sign-in `audience`. An assertion whose `aud` names the sign-in audience (alone or beside the exchange one) is refused here, and an exchange assertion is refused by the sign-in. |
| `exp`, `iat` | A short lifetime: `exp − iat` no longer than the provider's `maxLifetimeSeconds` (default 300 seconds). A minute or two is plenty. |
| `jti` | Unique per assertion. Each `jti` is accepted **once**, across the sign-in and the exchange alike. |
| `email`, `email_verified`, `sub` | The person, per the provider's `claimMap`. The account is resolved by exactly the rules of the sign-in ([account-linking rules](sso.md#account-linking-rules)): a person with no account yet gets one when `email_verified` is `true`, as on their first sign-in. |

Signing one in Node with `jose`:

```typescript
import { SignJWT } from "jose"
import { randomUUID } from "node:crypto"

// The provider's secret and exchangeAudience, from your server's own settings.
const key = new TextEncoder().encode(process.env.NODARO_SSO_SECRET!)

async function nodaroMcpToken(person: { id: string; email: string }) {
  const assertion = await new SignJWT({ email: person.email, email_verified: true, sub: person.id })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(process.env.NODARO_EXCHANGE_AUDIENCE!)
    .setIssuedAt()
    .setExpirationTime("2m")
    .setJti(randomUUID())
    .sign(key)

  const res = await fetch("https://app.example.com/v1/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      client_id: process.env.NODARO_CLIENT_ID!,
      client_secret: process.env.NODARO_CLIENT_SECRET!,
      assertion,
      resource: "https://mcp.example.com/mcp",
    }),
  })
  if (!res.ok) throw new Error(`exchange refused: ${res.status} ${await res.text()}`)
  return (await res.json()) as { access_token: string; expires_in: number }
}
```

**Errors.** RFC 6749 error bodies, `{ "error": "…", "error_description": "…" }`:

| HTTP | `error` | When |
|------|---------|------|
| 400 | `invalid_request` | A part is missing (the `assertion`, say) |
| 401 | `invalid_client` | No `client_secret`, or the wrong one. Checked before the assertion is read, so a refused request spends nothing. |
| 400 | `invalid_target` | `resource` missing, or not this deployment's MCP endpoint (the description names the endpoint) |
| 400 | `invalid_scope` | A `scope` the client may not request, or a consent-only scope (`editor:read`, `editor:write`), which an exchange never grants. Also when the client declares no scope a token could carry. |
| 400 | `invalid_grant` | The assertion: bad signature, wrong `aud`, expired, lifetime over the cap, no `jti`, no email, or already used — the description says which. Or no account: the person cannot be signed in by the provider's assertions (an unverified address with no account, an existing account the linking rules do not adopt, a blocked account), or revoked your app (below). Every account outcome has the same description, so the endpoint never tells whether an account exists. |
| 429 | `slow_down` | Too many exchanges from your network or for your client in a minute (300 each); wait `Retry-After` seconds |
| 503 | `temporarily_unavailable` | The exchange cannot be checked right now; try again |
| 500 | `server_error` | The token could not be issued |

There is no `unsupported_grant_type` or `unauthorized_client` here: an
exchange that is off — on the deployment, or for your client (not named for
it, no longer on the MCP client list, suspended) — answers as any unknown
grant does (above).

**What the person sees.** Settings → Connected apps lists your app with
"Connected through your sign-in". If they revoke it there, its tokens stop at
once and the exchange **does not** give you a new one for them
(`invalid_grant`): only their own consent — the authorization-code flow above,
for the same client — reconnects it.

## 4. Scope vocabulary

There are 16 scopes total. The canonical list is `OAUTH_SCOPES` in
[`packages/shared/src/oauth-scopes.ts`](https://github.com/nodaroai/app.nodaro.ai/blob/main/packages/shared/src/oauth-scopes.ts)
— the server validates against it and `@nodaro/sdk` types `DeveloperAppScope` from it.

| Scope | What it grants | Routes gated today |
|-------|----------------|--------------------|
| `workflows:read` | Read the user's workflows | `GET /v1/projects/:projectId/workflows`, `GET /v1/workflows`, `GET /v1/workflows/:id`, `GET /v1/workflows/:id/export`; the user's published apps: `GET /v1/apps/mine`, `GET /v1/apps/by-workflow/:workflowId`, `GET /v1/apps/favorites` and `GET /v1/apps/browse?favoritesOnly=true` (each also takes `apps:read`), `GET /v1/apps/:appId/analytics` (and `/analytics/runs`) and `GET /v1/apps/:appId/earnings`; the creator's monetization: `GET /v1/user/earnings`, `GET /v1/user/monetization-defaults` |
| `workflows:write` | Create and modify workflows | `POST /v1/projects/:projectId/workflows`, `POST /v1/workflows`, `PATCH /v1/workflows/:id`, `DELETE /v1/workflows/:id`, `POST /v1/workflows/import`, `POST /v1/workflows/:parentId/sub-workflows`; publishing and changing apps: `POST /v1/apps/publish`, `PATCH` / `DELETE /v1/apps/:appId`, `POST /v1/apps/:appId/restore`, `POST /v1/apps/favorite`; `PUT /v1/user/monetization-defaults` |
| `workflows:execute` | Run workflows on the user's behalf | `POST /v1/workflows/:id/run`; running a published app and changing its run history: `POST /v1/app/:slug/run`, `POST /v1/app/:slug/runs`, `PATCH` / `DELETE /v1/app/:slug/runs/:runId`, `POST /v1/app/:slug/runs/:runId/resume`, `/render-final` and `/restore`, `DELETE /v1/app/:slug/runs/:runId/permanent`; running a published component: `POST /v1/component/execute`; reading the runs it starts (`GET /v1/app/:slug/runs`, `GET /v1/app/:slug/runs/:runId` and `GET /v1/me/archived-runs`, which also take `jobs:read` or `assets:read`); the MCP `run_app`, `delete_app_run`, `run_component` and `render_final` tools; the prompt-wizard MCP tools |
| `jobs:read` | Read job status and results | `GET /v1/jobs/status`, `GET /v1/jobs/:id`, `GET /v1/jobs/:id/status`, `GET /v1/jobs`, `POST /v1/jobs/batch-status`; `GET /v1/app/:slug/runs`, `GET /v1/app/:slug/runs/:runId` and `GET /v1/me/archived-runs` (any of this, `assets:read` or `workflows:execute`) |
| `assets:read` | Read the user's uploaded assets | `GET /v1/saved-posts`, `POST /v1/saved-posts/lookup`, `GET /v1/competitors` (and `/:id`, `/cards`), `GET /v1/collections` (and `/:id`, `/:id/records`, `/:id/export`), `GET /v1/palettes` and `GET /v1/moodboards` (and `/:id`); `GET /v1/app/:slug/runs`, `GET /v1/app/:slug/runs/:runId` and `GET /v1/me/archived-runs` (any of this, `jobs:read` or `workflows:execute`); the MCP character / location / gallery read tools, `get_app_run`, `list_saved_posts`, `list_competitors`, `competitor_cards`, `list_collections`, `read_collection`, `list_palettes` and `list_moodboards`; the user's own voices: `GET /v1/voice-clones` and the MCP `list_saved_voices` |
| `assets:write` | Add, change and delete items in the user's library (uploads, characters, saved posts, collections, palettes, moodboards, node presets) | creating, restoring and deleting characters, creatures, objects and locations; community clones; `POST /v1/saved-posts`, `PATCH` / `DELETE /v1/saved-posts/:id`, `POST` / `PATCH` / `DELETE /v1/competitors`, `POST /v1/competitor-discover`, `POST` / `PATCH` / `DELETE /v1/collections` (and `/:id/records`), `POST /v1/palettes`, `PATCH` / `DELETE /v1/palettes/:id`, `POST /v1/moodboards`, `PATCH` / `DELETE /v1/moodboards/:id`; the node-preset writes (`POST /v1/node-presets`, `PATCH` / `DELETE /v1/node-presets/:id`, `POST /v1/node-presets/import` and `/reorder`, `POST` / `DELETE /v1/node-presets/favorites`, `POST /v1/node-preset-groups`, `PATCH` / `DELETE /v1/node-preset-groups/:id`); the MCP upload / entity write tools, `save_post`, `add_competitor`, `add_collection_record`, `save_palette`, `save_moodboard`, `save_node_preset`, `delete_node_preset` and `favorite_node_preset`; the user's own voices: `POST /v1/voice-clones/from-design`, `PATCH` / `DELETE /v1/voice-clones/:id` and the MCP `save_designed_voice` |
| `credits:read` | See the user's credit balance | (reserved) |
| `apps:read` | Read published apps | the user's own apps: `GET /v1/apps/mine`, `GET /v1/apps/by-workflow/:workflowId`, `GET /v1/apps/favorites` and `GET /v1/apps/browse?favoritesOnly=true` (each also takes `workflows:read`); the MCP `list_apps` and `get_app_inputs` tools |
| `pipelines:read` | Read the user's Story-to-Video pipelines | `GET /v1/pipelines/*` |
| `pipelines:execute` | Run / branch pipeline stages | `POST /v1/pipelines/:id/branch` and run routes |
| `pipelines:approve` | Approve pipeline stage output | pipeline approval routes; the scene-helper routes (`POST /v1/pipelines/:id/entities/:sceneId/helpers/*`) |
| `presets:read` | Read the user's saved node presets | `GET /v1/node-presets`, `GET /v1/node-presets/favorites`, `GET /v1/node-preset-groups`; the MCP `list_node_presets` / `get_node_preset` tools. The built-in catalog (`GET /v1/node-presets/factory`) is public and needs no scope; the MCP `list_node_presets` tool still requires `presets:read` because it mixes in the caller's own presets. Writing presets needs `assets:write` |
| `workspaces:read` | See the workspaces the user belongs to | the MCP `list_workspaces` tool |
| `workspaces:write` | Choose which workspace the app works in | the MCP `select_workspace` tool |
| `editor:read` | Read the user's video editor projects and the timeline open in their editor, and let the app show itself in that editor and point at what it reads. None of this changes the project: that needs `editor:write` | the video-editor project reads: `GET /v1/editor-projects`, `GET /v1/editor-projects/:id` and `GET /v1/editor-projects/:id/file` (Nodaro Cloud; [§18b](api-integration.md#18b-video-editor-projects-cloud-edition)); the MCP editor-session tools that read: `open_editor_session`, `get_editor_session`, `close_editor_session`, `editor_get_timeline`, `editor_get_frames`; and the ones that show the app's agents in the editor: `editor_set_crew`, and `editor_show` without an edit; and `editor_get_run`, which follows an Edit with AI run; and `editor_get_export`, which follows an export (only where the deployment lists `export`); and `list_editor_projects` and `get_editor_project`, which list all of the user's editor projects and read one without an open tab: its versions, the names of its media and, only when asked, its file with every address removed (Nodaro Cloud; the crew and show tools only where the deployment's [`EDITOR_AGENT_FEATURES`](deployment.md) lists `crew`, `editor_get_run` only where it lists `runs`, and the two project tools only where it lists `projects`; see [Editor session tools](mcp/tools.md#editor-session-tools)) |
| `editor:write` | Edit the user's video editor projects, and start paid edits the user confirms in the editor | with `editor:read`, every other video-editor project route: `POST /v1/editor-projects`, `PATCH` / `DELETE /v1/editor-projects/:id`, `POST /v1/editor-projects/:id/claim` and `/release`, `PUT` / `PATCH /v1/editor-projects/:id/file`, `POST /v1/editor-projects/:id/versions` and `/versions/:n/restore` (Nodaro Cloud; a project the app saves or restores may name media only from the user's library on the deployment's storage, and every media file it adds must be the user's own, see [What an OAuth app may save](api-integration.md#what-an-oauth-app-may-save)); and the MCP editor-session tools that change the timeline: `editor_apply_edits`, `editor_undo`, `editor_add_media`, and `editor_show` with an edit; and the ones that quote, start, answer and stop an Edit with AI run within the spending limit the user allows in the editor: `editor_run_ai_edit`, `editor_answer_run`, `editor_stop_run` (only where the deployment's [`EDITOR_AGENT_FEATURES`](deployment.md) lists `runs`); and the ones that start and cancel an export of the open project to the user's Media, which the user allows once per session in the editor: `editor_export`, `editor_cancel_export` (only where it lists `export`) |

`GET /v1/app/:slug`, the public app loader, needs no scope. Scopes apply to
OAuth app tokens only: session tokens and personal API tokens are not
scope-checked, so the user's own full-access personal API token (one without
a workflow limit) reaches the video-editor project routes as the user does. The exception is the MCP editor-session
tools: a personal API token is never given the two `editor:*` scopes on MCP,
so those tools are only for an app the user authorized.

<a id="consent-only-scopes"></a>**Consent-only scopes.** `editor:read` and
`editor:write` let an app work in the editor the person has open in their
browser, so they reach a token only through the person's own click on the
consent screen:

- The [assertion exchange](#assertion-exchange) never grants them. A request
  that names one is refused (`400 invalid_scope`), and an exchange that names
  no scope leaves them out, whatever scopes the client declares.
- A client that [registers itself](#dynamic-client-registration-dcr) without
  naming scopes is not registered for them; it names them to be.
- A personal API token, a [plugin connection](#plugin-connect-handshake-figma)
  and Nodaro's own in-app assistants never hold them.

A person has one grant per app, and the latest grant decides its scopes. A
token's consent-only scopes also depend on how the token was issued, which
each token records: `authorization_code` for a token from the consent screen
or a plugin connection, `urn:ietf:params:oauth:grant-type:jwt-bearer` for one
from the exchange. A token recorded as `authorization_code` uses every scope
of the grant; a token recorded as anything else, or whose record cannot be
read, uses the grant's scopes without the consent-only ones. Tokens issued
before the record existed are recorded as `authorization_code`. So a client
that both obtains tokens by the exchange and asks the person's consent works
like this:

- An exchange for that person keeps, in the grant, the consent-only scopes
  the person allowed on the consent screen. The app's consent-screen tokens
  keep the editor, its exchanged tokens never have it, whatever the order of
  the two.
- A later consent sets the grant to what the person allows then, editor
  included or not, for every token of the app.
- Revoking the app in **Settings → Connected apps** ends every token of the
  grant, both kinds.

Connected apps lists the grant as the person allowed it. Changing the scopes
an app declares (`PATCH /v1/developer-apps/:id`) changes no existing grant.

A person's own session cannot write their grants directly through the
database API: the grant table is read-only for it, and every change goes
through Nodaro's routes (consent, Connected apps, Connected instances).

> **Honest disclosure:** most scopes gate real routes today —
> `workflows:read`, `workflows:write`, `workflows:execute`, `jobs:read`,
> `apps:read`, the three `pipelines:*` scopes, `assets:read`, `assets:write`,
> `presets:read`, the two `workspaces:*` scopes and the two `editor:*`
> scopes. Only one is a reserved name that future routes will gate:
> `credits:read`. The two `workspaces:*` scopes and the two `editor:*` scopes
> are never added to a grant made before they existed: the user reconnects the
> app to grant them. Request scopes only if you actually intend to use them —
> minimal scope sets earn user trust.

**Managing published apps (`/v1/apps/*`).** With an OAuth app token,
publishing and changing apps needs `workflows:write`: `POST /v1/apps/publish`,
`PATCH` / `DELETE /v1/apps/:appId`, `POST /v1/apps/:appId/restore`, and the
favorite toggle `POST /v1/apps/favorite`. Reading the user's own apps and their
numbers needs `workflows:read`: `GET /v1/apps/mine`,
`GET /v1/apps/by-workflow/:workflowId` and `GET /v1/apps/favorites` (these three
also take `apps:read`, as the MCP `list_apps` tool does),
`GET /v1/apps/:appId/analytics` (and `/analytics/runs`) and
`GET /v1/apps/:appId/earnings`, and the creator's monetization: `GET
/v1/user/earnings` and `GET /v1/user/monetization-defaults` need
`workflows:read`, `PUT /v1/user/monetization-defaults` needs `workflows:write`.
The marketplace catalog `GET /v1/apps/browse`
and `GET /v1/apps/by-slug/:slug/latest-version` need no scope, except that
`GET /v1/apps/browse?favoritesOnly=true` (the user's favorites) needs
`workflows:read` or `apps:read`.

The exact scope description shown to the user on the consent screen is
defined in [`frontend/src/app/oauth/authorize/page.tsx`](https://github.com/nodaroai/app.nodaro.ai/blob/main/frontend/src/app/oauth/authorize/page.tsx).

## 5. Step 2: Build the redirect URL

When the user clicks "Connect to Nodaro", redirect their browser to:

```text
https://nodaro.example.com/oauth/authorize?
  client_id=app_<32hex>&
  redirect_uri=https://yourapp.com/oauth/callback&
  response_type=code&
  scope=workflows:read+workflows:execute&
  state=<random_csrf_token>
```

Required query parameters:

- **`client_id`** — your app's clientId from the registration modal.
- **`redirect_uri`** — must EXACTLY match one of your registered
  redirect URIs (byte-for-byte). The backend rejects mismatches with
  HTTP 400 `invalid_redirect_uri`.
- **`response_type=code`** — only `code` is supported. Other values
  cause the frontend to refuse to render the consent screen.
- **`scope`** — space-separated (or `+`-separated; both are accepted)
  list of scope strings. Must be a subset of the app's
  `scopes_requested`.
- **`state`** — opaque CSRF token, generated per-authorization on your
  server and stored in a session cookie. The backend echoes `state`
  unchanged on the redirect back. **Always verify it matches** before
  exchanging the code.

Generating `state` server-side:

```typescript
import { randomBytes } from "node:crypto"

// In your /connect handler:
const state = randomBytes(32).toString("hex")
req.session.oauthState = state

const url = new URL("https://nodaro.example.com/oauth/authorize")
url.searchParams.set("client_id", process.env.NODARO_CLIENT_ID!)
url.searchParams.set("redirect_uri", "https://yourapp.com/oauth/callback")
url.searchParams.set("response_type", "code")
url.searchParams.set("scope", "workflows:read workflows:execute")
url.searchParams.set("state", state)
res.redirect(url.toString())
```

If the user cancels (clicks "Cancel" on the consent screen), Nodaro
redirects to `redirect_uri?error=access_denied&error_description=User+cancelled&state=<your_state>`
— treat this as a non-error UX outcome, not a server fault.

The consent screen checks `redirect_uri` against the registered list before
it renders (`GET /v1/oauth/app-info?client_id=&redirect_uri=`). An
unregistered URI gets an error page and no redirect at all, on Cancel as
much as on Allow (RFC 6749 §3.1.2.4).

## 6. Step 3: Exchange code for token

After the user clicks **Allow**, Nodaro redirects the browser to:

```text
https://yourapp.com/oauth/callback?code=ndr_code_<48hex>&state=<your_state>
```

The code format is `ndr_code_` followed by 48 hex chars.

**Step 1 in your callback handler: verify `state`.** If it doesn't
match the value you stored when generating the redirect URL, abort the
flow — this is the OAuth defense against CSRF.

**Step 2: exchange the code on your server.** Never put this call in
the browser — `client_secret` would leak to anyone with devtools.

### Using the SDK

```typescript
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

// The token endpoint is public (auth is via client_id + client_secret in
// the body), so we pass an empty token here.
const client = createClient({
  baseUrl: "https://nodaro.example.com",
  auth: new StaticTokenAuth(""),
})

const tokens = await client.oauth.exchangeCode({
  client_id: process.env.NODARO_CLIENT_ID!,
  client_secret: process.env.NODARO_CLIENT_SECRET!,
  code: req.query.code as string,
  redirect_uri: "https://yourapp.com/oauth/callback",
})

// tokens.access_token  — "ndr_app_<64hex>"
// tokens.scope         — space-separated granted scopes (subset of requested)
// tokens.expires_in    — 7776000 (seconds = 90 days)
// tokens.token_type    — "Bearer"
```

### Using curl

```bash
curl -X POST https://nodaro.example.com/v1/oauth/token \
  -H "Content-Type: application/json" \
  -d '{
    "grant_type": "authorization_code",
    "client_id": "app_...",
    "client_secret": "sec_...",
    "code": "ndr_code_...",
    "redirect_uri": "https://yourapp.com/oauth/callback"
  }'
```

Response (snake_case per RFC 6749):

```json
{
  "access_token": "ndr_app_<64hex>",
  "token_type": "Bearer",
  "scope": "workflows:read workflows:execute",
  "expires_in": 7776000
}
```

> **Codes are one-shot.** RFC 6749 mandates a code can be redeemed at
> most once. A second attempt returns HTTP 400 `invalid_grant`.
> Codes also expire 10 minutes after issue — design your callback
> handler to redeem immediately, not lazily.

### Public clients (PKCE)

Mobile apps, SPAs, and CLI tools cannot keep a `client_secret`. Use PKCE
([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)) instead. **S256 is
the only supported method** — `plain` is rejected with HTTP 400
`invalid_request`.

1. **Before the redirect**, generate a high-entropy `code_verifier` and
   derive `code_challenge = base64url(SHA256(code_verifier))`.
2. **On the authorize request (§5)**, add `code_challenge` and
   `code_challenge_method=S256` to the query string:

   ```text
   https://nodaro.example.com/oauth/authorize?
     client_id=app_<32hex>&
     redirect_uri=https://yourapp.com/oauth/callback&
     response_type=code&
     scope=workflows:read+workflows:execute&
     state=<random_csrf_token>&
     code_challenge=<base64url_sha256>&
     code_challenge_method=S256
   ```

3. **On the token exchange (this section)**, send `code_verifier`
   instead of `client_secret`:

   ```bash
   curl -X POST https://nodaro.example.com/v1/oauth/token \
     -H "Content-Type: application/json" \
     -d '{
       "grant_type": "authorization_code",
       "client_id": "app_...",
       "code": "ndr_code_...",
       "redirect_uri": "https://yourapp.com/oauth/callback",
       "code_verifier": "<original_verifier>"
     }'
   ```

`client_secret` is optional for the PKCE path. Confidential clients may
send both — the server verifies whichever is present (and both, if both
are supplied).

### Plugin connect handshake (Figma)

A plugin that runs inside another app — the Nodaro plugin for Figma — cannot
take the redirect above: its UI is an iframe with no address of its own, so
`?code=` has nowhere to land. Nodaro offers a second shape for exactly that
case, the one a TV uses to sign into a streaming service. The plugin opens a
short-lived session, sends the user to the ordinary consent screen, and polls
the session until the user has allowed access. Nothing is pasted, and no token
ever travels through a URL.

```text
POST /v1/oauth/plugin/session          { "client": "figma" }
  -> { sessionId, pollKey, userCode, authorizeUrl, expiresIn }

GET  /v1/oauth/plugin/callback?code=…&state=…    (the consent screen's redirect)
  -> a page asking the user to type the plugin's code

POST /v1/oauth/plugin/confirm          state=…&code=…   (that page's form)
  -> "Connected", or the form again, or "cancelled" after five wrong codes

GET  /v1/oauth/plugin/session/:id      header: X-Plugin-Poll-Key: <pollKey>
  -> { status: "pending" } | { status: "denied" }
  -> { status: "granted", token, tokenType, scope, expiresIn }   (once)
```

1. The plugin calls `POST /v1/oauth/plugin/session`. It gets three things:
   `sessionId`, which doubles as the OAuth `state` and is treated as public;
   `pollKey`, which stays in the plugin and is what authorises a read; and
   `userCode`, an eight-character code the plugin shows the user.
2. The plugin opens `authorizeUrl` in the user's browser — the normal
   `/oauth/authorize` consent screen, already carrying the plugin's
   `client_id`, `redirect_uri`, `scope` and the session as `state`.
3. The user allows or declines. The consent screen redirects the browser to
   `/v1/oauth/plugin/callback`. On a decline the session is settled and the
   page says so. On an allow, the code is redeemed and the consent held —
   only for a live session, only if the code was issued to the plugin's own
   app, only with exactly the plugin's scopes, and never with a PKCE
   challenge this flow did not set — and the page asks for the code the
   plugin is showing.
4. The user types the code (`POST /v1/oauth/plugin/confirm`). This is what
   ties the person who pressed Allow to the plugin that asked: a connect link
   forwarded to someone else dead-ends, because that someone never sees the
   sender's code. Five wrong codes settle the session as denied.
5. The plugin polls with the poll key. `pending` until the code is confirmed;
   `granted` exactly once, carrying an `ndr_app_…` access token minted at that
   read — the session is claimed atomically and deleted in the same call, so
   Redis never holds a bearer token and two overlapping polls cannot both be
   minted one. A wrong poll key answers `404`, the same as an unknown session.
   Sessions live ten minutes.

The token is an ordinary developer-app token (§7), granted the scopes
`jobs:read`, `assets:read`, `assets:write` and `credits:read`, and revocable
like any other (§9).

**Operator setup.** The plugin connects through a developer app the operator
registers once — in the dashboard or with `POST /v1/developer-apps` — whose
redirect URIs include this deployment's `<PUBLIC_URL>/v1/oauth/plugin/callback`
and whose requested scopes include the four above. Its `client_id` goes into
`FIGMA_PLUGIN_OAUTH_CLIENT_ID` (see [deployment](./deployment.md)). Unset,
every plugin connect route answers `503 plugin_connect_not_configured`; a
registration that is missing the callback or a scope answers
`503 plugin_connect_misconfigured` and names what is missing in the server log.

## 7. Step 4: Use the token

Configure a per-user client with the access token:

```typescript
import { createClient, StaticTokenAuth } from "@nodaro/sdk"

const userClient = createClient({
  baseUrl: "https://nodaro.example.com",
  auth: new StaticTokenAuth(tokens.access_token),
})

// Now every call acts as the authorizing user, scoped to what they granted:
const projects = await userClient.projects.list()
const workflows = await userClient.workflows.list(projects.data[0].id)
const job = await userClient.workflows.run(workflows.data[0].id)
```

Tokens live **90 days** (`expires_in: 7776000` seconds). After expiry,
calls return HTTP 401 — at which point you re-prompt the user with a
fresh `/oauth/authorize` redirect.

There are no refresh tokens in the MVP. This is a deliberate tradeoff
(see [§13](#13-differences-from-rfc-6749)).

## 8. Storing tokens

A few rules:

- **Server-side only.** Never put `access_token` in browser
  localStorage, sessionStorage, or in a cookie that JavaScript can read
  (`HttpOnly` is fine if you're using the cookie purely for your own
  app's session, not for forwarding to Nodaro).
- **Encrypt at rest** if your platform supports it. Nodaro stores a
  SHA-256 hash of the token, not the plaintext, so a database leak on
  your side is the only way the bearer token can escape.
- **One token per (user, app, latest consent).** If a user re-consents
  for the same app, the authorization row is upserted (per-user-per-app
  uniqueness on `developer_app_authorizations`) and a new token is
  minted. Old tokens remain valid until they expire or are revoked, so
  track which tokens are in active use to avoid leaks.
- **Don't share tokens between users.** Each token authenticates a
  specific Nodaro user; using one user's token in another user's
  context is an authorization bug.

## 9. Revocation

Per RFC 7009, the revoke endpoint always returns HTTP 200 — even for
unknown tokens. This prevents an attacker from probing token validity.

```typescript
await client.oauth.revoke(tokens.access_token)
// → { success: true }
```

Or via curl:

```bash
curl -X POST https://nodaro.example.com/v1/oauth/revoke \
  -H "Content-Type: application/json" \
  -d '{ "token": "ndr_app_..." }'
```

Server-side, this sets `revoked_at` on the token row. Subsequent API
calls with the revoked token return HTTP 401.

**Users can also revoke from the Nodaro UI**, under **Settings →
Connected apps** (`/settings/connected-apps`). It lists every app and AI
assistant (MCP client) with access to their account — its kind, when it
was connected, when it was last used and the scopes it holds — with a
revoke button on each. Revoking there ends the grant and every token
issued under it at once. Treat 401 errors as "the user revoked" →
re-prompt for consent.

The screen reads two routes, for a signed-in browser session only (an
app token cannot list or revoke the grants it lives under):

| Method | Path | Returns |
|--------|------|---------|
| `GET` | `/v1/me/connected-apps` | `{ apps: [{ authorizationId, name, kind, homepageUrl, scopes, connectedAt, lastUsedAt }] }` — `kind` is `user` (a developer app), `first_party_mcp`, `dynamic_mcp` (an MCP client that registered itself; it chose its own name) or `community_instance` (a self-hosted install) |
| `POST` | `/v1/me/connected-apps/:authorizationId/revoke` | `{ ok: true }`; 404 when the grant is not the caller's or is already revoked |

A browser app built on the SDK reads and revokes them with
[`client.connectedApps()`](./sdk-reference.md#clientconnectedapps) and
[`client.revokeConnectedApp(authorizationId)`](./sdk-reference.md#clientrevokeconnectedappauthorizationid),
with the user's own session (`supabaseAuth`). An API key or app token gets
401 "Sign in required" from both, so neither the CLI nor the MCP server offers
them.

When to call `revoke()` from your code:

- User logs out of your app (revoke their Nodaro token along with
  their session).
- User deletes their account on your platform.
- User hits "Disconnect Nodaro" in your app's settings.

## 10. Common errors

OAuth-specific errors returned by the token endpoint:

| HTTP status | Body | When | What to do |
|-------------|------|------|------------|
| 400 | `{ "error": "invalid_request", "error_description": "..." }` | Malformed body, missing field | Fix request shape |
| 401 | `{ "error": "invalid_client", "error_description": "Unknown client" }` | `client_id` doesn't match any registered app | Check `client_id` env var |
| 401 | `{ "error": "invalid_client", "error_description": "Bad client_secret" }` | `client_secret` wrong (often: rotated and old one cached) | Pull the latest secret; restart your service |
| 400 | `{ "error": "invalid_grant", "error_description": "Code expired, used, or redirect_uri mismatch" }` | Code >10 min old, redeemed twice, or `redirect_uri` doesn't match the one used at authorize | Re-prompt user; ensure URIs are byte-for-byte identical |
| 400 | `{ "error": "unauthorized_client", "error_description": "..." }` | The deployment lists its MCP clients; this one is not listed and asks for MCP | Connect through the client the deployment set up |

Authorize-endpoint errors (returned to the frontend, NOT redirected):

| HTTP status | Body | When | What to do |
|-------------|------|------|------------|
| 400 | `{ "error": { "code": "invalid_redirect_uri", "message": "..." } }` | `redirect_uri` not in app's registered list | Add the URI in `/settings/developer-apps` |
| 400 | `{ "error": { "code": "invalid_scope", "message": "Scope X not in app's scopes_requested" } }` | Requested a scope outside `scopes_requested` | Edit the app to widen `scopes_requested` |
| 404 | `{ "error": { "code": "invalid_client", "message": "Unknown client_id or app suspended" } }` | `client_id` unknown or app status ≠ active | Verify `client_id`; check the app isn't suspended |
| 403 | `{ "error": { "code": "mcp_client_not_allowed", "message": "..." } }` | The deployment lists its MCP clients and this one is not listed, and it asks for MCP | Connect through the client the deployment set up — see [above](#deployments-that-list-their-mcp-clients) |

API-endpoint errors when using the access token:

| HTTP status | Body | When | What to do |
|-------------|------|------|------------|
| 401 | `{ "error": { "code": "unauthorized" } }` | Token expired, revoked, or malformed | Re-prompt user via `/oauth/authorize` |
| 403 | `{ "error": { "code": "insufficient_scope", "message": "Missing required scope: workflows:execute", "missingScope": "workflows:execute" } }` | Token doesn't carry the scope the route requires | Re-do `/oauth/authorize` with broader `scope` — the existing authorization will be widened |
| 403 | `{ "error": { "code": "mcp_client_not_allowed", "message": "..." } }` | On the MCP endpoint of a deployment that lists its MCP clients: the token's client is not listed (or the bearer is not a client's token) | Connect through the client the deployment set up |

The SDK surfaces the 403 case as `ForbiddenError` with a typed
`missingScope` field:

```typescript
import { ForbiddenError } from "@nodaro/sdk"

try {
  await userClient.workflows.run(workflowId)
} catch (err) {
  if (err instanceof ForbiddenError && err.missingScope) {
    // Redirect the user back to /oauth/authorize with the broader scope set.
    redirectToConsent({ scopes: [...currentScopes, err.missingScope] })
    return
  }
  throw err
}
```

## 11. Security checklist

Before going to production, verify each item:

- [ ] **HTTPS everywhere.** Nodaro instance, your app, and every
      redirect URI must be `https://`. `http://localhost` is OK only
      for local dev.
- [ ] **`state` parameter** is generated per-authorization, stored in
      a session cookie, and verified on the callback.
- [ ] **`client_secret` is server-side only.** Never bundled into a
      browser app, never logged, never echoed in error messages.
- [ ] **Secret rotation** is documented in your runbook. Rotate at
      least once a year, or immediately on any suspicion of leak.
- [ ] **Redirect URIs are limited** to your own domains. No catch-all
      patterns. (Nodaro doesn't support wildcards anyway, but the
      principle is to register only what you actually use.)
- [ ] **Scope minimization.** Don't request scopes you don't use yet —
      add them when you build the feature that needs them.
- [ ] **Token revocation on logout.** When a user signs out of your
      app, call `client.oauth.revoke()` so their Nodaro token can't
      be replayed.
- [ ] **`ForbiddenError(missingScope)` handling.** Catch the SDK error
      and offer the user a one-click re-consent flow, not a generic
      "permission denied" page.

## 12. Testing locally

The fastest end-to-end test loop:

1. **Run a local Nodaro** via the community-edition docker-compose
   (see [Community Edition Quickstart](./community-edition-quickstart.md)).
   This gives you `http://localhost:3000` — Caddy serves the frontend and
   proxies all `/v1/*` API requests to the backend on its internal port.

2. **Register an app** at
   `http://localhost:3000/settings/developer-apps`:
   - Redirect URI: `http://localhost:8080/cb`
   - Scopes: `workflows:read`, `workflows:execute`, `jobs:read`

3. **Run a tiny callback server** on port 8080:

   ```typescript
   import express from "express"
   import { createClient, StaticTokenAuth } from "@nodaro/sdk"

   const app = express()

   app.get("/cb", async (req, res) => {
     const client = createClient({
       baseUrl: "http://localhost:3000",
       auth: new StaticTokenAuth(""),
     })
     const tokens = await client.oauth.exchangeCode({
       client_id: process.env.NODARO_CLIENT_ID!,
       client_secret: process.env.NODARO_CLIENT_SECRET!,
       code: req.query.code as string,
       redirect_uri: "http://localhost:8080/cb",
     })
     res.json(tokens)
   })

   app.listen(8080)
   ```

4. **Hit the authorize URL** in your browser:

   ```
   http://localhost:3000/oauth/authorize?
     client_id=app_...&
     redirect_uri=http://localhost:8080/cb&
     response_type=code&
     scope=workflows:read+workflows:execute&
     state=test123
   ```

5. **Click Allow.** The callback fires; the tiny server echoes the
   token JSON to the browser.

6. **Use the token** to call a real route — for example,
   `GET /v1/projects/<id>/workflows`. Confirm you get 200 with data.

## 13. Differences from RFC 6749

Where Nodaro intentionally simplifies or extends the standard:

- **PKCE supported (RFC 7636).** Public clients (mobile, SPA, CLI tools)
  that cannot securely hold a `client_secret` should use PKCE instead:
  include `code_challenge` (SHA-256 of your verifier, base64url-encoded)
  and `code_challenge_method=S256` on the authorize redirect, then send
  `code_verifier` at token exchange in place of `client_secret`. The
  server performs timing-safe `SHA256(code_verifier) == code_challenge`
  verification. Confidential clients (server-to-server with a stored
  `client_secret`) may use either path; if both `code_challenge` and
  `client_secret` are present the server verifies both.
- **No refresh tokens.** Access tokens last 90 days. When they
  expire, re-prompt the user. The tradeoff is simplicity (one token
  type, one storage path, one expiry policy) at the cost of a
  consent-screen interruption every quarter. (A token from the
  [assertion exchange](#assertion-exchange) lasts an hour by default;
  the application simply exchanges again.)
- **The JWT-bearer grant (RFC 7523) only where a deployment turns it on,
  and only for the client it names** — the [assertion
  exchange](#assertion-exchange). Everywhere else it is answered as an
  unknown grant type (`invalid_request`, as before), not
  `unsupported_grant_type`; the assertion is HS256 with a shared secret,
  not a public-key signature.
- **`POST /v1/oauth/revoke` always returns 200** per RFC 7009 —
  including for tokens that don't exist. This prevents an attacker
  from probing whether a guessed token string is valid.
- **Custom token format.** RFC 6749 doesn't mandate a format for
  bearer tokens; Nodaro uses `ndr_app_<64hex>` so leaked tokens are
  trivially greppable in logs and source repos. Token type is still
  `Bearer`.
- **Custom code format.** Authorization codes are `ndr_code_<48hex>`,
  10-minute TTL, single-use.
- **Strict redirect-URI matching.** No wildcards, no path-prefix
  matching — only byte-for-byte equality against the registered list.
  This is a deliberate hardening over the RFC's looser language.
- **Token endpoint accepts both `application/json` and
  `application/x-www-form-urlencoded`.** RFC 6749 §4.1.3 specifies only
  form-encoding; Nodaro additionally accepts JSON (consistent with the
  rest of the API and easier for SDK callers). Standard OAuth clients
  that post form-encoded bodies work unchanged — `client_secret_post` is
  advertised in the discovery metadata.

## 14. Social network sign-ins (operators)

This section is about the other direction: a Nodaro deployment signing its
users in to a social network so it can publish for them. Each network needs
its own app credentials on the server (see
[Deployment → Social network apps](./deployment.md#2b-2-social-network-apps-optional-per-network));
`GET /v1/social/providers` links a network that is not set up yet to its
part of this section (`setupHint`).

### Instagram (no Facebook needed) {#instagram-standalone}

The `instagram-standalone` network connects an Instagram professional
account (Business or Creator) with Meta's **Instagram API with Unified
Login**: Facebook Login for Business with a login configuration. The person
signs in with their Instagram account, or with Facebook if that is how they
manage it. No Facebook Page is needed.

**Server settings.** `NODARO_CHAT_APP_ID` (the Meta app id),
`NODARO_CHAT_APP_SECRET` (its secret) and `NODARO_CHAT_CONFIG_ID` (the id of
the login configuration). The network is listed as unavailable until all
three are set.

**Redirect URI.** `https://YOUR-DOMAIN/v1/social/callback/instagram-standalone`,
registered in the Meta app under **Valid OAuth Redirect URIs**.

**The flow:**

1. The connect popup opens Meta's dialog. The login configuration carries
   the permissions, so the URL has `config_id` instead of `scope`:

   ```
   https://www.facebook.com/v25.0/dialog/oauth?
     client_id=NODARO_CHAT_APP_ID&
     config_id=NODARO_CHAT_CONFIG_ID&
     redirect_uri=https://YOUR-DOMAIN/v1/social/callback/instagram-standalone&
     response_type=code&
     state=<one-time state>
   ```

   The configuration grants `instagram_basic`,
   `instagram_content_publish`, `instagram_manage_comments` and
   `instagram_manage_messages`.

2. Meta redirects back with `code` and `state`. The server checks the state
   and exchanges the code at
   `https://graph.facebook.com/v25.0/oauth/access_token` (with
   `client_id`, `client_secret`, `redirect_uri` and `code`). The answer is
   a Business Integration System User token, which **does not expire**:
   there is nothing to refresh. If Meta later refuses it (the person
   removed the app's access), the account is marked to connect again.

3. The server lists the Instagram accounts the person shared with
   `GET https://graph.facebook.com/v25.0/me/assigned_instagram_accounts`.
   One account connects at once; with several, the popup shows an account
   picker and the person chooses one. None answers with a message asking
   them to connect again and choose their Instagram account.

4. Once connected, the server subscribes the account to the app's webhook
   (`POST /{ig-user-id}/subscribed_apps`) so that
   [Instagram auto-replies](./instagram-auto-replies.md) receive its
   comments and messages.

Publishing goes through `graph.facebook.com` with the Instagram account's
id: photos, videos, carousels and stories.

**Data deletion requests.** Meta's Data Deletion Request and Deauthorize
callbacks (`POST /v1/social/meta/data-deletion`,
`POST /v1/social/meta/deauthorize`) accept a `signed_request` from either
Meta app and name the person by their app-scoped user id. This network's
token belongs to the business's system user, so the connection's
`root_internal_id` is that system user, not the person. At connect time the
server therefore also reads the token with
`GET /debug_token?input_token=...` (under the app's own app token) and keeps
the `user_id` it names in the connection's `metadata.meta_user_ids`; the
Connect Facebook Page login below adds the ids its token names to each
account a Page was linked to. A deletion request removes every Meta
connection whose `root_internal_id` or `metadata.meta_user_ids` holds the
id, plus any connection of this network whose Instagram account id is the
id. Removing a connection removes its auto-reply rules, replies, events and
linked Page. When nothing matches, the callback still answers with a status
URL and confirmation code, and the status page says no connection was held
instead of claiming a deletion. A connection made before this was added has
no `meta_user_ids` until it is connected again (or a Page is connected for
it).

#### Connect Facebook Page {#instagram-standalone-pages}

An Instagram account that is linked to a Facebook Page gets its messages
through the Page: Meta delivers them only once the app is also subscribed on
the Page, with the Page's own token. **Connect Facebook Page** (in Instagram
auto-replies) is a second login of the same network, on the same app and the
same redirect URI, with a second login configuration.

**Server settings.** `NODARO_CHAT_PAGES_CONFIG_ID` (the Pages login
configuration) on top of the three above; without it the login is not
offered (`400 provider_not_configured`).

1. `GET /v1/social/auth-url?platform=instagram-standalone&variant=pages`
   returns Meta's dialog with `config_id=NODARO_CHAT_PAGES_CONFIG_ID` and
   the same `redirect_uri`; the one-time state remembers the variant.
2. The callback exchanges the code as above (a Business Integration System
   User token) and lists the Pages the person shared:
   `GET /me/accounts?fields=id,name,access_token,instagram_business_account`,
   or `GET /me/assigned_pages` and then `GET /{page-id}?fields=access_token,...`
   for each.
3. Each Page whose Instagram account is one the person connected here is
   linked to that account, with its Page token encrypted at rest, and
   subscribed with `POST /{page-id}/subscribed_apps` (fields `messages`,
   `messaging_postbacks`, `feed`). A Page linked to no connected account
   is left out and named in the popup. The account's rules keep working as
   they are; nothing is added to the network's list of connections.
4. From then on the account's private replies and messages are sent from
   the Page (`POST /{page-id}/messages` with the Page token); public replies
   under Instagram comments stay on the account. A Page token that expires
   or is refused marks the Page to connect again.

---

For the SDK methods used in this doc, see the
[OAuth section of the SDK Reference](./sdk-reference.md#oauth). For the
broader API, see [SDK Quickstart](./sdk-quickstart.md).
