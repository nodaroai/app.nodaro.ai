#!/usr/bin/env node
/**
 * Admin-client import lint — paired with tenant-scope lint as part of the
 * cross-tenant IDOR prevention strategy (see backend/scripts/check-tenant-
 * scope.mjs, CLAUDE.md roadmap #2).
 *
 * The backend's `../lib/supabase.ts` exports a Supabase client initialized
 * with the service-role key. It BYPASSES RLS. Any route that imports it
 * therefore has no tenant-isolation backstop — every ownership check must
 * be in-handler. A missed `.eq("user_id", userId)` is an IDOR.
 *
 * This check bans new imports of the admin client from `backend/src/routes/`
 * unless the file is on an explicit allow-list of routes where service-role
 * is genuinely required (admin routes, webhooks, OAuth callbacks, public
 * share-token / gallery paths, app runtime, API token handler).
 *
 * Every current import site is captured in the baseline. Adding a new
 * route that imports the admin client without joining the allow-list or
 * refactoring to a user-scoped client will fail CI. This creates review
 * pressure for the forthcoming request-scoped-client migration (roadmap #4)
 * without requiring it upfront.
 *
 * To add a new allow-listed route: add its path pattern to ALLOWED_PATHS
 * with a justification comment.
 * When refactoring an existing baseline entry off the admin client:
 * re-run with --update-baseline to remove the entry.
 */
// @reads backend/src/routes/** backend/src/nodes/*/route*.ts backend/scripts/admin-client-import-baseline.json
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"

const __dirname = fileURLToPath(new URL(".", import.meta.url))
const BACKEND_ROOT = resolve(__dirname, "..")
const ROUTES_DIR = join(BACKEND_ROOT, "src", "routes")
const BASELINE_PATH = join(__dirname, "admin-client-import-baseline.json")

// Matches any import statement pulling from `…/lib/supabase` (with or
// without a `.js` suffix). Named, default, and renamed imports all qualify.
const ADMIN_IMPORT_RE = /^\s*import\b[\s\S]*?from\s+["']([^"']*\/lib\/supabase)(?:\.js)?["']/

// ---------------------------------------------------------------------------
// Allow-list — routes where service-role is genuinely required. Justification
// REQUIRED for every entry. Superset of tenant-scope allow-list: additional
// entries cover routes that DO scope per-query by user_id but are currently
// written against the admin client (legacy — will migrate under roadmap #4).
// ---------------------------------------------------------------------------

const ALLOWED_PATHS = [
  // Media discard: reads ONLY the caller's own assets row (user_id = req.userId)
  // and counts the caller's own jobs referencing the URL, then hands off to
  // media-process's deleteSourceAfterProcess (that route is in the legacy
  // baseline), whose ownership verdict and referrer checks need the
  // cross-user rows naming the same key. Every read is scoped to the caller;
  // nothing of another user's is returned.
  /^src\/routes\/media-discard\.ts$/,

  // Render final quote (#1922): reads the workflow and a prior execution's node
  // states for the caller, the same reads POST /v1/workflows/:id/run makes (that
  // route is in the legacy baseline). Ownership is checked explicitly before any
  // read is used: workflowAccessFromRow(req.userId, …) and continuationRefusal
  // ({ userId }) answer 404 for anything not the caller's.
  /^src\/routes\/workflow-render-final\.ts$/,

  // App run Retry (continue a failed app run): reads the runner's own run
  // (scoped by runner_id), the published version it ran (matched to the slug's
  // workflow, the creator's block checked), and the failed execution's states
  // through loadContinuationSource, then writes the runner's own continuation
  // execution and moves the run's pointer — the same reads and writes as the
  // app runner's draft lane and Render final (app-render-final.ts). Ownership
  // is asked of every row: continuationRefusal({ userId }) answers 404 for an
  // execution that is not the caller's.
  /^src\/routes\/app-run-resume\.ts$/,

  // Use-case runs (Tighten Episode, Chapters, Trailer, Clip Pack) + Continue:
  // write the caller's own wrapper job, its fee hold and an inline execution
  // (workflow_id NULL, which the user-scoped policies do not cover), the same
  // lifecycle writes the run routes in the legacy baseline make. Every write is
  // filtered by user_id, and Continue resolves its source through
  // resolveUseCaseContinuation({ userId }), which answers 404 for a run that
  // is not the caller's.
  /^src\/routes\/use-case-run\.ts$/,
  /^src\/routes\/use-case-continue\.ts$/,

  // Admin routes: authorize on req.userRole, legitimately operate across
  // users.
  /^src\/routes\/admin.*\.ts$/,

  // Webhooks: signature- or token-verified, not user-session-authed.
  /^src\/routes\/stripe-webhook\.ts$/,
  /^src\/routes\/social-auth\.ts$/,
  /^src\/routes\/webhook-triggers\.ts$/,

  // External SSO exchange (B6): a pre-authentication route (no user JWT yet).
  // The verified IdP assertion is exchanged for a session, which requires the
  // service-role admin auth API — getUserByEmail/createUser/updateUserById —
  // and a profiles-by-email lookup, none of which a user-scoped client can do.
  // The OAuth-callback class the check's docstring explicitly sanctions;
  // account-linking is takeover-safe (lib/sso-linking.ts).
  /^src\/routes\/sso\.ts$/,

  // text-to-picker: exact twin of describe-to-picker (baseline entry) — same
  // job-lifecycle writes (insert + own-row status updates filtered by
  // user_id); migrates to the user-scoped client together with its twin
  // under roadmap #4.
  /^src\/routes\/text-to-picker\.ts$/,

  // llm-structured: built on the text-to-picker template — same job-lifecycle
  // writes (insert + own-row status updates filtered by user_id); migrates to
  // the user-scoped client with the other LLM job routes under roadmap #4.
  /^src\/routes\/llm-structured\.ts$/,

  /^src\/routes\/webhook-output\.ts$/,
  /^src\/routes\/telegram-webhook\.ts$/,
  // Meta privacy callbacks: server-to-server POSTs from Meta with no user JWT.
  // Authenticated by a timing-safe HMAC over META_APP_SECRET (signed_request).
  // Service-role required because the deletion looks rows up by the Meta user
  // id in `root_internal_id` — there is no session to scope by, and refusing to
  // delete would fail a legal deletion request.
  /^src\/routes\/meta-callbacks\.ts$/,

  // First-touch attribution: writes two columns on the caller's OWN row, scoped
  // `.eq("id", req.userId)` and guarded `.is(<col>, null)` so the write is
  // one-shot. Never reads or writes another user's row.
  //
  // Service-role matches the sibling profile routes (me.ts, credits-balance.ts):
  // `profiles` RLS denies even self-reads by design, so every profile access in
  // this codebase goes through service-role.
  //
  // Note: service-role does NOT make the column tamper-proof — `profiles`'
  // UPDATE policy is a denylist, so the owner can still PATCH it directly via
  // PostgREST. See migration 270's "KNOWN LIMITATION" block for why neither
  // available hardening was shipped. This entry is about the route's tenant
  // scoping, which is correct.
  /^src\/routes\/profile-attribution\.ts$/,

  // Public / share-token / app runtime — cross-user access by design.
  /^src\/routes\/presentation\.ts$/,
  /^src\/routes\/gallery\.ts$/,
  // Cine shots (/v1/shots): the public GET is cross-user by design (opaque id
  // = capability; private shots 404 for non-owners in-handler). Every owner
  // write scopes `.eq("owner_id", req.userId)`.
  /^src\/routes\/shots\.ts$/,
  /^src\/routes\/download\.ts$/,
  /^src\/routes\/app-runner\.ts$/,
  // Render final of an app run (A6.3): reads the published version (any
  // creator's — the app runtime) and the caller's own run, executions and
  // finals. Every run read and write scopes `runner_id = req.userId`, every
  // execution read `user_id = req.userId` and the app's workflow, and
  // continuationRefusal ({ userId, workflowId }) answers 404 otherwise.
  /^src\/routes\/app-render-final\.ts$/,
  /^src\/routes\/component-execute\.ts$/,
  /^src\/routes\/app-analytics\.ts$/,
  /^src\/routes\/published-apps\.ts$/,

  // API tokens: resolved.userId drives scoping internally, distinct from
  // req.userId flow.
  /^src\/routes\/api-tokens\.ts$/,

  // Developer apps CRUD: every read/write scopes by `.eq("owner_user_id",
  // req.userId)` in-handler (audited 2026-04-28). Service-role required
  // for atomic count+insert under the 5-app per-user cap.
  /^src\/routes\/developer-apps\.ts$/,
  // Connected apps (/v1/me/connected-apps): browser-session only; every read
  // and write scopes `.eq("user_id", req.userId)` on the grant in-handler.
  // Service-role required: the listing joins `developer_apps` for the app's
  // name, and that table's RLS lets only the app's OWNER read it (the user
  // who granted access usually is not); revoking writes `developer_app_tokens`,
  // whose RLS gives users SELECT only. Token writes are keyed by the grant id
  // the caller-scoped update just returned, never by a request value alone.
  /^src\/routes\/connected-apps\.ts$/,

  // OAuth: /v1/oauth/token is authenticated by client_id+client_secret,
  // not a user JWT — no user context to drive RLS. Token revocation is
  // RFC 7009 (no info leak about whether token existed). Per-call ownership
  // is enforced via bcrypt-verify of the client secret.
  /^src\/routes\/oauth\.ts$/,

  // OAuth Dynamic Client Registration (RFC 7591): /v1/oauth/register creates
  // developer_apps rows with owner_user_id=NULL — there's no user context at
  // registration time (the row is claimed by a user during the OAuth consent
  // step). Allowlist gate (MCP_DCR_ALLOWLIST) and per-call rate limiting are
  // the abuse mitigations.
  /^src\/routes\/oauth-register\.ts$/,

  // Credits balance/transactions: reads profiles/usage_logs scoped by
  // req.userId in-handler. Cloud-edition only (gated by hasCredits()).
  // Service-role required because profile/usage_logs RLS denies even self-reads
  // by design (every credit query goes through service-role helpers).
  /^src\/routes\/credits-balance\.ts$/,

  // Current-user identity (GET /v1/me): reads the caller's OWN profile row
  // scoped by `.eq("id", req.userId)` (401 if no userId). Service-role required
  // because profiles RLS denies even self-reads by design (same rationale as
  // credits-balance + user-settings).
  /^src\/routes\/me\.ts$/,

  // Extract Audio / Audio Separation: job-creation routes that
  // derive `userId = req.userId` (401 if absent) and INSERT the job with
  // `user_id: userId`. Service-role mirrors the other media-generation routes
  // (audio-isolation is baselined; audio-separation is the same shape).
  /^src\/routes\/extract-audio\.ts$/,
  /^src\/routes\/audio-separation\.ts$/,
  /^src\/routes\/audio-fx\.ts$/,

  // Image Collage: FFmpeg job-creation route. Derives `userId = req.userId`
  // (401 if absent) and INSERTs the job with `user_id: userId` — identical
  // shape to combine-videos (legacy-baselined). Service-role required to insert
  // into `jobs`; no cross-user reads or writes.
  /^src\/routes\/image-collage\.ts$/,

  // Telegram Channel Feed: sync-HTTP job-creation route, same shape as the
  // group above. Derives `userId = req.userId` (401 if absent), INSERTs the
  // job with `user_id: userId`, and scopes every subsequent update by BOTH
  // `id` and `user_id`. Service-role required to insert into `jobs`; no
  // cross-user reads or writes. Mirrors social-publish.ts (legacy-baselined).
  /^src\/routes\/telegram-channel\.ts$/,

  // Social creator info: read-only lookup of what one connected account may
  // post. Derives `userId = req.userId` (401 if absent) and reads the single
  // connection by BOTH `user_id` and `id`, so another user's id answers 404.
  // Service-role required because the row holds the account's sign-in token,
  // which is used here and never returned. Same reads as social-publish.ts
  // (legacy-baselined).
  /^src\/routes\/social-creator-info\.ts$/,

  // Invitations to a shared Instagram post: reads the caller's own connection
  // (user_id = req.userId AND id) for its encrypted tokens, which are used here
  // and never returned, and saves that same row's auto-accept list. No
  // cross-user reads or writes. Same shape as social-creator-info.ts.
  /^src\/routes\/social-collab-invites\.ts$/,

  // Assemble Narrated Video: FFmpeg job-creation route, same shape as
  // Image Collage above. Derives `userId = req.userId` (401 if absent) and
  // INSERTs the job with `user_id: userId`. Service-role required to insert
  // into `jobs`; no cross-user reads or writes.
  /^src\/routes\/assemble-narrated-video\.ts$/,

  // Node presets: per-user CRUD collection. Every handler derives
  // `userId = req.userId` (401 if absent); LIST/DELETE scope by
  // `.eq("user_id", userId)` and CREATE/IMPORT INSERT with `user_id: userId`.
  // Service-role mirrors the other per-user collection routes (characters,
  // locations) — node_presets RLS (`auth.uid() = user_id`) is the DB-level guard.
  /^src\/routes\/node-presets\.ts$/,
  /^src\/routes\/node-preset-groups\.ts$/,

  // Prompt snippets: per-user CRUD collection, same shape as node-presets.
  // Every handler derives `userId = req.userId` (401 if absent); LIST scopes
  // by `.eq("user_id", userId)`, CREATE inserts `user_id: userId`, PATCH and
  // DELETE chain `.eq("id", id).eq("user_id", userId)`. Writes are editor-only
  // (rejectProgrammaticAuth); prompt_snippets RLS (`auth.uid() = user_id`) is
  // the DB-level guard.
  /^src\/routes\/prompt-snippets\.ts$/,

  // Saved posts (the inspiration wall): per-user CRUD collection, same shape
  // as prompt-snippets. Every handler derives `userId = req.userId` (401 if
  // absent) and every query chains `.eq("user_id", userId)`; inserts carry
  // `user_id: userId`. saved_posts grants nothing to client roles, so this
  // route (and its tenant-scope lint entry) is the only way in.
  /^src\/routes\/saved-posts\.ts$/,

  // Voice favorites (migration 608): per-user star / unstar / list over
  // `voice_favorites`, same shape as saved-posts. Every handler derives
  // `userId = req.userId` (401 if absent) and every query chains
  // `.eq("user_id", userId)`; the upsert carries `user_id: userId`.
  // voice_favorites grants nothing to client roles, so this route (and its
  // tenant-scope lint entry) is the only way in.
  /^src\/routes\/voice-favorites\.ts$/,

  // Collections (migration 462): per-user CRUD over `collections` and their
  // `collection_records`, same shape as saved-posts. Every handler derives
  // `userId = req.userId` (401 if absent), every query on both tables chains
  // `.eq("user_id", userId)` (records also `.eq("collection_id", id)` after an
  // ownership read), inserts carry `user_id: userId`. Both tables grant nothing
  // to client roles, so this route (and its tenant-scope lint entries) is the
  // only way in. The one other table it reads is the caller's own `profiles`
  // row, for the tier the caps come from.
  /^src\/routes\/collections\.ts$/,

  // Generation sessions (migration 518): per-user CRUD over `generation_sessions`
  // and their `session_items` links, same shape as collections. Both tables
  // grant nothing to client roles. Every query chains `.eq("user_id", userId)`
  // plus the request's workspace side; an import reads only the caller's own
  // jobs; the 518 DB guards refuse any item of another owner.
  /^src\/routes\/generation-sessions\.ts$/,
  // Its item routes (the feed, import, remove / restore / delete for good, and
  // move — migration 561), split out of the file above: the same tables, the
  // same per-user scoping, and a move that is one `move_session_items` call
  // taking the caller's id and workspace.
  /^src\/routes\/generation-session-items\.ts$/,

  // Browser-edit jobs (POST /v1/jobs/from-upload): writes a `jobs` row, which
  // client roles may not insert since migration 474 — the insert goes through
  // the job funnel (lib/insert-job.ts), as on every job-creating route. Its
  // reads are the caller's own: the asset and the source (job or asset) by id
  // AND `user_id`, the recorded job by id AND `user_id`; the object behind the
  // asset is judged by judgeUrlForRecording before it is published.
  /^src\/routes\/jobs-from-upload\.ts$/,

  // Outbound webhook endpoints (migration 521): per-account CRUD over
  // `webhooks` and its delivery log `webhook_deliveries`. Every handler
  // derives the caller from req.userId (401 if absent); every read and write
  // on both tables chains `.eq("user_id", …)` (lib/webhooks/endpoints.ts ::
  // findOwnEndpoint for the endpoint, then the same id + user_id on the
  // write), and a connected app's token is further narrowed to
  // `.eq("app_id", …)`. Both tables grant nothing to client roles (the sealed
  // signing secret must never ride PostgREST), so this route is the only way
  // in. No other table is touched.
  /^src\/routes\/webhook-endpoints\.ts$/,
  // Colour palettes and moodboards (migration 522): per-user CRUD, same shape
  // as saved-posts. Every handler derives `userId = req.userId` (401 if
  // absent), every query chains `.eq("user_id", userId)` and inserts carry
  // `user_id: userId`. Both tables grant nothing to client roles.
  /^src\/routes\/palettes\.ts$/,
  /^src\/routes\/moodboards\.ts$/,

  // Embeds / og-tags: fetch public-facing metadata by id, not user-scoped.
  /^src\/routes\/embed\.ts$/,
  /^src\/routes\/og-tags\.ts$/,

  // Tutorials: admin-curated public content.
  /^src\/routes\/tutorials\.ts$/,

  // Character portrait approval: every supabase call is scoped by req.userId
  // in-handler (.eq("id", id).eq("user_id", req.userId) on jobs + characters).
  // Service-role required because the route writes to characters.source_image_url
  // + canonical_description atomically with the candidate read.
  /^src\/routes\/character-portrait-approval\.ts$/,

  // Character LoRA training: every supabase call scopes by req.userId
  // in-handler (.eq("id", id).eq("user_id", req.userId) on characters + jobs;
  // audited 2026-05-18 + tenant-scope lint enforces). Service-role required
  // for the atomic CAS slot claim — UPDATE-with-RETURNING under RLS would
  // require either a SECURITY DEFINER RPC (heavier) or accept the race.
  /^src\/routes\/character-training\.ts$/,

  // Replicate training webhook: public route (no user JWT context). Signature-
  // verified via Standard Webhooks `validateWebhook` (Replicate SDK).
  // Service-role required because the webhook looks up rows by
  // `lora_training_replicate_id` (globally unique) then writes scoped by
  // `character.user_id`.
  /^src\/routes\/replicate-training-webhook\.ts$/,

  // Location LLM caption: service-role for jobs lookup + locations UPDATE.
  // Every query is scoped by `user_id` in-handler (verified line 82, 122).
  /^src\/routes\/location-llm-caption\.ts$/,

  // Location main-image approval: service-role for parallel jobs + locations
  // fetch. Every query is scoped by `.eq("user_id", userId)` in-handler.
  /^src\/routes\/location-main-image-approval\.ts$/,

  // Location restore: service-role for soft-delete restore. Every query is
  // scoped by `.eq("user_id", userId)` in-handler.
  /^src\/routes\/location-restore\.ts$/,

  // Generate location motion: service-role for job insert + ownership
  // re-check on `attachToLocationId`. Every query is scoped by
  // `.eq("user_id", userId)` in-handler (verified ~lines 80-95).
  /^src\/routes\/generate-location-motion\.ts$/,

  // Generate surround continuation: service-role for job insert +
  // reserveCreditsForJob, plus an ownership re-check on `attachToLocationId`
  // (.eq("id", id).eq("user_id", userId).is("deleted_at", null) BEFORE
  // reserving credits). INSERTs the job with `user_id: userId`; the worker
  // re-verifies ownership via autoAttachLocationAsset before the attach RPC.
  // Owner-scoping is enforced by check-tenant-scope.mjs (locations is a
  // tenant table). Mirrors generate-location-motion.ts / reference-sheet.ts.
  /^src\/routes\/generate-surround-continuation\.ts$/,

  // Reference sheet: job-creation route. Derives userId = req.userId (401 if
  // absent), IDOR-scopes the entity ownership fetch
  // (.eq("id", entityDbId).eq("user_id", userId).is("deleted_at", null)) BEFORE
  // reserving credits, and INSERTs the job with `user_id: userId`. The worker
  // re-verifies ownership. Service-role mirrors the other media-generation
  // routes (generate-*-asset / generate-*-motion).
  /^src\/routes\/reference-sheet\.ts$/,

  // Object LLM caption: service-role for objects lookup + UPDATE. Every
  // query is scoped by `.eq("user_id", userId)` in-handler. Mirrors
  // location-llm-caption.ts (Phase C1b).
  /^src\/routes\/object-llm-caption\.ts$/,

  // Object main-image approval: service-role for parallel jobs + objects
  // fetch and UPDATE. Every query is scoped by `.eq("user_id", userId)`
  // in-handler. Adds cross-link IDOR check on candidate.input_data.
  // attachToObjectId === :id (spec Pass 3 F-26). Mirrors
  // location-main-image-approval.ts (Phase C1b).
  /^src\/routes\/object-main-image-approval\.ts$/,

  // Object restore: service-role for soft-delete restore. Every query is
  // scoped by `.eq("user_id", userId)` in-handler. Uniform "not_found"
  // 404 for all failure paths (Pass 10 F-90b). Mirrors location-restore.ts
  // (Phase C1b).
  /^src\/routes\/object-restore\.ts$/,

  // Generate object motion: service-role for job insert + ownership
  // re-check on `attachToObjectId` BEFORE reserveCreditsForJob (spec Pass 3
  // F-30). Every query is scoped by `.eq("user_id", userId)` in-handler.
  // Mirrors generate-location-motion.ts (Phase C1b).
  /^src\/routes\/generate-object-motion\.ts$/,

  // Animal/Creature entity routes (PR1): faithful service-role mirror of the
  // object entity routes above. Every query is owner-scoped in-handler
  // (.eq("user_id", userId), uniform "not_found" 404); the append_creature_asset
  // RPC is service_role-only; generation routes re-check attachToCreatureId
  // ownership BEFORE reserveCreditsForJob. Owner-scoping guarded by
  // check-tenant-scope.mjs (creatures is in TENANT_TABLES).
  /^src\/routes\/creatures\.ts$/,
  /^src\/routes\/creature-restore\.ts$/,
  /^src\/routes\/creature-main-image-approval\.ts$/,
  /^src\/routes\/creature-llm-caption\.ts$/,
  /^src\/routes\/generate-creature\.ts$/,
  /^src\/routes\/generate-creature-asset\.ts$/,
  /^src\/routes\/generate-creature-motion\.ts$/,

  // Story-to-Video pipelines (Phase 1A): every handler scopes by req.userId
  // in-handler (.eq("user_id", userId) on pipelines + JOIN-based checks for
  // child tables; cross-user rows return 404 to avoid existence leak — audited
  // 2026-05-18). Service-role required because the same supabase client is
  // shared with the BullMQ orchestrator worker (out-of-band, no req context)
  // via the ee/pipelines helpers (credits.ts, engine.ts) — splitting client
  // types between route and worker would fork the helper contract.
  /^src\/routes\/pipelines\.ts$/,

  // Story-to-Video Scene-Context helpers (Phase 1B.3): same justification as
  // pipelines.ts above — every handler ownership-checks the parent pipeline
  // via `.eq("user_id", userId)` in `loadHelperContext` and returns 404 for
  // cross-user rows. Service-role required because the helper LLM dispatch
  // path (`runXxx` in ee/pipelines/llms/helpers/) shares the same supabase
  // client with the BullMQ pipeline worker.
  /^src\/routes\/scene-helpers\.ts$/,

  // Image Critic: same shape as qa-check + image-to-text (both baselined) —
  // creates a jobs row tagged with req.userId, then later updates that row
  // by the server-generated job.id (covered by tenant-scope-ignore comments
  // inline). Service-role required because reserveCreditsForJob +
  // commitReservedCreditsForJob run under the same client. No cross-user
  // reads or writes possible.
  /^src\/routes\/image-critic\.ts$/,

  // Video Retake (LTX 2.3 Pro): creates a jobs row tagged with
  // `user_id: req.userId` (line 93). Service-role required because
  // reserveCreditsForJob runs under the same client and the worker reads
  // the job by `job.id` out-of-band. Mirrors generate-video / extend-video
  // (baselined). No cross-user reads or writes — all queries scope by
  // req.userId at insert time.
  /^src\/routes\/video-retake\.ts$/,

  // AI Avatar (HeyGen): creates a jobs row tagged with `user_id: req.userId`,
  // then reserveCreditsForJob + the audio-duration probe preHandler run under
  // the same service-role client; the BullMQ worker reads the job by `job.id`
  // out-of-band. Mirrors generate-video / extend-video (baselined). No
  // cross-user reads or writes — all queries scope by req.userId at insert time.
  /^src\/routes\/ai-avatar\.ts$/,

  // SwitchX (Beeble relight): creates a jobs row tagged with `user_id: req.userId`,
  // then reserveCreditsForJob + the ffprobe preflight preHandler run under the
  // service-role client; the BullMQ worker reads the job by job.id out-of-band.
  // Mirrors ai-avatar / generate-video (baselined). No cross-user reads or writes —
  // all queries scope by req.userId at insert time.
  /^src\/routes\/switchx\.ts$/,

  // Cinematic Avatar (HeyGen): same shape as ai-avatar — a jobs row tagged with
  // `user_id: req.userId`, reserveCreditsForJob under the service-role client,
  // worker reads by job.id out-of-band. Mirrors generate-video / extend-video
  // (baselined). No cross-user reads or writes.
  /^src\/routes\/cinematic-avatar\.ts$/,

  // Video Director (HyperFrames Phase 1): the create_explainer / create_launch_video
  // MCP tools dispatch here with the internal-orchestrator secret (userId resolved
  // from the request body). The route creates a jobs row tagged with that user's
  // `user_id`, reserveCreditsForJob runs under the service-role client, and the
  // BullMQ video-director worker reads + commits/refunds the job by job.id
  // out-of-band. Mirrors ai-avatar / forced-alignment (baselined). No cross-user
  // reads or writes — the job is scoped to the dispatching user's id at insert time.
  /^src\/routes\/video-director\.ts$/,

  // Video SFX (Replicate mmaudio): creates a jobs row tagged with
  // `user_id: req.userId` (line 196). Service-role required for the same
  // reasons as video-retake — reserveCreditsForJob runs under the same
  // client, worker reads by `job.id` out-of-band, and orphan cleanup deletes
  // by job id. Audited 2026-05-28 (#2834 landed without allowlist update).
  /^src\/routes\/video-sfx\.ts$/,

  // Video Analysis (Gemini video understanding): creates a jobs row tagged
  // with `user_id: req.userId` (401 if absent), then reserveCreditsForJob
  // runs under the same service-role client and the BullMQ worker reads +
  // commits/refunds the job by `job.id` out-of-band. Mirrors video-sfx /
  // ai-avatar (probe preHandler + jobs insert). No cross-user reads or
  // writes — the only DB touch is the insert scoped to req.userId.
  /^src\/routes\/video-analysis\.ts$/,

  // Collect: inline-HTTP route — needs service-role to insert the jobs row +
  // reserve credits before strategy dispatch, then commit/refund on completion.
  // Ownership is enforced via `.eq("user_id", userId)` on every `.update()`
  // against jobs (tenant-scope lint enforces). Mirrors sibling inline-HTTP
  // routes (ai-writer, qa-check, web-scrape) which are baselined as legacy.
  /^src\/routes\/reduce\.ts$/,

  // Extract Audio (FFmpeg audio-demux): creates a jobs row
  // tagged `user_id: req.userId`, then reserveCreditsForJob runs under the same
  // service-role client and the worker reads by `job.id` out-of-band. No cross-
  // user access. Same pattern as video-sfx / video-retake / split-media.
  /^src\/routes\/extract-audio\.ts$/,

  // Onboarding demo seed: writes ONLY the caller's own profiles row via an
  // atomic claim (.eq("id", req.userId).is("demo_seeded_at", null)) and
  // INSERTs a workflow with `user_id: req.userId`. Service-role required
  // because profiles RLS denies even self-writes by design (same rationale
  // as me.ts / credits-balance.ts / profile-attribution.ts). No cross-user
  // reads or writes.
  /^src\/routes\/onboarding\.ts$/,

  // Setup status (self-host install health screen, registers only when
  // !isCloud()): public route with NO user context by design — a broken
  // Supabase config breaks login itself. The only tenant-table touch is a
  // reachability probe (profiles select limit 1) whose rows are never
  // returned; the response is presence/latency booleans only. Service-role
  // required because there is no session to scope by.
  /^src\/routes\/setup-status\.ts$/,

  // 4b exclusive-node relay routes (self-host only). The gvp stop/continue
  // handlers read the jobs row by id to (a) enforce ownership explicitly
  // (row.user_id !== req.userId -> 404, indistinguishable from absent) and
  // (b) map the LOCAL job id to its cloud provider_task_id — the same
  // ownership-checked jobs-row pattern as the baselined job routes. Migrates
  // to the request-scoped client with the rest under roadmap #4.
  /^src\/routes\/nodaro-exclusive\.ts$/,

  // Test fixtures mock the supabase module.
  /^src\/routes\/__tests__\//,
]

function isAllowed(relPath) {
  return ALLOWED_PATHS.some((re) => re.test(relPath))
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

function walkTs(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      walkTs(full, out)
    } else if (name.endsWith(".ts")) {
      out.push(full)
    }
  }
  return out
}

function scan(filePath) {
  const src = readFileSync(filePath, "utf8")
  const lines = src.split("\n")
  const findings = []
  // Multi-line import statements: collect until a closing `"` on the `from` line.
  let buffer = ""
  let bufferStartLine = 0
  let inImport = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!inImport && /^\s*import\b/.test(line)) {
      inImport = true
      buffer = line
      bufferStartLine = i + 1
    } else if (inImport) {
      buffer += "\n" + line
    }
    if (inImport && /from\s+["'][^"']+["']/.test(line)) {
      const m = buffer.match(ADMIN_IMPORT_RE)
      if (m) {
        findings.push({ line: bufferStartLine, importPath: m[1] })
      }
      inImport = false
      buffer = ""
    }
  }
  return findings
}

// Node units' routes (backend/src/nodes/<type>/route.ts | route.ee.ts,
// tools/units/README.md) are routes too: they are checked like src/routes.
function unitRouteFiles() {
  const dir = join(BACKEND_ROOT, "src", "nodes")
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((n) => !n.startsWith("_") && statSync(join(dir, n)).isDirectory())
    .flatMap((n) => ["route.ts", "route.ee.ts"].map((f) => join(dir, n, f)))
    .filter((f) => existsSync(f))
}

function hashImport(importPath) {
  return createHash("sha256").update(importPath).digest("hex").slice(0, 12)
}

function loadBaseline() {
  if (!existsSync(BASELINE_PATH)) return { entries: {}, raw: null }
  const raw = JSON.parse(readFileSync(BASELINE_PATH, "utf8"))
  const entries = {}
  for (const e of raw.entries ?? []) {
    entries[`${e.file}|${e.hash}`] = e
  }
  return { entries, raw }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const updateBaseline = process.argv.includes("--update-baseline")
const files = [...walkTs(ROUTES_DIR), ...unitRouteFiles()].sort()
const { entries: baselineEntries } = loadBaseline()
const consumed = new Set()

let newFailures = 0
const newFailureFiles = new Set()
const currentEntries = []

for (const file of files) {
  const rel = relative(BACKEND_ROOT, file)
  if (isAllowed(rel)) continue
  const findings = scan(file)
  for (const f of findings) {
    const hash = hashImport(f.importPath)
    const key = `${rel}|${hash}`
    currentEntries.push({ file: rel, importPath: f.importPath, hash, line: f.line })
    if (baselineEntries[key]) {
      consumed.add(key)
      continue
    }
    process.stderr.write(
      `\n${rel}:${f.line}  admin-client-import: imports the service-role client from ${f.importPath}\n` +
        `  Routes must either (a) be on ALLOWED_PATHS with a justification, or (b) use a\n` +
        `  request-scoped user client (pending migration under roadmap #4).\n`,
    )
    newFailures++
    newFailureFiles.add(rel)
  }
}

const stale = Object.keys(baselineEntries).filter((k) => !consumed.has(k))

if (updateBaseline) {
  const sorted = currentEntries.sort((a, b) => a.file.localeCompare(b.file))
  writeFileSync(
    BASELINE_PATH,
    JSON.stringify(
      {
        $comment:
          "Generated by backend/scripts/check-admin-client-import.mjs --update-baseline. " +
          "Each entry is an existing route that imports the service-role Supabase client. " +
          "New imports in non-allow-listed routes fail CI; baselined entries are accepted " +
          "legacy and will migrate to a user-scoped client under roadmap #4. Re-run with " +
          "--update-baseline after refactoring a route to remove its entry.",
        generatedAt: new Date().toISOString(),
        entries: sorted.map((e) => ({ file: e.file, hash: e.hash, line: e.line })),
      },
      null,
      2,
    ) + "\n",
  )
  process.stdout.write(
    `✓ admin-client-import baseline updated — ${sorted.length} entries written to ${relative(BACKEND_ROOT, BASELINE_PATH)}\n`,
  )
  process.exit(0)
}

if (newFailures > 0) {
  process.stderr.write(
    `\n✗ admin-client-import lint failed — ${newFailures} NEW import(s) across ${newFailureFiles.size} file(s).\n` +
      `  If the route genuinely requires service-role access, add its path to ALLOWED_PATHS in\n` +
      `  backend/scripts/check-admin-client-import.mjs with a justification. Otherwise, refactor\n` +
      `  to avoid importing the admin client (user-scoped client landing under roadmap #4).\n\n` +
      `Accepted legacy entries (in baseline): ${Object.keys(baselineEntries).length}.\n` +
      `Scanned: ${files.length} route files.\n\n`,
  )
  process.exit(1)
}

if (stale.length > 0) {
  process.stderr.write(
    `\n⚠  baseline has ${stale.length} stale entries (the import they described is no longer\n` +
      `   present — route was refactored). Re-run with --update-baseline to clean up:\n\n`,
  )
  for (const k of stale) {
    const e = baselineEntries[k]
    process.stderr.write(`   ${e.file}:${e.line} (hash ${e.hash})\n`)
  }
  process.stderr.write("\n")
  process.exit(1)
}

process.stdout.write(
  `✓ admin-client-import lint passed (${files.length} route files scanned, ${Object.keys(baselineEntries).length} baselined).\n`,
)
