import cron from "node-cron"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { leased, type LeaseDeps } from "./lease.js"
import { runNightly, type NightlyStep, type RunReport } from "./nightly.js"
import { nightlySteps } from "./nightly-steps.js"
import { runLog } from "./run-log.js"
import { runsHere } from "./runs-here.js"
import { daysState } from "./sync-state.js"

/**
 * When the nightly run runs: once a night, on one process, and only where the
 * numbers are made (runs-here.ts; by hand neither anywhere else). A run that
 * died with its process is made again later the same night. An admin can start
 * one by hand.
 */

/** 02:30 UTC: before the cleanups of 03:00 and after the day is over. */
const SCHEDULE = "30 2 * * *"
/** Until the morning: a night whose run died is made then; one that was made is not made again. */
const CATCH_UP = "*/30 3-7 * * *"
/** Nobody makes the night again for this long. */
const NIGHT_MS = 20 * 3_600_000

const runningKey = (): string => `analytics:${getRuntimeEnv()}:running`
const nightKey = (now: number): string => `analytics:${getRuntimeEnv()}:night:${new Date(now).toISOString().slice(0, 10)}`

export type StartedBy = "schedule" | "admin"

export interface RunDeps extends LeaseDeps {
  readonly steps?: (startedBy: StartedBy) => readonly NightlyStep[]
  readonly run?: typeof runNightly
}

/** The run, unless one is running already or none may run here: null then. */
export async function runAnalytics(startedBy: StartedBy, deps: RunDeps = {}): Promise<RunReport | null> {
  if (!runsHere()) return null
  const steps = deps.steps ?? ((by) => nightlySteps(Date.now, by))
  const done = await leased(runningKey(), () => (deps.run ?? runNightly)(steps(startedBy), runLog(), startedBy), () => null, deps)
  return done?.value ?? null
}

/** Tonight's run, if it is this process's to make. One that did not start, since an admin's is running, is looked for again. */
export async function runTonight(now: number = Date.now(), deps: RunDeps = {}): Promise<RunReport | null> {
  if (!runsHere()) return null
  const done = await leased(nightKey(now), () => runAnalytics("schedule", deps), (report) => (report === null ? null : NIGHT_MS), { ...deps, taken: undefined })
  return done?.value ?? null
}

async function tick(): Promise<void> {
  try {
    const report = await runTonight()
    // How a run went is in its log; only one that did not go well is worth a line here.
    if (report && report.status !== "ok") console.warn(`[analytics] tonight's run is ${report.status}: ${report.steps.filter((s) => s.status === "failed").map((s) => `${s.step}: ${s.problem ?? ""}`).join("; ")}`)
  } catch (err) {
    console.error("[analytics] tonight's run failed:", err)
  }
}

/** Where days are counted, what is deleted before the first count is kept for it too. */
export async function beginCounting(begin: () => Promise<void> = daysState().begin): Promise<void> {
  if (!runsHere()) return
  try {
    await begin()
  } catch (err) {
    console.warn(`[analytics] ${err instanceof Error ? err.message : String(err)}`)
  }
}

export function startAnalyticsCron(): void {
  void beginCounting()
  for (const at of [SCHEDULE, CATCH_UP]) cron.schedule(at, tick, { timezone: "UTC" })
}
