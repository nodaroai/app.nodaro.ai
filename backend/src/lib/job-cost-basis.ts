// @reads-none holds an in-process readiness flag; its probe queries the database, never a repo file
/**
 * Where a job's recorded provider cost came from (`jobs.provider_cost_basis`,
 * migration 920), and whether this database has the column yet.
 *
 *  - `provider_bill`: the provider's own statement of the task's bill (its task
 *    record's figure);
 *  - `list_price`: the model's fixed list figure;
 *  - `formula`: computed by the code from the run's settings or measured seconds.
 *
 * Absent (null on the row): not stated. Recorded only: no charge reads it.
 *
 * Migrations reach the shared database only on the `main` deploy, so code on
 * staging (and the first minutes of a release) runs before the column exists.
 * A completion that named a missing column would fail outright, so the column
 * is written only once this process has seen it: a probe at most every
 * {@link COST_BASIS_REPROBE_MS}, started in the background by the first read;
 * present is final for the process. Under Vitest no probe starts by itself:
 * tests set the state with {@link setCostBasisColumnReadyForTesting}.
 */

import { isMissingColumnError } from "./postgrest-errors.js"

export const PROVIDER_COST_BASES = ["provider_bill", "list_price", "formula"] as const
export type ProviderCostBasis = (typeof PROVIDER_COST_BASES)[number]

export function isProviderCostBasis(value: unknown): value is ProviderCostBasis {
  return typeof value === "string" && (PROVIDER_COST_BASES as readonly string[]).includes(value)
}

/** How often a process that has not seen the column asks again. */
export const COST_BASIS_REPROBE_MS = 3 * 60 * 1000
const PROBE_TIMEOUT_MS = 10_000

let ready = false
let lastProbeStartedAt = Number.NEGATIVE_INFINITY
let inflight: Promise<boolean> | null = null

/** Has this process seen `jobs.provider_cost_basis`? Never blocks: a stale "no" starts a probe in the background. */
export function costBasisColumnReady(): boolean {
  if (ready) return true
  if (!process.env.VITEST && !inflight && Date.now() - lastProbeStartedAt >= COST_BASIS_REPROBE_MS) {
    void probeCostBasisColumnNow()
  }
  return false
}

/** Probe now (concurrent callers share one probe). Never throws: a failed probe answers false. */
export function probeCostBasisColumnNow(): Promise<boolean> {
  if (ready) return Promise.resolve(true)
  if (inflight) return inflight
  lastProbeStartedAt = Date.now()
  inflight = withTimeout(probe()).then((ok) => {
    if (ok) ready = true
    return ok
  }).finally(() => {
    inflight = null
  })
  return inflight
}

async function probe(): Promise<boolean> {
  try {
    const { supabase } = await import("./supabase.js")
    // trash-read: a schema probe — whether the column exists, no row's content is read or shown.
    const { error } = await supabase.from("jobs").select("provider_cost_basis").limit(1)
    if (!error) return true
    if (!isMissingColumnError(error)) console.warn(`[job-cost-basis] probing jobs.provider_cost_basis failed: ${error.message}`)
    return false
  } catch {
    return false
  }
}

function withTimeout(p: Promise<boolean>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS)
    ;(timer as { unref?: () => void }).unref?.()
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

/** Tests only: set whether the column is present (and forget any probe). */
export function setCostBasisColumnReadyForTesting(value: boolean): void {
  ready = value
  inflight = null
  lastProbeStartedAt = Number.NEGATIVE_INFINITY
}
