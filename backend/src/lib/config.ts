import "dotenv/config"
import { movedPagesSettingsProblem } from "./moved-pages-settings.js"
import { assertionExchangeClientIdsProblem, mcpAllowedClientIdsProblem } from "./mcp-client-ids.js"
import { z } from "zod"
import { DEFAULT_HTTP_REQUEST_TIMEOUT_MS, MIN_HTTP_REQUEST_TIMEOUT_MS } from "./request-timeout.js"
import { PROXY_ANSWER_DEADLINE_MS } from "./pre-charge-probe-bounds.js"
import { LONG_CALL_BUDGET_MS } from "./long-call-budget.js"
import { parseSiteCaptureEnabled } from "./site-capture-switch.js"
import { parseHideProviderDetails } from "./provider-details.js"
import {
  PROVIDER_KEY_ENV,
  PROVIDER_KEY_IDS,
  resolveProviderKey,
  setEnvProviderKey,
  setEnvProviderKeys,
  type ProviderKeyId,
} from "./provider-keys-runtime.js"
import { llmMeteredSchemaReady } from "./llm-metered-schema-gate.js"
import { liveStripeKeyProblem } from "./stripe-mode-settings.js"
import { selfhostKeysProblem } from "./selfhost-keys-settings.js"

/**
 * An overridable service base URL: defaults to the vendor's own host, and
 * trailing slashes are stripped so an operator pasting `https://proxy/kie/`
 * cannot produce `//api/v1/...` at every call site. Every consumer builds
 * `${BASE}/path`.
 */
export function baseUrl(fallback: string) {
  return z
    .string()
    .default(fallback)
    .transform((v) => (v.trim() || fallback).replace(/\/+$/, ""))
    .refine((v) => /^https?:\/\/[^/?#\s]+/.test(v), {
      message: "must be an absolute http(s) URL, e.g. https://proxy.example.com",
    })
}


/**
 * UPLOAD_FASTSTART_ENABLED: unset, empty, or anything but "false" means on.
 * Strict on purpose (like SITE_CAPTURE_ENABLED) -- `z.coerce.boolean()` would
 * read the string "false" as true, and this is the switch you reach for in a hurry.
 */
export function parseUploadFaststartEnabled(value: string | undefined): boolean {
  return (value ?? "").trim().toLowerCase() !== "false"
}

/**
 * UPLOAD_FASTSTART_MAX_FILE_REMUXES: how many faststart remuxes of an imported
 * recording (the file lane) one process runs at once. Unset or empty means 2;
 * anything else must be a whole number from 1 to 16 or the boot fails, like the
 * other concurrency knobs.
 */
export const UPLOAD_FASTSTART_MAX_FILE_REMUXES_DEFAULT = 2

/**
 * How many designed voices one account may keep saved, unless the deployment
 * sets SAVED_VOICES_PER_USER. Small on purpose: every saved voice takes one
 * voice slot of the speech-provider account that all of a deployment's users
 * share.
 */
export const SAVED_VOICES_PER_USER_DEFAULT = 2

/**
 * How many times one account may save a designed voice in any
 * SAVED_VOICES_PERIOD_DAYS days, unless the deployment sets
 * SAVED_VOICES_SAVES_PER_30_DAYS. A save adds a voice at the speech provider,
 * whose account allows only so many additions per billing period, for every
 * user together; deleting a saved voice frees its place but gives no addition
 * back. Three times the default of kept voices: room to replace each voice
 * twice, and far below what a loop of saving and deleting would spend.
 */
export const SAVED_VOICES_SAVES_PER_PERIOD_DEFAULT = 6

/** The rolling period the allowance of saves is counted over. */
export const SAVED_VOICES_PERIOD_DAYS = 30

/** An http(s) URL that is ONLY an origin: no credentials, and no path, query or fragment beyond `/`. */
function isBareHttpOrigin(value: string): boolean {
  try {
    const u = new URL(value)
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      !u.username &&
      !u.password &&
      (u.pathname === "/" || u.pathname === "") &&
      !u.search &&
      !u.hash
    )
  } catch {
    return false
  }
}

/**
 * The editor agent features a deployment may turn on (`EDITOR_AGENT_FEATURES`):
 * each a family of MCP editor-session tools, with the routes only they reach.
 * - `crew`: `editor_set_crew` and `editor_show`, the crew route
 *   (`PUT /v1/editor-agent/internal/sessions/:sid/crew`) and the `show` command.
 * - `runs`: Edit with AI runs an agent quotes, starts, follows, answers and
 *   stops in the person's editor tab, within a spending limit only the person
 *   sets in the panel: `editor_run_ai_edit`, `editor_get_run`,
 *   `editor_answer_run` and `editor_stop_run`, the runs routes
 *   (`/v1/editor-agent/internal/sessions/:sid/runs…` and the panel's
 *   `/v1/editor-agent/sessions/:sid/runs/:rid`, `/limit`, `/person-run`) and the
 *   four run commands.
 * - `projects`: the person's editor projects read by an agent without a tab
 *   (`GET /v1/editor-agent/internal/projects` and `/projects/:id`: names,
 *   versions, media and, on request, the project file with every address
 *   removed), and a session opened on a named version of a project (`version`
 *   on the session, `&v=` in its link, and the outcome the person's tab
 *   reports with its pairing: restored, or the latest kept).
 * - `export`: an agent's export of the project open in the person's tab
 *   (`editor_export`, `editor_get_export`, `editor_cancel_export`, the routes
 *   `/v1/editor-agent/internal/sessions/:sid/exports…` and the panel's
 *   `/v1/editor-agent/sessions/:sid/exports/:eid`, `…/allow` and
 *   `/held-export`, and the two export commands): the tab renders the
 *   timeline and saves the video to the person's Media once they allowed it
 *   for the session, and the agent gets the Media file's id.
 * A family added later is a name of its own here.
 */
export const EDITOR_AGENT_FEATURE_NAMES = ["crew", "runs", "projects", "export"] as const
export type EditorAgentFeature = (typeof EDITOR_AGENT_FEATURE_NAMES)[number]

export const envSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  SCENE3D_ADVANCED_ENABLED: z.string().optional().transform((v) => v === "true" || v === "1"),
  SCENE3D_LOCAL_ENABLED: z.string().optional().transform((v) => v === "true" || v === "1"),
  /** Rollback switch for metered LLM pricing (Cloud): `true`/`1` returns every LLM call to the earlier tier pricing.
   *  Read only through `llmMeteredPricing()`. */
  LLM_TIER_PRICING_ROLLBACK: z.string().optional().transform((v) => v === "true" || v === "1"),
  /** Cloud: `true`/`1` lets an image route price a job by its own quote (the "route" price mode,
   *  ee/billing/image-route-admission.ts). Off by default: turn it on only once every worker runs a
   *  build whose image send honours a routing decision. Read only through `imageRouteAdmissionMayAsk()`. */
  IMAGE_ROUTE_QUOTE_PRICING: z.string().optional().transform((v) => v === "true" || v === "1"),
  SCENE3D_STAGE_REDIS_URL: z.string().default(""),
  R2_ACCOUNT_ID: z.string().default(""),
  R2_ACCESS_KEY_ID: z.string().default(""),
  R2_SECRET_ACCESS_KEY: z.string().default(""),
  R2_BUCKET_NAME: z.string().default("scenenode-assets"),
  R2_PUBLIC_URL: z.string().default(""),
  /**
   * Custom S3-compatible storage endpoint (e.g. http://minio:9000 for the
   * MinIO service bundled in docker-compose.community.yml, or any other
   * S3-compatible server). Empty = Cloudflare R2, derived from R2_ACCOUNT_ID
   * (the pre-existing behavior). When set, R2_ACCOUNT_ID is not needed.
   */
  R2_ENDPOINT: z.string().default(""),
  /**
   * Use path-style S3 addressing (https://host/bucket/key instead of
   * https://bucket.host/key). Required by MinIO and most self-hosted
   * S3-compatible servers; leave false for Cloudflare R2 / AWS S3.
   * Strict parsing: only "true" or "1" enable it (same rationale as
   * MCP_ENABLED — z.coerce.boolean() would treat "false" as true).
   */
  R2_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /**
   * SHARED-BUCKET PASSTHROUGH (spec 2026-09-04-sai-local-development §9.2,
   * D16/D17). Asserts a deployment FACT, not a preference: this instance's
   * R2_PUBLIC_URL names the SAME bucket that its relay target (NODARO_CLOUD_URL)
   * writes to. When it does, a finished relayed output is already an object in
   * our own bucket, so `uploadToR2` returns the source URL unchanged instead of
   * downloading it and re-uploading it under a second key.
   *
   * Default false, and deliberately NOT byte-inert when on: today a handler
   * that hands `uploadToR2` an already-ours URL gets an independent copy under
   * the new job's key, and two jobs never share an object. Flipping that
   * silently would change object-ownership semantics for every deployment —
   * hence a flag the near end sets precisely because it knows it shares a
   * bucket, rather than an unconditional optimisation.
   *
   * Strict parsing, same rationale as R2_FORCE_PATH_STYLE and MCP_ENABLED
   * above: only "true" or "1" enable it. A compose file writes the literal
   * string "false" for a laptop (which has its own MinIO and shares nothing),
   * and `z.coerce.boolean()` would read that as TRUE — every laptop would turn
   * the passthrough on and point its job rows at objects its MinIO does not
   * contain. Pinned by lib/__tests__/config.test.ts.
   */
  R2_SHARED_WITH_RELAY_TARGET: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /**
   * S3 region. "auto" is Cloudflare R2's own value and MinIO ignores the
   * field entirely, which is why it was hardcoded — but a Supabase-local
   * stack wants "local" and DO Spaces / AWS want a real region ("nyc3",
   * "us-east-1", …) and reject "auto" outright. Default unchanged.
   *
   * The trim-to-default matters: zod `.default()` fires only on an UNDEFINED
   * value, and `.env.example` ships this key blank, so `cp .env.example .env`
   * would otherwise hand the S3 client `region: ""` — which throws "Region is
   * missing" from the constructor at import time, taking the whole API down
   * with a message that never names this variable.
   */
  R2_REGION: z
    .string()
    .default("auto")
    .transform((v) => v.trim() || "auto"),
  /**
   * Canned ACL to stamp on every object this app writes. EMPTY BY DEFAULT,
   * meaning the header is omitted entirely — which is what Cloud sends to R2
   * today, and what self-host needs too, because public read is already
   * solved there by the boot-time bucket policy (see storage.ts
   * buildPublicReadPolicy). A constant "public-read" would change Cloud
   * behaviour, so this is opt-in.
   *
   * It exists for the third shape: S3-compatible stores that refuse
   * PutBucketPolicy to a bucket-scoped key — DigitalOcean Spaces is the
   * common one — where per-object ACLs are the only way to make media
   * readable. Validated here rather than at the store, so a typo is a boot
   * error instead of a 400 on every upload.
   */
  STORAGE_OBJECT_ACL: z
    .enum([
      "",
      "private",
      "public-read",
      "public-read-write",
      "authenticated-read",
      "aws-exec-read",
      "bucket-owner-read",
      "bucket-owner-full-control",
    ])
    .default(""),
  /**
   * Extra hostname to allow in the /v1/download + /v1/image-proxy origin
   * allowlist, in addition to the origin derived from R2_PUBLIC_URL. Use when
   * assets are served from a different host than R2_PUBLIC_URL (e.g. a raw
   * `pub-<id>.r2.dev` bucket host alongside a custom CDN domain). Empty by
   * default — self-hosters typically only need R2_PUBLIC_URL.
   */
  R2_PUBLIC_FALLBACK_DOMAIN: z.string().default(""),
  /**
   * The archive of past builds' styling files (`lib/site-asset-archive.ts`):
   * each boot copies the build's CSS, fonts and images to storage under
   * `site-assets/`, and `/assets/*` answers a name an earlier deployment
   * served from there — what a session replay or a long-open tab asks for.
   * "auto" keeps it on a production Cloud server only (never a developer's
   * checkout, whose build must not land in the archive production serves);
   * "on" / "off" decide for any edition. Needs storage configured either way.
   */
  SITE_ASSET_ARCHIVE: z.enum(["auto", "on", "off"]).default("auto"),
  /**
   * The default send's cost check (lib/default-run-gate.ts): before a routable
   * video model's run is sent to its default provider, the customer's charge
   * for it is held to what that provider bills for it. "enforce" (the
   * default) stops a send charged below its cost, failed and refunded;
   * "report" only logs what it would stop, with the figures, as one
   * searchable line (`BELOW_COST_LOG_TAG`); "off" skips the check. Credits
   * editions only.
   */
  DEFAULT_SEND_COST_CHECK: z.enum(["off", "report", "enforce"]).default("enforce"),
  /**
   * Whether this deployment deletes objects from storage at all. `on` (the
   * default) deletes as every install always has. `skip`: every storage
   * delete is skipped with a warning instead of sent — the media bucket's
   * (`deleteFromR2` / `batchDeleteFromR2`, so every path through the funnel
   * in lib/storage-delete.ts), the retained snapshots' collection and the
   * private scene bucket's cleanup — the way a key under a kept prefix is
   * skipped: answered as kept, never as failed, so nothing is recorded for the
   * failed-delete retry pass, which stands down. Rows, links and quotas are
   * kept as before; only the objects stay.
   *
   * For a deployment that shares its media storage with another deployment
   * but runs on its own copy of the database (for example a staging
   * environment restored from production): its rows name files the other
   * deployment still references, so it must not delete them.
   *
   * Blank = unset. Anything but `on` / `skip` (any case) refuses to boot — a
   * typo must not silently delete. Read through `storageDeletesSkipped()`
   * (lib/storage-deletes-setting.ts).
   */
  STORAGE_DELETES: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["on", "skip"]).default("on"),
  ),
  /** `true` keeps every user's media whatever their plan: the free-plan and ended-subscription media cleanups do nothing (ee/billing/payer-media-retention.ts). A deployment whose media sits in storage of its own sets it. Anything but `true` / `false` (any case; blank = unset) refuses to boot: a typo must not silently delete. */
  KEEP_USER_MEDIA: z
    .preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v), z.enum(["true", "false"]).default("false"))
    .transform((v) => v === "true"),
  /**
   * Whether a job deleted for good takes its result files with it (the files
   * its output names: its preview, images, thumbnails, audio), each removed
   * only when nothing still uses it (lib/deleted-job-files.ts).
   *
   * `off` (the default) leaves them in storage, as every release before this
   * removal did: the delete still removes the files the job's server-only
   * record held (a kept original, a raw clip) and gives their storage back,
   * writes nothing on the storage-delete retry list ahead of its check, and
   * the retry pass leaves every "job-delete" record where it is. `on` turns
   * the removal on for this deployment; set it on every service of the
   * environment.
   *
   * Blank = unset. Anything but `on` / `off` (any case) refuses to boot — a
   * typo must not silently delete. Read through `deletedJobFileRemovalOn()`
   * (lib/deleted-job-file-removal-setting.ts).
   */
  DELETED_JOB_FILE_REMOVAL: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["on", "off"]).default("off"),
  ),
  /**
   * Whether a result the content check blocks has its files held for an
   * admin's review for 7 days (decided 2026-12-09) instead of deleted at once:
   * copied privately under the `held/` prefix of the media bucket
   * (lib/held-keys.ts), viewed from Admin → Content Check, and deleted when
   * they expire (lib/content-check-hold.ts). A block the checker marked severe
   * is never held.
   *
   * `off` (the default) holds and copies nothing: the files are deleted at
   * once. Whatever it says, every blocked result's public addresses are
   * dropped from the edge cache where a purge is configured, and the reconcile
   * cron finishes and expires held files (decided 2026-12-10). Set it on every
   * service of an install; turn it `on` only once every item of the held files
   * checklist is done (docs/deployment.md). Blank = unset. Anything but `on` /
   * `off` (any case) refuses to boot. Read through `contentCheckHoldFilesOn()`
   * (lib/content-check-hold-setting.ts).
   */
  CONTENT_CHECK_HOLD_FILES: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["on", "off"]).default("off"),
  ),
  /**
   * Whether a followed Extend Video (a tail recipe on its model's own send:
   * Seedance 2.x, HappyWan, HappyWan Prime, Kling 4.0) stores its provider
   * task on the job before it waits for it, so a restarted worker or the
   * reconcile finishes that task instead of sending again
   * (lib/extend-sent-task.ts, decided 2026-12-10).
   *
   * `off` (the default): the send is exactly as before this setting — no
   * record is written and no task id is saved — while every reader of a
   * stored task (the worker's resume, the reconcile's branch, the job
   * budget) is in place, so a release with readers everywhere comes first
   * and the writers are turned on after it, staging before production.
   *
   * Blank = unset. Anything but `on` / `off` (any case) refuses to boot. Read
   * through `extendVideoStoresTaskOn()` (lib/extend-video-stores-task-setting.ts).
   */
  EXTEND_VIDEO_STORES_TASK: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["on", "off"]).default("off"),
  ),
  REPLICATE_API_TOKEN: z.string().default(""),
  /** Replicate Standard Webhooks signing secret. Required in Cloud edition for character LoRA training callbacks. */
  REPLICATE_WEBHOOK_SECRET: z.string().default(""),
  /**
   * Operational kill-switch for the character LoRA inference path. When
   * "false" (or "0"), the orchestrator + single-node Run skip the swap to
   * `flux-lora-character` and trained-character generations fall back to
   * standard reference-image injection. Training routes still work; only
   * the inference routing is gated. Default: enabled.
   */
  CHARACTER_LORA_ROUTING_ENABLED: z
    .string()
    .default("true")
    .transform((s) => s.toLowerCase() !== "false" && s !== "0"),
  /** fal.ai API key (https://fal.ai/dashboard/keys). Empty by default — fal provider is gated behind `falEnabled()`. */
  FAL_KEY: z.string().default(""),
  /** nodaro.ai as a provider like the others: a personal API token from
   *  app.nodaro.ai (Settings -> API), billed to that account. Alternative to
   *  the OAuth "Connect nodaro.ai" flow, which stays the per-instance-accounted
   *  path and wins when both exist. See lib/nodaro-connect.ts. */
  NODARO_API_KEY: z.string().default(""),
  KIE_API_KEY: z.string().default(""),
  /**
   * Base URL for the KIE.ai API. Override to route provider traffic through an
   * egress proxy that holds the real key — key custody, audit logging, or
   * regional routing, all of which a self-hoster may need and none of which
   * the app should know about. Default = KIE direct (unchanged behaviour).
   *
   * CONSEQUENCE, easy to miss: `lib/llm-client.ts` imports the same
   * `KIE_API_BASE` const, so this ALSO reroutes the KIE-fronted LLM lanes
   * (Claude, Gemini, the OpenAI-compatible ones) — not just media generation.
   * A proxy set here must speak both the /api/v1 task API and the
   * /claude/v1/messages + /<family>/v1/chat/completions LLM paths.
   */
  KIE_API_BASE_URL: baseUrl("https://api.kie.ai"),
  ANTHROPIC_API_KEY: z.string().default(""),
  /** Google Gemini API key (https://aistudio.google.com/apikey). Enables the
   *  direct-Google lane for models declaring `directGeminiModel`; empty leaves
   *  every Gemini model on KIE. Deliberately NOT named `GOOGLE_API_KEY` — the
   *  `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` pair is OAuth login, unrelated. */
  GEMINI_API_KEY: z.string().default(""),
  ELEVENLABS_API_KEY: z.string().default(""),
  /**
   * Base URL for the ElevenLabs API. Same egress-proxy rationale as
   * KIE_API_BASE_URL; default = ElevenLabs direct (unchanged behaviour).
   */
  ELEVENLABS_BASE_URL: baseUrl("https://api.elevenlabs.io"),
  /**
   * Whether the speech voice picker lists the voices of the ElevenLabs account
   * that `ELEVENLABS_API_KEY` belongs to (its cloned, generated and
   * professional voices), as "My ElevenLabs voices" (`GET /v1/voices/account`,
   * lib/account-voice-catalog.ts). `auto` (default): on wherever the key is
   * the operator's own (community, business), off on the cloud, where the key
   * is the platform's and its voices are no user's. `on` / `off` force it.
   * Never on without a key.
   */
  ELEVENLABS_ACCOUNT_VOICES: z.enum(["auto", "on", "off"]).default("auto"),
  /**
   * `true` = the voice lists (`GET /v1/voices`, `/v1/voices/library`) give each
   * preview as a same-site address (`/v1/voices/:id/preview`, a signed proxy of
   * the provider's file) instead of the provider's own storage address — for a
   * deployment whose browsers may reach only its own host. Only the exact value
   * `true` enables it; unset, both lists answer exactly as before and the
   * preview route answers 404. Read only through lib/voice-preview-proxy.ts.
   */
  VOICE_PREVIEW_PROXY: z.string().optional().transform((v) => v === "true"),
  /**
   * How often the platform's own copy of the shared Voice Library — ≈21,700
   * voices over ≈220 listing pages, what `GET /v1/voices/library/facets`
   * counts — is walked again (providers/elevenlabs/voice-library-catalog.ts).
   * One instance per environment walks it; the rest adopt the shared Redis
   * snapshot. The listing itself is live and unaffected. Fractional hours are fine.
   */
  VOICE_LIBRARY_REFRESH_HOURS: z.coerce.number().positive().max(24 * 30).default(6),
  HEYGEN_API_KEY: z.string().default(""),
  /**
   * How often the shared (Redis) HeyGen public catalog — ≈7,000 preset
   * avatar looks + ≈2,500 voices — is refetched from HeyGen. The account's own
   * (private) looks are fetched separately every couple of minutes, so this
   * only bounds how quickly NEW PRESETS appear. Fractional hours are fine.
   */
  HEYGEN_CATALOG_REFRESH_HOURS: z.coerce.number().positive().max(24 * 30).default(24),
  BEEBLE_API_KEY: z.string().default(""),
  APIFY_API_TOKEN: z.string().default(""),
  /** Loops (loops.so) API key for the Cloud-only marketing-consent -> contact
   *  sync (ee/lib/loops-client.ts). Empty on community/self-host, where the
   *  sync no-ops. Not a provider key; not in PROVIDER_KEY_IDS. */
  LOOPS_API_KEY: z.string().default(""),
  /** The Loops transactional template of the monthly credit statement
   *  (ee/notifications/monthly-statement.ts). Empty = no statements are sent. */
  LOOPS_MONTHLY_STATEMENT_ID: z.string().default(""),
  /** The Loops transactional templates of the public complaints form
   *  (lib/complaint-mail.ts): the one-time link that proves the complainant's
   *  email (data variables `reference`, `verifyUrl`), and the acknowledgment
   *  once it is proven (`reference`). Empty = the case is still opened and
   *  the handler sees it was never mailed. */
  LOOPS_COMPLAINT_VERIFY_ID: z.string().default(""),
  LOOPS_COMPLAINT_RECEIVED_ID: z.string().default(""),
  /** The Loops transactional templates a complaint's handler sends from the
   *  case (ee/lib/complaint-notices.ts): "Content access restricted", to the
   *  account whose content a copyright complaint's restriction covers (data
   *  variables `content`, `source`, `reason`, `reference`, `counterNoticeUrl`),
   *  and "Complaint update", to the complainant (`reference`, `status`,
   *  `action`). Empty = the case's screen says that email cannot be sent. */
  LOOPS_CONTENT_RESTRICTED_ID: z.string().default(""),
  LOOPS_COMPLAINT_UPDATE_ID: z.string().default(""),
  /** The Loops transactional template sent once when a plan drop returns a
   *  person's private outputs to public (ee/notifications/outputs-public-notice.ts;
   *  data variables `date`, `plansUrl`). Empty = no such email is sent. */
  LOOPS_OUTPUTS_PUBLIC_ID: z.string().default(""),
  PORT: z.coerce.number().default(8000),
  /**
   * How long a request may take to arrive, headers and body together, in ms
   * (lib/request-timeout.ts). Past it the server answers 408 and closes the
   * connection. Never bounds a response: once the body is in, a slow handler,
   * a stream or an SSE answer runs as long as it needs. Default 330000 (a
   * reverse proxy's 300 s body limit plus a margin); `0` turns it off; any
   * other value below 10000 refuses to boot. Blank = unset.
   */
  HTTP_REQUEST_TIMEOUT_MS: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    z.coerce
      .number()
      .int()
      .refine((v) => v === 0 || (v >= MIN_HTTP_REQUEST_TIMEOUT_MS && v <= 3_600_000), {
        message: `0 (off) or a whole number of milliseconds from ${MIN_HTTP_REQUEST_TIMEOUT_MS} to 3600000`,
      })
      .default(DEFAULT_HTTP_REQUEST_TIMEOUT_MS),
  ),
  /**
   * How long a synchronous composition route (after effects, Lottie overlay,
   * motion graphics, video composer, 3D title) may take to answer, in ms,
   * counted from when its handler starts (lib/llm-route-timeout.ts). Its model
   * call is stopped before this and the route answers 504 `llm_timeout`,
   * refunded. Default 90000: under the about 100 s a proxy in front of the
   * server waits for an answer. An install with no such proxy may raise it,
   * up to the long-call budget (`LONG_CALL_BUDGET_MS`, 600000) that a
   * workflow's own calls get and its loopback outwaits: above it the API
   * refuses to boot. Blank = unset.
   */
  SYNC_ROUTE_DEADLINE_MS: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    z.coerce
      .number()
      .int()
      .refine((v) => v >= 10_000 && v <= LONG_CALL_BUDGET_MS, {
        message: `a whole number of milliseconds from 10000 to ${LONG_CALL_BUDGET_MS} (the long-call budget a workflow's own calls get)`,
      })
      .default(PROXY_ANSWER_DEADLINE_MS),
  ),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  EDITION: z.enum(["community", "business", "cloud"]).default("community"),
  /**
   * Deployment surface profile (B1) — inline JSON or "@/path/to/profile.json".
   * Documents the env surface here for typing/validation; the resolved profile
   * is read fresh from process.env by runtimeSurfaceProfile() in
   * surface-profile.ts (config snapshots env at import, which the memoized
   * getter's test hook must be able to bypass). Business+ only — see d2.
   */
  NODARO_SURFACE_PROFILE: z.string().optional(),
  // External SSO (B6). Inline JSON or "@/path/to/file.json" describing the
  // trusted IdP list. Unset ⇒ no SSO (inert). Parsed + validated in
  // lib/sso-providers.ts (fail-loud: a typo'd secret-bearing entry must NOT
  // silently drop — unlike the surface profile's element-wise degrade).
  EXTERNAL_SSO_PROVIDERS: z.string().default(""),
  // Global gate: may a verified-email assertion link to a PRE-EXISTING account
  // that is not already SSO-linked? Default false (takeover-safe). ANDed with
  // the per-assertion email_verified claim in sso-linking.ts.
  EXTERNAL_SSO_LINK_EXISTING: z.string().default("false"),
  /**
   * Comma-separated list of directories holding operator-supplied tutorial
   * packs. Each directory: a manifest.json (name, categories, optional
   * locale/version/forbiddenPromptTerms) plus one *.json per tutorial (the
   * TutorialTemplateDoc shape). Read fresh from process.env by
   * loadTutorialPacks() (config snapshots env at import; the loader needs a
   * test seam) — documented here for the env surface. Business/self-host only:
   * Cloud never seeds. A malformed pack is skipped whole and logged; the base
   * tutorials always seed. Unset/blank = base tutorials only. Restart to apply.
   */
  NODARO_TUTORIAL_PACKS: z.string().default(""),
  /**
   * Cloud-only launch lever: also seed the built-in MARKETPLACE templates (the
   * built-in docs whose `listedIn` includes "marketplace" — the podcast editing
   * templates) under the system account, so they appear in the Cloud
   * marketplace (`GET /v1/templates/browse`). DEFAULT OFF: Cloud otherwise makes
   * no Supabase call and mints no system account (see the header of
   * lib/tutorial-seed/index.ts), and two seeder tests pin that byte-identical
   * no-op — this is an ORGS_ENABLED-shaped opt-in, not a default. Off-cloud
   * editions already seed the WHOLE built-in set (marketplace + tutorial), so
   * the lever is inert there. Strict parse (only "true"/"1"), same rationale as
   * R2_FORCE_PATH_STYLE — a compose file's literal "false" must stay false.
   * Restart to apply.
   */
  NODARO_SEED_MARKETPLACE_TEMPLATES: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Comma-separated list of allowed CORS origins (e.g. "https://app.nodaro.ai,http://localhost:3000") */
  CORS_ORIGIN: z.string().default(""),
  STRIPE_SECRET_KEY: z.string().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().default(""),
  /** The Stripe publishable key (same mode as STRIPE_SECRET_KEY) that `GET /v1/billing/plans` hands to apps for the embedded payment form (ee/billing/embedded-checkout.ts). */
  STRIPE_PUBLISHABLE_KEY: z.string().default(""),
  /** The frontend build's name for the same key, read when the first is unset. */
  VITE_STRIPE_PUBLISHABLE_KEY: z.string().default(""),
  /** A test-mode deployment's own Stripe catalogue (JSON; ee/billing/stripe-catalog.ts), read from the environment by stripe-config.ts at load. Used only with an sk_test_ key. */
  STRIPE_TEST_CATALOG: z.string().default(""),
  /** A deployment that charges through a Stripe account of its own: that account's live prices (JSON, the shape of STRIPE_TEST_CATALOG), read by stripe-config.ts at load. Used only with a live key; unset, a live key sells the platform's live catalogue. */
  STRIPE_CATALOG: z.string().default(""),
  /** The id (`txr_…`) of the Stripe tax rate added to every price this deployment sells, e.g. VAT (ee/billing/sales-tax.ts). Unset, no tax is added. */
  STRIPE_TAX_RATE: z.string().default(""),
  /** `true`: refuse to start while any setting holds a live Stripe key (lib/stripe-mode-settings.ts), for a deployment that must stay on Stripe's test mode. */
  STRIPE_REQUIRE_TEST_MODE: z.string().default(""),
  /** Number of parallel browser tabs for Remotion renders. null = Remotion default (50% CPU cores) */
  REMOTION_CONCURRENCY: z.coerce.number().int().min(1).max(32).nullable().default(null),
  /** KIE.ai account unique ID for credit audit API (constant per account) */
  KIE_UNIQUE_ID: z.string().default(""),
  /** 64-char hex string (32 bytes): the instance encryption key for every
   *  secret the server stores for itself (social OAuth tokens, operator-
   *  supplied provider keys) — see lib/instance-cipher.ts. The community
   *  compose stack generates it once on first boot; managed deployments must
   *  set it. SOCIAL_ENCRYPTION_KEY below is the older name, still accepted. */
  NODARO_ENCRYPTION_KEY: z.string().default(""),
  /** Older name for NODARO_ENCRYPTION_KEY — kept so no existing install re-encrypts. */
  SOCIAL_ENCRYPTION_KEY: z.string().default(""),
  /** Base URL for OAuth redirects (e.g. https://app.nodaro.ai or http://localhost:8000) */
  PUBLIC_URL: z.string().default(""),
  /** The host the app's own pages live on when it has moved them off PUBLIC_URL (see deployment-urls.ts :: flowBaseUrl, docs/deployment.md). Empty: the app's pages are on PUBLIC_URL, as they always were. */
  FLOW_PUBLIC_URL: z.string().default(""),
  /** Moving the app's pages to their own host (docs/deployment.md): read by the bundled proxy and /config.js; checked here at boot (lib/moved-pages-settings.ts). */
  FLOW_UI_ORIGIN: z.string().default(""),
  LEGACY_UI_HOSTS: z.string().default(""),
  /** The site a share link lives on (lib/share-links/card.ts): the address people share is `<origin>/s/<token>` (the card's `og:url` and canonical; that site forwards it to this server's `/s/<token>`), and the card sends people on to `<origin>/shared/<token>`, the share page. An http(s) origin; anything else reads as the default. */
  SHARE_SITE_ORIGIN: z.string().default("https://nodaro.ai"),
  /** The video editor's site, where an editor agent session's link opens (`<base>/video/editor`, Cloud). Empty: derived from PUBLIC_URL by turning its `app` host label into `tools` (`https://next.app.nodaro.ai` → `https://next.tools.nodaro.ai`); with no such label and nothing set, editor agent sessions cannot be opened (`ee/lib/editor-agent/tools-link.ts`). */
  TOOLS_SITE_URL: z.string().default(""),
  /** Public base URL of the MCP host when it differs from PUBLIC_URL (on Nodaro Cloud: https://mcp.nodaro.ai, a subdomain host-routed to the same backend). Drives the RFC 9728 protected-resource identity and MCP upload-proxy links. Self-hosters serving MCP on their main host should set this to the same value as PUBLIC_URL; empty = the Nodaro Cloud default. */
  MCP_PUBLIC_URL: z.string().default(""),
  /** Email of the platform owner whose super_admin role is protected from changes by other admins. Empty = no protected owner (self-host default). */
  PLATFORM_OWNER_EMAIL: z.string().default(""),
  /**
   * Comma-separated emails allowed to reach the MONEY admin routes (credit
   * grants, tier/role changes, model pricing, markup settings) on a deployment
   * that has a `billing.payerAccount` — i.e. one whose identity provider the
   * CUSTOMER runs, where `profiles.role` is downstream of the customer and
   * cannot protect spend. ANDed with a non-federated account in
   * `ee/middleware/require-platform-operator.ts`. Empty falls back to
   * PLATFORM_OWNER_EMAIL; empty with no owner set closes those routes to
   * everyone (fail-closed). INERT where every admin may
   * (lib/operators-only.ts: no payer, and people sign in another way than the
   * customer's identity provider alone).
   */
  PLATFORM_OPERATOR_EMAILS: z.string().default(""),
  /**
   * `true`: on a deployment with no payer whose only sign-in is SSO, every
   * admin may add credits, change prices, plans and roles. Unset: only the
   * operators above. Changes nothing under a payer, nor where other sign-ins
   * exist (every admin may there already). Read fresh from process.env by
   * lib/operators-only.ts.
   */
  ADMINS_MANAGE_BILLING: z.string().default(""),
  /**
   * `true` / `1`: this deployment hides its provider details from everyone
   * who uses it, its own admins included — which provider served a
   * generation, what it cost the platform, and the routing between providers
   * (lib/provider-details.ts). For a deployment whose admins are not the
   * platform's operators. Unset, blank, `false` / `0`: off, nothing changes.
   * Any other value refuses to boot — a typo must not show what it was meant
   * to hide. Read through `providerDetailsHidden()`, never from here.
   */
  HIDE_PROVIDER_DETAILS: z
    .string()
    .optional()
    .refine(
      (v) => parseHideProviderDetails(v) !== undefined,
      "HIDE_PROVIDER_DETAILS must be true, 1, false or 0 (or unset)",
    ),
  /**
   * Site Analytics (admin panel): the deployment's Google Analytics traffic
   * and Search Console search data, read with a Google service account so
   * every admin sees them without a Google login. The service account's key
   * file (JSON, or its base64); the GA4 property number (not the G-…
   * measurement id); the Search Console site as Search Console names it
   * (`sc-domain:example.com` or `https://example.com/`). All empty = the page
   * explains the setup. Parsed on first use in `ee/lib/site-analytics/` —
   * never here, so a bad value cannot stop the server.
   */
  SITE_ANALYTICS_SERVICE_ACCOUNT_JSON: z.string().default(""),
  SITE_ANALYTICS_GA4_PROPERTY_ID: z.string().default(""),
  SITE_ANALYTICS_SEARCH_CONSOLE_SITE: z.string().default(""),
  /**
   * The analytics warehouse (Cloud): the BigQuery dataset the nightly run
   * copies to what the data map allows (`ee/analytics/warehouse/data-map.ts`).
   * A Google service account's key file (JSON, or its base64) that may run
   * jobs in the project and edit the dataset; the project (empty = the key's
   * own); the dataset's name; where it is kept (`EU`, `US` or a region),
   * which cannot be changed once it exists. No key = nothing is copied; the
   * numbers themselves do not need it. Parsed on first use in
   * `ee/analytics/warehouse/setup.ts`, never here, so a bad value cannot stop
   * the server.
   */
  ANALYTICS_WAREHOUSE_SERVICE_ACCOUNT_JSON: z.string().default(""),
  ANALYTICS_WAREHOUSE_PROJECT_ID: z.string().default(""),
  ANALYTICS_WAREHOUSE_DATASET: z.string().default("analytics"),
  ANALYTICS_WAREHOUSE_LOCATION: z.string().default("EU"),
  /**
   * Microsoft Clarity's own totals (Cloud): the Data Export API token of the
   * site's project (Clarity → Settings → Data Export; a project admin makes
   * it). Read once a night for the customer numbers. Empty = not read.
   */
  CLARITY_EXPORT_TOKEN: z.string().default(""),
  /**
   * Purchases in the site's Google Analytics (Cloud): every settled Stripe
   * payment is sent to GA4 through its Measurement Protocol, joined to the
   * visit that started the checkout. The GA4 measurement id (`G-…`) and a
   * Measurement Protocol API secret of that stream (GA Admin → Data streams →
   * the stream → Measurement Protocol API secrets). Both are needed; either
   * empty (or a malformed id) = nothing is sent. Read in
   * `ee/billing/analytics/`, never here, so a bad value cannot stop the server.
   */
  GA4_MEASUREMENT_ID: z.string().default(""),
  GA4_API_SECRET: z.string().default(""),
  /**
   * Header versions (admin panel, Cloud): the products to show, a JSON array
   * of `{ id, label, repo, production, staging, source }` (parsed on first use
   * in `ee/lib/header-versions/products.ts` — never here, so a bad value cannot
   * stop the server), and a read-only GitHub token (a fine-grained token with
   * Contents and Deployments read on those repositories and the header's own)
   * that reads which commit each site runs. No token = the page shows only
   * what a site publishes itself, and explains the setup.
   */
  HEADER_VERSIONS_PRODUCTS: z.string().default(""),
  HEADER_VERSIONS_GITHUB_TOKEN: z.string().default(""),
  /**
   * Hours a job may sit in `pending_review` (held by a registered job policy
   * for human review) before the platform AUTO-REJECTS it: the reservation is
   * refunded, the withheld output is deleted, and the decision is recorded
   * with `policy_id = "platform"`, `reason = "hold-expired"`.
   *
   * Empty (the default) DISABLES the sweep entirely — `sweepExpiredHolds` does
   * nothing at all, so a deployment with no job policy is byte-identical. A
   * held row is exempt from every other liveness sweep by construction (its
   * status is outside `pending|processing`), so without a TTL an abandoned
   * review strands the user's credits forever. This is the ONE sweep permitted
   * to write a `pending_review` row.
   *
   * Auto-APPROVE is deliberately not an option: it would publish exactly the
   * output a human declined to look at. Recommended value on a moderated
   * deployment: 72. Kept as a string (not z.coerce.number) so "unset" and
   * "0 hours" stay distinguishable — see lib/reconcile/hold-expiry.ts.
   */
  JOB_HOLD_TTL_HOURS: z.string().default(""),
  /**
   * Max nodes a single workflow execution can run concurrently while concurrency
   * lanes are not enforced (default 6). Ignored once they are: the run then
   * dispatches up to ORCHESTRATOR_DISPATCH_WIDTH and the user's lanes limit it.
   */
  MAX_CONCURRENT_NODES_PER_EXECUTION: z.coerce.number().int().min(1).max(20).default(6),
  /**
   * Concurrency lanes (lib/concurrency-lanes/). Community / Business: how many
   * jobs of each lane one line (user × payer) runs at once. Nodaro Cloud sizes
   * lines by plan and ignores these four.
   */
  LANE_PROVIDER_PER_USER: z.coerce.number().int().min(1).max(500).default(12),
  LANE_LLM_PER_USER: z.coerce.number().int().min(1).max(500).default(24),
  LANE_LOCAL_PER_USER: z.coerce.number().int().min(1).max(500).default(24),
  LANE_RUN_PER_USER: z.coerce.number().int().min(1).max(500).default(12),
  /** Minutes a queued job may wait for a free slot before it fails and is refunded. */
  LANE_QUEUE_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(1440).default(120),
  /** Minutes a live (synchronous) request may wait for a free slot before it answers busy. */
  LANE_LIVE_WAIT_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  /** Community / Business: the fallback of the lanes-enforced switch. Strict parse: only "true" or "1" enable it. */
  LANES_ENFORCED: z.string().optional().transform((v) => v === "true" || v === "1"),
  /** Nodes one run may dispatch at once while lanes are enforced — one level, its list fan-outs, its sub-workflows (the lanes then do the limiting). */
  ORCHESTRATOR_DISPATCH_WIDTH: z.coerce.number().int().min(1).max(500).default(50),
  /** Share of the video worker pool coordinator jobs may hold at once. */
  LANE_SERVER_COORDINATOR_SHARE: z.coerce.number().min(0.1).max(1).default(0.4),
  /** Share of every background worker pool one user (all payer lines together) may hold at once. */
  LANE_SERVER_USER_SHARE: z.coerce.number().min(0.05).max(1).default(0.25),
  /**
   * Collections (migration 462) off Nodaro Cloud: how many collections one
   * account may have, and how many records one collection may hold — past the
   * records ceiling the OLDEST records are evicted after each write. Unset =
   * no ceiling. On Nodaro Cloud the caps come from the account's tier
   * (`COLLECTION_TIER_CAPS` in @nodaro/shared) and these are ignored.
   */
  COLLECTIONS_MAX_PER_USER: z.coerce.number().int().min(1).optional(),
  COLLECTIONS_MAX_RECORDS_PER_COLLECTION: z.coerce.number().int().min(1).optional(),
  /** BullMQ concurrency for the video worker (default 50). Safe to set high — work is I/O-bound (external API calls). */
  VIDEO_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(200).default(50),
  /** Background scrapes one video-worker process runs at once (default 10; decided 2026-11-01). Over it a scrape waits on the queue, holding no worker slot. */
  VIDEO_WORKER_SCRAPE_CONCURRENCY: z.coerce.number().int().min(1).max(200).default(10),
  /** BullMQ concurrency for the orchestrator worker (default 20). I/O-bound — just DB polling and job dispatching. */
  ORCHESTRATOR_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(20),
  /** BullMQ concurrency for the render worker (default 2). CPU-bound — each render spawns headless Chrome. */
  RENDER_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  /** Max concurrent ffmpeg child processes (default 4). FFmpeg is CPU-bound; too many parallel processes thrash the box. Applies across every ffmpeg node (resize, combine, social-format, etc.). */
  FFMPEG_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  /** ffmpeg memory admission (`providers/video/ffmpeg-memory.ts`, which owns the defaults): every ffmpeg reserves its predicted peak from (limit − reserve) × headroom before it starts. The limit is the container's cgroup memory limit; this is the limit to assume when it has none (default: the host's memory). */
  FFMPEG_MEMORY_LIMIT_MIB: z.coerce.number().int().min(1).optional(),
  /** Memory kept back from the ffmpeg budget for the Node processes and the rest of the container (default 2048 MiB). */
  FFMPEG_MEMORY_RESERVE_MIB: z.coerce.number().int().min(0).optional(),
  /** Share of (limit − reserve) the ffmpeg launches may reserve together, in (0, 1] (default 0.9). */
  FFMPEG_MEMORY_HEADROOM: z.coerce.number().gt(0).max(1).optional(),
  /** One fixed MiB figure for an ffmpeg launch that predicts nothing. Unset (default): the thread-scaled estimate, 393 + 22.9 × threads MiB. */
  FFMPEG_DEFAULT_PEAK_MIB: z.coerce.number().int().min(1).optional(),
  /** Where the ffmpeg memory budget is spent: `redis` (default) — ONE budget shared by every process of the container through a Redis ledger, keyed by RAILWAY_REPLICA_ID (else the hostname); `local` — this process spends the whole budget alone (one process per container, tests). */
  FFMPEG_MEMORY_LEDGER: z.enum(["redis", "local"]).default("redis"),
  /** Where the per-account cap on running video downloads is counted: `redis` (default) — ONE count shared by every backend process and replica through the Redis the queues already use (keys `download:slots:{<account id>}`), so a card download and a run's download of one account count against each other; `local` — this process counts its own downloads only (one backend process, tests). When Redis is unreachable the cap falls back to the local count by itself. */
  DOWNLOAD_SLOT_LEDGER: z.enum(["redis", "local"]).default("redis"),
  /** The share of the ffmpeg memory budget ONE process may spend while the shared ledger is unreachable, in (0, 1] (default 0.5: the heavy renders run in the video worker and the render worker, so half each never sums past the whole; the server's lighter in-process launches are the residual). */
  FFMPEG_MEMORY_LOCAL_SHARE: z.coerce.number().gt(0).max(1).optional(),
  /** Shared secret for authenticating internal orchestrator → API calls (replaces the unreliable `req.ip === 127.0.0.1` check). MUST be set to ≥32 random bytes hex. In Docker, start.sh auto-generates one if unset so all sibling processes inherit the same value. */
  INTERNAL_ORCHESTRATOR_SECRET: z.string().min(32, "INTERNAL_ORCHESTRATOR_SECRET must be at least 32 characters (use `openssl rand -hex 32`)"),
  /** Cloud: the plugin daemon host's internal listener (`dist/plugin-daemons.js`). `/health` answers openly; every other route requires the internal secret above. */
  PLUGIN_DAEMONS_PORT: z.coerce.number().int().min(1).max(65535).default(9100),
  /** Bind address of that listener. `::` accepts IPv4 and IPv6 — a platform private network may resolve over IPv6 only. */
  PLUGIN_DAEMONS_HOST: z.string().min(1).default("::"),
  /** Where the API reaches the daemon host: loopback when it runs inside the app container, the daemon service's private address when it runs as its own service. A bare http(s) origin only — every request to it carries the internal secret. */
  PLUGIN_DAEMONS_URL: z
    .string()
    .url()
    .default("http://127.0.0.1:9100")
    .refine(isBareHttpOrigin, "PLUGIN_DAEMONS_URL must be a bare http(s) origin — no credentials, path, query or fragment"),
  /** Master feature flag for the MCP server. Default false; set to true once v1.2 ships.
   *  Strict parsing: only "true" or "1" are truthy; anything else (incl. "false", "0", "", or unset) is false.
   *  z.coerce.boolean() would be wrong here — Boolean("false") === true, so MCP_ENABLED=false would silently enable. */
  /** Auto-recharge kill switch (design 2026-07-05 §5.2 step 5). Default OFF;
   *  guards the trigger+charge path only — webhook provisioning stays on so
   *  in-flight PaymentIntents settle. Strict parsing like MCP_ENABLED. */
  AUTO_RECHARGE_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Hosted deployments whose billing status the admin page reads (JSON array
   *  of `{ "name", "url", "key" }`; `key` must be a READ-ONLY billing
   *  integration key, `ndr_bill_ro_…`, minted by that deployment's billing
   *  account). Parsed and validated by `ee/routes/admin-hosted-deployments.ts`;
   *  unset = the page lists none. */
  HOSTED_DEPLOYMENTS: z.string().optional(),
  /** Length-based speech pricing (decided 2026-10-06): Text to Speech and Text
   *  to Dialogue reserve per started 100 characters instead of the flat row.
   *  Default OFF — the two seams (route guards, orchestrator override) are
   *  byte-identical to today while it is off. Boot-time, per environment:
   *  staging runs `dev` code on the production database, so this is the one
   *  switch that can be on there and off in production. Strict parsing like
   *  MCP_ENABLED. Read through `speechLengthPricingEnabled()`. */
  SPEECH_LENGTH_PRICING_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Saving a Voice Design result as a voice the account can use again
   *  (POST /v1/voice-clones/from-design, the save_designed_voice MCP tool, the
   *  editor's Save voice). Default OFF: the route answers 503 feature_disabled
   *  and the editor offers no Save action. Every saved voice takes one of the
   *  voice slots of the deployment's speech-provider account, which all users
   *  share, so it is switched on only where that account has room. Strict
   *  parsing like MCP_ENABLED. Read through `savedVoicesEnabled()`. */
  SAVED_VOICES_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** How many designed voices one account may keep saved (decided 2026-12-01:
   *  2). Voices cloned before cloning was retired do not count. Read through
   *  `savedVoicesPerUser()`. */
  SAVED_VOICES_PER_USER: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(0).max(1000).default(SAVED_VOICES_PER_USER_DEFAULT),
  ),
  /** How many times one account may save a designed voice in any 30 days
   *  (a delete gives no save back): the brake on saving and deleting in a
   *  loop, which would spend the provider account's voice additions for every
   *  user. Read through `savedVoiceSavesPerPeriod()`. */
  SAVED_VOICES_SAVES_PER_30_DAYS: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(0).max(1000).default(SAVED_VOICES_SAVES_PER_PERIOD_DEFAULT),
  ),
  /** The most designed voices the whole deployment keeps saved, across every
   *  account. Unset = no ceiling of the deployment's own (the provider
   *  account's is the only one). Set it below the provider account's voice
   *  slots to keep some free for what else uses them. Read through
   *  `savedVoicesTotalMax()`. */
  SAVED_VOICES_TOTAL_MAX: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(0).max(100000).optional(),
  ),
  /**
   * The editor agent features this deployment offers (`EDITOR_AGENT_FEATURE_NAMES`),
   * as a comma list: `crew` turns on the MCP tools `editor_set_crew` and
   * `editor_show` and the routes they reach; `runs` turns on the MCP tools
   * `editor_run_ai_edit`, `editor_get_run`, `editor_answer_run` and
   * `editor_stop_run`, and the routes and commands an agent's Edit with AI
   * runs take; `projects` turns on the routes that read the person's editor
   * projects for an agent and a session opened on a project's version; `export`
   * turns on an agent's export of the open project to the person's Media
   * (`editor_export`, `editor_get_export`, `editor_cancel_export`). Any case; spaces, blanks and
   * repeats are ignored. Unset or blank: none, and those tools and routes do
   * not exist here (Cloud only either way: the editor sessions are). A name
   * that is not a feature stops the boot, so a typo never ships a deployment
   * without the feature it meant to turn on. Read through
   * `editorAgentFeatureOn()`.
   */
  EDITOR_AGENT_FEATURES: z.preprocess(
    (v) => (typeof v === "string" ? [...new Set(v.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name.length > 0))] : []),
    z.array(z.enum(EDITOR_AGENT_FEATURE_NAMES)),
  ),
  /** Multi-tenant organizations rollout gate (cloud only — see hasOrganizations()).
   *  Default OFF so the feature ships dark and is flipped on deliberately at
   *  launch; the migrations run everywhere regardless. Strict parsing like
   *  MCP_ENABLED. */
  ORGS_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Community cloud-connect (Phase 4a). Gates the community_instance DCR
   *  branch and the connected-instances surface. Default OFF — also guards
   *  the window before migration 312 reaches the shared DB. Strict parse. */
  COMMUNITY_CONNECT_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Spend-surface enforcement kill switch (decision log D1, 2026-08-12):
   *  when on, pay-as-you-go accounts (stored free + lifetime top-ups > 0) are
   *  blocked from SPENDING via first-party consumer surfaces (source web /
   *  extension on a browser-session JWT) with 403 subscription_required.
   *  Buying credits and all programmatic surfaces stay open. Default OFF;
   *  strict parsing like MCP_ENABLED. */
  PAYG_WEB_BLOCK_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Comma-separated user ids exempt from the payg web block (grandfathered
   *  accounts that purchased before the surface model changed). */
  PAYG_WEB_BLOCK_EXEMPT_USER_IDS: z.string().default(""),
  MCP_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Experimental: the MCP endpoint builds its tools once per build shape and
   *  serves each request from that shared build with its own session, instead
   *  of building every tool for every request (lib/mcp/tools-built-once.ts).
   *  Default OFF, which serves exactly as before. Strict parsing like
   *  MCP_ENABLED. Read through mcpToolsBuiltOnce(). */
  MCP_TOOLS_BUILT_ONCE: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Kill switch for the in-app Workflow Copilot (cloud). Unset/false = the
   *  routes answer 503 feature_disabled. Strict parsing like MCP_ENABLED; the
   *  admin `copilot_enabled` app setting can additionally pause it at runtime. */
  COPILOT_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /** Site Capture (POST /v1/site-capture and the capture_site MCP tool). On by
   *  default; "false" keeps the route unregistered and the tool unlisted on this
   *  install. Read through siteCaptureEnabled(). */
  SITE_CAPTURE_ENABLED: z.string().optional().transform(parseSiteCaptureEnabled),
  /** Kill switch for the faststart rewrite of uploaded MP4/MOV video (decided
   *  2026-10-08). On by default; "false" stores every upload exactly as sent,
   *  on every lane, from the next boot. Read through uploadFaststartEnabled(). */
  UPLOAD_FASTSTART_ENABLED: z.string().optional().transform(parseUploadFaststartEnabled),
  /** Concurrent faststart remuxes of an imported recording per process (decided
   *  2026-10-08); past it the file is stored as fetched, with a warning. Default 2.
   *  Read through uploadFaststartMaxFileRemuxes(). */
  UPLOAD_FASTSTART_MAX_FILE_REMUXES: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(1).max(16).default(UPLOAD_FASTSTART_MAX_FILE_REMUXES_DEFAULT),
  ),
  /**
   * The most upload bytes this process holds in memory at once, in MiB, across
   * the buffered upload routes (lib/upload-buffer-budget.ts). Past it a new or
   * still-arriving upload is answered 503 `uploads_busy` with Retry-After;
   * past one caller's share of it, 429 `too_many_uploads_in_progress`.
   * Unset or blank: derived from the machine's memory (an eighth of the
   * container limit or total memory, at least 1536 and at most 8192). `0`
   * turns it off; any other value below 64 or above 1048576 refuses to boot.
   */
  UPLOAD_BUFFER_BUDGET_MB: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    z.coerce
      .number()
      .int()
      .refine((v) => v === 0 || (v >= 64 && v <= 1_048_576), {
        message: "0 (off) or a whole number of MiB from 64 to 1048576",
      })
      .optional(),
  ),
  /**
   * The largest file one upload request may carry, in MiB (lib/upload-limits.ts):
   * each kind's limit on the buffered upload routes (`POST /v1/upload`, the
   * older `/v1/upload/image` and `/v1/upload/audio`, the MCP upload link and
   * page) becomes the smaller of its own (image 25, audio 50, video 500,
   * document 25) and this. For a deployment behind a proxy that refuses large
   * request bodies: set it under that proxy's cap. Unset or blank: 500, so no
   * kind is lowered. A whole number from 1 to 500; anything else refuses to
   * boot. Never lowers what the server fetches for itself, and never limits
   * the large-upload lane (its bytes go straight to storage).
   */
  UPLOAD_DIRECT_MAX_MB: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    z.coerce
      .number()
      .refine((v) => Number.isInteger(v) && v >= 1 && v <= 500, {
        message: "a whole number of MiB from 1 to 500",
      })
      .default(500),
  ),
  /**
   * Whether clients send a video or audio file larger than 64 MiB (or than
   * its kind's direct limit, when that is lower) through the large-upload lane
   * on their own (lib/upload-limits.ts `largeUploadThresholdBytes`):
   * `GET /v1/uploads/limits` then answers `large.thresholdBytes`, and the SDK's
   * `uploads.upload` follows it. `off` (the default) advertises no threshold:
   * clients use the lane only for a file `POST /v1/upload` cannot take, as
   * before. Turn it `on` only once the media bucket takes cross-origin `PUT`
   * from every uploading page (docs/deployment.md). Blank = unset. Anything
   * but `on` / `off` (any case) refuses to boot.
   */
  LARGE_UPLOAD_AUTO: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["on", "off"]).default("off"),
  ),
  /** The preview stop rule (a run stops at a render set to Preview; nothing
   *  downstream runs until Render final). Rollout gate, decided 2026-10-05:
   *  on in staging, off in production until Render final ships. Off = every
   *  surface behaves as before the rule existed. start.sh hands the same
   *  value to the editor through /config.js, so one variable drives both.
   *  Strict parsing like MCP_ENABLED. Read through `previewStopRuleEnabled()`. */
  PREVIEW_STOP_RULE_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  /**
   * Whether THIS process fires scheduled workflows (the schedule cron,
   * `lib/schedule-cron.ts`). Unset = the deployment default, see
   * `scheduleTriggersEnabled()`: on Railway only the environment named
   * `production` fires (staging shares production's database and would
   * otherwise fire production users' schedules on staging's build); off
   * Railway every install fires, as it always has. Tri-state and strict:
   * `true`/`1` on, `false`/`0` off, blank = unset, anything else refuses to
   * boot — a typo must not silently pick a side.
   */
  SCHEDULE_TRIGGERS_ENABLED: z
    .string()
    .optional()
    .transform((v) => {
      const trimmed = v?.trim().toLowerCase()
      return trimmed ? trimmed : undefined
    })
    .refine(
      (v) => v === undefined || v === "true" || v === "1" || v === "false" || v === "0",
      "SCHEDULE_TRIGGERS_ENABLED must be true, 1, false or 0 (or unset for the deployment default)",
    )
    .transform((v) => (v === undefined ? undefined : v === "true" || v === "1")),
  /**
   * Dynamic Client Registration mode. "open" (the default, decided 2026-12-03)
   * = any MCP client may register, whatever its name: the consent screen names
   * it and where it will redirect, and the open-registration cap bounds what an
   * abandoned attempt leaves behind (routes/oauth-register.ts). "allowlist" =
   * only the client_names on MCP_DCR_ALLOWLIST; "off" = DCR disabled entirely
   * (returns 403).
   */
  MCP_DYNAMIC_REGISTRATION: z.enum(["allowlist", "open", "off"]).default("open"),
  /**
   * Comma-separated client_name values that may register dynamically. Only
   * used when MCP_DYNAMIC_REGISTRATION="allowlist". Unset or blank = every
   * client the MCP client table names (`MCP_CLIENT_PRODUCTS`,
   * @nodaro/render-rules) and the names this list held before it
   * (routes/oauth-register.ts `DEFAULT_DCR_ALLOWLIST`).
   */
  MCP_DCR_ALLOWLIST: z.string().default(""),
  /**
   * The clients that may use the MCP endpoint, by `client_id` (decided
   * 2026-11-11): comma-separated ids of developer apps the deployment created
   * itself. Unset or blank = no list, and every other MCP lever keeps its
   * meaning. When set, the endpoint accepts only tokens issued to a listed
   * client, the sign-in refuses any other client that asks for MCP before
   * consent, and self-registration answers as `MCP_DYNAMIC_REGISTRATION=off`.
   * A malformed value (an entry that is not `app_` + 32 hex, a self-registered
   * `ndr_dcr_` id) is refused at boot. Read through `lib/mcp-listed-clients.ts`.
   */
  MCP_ALLOWED_CLIENT_IDS: z.string().default(""),
  /**
   * The listed client(s) that may exchange a signed assertion from the
   * deployment's own identity provider for an MCP access token, with no
   * consent click (decided 2026-11-11): POST /v1/oauth/token with the RFC 7523
   * jwt-bearer grant. Comma-separated developer-app `client_id`s, each also in
   * `MCP_ALLOWED_CLIENT_IDS`, or the boot stops. Unset or blank = the exchange
   * is off and the token endpoint answers it as any grant it does not know.
   * Also needs one `EXTERNAL_SSO_PROVIDERS` entry with an `exchangeAudience`
   * (checked at boot). Read through `lib/mcp-assertion-exchange.ts`.
   */
  MCP_ASSERTION_EXCHANGE_CLIENT_IDS: z.string().default(""),
  /**
   * How long an access token the assertion exchange issues lives, in seconds
   * (decided 2026-11-11): default 3600 (one hour), 300–86400. The application
   * exchanges again whenever it needs a token, so this is never the 90-day
   * lifetime of a consent token. Blank = the default; anything else outside
   * the range stops the boot.
   */
  MCP_ASSERTION_EXCHANGE_TOKEN_TTL_SECONDS: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(300).max(86400).default(3600),
  ),
  /**
   * client_id of the developer app the Figma plugin connects through (see
   * `routes/oauth-plugin-connect.ts`). The operator registers the app once with
   * this deployment's `/v1/oauth/plugin/callback` in its redirect_uris and the
   * plugin scopes in scopes_requested, then names it here. Empty = the plugin
   * connect routes answer 503 and nothing else changes.
   */
  FIGMA_PLUGIN_OAUTH_CLIENT_ID: z.string().default(""),
})

export type Edition = "community" | "business" | "cloud"

/** community = source-available self-host, no credits, no admin */
export function isCommunity(): boolean {
  return config.EDITION === "community"
}

/** business = self-hosted with admin, user mgmt, no credits */
export function isBusiness(): boolean {
  return config.EDITION === "business"
}

/** cloud = full SaaS with credits, billing, markup */
export function isCloud(): boolean {
  return config.EDITION === "cloud"
}

/** business + cloud have admin panel and user management */
export function hasAdmin(): boolean {
  return config.EDITION === "business" || config.EDITION === "cloud"
}

/** only cloud edition has credit system */
export function hasCredits(): boolean {
  return config.EDITION === "cloud"
}

/**
 * LLM calls are priced per model on their real token cost (a hold first, the
 * actual cost at settle) — the default wherever credits exist. The
 * `LLM_TIER_PRICING_ROLLBACK` switch returns every LLM call to the earlier tier
 * pricing, byte for byte. Read the switch only through this helper.
 */
export function llmMeteredPricing(): boolean {
  // R33: also the metered schema (551 + 552 + 554) must be confirmed present — until
  // it is, exactly the rollback's tier path (lib/llm-metered-schema-gate.ts).
  return hasCredits() && !config.LLM_TIER_PRICING_ROLLBACK && llmMeteredSchemaReady()
}

/** business + cloud are multi-user (community is single-user → sharing is inert) */
export function isMultiUser(): boolean {
  return config.EDITION === "business" || config.EDITION === "cloud"
}

/**
 * Organizations / workspaces / memberships — cloud edition AND the runtime
 * ORGS_ENABLED flag. An edition test alone would light the feature up for
 * every production user the moment the code merges; the flag is the launch
 * lever. Every org route registers behind this, every org UI element hides
 * behind its frontend twin.
 */
export function hasOrganizations(): boolean {
  return config.EDITION === "cloud" && config.ORGS_ENABLED
}

/**
 * Whether this deployment offers an editor agent feature (`EDITOR_AGENT_FEATURES`).
 * Read at every use, never kept: a test turns a feature on by setting the list.
 */
export function editorAgentFeatureOn(feature: EditorAgentFeature): boolean {
  return config.EDITOR_AGENT_FEATURES.includes(feature)
}

/** The one Railway environment that fires scheduled workflows by default. */
export const SCHEDULE_TRIGGERS_DEFAULT_RAILWAY_ENVIRONMENT = "production"

/**
 * Whether scheduled workflows fire here, given an explicit setting (or none)
 * and Railway's environment name (or none). Pure, so the decision is pinned
 * directly: an explicit value wins; otherwise an install off Railway fires
 * and, on Railway, only `production` does.
 */
export function resolveScheduleTriggersEnabled(
  explicit: boolean | undefined,
  railwayEnvironmentName: string | undefined,
): boolean {
  if (explicit !== undefined) return explicit
  const railway = railwayEnvironmentName?.trim()
  if (!railway) return true
  return railway === SCHEDULE_TRIGGERS_DEFAULT_RAILWAY_ENVIRONMENT
}

/**
 * Whether this process fires scheduled workflows. `RAILWAY_ENVIRONMENT_NAME`
 * is injected by Railway and read at CALL time (like `lib/runtime-env.ts`),
 * never memoized.
 */
export function scheduleTriggersEnabled(): boolean {
  return resolveScheduleTriggersEnabled(config.SCHEDULE_TRIGGERS_ENABLED, process.env.RAILWAY_ENVIRONMENT_NAME)
}

/** Site Capture is offered on this install (the SITE_CAPTURE_ENABLED switch; default on). */
export { parseSiteCaptureEnabled }

/** The MCP endpoint serves requests from tools built once per build shape (MCP_TOOLS_BUILT_ONCE; default off). */
export function mcpToolsBuiltOnce(): boolean {
  return config.MCP_TOOLS_BUILT_ONCE
}

export function siteCaptureEnabled(): boolean {
  return config.SITE_CAPTURE_ENABLED
}

/** Uploaded MP4/MOV video is rewritten with its index in front (the UPLOAD_FASTSTART_ENABLED switch; default on). */
export function uploadFaststartEnabled(): boolean {
  return config.UPLOAD_FASTSTART_ENABLED
}

/** Most faststart remuxes of an imported recording one process runs at once (UPLOAD_FASTSTART_MAX_FILE_REMUXES; default 2). */
export function uploadFaststartMaxFileRemuxes(): number {
  return config.UPLOAD_FASTSTART_MAX_FILE_REMUXES
}

/** Length-based speech pricing is on for this process (SPEECH_LENGTH_PRICING_ENABLED; default off). */
export function speechLengthPricingEnabled(): boolean {
  return config.SPEECH_LENGTH_PRICING_ENABLED
}

/** A designed voice can be saved on this deployment (SAVED_VOICES_ENABLED; default off). */
export function savedVoicesEnabled(): boolean {
  return config.SAVED_VOICES_ENABLED
}

/** How many designed voices one account may keep saved (SAVED_VOICES_PER_USER; default 2). */
export function savedVoicesPerUser(): number {
  return config.SAVED_VOICES_PER_USER
}

/** How many times one account may save a designed voice in any 30 days (SAVED_VOICES_SAVES_PER_30_DAYS; default 6). */
export function savedVoiceSavesPerPeriod(): number {
  return config.SAVED_VOICES_SAVES_PER_30_DAYS
}

/** The deployment's own ceiling of saved designed voices across every account (SAVED_VOICES_TOTAL_MAX), or null for none. */
export function savedVoicesTotalMax(): number | null {
  return config.SAVED_VOICES_TOTAL_MAX ?? null
}

function loadConfig() {
  const result = envSchema.safeParse(process.env)
  if (!result.success) {
    // A rule's own message rides along with the variable it names (a number out of range says what it takes).
    const missing = result.error.issues.map((i) => (i.code === "custom" ? `${i.path.join(".")} (${i.message})` : i.path.join("."))).join(", ")
    throw new Error(`Missing or invalid env vars: ${missing}`)
  }
  // A deployment that must stay on Stripe's test mode: refused here, at boot, in every process, naming the setting.
  const liveStripeKey = liveStripeKeyProblem(process.env)
  if (liveStripeKey) throw new Error(`Invalid env vars: ${liveStripeKey}`)
  // A production install on the public default Supabase keys (the compose file's): refused in every process.
  // start.sh asks the same rule before anything starts (lib/selfhost-keys-check.ts); this covers a process started without it.
  const selfhostKeys = selfhostKeysProblem(process.env)
  if (selfhostKeys) throw new Error(`Invalid env vars: ${selfhostKeys}`)
  // Settings that only make sense together: refused here, at boot, naming the setting.
  const movedPages = movedPagesSettingsProblem(result.data)
  if (movedPages) throw new Error(`Invalid env vars: ${movedPages}`)
  // The MCP client list is sign-in policy: a value that cannot be read must stop the boot, never be ignored.
  const mcpClients = mcpAllowedClientIdsProblem(result.data)
  if (mcpClients) throw new Error(`Invalid env vars: ${mcpClients}`)
  // So is the assertion exchange's client list: every entry must be a client the MCP list names.
  const exchangeClients = assertionExchangeClientIdsProblem(result.data)
  if (exchangeClients) throw new Error(`Invalid env vars: ${exchangeClients}`)
  return result.data
}

const baseConfig = loadConfig()

export const config = {
  ...baseConfig,
  /**
   * Parsed `string[]` form of `MCP_DCR_ALLOWLIST` (split on commas, trimmed,
   * empties dropped). Empty when unset: the registration route then admits
   * its default list (routes/oauth-register.ts `DEFAULT_DCR_ALLOWLIST`).
   */
  MCP_DCR_ALLOWLIST_PARSED: baseConfig.MCP_DCR_ALLOWLIST.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0),
}
export type Config = z.infer<typeof envSchema> & { MCP_DCR_ALLOWLIST_PARSED: string[] }

// ---------------------------------------------------------------------------
// Provider keys are LIVE.
//
// `config.KIE_API_KEY` & co (the seven ids in lib/provider-keys-runtime.ts)
// are getters, not the parsed strings: they resolve through
// resolveProviderKey(), i.e. the environment value first, and — where env is
// empty — the operator-supplied key stored encrypted in provider_credentials
// (loaded at boot and refreshed on write / TTL by lib/provider-credentials.ts).
// That is what lets a self-hoster paste a key on /setup and Run without a
// restart, while the ~120 existing read sites stay untouched — every one of
// them reads per call (KIE, ElevenLabs, fal, the LLM lanes) or through a
// token-checking factory (Replicate, Gemini), see tools/check-provider-key-captures.mjs.
//
// Setters exist because tests assign `config.ELEVENLABS_API_KEY = "…"`; they
// write the env layer, which keeps precedence intact. Tests that vi.mock this
// module with a plain object never see any of this — that is deliberate: do
// not "simplify" the getters back into fields.
// ---------------------------------------------------------------------------
setEnvProviderKeys(
  Object.fromEntries(
    PROVIDER_KEY_IDS.map((id) => [id, (baseConfig as Record<string, unknown>)[PROVIDER_KEY_ENV[id]] as string | undefined]),
  ) as Partial<Record<ProviderKeyId, string>>,
)
for (const id of PROVIDER_KEY_IDS) {
  const envVar = PROVIDER_KEY_ENV[id]
  // Only keys the schema actually declares (keeps this safe if a provider is
  // added to the runtime list before its env var reaches the schema).
  if (!(envVar in baseConfig)) continue
  Object.defineProperty(config, envVar, {
    enumerable: true,
    configurable: false,
    get: () => resolveProviderKey(id)?.value ?? "",
    set: (value: string) => setEnvProviderKey(id, value),
  })
}
