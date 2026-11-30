import { supabase } from "../../lib/supabase.js"
import type { Computed, CustomerHealth, Results } from "./compute.js"
import { FIRST_EXPERIMENT, type Arm, type ExperimentAnswer, type ExperimentSettings, type Member } from "./models/experiment.js"
import type { ActionKind } from "./models/next-action.js"
import { readAll } from "./paged-read.js"

/** Where the night's numbers are kept (migration 872), and what the screens read of them. */

const BATCH = 500
/** Ids of one read: they go in its address. */
const IDS_PER_READ = 100
/** Postgres: a row names something that is not there. */
const NOT_THERE = "23503"

async function must(what: string, query: PromiseLike<{ error: { message: string } | null }>): Promise<void> {
  const { error } = await query
  if (error) throw new Error(`[analytics] ${what}: ${error.message}`)
}

async function upsert(table: string, rows: readonly Readonly<Record<string, unknown>>[], onConflict: string): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    await must(`${table} could not be written`, supabase.from(table).upsert(rows.slice(i, i + BATCH), { onConflict }))
  }
}

type AccountRow = Readonly<Record<string, unknown>> & { readonly user_id: string }

async function stillThere(ids: readonly string[]): Promise<ReadonlySet<string>> {
  const out = new Set<string>()
  for (let i = 0; i < ids.length; i += IDS_PER_READ) {
    const { data, error } = await supabase.from("profiles").select("id").in("id", ids.slice(i, i + IDS_PER_READ))
    if (error) throw new Error(`[analytics] which accounts are still there could not be read: ${error.message}`)
    for (const row of (data ?? []) as { id: string }[]) out.add(row.id)
  }
  return out
}

/** Rows of accounts. One that was deleted since it was read is left out, and the others are written. */
async function upsertAccounts(table: string, rows: readonly AccountRow[], onConflict: string, ignoreDuplicates = false): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    const { error } = await supabase.from(table).upsert([...batch], { onConflict, ignoreDuplicates })
    if (!error) continue
    if (error.code !== NOT_THERE) throw new Error(`[analytics] ${table} could not be written: ${error.message}`)
    const there = await stillThere(batch.map((r) => r.user_id))
    const left = batch.filter((r) => there.has(r.user_id))
    if (left.length > 0) await must(`${table} could not be written`, supabase.from(table).upsert([...left], { onConflict, ignoreDuplicates }))
  }
}

const healthRow = (c: CustomerHealth, today: string, at: string) => ({
  user_id: c.userId,
  as_of: today,
  score: c.health.score,
  stage: c.health.stage,
  risk: c.health.risk,
  reasons: c.health.reasons,
  next_action: c.health.nextAction.kind,
  last_active_on: c.health.lastActiveOn,
  reached_aha: c.reachedAha,
  value_usd: c.valueUsd,
  net_usd: c.netUsd,
  source: c.source,
  computed_at: at,
})

/** Days worth keeping of an account: while it is here, and the day it left. */
const worthADay = (c: CustomerHealth): boolean => c.health.stage !== "left" || c.health.leftNow

export async function saveHealth(health: readonly CustomerHealth[], today: string, at: string): Promise<{ readonly saved: number; readonly days: number }> {
  await upsertAccounts("customer_health", health.map((c) => healthRow(c, today, at)), "user_id")
  // An account that is no longer a customer (it became the company's own) has no row of today.
  await must("old customer_health rows could not be removed", supabase.from("customer_health").delete().lt("as_of", today))
  const days = health.filter(worthADay)
  await upsertAccounts(
    "customer_health_days",
    days.map((c) => ({ user_id: c.userId, day: today, score: c.health.score, stage: c.health.stage, risk: c.health.risk, next_action: c.health.nextAction.kind })),
    "user_id,day",
  )
  return { saved: health.length, days: days.length }
}

export async function saveResults(results: Results, today: string, at: string): Promise<void> {
  await upsert("analytics_results", Object.entries(results).map(([name, data]) => ({ name, as_of: today, data, computed_at: at })), "name,as_of")
}

export async function saveMembers(members: readonly Member[], experiment: string): Promise<void> {
  // Who already entered keeps their half: entering is for good.
  await upsertAccounts(
    "experiment_members",
    members.map((m) => ({ experiment, user_id: m.userId, arm: m.arm, entered_on: m.enteredOn, action: m.action, reachable: m.reachable })),
    "experiment,user_id",
    true,
  )
}

export async function saveComputed(computed: Computed, today: string, experiment: string, now: number): Promise<{ readonly saved: number; readonly days: number }> {
  const at = new Date(now).toISOString()
  const done = await saveHealth(computed.health, today, at)
  await saveMembers(computed.entering, experiment)
  await saveResults(computed.results, today, at)
  return done
}

/** The newest numbers of a name; null when there are none yet. */
export async function readResult<N extends keyof Results>(name: N): Promise<{ readonly asOf: string; readonly computedAt: string; readonly data: Results[N] } | null> {
  const { data, error } = await supabase
    .from("analytics_results")
    .select("as_of, computed_at, data")
    .eq("name", name)
    .order("as_of", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`[analytics] ${name} could not be read: ${error.message}`)
  if (!data) return null
  const row = data as { as_of: string; computed_at: string; data: unknown }
  return { asOf: row.as_of, computedAt: row.computed_at, data: row.data as Results[N] }
}

const SETTINGS_KEY = "experiment"
const DAY = /^\d{4}-\d{2}-\d{2}$/
const dayOrNull = (value: unknown): string | null => (typeof value === "string" && DAY.test(value) ? value : null)

/** The experiment, and what the one before it said at its end. */
export interface KeptExperiment extends ExperimentSettings {
  readonly before: ExperimentAnswer | null
}

/** Written here only, by `saveExperiment`. */
const answerOrNull = (value: unknown): ExperimentAnswer | null =>
  typeof value === "object" && value !== null && "verdict" in value && "among" in value ? (value as ExperimentAnswer) : null

export async function readExperiment(): Promise<KeptExperiment> {
  const { data, error } = await supabase.from("analytics_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle()
  if (error) throw new Error(`[analytics] the experiment's settings could not be read: ${error.message}`)
  const value = (data as { value?: Record<string, unknown> } | null)?.value
  if (!value) return { ...FIRST_EXPERIMENT, before: null }
  const share = Number(value.controlShare)
  return {
    key: typeof value.key === "string" && /^[a-z0-9-]{1,40}$/.test(value.key) ? value.key : FIRST_EXPERIMENT.key,
    controlShare: share > 0 && share < 1 ? share : FIRST_EXPERIMENT.controlShare,
    startedOn: dayOrNull(value.startedOn),
    endedOn: dayOrNull(value.endedOn),
    before: answerOrNull(value.before),
  }
}

export async function saveExperiment(settings: KeptExperiment, updatedBy: string): Promise<void> {
  await must(
    "the experiment's settings could not be saved",
    supabase.from("analytics_settings").upsert({ key: SETTINGS_KEY, value: { ...settings }, updated_by: updatedBy, updated_at: new Date().toISOString() }, { onConflict: "key" }),
  )
}

export async function readMembers(experiment: string): Promise<readonly Member[]> {
  const rows = await readAll({ source: "experiment_members", select: "experiment,arm,entered_on,action,reachable,user_id", order: ["experiment", "user_id"], only: { column: "experiment", values: [experiment] } })
  return rows.map((r) => ({
    userId: String(r.user_id), arm: r.arm as Arm, enteredOn: String(r.entered_on), action: r.action as ActionKind, reachable: r.reachable === true,
  }))
}

/** Removes what is older than it is kept (migration 872). */
export async function forgetOld(today: string): Promise<Readonly<Record<string, number>>> {
  const { data, error } = await supabase.rpc("analytics_forget_old", { p_today: today })
  if (error) throw new Error(`[analytics] what is too old could not be removed: ${error.message}`)
  return (data ?? {}) as Record<string, number>
}
