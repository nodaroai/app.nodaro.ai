/**
 * The daily reconciliation of the route's WHOLE account (Cloud only;
 * docs/design/alternate-routes.md, "Daily reconciliation"). Alerts and reports
 * only: nothing here changes a price, a route or a charge, and nothing throws
 * to its caller.
 *
 * The route's prepaid account is shared. Every environment on this database
 * (staging and production share it) spends from it, and so do alternate-route
 * jobs that write no ledger (the consult made while no routing policy is
 * saved). So the one comparison that can find spend nothing here recorded is
 * the account's spend against EVERYTHING recorded, on one day basis:
 *   - every environment's ledger: each verified task bill, on the day the route
 *     billed it (lib/video-route-ledger.ts `routeBillingAtOf`: the route's own
 *     completion time, else the time the task was first read done), never the
 *     day the bill reached the ledger;
 *   - sends delivered with no bill yet, at the route's own estimate (pending);
 *   - routed image jobs (`provider_kind` "alternate-image-route"; they write
 *     no ledger): what the route billed for each, on the day it read the task
 *     done, in the environment that decided it, the ones that did not complete
 *     after included as a known loss, one with no figure at its quote
 *     ({@link routedImageJobsBetween}, {@link routedImageFigures});
 *   - alternate-route jobs with no routing decision: their recorded
 *     `provider_cost`, on the day they completed. That figure is the route's
 *     reported cost when it gave one, else the plan's estimate, and such a job
 *     that ended with no result records none: an approximation, which the
 *     tolerance has to absorb;
 * against what the route's `spend()` reports for each whole UTC day. The route
 * is asked for a day's spend only while the day is recent
 * ({@link ACCOUNT_SPEND_REACH_DAYS}: how far back it answers is its own, and a
 * day older than that reads as nothing spent); a day it could not be read for
 * stays `pending` and is asked again on the next passes, and one still unread
 * when it leaves that reach is `unmeasured`, alerted once and never compared.
 * The policy's known other spend on the account (`accountOtherSpendUsdPerDay`,
 * default 0: another user of the same account, set by the owner from what they
 * know) is taken off the account's spend first, and a difference that the
 * neighbouring day offsets within one run's worth is a midnight straddle
 * ({@link offsetMidnightStraddles}). Past the tolerance (the admin's
 * `spendDriftAlertPercent` of what was recorded, never less than
 * {@link MIDNIGHT_STRADDLE_ALLOWANCE_USD}), the account spending MORE than
 * everything recorded is an alert (paid tasks nothing here recorded may exist),
 * and so is what was recorded coming to MORE than the account spent (recorded
 * bills may be wrong) — each only when a LATER pass day still sees it, so a
 * late bill or the next day's figure gets its chance to explain it first.
 *
 * A bill that arrives late moves a day already reconciled, so each pass
 * recomputes the last {@link ACCOUNT_DAYS_TRAILING} days (the late-bill watch
 * and the settlement's wait before it), and alerts a day again only when its
 * difference grew past the tolerance since it was last alerted.
 *
 * Once per ACCOUNT, not per environment, tried every hour: the pass claims its
 * day in a settings row no environment owns ({@link ACCOUNT_ROW_KEY}), by a
 * compare-and-set. The first environment WITH A ROUTING POLICY SAVED whose
 * hourly pass reaches it takes the day; any other (another environment, or
 * another server of the same one) finds it claimed and skips. The day is marked
 * done only once its spend was read; a pass that fails (alerted) or could not
 * read it gives its claim back, so a later hour tries again, and a claim not
 * given back or done within {@link ACCOUNT_CLAIM_TAKEOVER_MS} (a pass that died)
 * may be taken. Its alerts are kept in the Admin of the environment that ran
 * it, and in that server's log.
 */
import { recordVideoRouteAlert } from "./video-route-alerts.js"
import { supabase } from "../../lib/supabase.js"
import { getAppSettings, settingsReadFailed } from "../../lib/app-settings.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { getPluginServices } from "../../lib/private-plugins/services-registry.js"
import { VIDEO_ROUTE_POLICY_DEFAULTS } from "../../lib/video-route-policy.js"
import { readSettingsRowValue, updateSettingsRow } from "../../lib/video-route-policy-store.js"
import { routeBillingAtOf, verifiedTaskUsd } from "../../lib/video-route-ledger.js"
import { ALTERNATE_ROUTE_JOB_TYPES, ALTERNATE_ROUTE_PROVIDER_KIND } from "../../lib/alternate-route-request.js"
import { IMAGE_ROUTE_PROVIDER_KIND, IMAGE_ROUTE_RUN_KEY, imageRouteRunOf } from "../../lib/image-route-request.js"
import { IMAGE_ROUTE_STAMP_KEY } from "../../lib/image-route-decision.js"
import { VIDEO_ROUTE_STAMP_KEY } from "../../lib/video-route-decision.js"
import { LATE_BILL_WATCH_DAYS } from "./video-route-receipt.js"

/** A run that straddles midnight bills on one side and is recorded on the other: this much of a difference is not drift. */
export const MIDNIGHT_STRADDLE_ALLOWANCE_USD = 0.5
/** The settings row the account's days (and the day's claim) are kept in: shared by every environment, owned by none. */
export const ACCOUNT_ROW_KEY = "video_route_account_days"
/** The days each pass recomputes: the late-bill watch, and the two days a settlement waits before it. */
export const ACCOUNT_DAYS_TRAILING = LATE_BILL_WATCH_DAYS + 2
/** A claim older than this that is not marked done belongs to a pass that died: a later pass may take it. */
export const ACCOUNT_CLAIM_TAKEOVER_MS = 2 * 3_600_000
/** A task read done this long after it finished still lands on its own day (a recovery after a restart). */
const READ_DONE_LAG_MS = 2 * 86_400_000
const ACCOUNT_DAYS_KEPT = 30
const DAY_MS = 86_400_000
const PAGE = 1000

/** One task row of the ledger, placed on the day the route billed it. */
export interface BilledTask {
  readonly id: number
  readonly jobId: string
  readonly env: string
  readonly billedUsd: number | null
  readonly estimatedUsd: number | null
  readonly outcome: string | null
  readonly ownLoss: boolean
  /** When the route billed it (`routeBillingAtOf`). */
  readonly at: string
}

const numberOf = (v: unknown): number | null => {
  const n = typeof v === "string" && v !== "" ? Number(v) : v
  return typeof n === "number" && Number.isFinite(n) ? n : null
}

/**
 * The ledger's task rows whose bill belongs to [start, end) on the route's
 * books ({@link routeBillingAtOf}) — one environment's, or every
 * environment's when `env` is not given. Rows written from
 * {@link READ_DONE_LAG_MS} before the window on, and rows whose bill was
 * recorded in it, are read; each is then placed on its own day. Every page is
 * read. Throws on a database error.
 */
export async function ledgerTasksBilledBetween(start: Date, end: Date, env?: string): Promise<BilledTask[]> {
  type Row = { id: number; job_id: string; env: string; billed_usd: unknown; estimated_usd?: unknown; outcome?: unknown; detail?: unknown; created_at?: unknown }
  const byId = new Map<number, Row>()
  const reads: Array<{ column: string; from: string; to?: string }> = [
    { column: "created_at", from: new Date(start.getTime() - READ_DONE_LAG_MS).toISOString() },
    { column: "detail->>billedAt", from: start.toISOString(), to: end.toISOString() },
  ]
  for (const read of reads) {
    for (let from = 0; ; from += PAGE) {
      let q = (supabase.from("video_route_ledger" as "assets") as unknown as { select(c: string): any })
        .select("id, job_id, env, billed_usd, estimated_usd, outcome, detail, created_at")
        .eq("kind", "task")
        .gte(read.column, read.from)
      if (read.to) q = q.lt(read.column, read.to)
      if (env !== undefined) q = q.eq("env", env)
      const { data, error } = await q.order("id", { ascending: true }).range(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      const page = (data ?? []) as Row[]
      for (const r of page) byId.set(r.id, r)
      if (page.length < PAGE) break
    }
  }
  const out: BilledTask[] = []
  for (const r of byId.values()) {
    const at = routeBillingAtOf(r)
    const ms = at ? Date.parse(at) : NaN
    if (!at || !(ms >= start.getTime() && ms < end.getTime())) continue
    out.push({
      id: r.id, jobId: r.job_id, env: r.env, billedUsd: verifiedTaskUsd(r), estimatedUsd: numberOf(r.estimated_usd),
      outcome: typeof r.outcome === "string" ? r.outcome : null, ownLoss: (r.detail as { ownLoss?: unknown } | null)?.ownLoss === true, at,
    })
  }
  return out
}

/**
 * Alternate-route jobs with no routing decision (they write no ledger) that
 * completed in [start, end), with the cost each recorded. Read through the
 * job-type index: `ALTERNATE_ROUTE_JOB_TYPES` is every platform lane that
 * sends a video model to the route, so no job the route holds is of another
 * type. Throws on a database error.
 */
async function unroutedRouteJobsBetween(start: Date, end: Date): Promise<Array<{ completedAt: string; costUsd: number | null }>> {
  const out: Array<{ completedAt: string; costUsd: number | null }> = []
  for (let from = 0; ; from += PAGE) {
    // trash-read: money that was spent, whatever became of the job since.
    const { data, error } = await supabase.from("jobs")
      .select(`id, provider_cost, completed_at, stamp:input_data->${VIDEO_ROUTE_STAMP_KEY}, run:metadata->videoRouteRun`)
      .in("job_type", [...ALTERNATE_ROUTE_JOB_TYPES])
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .gte("completed_at", start.toISOString())
      .lt("completed_at", end.toISOString())
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const page = (data ?? []) as Array<{ provider_cost?: unknown; completed_at?: unknown; stamp?: unknown; run?: unknown }>
    for (const j of page) {
      // A job with a routing decision (or a routed run) is on the ledger already.
      if ((j.stamp !== null && j.stamp !== undefined) || (j.run !== null && j.run !== undefined)) continue
      if (typeof j.completed_at !== "string") continue
      out.push({ completedAt: j.completed_at, costUsd: numberOf(j.provider_cost) })
    }
    if (page.length < PAGE) break
  }
  return out
}

/** One routed image job the route billed, as the account checks count it. */
export interface RoutedImageJob {
  /** The environment that decided it (its signed image decision's `env`; "unknown" when it names none). */
  readonly env: string
  /**
   * What the route took for it: the figure its done read reported
   * (`__imageRouteRun.billedUsd`, kept the moment the route reported the task
   * done, whatever became of the job after), else the job's recorded
   * `provider_cost`; null when there is neither.
   */
  readonly billedUsd: number | null
  /** Its decision's quote (`__imageRoute.quotedUsd`) when above 0: the estimate of one with no billed figure. */
  readonly estimatedUsd: number | null
  /** Whether the job completed. One the route billed that did not (failed, cancelled, blocked or rejected after) is a known loss. */
  readonly completed: boolean
  /** The day it counts on: when the route's task was read done (`__imageRouteRun.at`), else when the job ended. */
  readonly at: string
}

/** The environment of a routed image job whose decision names none (never expected: every routed image carries one). */
export const ROUTED_IMAGE_UNKNOWN_ENV = "unknown"

/** How far after its day a routed image may end and still be read for that day (one parked for review ends later): the days each pass recomputes. */
const IMAGE_END_LAG_MS = ACCOUNT_DAYS_TRAILING * DAY_MS

/** One row of a routed image read, as the select answers it. */
type RoutedImageRow = { id?: unknown; status?: unknown; provider_cost?: unknown; completed_at?: unknown; route_env?: unknown; quoted_usd?: unknown; route_run?: unknown }

const ROUTED_IMAGE_SELECT = `id, status, provider_cost, completed_at, route_env:input_data->${IMAGE_ROUTE_STAMP_KEY}->>env, quoted_usd:input_data->${IMAGE_ROUTE_STAMP_KEY}->>quotedUsd, route_run:input_data->${IMAGE_ROUTE_RUN_KEY}`

/**
 * The routed image jobs (`provider_kind` "alternate-image-route",
 * lib/image-route-request.ts) the route billed whose day falls in [start,
 * end), every environment's. A routed image writes no ledger row: what the
 * route took for it is on the job (its run record's billed figure, else its
 * `provider_cost`). Counted: every one that completed, and every one the route
 * reported done that did not (a known loss); one the route ended with no
 * result, or that never reached a task, was not billed. Two reads, both
 * through the partial index of exactly those jobs (migration 903):
 *   - by when the job ended (any status), from `start` to `end` plus
 *     {@link IMAGE_END_LAG_MS} (a job ends after its task is read done), never
 *     past `now`. A job still waiting (parked for review, say) is counted once
 *     it ends;
 *   - the jobs a person cancelled after the route reported them done: a
 *     cancel leaves `completed_at` empty (lib/cancel-job.ts), so they are read
 *     by that state instead, created from {@link IMAGE_END_LAG_MS} before
 *     `start` on.
 * Each job is kept once, by its id (a page read again after a job ended
 * mid-read holds rows already read), then placed on its own day. Throws on a
 * database error.
 */
export async function routedImageJobsBetween(start: Date, end: Date, now: Date = new Date()): Promise<RoutedImageJob[]> {
  const byId = new Map<string, RoutedImageRow>()
  const readTo = new Date(Math.min(end.getTime() + IMAGE_END_LAG_MS, now.getTime())).toISOString()
  const reads = [
    // trash-read (both): money that was spent, whatever became of the job since.
    () => supabase.from("jobs").select(ROUTED_IMAGE_SELECT)
      .eq("provider_kind", IMAGE_ROUTE_PROVIDER_KIND)
      .gte("completed_at", start.toISOString())
      .lt("completed_at", readTo),
    () => supabase.from("jobs").select(ROUTED_IMAGE_SELECT)
      .eq("provider_kind", IMAGE_ROUTE_PROVIDER_KIND)
      .eq("status", "cancelled")
      .is("completed_at", null)
      .eq(`input_data->${IMAGE_ROUTE_RUN_KEY}->>state`, "done")
      .gte("created_at", new Date(start.getTime() - IMAGE_END_LAG_MS).toISOString()),
  ]
  for (const read of reads) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await read().order("id", { ascending: true }).range(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      const page = (data ?? []) as RoutedImageRow[]
      for (const j of page) if (typeof j.id === "string" || typeof j.id === "number") byId.set(String(j.id), j)
      if (page.length < PAGE) break
    }
  }
  const out: RoutedImageJob[] = []
  for (const j of byId.values()) {
    const job = routedImageJobOf(j)
    if (job && Date.parse(job.at) >= start.getTime() && Date.parse(job.at) < end.getTime()) out.push(job)
  }
  return out
}

/** One row of {@link routedImageJobsBetween}'s read, as counted; undefined for one the route did not bill. Pure. */
function routedImageJobOf(j: RoutedImageRow): RoutedImageJob | undefined {
  const run = imageRouteRunOf({ [IMAGE_ROUTE_RUN_KEY]: j.route_run })
  const done = run?.state === "done"
  const completed = j.status === "completed"
  // Ended without completing and never read done: the route ended it with no result, or it never reached a task.
  if (!completed && !done) return undefined
  // The day: when the route read it done, else when the job ended (a cancelled one has no end, only its done read).
  const at = done && Number.isFinite(run.at) ? new Date(run.at).toISOString() : typeof j.completed_at === "string" ? j.completed_at : undefined
  if (at === undefined) return undefined
  const quoted = numberOf(j.quoted_usd)
  return {
    env: typeof j.route_env === "string" && j.route_env !== "" ? j.route_env : ROUTED_IMAGE_UNKNOWN_ENV,
    billedUsd: done && typeof run.billedUsd === "number" ? run.billedUsd : numberOf(j.provider_cost),
    estimatedUsd: quoted !== null && quoted > 0 ? quoted : null,
    completed,
    at,
  }
}

/** A set of routed image jobs, summed. */
export interface RoutedImageFigures {
  /** The billed figures, and how many jobs had one. */
  readonly billedUsd: number
  readonly billedJobs: number
  /** Jobs with no billed figure, at their quote (a pending estimate, as a send still to be billed), and those with no quote either. */
  readonly pendingUsd: number
  readonly unpriced: number
  /** Jobs the route billed that did not complete (a known loss): how many, and their billed figure (else their quote). */
  readonly lossUsd: number
  readonly lossJobs: number
  /** The largest single figure (billed, else quoted): one run's worth, for a midnight straddle. */
  readonly clipUsd: number
}

/** The ONE way both checks sum routed image jobs. Pure. */
export function routedImageFigures(images: ReadonlyArray<RoutedImageJob>): RoutedImageFigures {
  return images.reduce<RoutedImageFigures>((s, j) => {
    const figure = j.billedUsd ?? j.estimatedUsd
    return {
      billedUsd: round(s.billedUsd + (j.billedUsd ?? 0)),
      billedJobs: s.billedJobs + (j.billedUsd !== null ? 1 : 0),
      pendingUsd: round(s.pendingUsd + (j.billedUsd === null ? (j.estimatedUsd ?? 0) : 0)),
      unpriced: s.unpriced + (figure === null ? 1 : 0),
      lossUsd: round(s.lossUsd + (j.completed ? 0 : (figure ?? 0))),
      lossJobs: s.lossJobs + (j.completed ? 0 : 1),
      clipUsd: Math.max(s.clipUsd, figure ?? 0),
    }
  }, { billedUsd: 0, billedJobs: 0, pendingUsd: 0, unpriced: 0, lossUsd: 0, lossJobs: 0, clipUsd: 0 })
}

/** A day's routed images in an alert's words: what was billed and on how many, then what is still to be priced and what was lost. */
function routedImageWords(d: Pick<AccountDay, "imageUsd" | "imageJobs" | "imagePendingUsd" | "imageUnpriced" | "imageLossUsd" | "imageLossJobs">): string {
  const parts = [`${(d.imageUsd ?? 0).toFixed(2)} USD billed on ${d.imageJobs ?? 0} routed image job(s)`]
  if ((d.imagePendingUsd ?? 0) > 0) parts.push(`${d.imagePendingUsd!.toFixed(2)} USD of routed images not billed yet, at their quote`)
  if ((d.imageUnpriced ?? 0) > 0) parts.push(`${d.imageUnpriced} routed image job(s) with no figure at all`)
  if ((d.imageLossJobs ?? 0) > 0) parts.push(`of all these, ${(d.imageLossUsd ?? 0).toFixed(2)} USD on ${d.imageLossJobs} routed image job(s) that did not complete (a known loss)`)
  return parts.join(", ")
}

/** One UTC day of the account, as the pass found it. */
export interface AccountDay {
  readonly day: string
  /**
   * `measured`: the account's spend for the day was read. `pending`: it could
   * not be read yet; it is asked again on the next passes while the route still
   * reports that day ({@link ACCOUNT_SPEND_REACH_DAYS}). `unmeasured`: it could
   * not be read while the route reported that day (alerted once); never compared.
   */
  readonly status: "measured" | "pending" | "unmeasured"
  /** What the route reports its account spent that whole UTC day; null when it was not read. */
  readonly actualUsd: number | null
  /** Every environment's verified bills the route billed that day. */
  readonly ledgerUsd: number
  /**
   * Every environment's routed image jobs of that day the route billed
   * ({@link routedImageFigures}): those with a billed figure (its sum, and how
   * many), those with none at their quote (taken off the account's spend as a
   * send still to be billed is) or with no quote either, and those that did not
   * complete (a known loss, within the others). Absent on a day kept before
   * they were counted.
   */
  readonly imageUsd?: number
  readonly imageJobs?: number
  readonly imagePendingUsd?: number
  readonly imageUnpriced?: number
  readonly imageLossUsd?: number
  readonly imageLossJobs?: number
  /** What each environment recorded that day ({@link recordedUsdByEnv}): its verified bills and its routed image jobs' billed figures. */
  readonly byEnv: Readonly<Record<string, number>>
  /** Delivered sends of that day with no bill yet, at the route's estimate. */
  readonly pendingUsd: number
  /** Delivered sends of that day with no bill and no estimate (counted, not priced). */
  readonly unpricedSends: number
  /** Alternate-route jobs with no routing decision that completed that day: their recorded cost. */
  readonly unroutedUsd: number
  readonly unroutedJobs: number
  /** The policy's known other spend on the account (`accountOtherSpendUsdPerDay`), taken off the account's spend. */
  readonly otherSpendUsd: number
  /** The part of the day's difference offset by a neighbouring day's opposite one (runs that straddle midnight). */
  readonly straddleUsd: number
  /** What the account spent beyond everything recorded, after the allowance and the straddle (null with no account figure). */
  readonly unrecordedUsd: number | null
  /** What was recorded beyond what the account spent, after the straddle (null with no account figure). */
  readonly overRecordedUsd: number | null
  /** How far apart the two may be and not alert. */
  readonly toleranceUsd: number
  /** The pass day each difference was first seen past the tolerance: it is alerted only when a LATER pass still sees it. */
  readonly unrecordedSince?: string
  readonly overRecordedSince?: string
  /** The differences last alerted for this day (alerted again only when one grows past the tolerance), and whether its missing figure was. */
  readonly alerted?: { readonly unrecordedUsd?: number; readonly overRecordedUsd?: number; readonly unmeasured?: boolean }
  readonly env: string
  readonly at: string
}

interface AccountRow {
  readonly claim?: { readonly day: string; readonly env: string; readonly at: string; readonly done?: boolean }
  readonly days?: readonly AccountDay[]
}

function accountRowOf(raw: unknown): AccountRow {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as AccountRow) : {}
}

/** The account's kept days, newest first. */
export function accountDaysOf(raw: unknown): AccountDay[] {
  const days = accountRowOf(raw).days
  return Array.isArray(days) ? [...days] : []
}

/** The account's kept days, read fresh (Admin → Video route). Throws on a database error. */
export async function readAccountDays(): Promise<AccountDay[]> {
  return accountDaysOf(await readSettingsRowValue(ACCOUNT_ROW_KEY))
}

const round = (usd: number): number => Math.round(usd * 1e6) / 1e6

/** A USD figure rounded to the millionth, as every figure of the reconciliation is kept. */
export const roundUsd = round

/**
 * What each environment recorded of the route's spend, summed per
 * environment: every verified bill among `tasks` (the video ledger) and the
 * billed figure of every routed image job among `images` (which write no
 * ledger). The ONE rule of what "recorded" is: the account's pass and each
 * environment's daily check both set the account's spend against the sum of
 * these, never against one environment's alone. Pure; a new object.
 */
export function recordedUsdByEnv(
  tasks: ReadonlyArray<Pick<BilledTask, "env" | "billedUsd">>,
  images: ReadonlyArray<Pick<RoutedImageJob, "env" | "billedUsd">>,
): Record<string, number> {
  const figures = [...tasks.map((t) => ({ env: t.env, usd: t.billedUsd })), ...images.map((j) => ({ env: j.env, usd: j.billedUsd }))]
  return figures.reduce<Record<string, number>>(
    (byEnv, f) => (f.usd === null ? byEnv : { ...byEnv, [f.env]: round((byEnv[f.env] ?? 0) + f.usd) }),
    {},
  )
}

/**
 * How many days back the route is asked for a day's spend: the day just ended
 * and the one before. How far back it really answers is its own (a day older
 * than that reads as nothing spent, never as an error), so a day is asked for
 * only while it is this recent; one never read by then is `unmeasured`.
 */
export const ACCOUNT_SPEND_REACH_DAYS = 2

/**
 * Runs that straddle midnight: the route bills a run on one side of midnight and
 * this ledger places it on the other, so the account seems to spend more than
 * was recorded on one day and less on its neighbour. For each pair of
 * neighbouring measured days (oldest first), the part of one day's unrecorded
 * spend that the other day's over-recorded excess offsets — at most one clip's
 * worth (the larger of the two days' largest single run, and never less than
 * {@link MIDNIGHT_STRADDLE_ALLOWANCE_USD}) — is a straddle, taken off both.
 * Pure.
 */
export function offsetMidnightStraddles(days: ReadonlyArray<{ readonly unrecordedUsd: number | null; readonly overRecordedUsd: number | null; readonly clipUsd: number }>): Array<{ unrecordedUsd: number | null; overRecordedUsd: number | null; straddleUsd: number }> {
  const out = days.map((d) => ({ unrecordedUsd: d.unrecordedUsd, overRecordedUsd: d.overRecordedUsd, straddleUsd: 0 }))
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i]!
    const b = out[i + 1]!
    if (a.unrecordedUsd === null || a.overRecordedUsd === null || b.unrecordedUsd === null || b.overRecordedUsd === null) continue
    let clip = Math.max(days[i]!.clipUsd, days[i + 1]!.clipUsd, MIDNIGHT_STRADDLE_ALLOWANCE_USD)
    // Spent on the earlier day, recorded on the later one; then the other way round.
    for (const [short, long] of [[a, b], [b, a]] as const) {
      const offset = Math.min(short.unrecordedUsd!, long.overRecordedUsd!, clip)
      if (offset <= 0) continue
      short.unrecordedUsd = round(short.unrecordedUsd! - offset)
      long.overRecordedUsd = round(long.overRecordedUsd! - offset)
      short.straddleUsd = round(short.straddleUsd + offset)
      long.straddleUsd = round(long.straddleUsd + offset)
      clip -= offset
    }
  }
  return out
}

/**
 * Takes the pass of `passDay` for this environment ({@link ACCOUNT_ROW_KEY}):
 * true when THIS call took it; false when another pass holds it (or finished
 * it). Throws on a database error.
 */
async function claimAccountPass(passDay: string, now: number): Promise<boolean> {
  const taken = await updateSettingsRow(ACCOUNT_ROW_KEY, (raw) => {
    const row = accountRowOf(raw)
    const c = row.claim
    if (c && c.day === passDay && (c.done === true || now - Date.parse(c.at) < ACCOUNT_CLAIM_TAKEOVER_MS)) return undefined
    return { ...row, claim: { day: passDay, env: getRuntimeEnv(), at: new Date(now).toISOString() } }
  })
  return taken !== undefined
}

/** Gives back this pass's claim (it did not finish), so the next pass takes the day again. Best effort. */
async function releaseAccountPass(passDay: string, at: string): Promise<void> {
  try {
    await updateSettingsRow(ACCOUNT_ROW_KEY, (raw) => {
      const row = accountRowOf(raw)
      if (row.claim?.day !== passDay || row.claim.env !== getRuntimeEnv() || row.claim.at !== at || row.claim.done === true) return undefined
      const { claim: _released, ...rest } = row
      return rest
    })
  } catch {
    // Its claim then lapses after ACCOUNT_CLAIM_TAKEOVER_MS.
  }
}

/** An alert, kept in Admin; one that cannot be kept is logged and never stops the pass. */
async function alertKept(alert: { key: string; message: string }): Promise<void> {
  try {
    await recordVideoRouteAlert({ ...alert, kind: "reconciliation" })
  } catch (err) {
    console.error(`[video-route] the account alert ${alert.key} could not be kept: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The account's spend over one whole UTC day [start, start + 1 day), or null when it could not be read. */
async function daySpend(spend: NonNullable<ReturnType<typeof getPluginServices>["alternateRoutes"]>["spend"], start: number): Promise<number | null> {
  if (!spend) return null
  const [since, after] = await Promise.all([start, start + DAY_MS].map((ms) => spend(new Date(ms).toISOString()).catch(() => null)))
  return since && after ? round(Math.max(0, since.actualUsd - after.actualUsd)) : null
}

/**
 * The account's pass for the day before `now` (see the module doc). Run every
 * hour: the first pass of a day claims it; a pass that fails, or that could not
 * read the account's spend for its day, gives its claim back (with an alert on
 * a failure), so a later pass of the same day tries again, and a day is marked
 * done only once its spend was read. Each pass recomputes the last
 * {@link ACCOUNT_DAYS_TRAILING} UTC days, asks the route again for each day
 * still `pending` within {@link ACCOUNT_SPEND_REACH_DAYS}, offsets midnight
 * straddles ({@link offsetMidnightStraddles}), and alerts a difference only
 * when a LATER pass day still sees it past the tolerance (a late bill, or the
 * next day's figure, gets its chance to explain it first). Null when it is not
 * this pass's to run: no route service that reports its spend, no routing
 * policy saved in this environment, or the day already claimed or done. Never
 * throws.
 */
export async function reconcileRouteAccount(now = new Date()): Promise<AccountDay[] | null> {
  let claimed: { passDay: string; at: string } | null = null
  try {
    const service = getPluginServices().alternateRoutes
    if (typeof service?.spend !== "function") return null
    const settings = await getAppSettings()
    if (settingsReadFailed(settings) || !settings.video_route_policy) return null
    const policy = settings.video_route_policy
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    const passDay = new Date(todayStart - DAY_MS).toISOString().slice(0, 10)
    if (!(await claimAccountPass(passDay, now.getTime()))) return null
    const claimAt = new Date(now.getTime()).toISOString()
    claimed = { passDay, at: claimAt }

    const windowStart = new Date(todayStart - ACCOUNT_DAYS_TRAILING * DAY_MS)
    const windowEnd = new Date(todayStart)
    const [tasks, unrouted, images] = await Promise.all([
      ledgerTasksBilledBetween(windowStart, windowEnd),
      unroutedRouteJobsBetween(windowStart, windowEnd),
      routedImageJobsBetween(windowStart, windowEnd, now),
    ])
    const percent = policy.spendDriftAlertPercent ?? VIDEO_ROUTE_POLICY_DEFAULTS.spendDriftAlertPercent
    const otherSpendUsd = typeof policy.accountOtherSpendUsdPerDay === "number" && policy.accountOtherSpendUsdPerDay > 0 ? policy.accountOtherSpendUsdPerDay : 0
    const kept = new Map(accountDaysOf(await readSettingsRowValue(ACCOUNT_ROW_KEY)).map((d) => [d.day, d]))
    const env = getRuntimeEnv()
    const at = new Date().toISOString()

    // The days, oldest first, with what each recorded and the account's figure for it.
    type Raw = Omit<AccountDay, "status" | "straddleUsd" | "unrecordedUsd" | "overRecordedUsd" | "unrecordedSince" | "overRecordedSince" | "alerted" | "env" | "at"> & { status: AccountDay["status"]; clipUsd: number; recordedUsd: number; toBeBilledUsd: number; reach: number }
    const raw: Raw[] = []
    for (let i = ACCOUNT_DAYS_TRAILING; i >= 1; i--) {
      const start = todayStart - i * DAY_MS
      const end = start + DAY_MS
      const day = new Date(start).toISOString().slice(0, 10)
      const inDay = (iso: string): boolean => {
        const ms = Date.parse(iso)
        return ms >= start && ms < end
      }
      let ledgerUsd = 0
      let pendingUsd = 0
      let unpricedSends = 0
      let clipUsd = 0
      const dayTasks = tasks.filter((t) => inDay(t.at))
      const dayImages = images.filter((j) => inDay(j.at))
      // What every environment recorded (the one rule both checks share): its bills and its routed images.
      const byEnv = recordedUsdByEnv(dayTasks, dayImages)
      const img = routedImageFigures(dayImages)
      clipUsd = Math.max(clipUsd, img.clipUsd)
      for (const t of dayTasks) {
        if (t.billedUsd !== null) {
          ledgerUsd += t.billedUsd
          clipUsd = Math.max(clipUsd, t.billedUsd)
        } else if (t.outcome === null || t.outcome === "done") {
          // Delivered with no bill yet: the route has billed it (done means charged), at its estimate.
          if (t.estimatedUsd !== null) {
            pendingUsd += t.estimatedUsd
            clipUsd = Math.max(clipUsd, t.estimatedUsd)
          } else unpricedSends++
        }
      }
      let unroutedUsd = 0
      let unroutedJobs = 0
      for (const j of unrouted) {
        if (!inDay(j.completedAt)) continue
        unroutedJobs++
        unroutedUsd += j.costUsd ?? 0
        clipUsd = Math.max(clipUsd, j.costUsd ?? 0)
      }
      const before = kept.get(day)
      // The account's figure: kept once read; asked for again while the day is still within reach.
      let actualUsd = before?.status === "measured" && typeof before.actualUsd === "number" ? before.actualUsd : null
      if (actualUsd === null && i <= ACCOUNT_SPEND_REACH_DAYS) {
        actualUsd = await daySpend(service.spend, start)
        if (actualUsd === null) console.warn(`[video-route] the route's account spend for ${day} could not be read; it is asked again on the next pass.`)
      }
      const status: AccountDay["status"] = actualUsd !== null ? "measured" : i <= ACCOUNT_SPEND_REACH_DAYS ? "pending" : "unmeasured"
      const recordedUsd = Object.values(byEnv).reduce((sum, usd) => sum + usd, 0) + unroutedUsd
      // Still to be billed: video sends at their estimate, and routed images with no billed figure at their quote.
      const toBeBilledUsd = pendingUsd + img.pendingUsd
      raw.push({
        day, status, actualUsd, ledgerUsd: round(ledgerUsd),
        imageUsd: img.billedUsd, imageJobs: img.billedJobs, imagePendingUsd: img.pendingUsd, imageUnpriced: img.unpriced, imageLossUsd: img.lossUsd, imageLossJobs: img.lossJobs,
        byEnv, pendingUsd: round(pendingUsd), unpricedSends, unroutedUsd: round(unroutedUsd), unroutedJobs, otherSpendUsd,
        toleranceUsd: round(Math.max((recordedUsd + toBeBilledUsd) * (percent / 100), MIDNIGHT_STRADDLE_ALLOWANCE_USD)), clipUsd: round(clipUsd), recordedUsd, toBeBilledUsd, reach: i,
      })
    }
    const offset = offsetMidnightStraddles(raw.map((d) => ({
      // Spend nothing recorded: what the account spent beyond every bill, every routed image, every send or
      // image still to be billed, every unrouted job and the known other spend.
      unrecordedUsd: d.actualUsd === null ? null : round(Math.max(0, d.actualUsd - d.recordedUsd - d.toBeBilledUsd - otherSpendUsd)),
      // Recorded beyond the account: the bills and routed images recorded (an estimate of a send still to be billed is not one).
      overRecordedUsd: d.actualUsd === null ? null : round(Math.max(0, d.recordedUsd - d.actualUsd)),
      clipUsd: d.clipUsd,
    })))

    const days: AccountDay[] = []
    for (let k = 0; k < raw.length; k++) {
      const { clipUsd: _clip, recordedUsd: _recorded, toBeBilledUsd: _toBeBilled, reach: _reach, ...d } = raw[k]!
      const { unrecordedUsd, overRecordedUsd, straddleUsd } = offset[k]!
      const before = kept.get(d.day)
      const alerted: { unrecordedUsd?: number; overRecordedUsd?: number; unmeasured?: boolean } = { ...(before?.alerted ?? {}) }
      // A difference past the tolerance is first only noted (the pass day it was seen); a later pass day
      // that still sees it alerts, and alerts again only when it grows past the tolerance.
      const since = (gap: number | null, seen: string | undefined): string | undefined => (gap !== null && gap > d.toleranceUsd ? (seen ?? passDay) : undefined)
      const unrecordedSince = since(unrecordedUsd, before?.unrecordedSince)
      const overRecordedSince = since(overRecordedUsd, before?.overRecordedSince)
      if (unrecordedUsd !== null && unrecordedSince !== undefined && unrecordedSince < passDay && (alerted.unrecordedUsd === undefined || unrecordedUsd > alerted.unrecordedUsd + d.toleranceUsd)) {
        const message = `On ${d.day} the route's account spent ${d.actualUsd!.toFixed(2)} USD, ${unrecordedUsd.toFixed(2)} USD more than everything recorded for that day across every environment (${d.ledgerUsd.toFixed(2)} USD of verified bills, ${routedImageWords(d)}, ${d.pendingUsd.toFixed(2)} USD of sends still to be billed${d.unpricedSends > 0 ? ` and ${d.unpricedSends} with no estimate` : ""}, ${d.unroutedUsd.toFixed(2)} USD on ${d.unroutedJobs} unrouted alternate-route job(s), ${otherSpendUsd.toFixed(2)} USD of known other spend${straddleUsd > 0 ? `, ${straddleUsd.toFixed(2)} USD offset by a neighbouring day` : ""}; tolerance ${d.toleranceUsd.toFixed(2)} USD), on two checks in a row. Paid tasks that nothing here recorded may exist: check the route's own task list for that day.`
        console.error(`[ALERT] video route: ${message}`)
        await alertKept({ key: `account-unrecorded:${d.day}`, message })
        alerted.unrecordedUsd = unrecordedUsd
      }
      if (overRecordedUsd !== null && overRecordedSince !== undefined && overRecordedSince < passDay && (alerted.overRecordedUsd === undefined || overRecordedUsd > alerted.overRecordedUsd + d.toleranceUsd)) {
        const message = `On ${d.day} everything recorded across every environment (${d.ledgerUsd.toFixed(2)} USD of verified bills, ${routedImageWords(d)} and ${d.unroutedUsd.toFixed(2)} USD on unrouted alternate-route jobs) comes to ${overRecordedUsd.toFixed(2)} USD more than the route's account reports it spent (${d.actualUsd!.toFixed(2)} USD${straddleUsd > 0 ? `; ${straddleUsd.toFixed(2)} USD offset by a neighbouring day` : ""}; tolerance ${d.toleranceUsd.toFixed(2)} USD), on two checks in a row. The recorded bills may be wrong.`
        console.error(`[ALERT] video route: ${message}`)
        await alertKept({ key: `account-over-recorded:${d.day}`, message })
        alerted.overRecordedUsd = overRecordedUsd
      }
      // A day that was asked for and stayed unread until the route no longer reports it (a day never asked for, before the first pass, is not).
      if (d.status === "unmeasured" && alerted.unmeasured !== true && before?.status === "pending") {
        const message = `The route's account spend for ${d.day} could not be read while the route still reported that day: the day is not compared with what was recorded (${d.ledgerUsd.toFixed(2)} USD of verified bills and ${routedImageWords(d)} across every environment).`
        console.error(`[ALERT] video route: ${message}`)
        await alertKept({ key: `account-unmeasured:${d.day}`, message })
        alerted.unmeasured = true
      }
      days.unshift({
        ...d, straddleUsd, unrecordedUsd, overRecordedUsd,
        ...(unrecordedSince ? { unrecordedSince } : {}), ...(overRecordedSince ? { overRecordedSince } : {}),
        ...(Object.keys(alerted).length > 0 ? { alerted } : {}), env, at,
      })
    }
    // The pass is done only once its own day's spend was read; otherwise its claim goes back and a later pass reads it again.
    const done = days[0]?.status === "measured"
    await updateSettingsRow(ACCOUNT_ROW_KEY, (rawRow) => {
      const row = accountRowOf(rawRow)
      const fresh = new Set(days.map((d) => d.day))
      const merged = [...days, ...accountDaysOf(rawRow).filter((d) => !fresh.has(d.day))].sort((a, b) => b.day.localeCompare(a.day)).slice(0, ACCOUNT_DAYS_KEPT)
      // Only this pass's own claim is marked done or given back (one taken over meanwhile is left to its taker).
      const mine = row.claim?.day === passDay && row.claim.env === env && row.claim.at === claimAt
      if (!mine) return { ...row, days: merged }
      if (done) return { ...row, claim: { ...row.claim!, done: true }, days: merged }
      const { claim: _released, ...rest } = row
      return { ...rest, days: merged }
    })
    claimed = null
    return days
  } catch (err) {
    const message = `The daily check of the route's account${claimed ? ` for ${claimed.passDay}` : ""} failed: ${err instanceof Error ? err.message : String(err)}. ${claimed ? "Its claim was given back: a later pass tries again." : ""}`.trim()
    console.error(`[ALERT] video route: ${message}`)
    if (claimed) {
      await alertKept({ key: `account-pass:${claimed.passDay}`, message })
      await releaseAccountPass(claimed.passDay, claimed.at)
    }
    return null
  }
}
