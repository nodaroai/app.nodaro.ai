/**
 * Which run to make now: today's interrupted one (its heartbeat stopped), else
 * a new one. `null` when a run is alive elsewhere or none is due.
 */
import { israelParts } from "../../notifications/israel-time.js"
import { RUN_RESUMES_MAX, closeRun, isStale, openRun, readOpenRun, releaseRun, resumeRun, type OpenRun } from "./open-run.js"
import { notifyFounder, runDue, type RunClaim } from "./run.js"
import { claimRunDay, readSettings } from "./store.js"

export const INTERRUPTED_STOP = "The server restarted during the run and it could not be finished; the remaining candidates wait for the next run."

export type NextRun = Pick<RunClaim, "run" | "resumed">
type Notify = (text: string) => Promise<void>

/** The run an admin asks for. */
export async function claimAskedRun(now: Date): Promise<NextRun | null> {
  const open = await readOpenRun()
  if (open && isStale(open, now) && open.day === israelParts(now).date) {
    const run = await resumeRun(open, now, 0)
    return run && { run, resumed: true }
  }
  return claimNewRun(now)
}

/** The run the minute tick makes. */
export async function claimDueRun(now: Date, notify: Notify = notifyFounder): Promise<NextRun | null> {
  const today = israelParts(now).date
  const open = await readOpenRun()
  if (open) {
    if (!isStale(open, now)) return null
    if (open.day === today && open.resumes < RUN_RESUMES_MAX) {
      const run = await resumeRun(open, now, open.resumes + 1)
      return run && { run, resumed: true }
    }
    await giveUp(open, notify)
    if (open.day === today) return null
  }
  if (!runDue(await readSettings(), now)) return null
  const next = await claimNewRun(now)
  if (!next) return null
  // The day is claimed too, once across processes: a day that had its run is
  // not started again every minute until midnight.
  if (await claimRunDay(today)) return next
  await releaseRun(next.run)
  return null
}

async function claimNewRun(now: Date): Promise<NextRun | null> {
  const today = israelParts(now).date
  const s = await readSettings()
  const run = await openRun(today, now, s.searchesDate === today ? s.searchesToday : 0)
  return run && { run, resumed: false }
}

/** Closes a run that is not continued any more: continued too often, or its day is over. */
async function giveUp(open: OpenRun, notify: Notify): Promise<void> {
  const settings = await readSettings()
  const searchesUsed = settings.searchesDate === open.day ? Math.max(0, settings.searchesToday - open.searchesBefore) : 0
  const closed = await closeRun(open, { at: open.startedAt, sourcesRead: 0, namesSeen: 0, searchesUsed, stoppedEarly: INTERRUPTED_STOP })
  if (closed && (settings.alerts.slackNewCandidate || settings.alerts.slackDailySummary)) {
    await notify(":warning: Trend Radar stopped early: the server restarted during the run and it could not be finished. The rest wait for the next run.").catch(() => undefined)
  }
}
