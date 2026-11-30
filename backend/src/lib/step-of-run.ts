/**
 * Of which workflow's run a run is a step, said by the call that asks for it.
 *
 * What the engine runs over one of our own routes (a text, a component, a
 * scrape) gets a row that does not name the run it is part of: only rows the
 * engine inserts itself carry `workflow_execution_id`, which a run's cancel and
 * resume select by. Who counts runs has to know, since the inside of a component
 * is no result of anybody's and a step is nobody's asking, and the run names its
 * steps only once they end. So the engine names its run on every such call
 * (STEP_OF_RUN_HEADER), and the insert funnel keeps it as soon as the row is
 * there, before the request goes on.
 *
 * Kept beside the row (migration 870) and for the customer numbers alone: the
 * row is what it would have been, nothing else reads it, and a run goes on
 * without it.
 */
import type { FastifyRequest } from "fastify"
import { hasCredits } from "./config.js"
import { supabase } from "./supabase.js"

/** The header the engine names its run in, on a call to one of our own routes. */
export const STEP_OF_RUN_HEADER = "x-nodaro-step-of"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The run an internal request is a step of; undefined for any other caller or a malformed value. */
export function stepOfRun(req: Pick<FastifyRequest, "headers" | "authKind">): string | undefined {
  if (req.authKind !== "internal") return undefined
  const raw = req.headers?.[STEP_OF_RUN_HEADER]
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim()
  return value !== undefined && UUID.test(value) ? value : undefined
}

/** What could not be kept was said, once per problem: a process may run ahead of its migration. */
const said = new Set<string>()

function sayOnce(problem: string): void {
  if (said.has(problem)) return
  said.add(problem)
  console.warn(`[step-of-run] a run's step could not be kept as one: ${problem}`)
}

/** Keeps that rows that were just inserted for a request are steps of the run it names. Never fails the request. */
export async function keepStepsOfRun(req: Pick<FastifyRequest, "headers" | "authKind">, ids: readonly unknown[]): Promise<void> {
  const run = stepOfRun(req)
  const rows = ids.filter((id): id is string => typeof id === "string")
  if (run === undefined || rows.length === 0 || !hasCredits()) return
  try {
    const { error } = await supabase.rpc("analytics_place_run_steps", { p_runs: rows, p_execution: run })
    if (error) sayOnce(error.message)
  } catch (err) {
    sayOnce(err instanceof Error ? err.message : String(err))
  }
}
