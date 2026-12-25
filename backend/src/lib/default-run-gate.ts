/**
 * THE gate at the default provider's send of a routable video model.
 *
 * A routable model's run reaches its default provider in several ways besides
 * a decision to run it there: admission could not decide (a read that failed,
 * a caller that stopped waiting, a process that could not ask), a decision
 * stepped aside before its send, a plugin's segment was sent without a routed
 * hold, a recovery resends a request the route gave up on. When the saved
 * routing of the run leaves the default provider out, its price was set for
 * the route, and none of those ways may send it there. So every default send
 * of such a model asks the route service, before anything is created upstream,
 * whether the default provider may run this request
 * (`PluginAlternateRoutesService.defaultRunAllowed`):
 *   - `true`: the send goes on;
 *   - `false`: the send is stopped, and the run fails with a sentence that says
 *     its credits came back, as a deterministic failure, so the worker fails the
 *     row and returns the hold on this attempt (a retry would be refused the
 *     same way); a plugin's segment fails its run the same way;
 *   - nothing known (`null`, anything else, or a throw): asked again a few
 *     times over about ten seconds (`UNKNOWN_RETRY_DELAYS_MS`); still nothing
 *     known, the send is stopped
 *     too, as a RETRYABLE failure with the same sentence: the queue tries the
 *     job again, and its last attempt fails it with the hold returned. The
 *     question is asked before the send is marked started, so a stopped send
 *     leaves nothing to charge.
 * The rule is the route service's own (which routing leaves the default
 * provider out); this file only asks and obeys.
 *
 * Not asked, and allowed, for a send the route would never take: an Extend
 * Video job's send of a model whose entry lists no `extend` price head
 * (Seedance 2.0's, Kling 4.0's; `routeTakesExtend`, decided 2026-12-24), a
 * reference task type it does not take here (HappyWan's edit), or a size it
 * does not render the model at (HappyWan Prime's 4K) — such a run was priced
 * at the default provider's price. Inert by construction: no credits (Community,
 * Business), a model no route may take, or no route service (or one without
 * the member) leaves the send exactly as it was. A model served only by a
 * route (`routeOnly`, decided 2026-12-21) is the exception: it has no default
 * provider, so the gate is closed for it everywhere, without asking. `__tests__/default-run-gate-sites.test.ts` holds every
 * default send of a routable model to this gate.
 */
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { config, hasCredits } from "./config.js"
import { defaultSendCostUsd, type DefaultSendFacts } from "../providers/kie/default-send-cost.js"
import { DeterministicJobError } from "./deterministic-job-error.js"
import { getJobId } from "./job-cancellation.js"
import { getPluginServices } from "./private-plugins/services-registry.js"
import type { PluginAlternateRouteRequest, PluginDefaultRunAsk } from "./private-plugins/types.js"
import { supabase } from "./supabase.js"
import { insertAppReport } from "./app-reports.js"
import { alternateRouteRequestOf, type AlternateRouteJobType } from "./alternate-route-request.js"
import { isRoutableVideoModel } from "./video-route-policy.js"
import { routeTakesTaskTypeHere } from "./video-route-task-type-switches.js"
import { routeTakesExtend, routeTakesResolution } from "@nodaro/render-rules"
import { hasNoDefaultProvider } from "./route-only-models.js"
import type { ReconcileOpts } from "../providers/provider.interface.js"

/** What the person reads when the send is stopped: nothing ran, and the credits are back. */
export const DEFAULT_RUN_CLOSED_MESSAGE = "This model can't run right now. Your credits have been returned. Try again later, or try another model."

/** The gate's verdict on one send. */
export type DefaultRunVerdict = "allowed" | "closed" | "unknown"

/** The send a verdict is asked for. */
export interface DefaultRunSend {
  readonly provider: string
  readonly reconcileOpts: ReconcileOpts | undefined
  readonly body: Readonly<Record<string, unknown>>
  /** What the runner knows of the send beside its body (its reference clips' measured lengths). */
  readonly facts?: DefaultSendFacts
}

interface JobRow {
  readonly jobType: string
  readonly parentJobId: string | null
}

async function readJobRow(jobId: string): Promise<JobRow | null> {
  // trash-read: the run's own row (and its parent's) names the service, whatever its state.
  const { data } = await supabase.from("jobs").select("job_type, parent_job_id").eq("id", jobId).maybeSingle()
  const row = data as { job_type?: unknown; parent_job_id?: unknown } | null
  if (!row || typeof row.job_type !== "string") return null
  return { jobType: row.job_type, parentJobId: typeof row.parent_job_id === "string" ? row.parent_job_id : null }
}

/** Whose run a send is: its job (and that job's parent), or the job a plugin's segment runs inside. */
async function runContextOf(reconcileOpts: ReconcileOpts | undefined): Promise<{
  readonly jobId: string
  readonly jobType: string
  readonly service: string
  readonly parent: { jobId: string; jobType: string } | null
} | null> {
  const routeJob = reconcileOpts?.routeJob
  if (routeJob) {
    const row = await readJobRow(routeJob.jobId)
    const parentRow = row?.parentJobId ? await readJobRow(row.parentJobId) : null
    const parent = row?.parentJobId ? { jobId: row.parentJobId, jobType: parentRow?.jobType ?? "" } : null
    return { jobId: routeJob.jobId, jobType: routeJob.jobType, service: parent?.jobType || routeJob.jobType, parent }
  }
  const parentJobId = getJobId()
  if (!parentJobId) return null
  const row = await readJobRow(parentJobId)
  return row ? { jobId: parentJobId, jobType: "image-to-video", service: row.jobType, parent: null } : null
}

/**
 * The gate's verdict on a default send (see the module's comment): "allowed"
 * when nothing asks (no credits, not a routable model, no route service or
 * member) or the route service says `true`; "closed" on `false`; "unknown" on
 * anything else, a throw included. Never throws.
 */
export async function defaultRunVerdict(send: DefaultRunSend): Promise<DefaultRunVerdict> {
  return (await askedVerdict(send)).verdict
}

/** {@link defaultRunVerdict}, and whether the route service was asked (false: nothing asks, "allowed"). */
async function askedVerdict(send: DefaultRunSend): Promise<{ readonly verdict: DefaultRunVerdict; readonly asked: boolean }> {
  // A model served only by a route has no default provider: closed on every edition, asked of
  // no service (lib/route-only-models.ts, `default-run-gate`).
  if (hasNoDefaultProvider(send.provider)) return { verdict: "closed", asked: false }
  if (!isRoutableVideoModel(send.provider) || !hasCredits()) return { verdict: "allowed", asked: false }
  // An Extend Video job's send of a model whose entry lists no `extend` price head (Seedance 2.0's,
  // Kling 4.0's; decided 2026-12-24) runs on the default provider whatever the routing says: no
  // routed id prices it (`routedPriceIdOf`), so it was priced and held at the default price and
  // admission never offered it to the route, and the route is not asked whether it may. A model
  // with an `extend` head (Seedance 2.5, HappyWan) is asked below as before. The cost check
  // (`assertDefaultSendCovered`) still follows the verdict, as for any allowed send.
  if (send.reconcileOpts?.routeJob?.jobType === "extend-video" && !routeTakesExtend(send.provider)) return { verdict: "allowed", asked: false }
  // A send whose reference task type the route does not take (HappyWan's edit, where this
  // environment's switch is off) runs on the default provider whatever the routing says (decided
  // 2026-12-10): the route is not asked whether it may. `omni_reference_task_type` is the routed
  // body's field for the request's `referenceTaskType` (lib/alternate-route-request.ts). The cost
  // check below still holds it to what it was charged.
  if (!(await routeTakesTaskTypeHere(send.provider, send.body.omni_reference_task_type))) return { verdict: "allowed", asked: false }
  // A send at a size the route does not render the model at (HappyWan Prime's 4K, HDR, UHD and DCI
  // included, decided 2026-12-19) runs on the default provider whatever the routing says: it was
  // priced and held at the default's price (`routedPriceIdOf` gives it no routed id), and the route is
  // not asked whether it may. The gate body's `resolution` is the routed form's (lowercase,
  // `wan3RoutedBody`). The cost check below still holds it to what it was charged.
  if (!routeTakesResolution(send.provider, send.body.resolution)) return { verdict: "allowed", asked: false }
  const service = getPluginServices().alternateRoutes
  if (typeof service?.defaultRunAllowed !== "function") return { verdict: "allowed", asked: false }
  const run = await runContextOf(send.reconcileOpts).catch(() => null)
  const base = run
    ? alternateRouteRequestOf(send.body, { jobId: run.jobId, jobType: run.jobType as AlternateRouteJobType, model: send.provider, parent: run.parent })
    : null
  const request: PluginAlternateRouteRequest | null = base && run ? { ...base, service: run.service, kind: "generate" } : null
  const ask: PluginDefaultRunAsk = { model: send.provider, ...(run ? { service: run.service } : {}), request }
  let answer: unknown
  try {
    answer = service.defaultRunAllowed(ask)
  } catch (err) {
    console.warn(`[default-run] defaultRunAllowed(${ask.model}) threw; the send is held back: ${err instanceof Error ? err.message : String(err)}`)
    return { verdict: "unknown", asked: true }
  }
  if (answer === true) return { verdict: "allowed", asked: true }
  console.warn(`[default-run] ${send.provider} for ${run?.service ?? "an unknown service"} (job ${run?.jobId ?? "?"}): ${answer === false ? "the saved routing keeps it off the default provider" : "the routing is not known yet"}; stopped before the send`)
  return { verdict: answer === false ? "closed" : "unknown", asked: true }
}

/**
 * The pauses between asks while the answer is "unknown" (about ten seconds in
 * all): a process that has just started reads the saved routing within that
 * time, so a passing "unknown" never fails a run whose caller does not retry.
 */
export const UNKNOWN_RETRY_DELAYS_MS: readonly number[] = Object.freeze([500, 1000, 2000, 3000, 3500])

/**
 * After a full wait that ended "unknown", how long this process asks once and
 * does not wait again: a lasting outage of the route service is not a process
 * that has just started, and waiting on every send would hold a worker's slot
 * ten seconds a send and slow the whole video queue. A real answer (yes or no)
 * from the service ends the window at once.
 */
export const UNKNOWN_NO_WAIT_WINDOW_MS = 30_000

/** When this process last spent a full wait that ended "unknown" (null: never, or a real answer since). */
let lastUnknownAfterWaitAt: number | null = null

/** Tests only: forgets the last full wait. */
export function resetDefaultRunWaitForTests(): void {
  lastUnknownAfterWaitAt = null
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * {@link defaultRunVerdict}, asked again after each pause of
 * {@link UNKNOWN_RETRY_DELAYS_MS} while it is "unknown"; "unknown" only when
 * every ask was. A first "allowed" or "closed" is answered at once. Within
 * {@link UNKNOWN_NO_WAIT_WINDOW_MS} of a full wait that ended "unknown", asked
 * once with no wait. Never throws.
 */
export async function settledDefaultRunVerdict(send: DefaultRunSend): Promise<DefaultRunVerdict> {
  const quiet = lastUnknownAfterWaitAt !== null && Date.now() - lastUnknownAfterWaitAt < UNKNOWN_NO_WAIT_WINDOW_MS
  let result = await askedVerdict(send)
  if (!quiet) {
    for (const ms of UNKNOWN_RETRY_DELAYS_MS) {
      if (result.verdict !== "unknown") break
      await pause(ms)
      result = await askedVerdict(send)
    }
  }
  if (result.verdict === "unknown") {
    if (!quiet) lastUnknownAfterWaitAt = Date.now()
  } else if (result.asked) {
    lastUnknownAfterWaitAt = null
  }
  return result.verdict
}

/**
 * Throws when the default provider may not run this send: a final refusal on
 * "closed", a retryable one on "unknown" (same sentence) once the asks of
 * {@link settledDefaultRunVerdict} are spent; then, the send's cost check
 * ({@link assertDefaultSendCovered}). Returns when the send may go.
 */
export async function assertDefaultRunAllowed(send: DefaultRunSend): Promise<void> {
  const verdict = await settledDefaultRunVerdict(send)
  if (verdict === "closed") throw defaultRunClosedError()
  if (verdict === "unknown") throw defaultRunUnknownError()
  await assertDefaultSendCovered(send)
}

/**
 * The stable codes the gate's errors carry beside the person's sentence, so a
 * caller (a plugin's handler) tells a final refusal from a passing "not known"
 * without reading the sentence, which may change: `default_run_closed` (with
 * the `deterministic` marker) and `default_run_unknown` (retryable).
 */
export const DEFAULT_RUN_CLOSED_CODE = "default_run_closed"
export const DEFAULT_RUN_UNKNOWN_CODE = "default_run_unknown"

/** The final refusal of a default send: the person's sentence, the `deterministic` marker and its code. */
export function defaultRunClosedError(): DeterministicJobError & { readonly code: typeof DEFAULT_RUN_CLOSED_CODE } {
  return Object.assign(new DeterministicJobError(DEFAULT_RUN_CLOSED_MESSAGE), { code: DEFAULT_RUN_CLOSED_CODE } as const)
}

/** A passing "not known" of a default send: the same sentence, retryable, and its code. */
export function defaultRunUnknownError(): Error & { readonly code: typeof DEFAULT_RUN_UNKNOWN_CODE } {
  return Object.assign(new Error(DEFAULT_RUN_CLOSED_MESSAGE), { code: DEFAULT_RUN_UNKNOWN_CODE } as const)
}

/**
 * Why a final refusal came from the cost check (not the routing): a stable,
 * machine-readable reason. The refusal keeps the closed code (a caller that
 * reads `code` is unchanged) and carries this as `reason`, and as the failed
 * job's `error_detail` (the operator-facing column the worker fills from the
 * error's `internalDetails`, `providerDetailOf`); the recovery's resend writes
 * the same value there. The person reads the same sentence either way.
 */
export const DEFAULT_SEND_UNCOVERED_REASON = "default_send_uncovered"

/** The `app_reports` kind filed for each send the cost check stops (one per job). */
export const DEFAULT_SEND_UNCOVERED_REPORT_KIND = "default-send-uncovered"

/** The cost check's final refusal: the closed refusal, with its reason. */
export function defaultSendUncoveredError(): ReturnType<typeof defaultRunClosedError> & {
  readonly reason: typeof DEFAULT_SEND_UNCOVERED_REASON
  readonly internalDetails: typeof DEFAULT_SEND_UNCOVERED_REASON
} {
  return Object.assign(defaultRunClosedError(), { reason: DEFAULT_SEND_UNCOVERED_REASON, internalDetails: DEFAULT_SEND_UNCOVERED_REASON } as const)
}

/** Is this the cost check's refusal? */
export function isDefaultSendUncoveredError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { reason?: unknown }).reason === DEFAULT_SEND_UNCOVERED_REASON
}

/** The recovery's decision: the routing's verdict, or "uncovered" when the cost check stops the send. */
export type DefaultSendDecision = DefaultRunVerdict | "uncovered"

/**
 * Both checks as one verdict, for a caller that fails the run itself (a
 * recovery's resend): the routing's verdict, and "uncovered" when the cost
 * check stops the send. Never throws.
 */
export async function defaultSendDecision(send: DefaultRunSend): Promise<DefaultSendDecision> {
  const verdict = await settledDefaultRunVerdict(send)
  if (verdict !== "allowed") return verdict
  try {
    await assertDefaultSendCovered(send)
    return "allowed"
  } catch (err) {
    return isDefaultSendUncoveredError(err) ? "uncovered" : "closed"
  }
}

/** What the cost check found for one send. */
export interface DefaultSendCover {
  readonly priceId: string
  readonly chargedCredits: number
  /** What the customer pays for it: the charged credits at the platform's credit value. */
  readonly paidUsd: number
  /** What the default provider bills for it. */
  readonly costUsd: number
  readonly covered: boolean
}

/**
 * The cost check of a default send, whatever the routing says: the customer's
 * charge for it (its price id, built from the send's settings, at the price
 * the reservation charges) held to what the default provider bills for it
 * (providers/kie/default-send-cost.ts, the figure the runner records). Null
 * when it is not made: no credits, not a routable model, or a send whose cost
 * or price id cannot be told from its body. Never throws.
 */
export async function defaultSendCover(send: Pick<DefaultRunSend, "provider" | "body" | "facts">): Promise<DefaultSendCover | null> {
  if (!isRoutableVideoModel(send.provider) || !hasCredits()) return null
  const costUsd = defaultSendCostUsd(send.provider, send.body, send.facts)
  if (costUsd === null) return null
  try {
    // ee/ code, loaded only on a credits edition.
    // The same facts the cost read: a Wan 3.0 send with reference clips is charged for their seconds too.
    const charge = await (await import("../ee/billing/default-send-charge.js")).defaultSendChargedCredits(send.provider, send.body, send.facts ?? {})
    if (!charge) return null
    const paidUsd = charge.chargedCredits * CREDIT_BASE_USD
    return { ...charge, paidUsd, costUsd, covered: paidUsd + 1e-9 >= costUsd }
  } catch (err) {
    console.warn(`[default-send-cost] ${send.provider}: the send's charge could not be read; not checked: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** The fixed text every log line of a send charged below its cost starts with: one string to search the logs for. */
export const BELOW_COST_LOG_TAG = "[default-send-cost] BELOW_COST"

/** The log line of a send charged below its cost (`action`: what the check did). */
export function belowCostLogLine(action: "stopped" | "would-stop", provider: string, cover: DefaultSendCover): string {
  return `${BELOW_COST_LOG_TAG} action=${action} model=${provider} priceId=${cover.priceId} ` +
    `chargedCredits=${cover.chargedCredits} paidUsd=${cover.paidUsd.toFixed(4)} costUsd=${cover.costUsd.toFixed(4)}`
}

/**
 * The cost check (`DEFAULT_SEND_COST_CHECK`): "report" (the default) only
 * logs a send charged below its cost; "enforce" stops it with a final refusal
 * (the run fails, its hold returned); "off" skips the check. Every send it
 * finds uncovered is logged as {@link belowCostLogLine}; each one it stops is
 * also filed in `app_reports` ({@link reportUncoveredSend}) and refused with
 * {@link defaultSendUncoveredError}.
 */
export async function assertDefaultSendCovered(send: Pick<DefaultRunSend, "provider" | "body" | "facts"> & { readonly reconcileOpts?: ReconcileOpts }): Promise<void> {
  const mode = config.DEFAULT_SEND_COST_CHECK
  if (mode === "off") return
  const cover = await defaultSendCover(send)
  if (!cover || cover.covered) return
  console.warn(belowCostLogLine(mode === "enforce" ? "stopped" : "would-stop", send.provider, cover))
  if (mode !== "enforce") return
  await reportUncoveredSend(send, cover)
  throw defaultSendUncoveredError()
}

/** What a stopped send's report carries (`app_reports.payload`). */
export interface UncoveredSendReportPayload {
  readonly reason: typeof DEFAULT_SEND_UNCOVERED_REASON
  readonly model: string
  readonly priceId: string
  readonly chargedCredits: number
  readonly paidUsd: number
  readonly costUsd: number
  /** The job the report is filed under (also its `job_id` column): the send's own job, or, for a send with no row of its own, the job it runs inside. Null when neither is known. */
  readonly jobId: string | null
  /** True when the send has no row of its own (a plugin's segment) and `jobId` is the job it runs inside. */
  readonly rowlessSend: boolean
}

/**
 * Files one `app_reports` row for a send the cost check stopped: under its job
 * (the send's own, else the job it runs inside; one row per job, the table's
 * (kind, job_id) index), with the model, the price id and the check's two
 * figures. Never throws: a report that cannot be kept leaves the refusal as it
 * is.
 */
export async function reportUncoveredSend(
  send: { readonly provider: string; readonly reconcileOpts?: ReconcileOpts },
  cover: DefaultSendCover,
): Promise<void> {
  try {
    const ownJobId = send.reconcileOpts?.routeJob?.jobId
    const jobId = ownJobId ?? getJobId() ?? null
    const payload: UncoveredSendReportPayload = {
      reason: DEFAULT_SEND_UNCOVERED_REASON,
      model: send.provider,
      priceId: cover.priceId,
      chargedCredits: cover.chargedCredits,
      paidUsd: cover.paidUsd,
      costUsd: cover.costUsd,
      jobId,
      rowlessSend: ownJobId === undefined,
    }
    await insertAppReport({
      node: "default-send-cost",
      kind: DEFAULT_SEND_UNCOVERED_REPORT_KIND,
      severity: "warning",
      title: `Run stopped by the cost check: ${send.provider} (${cover.priceId})`,
      payload: { ...payload },
      jobId,
    })
  } catch (err) {
    console.warn(`[default-send-cost] the stopped send's report could not be filed: ${err instanceof Error ? err.message : String(err)}`)
  }
}
