import { supabase } from "../../lib/supabase.js"
import type { RunLog, RunStatus, StepReport } from "./nightly.js"

/** The nightly run's log (`analytics_runs`, migration 869), and what the admin reads of it. */

/** Only one runs at a time, and its place is kept for ten minutes (lease.ts): whatever is still "running" from before that died with its process. */
const STALE_MS = 15 * 60_000

async function must(what: string, query: PromiseLike<{ error: { message: string } | null }>): Promise<void> {
  const { error } = await query
  if (error) throw new Error(`[analytics] ${what}: ${error.message}`)
}

export function runLog(now: () => number = Date.now): RunLog {
  return {
    start: async (startedBy) => {
      await must(
        "runs that died could not be closed",
        supabase
          .from("analytics_runs")
          .update({ status: "failed", finished_at: new Date(now()).toISOString() })
          .eq("status", "running")
          .lt("started_at", new Date(now() - STALE_MS).toISOString()),
      )
      const { data, error } = await supabase.from("analytics_runs").insert({ started_by: startedBy }).select("id").single()
      if (error) throw new Error(`[analytics] the run could not be started: ${error.message}`)
      return String((data as { id: unknown }).id)
    },
    note: (id, steps) => must("the run's log could not be written", supabase.from("analytics_runs").update({ steps: [...steps] }).eq("id", id)),
    finish: (id, status, steps) =>
      must("the run could not be finished", supabase.from("analytics_runs").update({ status, steps: [...steps], finished_at: new Date(now()).toISOString() }).eq("id", id)),
  }
}

export interface RunRow {
  readonly id: string
  readonly started_by: "schedule" | "admin"
  readonly status: RunStatus | "running"
  readonly started_at: string
  readonly finished_at: string | null
  readonly steps: readonly StepReport[]
}

/** How a run went, step by step, without the words of what went wrong (they can be a database's own) or of what was counted. */
export function runWithoutWords(run: RunRow) {
  return { ...run, steps: run.steps.map(({ step, status, ms }) => ({ step, status, ms })) }
}

/** The newest runs, newest first. */
export async function readRuns(limit: number): Promise<readonly RunRow[]> {
  const { data, error } = await supabase
    .from("analytics_runs")
    .select("id, started_by, status, started_at, finished_at, steps")
    .order("started_at", { ascending: false })
    .limit(limit)
  if (error) throw new Error(`[analytics] the runs could not be read: ${error.message}`)
  return (data ?? []) as unknown as readonly RunRow[]
}
