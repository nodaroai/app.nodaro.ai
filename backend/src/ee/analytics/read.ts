import { providerDetailsHidden } from "../../lib/provider-details.js"
import { supabase } from "../../lib/supabase.js"
import type { Results } from "./compute.js"
import type { Check } from "./checks/compare.js"
import type { HealthReason, Risk, Stage, Words } from "./models/health.js"
import { mainReason } from "./models/health.js"
import { ACTIONS, type ActionKind } from "./models/next-action.js"
import { safeSource } from "./plain-words.js"
import { readRuns, type RunRow } from "./run-log.js"
import { readResult } from "./store.js"

/**
 * What the admin screens and the admin's assistant read of the customer
 * numbers: one place, so both say the same.
 */

export interface HealthView {
  readonly userId: string
  /** The day the score is for. */
  readonly asOf: string
  readonly score: number
  readonly stage: Stage
  readonly risk: Risk | null
  readonly reasons: readonly HealthReason[]
  /** What worries most; null when nothing does. */
  readonly mainReason: HealthReason | null
  readonly nextAction: { readonly kind: ActionKind; readonly label: Words }
  readonly lastActiveOn: string | null
  readonly reachedAha: boolean | null
  readonly valueUsd: number | null
  /** What it paid, after fees and what was returned. */
  readonly netUsd: number | null
  readonly source: string | null
}

interface HealthRow {
  readonly user_id: string
  readonly as_of: string
  readonly score: number
  readonly stage: Stage
  readonly risk: Risk | null
  readonly reasons: readonly HealthReason[] | null
  readonly next_action: string
  readonly last_active_on: string | null
  readonly reached_aha: boolean | null
  readonly value_usd: number | string | null
  readonly net_usd: number | string | null
  readonly source: string | null
}

const HEALTH_COLUMNS = "user_id, as_of, score, stage, risk, reasons, next_action, last_active_on, reached_aha, value_usd, net_usd, source"

const numberOrNull = (value: number | string | null | undefined): number | null => (value === null || value === undefined ? null : Number(value))

export const isAction = (kind: string): kind is ActionKind => Object.hasOwn(ACTIONS, kind)

export function healthView(row: HealthRow): HealthView {
  const reasons = row.reasons ?? []
  const kind: ActionKind = isAction(row.next_action) ? row.next_action : "none"
  return {
    userId: row.user_id,
    asOf: row.as_of,
    score: row.score,
    stage: row.stage,
    risk: row.risk,
    reasons,
    mainReason: mainReason({ reasons }),
    nextAction: { kind, label: ACTIONS[kind].label },
    lastActiveOn: row.last_active_on,
    reachedAha: row.reached_aha,
    valueUsd: numberOrNull(row.value_usd),
    netUsd: numberOrNull(row.net_usd),
    source: row.source,
  }
}

export const MAX_HEALTH_IDS = 200

/** How up to 200 accounts are doing, as of the last run. An account without a row is left out. */
export async function readHealthOf(ids: readonly string[]): Promise<Readonly<Record<string, HealthView>>> {
  if (ids.length === 0) return {}
  const { data, error } = await supabase.from("customer_health").select(HEALTH_COLUMNS).in("user_id", ids.slice(0, MAX_HEALTH_IDS))
  if (error) throw new Error(`[analytics] health could not be read: ${error.message}`)
  return Object.fromEntries(((data ?? []) as unknown as HealthRow[]).map((r) => [r.user_id, healthView(r)]))
}

export interface AtRiskRow extends HealthView {
  readonly email: string | null
  readonly fullName: string | null
  readonly tier: string | null
  readonly createdAt: string
}

export interface AtRiskPage {
  readonly total: number
  readonly rows: readonly AtRiskRow[]
  /** The day the numbers were counted last; null before the first time. */
  readonly asOf: string | null
}

export interface AtRiskQuery {
  readonly risks: readonly Risk[]
  readonly search?: string
  /** Who signed up from this moment, and before this one. */
  readonly from?: string
  readonly to?: string
  /** Where they first came from. */
  readonly source?: string
  readonly page: number
  readonly pageSize: number
}

type AtRiskRpcRow = HealthRow & { readonly email: string | null; readonly full_name: string | null; readonly tier: string | null; readonly created_at: string }

/**
 * The customers at risk of leaving, the ones worth most first. Where provider
 * details are hidden (lib/provider-details.ts) a customer's worth is not served,
 * and the order and the pages would still tell it: there they are the ones who
 * paid most first (migration 947). Only then is the order asked for, so the
 * call is otherwise the one migration 873's function takes.
 */
export async function readAtRisk(query: AtRiskQuery): Promise<AtRiskPage> {
  const [{ data, error }, overview] = await Promise.all([
    supabase.rpc("analytics_at_risk", {
      p_risks: [...query.risks],
      p_search: query.search && query.search.length > 0 ? query.search : null,
      p_limit: query.pageSize,
      p_offset: query.page * query.pageSize,
      p_from: query.from ?? null,
      p_to: query.to ?? null,
      p_source: query.source === undefined ? null : safeSource(query.source),
      ...(providerDetailsHidden() ? { p_order: "net" } : {}),
    }),
    readResult("overview"),
  ])
  if (error) throw new Error(`[analytics] who is at risk could not be read: ${error.message}`)
  const answer = data as { total?: number; rows?: AtRiskRpcRow[] } | null
  return {
    asOf: overview?.asOf ?? null,
    total: Number(answer?.total ?? 0),
    rows: (answer?.rows ?? []).map((r) => ({ ...healthView(r), email: r.email, fullName: r.full_name, tier: r.tier, createdAt: r.created_at })),
  }
}

export interface HealthDay {
  readonly day: string
  readonly score: number
  readonly risk: Risk | null
  readonly stage: Stage
}

/** An account's scores since a day, oldest first. */
export async function readHealthDays(userId: string, since: string): Promise<readonly HealthDay[]> {
  const { data, error } = await supabase
    .from("customer_health_days")
    .select("day, score, risk, stage")
    .eq("user_id", userId)
    .gte("day", since)
    .order("day", { ascending: true })
    .limit(400)
  if (error) throw new Error(`[analytics] an account's scores could not be read: ${error.message}`)
  return (data ?? []) as unknown as readonly HealthDay[]
}

export interface ExperimentState {
  readonly experiment: string
  readonly arm: "message" | "control"
  readonly enteredOn: string
  readonly action: string
}

/** The experiments an account is in. */
export async function readExperimentsOf(userId: string): Promise<readonly ExperimentState[]> {
  const { data, error } = await supabase
    .from("experiment_members")
    .select("experiment, arm, entered_on, action")
    .eq("user_id", userId)
    .order("entered_on", { ascending: false })
    .limit(20)
  if (error) throw new Error(`[analytics] an account's experiments could not be read: ${error.message}`)
  return ((data ?? []) as { experiment: string; arm: "message" | "control"; entered_on: string; action: string }[]).map((r) => ({
    experiment: r.experiment, arm: r.arm, enteredOn: r.entered_on, action: r.action,
  }))
}

type ResultName = keyof Results

export type Numbers = { readonly [N in ResultName]: Results[N] | null } & {
  /** The day the numbers are for; null before the first run. */
  readonly asOf: string | null
  readonly computedAt: string | null
}

const RESULT_NAMES: readonly ResultName[] = ["overview", "aha", "sources", "retention", "revenue", "money", "costs", "risk", "experiment"]

/** The company's numbers as of the last run. */
export async function readNumbers(): Promise<Numbers> {
  const { data: newest, error } = await supabase.from("analytics_results").select("as_of").order("as_of", { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(`[analytics] the numbers could not be read: ${error.message}`)
  const asOf = (newest as { as_of: string } | null)?.as_of ?? null
  const empty = Object.fromEntries(RESULT_NAMES.map((name) => [name, null]))
  if (asOf === null) return { ...empty, asOf: null, computedAt: null } as Numbers
  const { data, error: failed } = await supabase.from("analytics_results").select("name, data, computed_at").eq("as_of", asOf)
  if (failed) throw new Error(`[analytics] the numbers could not be read: ${failed.message}`)
  const rows = (data ?? []) as { name: string; data: unknown; computed_at: string }[]
  return { ...empty, ...Object.fromEntries(rows.map((r) => [r.name, r.data])), asOf, computedAt: rows[0]?.computed_at ?? null } as Numbers
}

export interface CheckRow extends Check {
  readonly checkedAt: string
}

const MAX_CHECKS = 100

/** How the checks went, the newest first. */
export async function readChecks(): Promise<readonly CheckRow[]> {
  const { data, error } = await supabase
    .from("analytics_checks")
    .select("name, period, ok, ours, theirs, detail, checked_at")
    .order("checked_at", { ascending: false })
    .limit(MAX_CHECKS)
  if (error) throw new Error(`[analytics] the checks could not be read: ${error.message}`)
  return ((data ?? []) as unknown as (Check & { checked_at: string })[]).map(({ checked_at, ...check }) => ({
    ...check,
    ours: check.ours === null ? null : Number(check.ours),
    theirs: check.theirs === null ? null : Number(check.theirs),
    checkedAt: checked_at,
  }))
}

export const readNewestRuns = (): Promise<readonly RunRow[]> => readRuns(10)
