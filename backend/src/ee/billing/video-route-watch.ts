/**
 * Watching the alternate route's money (Cloud only; docs/design/alternate-routes.md,
 * "Routing per model"). Alerts and reports only — nothing here changes a
 * price, a route or a charge, and nothing throws to its caller.
 *
 *  - BALANCES (hourly, once per environment): the route's prepaid account
 *    (`account()`) against the admin's `routeBalanceAlertUsd`, and the default
 *    provider's latest snapshotted balance against
 *    `defaultProviderBalanceAlertCredits`. Below its number, an `[ALERT]`, at
 *    most once per {@link BALANCE_ALERT_EVERY_MS} per account. Unset = none.
 *  - DAILY RECONCILIATION, in two parts:
 *    - this environment's own day (once per environment): the verified bills
 *      its ledger holds for a UTC day, each on the day the ROUTE billed it
 *      (lib/video-route-ledger.ts `routeBillingAtOf`; a bill that reached the
 *      ledger days later still counts on its own day) — the cost on runs that
 *      were charged, and, on a line of its own, the cost on sends that were
 *      not (known losses: a run that failed or was cancelled, a replaced send,
 *      a send given up on whose bill arrived) — beside what the route reports
 *      its account spent that whole UTC day (`spend()` counts whole UTC days).
 *      The account is shared by every environment on this database, so its
 *      spend is set against EVERY environment's bills and routed image jobs'
 *      cost for the day (video-route-account.ts `recordedUsdByEnv`; each
 *      environment's figure beside the sum), never against this one's alone,
 *      and the difference is context only. Unreported bills, unresolved sends
 *      and known losses are alerted from this environment's ledger.
 *    - the WHOLE account (once per account, ee/billing/video-route-account.ts):
 *      the account's spend against everything recorded for the day across
 *      every environment and the unrouted alternate-route jobs, alerting both
 *      ways (spend nothing recorded, and recorded bills above the spend).
 *    Nothing here raises a price: the per-job settlement does that from each
 *    run's own billed figure.
 */
import { recordVideoRouteAlert } from "./video-route-alerts.js"
import { RUNTIME_ENV_NAMEABLE, supabase } from "../../lib/supabase.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { getPluginServices } from "../../lib/private-plugins/services-registry.js"
import { unpaidChargesEnforced } from "../../lib/video-route-policy.js"
import { readSettingsRowValue, updateSettingsRow, videoRouteSpendDaysKey } from "../../lib/video-route-policy-store.js"
import { countHeldRouteSettles, countLateBills, countStuckDeferredRepayments, envWroteLedgerSince, readOtherEnvOpenSettles } from "../../lib/video-route-ledger.js"
import { fetchKieCreditReadingsSince } from "../routes/admin-kie-credits.js"
import {
  ACCOUNT_DAYS_TRAILING, MIDNIGHT_STRADDLE_ALLOWANCE_USD, ledgerTasksBilledBetween, reconcileRouteAccount, recordedUsdByEnv, roundUsd, routedImageFigures, routedImageJobsBetween,
  type BilledTask, type RoutedImageJob,
} from "./video-route-account.js"
export { MIDNIGHT_STRADDLE_ALLOWANCE_USD } from "./video-route-account.js"

/** One balance alert per account at most this often. */
export const BALANCE_ALERT_EVERY_MS = 6 * 3_600_000
/** Days of reconciliation kept per environment. */
export const SPEND_DAYS_KEPT = 30
/** The jobs read per page (every page is read: nothing is silently cut off). */
const PAGE = 1000

const lastBalanceAlert = new Map<string, number>()

function alertThrottled(key: string, now: number): boolean {
  const last = lastBalanceAlert.get(key)
  if (last !== undefined && now - last < BALANCE_ALERT_EVERY_MS) return true
  return false
}

export interface BalanceCheck {
  route: { availableUsd: number; heldUsd: number; observedAt: string } | null
  defaultProviderCredits: number | null
  /** False: this environment kept no reading in the last hours, so the figure is another environment's. Null with no figure. */
  defaultProviderSameEnvironment: boolean | null
  alerted: string[]
}

/** The note an alert or a screen adds to a figure read from another environment's readings. */
export const ANOTHER_ENVIRONMENTS_READING = "read from another environment's balance readings: this one has none yet"

/** Both balances as they stand (the route's live account, the default provider's latest snapshot, this environment's). Never throws. */
export async function readBalances(): Promise<Pick<BalanceCheck, "route" | "defaultProviderCredits" | "defaultProviderSameEnvironment">> {
  const service = getPluginServices().alternateRoutes
  const route = typeof service?.account === "function" ? await service.account().catch(() => null) : null
  const readings = await fetchKieCreditReadingsSince(3).catch(() => ({ rows: [], sameEnvironment: true }))
  const latest = readings.rows.at(-1)
  return { route, defaultProviderCredits: latest ? latest.credits : null, defaultProviderSameEnvironment: latest ? readings.sameEnvironment : null }
}

/** The hourly balance check. Never throws. */
export async function checkRouteBalances(now = Date.now()): Promise<BalanceCheck> {
  const out: BalanceCheck = { route: null, defaultProviderCredits: null, defaultProviderSameEnvironment: null, alerted: [] }
  try {
    const policy = (await getAppSettings()).video_route_policy
    Object.assign(out, await readBalances())
    const routeFloor = policy?.routeBalanceAlertUsd
    if (out.route && typeof routeFloor === "number" && out.route.availableUsd < routeFloor && !alertThrottled("route", now)) {
      console.error(`[ALERT] video route: the alternate route's account holds ${out.route.availableUsd.toFixed(2)} USD (below the ${routeFloor.toFixed(2)} USD set in Admin; ${out.route.heldUsd.toFixed(2)} USD held by running tasks).`)
      await recordVideoRouteAlert({ key: "balance:route", kind: "balance", message: `Alternate route balance ${out.route.availableUsd.toFixed(2)} USD is below the configured ${routeFloor.toFixed(2)} USD threshold.` })
      lastBalanceAlert.set("route", now)
      out.alerted.push("route")
    }
    const defaultFloor = policy?.defaultProviderBalanceAlertCredits
    if (out.defaultProviderCredits !== null && typeof defaultFloor === "number" && out.defaultProviderCredits < defaultFloor && !alertThrottled("default", now)) {
      const whose = out.defaultProviderSameEnvironment === false ? ` (${ANOTHER_ENVIRONMENTS_READING})` : ""
      console.error(`[ALERT] the default video provider's account holds ${out.defaultProviderCredits} of its credits (below the ${defaultFloor} set in Admin → Video route)${whose}.`)
      await recordVideoRouteAlert({ key: "balance:default", kind: "balance", message: `Default provider balance ${out.defaultProviderCredits} is below the configured ${defaultFloor} credit threshold${whose}.` })
      lastBalanceAlert.set("default", now)
      out.alerted.push("default")
    }
  } catch (err) {
    console.error(`[video-route] balance check failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  return out
}

export interface SpendDay {
  day: string
  /** Cost recorded in THIS environment on the routed jobs that completed that day. */
  recordedUsd: number
  /** Cost recorded in THIS environment on routed jobs that failed after the route billed them (refunded to the person): known losses. */
  lossesUsd: number
  /**
   * THIS environment's routed image jobs of that day the route billed (they
   * write no ledger; video-route-account.ts `routedImageFigures`): the billed
   * figures and how many had one, those with none at their quote and those
   * with no quote either, and those that did not complete (a known loss, within
   * the others). Absent on a day kept before they were counted.
   */
  imagesUsd?: number
  imagePendingUsd?: number
  imageUnpriced?: number
  imageLossUsd?: number
  imageLossJobs?: number
  imageJobs?: number
  /**
   * Everything every environment recorded that day: its verified bills
   * (charged runs and known losses alike) and its routed image jobs' cost
   * (`recordedUsdByEnv`, the account check's own rule), the figure the
   * account's spend is set against. Absent on a day kept before it was
   * recorded.
   */
  allEnvironmentsUsd?: number
  /** The same, per environment. Absent on a day kept before it was recorded. */
  byEnv?: Record<string, number>
  /** What the route reports it spent that whole UTC day. */
  actualUsd: number | null
  videoSeconds: number | null
  /**
   * What the shared account spent beyond everything every environment
   * recorded: actual − `allEnvironmentsUsd` (null with no route figure; the policy's known other
   * spend, `accountOtherSpendUsdPerDay`, is not taken off). Context only, never
   * alerted here (the account's own pass alerts, with the bills still to come,
   * the unrouted jobs and the known other spend counted too). A day kept before `allEnvironmentsUsd`
   * was recorded holds it against this environment's bills alone.
   */
  unexplainedUsd: number | null
  /** What every environment's bills come to beyond the shared account's spend (0 when none; null with no route figure). Context only: the account's own pass alerts it. */
  overRecordedUsd?: number | null
  jobs: number
  failedJobs: number
  at: string
}

/** The UTC day before `now`, as `YYYY-MM-DD`, and its bounds. */
export function previousUtcDay(now: Date): { day: string; start: Date; end: Date } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const start = new Date(end.getTime() - 86_400_000)
  return { day: start.toISOString().slice(0, 10), start, end }
}

/** Whether what is unexplained is past the threshold (and the midnight allowance). */
export function spendDrifted(recordedUsd: number, unexplainedUsd: number, percent: number): boolean {
  return unexplainedUsd > Math.max(recordedUsd * (percent / 100), MIDNIGHT_STRADDLE_ALLOWANCE_USD)
}

type OwnTask = { jobId: string; billedUsd: number | null; outcome: string | null; ownLoss: boolean; status: string | null; at: string }

/**
 * The task rows whose bill belongs to the day [start, end) on the route's
 * books (video-route-account.ts `ledgerTasksBilledBetween`: the route's own
 * completion time, else the time the task was first read done), of every
 * environment (`all`), and this environment's (`own`) with the status of the
 * job each belongs to. A job's own sends and a plugin run's segments (rows of
 * their parent) are each there: the ledger, not `jobs.provider_cost`.
 */
async function ledgerTasksBetween(start: Date, end: Date): Promise<{ own: OwnTask[]; all: BilledTask[] }> {
  const all = await ledgerTasksBilledBetween(start, end)
  const env = getRuntimeEnv()
  const tasks = all.filter((t) => t.env === env)
  const ids = [...new Set(tasks.map((t) => t.jobId))]
  const status = new Map<string, string>()
  for (let i = 0; i < ids.length; i += PAGE) {
    // trash-read: money that was spent, whatever became of the job since.
    const { data, error } = await supabase.from("jobs").select("id, status").in("id", ids.slice(i, i + PAGE))
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as Array<{ id: string; status: string }>) status.set(r.id, r.status)
  }
  const own = tasks.map((t) => ({ jobId: t.jobId, billedUsd: t.billedUsd, outcome: t.outcome, ownLoss: t.ownLoss, status: status.get(t.jobId) ?? null, at: t.at }))
  return { own, all }
}

/**
 * Reconciles this environment's days and keeps them: the UTC day before `now`,
 * and the {@link ACCOUNT_DAYS_TRAILING} days before it recomputed (a bill that
 * reached the ledger after its day was first reconciled counts on its own day,
 * the day the route billed it). The day before `now` is alerted on (unreported
 * bills, unresolved sends, known losses); an earlier day's figures are only
 * corrected (a late bill on it is alerted by its settlement's watch). The
 * account's figure for an earlier day is the one kept when it was read. Never
 * throws; null when there is no route service here or no routing was ever saved.
 */
export async function reconcileRouteSpend(now = new Date()): Promise<SpendDay | null> {
  try {
    const service = getPluginServices().alternateRoutes
    if (typeof service?.spend !== "function") return null
    const settings = await getAppSettings()
    if (!settings.video_route_policy) return null
    const { day, start, end } = previousUtcDay(now)
    const windowStart = new Date(end.getTime() - ACCOUNT_DAYS_TRAILING * 86_400_000)
    const [{ own: tasks, all: everyEnv }, images] = await Promise.all([ledgerTasksBetween(windowStart, end), routedImageJobsBetween(windowStart, end, now)])
    const env = getRuntimeEnv()
    const kept = new Map(spendDaysOf(await readSettingsRowValue(videoRouteSpendDaysKey()).catch(() => null)).map((d) => [d.day, d]))
    const at = new Date().toISOString()

    // The day before `now`: the route's own figures for the whole UTC day (since its start, less since its end).
    const [sinceStart, sinceEnd] = await Promise.all([service.spend(start.toISOString()), service.spend(end.toISOString())])
    const latest = { actualUsd: sinceStart && sinceEnd ? Math.max(0, sinceStart.actualUsd - sinceEnd.actualUsd) : null, videoSeconds: sinceStart?.videoSeconds != null && sinceEnd?.videoSeconds != null ? Math.max(0, sinceStart.videoSeconds - sinceEnd.videoSeconds) : null }

    const results: SpendDay[] = []
    for (let i = 0; i < ACCOUNT_DAYS_TRAILING; i++) {
      const dayStart = end.getTime() - (i + 1) * 86_400_000
      const thisDay = new Date(dayStart).toISOString().slice(0, 10)
      const inDay = (t: { at: string }): boolean => {
        const ms = Date.parse(t.at)
        return ms >= dayStart && ms < dayStart + 86_400_000
      }
      const figures = i === 0 ? latest : { actualUsd: kept.get(thisDay)?.actualUsd ?? null, videoSeconds: kept.get(thisDay)?.videoSeconds ?? null }
      const dayImages = images.filter(inDay)
      const summary = summarizeSpendDay(thisDay, tasks.filter(inDay), dayImages.filter((j) => j.env === env), recordedUsdByEnv(everyEnv.filter(inDay), dayImages), figures, at)
      results.push(summary.day)
      if (i > 0) continue
      if (summary.unresolved > 0) {
        const message = `${summary.unresolved} routed send(s) on ${day} started and could not be read to an end (${summary.unresolvedJobs.length} job(s): ${summary.unresolvedJobs.slice(0, 10).join(", ")}${summary.unresolvedJobs.length > 10 ? ", …" : ""}). They were not charged; the route may have billed them.`
        console.error(`[ALERT] video route: ${message}`)
        await recordVideoRouteAlert({ key: `unresolved-sends:${day}`, kind: "reconciliation", message })
      }
      if (summary.unreported > 0) await recordVideoRouteAlert({ key: `missing-receipts:${day}`, kind: "reconciliation", message: `${summary.unreported} routed tasks on ${day} reported no verified bill. Their settlement is pending.` })
      if (summary.day.lossesUsd > 0) {
        const message = `On ${day} the route billed ${summary.day.lossesUsd.toFixed(2)} USD for routed sends of ${summary.day.failedJobs} job(s) that were not charged (a run that failed or was cancelled, a send replaced after a step of ours failed, or a send given up on whose bill arrived): known losses.`
        await recordVideoRouteAlert({ key: `losses:${day}`, kind: "reconciliation", message })
        console.error(`[ALERT] video route: ${message}`)
      }
    }
    await keepSpendDays(results)
    return results[0] ?? null
  } catch (err) {
    console.error(`[video-route] the daily spend reconciliation failed: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * One day of this environment's ledger and routed images, summed (the day's
 * only), beside what every environment recorded for the day (`byEnv`,
 * `recordedUsdByEnv`): the shared account's spend is set against their sum.
 * Pure.
 */
function summarizeSpendDay(
  day: string,
  tasks: ReadonlyArray<OwnTask>,
  ownImages: ReadonlyArray<RoutedImageJob>,
  byEnv: Readonly<Record<string, number>>,
  figures: { actualUsd: number | null; videoSeconds: number | null },
  at: string,
): { day: SpendDay; unresolved: number; unresolvedJobs: string[]; unreported: number } {
  let recordedUsd = 0
  let lossesUsd = 0
  let unreported = 0
  let unresolved = 0
  const delivered = new Set<string>()
  const lost = new Set<string>()
  const unresolvedJobs = new Set<string>()
  for (const task of tasks) {
    // A send the route ended with no result was not billed: nothing to report.
    if (task.outcome === "failed" || task.outcome === "expired") continue
    // A send that started and could never be read to an end, with no bill: a possible charge nothing here accounts for.
    if (task.outcome === "unresolved" && task.billedUsd === null) {
      unresolved++
      unresolvedJobs.add(task.jobId)
      continue
    }
    if (task.billedUsd === null) {
      unreported++
      continue
    }
    // A task of a job that failed or was cancelled was refunded to its owner, a delivered send that
    // was replaced after a step of ours failed was never charged, and a send given up on whose bill
    // arrived is never charged: known losses.
    if (task.status === "failed" || task.status === "cancelled" || task.ownLoss || task.outcome === "unresolved") {
      lost.add(task.jobId)
      lossesUsd += task.billedUsd
    } else {
      delivered.add(task.jobId)
      recordedUsd += task.billedUsd
    }
  }
  // The account is shared by every environment on this database, so its spend is set against all of
  // their bills, never this one's alone. Both differences are context here (traffic that never reaches
  // a ledger is another reason): the account's own pass compares it with everything recorded and alerts.
  const { actualUsd, videoSeconds } = figures
  // This environment's routed images, summed the one way the account check sums every environment's.
  const img = routedImageFigures(ownImages)
  const allEnvironmentsUsd = roundUsd(Object.values(byEnv).reduce((sum, usd) => sum + usd, 0))
  const unexplainedUsd = actualUsd === null ? null : roundUsd(actualUsd - allEnvironmentsUsd)
  const overRecordedUsd = actualUsd === null ? null : roundUsd(Math.max(0, allEnvironmentsUsd - actualUsd))
  return {
    day: {
      day, recordedUsd, lossesUsd,
      imagesUsd: img.billedUsd, imageJobs: img.billedJobs, imagePendingUsd: img.pendingUsd, imageUnpriced: img.unpriced, imageLossUsd: img.lossUsd, imageLossJobs: img.lossJobs,
      allEnvironmentsUsd, byEnv: { ...byEnv },
      actualUsd, videoSeconds, unexplainedUsd, overRecordedUsd, jobs: delivered.size, failedJobs: lost.size, at,
    },
    unresolved, unresolvedJobs: [...unresolvedJobs], unreported,
  }
}

async function keepSpendDays(days: readonly SpendDay[]): Promise<void> {
  const fresh = new Set(days.map((d) => d.day))
  await updateSettingsRow(videoRouteSpendDaysKey(), (raw) => {
    const mine = (Array.isArray(raw) ? (raw as SpendDay[]) : []).filter((d) => !fresh.has(d.day))
    return [...days, ...mine].sort((a, b) => b.day.localeCompare(a.day)).slice(0, SPEND_DAYS_KEPT)
  })
}

/** This environment's kept reconciliation days, newest first (the row is this environment's own). */
export function spendDaysOf(raw: unknown): SpendDay[] {
  return Array.isArray(raw) ? (raw as SpendDay[]) : []
}

/** The "running" leases this process holds, so a shutdown can give them back (key → release). */
const heldRunningLeases = new Map<string, () => Promise<void>>()

/**
 * Runs `task` once per environment per period: every API instance's cron
 * fires, and the first to take the period's lease (Redis — one per
 * environment — keyed by the task and the period) runs it; the others skip.
 * A pass that outlasts its period must not overlap the next one: the pass
 * itself holds a second, "running" lease until it is done. A period that
 * finds it taken skips WITH a warning, and alerts once that pass has held it
 * for more than two periods (a pass that is stuck, or a process that died
 * holding it: its TTL frees it). A process shutting down gives its running
 * leases back ({@link releaseVideoRouteLeases}), so a deploy does not stall
 * the next pass for the lease's whole TTL. A Redis that cannot be reached
 * runs it here (the alerts are throttled and the day's write is idempotent).
 */
export async function runOncePerEnvironment(task: string, periodMs: number, fn: () => Promise<unknown>, now = Date.now()): Promise<boolean> {
  const periodStart = Math.floor(now / periodMs) * periodMs
  let release: (() => Promise<void>) | undefined
  const runningKey = `video-route:${getRuntimeEnv()}:${task}:running`
  try {
    const { acquireLease, releaseLease } = await import("../../lib/redis-lease.js")
    const { withRedisTimeout } = await import("../../lib/video-route-failures.js")
    const token = await withRedisTimeout(acquireLease(`video-route:${getRuntimeEnv()}:${task}:${periodStart}`, Math.min(periodMs, 24 * 3_600_000)))
    if (!token) return false
    const running = await withRedisTimeout(acquireLease(runningKey, RUNNING_LEASE_TTL_MS))
    if (!running) {
      await noteRunningLeaseHeld(task, runningKey, periodMs, now)
      return false
    }
    await keepRunningSince(runningKey, now)
    release = async () => {
      heldRunningLeases.delete(runningKey)
      try {
        await withRedisTimeout(releaseLease(runningKey, running))
      } catch {
        // Its TTL frees it.
      }
    }
    heldRunningLeases.set(runningKey, release)
  } catch (err) {
    console.warn(`[video-route] ${task}: the once-per-environment lease could not be taken; running here: ${err instanceof Error ? err.message : String(err)}`)
  }
  try {
    await fn()
  } finally {
    await release?.()
  }
  return true
}

/** When the pass holding a running lease took it (a key beside the lease, with the same TTL). Best effort. */
async function keepRunningSince(runningKey: string, now: number): Promise<void> {
  try {
    const { redis } = await import("../../lib/queue.js")
    const { LEASE_KEY_PREFIX } = await import("../../lib/redis-lease.js")
    const { withRedisTimeout } = await import("../../lib/video-route-failures.js")
    await withRedisTimeout(redis.set(`${LEASE_KEY_PREFIX}${runningKey}:since`, String(now), "PX", RUNNING_LEASE_TTL_MS))
  } catch {
    // Without it a skip still warns; only the "held too long" alert needs it.
  }
}

/** A period skipped because the previous pass still holds its running lease: a warning, and an alert once it has held it past two periods. */
async function noteRunningLeaseHeld(task: string, runningKey: string, periodMs: number, now: number): Promise<void> {
  let since: number | null = null
  try {
    const { redis } = await import("../../lib/queue.js")
    const { LEASE_KEY_PREFIX } = await import("../../lib/redis-lease.js")
    const { withRedisTimeout } = await import("../../lib/video-route-failures.js")
    const raw = await withRedisTimeout(redis.get(`${LEASE_KEY_PREFIX}${runningKey}:since`))
    since = raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : null
  } catch {
    since = null
  }
  const heldMs = since === null ? null : now - since
  console.warn(`[video-route] ${task}: this period's pass is skipped: the previous pass still holds its running lease${heldMs === null ? "" : ` (for ${Math.round(heldMs / 60_000)} min)`}.`)
  if (heldMs !== null && heldMs > 2 * periodMs) {
    const message = `The ${task} pass has been held by a pass that started ${Math.round(heldMs / 60_000)} minutes ago (more than two periods): its passes are being skipped until it ends or its lease expires.`
    console.error(`[ALERT] video route: ${message}`)
    await recordVideoRouteAlert({ key: `lease-held:${task}`, kind: "reconciliation", message }).catch(() => {})
  }
}

/**
 * Gives back every running lease this process holds (on shutdown: a pass cut
 * off by a deploy would otherwise hold the next passes off for the lease's
 * whole TTL). Bounded; never throws.
 */
export async function releaseVideoRouteLeases(timeoutMs = 2_000): Promise<void> {
  const releases = [...heldRunningLeases.values()]
  if (releases.length === 0) return
  await Promise.race([
    Promise.allSettled(releases.map((r) => r())),
    new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.()),
  ])
}

/** How long a pass may hold its "running" lease before a crashed one is taken to be gone. */
export const RUNNING_LEASE_TTL_MS = 2 * 3_600_000

/** The hourly balance check, once per environment. */
export function runBalanceCheckOnce(): Promise<boolean> {
  return runOncePerEnvironment("balances", 3_600_000, () => checkRouteBalances())
}

/**
 * The daily reminder of settlements still waiting for an admin's decision:
 * one alert a day while any is held, with how many and how long the oldest
 * has waited. Never throws.
 */
export async function remindHeldSettlements(now = new Date()): Promise<{ count: number; oldestAt: string | null } | null> {
  try {
    const held = await countHeldRouteSettles()
    if (held.count === 0) return held
    const days = held.oldestAt ? Math.floor((now.getTime() - Date.parse(held.oldestAt)) / 86_400_000) : 0
    const message = `${held.count} routed settlement(s) wait for a decision (a bill far above its quote, or a run the route never billed); the oldest has waited ${days} day(s). Decide them in Admin.`
    console.error(`[ALERT] video route: ${message}`)
    await recordVideoRouteAlert({ key: `holds-open:${now.toISOString().slice(0, 10)}`, kind: "anomaly", message })
    return held
  } catch (err) {
    console.error(`[video-route] the held-settlement reminder failed: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * The daily report of bills that arrived after their run was settled or
 * released (recorded, never charged), and of settlements left open under an
 * environment name no server answers to any more (a renamed environment: its
 * rows are never swept or listed by this one). Never throws.
 */
export async function reportLateBillsAndOrphans(now = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10)
  try {
    const late = await countLateBills(new Date(now.getTime() - 86_400_000).toISOString())
    if (late > 0) {
      const message = `${late} routed run(s) had a bill arrive after they were settled or released in the last day. Each is recorded on its settlement: what a charged run now costs above its charge as uncollected (a short balance's on its late-bill record, beside its unpaid charge), and the route's bills for sends that were not charged as the loss. Nothing more was charged.`
      console.error(`[ALERT] video route: ${message}`)
      await recordVideoRouteAlert({ key: `late-bills:${day}`, kind: "reconciliation", message })
    }
  } catch (err) {
    console.error(`[video-route] the late-bill report failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  try {
    // Unpaid charges are enforced by the database for the environment a request NAMES. A server
    // that cannot name its own (its header is not sent) enforces nothing while the setting says it does.
    const settings = await getAppSettings()
    if (unpaidChargesEnforced(settings.video_route_policy) && !RUNTIME_ENV_NAMEABLE) {
      const message = `Unpaid charges are set to be enforced, but this server cannot name its environment ("${getRuntimeEnv()}") to the database, so nothing is enforced or collected. Give the environment a plain name, or switch enforcement off.`
      console.error(`[ALERT] video route: ${message}`)
      await recordVideoRouteAlert({ key: `enforcement-without-env:${day}`, kind: "reconciliation", message })
    }
  } catch (err) {
    console.error(`[video-route] the enforcement check failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  try {
    const stuck = await countStuckDeferredRepayments()
    if (stuck > 0) {
      const message = `${stuck} repayment(s) of unpaid routed charges could not be applied after repeated tries and are no longer retried. Each is recorded with the reason of its last try; the charges they would have repaid are still owed.`
      console.error(`[ALERT] video route: ${message}`)
      await recordVideoRouteAlert({ key: `stuck-repayments:${day}`, kind: "reconciliation", message })
    }
  } catch (err) {
    console.error(`[video-route] the stuck-repayment report failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  try {
    const quietSince = new Date(now.getTime() - ORPHAN_ENV_QUIET_DAYS * 86_400_000).toISOString()
    for (const other of await readOtherEnvOpenSettles()) {
      // An environment that still writes its ledger is alive and sweeps its own rows.
      if (await envWroteLedgerSince(other.env, quietSince)) continue
      const message = `${other.open} routed settlement(s) wait to be settled under the environment name "${other.env}", which has written nothing for ${ORPHAN_ENV_QUIET_DAYS} days. If that environment was renamed, no server sweeps them: settle them by hand.`
      // One standing alert per such environment (the same entry, refreshed), not a new one every day.
      console.warn(`[video-route] ${message}`)
      await recordVideoRouteAlert({ key: `orphan-env:${other.env}`, kind: "reconciliation", message })
    }
  } catch (err) {
    console.error(`[video-route] the orphan-environment check failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** How long an environment may write nothing to the ledger before its open settlements are reported as orphaned. */
export const ORPHAN_ENV_QUIET_DAYS = 3

/** The daily reconciliation of this environment's days, the held-settlement reminder and the late-bill / orphan report, once per environment. */
export function runReconciliationOnce(): Promise<boolean> {
  return runOncePerEnvironment("reconcile", 86_400_000, async () => {
    await reconcileRouteSpend()
    await remindHeldSettlements()
    await reportLateBillsAndOrphans()
  })
}

/**
 * The account's daily check (video-route-account.ts), tried every hour by each
 * environment's servers once per environment: the first pass of a day that can
 * claims it for the whole account, and a pass that failed or could not read the
 * account's spend gives its claim back for a later hour.
 */
export function runAccountReconciliationOnce(): Promise<boolean> {
  return runOncePerEnvironment("account-reconcile", 3_600_000, () => reconcileRouteAccount())
}

/** Test seam. */
export function _resetBalanceAlertsForTests(): void {
  lastBalanceAlert.clear()
}
