import { isKling3OmniProvider } from "@nodaro/shared/models"
import { houseModelStaleThresholdMs } from "../house-model-timeouts.js"
import { topazRheaStaleThresholdMs } from "../topaz-rhea-timeouts.js"

/**
 * Provider kinds for reconciliation. Each kind maps 1:1 to one upstream
 * endpoint + one staleness threshold.
 */
export const PROVIDER_KIND_VALUES = [
  "kie-standard",
  "kie-veo",
  "kie-veo-1080p",
  "kie-suno",
  // A Suno task made on KIE's market lane (`/api/v1/jobs/createTask`: Suno
  // Speech, a cover by id — providers/kie/suno-market.ts). Its tracks are read
  // from `/api/v1/jobs/recordInfo`, which the kie-suno poll does not know, so
  // the lane is its own kind: the reconcile polls a task where it was made.
  "kie-suno-market",
  "kie-suno-voice-create",
  "kie-suno-voice-validate",
  "kie-kontext",
  "kie-luma",
  "kie-kling3",
  "kie-runway",
  "kie-aleph",
  // Seedance 2.5 Draft finalize (`bytedance/seedance-2-5-draft`, Video Upscale
  // provider `seedance-2-5-hd`). Same `/api/v1/jobs/recordInfo` endpoint as
  // kie-standard, kept as its own kind so a stuck finalize row is identifiable
  // (its task id is the FINALIZE task; the draft's id lives in input_data).
  "kie-seedance-draft",
  "kie-lip-sync",
  // A Kling 4.0 run at 4K or in HDR (decided 2026-11-22): the standard
  // `/api/v1/jobs/recordInfo` task, polled up to ~45 min by its worker
  // (its `renderBudget`, long-render.ts), so its own kind with a threshold past
  // that budget. Every run a model's render budget records as long shares it.
  "kie-long-video",
  "kie-llm",
  "replicate-prediction",
  "replicate-training",
  "elevenlabs-async",
  "elevenlabs-sync",
  "anthropic-sync",
  // A synchronous LLM call the heartbeat watches
  // (lib/live-stream-heartbeat.ts): switched from `anthropic-sync` when the
  // call starts, so only code that runs the heartbeat ever writes it.
  // Swept exactly like `anthropic-sync` (same threshold, sync kind, stop rule);
  // the one difference is the live sweep's return of a cost-unknown hold at its
  // cap, which applies to this kind alone (lib/reconcile/sync-sweep.ts).
  "anthropic-sync-heartbeat",
  "heygen",
  // Beeble SwitchX (direct vendor v2v): persists the Beeble job id via
  // onTaskCreated; no recover handler (webhook deferred) → swept fail+refund
  // like heygen. idempotency_key=jobId dedupes any BullMQ re-submit on Beeble.
  "beeble",
  // fal.ai queue jobs (sync-lipsync-v3 etc.). The fal branch persists the
  // request_id via onTaskCreated; reconcileFalJob (Phase C) re-fetches the queue
  // result and finalizes (or exhausts→refund). Classified async — see
  // FAL_RECOVER_KINDS + the cron/inline dispatch branches.
  "fal-request",
  // A Rhea upscale request (the `topaz-rhea` provider, and the house video
  // upscale's transparent mode). Recovered by reconcileFalJob like `fal-request`, but its
  // worker waits up to an hour on the request and then delivers the file, so
  // it is its own kind with its own threshold (lib/topaz-rhea-timeouts.ts).
  "fal-rhea",
  // 4b: an exclusive-node job relayed to the connected cloud
  // (workers/handlers/nodaro-exclusive-relay.ts persists the CLOUD job id
  // here). reconcileNodaroCloudJob re-polls that cloud job — idempotent, it
  // never creates a second one.
  "nodaro-cloud",
  // Workflow Copilot turn (ee/copilot): a metered LLM agent loop whose spend
  // is persisted per iteration. NOT a sync kind — the sweep's fail+refund
  // would refund tokens already burned; `reconcileCopilotTurn` commits the
  // persisted cost instead and refunds only when nothing was spent.
  "copilot-turn",
  "pre-task",
  // A background scrape's own Apify actor run (lib/background-scrape/
  // scrape-run.ts persists the run id here): its handler re-attaches to it on
  // a re-pick; the cron, with no plan to settle with, only sweeps it.
  "apify-run",
  // A house model's opaque task (lib/house-models.ts): the reference the
  // deployment's plugin returned from `start`. reconcileHouseModelJob re-polls
  // it through the same plugin — one idempotent status read, never a re-start.
  "house-model",
  // A plugin's alternate route for a prepared video run (lib/alternate-route.ts):
  // the task reference its `start` returned, saved as `alt:<ref>`. NOT `kie-*`:
  // that prefix reads as "ran on the default upstream". reconcileAlternateRouteJob
  // reads it through the same plugin — never a re-start.
  "alternate-route",
  // A plugin's route for an image job (lib/image-route.ts): the task reference
  // its `startImage` returned, saved as `alt-image:<ref>`. NOT `kie-*`.
  // reconcileImageRouteJob reads it through the same plugin — never a re-start.
  "alternate-image-route",
] as const

export type ProviderKind = (typeof PROVIDER_KIND_VALUES)[number]

const MIN = 60 * 1000

/**
 * Per-kind staleness threshold (ms). A job whose `provider_call_started_at`
 * is older than this is a candidate for reconciliation. The retry cap of 18
 * attempts × 5-min cron cadence = 90-min budget covers the longest threshold
 * (`kie-lip-sync` 75 min) with 15-min headroom for legitimate long runs.
 */
export const STALE_THRESHOLD_MS: Record<ProviderKind, number> = {
  // 20 min, NOT 10: gpt-image-2 at 4K legitimately runs 9-13 min of provider
  // time (plus download/upload), and several i2v models on this kind run
  // similarly long. At 10 min the cron routinely raced LIVE workers into a
  // double-finalize of the same job (incident 2026-06-10). The threshold must
  // exceed the longest legitimate runtime of the kind; dead-job recovery
  // moving 10 → 20 min is an acceptable trade.
  "kie-standard":             20 * MIN,
  "kie-veo":                  25 * MIN,
  // VEO 1080p upscale: quasi-sync `/api/v1/veo/get-1080p-video` polling (~1-3 min).
  // Reconcile re-calls the endpoint with the parent kieTaskId. 10 min threshold
  // gives the worker headroom before the cron jumps in.
  "kie-veo-1080p":            10 * MIN,
  "kie-suno":                 30 * MIN,
  "kie-suno-market":          30 * MIN,
  // Suno voice persona: user-driven multi-step modal. Credits reserved on
  // POST /voice/generate; commit happens when the frontend's poll of
  // GET /voice/record-info sees terminal status. If the user abandons the
  // modal, sync-sweep refunds at 2h. Validate has no credits — 24h cleanup.
  // Migrated from the standalone `sweepStaleVoiceJobs` cron (P5.2).
  "kie-suno-voice-create":   120 * MIN,
  "kie-suno-voice-validate": 24 * 60 * MIN,
  "kie-kontext":              10 * MIN,
  "kie-luma":                 25 * MIN,
  "kie-kling3":               25 * MIN,
  "kie-runway":               25 * MIN,
  // Runway Aleph (v2v): own endpoint `/api/v1/aleph/record-info`. Same poll
  // budget as Runway since it's the same provider family.
  "kie-aleph":                25 * MIN,
  // A 1080p finalize ran 44-58 s in the paid probes; 20 min, like kie-standard,
  // stays clear of a long 30 s render without delaying recovery much.
  "kie-seedance-draft":       20 * MIN,
  "kie-lip-sync":             75 * MIN,
  // 75 min, as `kie-lip-sync`: past everything a live worker does for a 30 s
  // 4K HDR Kling 4.0 run — the poll (~45 min, `longRenderPollAttempts`), a precise
  // loop cut's 10-bit encode (≤ 15 min, `loopCutTimeoutMs`), the audio-track
  // merge (a stream copy, about a minute), the stored preview's encode (≤ 10
  // min for 30 s of 4K, `previewTimeoutMs`) and the uploads — so the cron never
  // races a live worker.
  "kie-long-video":           75 * MIN,
  "kie-llm":                   5 * MIN,
  "replicate-prediction":     20 * MIN,
  "replicate-training":       30 * MIN,
  "elevenlabs-async":         15 * MIN,
  "elevenlabs-sync":           5 * MIN,
  // 40 min, NOT 5. A sync LLM route's job row is live for as long as the call
  // is, and `llmCompleteStructured` re-asks: `POST /v1/llm/structured` gives
  // each lane 240 s (`STRUCTURED_LLM_TIMEOUT_MS`), `llmComplete` spends up to
  // two lanes per attempt, and the caller may buy four attempts — plus one
  // direct-lane backup ask for a call whose KIE prompt-JSON answers never validated:
  // 36 minutes of LEGITIMATE runtime (`STRUCTURED_LLM_MAX_RUNTIME_MS`), against a threshold
  // that fired at 5. The sweep then marked a RUNNING draft
  // "Reconciliation could not recover this job" and refunded under it
  // (2026-09-01, a studio Director draft). Even the routes that keep the 120 s
  // default (text-to-picker, image-critic, the ai-assist pair) clear 5 min at
  // three attempts on two lanes. Same rule as `kie-standard` above: the
  // threshold must exceed the longest LEGITIMATE runtime of the kind, and
  // slower recovery of a genuinely crashed handler is the acceptable side —
  // its credits are RESERVED, not spent, and the refund still comes.
  // `__tests__/sync-threshold-budget.test.ts` recomputes the budget and fails
  // if this number ever falls back under it. `MIN_STALE_THRESHOLD_MS` is untouched
  // (kie-llm / elevenlabs-sync / fal-request still sit at 5 min), so the cron's
  // SQL pre-filter is unchanged.
  "anthropic-sync":           40 * MIN,
  // The same as `anthropic-sync` (held equal by types.test.ts): a watched call
  // is the same call, only beaten while it is in flight.
  "anthropic-sync-heartbeat": 40 * MIN,
  // A copilot turn legitimately runs up to its 8-min wall clock (+ a 9-min
  // hard timer); a sweep at 5 min would hit live turns.
  "copilot-turn":             15 * MIN,
  // HeyGen avatar/cinematic: generateAvatarVideo persists the video_id via
  // onTaskCreated so a BullMQ stall-retry does NOT re-submit (double-bill the
  // provider). No recover handler yet, so it's swept like pre-task (fail+refund)
  // — HeyGen's own MAX_POLL_DURATION bounds a run well under 30 min, so this
  // never fails a still-rendering job (same effective threshold pre-task gave it).
  "heygen":                   30 * MIN,
  // Beeble SwitchX: same posture as heygen (persisted id, no recover handler).
  // 30 min comfortably exceeds a 240-frame relight render.
  "beeble":                   30 * MIN,
  // fal.ai queue jobs (sync-lipsync-v3): per-second media jobs that can run
  // several minutes. 5-min threshold (= the existing global min) keeps
  // MIN_STALE_THRESHOLD_MS unchanged while giving a live worker headroom before
  // reconcileFalJob (the async recover handler) re-fetches a stalled row.
  "fal-request":               5 * MIN,
  // A Rhea run: past the worker's longest wait on the request plus a margin
  // (`topazRheaStaleThresholdMs`, 75 min), so the cron does not read a request
  // a live worker is still waiting on (a worker's re-pick moves the stamp
  // before it waits again). The delivery after the wait is guarded by the
  // finalize claim, which both lanes take before it.
  "fal-rhea":                 topazRheaStaleThresholdMs(),
  // Sentinel kind written when the worker transitions to `processing` BEFORE
  // any upstream provider call. If the handler crashes before firing
  // `onTaskCreated` (or `markProviderCallStart` for sync ops), the row would
  // otherwise be invisible to the cron filter forever. 30 min gives slow
  // input preprocessing (R2 download, JPEG re-encode for Hailuo, etc.) plenty
  // of headroom before the sync-sweep marks the row failed + refunds.
  // Not a runtime cap: a handler that legitimately runs longer keeps its stamp
  // fresh. The video worker beats it for EVERY handler it dispatches — core,
  // relay and private-plugin alike (`workers/pre-task-heartbeat.ts`; the core
  // long-runners' own beats, `SCENE3D_HEARTBEAT_MS`, refresh the same stamp) —
  // so this threshold is meant to catch a DEAD (or, past the beat cap, hung)
  // worker; the residuals no beat cap bounds are stated in that file. Raising
  // it is not the fix for a long run: it moves the backstop for every job type.
  "pre-task":                 30 * MIN,
  // 4b exclusive-node relay. gvp/evp-class cloud runs legitimately take an
  // hour+, and the relay's own live poll budget is ~85 min — reconcile only
  // matters when the WORKER died. 75 min is the documented envelope max
  // (18 attempts × 5-min cadence covers it with headroom); the recover poll
  // is a one-shot idempotent re-read of the cloud job, never a re-create,
  // so an early takeover costs one HTTP GET, not a double generation.
  "nodaro-cloud":             75 * MIN,
  // At least one background-scrape attempt's worst case
  // (BACKGROUND_SCRAPE_ATTEMPT_MAX_MS in @nodaro/render-rules — pinned in
  // __tests__/types.test.ts); a re-attached attempt restamps the row.
  "apify-run":                30 * MIN,
  // A house model's task: the longest per-id poll budget plus a margin
  // (lib/house-model-timeouts.ts), derived so a long model's row can never sit
  // below it — the cron never races a worker that is still polling.
  "house-model":              houseModelStaleThresholdMs(),
  // Past the worker's own read budget (ALTERNATE_ROUTE_BUDGET_MS, 20 min —
  // pinned in __tests__/types.test.ts), so the cron never races a live read.
  "alternate-route":          30 * MIN,
  // Past the worker's own read budget (IMAGE_ROUTE_BUDGET_MS, 20 min — pinned
  // in __tests__/types.test.ts), so the cron never races a live read.
  "alternate-image-route":    30 * MIN,
}

/** Smallest entry in `STALE_THRESHOLD_MS`. Drives the SQL pre-filter cutoff
 *  in `cron.ts` and the fallback threshold for unknown / null `provider_kind`
 *  rows. Derived rather than hardcoded so a future threshold tightening
 *  propagates automatically. */
export const MIN_STALE_THRESHOLD_MS = Math.min(
  ...Object.values(STALE_THRESHOLD_MS),
)

/**
 * The reconcile cron's per-kind staleness check: whether a row's call stamp
 * (`provider_call_started_at`) is older than its kind's threshold — the
 * smallest one for an unknown or null kind. A row with no stamp is never
 * stale. Pure, so a writer that keeps a live row fresh (a text call's
 * heartbeat, `lib/live-stream-heartbeat.ts`) is tested against the cron's own rule.
 */
export function callStampIsStale(
  row: { provider_kind: string | null; provider_call_started_at: string | null },
  nowMs: number = Date.now(),
): boolean {
  if (!row.provider_call_started_at) return false
  const elapsed = nowMs - new Date(row.provider_call_started_at).getTime()
  if (row.provider_kind && row.provider_kind in STALE_THRESHOLD_MS) {
    return elapsed > STALE_THRESHOLD_MS[row.provider_kind as ProviderKind]
  }
  return elapsed > MIN_STALE_THRESHOLD_MS
}

/**
 * TTL for the finalize claim (`jobs.finalize_claimed_at`, migration 210).
 *
 * `finalizeJobWithMedia` CAS-claims a job via the `claim_job_finalize` RPC
 * before doing any media work, so the worker and the reconcile cron never
 * download + upload the same job concurrently. The cron additionally skips
 * stale candidates whose claim is younger than this TTL ("a finalizer is
 * mid-flight"). A crashed claimant self-heals: once the claim is older than
 * the TTL it can be re-claimed by the next finalizer.
 *
 * Sized to comfortably exceed the longest legitimate finalize (download up to
 * 500 MB video + watermark + upload). If a legitimate finalize ever outlives
 * the TTL, the duplicate is benign: uploads to the deterministic key are
 * idempotent overwrites (the failure-path delete was removed from uploadToR2)
 * and `markJobCompleted` is CAS-guarded.
 */
export const FINALIZE_CLAIM_TTL_MS = 10 * MIN

/** Per-job reconcile attempt cap. After this many failed poll attempts the
 *  shared `bumpAttemptsOrExhaust` helper force-fails the job + refunds + logs
 *  a `reconcile_exhausted` anomaly. 18 × 5-min cron cadence = 90-min budget;
 *  15-min headroom above the longest legitimate threshold (`kie-lip-sync`
 *  75min). Spec ref: §5.5 + §7 edge case "reconcile_attempts ≥ 18". */
export const MAX_ATTEMPTS = 18

const SYNC_KINDS: ReadonlySet<ProviderKind> = new Set([
  "kie-llm",
  "kie-suno-voice-create",
  "kie-suno-voice-validate",
  "elevenlabs-sync",
  "anthropic-sync",
  "anthropic-sync-heartbeat",
  // `pre-task` is sync-style: no upstream task to recover, so the sweep
  // marks failed + refunds the reservation. Same behavior path as a sync
  // route handler that crashed mid-call.
  "pre-task",
  // `heygen` persists a video_id (so stall-retry skips the re-call), but there's
  // no recover handler — treat a stalled HeyGen job like pre-task: fail + refund.
  "heygen",
  // Beeble SwitchX: same — persisted job id, no recover handler → fail + refund.
  "beeble",
  // A background scrape's Apify run: the id is persisted so a re-pick never
  // starts a second run (the scrape's handler re-attaches to it, with the plan
  // in its payload); the cron has no plan to settle with → a stale row is
  // failed + refunded, never re-run.
  "apify-run",
])

/** The kind of a job whose synchronous LLM calls the heartbeat watches: written when the first of them starts, kept to the job's end (see its entry above). */
export const HEARTBEAT_SYNC_KIND = "anthropic-sync-heartbeat" satisfies ProviderKind

export function isSyncKind(kind: ProviderKind): boolean {
  return SYNC_KINDS.has(kind)
}

/** Kinds recovered by `ee/copilot/reconcile.ts` (cloud-only; loaded dynamically by the cron). */
export const COPILOT_KINDS: ReadonlySet<ProviderKind> = new Set(["copilot-turn"])

export function isAsyncKind(kind: ProviderKind): boolean {
  return !isSyncKind(kind)
}

// ---------------------------------------------------------------------------
// Recoverable-kind dispatch sets — SINGLE SOURCE OF TRUTH (audit M5).
//
// Consumed by: the cron dispatcher (cron.ts), the worker's stall-retry inline
// dispatcher (workers/inline-reconcile.ts), and the worker's post-provider
// leave-for-reconcile branch (video-worker.ts). These used to be duplicated
// per consumer; a kind added to one copy but not another silently changed
// behavior (cron-recoverable but inline-skipped, etc.). The parity test in
// types.test.ts pins ASYNC_RECOVERABLE_KINDS ≡ {k : isAsyncKind(k)} so the
// dispatch sets and the sync/async classification can never drift apart.
// ---------------------------------------------------------------------------

/** Kinds recovered via the KIE poll dispatchers (reconcileKieJob). */
export const KIE_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "kie-standard", "kie-veo", "kie-veo-1080p", "kie-suno", "kie-suno-market", "kie-kontext",
  "kie-luma", "kie-kling3", "kie-runway", "kie-aleph", "kie-lip-sync",
  "kie-seedance-draft", "kie-long-video",
])

/** Kinds recovered via reconcileReplicateJob. */
export const REPLICATE_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "replicate-prediction", "replicate-training",
])

/**
 * The kind a saved job is recovered under: where its task is read. It is the
 * kind the row was saved with, except for a Kling 3 Omni run saved as
 * `kie-standard`: every such row was written while the model ran on Replicate
 * alone, so its task id is a Replicate prediction's. A run made since then
 * never carries that kind (`providerKindForVideoModel`; a runner that makes its
 * task elsewhere says so, `withTaskKind`), so the exception stays exact.
 */
export function recoveryKindOf(row: { provider_kind: string | null; input_data?: Record<string, unknown> | null }): string | null {
  const madeOnReplicate = row.provider_kind === "kie-standard" && isKling3OmniProvider(row.input_data?.provider as string | undefined)
  return madeOnReplicate ? "replicate-prediction" : row.provider_kind
}

/** Kinds recovered via reconcileElevenLabsJob. */
export const ELEVENLABS_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "elevenlabs-async",
])

/** Kinds recovered via reconcileFalJob (fal.ai queue jobs — sync-lipsync-v3 etc.).
 *  The fal request_id is persisted via onTaskCreated; reconcileFalJob re-fetches
 *  the queue result from it (endpoint resolved off the job's input_data.provider)
 *  and finalizes, or exhausts→refund after MAX_ATTEMPTS. */
export const FAL_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "fal-request",
  "fal-rhea",
])

/** Kinds recovered via reconcileNodaroCloudJob (4b exclusive-node relay —
 *  the persisted id is the CLOUD job's id; recovery is one idempotent poll). */
export const NODARO_CLOUD_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "nodaro-cloud",
])

/** Kinds recovered via reconcileHouseModelJob (a house model's opaque task —
 *  one idempotent status read through the deployment's plugin). */
export const HOUSE_MODEL_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "house-model",
])

/** Kinds recovered via reconcileAlternateRouteJob (a plugin's alternate route —
 *  one status read through the plugin; a failed task is sent to the default
 *  upstream as it was prepared, never started on the route again). */
export const ALTERNATE_ROUTE_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "alternate-route",
])

/** Kinds recovered via reconcileImageRouteJob (a plugin's route for an image job —
 *  one status read through the plugin; never a re-start, never the default provider). */
export const IMAGE_ROUTE_RECOVER_KINDS: ReadonlySet<string> = new Set([
  "alternate-image-route",
])

/** Every kind with an async recover handler — the provider result can be
 *  re-fetched from the persisted provider_task_id and the job completed. */
export const ASYNC_RECOVERABLE_KINDS: ReadonlySet<string> = new Set([
  ...KIE_RECOVER_KINDS,
  ...REPLICATE_RECOVER_KINDS,
  ...ELEVENLABS_RECOVER_KINDS,
  ...FAL_RECOVER_KINDS,
  ...NODARO_CLOUD_RECOVER_KINDS,
  ...HOUSE_MODEL_RECOVER_KINDS,
  ...ALTERNATE_ROUTE_RECOVER_KINDS,
  ...IMAGE_ROUTE_RECOVER_KINDS,
  // The copilot turn has no upstream task to re-fetch, but it DOES have a
  // recover handler (`ee/copilot/reconcile.ts`): it settles the turn from the
  // spend persisted per iteration, charging what the model really cost
  // instead of refunding it the way the sync sweep would.
  ...COPILOT_KINDS,
])

/**
 * Kinds the WORKER may leave at `processing` after a post-provider failure,
 * trusting the reconcile system to drive the row to a terminal state.
 *
 * = ASYNC_RECOVERABLE_KINDS (output re-fetched and the job completed, or
 *   exhausted to refund+anomaly after MAX_ATTEMPTS)
 * + "heygen" (decision D3): heygen has NO recover handler — the sync-sweep
 *   fail+refunds it at its 30-min threshold. "Recoverable" here means
 *   "reconcile owns the terminal outcome", not "output recovered": for
 *   heygen that outcome is refund-instead-of-charge.
 */
const WORKER_LEAVE_FOR_RECONCILE_KINDS: ReadonlySet<string> = new Set([
  ...ASYNC_RECOVERABLE_KINDS,
  "heygen",
])

/**
 * True when a post-provider failure on this row should be left to the
 * reconcile system instead of being marked failed+charged by the worker:
 * the provider task id is persisted AND the kind has a reconcile-owned
 * terminal path (recovery or sweep-refund).
 */
export function isReconcileRecoverable(row: {
  provider_kind: string | null
  provider_task_id: string | null
}): boolean {
  if (!row.provider_task_id) return false
  return WORKER_LEAVE_FOR_RECONCILE_KINDS.has(row.provider_kind ?? "")
}
