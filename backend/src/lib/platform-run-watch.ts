/**
 * A watched default run (`tk.capabilities.platformRunReports`).
 *
 * A route service's platform answer may keep a run on the default provider
 * and ask to hear how it ends: `{ default: true, watch: { key } }`
 * (`PluginPlatformRouteWatchAnswer`). The run is exactly the run a null answer
 * leaves (same hold, send, charge and refund); admission only keeps this small
 * record on the job, signed for that job like the route decision beside it:
 *
 *   input_data.__platformRunWatch = { kind, model, key, env, service?, payer?, baseCredits, decidedAt, sig }
 *
 * Two reports read it, both after the fact and both best effort:
 *   - {@link reportPlatformRunFailure}, from every place that fails a run of
 *     the default provider (the worker's failure path, the reconcile of a
 *     saved task, the reconcile's give-up): only a failure of the provider's
 *     own class (lib/run-failure-class.ts), only once the failure is written
 *     and only by the write that flipped the row, only in the environment
 *     that admitted the job (staging and production share one database, and
 *     the reconcile scans every row);
 *   - the settled reports (ee/billing/video-route-platform.ts,
 *     ee/billing/image-route-admission.ts), which say `deliveredBy: "default"`
 *     and the key when the default provider delivered.
 *
 * The record is opaque to the host: it names no provider and decides
 * nothing. A `__` key, so no job read ever returns it (lib/job-output-visibility.ts);
 * a worker that predates it never reads it. With no route service that
 * listens, nothing here reads or writes anything.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { config } from "./config.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { supabase } from "./supabase.js"
import { getPluginServices } from "./private-plugins/services-registry.js"
import type { PluginPlatformRunFailureStage } from "./private-plugins/types.js"
import type { RunFailureClass } from "./run-failure-class.js"

/** The job input key the record is kept under. */
export const PLATFORM_RUN_WATCH_KEY = "__platformRunWatch"

/** The longest a `watch.key` may be (a longer one reads as no watch). */
export const PLATFORM_RUN_WATCH_KEY_MAX = 200

/** How long a failure report may hold up the path that wrote the failure. */
export const PLATFORM_RUN_REPORT_TIMEOUT_MS = 3_000

export interface PlatformRunWatch {
  /** Which platform answer watched it. */
  readonly kind: "video" | "image"
  /** The catalog model id the answer was asked for. */
  readonly model: string
  /** The service's own key, returned unchanged in every report. */
  readonly key: string
  /** The environment that admitted the job (`getRuntimeEnv()`). */
  readonly env: string
  /** A video job's routing service (its job type, or a plugin's). */
  readonly service?: string
  /** The payer's opaque tag ({@link payerTagOf}), never the payer's id. */
  readonly payer?: string
  /** The hold's base credits, before markup: what the settled report states. */
  readonly baseCredits: number
  readonly decidedAt: string
}

export type SignedPlatformRunWatch = PlatformRunWatch & { readonly sig: string }

/** The key of a `{ default: true, watch: { key } }` answer, or undefined for any other answer. Pure. */
export function watchKeyOfAnswer(answer: unknown): string | undefined {
  const a = answer as { default?: unknown; watch?: { key?: unknown } | null } | null | undefined
  if (a?.default !== true) return undefined
  const key = a.watch?.key
  return typeof key === "string" && key.length > 0 && key.length <= PLATFORM_RUN_WATCH_KEY_MAX ? key : undefined
}

function signingKey(): Buffer {
  return createHmac("sha256", config.INTERNAL_ORCHESTRATOR_SECRET).update("platform-run-watch/v1").digest()
}

function signatureOf(jobId: string, w: PlatformRunWatch): string {
  const payload = JSON.stringify([jobId, w.kind, w.model, w.key, w.env, w.service ?? null, w.payer ?? null, w.baseCredits, w.decidedAt])
  return createHmac("sha256", signingKey()).update(payload).digest("base64url")
}

function sameSignature(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * The payer's opaque tag: an HMAC of the payer's id under this host's secret,
 * cut to 128 bits. One payer always has the same tag and two payers different
 * ones, so a route service can cap how many failures one payer counts for;
 * the id cannot be read back from it. Pure.
 */
export function payerTagOf(payerId: string): string {
  const key = createHmac("sha256", config.INTERNAL_ORCHESTRATOR_SECRET).update("platform-run-watch/payer/v1").digest()
  return createHmac("sha256", key).update(payerId).digest().subarray(0, 16).toString("base64url")
}

/** The signed record to keep on job `jobId`. */
export function platformRunWatch(
  jobId: string,
  fields: { kind: "video" | "image"; model: string; key: string; service?: string; payerId?: string | null; baseCredits: number; now?: Date },
): SignedPlatformRunWatch {
  const w: PlatformRunWatch = {
    kind: fields.kind,
    model: fields.model,
    key: fields.key,
    env: getRuntimeEnv(),
    ...(fields.service ? { service: fields.service } : {}),
    ...(fields.payerId ? { payer: payerTagOf(fields.payerId) } : {}),
    baseCredits: fields.baseCredits,
    decidedAt: (fields.now ?? new Date()).toISOString(),
  }
  return { ...w, sig: signatureOf(jobId, w) }
}

/**
 * Job `jobId`'s record, or undefined: none, a malformed one, or one whose
 * signature does not verify for THIS job (a copy onto another job, an edit).
 * Pure; never throws.
 */
export function platformRunWatchOf(inputData: unknown, jobId: string): PlatformRunWatch | undefined {
  try {
    const raw = (inputData as Record<string, unknown> | null | undefined)?.[PLATFORM_RUN_WATCH_KEY]
    if (typeof raw !== "object" || raw === null) return undefined
    const r = raw as Record<string, unknown>
    if (r.kind !== "video" && r.kind !== "image") return undefined
    if (typeof r.model !== "string" || typeof r.key !== "string" || typeof r.env !== "string" || typeof r.decidedAt !== "string" || typeof r.sig !== "string") return undefined
    if (r.service !== undefined && typeof r.service !== "string") return undefined
    if (r.payer !== undefined && typeof r.payer !== "string") return undefined
    if (typeof r.baseCredits !== "number" || !Number.isFinite(r.baseCredits) || r.baseCredits < 0) return undefined
    const w: PlatformRunWatch = {
      kind: r.kind,
      model: r.model,
      key: r.key,
      env: r.env,
      ...(typeof r.service === "string" ? { service: r.service } : {}),
      ...(typeof r.payer === "string" ? { payer: r.payer } : {}),
      baseCredits: r.baseCredits,
      decidedAt: r.decidedAt,
    }
    return sameSignature(signatureOf(jobId, w), r.sig) ? w : undefined
  } catch {
    return undefined
  }
}

/** Whether a route service listens for failure reports. Pure: with none, a failure path reads nothing more. */
export function platformRunFailuresListened(): boolean {
  return typeof getPluginServices().alternateRoutes?.platformRunFailed === "function"
}

/** Jobs this process already reported (a bounded memory: the flip that reports happens once anyway). */
const reported = new Set<string>()
const REPORTED_MAX = 2_000

/** Test seam: forget what was reported. */
export function __resetReportedForTests(): void {
  reported.clear()
}

/**
 * Tells the route service that a watched job failed on the default provider,
 * when the failure is the provider's own (`failureClass`). Call it AFTER the
 * failure write flipped the row (and after its refund): it never changes the
 * job, never throws, and waits at most {@link PLATFORM_RUN_REPORT_TIMEOUT_MS}
 * for ALL of its work, its reads of the job included (a read that never
 * returns holds the caller no longer); past the limit nothing is sent late.
 *
 * `inputData` is the job's inputs as the caller already read them; leave it
 * out to have the record read here (one read, only when a service listens and
 * the failure is the provider's). `stage` may be a function, resolved only
 * when a report is sent.
 */
export async function reportPlatformRunFailure(args: {
  jobId: string
  failureClass: RunFailureClass
  stage: PluginPlatformRunFailureStage | (() => Promise<PluginPlatformRunFailureStage>)
  inputData?: unknown
}): Promise<void> {
  const service = getPluginServices().alternateRoutes
  if (typeof service?.platformRunFailed !== "function" || args.failureClass !== "provider") return
  if (reported.has(args.jobId)) return
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const work = async (): Promise<void> => {
    const watch = platformRunWatchOf(args.inputData === undefined ? await readRecord(args.jobId) : args.inputData, args.jobId)
    // A job another environment admitted is that environment's to report.
    if (!watch || watch.env !== getRuntimeEnv()) return
    if (expired || reported.has(args.jobId)) return
    remember(args.jobId)
    const stage = typeof args.stage === "function" ? await args.stage() : args.stage
    // Past the limit nothing is sent: the caller has moved on.
    if (expired) return
    await service.platformRunFailed!({
      jobId: args.jobId,
      kind: watch.kind,
      model: watch.model,
      key: watch.key,
      env: watch.env,
      ...(watch.payer ? { payer: watch.payer } : {}),
      stage,
      at: new Date().toISOString(),
    })
  }
  try {
    await Promise.race([
      work(),
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => {
          expired = true
          reject(new Error("the report did not finish in time"))
        }, PLATFORM_RUN_REPORT_TIMEOUT_MS)
      }),
    ]).finally(() => clearTimeout(timer))
  } catch (err) {
    console.warn(`[platform-run-watch] job ${args.jobId}: the failure was not reported to the route service: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Where a run the worker failed ended, for its report: the provider's own
 * task timeout ("timeout"), a task the provider failed ("run"), else whether
 * a task was saved for the job before it failed ("run") or not ("start", the
 * send was refused before a task existed). Reads the job only in that last
 * case, and only when a report is being sent. Never throws ("start" on a
 * failed read).
 */
export async function workerFailureStage(jobId: string, err: unknown): Promise<PluginPlatformRunFailureStage> {
  if (chainHas(err, "providerTaskTimeout") || chainHas(err, "isUpstreamFailure")) return taskFailureStageOf(err)
  try {
    // trash-read: a failed job's own task id, read once for its report.
    const { data } = await supabase.from("jobs").select("provider_task_id").eq("id", jobId).maybeSingle()
    return (data as { provider_task_id?: unknown } | null)?.provider_task_id ? "run" : "start"
  } catch {
    return "start"
  }
}

/** Where a saved task that ended failed ended: the provider's own task timeout ("timeout"), else "run". Pure. */
export function taskFailureStageOf(err: unknown): PluginPlatformRunFailureStage {
  return chainHas(err, "providerTaskTimeout") ? "timeout" : "run"
}

/** Whether `err` or its cause chain carries `flag: true` (duck-typed: the provider clients' own flags). */
function chainHas(err: unknown, flag: string): boolean {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
    if ((cur as Record<string, unknown>)[flag] === true) return true
    cur = (cur as { cause?: unknown }).cause
  }
  return false
}

async function readRecord(jobId: string): Promise<Record<string, unknown>> {
  // trash-read: a failed job's own record, read once for its report.
  const { data } = await supabase.from("jobs").select(`watch:input_data->${PLATFORM_RUN_WATCH_KEY}`).eq("id", jobId).maybeSingle()
  return { [PLATFORM_RUN_WATCH_KEY]: (data as { watch?: unknown } | null)?.watch }
}

function remember(jobId: string): void {
  if (reported.size >= REPORTED_MAX) {
    const oldest = reported.values().next().value
    if (oldest !== undefined) reported.delete(oldest)
  }
  reported.add(jobId)
}
