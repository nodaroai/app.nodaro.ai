import { supabase } from "../../../lib/supabase.js"
import { jobTypesOfKind } from "../../../lib/job-media-kind.js"
import { isInternalAccount } from "../../lib/internal-accounts.js"
import { namesToCount } from "../known-names.js"
import { readAll } from "../paged-read.js"
import { dayNumber, dayOf, FIRST_DAY } from "./types.js"

export { FIRST_DAY } from "./types.js"

/**
 * Counts the days again (migration 871): the last four weeks every night, and
 * everything the first time. Four weeks, because a run's status and charge can
 * still change in them, and because what is deleted is kept as it was counted
 * for that long. The first time goes on where it stopped; and after nights that
 * did not count, from the days the first of them would have counted again, as
 * far back as what was deleted meanwhile is kept, and every day nobody counted.
 */

export const REFRESH_DAYS = 28
/**
 * What is deleted is kept for a run of the last 35 days (migration 870): an older
 * day that was counted was settled, and counted again without what was not kept
 * it would come out with more than there was. One that nobody counted is counted
 * from what is left of it.
 */
const KEPT_DAYS = 34
/** A week at a time, so no one statement runs long. */
const CHUNK_DAYS = 7

export type CountRange = (from: string, to: string) => Promise<number>

/** The company's own accounts, as ids. Their addresses are read to know them and are not kept. */
export async function readInternalAccounts(): Promise<readonly string[]> {
  const rows = await readAll({ source: "profiles", select: "id,role,email", order: ["id"] })
  return rows.filter((r) => isInternalAccount({ role: r.role, email: r.email })).map((r) => String(r.id))
}

async function count(name: string, args: Readonly<Record<string, unknown>>): Promise<number> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(`[analytics] ${name} failed: ${error.message}`)
  return Number(data ?? 0)
}

/**
 * The customer days of a range, of everyone or of one account. First the steps
 * of another run's inside that were not kept as they were made
 * (lib/step-of-run.ts) are found by the run that names them.
 */
export async function countCustomerDays(from: string, to: string, userId?: string): Promise<number> {
  const range = { p_from: from, p_to: to, ...(userId === undefined ? {} : { p_user: userId }) }
  await count("analytics_place_steps", range)
  return count("analytics_refresh_customer_days", {
    ...range, p_image_types: jobTypesOfKind("image"), p_video_types: jobTypesOfKind("video"), p_audio_types: jobTypesOfKind("audio"),
  })
}

/** The company's own accounts (lib/internal-accounts.ts): no customer's runs. And the names a run may be told by (known-names.ts). */
export const countModelDays = (internal: readonly string[], names: readonly string[]): CountRange => (from, to) =>
  count("analytics_refresh_model_days", { p_from: from, p_to: to, p_internal: [...internal], p_kinds: [...names], p_models: [...names] })

/**
 * The ranges to count, oldest first. `to` is not included, so tomorrow is:
 * today counts too. `since`: the day to count everything from, when it is
 * longer ago than four weeks; null = the last four weeks.
 */
export function refreshRanges(today: string, since: string | null): readonly { readonly from: string; readonly to: string }[] {
  const end = dayNumber(today) + 1
  const recent = end - REFRESH_DAYS
  // Where a first count stopped, its last days are counted again as any night's are.
  const start = since === null ? recent : Math.min(Math.max(dayNumber(since), dayNumber(FIRST_DAY)), recent)
  const out: { from: string; to: string }[] = []
  for (let from = start; from < end; from += CHUNK_DAYS) out.push({ from: dayOf(from), to: dayOf(Math.min(from + CHUNK_DAYS, end)) })
  return out
}

/**
 * The oldest day that was not settled when the days were counted last, and may
 * still be: what the night after would have counted again. Never after the day
 * they were counted on, of which only the night was.
 */
export function unsettledFrom(countedOn: string, today: string): string {
  const counted = dayNumber(countedOn)
  return dayOf(Math.max(counted + 2 - REFRESH_DAYS, Math.min(counted, dayNumber(today) - KEPT_DAYS)))
}

export interface RefreshResult {
  readonly customerDays: number
  readonly modelDays: number
}

export interface RefreshDeps {
  readonly customers?: CountRange
  readonly models?: CountRange
  /** The company's own accounts. */
  readonly internal?: () => Promise<readonly string[]>
  /** The names a run may be told by. */
  readonly names?: () => Promise<readonly string[]>
  /** Told after each range, with the day it was counted to. */
  readonly counted?: (to: string) => Promise<void>
}

export async function refreshDays(today: string, since: string | null, deps: RefreshDeps = {}): Promise<RefreshResult> {
  const customers = deps.customers ?? countCustomerDays
  const models = deps.models ?? countModelDays(await (deps.internal ?? readInternalAccounts)(), await (deps.names ?? namesToCount)())
  let customerDays = 0
  let modelDays = 0
  for (const { from, to } of refreshRanges(today, since)) {
    customerDays += await customers(from, to)
    modelDays += await models(from, to)
    await deps.counted?.(to)
  }
  return { customerDays, modelDays }
}
