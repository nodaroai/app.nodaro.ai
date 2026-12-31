import { createHash } from "node:crypto"
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify"
import { internalSecretMatches } from "../lib/internal-caller.js"
import { supabase } from "../lib/supabase.js"
import { config } from "../lib/config.js"
import { warmAdminCache } from "../lib/admin-check.js"
import { firstHeaderValue } from "../lib/request-helpers.js"
import { resolveApiToken } from "../lib/api-token-resolver.js"
import { MCP_PATH_DEFAULT, surfaceSsoOnly } from "../lib/surface-profile.js"
import { mcpServedPath } from "../lib/mcp-lane-addresses.js"
import { deploymentPayerActive, deploymentPayerId } from "../lib/deployment-payer.js"
import {
  BILLING_KEY_PREFIX,
  ipInAnyCidr,
  resolveBillingKey,
  touchBillingKeyLastUsed,
} from "../lib/billing-key-resolver.js"
import { clientAddress } from "../lib/client-address.js"
import { ACCESS_BLOCKED_BODY, isUserBlocked } from "../lib/access-blocks.js"
import { SSO_APP_METADATA_KEY } from "../lib/sso-linking.js"
import { markHostRequest } from "../lib/job-submission-context.js"
import { isOperatorSession } from "../lib/operators-only.js"
import { appTokenScopes } from "../lib/app-token-scopes.js"
import { isMissingColumnError } from "../lib/postgrest-errors.js"

/**
 * Extend Fastify request with auth data.
 * After the auth hook runs, request.userId and request.userRole are available.
 */
declare module "fastify" {
  interface FastifyRequest {
    userId?: string
    userRole?: string
    isAppRun?: boolean
    /** True only when the request authenticated via the internal-orchestrator
     *  shared secret (X-Internal-Orchestrator-Secret). Server-internal-only
     *  routes (e.g. the credit reserve/commit/refund primitives) gate on this so
     *  a user JWT / API token can't drive them directly. */
    isInternalCall?: boolean
    creditReservation?: import("./credit-guard.js").CreditReservation
    /** Set by the video routes' credit-identifier preHandler (see
     *  {@link import("../lib/video-request-norm.js").VideoRequestNorm}) so `computeCredits`
     *  prices the same normalized aspect/resolution/duration the CHECK used. */
    videoNorm?: import("../lib/video-request-norm.js").VideoRequestNorm
    /** Set by the video routes' credit-identifier preHandler: the provider,
     *  duration and resolution the run will generate at, judged by the credit
     *  guard against the free-credit video limits. Other routes fall back to
     *  their body's own `provider`/`duration`/`resolution`. `extend`: the run
     *  extends a video (Extend Video), refused as an extension whatever model
     *  its provider names. `resolutionFixed`: the route has no resolution
     *  setting (an entity motion clip), so its refusal does not ask for one. */
    freeVideoRequest?: { provider: string; duration?: number | string | null; resolution?: string | null; videoSize?: string | null; extend?: boolean; audioDriven?: boolean; resolutionFixed?: boolean; referenceRun?: import("@nodaro/shared/models").VideoRunReferenceInputs }
    /** RAW per-reference-video ffprobe durations (seconds), in request order,
     *  set by the video routes' `validateRefVideoDurationPreHandler` BEFORE
     *  creditGuard runs. A FAILED probe is carried as `NaN`, never dropped:
     *  `checkRefVideoDurations` ignores it (a probe blip must not 400 a valid
     *  run) while the pricing helper still charges the 15s worst case for that
     *  clip, so reusing this array instead of re-probing cannot lower the
     *  reservation. Present only for providers in
     *  VIDEO_REF_VIDEO_DURATION_LIMITS that sent reference videos. */
    refVideoDurationsSec?: number[]
    /** An audio-to-video run's measured and priced driving clip (catalog
     *  `drivingAudio`, LTX 2.5 Fast), set by the video routes'
     *  `drivingAudioPreHandler` BEFORE creditGuard: the identifier, the
     *  reservation and the queued length all read it, never a length the body states. */
    drivingAudio?: import("../lib/driving-audio-measure.js").DrivingAudioMeasure & { readonly ok: true }
    /** What Generate Video's voiced run leaves out of its request (an end frame
     *  its model cannot take), set by the route's `voicedRunPreHandler` for the
     *  answer's `warnings`; absent when nothing is left out. */
    voicedRunWarnings?: readonly { readonly code: string; readonly message: string }[]
    /** The voice add-on (BASE credits) in the price of a voiced Generate Video
     *  run, set by the route's `computeCredits` as it prices the hold: the job
     *  carries it, and it is what comes off when the clip is delivered without
     *  its voice. Absent when no price was computed (credits off). */
    voicedAudioAddonHeld?: number
    /** The validated Seedance draft a `seedance-2-5-hd` finalize names, set by
     *  `/v1/video-upscale`'s preHandler BEFORE creditGuard, so the credit id and
     *  the reserved amount are priced from the SOURCE job, never the body. */
    seedanceDraftFinalize?: import("../lib/seedance-draft-finalize.js").SeedanceDraftFinalizePlan
    /** A Topaz upscale's measured plan (target + hold units), set by
     *  `/v1/video-upscale`'s preHandler BEFORE creditGuard. */
    topazVideoUpscale?: import("../lib/topaz-video-plan.js").TopazVideoUpscalePlan
    /** A Nodaro Video Upscale's measured plan (tier, billed seconds), set by
     *  `/v1/video-upscale`'s preHandler BEFORE creditGuard. */
    nodaroVideoUpscale?: import("../lib/nodaro-video-upscale-plan.js").NodaroVideoUpscalePlan
    /** A Topaz Rhea upscale's measured plan (factor, target, billed seconds), set by
     *  `/v1/video-upscale`'s preHandler BEFORE creditGuard. */
    topazRheaUpscale?: import("../lib/topaz-rhea-plan.js").TopazRheaUpscalePlan
    /** A Topaz image upscale's output size in the provider's units, set by
     *  `/v1/edit-image`'s preHandler BEFORE creditGuard. */
    topazImageSizeUnits?: number
    /** A Nodaro Image Upscale's stored, measured image, set by `/v1/edit-image`'s
     *  preHandler BEFORE creditGuard (lib/nodaro-image-upscale-lane.ts): the id
     *  the run reserves (its output's tier, else the hold) and what the job
     *  carries (the stored URL, its bytes, the output's pixels). */
    nodaroImageUpscale?: { creditId: string; stamp: Record<string, unknown> }
    /** Set by `POST /v1/quote` before it runs a route's pre-checks: a pre-check
     *  that would store something (the copy helper) checks it without storing. */
    quoteOnly?: boolean
    /** The source photo's size, read ONCE by `/v1/image-to-image`'s preHandler
     *  BEFORE creditGuard when it can change what the run sends ("auto" that
     *  keeps the photo's shape, a masked edit that follows its photo), so the
     *  credit check and the handler's reservation price the same size. `null`
     *  when it was read and could not be known; absent when it was not read. */
    imageSourceSize?: import("@nodaro/shared/model-catalog").SourceImageSize | null
    /** The picture a run follows the size of (an edit on "auto", or with no
     *  ratio, of a model that renders its source at the source's own size),
     *  stored on this install and read by the credit guard's `beforePricing`
     *  step, by the caller's own link (lib/auto-source-input.ts). The check,
     *  the reservation and the send read it, so they see one file. */
    imageAutoSources?: Map<string, import("../lib/auto-source-input.js").AutoSourceStored>
    storageSnapshot?: import("./credit-guard.js").StorageSnapshot
    /** SHA-256 fingerprint of (req.url + stable-stringified body), set by
     *  creditGuard for anti-double-click dedup. Route handlers should write
     *  it to the `input_fingerprint` column on the jobs INSERT. */
    inputFingerprint?: string
    /** Race-proof idempotency key resolved by creditGuard. When the client
     *  sends an `Idempotency-Key` header, this holds that value; otherwise
     *  it falls back to the SHA-256 fingerprint. Route handlers pass this
     *  to `insertWithIdempotencyKey` so the DB UNIQUE constraint on
     *  `(user_id, idempotency_key)` (migration 163) closes the duplicate-
     *  execution race that any read-then-write dedup leaves open. */
    idempotencyKey?: string
    /** Set by route-level pre-handlers that ffprobe an input before credit
     *  reservation, so creditGuard.computeCredits can pick a duration bucket
     *  without re-probing (video-sfx, pitch-tempo). Server-side only: never
     *  read from, or mirrored onto, the body a client sends. */
    probedDuration?: number
    /** The price row a measuring pre-handler resolved for what it probed
     *  (video-sfx: the held row of the measured clip). Server-side only, as
     *  `probedDuration`: the guard and the handler read it, never the body. */
    probedCreditId?: string
    /** Set when the request is authenticated via a developer-app OAuth token. */
    appAuthorization?: {
      appId: string
      authorizationId: string
      scopes: readonly string[]
      /** Registration kind of the app behind this token (developer_apps.kind).
       *  "community_instance" = a self-hosted Nodaro connecting via
       *  cloud-connect — gets the free-tier daily-cap exemption and the
       *  per-instance monthly spend cap. */
      appKind?: string
      /** Per-instance monthly spend cap (credits); null/undefined = uncapped. */
      monthlySpendCapCredits?: number | null
    }
    /** Which credential kind authenticated this request. Distinguishes a
     *  browser-session JWT from the developer credentials (personal API token,
     *  app OAuth token, internal secret) — the spend-surface guard treats any
     *  non-JWT kind as a programmatic caller regardless of Origin. Unset on
     *  public routes and legacy body-userId fallbacks. */
    authKind?: "internal" | "app_token" | "api_token" | "jwt" | "billing_key"
    /** Set when the request is authenticated via a BILLING INTEGRATION KEY
     *  (`ndr_bill_<64hex>`) — the machine credential for the deployment's
     *  billing surface. Carries the key's identity, never its bearer, so a
     *  write made through one can be attributed to the credential rather than
     *  only to the account. Present only on a deployment that configures a
     *  billing payer; unset everywhere else. */
    billingKey?: { id: string; name: string; readOnly: boolean }
    /** Pool-aware spend-surface mode (D1 v2), stamped by creditGuard Step 0:
     *  true = consumer-surface browser session while the flag is on. Payg
     *  resolution happens downstream (check/reserve/RPC self-gate). */
    webFreeMode?: boolean
  }
}

// ---------------------------------------------------------------------------
// Token verification cache (5-min TTL, keyed by last 32 chars of token)
// ---------------------------------------------------------------------------

interface CachedAuth {
  userId: string
  role: string | null
  expiresAt: number
}

const AUTH_CACHE_TTL_MS = 300_000 // 5 minutes
const authCache = new Map<string, CachedAuth>()

function cacheKey(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 32)
}

function getCached(token: string): CachedAuth | undefined {
  const key = cacheKey(token)
  const entry = authCache.get(key)
  if (!entry) return undefined
  if (Date.now() >= entry.expiresAt) {
    authCache.delete(key)
    return undefined
  }
  return entry
}

function setCache(token: string, userId: string, role: string | null): void {
  const key = cacheKey(token)
  authCache.set(key, { userId, role, expiresAt: Date.now() + AUTH_CACHE_TTL_MS })

  // Evict stale entries periodically (keep cache bounded)
  if (authCache.size > 5000) {
    const now = Date.now()
    for (const [k, v] of authCache) {
      if (now >= v.expiresAt) authCache.delete(k)
    }
  }
}

/**
 * Invalidate auth cache entries for a specific user.
 * Call this when admin role changes to force re-verification.
 */
export function invalidateAuthCache(userId: string): void {
  for (const [key, entry] of authCache) {
    if (entry.userId === userId) authCache.delete(key)
  }
}

// ---------------------------------------------------------------------------
// Public route whitelist — no auth required
// ---------------------------------------------------------------------------

/**
 * `bearer: true` marks a route the hook lets through that still checks a
 * bearer itself (the MCP transport's OAuth, the API-token lane). Every other
 * public route needs no credential at all — what the OpenAPI document tells
 * callers (`isAnonymousRoute`).
 *
 * `ownKey: true` marks a route that takes one kind of key alone, which this hook
 * does not know: nothing that comes in the header is looked up here, so the
 * request is nobody's and no guess at one costs a lookup.
 *
 * A route is matched by its exact `path`, by `prefix`, or — for one path
 * parameter among private siblings — by `pattern`, a whole-path expression
 * (`path` then only names it).
 */
const PUBLIC_ROUTES: { method?: string; path: string; prefix?: boolean; pattern?: RegExp; bearer?: true; ownKey?: true }[] = [
  { path: "/health" },
  // Version + update availability — presence data only, same class as /health.
  { path: "/v1/version" },
  // Self-host install health screen (route registers only when !isCloud()).
  // Public BY DESIGN: a broken Supabase config breaks login itself, so the
  // screen that diagnoses it cannot require a session. Booleans only.
  { method: "GET", path: "/v1/setup/status" },
  // Community cloud-connect OAuth callback (Phase 4a): a browser redirect
  // from the cloud consent page — carries the one-shot code, no session
  // header possible. The code + the stored client secret ARE the auth; the
  // route only ever exchanges and stores server-side.
  { method: "GET", path: "/v1/nodaro-connect/callback" },
  { method: "GET", path: "/v1/gallery" },
  // Model catalog: public availability info (same stance as MCP list_models).
  { method: "GET", path: "/v1/models" },
  // The model makers and their published marks: the same public facts.
  { method: "GET", path: "/v1/model-makers" },
  // The content rights declaration: the text a person confirms before a link
  // is imported, the same for everyone; a client shows it before any sign-in.
  { method: "GET", path: "/v1/content-rights/declaration" },
  // The public complaints form (routes/content-complaints.ts): a complainant
  // has no account here. The statements it shows, the submission, and the
  // one-time link that proves the complainant's email.
  { method: "GET", path: "/v1/content-complaints/statements" },
  { method: "POST", path: "/v1/content-complaints" },
  // The acquisition journey's page intake (ee/routes/journey.ts): a visitor
  // has no account yet. A signed-in session that sends it still resolves.
  { method: "POST", path: "/v1/journey/collect" },
  // Which privacy choices this visitor is asked for (ee/routes/consent-region.ts): before any account.
  { method: "GET", path: "/v1/consent/region" },
  // A show or an answer of the privacy popup, counted with no identifier (ee/routes/consent-count.ts): before any account.
  { method: "POST", path: "/v1/consent/count" },
  // A visitor step of a Nodaro site, counted once a day without an identifier (ee/routes/site-step.ts):
  // before any account, and a signed-in page may add its session.
  { method: "POST", path: "/v1/site/step" },
  { method: "GET", path: "/v1/content-complaints/verify" },
  // The built-in ("factory") preset catalog: the deployment's own list, the
  // same for every caller and holding no user data, so a client app can show
  // it to visitors who are not signed in and ask for a login only when they
  // generate. Exact path, GET only — a user's OWN presets (`/v1/node-presets`,
  // `/favorites`, the groups) stay behind a credential.
  { method: "GET", path: "/v1/node-presets/factory" },
  // Its categories (each group's name, shelf, count and first picture): derived from that same catalog.
  { method: "GET", path: "/v1/node-presets/factory/groups" },
  // The Nodaro Keepers shelf (ee/routes/keepers.ts, multi-user editions; a
  // community install has no such route and answers 404): the deployment's shared
  // catalog of characters / creatures / locations / objects — display fields
  // only, the same for every caller, so a guest browses it and is asked to
  // sign in only when they use one. Exact path, GET only — copying one
  // (`/copy`) and curating it stay behind a credential.
  { method: "GET", path: "/v1/keepers/catalog" },
  // The published Trends catalog (ee/routes/trends.ts, Cloud): the catalog, its
  // tags and a trend's page — published versions only, built field by field,
  // so a guest sees every trend and is asked to sign in only to run one. GET
  // only. The page is ONE slug segment (migration 549's shape) and never
  // `runs` or `tags` (no slug can be either: migrations 549 and 555): the
  // caller's runs (`/runs`, `/runs/:jobId`), estimate, run and favorite stay
  // behind a credential.
  { method: "GET", path: "/v1/trends" },
  { method: "GET", path: "/v1/trends/tags" },
  { method: "GET", path: "/v1/trends/:slug", pattern: /^\/v1\/trends\/(?!(?:runs|tags)$)[a-z0-9][a-z0-9-]{0,63}$/ },
  // Video Remake's Style choice per engine (ee/routes/cast-swap-style-choice.ts,
  // Cloud): whether people choose a direct run's style or an admin forced one —
  // the same answer for every caller, no user data, so a guest's page hides its
  // Style control too. Exact path (and its /v1/cast-swap alias), GET only: every
  // other Video Remake route stays behind a credential.
  { method: "GET", path: "/v1/video-remake/style-choice" },
  { method: "GET", path: "/v1/cast-swap/style-choice" },
  // Whether a Video Remake page shows its Advanced options
  // (ee/routes/cast-swap-advanced.ts, Cloud): one switch an admin sets — the
  // same answer for every caller, no user data, so a guest's page shows or
  // hides them too. Exact path (and its /v1/cast-swap alias), GET only: every
  // other Video Remake route stays behind a credential.
  { method: "GET", path: "/v1/video-remake/advanced" },
  { method: "GET", path: "/v1/cast-swap/advanced" },
  // Video Remake's art styles (ee/routes/cast-swap-art-styles.ts, Cloud): the
  // styles its picker offers, each with its name and preview clip — a catalog
  // read, the same answer for every caller, no user data, so a guest's menu
  // lists them too. Exact path (and its /v1/cast-swap alias), GET only: every
  // other Video Remake route stays behind a credential.
  { method: "GET", path: "/v1/video-remake/art-styles" },
  { method: "GET", path: "/v1/cast-swap/art-styles" },
  // Video Remake's before-and-after previews (ee/routes/video-remake-previews.ts,
  // Cloud): the clips the tools pages and menus show, with their copy — the
  // same answer for every caller, no user data, so a guest's page shows them
  // too. Exact path (and its /v1/cast-swap alias), GET only: every other Video
  // Remake route stays behind a credential.
  { method: "GET", path: "/v1/video-remake/previews" },
  { method: "GET", path: "/v1/cast-swap/previews" },
  { method: "GET", path: "/v1/gallery/items" },
  { path: "/v1/gallery/report" },
  // Public share-by-link read of an OPT-IN-shared workflow (studio /example/:id).
  // The handler only returns workflows with settings.studio.shared === true.
  { method: "GET", path: "/v1/public/workflows/", prefix: true },
  // Cine share links (/s/:id): GET is public BY DESIGN — the opaque id is the
  // capability; the handler 404s private shots for non-owners (shots.ts).
  { method: "GET", path: "/v1/shots/", prefix: true },
  // Share links (routes/shares.ts, migration 680): the public reads of a link
  // to a result, a session or a project. The 43-character token is the
  // capability; the handler answers 404 for a link that is unknown, turned off,
  // or whose item is gone or may not be shown. GET only — turning a link on or
  // off (`/v1/shares`) stays behind a credential.
  { method: "GET", path: "/v1/public/shares/", prefix: true },
  // A share link's card (routes/share-card.ts): the HTML its own address,
  // `/s/<token>`, answers through the bundled proxy, for link previews. Any
  // method, so a preview reader's HEAD is answered like its GET; the route is
  // GET (and Fastify's HEAD) only, and answers what the JSON read answers.
  { path: "/og/s/", prefix: true },
  // A workflow's view link (routes/workflow-views.ts, migration 691): the
  // read-only canvas, its downloadable copy and its preview card. The
  // 43-character token is the capability; an unknown or turned-off link is a
  // 404. GET only — turning a link on or off (`/v1/workflows/:id/view-link`)
  // stays behind a credential. The card answers any method, like `/og/s/`.
  { method: "GET", path: "/v1/workflow-views/", prefix: true },
  { path: "/og/view/", prefix: true },
  { path: "/v1/download", prefix: true },
  { path: "/v1/billing/stripe-webhook" },
  // B2: deployment-level billing surface — no per-user data, must answer tokenless
  // (login/marketing surfaces + the community-smoke probe). /v1/billing/account
  // stays authed (it reads req.userId).
  { method: "GET", path: "/v1/billing/surface" },
  // The plans and credit packs on sale, with their prices (Cloud only; ee
  // billing routes): a pricing page's data, the same for every caller — no
  // per-user data, so it must answer tokenless. Exact path, GET only.
  { method: "GET", path: "/v1/billing/plans" },
  // The pricing page's data (Cloud only; ee/routes/pricing-page.ts): the plans
  // and packs as above, the models the cards list with what each plan makes of
  // them, and the facts the page states — the same for every caller, no
  // per-user data. Exact path, GET only.
  { method: "GET", path: "/v1/billing/pricing-page" },
  { method: "POST", path: "/v1/billing/pricing-step" },
  // The accessibility statement's report form (Cloud only; ee route): someone
  // who cannot use the site cannot be asked to sign in to report it. Exact
  // path, POST only; rate-limited per network in the route.
  { method: "POST", path: "/v1/accessibility/report" },
  { path: "/v1/image-proxy" },
  // Bundled overlay fonts for the canvas preview — static, immutable, no user data.
  { method: "GET", path: "/v1/fonts", prefix: true },
  // Past builds' styling files (routes/site-assets.ts) — public like the site's own
  // /assets/*; HEAD too, since a probe reads headers only.
  { method: "GET", path: "/v1/site-assets/", prefix: true },
  { method: "HEAD", path: "/v1/site-assets/", prefix: true },
  { path: "/v1/credits/model-cost" },
  { path: "/v1/credits/model-costs" },
  { path: "/v1/download-video/progress", prefix: true },
  { method: "GET", path: "/v1/voices" },
  { method: "GET", path: "/v1/voices/library" },
  // How many library voices each category / tone / language has (routes/
  // voice-library-facets.ts): the same public, cached read as the listing —
  // a picker shows the counts before anyone signs in. Exact path, GET only.
  { method: "GET", path: "/v1/voices/library/facets" },
  // A voice's preview served from this site (routes/voices.ts, on with
  // VOICE_PREVIEW_PROXY): an <audio src> sends no bearer, so the signed address
  // the lists hand out is the credential, checked by the route before anything
  // is fetched (lib/voice-preview-proxy.ts). One voice-id segment; HEAD too,
  // since a probe reads headers only.
  { method: "GET", path: "/v1/voices/:voiceId/preview", pattern: /^\/v1\/voices\/[A-Za-z0-9_-]{1,64}\/preview$/ },
  { method: "HEAD", path: "/v1/voices/:voiceId/preview", pattern: /^\/v1\/voices\/[A-Za-z0-9_-]{1,64}\/preview$/ },
  // HeyGen catalog: read-only avatar/voice data; published apps render pickers
  // for anonymous viewers, so these MUST be public (auth would 401 them).
  { method: "GET", path: "/v1/heygen/avatars" },
  { method: "GET", path: "/v1/heygen/avatars/private" },
  { method: "GET", path: "/v1/heygen/voices" },
  { path: "/v1/webhooks", prefix: true },
  { method: "POST", path: "/v1/telegram/webhook/", prefix: true },
  { method: "GET", path: "/v1/social/callback", prefix: true },
  // Instagram webhook (Nodaro Chat app): Meta calls it with no session of ours.
  // GET is the verify-token handshake; POST is authenticated by its
  // X-Hub-Signature-256 HMAC (routes/instagram-webhook.ts).
  { method: "GET", path: "/v1/instagram/webhook" },
  { method: "POST", path: "/v1/instagram/webhook" },
  // Meta privacy callbacks: server-to-server POSTs from Meta with no session of
  // ours. The HMAC over META_APP_SECRET is the auth (same shape as the Stripe
  // webhook); the status page is reached by a signed one-off code.
  { method: "POST", path: "/v1/social/meta/data-deletion" },
  { method: "POST", path: "/v1/social/meta/deauthorize" },
  { method: "GET", path: "/v1/social/meta/data-deletion/status" },
  // Between-steps account picker: the popup posts the one-time Redis token
  // (10-min TTL, consumed once) — the token IS the auth, like /v1/webhooks.
  { method: "POST", path: "/v1/social/connect/finalize" },
  // External SSO (B6): the assertion exchange + provider metadata. Public BY
  // DESIGN — the caller is signed OUT (that is the point of logging in), and
  // the assertion (a signed, aud-bound, single-use JWT) IS the auth, verified
  // in routes/sso.ts. Namespace is EXCHANGE + METADATA only; never mount an
  // authed route under /v1/sso/. Trailing slash is deliberate (matches
  // /v1/sso/providers and /v1/sso/:provider, not a hypothetical /v1/ssoX).
  { method: "GET", path: "/v1/sso/", prefix: true },
  { method: "GET", path: "/v1/present/", prefix: true },
  { method: "GET", path: "/v1/app/", prefix: true },
  { method: "GET", path: "/og/app/", prefix: true },
  { method: "GET", path: "/v1/embed/", prefix: true },
  { method: "GET", path: "/v1/apps/browse" },
  { method: "GET", path: "/v1/templates/browse" },
  { method: "GET", path: "/v1/tutorials" },
  { method: "GET", path: "/v1/nodes" },
  { method: "GET", path: "/v1/picker-catalogs" },
  { method: "GET", path: "/v1/picker-catalogs/", prefix: true },
  // The composed catalog set in one call. Its docstring always said public,
  // and it must be: the browser fetches it at boot to REPLACE its bundled
  // catalogs with the deployment's curated ones, and the anonymous
  // presentation routes (/present, /app, /embed) render pickers too. Same
  // data as the per-type route above, one round trip.
  { method: "GET", path: "/v1/catalogs" },
  // Organization invitation preview (Cloud, organizations): the invitee is
  // signed OUT when they follow the link, and the page that tells them what
  // they were invited to must render before they sign in. The unguessable
  // token IS the auth, like /v1/webhooks; the route returns only what the
  // email already told them, with the address masked, and is rate-limited
  // per IP. Kept distinct from /v1/invitations/:id (revoke / resend), which
  // stays authenticated.
  { method: "GET", path: "/v1/invitations/by-token/", prefix: true },
  { method: "GET", path: "/v1/nodes/", prefix: true },
  { method: "GET", path: "/v1/openapi.json" },
  { method: "GET", path: "/v1/templates/", prefix: true },
  { method: "POST", path: "/v1/oauth/token" },
  { method: "POST", path: "/v1/oauth/revoke" },
  { method: "GET", path: "/v1/oauth/app-info" },
  { method: "POST", path: "/v1/oauth/register" },
  // GET /v1/oauth/authorize 302-redirects to the frontend consent UI.
  // OAuth-spec-compliant clients (Claude.ai etc) hit this without a Bearer
  // token, so the route must be public.
  { method: "GET", path: "/v1/oauth/authorize" },
  // Plugin connect handshake (routes/oauth-plugin-connect.ts): the plugin has
  // no session yet when it opens or polls, and the callback is a browser
  // landing from the consent screen. The poll route is a prefix because the
  // session id is a path segment — trailing slash deliberate, so
  // "/v1/oauth/plugin/session" (POST, exact) and lookalikes stay out.
  { method: "POST", path: "/v1/oauth/plugin/session" },
  { method: "GET", path: "/v1/oauth/plugin/session/", prefix: true },
  { method: "GET", path: "/v1/oauth/plugin/callback" },
  { method: "POST", path: "/v1/oauth/plugin/confirm" },
  { method: "GET", path: "/.well-known/oauth-authorization-server" },
  { method: "GET", path: "/.well-known/oauth-protected-resource" },
  // RFC 9728 §3.1 resource-specific variants. Cursor probes these FIRST
  // for a path-suffixed resource (mcp.nodaro.ai/mcp), and a 401 here causes
  // Cursor's MCP client to flap into needsAuth state and drop every scoped
  // tool from the catalog. Must be public for discovery to work.
  { method: "GET", path: "/.well-known/oauth-protected-resource/mcp" },
  { method: "GET", path: "/.well-known/oauth-authorization-server/mcp" },
  // /mcp must be "public" so a missing/invalid token falls through to the
  // route handler, which attaches the WWW-Authenticate Bearer challenge with
  // resource="https://mcp.nodaro.ai/mcp" — required by MCP clients (RFC 9728)
  // to discover OAuth via /.well-known/oauth-protected-resource.
  // Valid ndr_app_* and Supabase JWT tokens still resolve userId in the middleware
  // (per existing public-route token-handling logic).
  { method: "POST", path: "/mcp", bearer: true },
  { method: "GET", path: "/mcp", bearer: true },
  // The customer numbers for an admin's assistant (ee/routes/admin-assistant.ts):
  // the route takes a numbers key and nothing else, and checks it itself; this
  // hook knows no such key, so one is refused everywhere else.
  { method: "POST", path: "/v1/admin/mcp", bearer: true, ownKey: true },
  { method: "GET", path: "/v1/admin/mcp", bearer: true, ownKey: true },
  // Upload proxy: token in URL path is HMAC-signed and authoritative,
  // route validates internally. No bearer-token needed.
  { method: "PUT", path: "/v1/upload-proxy/", prefix: true },
  // Upload-handoff: a user-facing browser upload page + its multipart
  // receiver. Token in URL path is HMAC-signed and authoritative; the
  // user opens this from Claude's chat without being logged into Nodaro.
  { method: "GET", path: "/v1/upload-page/", prefix: true },
  { method: "POST", path: "/v1/upload-page/", prefix: true },
  // IMPORTANT: trailing slash is deliberate — "/v1/api/" matches "/v1/api/run", "/v1/api/schema", etc.
  // but NOT "/v1/api-tokens" (CRUD routes that require JWT auth).
  // These routes authenticate via Bearer token (API token), not JWT.
  { path: "/v1/api/", prefix: true, bearer: true },
]

function matchPublicRoute(method: string, url: string): (typeof PUBLIC_ROUTES)[number] | undefined {
  const path = url.split("?")[0] ?? url
  for (const route of PUBLIC_ROUTES) {
    if (route.method && route.method !== method) continue
    if (route.pattern) {
      if (route.pattern.test(path)) return route
    } else if (route.prefix ? path.startsWith(route.path) : path === route.path) {
      return route
    }
  }
  return mcpPathRoute(method, path)
}

/**
 * The MCP endpoint served by path (`mcp.byPath` in the surface profile,
 * routes/mcp.ts) and its two metadata documents (routes/well-known.ts):
 * public on exactly the terms `/mcp` and its `/.well-known/…/mcp` variants are
 * above — the endpoint POST and GET with the bearer checked by the route
 * itself, so a missing token gets the MCP challenge; the documents GET, no
 * credential — and only while the endpoint is served there
 * (`mcpServedPath`: the profile asks, MCP is on, PUBLIC_URL is set), at their
 * exact paths (never a prefix). Otherwise these are no rows at all, so every
 * other install's public set is the list above unchanged.
 */
function mcpPathRoute(method: string, path: string): (typeof PUBLIC_ROUTES)[number] | undefined {
  if (method !== "POST" && method !== "GET") return undefined
  if (!path.startsWith("/v1/") && !path.startsWith("/.well-known/")) return undefined
  const mcpPath = mcpServedPath()
  if (mcpPath === null) return undefined
  return mcpPathRows(mcpPath).find((row) => row.method === method && row.path === path)
}

/** The public rows path mode adds, for the path the deployment configured. */
function mcpPathRows(mcpPath: string): (typeof PUBLIC_ROUTES)[number][] {
  return [
    { method: "POST", path: mcpPath, bearer: true },
    { method: "GET", path: mcpPath, bearer: true },
    { method: "GET", path: `/.well-known/oauth-protected-resource${mcpPath}` },
    { method: "GET", path: `/.well-known/oauth-authorization-server${mcpPath}` },
  ]
}

function isPublicRoute(method: string, url: string): boolean {
  return matchPublicRoute(method, url) !== undefined
}

/** A route that takes no credential at all: public, and not one that checks a
 *  bearer itself. The OpenAPI document marks these `security: []`. */
export function isAnonymousRoute(method: string, url: string): boolean {
  const route = matchPublicRoute(method, url)
  return route !== undefined && route.bearer !== true
}

/** Test-only accessor for the private public-route matcher (the query-string
 *  strip lives inside `isPublicRoute`, so tests exercise the real path split). */
export function __isPublicRouteForTest(method: string, url: string): boolean {
  return isPublicRoute(method, url)
}

/** Test-only copy of every public-route row, for the guard that classifies
 *  what each one serves (`lib/__tests__/public-outputs-reads-totality.test.ts`). */
export function __publicRoutesForTest(): ReadonlyArray<{ method?: string; path: string; prefix?: boolean; pattern?: string; bearer?: true; ownKey?: true }> {
  // With the rows MCP by path adds (at its default path), so the guard
  // classifies them too, whether or not this process has the mode on.
  return [...PUBLIC_ROUTES, ...mcpPathRows(MCP_PATH_DEFAULT)].map(({ pattern, ...row }) => ({ ...row, ...(pattern ? { pattern: pattern.source } : {}) }))
}

// ---------------------------------------------------------------------------
// Auth hook registration
// ---------------------------------------------------------------------------

export function registerAuthHook(app: FastifyInstance): void {
  // Every request this app receives is registered, so a request object plugin
  // code later hands back (`tk.http.internalRequest`'s `request`) can be told
  // from one merely shaped like it (`hostRequestGrantOf`).
  app.addHook("onRequest", (req, _reply, done) => {
    markHostRequest(req)
    done()
  })
  app.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
    const publicRoute = matchPublicRoute(req.method, req.url)
    const isPublic = publicRoute !== undefined

    // Internal orchestrator calls: authenticate via shared-secret header, NOT req.ip.
    // (req.ip is unreliable behind the Caddy reverse proxy — every external request
    // arrives from 127.0.0.1 because Caddy proxies from localhost, which made the
    // previous IP-based check an auth bypass.)
    const internalSecretHeader = req.headers["x-internal-orchestrator-secret"]
    const hasInternalHeader =
      req.headers["x-internal-orchestrator"] !== undefined ||
      internalSecretHeader !== undefined
    if (hasInternalHeader) {
      const provided = firstHeaderValue(internalSecretHeader)
      if (!internalSecretMatches(provided)) {
        reply.status(403).send({
          error: { code: "forbidden", message: "Invalid internal orchestrator secret" },
        })
        return
      }
      req.isInternalCall = true
      req.authKind = "internal"
      const body = req.body as Record<string, unknown> | undefined
      if (body?.userId && typeof body.userId === "string") {
        req.userId = body.userId
      }
      // GET/DELETE injects have no body to carry userId — internal callers
      // (the MCP verbs) pass it via header instead. Same trust level as
      // `body.userId`: the secret above already grants impersonation, this
      // only extends it to bodyless methods. Body wins when both are sent.
      if (!req.userId) {
        const headerUser = firstHeaderValue(req.headers["x-internal-user-id"])
        if (typeof headerUser === "string" && headerUser.length > 0) {
          req.userId = headerUser
        }
      }
      if (firstHeaderValue(req.headers["x-app-run"]) === "true") {
        req.isAppRun = true
      }
      // Pool-aware spend-surface flag riding orchestrator-internal calls —
      // same trust model as X-App-Run (the internal secret above gates it).
      if (firstHeaderValue(req.headers["x-web-free-mode"]) === "true") {
        req.webFreeMode = true
      }
      return
    }

    const authHeader = req.headers.authorization
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined

    // Public routes: still try to resolve userId if a token is present (for optional auth)
    if (isPublic && !token) return
    // A route with a key of its own: of what else comes in the header nothing is looked up.
    if (publicRoute?.ownKey) return

    // --- OAuth access token path (developer apps) ---
    if (token?.startsWith("ndr_app_")) {
      const tokenHash = createHash("sha256").update(token).digest("hex")
      // The token's grant type says whether the consent screen issued it,
      // which decides its consent-only scopes (appTokenScopes, below). A
      // database without the column (migration 651) is read without it, and
      // its tokens then keep none of those scopes: fails closed, never a 401.
      const readToken = (withGrantType: boolean) =>
        withGrantType
          ? supabase
              .from("developer_app_tokens")
              .select(`
                id, authorization_id, expires_at, revoked_at, grant_type,
                developer_app_authorizations!inner ( id, app_id, user_id, scopes_granted, revoked_at, monthly_spend_cap_credits,
                  developer_apps!inner ( kind, owner_user_id ) )
              `)
              .eq("token_hash", tokenHash)
              .maybeSingle()
          : supabase
              .from("developer_app_tokens")
              .select(`
                id, authorization_id, expires_at, revoked_at,
                developer_app_authorizations!inner ( id, app_id, user_id, scopes_granted, revoked_at, monthly_spend_cap_credits,
                  developer_apps!inner ( kind, owner_user_id ) )
              `)
              .eq("token_hash", tokenHash)
              .maybeSingle()
      let { data, error: tokenReadError } = await readToken(true)
      if (tokenReadError && isMissingColumnError(tokenReadError)) ({ data } = await readToken(false))

      if (!data || data.revoked_at) {
        if (isPublic) return
        reply.status(401).send({ error: { code: "unauthorized", message: "Invalid or revoked token" } })
        return
      }
      if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) {
        if (isPublic) return
        reply.status(401).send({ error: { code: "unauthorized", message: "Token expired" } })
        return
      }
      const authRow = data.developer_app_authorizations as unknown as {
        id: string
        app_id: string
        user_id: string
        scopes_granted: string[]
        revoked_at: string | null
        monthly_spend_cap_credits: number | null
        developer_apps: { kind: string | null; owner_user_id: string | null } | null
      }
      if (authRow.revoked_at) {
        if (isPublic) return
        reply.status(401).send({ error: { code: "unauthorized", message: "Authorization revoked" } })
        return
      }
      // A developer's own app is frozen with its developer: other people's
      // tokens for it stop too. Only `user` apps — a dynamically registered
      // client (an MCP connector) records its first consenting user as owner,
      // and blocking that one person must not stop the client for anyone else.
      const appKind = authRow.developer_apps?.kind ?? "user"
      const appOwner = appKind === "user" ? (authRow.developer_apps?.owner_user_id ?? null) : null
      if (appOwner && (await isUserBlocked(appOwner))) {
        reply.status(403).send(ACCESS_BLOCKED_BODY)
        return
      }

      req.userId = authRow.user_id
      req.authKind = "app_token"
      req.appAuthorization = {
        appId: authRow.app_id,
        authorizationId: authRow.id,
        // The one place a grant becomes a token's scopes (lib/app-token-scopes.ts).
        scopes: appTokenScopes(authRow.scopes_granted, (data as { grant_type?: unknown }).grant_type),
        appKind: authRow.developer_apps?.kind ?? "user",
        monthlySpendCapCredits: authRow.monthly_spend_cap_credits ?? null,
      }

      // Touch last_used_at (fire-and-forget — could be throttled in a follow-up)
      supabase
        .from("developer_app_tokens")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", data.id)
        .then(() => {})

      return
    }

    // --- Billing integration key path (ndr_bill_<64hex>) ---
    //
    // BEFORE the personal-token branch, and it has to be: `ndr_bill_` also
    // starts with `ndr_`, so a branch placed after it would never be reached —
    // the bearer would resolve as an unknown personal token and 401.
    //
    // REGISTERED ONLY UNDER A DEPLOYMENT PAYER (R2). With no
    // `billing.payerAccount` this condition is false, the prefix is meaningless,
    // the keys table is never queried, and the bearer falls through to the line
    // below and is refused exactly as any other unknown `ndr_` string is today.
    //
    // THE PATH ALLOW-LIST IS THE POINT. The credential may administer and read
    // the billing surface and it may never generate, mint another credential or
    // buy — and that is enforced HERE, once, before any route handler runs,
    // rather than by every present and future route remembering to check. A
    // path outside `/v1/deployment-billing/` is refused whether or not the
    // route is public: `/mcp` IS public, and a refusal that deferred to the
    // public-route escape would let the MCP handler run anonymously with a
    // valid billing key in hand — which is the generate surface this credential
    // exists to be unable to reach.
    if (deploymentPayerActive() && token?.startsWith(BILLING_KEY_PREFIX)) {
      const key = await resolveBillingKey(token)
      if (!key) {
        if (isPublic) return
        // Unknown, revoked and expired answer identically, on purpose: the
        // refusal must not tell a caller whether a bearer was ever real.
        reply.status(401).send({
          error: { code: "unauthorized", message: "Invalid, revoked or expired billing key" },
        })
        return
      }

      // The source restriction, when the payer set one. Not skipped on public
      // routes: a credential restricted to an integration's egress addresses
      // must be restricted everywhere, or the restriction is decoration. An
      // address that cannot be known matches no range (fails closed).
      if (key.allowedCidrs && key.allowedCidrs.length > 0 && !ipInAnyCidr(clientAddress(req), key.allowedCidrs)) {
        console.warn(`[billing-key] ${req.url}: REFUSED — key ${key.id} used from a source outside its allow-list`)
        reply.status(403).send({
          error: {
            code: "billing_key_source",
            message: "This billing integration key is not permitted from this network address.",
          },
        })
        return
      }

      const path = req.url.split("?")[0] ?? req.url
      if (!path.startsWith("/v1/deployment-billing/")) {
        reply.status(403).send({
          error: {
            code: "billing_key_scope",
            message: "A billing integration key is valid only on /v1/deployment-billing/ routes.",
          },
        })
        return
      }

      // A READ-ONLY key reads and never writes. Refused by VERB, here, once —
      // not route by route — so a write route added under this prefix later
      // is closed to it by default.
      if (key.readOnly && req.method !== "GET" && req.method !== "HEAD") {
        reply.status(403).send({
          error: {
            code: "billing_key_read_only",
            message: "This billing integration key is read-only.",
          },
        })
        return
      }

      // Acts AS the billing account, on a strict subset of what that account
      // may do. `requireDeploymentPayer` still checks the identity; the
      // `authKind` above is what tells it, and the two verbs that stay
      // browser-only, which credential it is.
      req.userId = deploymentPayerId() ?? undefined
      req.authKind = "billing_key"
      req.billingKey = { id: key.id, name: key.name, readOnly: key.readOnly }
      touchBillingKeyLastUsed(key.id)
      return
    }

    // --- Personal API token path (ndr_<64hex>, not OAuth) ---
    if (token?.startsWith("ndr_")) {
      const resolved = await resolveApiToken(token)
      if (!resolved) {
        if (isPublic) return
        reply.status(401).send({
          error: { code: "unauthorized", message: "Invalid or revoked API token" },
        })
        return
      }
      req.userId = resolved.userId
      req.authKind = "api_token"
      req.apiToken = resolved
      return
    }

    if (token) {
      // --- JWT path: verify token ---
      const cached = getCached(token)
      if (cached) {
        req.userId = cached.userId
        req.userRole = cached.role ?? undefined
        req.authKind = "jwt"
        if (cached.role) warmAdminCache(cached.userId, cached.role)
        return
      }

      const { data, error } = await supabase.auth.getUser(token)

      // A blocked account is also banned from signing in (GoTrue), so an
      // uncached session of it fails here before the block check below could
      // name it — answer with the same refusal, not a bare 401 that sends the
      // browser to a login page that will refuse it again.
      if ((error as { code?: string } | null)?.code === "user_banned") {
        reply.status(403).send(ACCESS_BLOCKED_BODY)
        return
      }

      if (error || !data.user) {
        // Public routes: silently skip invalid tokens (optional auth)
        if (isPublic) return
        reply.status(401).send({
          error: { code: "unauthorized", message: "Invalid or expired token" },
        })
        return
      }

      const userId = data.user.id

      // SAI-5 / H6 — server-authoritative SSO gate. When the deployment restricts
      // sign-in to SSO only (surfaceSsoOnly()), every JWT-authenticated account
      // MUST have been provisioned through the SSO path — which stamps
      // app_metadata.sso (service-role-only). A self-registered account (public
      // signUp against the reachable GoTrue) has no app_metadata.sso and is
      // rejected here, so it can never spend the tenant's prepaid credits.
      // user_metadata is NOT trusted: a signUp can set it. Checked BEFORE
      // setCache, so a rejected account is never cached (every request re-hits
      // this) and only passing accounts populate the fast path. Inert on mainline
      // (auth.methods default [] → surfaceSsoOnly() false).
      // B1 — the ONE exemption, exactly one uuid wide: the door that keeps the
      // deployment payer (`billing.payerAccount`) reachable while it is
      // UNLINKED. Since D15.2 that account is normally an identity of the
      // deployment's own provider — it links on its first verified sign-in
      // (lib/sso-linking.ts) and is stamped in `app_metadata`, which is a
      // property of the USER RECORD this gate reads back from
      // `supabase.auth.getUser`, not of the session. So once linked the payer
      // passes on the ordinary marker path from EVERY session, its
      // platform-issued password session included, and this branch is inert
      // for it. What the branch is load-bearing for is the window before that
      // first assertion — an IdP entry not yet created, or a provider that has
      // never asserted the address — where the password is the only way in and
      // carries no marker to show. Without it, the account holding the
      // deployment's credits cannot reach a single route, including the pages
      // used to fix the outage; the break-glass door is the password itself,
      // and this is what stops the gate slamming it.
      // WIDENING `auth.methods` IS NOT THE ALTERNATIVE: adding
      // "email" flips surfaceSsoOnly() to false and disables this gate for the
      // WHOLE instance, re-opening self-registration against the publicly
      // reachable GoTrue for every account. This exemption instead keys on a
      // uuid resolved at boot from operator-owned profile config, redacted
      // from /config.js, and unwritable from inside the product — so it cannot
      // be widened by any route, role or IdP assertion. Inert on mainline:
      // deploymentPayerId() is null and `userId !== null` holds for every
      // account, so the condition reduces to today's `if (surfaceSsoOnly())`.
      if (surfaceSsoOnly() && userId !== deploymentPayerId()) {
        const marker = (data.user.app_metadata as Record<string, unknown> | undefined)?.[
          SSO_APP_METADATA_KEY
        ]
        // Without a payer nobody else could reach the operator routes, which
        // refuse a marked account: a named operator's own session is let in.
        if (!marker && !(deploymentPayerId() === null && (await operatorSignedIn(data.user)))) {
          if (isPublic) return
          reply.status(403).send({
            error: {
              code: "sso_required",
              message: "This deployment requires sign-in through its identity provider.",
            },
          })
          return
        }
      }

      // Fetch role from profiles
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .single()

      const role = (profile?.role as string) ?? null

      setCache(token, userId, role)
      req.userId = userId
      req.userRole = role ?? undefined
      req.authKind = "jwt"
      if (role) warmAdminCache(userId, role)
      return
    }

    // No valid token — reject (unless public route, already handled above)
    reply.status(401).send({
      error: { code: "unauthorized", message: "Authentication required" },
    })
  })

  // Runs right after the resolution above, for every request it let through
  // (Fastify skips the rest of the chain once a hook has answered).
  app.addHook("preHandler", refuseBlockedCaller)
}

/**
 * `isOperatorSession` with the account's stored role; the role is read only for
 * a confirmed address the host names. An unreadable role is a no.
 *
 * Never an account another sign-in reaches: one that still carries the
 * `user_metadata` copy of the SSO mark, by which the SSO sign-in takes it as
 * linked (lib/sso-linking.ts), or one Supabase signs in by anything but email.
 */
async function operatorSignedIn(user: {
  readonly id: string
  readonly email?: string | null
  readonly email_confirmed_at?: string | null
  readonly app_metadata?: Record<string, unknown>
  readonly user_metadata?: Record<string, unknown>
}): Promise<boolean> {
  if (user.user_metadata?.[SSO_APP_METADATA_KEY]) return false
  const providers = user.app_metadata?.providers
  if (Array.isArray(providers) && providers.some((provider) => provider !== "email")) return false
  if (!isOperatorSession(user, "admin")) return false
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).single()
  return isOperatorSession(user, (data?.role as string | undefined) ?? null)
}

/**
 * A blocked account is refused on EVERY credential that resolves to it — a
 * session (cached or fresh), an API token, a connected app's token — and on a
 * public route too when it presents one. ONE check after resolution, so a new
 * branch above cannot forget it.
 *
 * Not here, on purpose:
 * - `internal` calls. They settle work already in flight (commits, refunds,
 *   plugin steps of a paid job) and must keep doing so after a block; NEW work
 *   for a blocked account is refused where it starts — the trigger lanes
 *   (`canRunWorkflow`), the orchestrator's pickup, every job insert and every
 *   credit reservation.
 * - `billing_key`: it acts as the deployment payer, which cannot be blocked.
 */
async function refuseBlockedCaller(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.userId) return
  if (req.authKind === "internal" || req.authKind === "billing_key") return
  if (await isUserBlocked(req.userId)) {
    reply.status(403).send(ACCESS_BLOCKED_BODY)
  }
}
