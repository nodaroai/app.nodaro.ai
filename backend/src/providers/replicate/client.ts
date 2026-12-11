/**
 * Replicate API Client - Shared client and helpers
 *
 * Provides a singleton Replicate client and common utilities
 * used by all Replicate provider modules (image, video).
 */

import Replicate from "replicate"
import { config } from "../../lib/config.js"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { liveProviderClient, requireProviderKey, type ProviderKeyCoverage } from "../provider-keys.js"
import { egressSdkFetch } from "../egress.js"
import { replicateRequestFailure } from "./failure-messages.js"
import { checkSupplierSend, sendJobIdOf, type SupplierSendCheck } from "../../lib/content-check-send.js"

// Singleton Replicate client.
//
// Guarded at the boundary on purpose: a dozen modules import this singleton
// and call it directly (audio/*, replicate/sfx.ts, ltx-video.ts, the audio and
// video worker handlers...), bypassing runReplicatePrediction. Without the
// guard a keyless self-host got a raw "401 Unauthorized" from api.replicate.com
// with no hint about what to do — and every new call site would inherit that.
//
// Built from the key IN FORCE and rebuilt when it changes (provider keys are
// live: env, then the operator-supplied key from /setup) — a client
// constructed once at import would keep a stale token after a paste.
/**
 * Whether a call of the SDK's transport creates a prediction (`predictions.create`,
 * a model's or a deployment's predictions, `replicate.run`): those take a
 * concurrency slot at the egress. Status reads, waits and cancels do not.
 */
export function createsReplicatePrediction(method: string, url: string): boolean {
  if (method !== "POST") return false
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return false
  }
  return /^\/v1\/(?:predictions|(?:models|deployments)\/[^/]+\/[^/]+\/predictions)\/?$/.test(path)
}

/**
 * Whether a call of the SDK's transport starts paid work: a prediction
 * ({@link createsReplicatePrediction}) or a training (`trainings.create`, a
 * POST to a model version's `trainings`). A network failure of one after it
 * may have reached Replicate is final: the SDK's retry, which re-sends every
 * thrown error, never sends it again. Every other POST (a cancel, a file
 * upload) keeps the SDK's retries.
 */
export function startsReplicatePaidWork(method: string, url: string): boolean {
  if (createsReplicatePrediction(method, url)) return true
  if (method !== "POST") return false
  try {
    return /^\/v1\/models\/[^/]+\/[^/]+\/versions\/[^/]+\/trainings\/?$/.test(new URL(url).pathname)
  } catch {
    return false
  }
}

/**
 * The Replicate client's transport (exported so its tests drive the SDK over
 * this exact transport): the egress-decorated fetch, so the SDK's own calls
 * (predictions, wait, models.*) flow through the seam like every other
 * provider call; every prediction this client creates, whichever module calls
 * it, takes its concurrency slot there (createsWork), and a prediction or a
 * training whose connection dropped after it left is sent once (startsPaidWork).
 */
export function replicateSdkFetch(): ReturnType<typeof egressSdkFetch> {
  return egressSdkFetch("replicate", { createsWork: createsReplicatePrediction, startsPaidWork: startsReplicatePaidWork })
}

export const replicate = liveProviderClient(
  (auth) => new Replicate({ auth, fetch: replicateSdkFetch() }),
  "REPLICATE_API_TOKEN",
  () => config.REPLICATE_API_TOKEN,
)

/**
 * Helper to extract a URL from Replicate's various output formats.
 * Replicate outputs can be strings, FileOutput objects, or other shapes.
 */
export function extractUrl(item: unknown): string {
  if (typeof item === "string") {
    return item
  }
  if (item && typeof item === "object") {
    // Replicate FileOutput: has .url property or toString() returns URL
    const obj = item as Record<string, unknown>
    if (typeof obj.url === "function") {
      return (obj.url as () => string)()
    }
    if (typeof obj.url === "string") {
      return obj.url
    }
    if (typeof obj.href === "string") {
      return obj.href
    }
    // FileOutput extends ReadableStream and has toString
    const str = String(item)
    if (str.startsWith("http")) {
      return str
    }
    // Try JSON stringification as last resort
    console.warn(
      `[Replicate] Unexpected object shape:`,
      JSON.stringify(item).slice(0, 500)
    )
    throw new Error(
      `Unexpected Replicate output object: ${JSON.stringify(item).slice(0, 200)}`
    )
  }
  throw new Error(
    `Unexpected Replicate output type: ${typeof item}`
  )
}

/** Replicate GPU $/second by hardware SKU (replicate.com/pricing, 2026-05). */
const REPLICATE_GPU_USD_PER_SEC = {
  cpu: 0.000025,
  t4: 0.000225,
  l40s: 0.000975,
  a100_80gb: 0.0014,
  h100: 0.001525,
} as const

const T4_RATE = REPLICATE_GPU_USD_PER_SEC.t4

/**
 * Per-model GPU rate, keyed by the model identifier each caller passes (the
 * lip-sync provider key, the transcribe model name, etc.). The previous code
 * hard-coded the T4 rate ($0.000225/s) for EVERY model, so the metered
 * commit/true-up under-charged anything on L40S/A100/H100 by 4–7×. Only the
 * genuine GPU-time models that can be metered need an entry; fixed/composite-
 * priced Replicate models (flux-2, ltx, runway, pika) commit the reserved tier,
 * so their extractCost is display-only and the T4 fallback is harmless.
 */
export const REPLICATE_MODEL_USD_PER_SEC: Record<string, number> = {
  latentsync: REPLICATE_GPU_USD_PER_SEC.l40s,
  wav2lip: REPLICATE_GPU_USD_PER_SEC.l40s,
  sadtalker: REPLICATE_GPU_USD_PER_SEC.a100_80gb,
  "video-retalking": REPLICATE_GPU_USD_PER_SEC.a100_80gb,
  "incredibly-fast-whisper": REPLICATE_GPU_USD_PER_SEC.l40s,
  whisper: REPLICATE_GPU_USD_PER_SEC.t4,
  // ryan5453/demucs runs on A100 (replicate.com/ryan5453/demucs). Display-only:
  // the separate-audio node and the Voice Changer Pro analyze commit the
  // reserved tier and only RECORD this figure (jobs.provider_cost).
  demucs: REPLICATE_GPU_USD_PER_SEC.a100_80gb,
  // arabyai-replicate/roop_face_swap runs on A100 (80GB) (its Replicate page).
  // Recorded only: Face Swap commits the reserved tier and only RECORDS this
  // figure (jobs.provider_cost).
  "roop-face-swap": REPLICATE_GPU_USD_PER_SEC.a100_80gb,
}

/**
 * Extract cost from Replicate prediction metrics = predict_time × the model's
 * GPU $/sec. Pass `modelKey` so the correct hardware rate is used (REQUIRED for
 * any model that will be committed via the metered/true-up path); unknown keys
 * fall back to the T4 rate (safe only for display / fixed-price models that
 * commit the reserved tier). See REPLICATE_MODEL_USD_PER_SEC above.
 */
export function extractCost(
  metrics: Record<string, unknown> | undefined,
  modelKey?: string,
): number | null {
  const predictTime = (metrics as { predict_time?: number })
    ?.predict_time
  if (predictTime && predictTime > 0) {
    const rate = (modelKey && REPLICATE_MODEL_USD_PER_SEC[modelKey]) || T4_RATE
    return predictTime * rate
  }
  return null
}

// ── Every create goes through here ──────────────────────────────────────────
//
// A prediction, a model run and a training are created ONLY by the three
// functions below (`providers/__tests__/content-check-send-sites.test.ts`
// fails an SDK create anywhere else). Each takes its `contentCheck`: the input fields the
// content check reads before the request goes out (lib/content-check-send.ts),
// or `exempt` with the reason. The check sends the texts it answers, in the
// same fields, and a block stops the create with a final, refunded error.
// Errors of the create itself are the SDK's own: callers map them as before.

/** The input a create sends: `input` as the content check answers it. */
function checkedInput(input: Record<string, unknown>, contentCheck: SupplierSendCheck, context: { reconcileOpts?: ReconcileOpts; model?: string | null }): Promise<Record<string, unknown>> {
  return checkSupplierSend("replicate", input, contentCheck, { jobId: sendJobIdOf(context.reconcileOpts), model: context.model ?? null })
}

/** Creates one prediction (`predictions.create`), with exactly one of `version` / `model`. */
export async function createReplicatePrediction(opts: {
  version?: string
  model?: string
  input: Record<string, unknown>
  contentCheck: SupplierSendCheck
  reconcileOpts?: ReconcileOpts
  /** The model the check records, when the caller names it better than `model`. */
  checkModel?: string
}): Promise<Awaited<ReturnType<typeof replicate.predictions.create>>> {
  const input = await checkedInput(opts.input, opts.contentCheck, { reconcileOpts: opts.reconcileOpts, model: opts.checkModel ?? opts.model ?? null })
  return replicate.predictions.create(
    opts.version !== undefined
      ? { version: opts.version, input }
      : { model: opts.model as `${string}/${string}`, input },
  )
}

/** Runs a model to its end (`replicate.run`). */
export async function runReplicateModel(
  identifier: Parameters<typeof replicate.run>[0],
  opts: { input: Record<string, unknown>; contentCheck: SupplierSendCheck; reconcileOpts?: ReconcileOpts },
): Promise<unknown> {
  const input = await checkedInput(opts.input, opts.contentCheck, { reconcileOpts: opts.reconcileOpts, model: identifier.split(":")[0] ?? null })
  return replicate.run(identifier, { input })
}

/** Creates a training (`trainings.create`). */
export async function createReplicateTraining(
  owner: string,
  name: string,
  version: string,
  options: Parameters<typeof replicate.trainings.create>[3],
  contentCheck: SupplierSendCheck,
): Promise<Awaited<ReturnType<typeof replicate.trainings.create>>> {
  // The SDK types a training's input as a bare object; the check reads it by field.
  const input = await checkedInput((options.input ?? {}) as Record<string, unknown>, contentCheck, { model: `${owner}/${name}` })
  return replicate.trainings.create(owner, name, version, { ...options, input })
}

/**
 * Shared dispatch envelope for the single-prediction Replicate providers
 * (image, video, face-swap, lip-sync): `predictions.create` →
 * `fireOnTaskCreated(prediction.id)` (BEFORE the wait, so a worker crash
 * mid-poll still leaves the row recoverable by the reconcile cron) →
 * `replicate.wait` → cost extraction via `extractCost`.
 *
 * Returns the RAW `completed.output` untouched so each caller keeps its own
 * output-shape handling (some expect a string, some an array, some a
 * FileOutput object) downstream via `extractUrl`. Pass exactly one of
 * `version` / `model` (the SDK's create-options is `{version} | {model}`);
 * `costModelKey` is forwarded to `extractCost` for the per-model GPU rate.
 */
export async function runReplicatePrediction(opts: {
  version?: string
  model?: string
  input: Record<string, unknown>
  label: string
  reconcileOpts?: ReconcileOpts
  /** Forwarded to `extractCost` so the correct hardware $/sec is used. */
  costModelKey?: string
  /** For a lane the nodaro.ai connection cannot run: the missing-key message must not offer it. */
  keyCoverage?: ProviderKeyCoverage
  /** What the content check reads of `input` before it is sent, or `exempt` with the reason (see `createReplicatePrediction`). */
  contentCheck: SupplierSendCheck
}): Promise<{ output: unknown; cost: number | null; predictionId: string; metrics?: Record<string, unknown> }> {
  // Keyless self-hosts reach this through DIRECT handlers (face-swap,
  // lip-sync, ...) that bypass the registry, so key-aware registration can't
  // protect them — without this guard the call dies as a raw Replicate 401
  // (founder hit it live on face-swap, 2026-08-15).
  requireProviderKey(config.REPLICATE_API_TOKEN, "REPLICATE_API_TOKEN", opts.label, opts.keyCoverage)

  // A failed API call (a 429 while the account is throttled, a 4xx on the
  // body, a 5xx) is the SDK's ApiError, whose message names the API address and
  // echoes the response body — never the user's to read. The status picks the
  // sentence; the raw text rides on `internalDetails` (failure-messages.ts).
  // A content-check block is not an API failure: it has no status, so it passes the mapping unchanged.
  let prediction: Awaited<ReturnType<typeof replicate.predictions.create>>
  try {
    prediction = await createReplicatePrediction({
      ...(opts.version !== undefined ? { version: opts.version } : { model: opts.model }),
      input: opts.input,
      contentCheck: opts.contentCheck,
      reconcileOpts: opts.reconcileOpts,
      ...(opts.costModelKey ? { checkModel: opts.costModelKey } : {}),
    })
  } catch (err) {
    throw replicateRequestFailure(err, opts.label) ?? err
  }
  await fireOnTaskCreated(opts.reconcileOpts, prediction.id, opts.label)
  let completed: Awaited<ReturnType<typeof replicate.wait>>
  try {
    completed = await replicate.wait(prediction)
  } catch (err) {
    throw replicateRequestFailure(err, opts.label) ?? err
  }
  const cost = extractCost(
    completed.metrics as Record<string, unknown> | undefined,
    opts.costModelKey,
  )
  return {
    output: completed.output,
    cost,
    predictionId: prediction.id,
    ...(completed.metrics ? { metrics: completed.metrics as Record<string, unknown> } : {}),
  }
}

/**
 * Standard Webhooks signature verifier exported by the Replicate SDK as a
 * top-level function (NOT a static method on the `Replicate` class). The
 * second overload — `{ id, timestamp, signature, body, secret }` — is the
 * one we use, because Fastify's `req.raw` is a Node `IncomingMessage` and
 * NOT a Fetch `Request` (the first overload expects the latter).
 *
 * THROWS on empty `id`/`body`/`secret` — callers MUST wrap in try/catch.
 */
export { validateWebhook } from "replicate"
