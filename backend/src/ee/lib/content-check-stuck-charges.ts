/**
 * Admin → Content Check: the kept charges whose settle has not landed
 * (decided 2026-12-10). A result the content check blocked under `enforce`
 * keeps its charge (lib/content-check-charge.ts); when that charge's settle
 * does not land, the sweep keeps trying, and an admin may settle it now or
 * refund it.
 *
 * Content-free: a row names the check, the job, when the result was blocked,
 * the hold's size, how many times it was tried and the last reason it stayed
 * open (a fixed code). Never a prompt, a text or an address.
 *
 * Every action is recorded in `admin_actions` BEFORE it is taken; a record
 * that cannot be written stops the action (the route answers 503).
 */
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"

/** One open kept charge, as the admin page lists it. */
export interface StuckCharge {
  readonly checkId: string
  readonly jobId: string
  readonly blockedAt: string
  readonly ageMinutes: number
  /** The credits the kept hold holds, while it is reserved; null otherwise (the sweep records its outcome next). */
  readonly holdCredits: number | null
  readonly attempts: number
  /** Why it stayed open the last time it was tried: a fixed code, or null before its first retry. */
  readonly lastReason: "settle_not_landed" | "routed_pending" | "read_failed" | "refund_not_landed" | null
  readonly nextRetryAt: string | null
}

/**
 * This install's open kept charges, oldest first, each with the size of its
 * kept hold (the one hold its mark names, never the job's other logs). Empty
 * on a database without migration 940 yet.
 */
export async function listStuckCharges(limit: number, now = Date.now()): Promise<StuckCharge[]> {
  const [{ readOpenKeptCharges }, { readKeptHolds }] = await Promise.all([
    import("../../lib/content-check-charge.js"),
    import("../../lib/charged-block.js"),
  ])
  const open = await readOpenKeptCharges(limit, now)
  if (open.length === 0) return []
  const keptHolds = await readKeptHolds(open.map((o) => o.jobId))
  const holdIds = [...new Set(keptHolds.values())]
  const sizes = new Map<string, number>()
  if (holdIds.length > 0) {
    const { data, error } = await supabase.from("usage_logs").select("id, credits_used").in("id", holdIds).eq("status", "reserved")
    if (error) throw new Error(`the kept holds of the open kept charges could not be read: ${error.message}`)
    for (const log of (data ?? []) as Array<{ id?: unknown; credits_used?: unknown }>) {
      if (typeof log.id === "string" && typeof log.credits_used === "number") sizes.set(log.id, log.credits_used)
    }
  }
  return open.map((o) => {
    const hold = keptHolds.get(o.jobId)
    return {
      checkId: o.checkId,
      jobId: o.jobId,
      blockedAt: o.blockedAt,
      ageMinutes: Math.max(0, Math.floor((now - Date.parse(o.blockedAt)) / 60_000)),
      holdCredits: hold === undefined ? null : (sizes.get(hold) ?? null),
      attempts: o.attempts,
      lastReason: o.reason,
      nextRetryAt: o.retryAt,
    }
  })
}

/** A block an admin acts on: its job, and whether its charge is still open and past its grace. */
export interface StuckChargeRecord {
  readonly jobId: string
  /** The record's outcome: null while the charge is open. */
  readonly chargeKept: boolean | null
  /** Blocked less than the grace ago: its own settle may still land, so no admin action yet. */
  readonly inGrace: boolean
}

/** This install's enforce result block `checkId`, or null when there is no such block (or its job is gone). */
export async function readStuckCharge(checkId: string, now = Date.now()): Promise<StuckChargeRecord | null> {
  const table = supabase.from("content_checks" as "assets") as unknown as {
    select(columns: string): {
      eq(column: string, value: string): {
        eq(column: string, value: string): {
          eq(column: string, value: string): {
            eq(column: string, value: string): {
              eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: Record<string, unknown> | null; error: { message: string } | null }> }
            }
          }
        }
      }
    }
  }
  const { data, error } = await table
    .select("job_id, charge_kept, created_at")
    .eq("id", checkId)
    .eq("runtime_env", getRuntimeEnv())
    .eq("hook", "result")
    .eq("decision", "blocked")
    .eq("mode", "enforce")
    .maybeSingle()
  if (error) throw new Error(`the content check ${checkId} could not be read: ${error.message}`)
  if (typeof data?.job_id !== "string") return null
  const { KEPT_CHARGE_SWEEP_GRACE_MS } = await import("../../lib/content-check-charge.js")
  return {
    jobId: data.job_id,
    chargeKept: typeof data.charge_kept === "boolean" ? data.charge_kept : null,
    inGrace: typeof data.created_at === "string" && Date.parse(data.created_at) > now - KEPT_CHARGE_SWEEP_GRACE_MS,
  }
}

export type StuckChargeAction = "content_check_charge_settle" | "content_check_charge_refund"

/** The audit row of an admin's action on a kept charge, written before the action. Throws when it cannot be written. */
export async function recordStuckChargeAction(adminId: string, action: StuckChargeAction, jobId: string, checkId: string): Promise<void> {
  const { error } = await supabase.from("admin_actions").insert({
    admin_user_id: adminId,
    action,
    target_type: "job",
    target_id: jobId,
    payload: { checkId, env: getRuntimeEnv() },
  })
  if (error) throw new Error(`Could not write the audit row: ${error.message}`)
}

/**
 * What the action did, in a second audit row after it (audit rows are never
 * edited): `<action>_outcome`, naming the outcome. Best effort: the action
 * already happened, and its first row already names it (logged when not written).
 */
export async function recordStuckChargeOutcome(adminId: string, action: StuckChargeAction, jobId: string, checkId: string, outcome: string): Promise<void> {
  const { error } = await supabase.from("admin_actions").insert({
    admin_user_id: adminId,
    action: `${action}_outcome`,
    target_type: "job",
    target_id: jobId,
    payload: { checkId, env: getRuntimeEnv(), outcome },
  })
  if (error) console.warn(`[content-check] job ${jobId}: the outcome of an admin's ${action} (${outcome}) was not written to the audit log: ${error.message}`)
}
