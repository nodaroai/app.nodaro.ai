import { supabase } from "../../lib/supabase.js"
import { underSalt } from "./day-key.js"
import type { StepRedis } from "./step-store.js"
import { randomBytes } from "node:crypto"

/**
 * How many different signed-out browsers came in a UTC week (from its Monday)
 * and in a UTC month (migration 910's `site_unique_counts`): the visitor-day
 * counts of the site steps count a person once per day, so someone who comes on
 * three days is three of them.
 *
 * Like the day key, nothing is read from the browser and nothing is stored on
 * it. A browser is a key made on the server: an HMAC, under a random salt made
 * for that period, of what every request already carries — its network (an
 * IPv4 address, or an IPv6 /64, since a phone or a home line changes its IPv6
 * address inside one), its User-Agent, its languages and the platform it names
 * by default. The salt lives in Redis until the period has ended and in nothing
 * else, so once it is gone no key can be made again or traced back; a browser's
 * key in one period says nothing of its key in the next. Postgres holds counts
 * only.
 *
 * Off unless the deployment's admin turned it on (`site_steps_unique_periods`,
 * ee/lib/site-step-config.ts): it keeps a visitor's key for up to a month, not
 * a day, which a deployment must choose.
 *
 * It over-counts a person who changes network (a phone between Wi-Fi and its
 * carrier) and under-counts people who share one network and one browser build.
 */

const DAY_MS = 86_400_000
/** A period's keys outlive it by this long, so its last request and its first still agree. */
const MARGIN_SECONDS = 86_400

export type UniquePeriod = "week" | "month"

export interface PeriodSpan {
  readonly period: UniquePeriod
  /** The period's first UTC day (YYYY-MM-DD): a Monday, or the first of a month. */
  readonly start: string
  /** The midnight (UTC, ms) the period ends at. */
  readonly endsAt: number
}

/** The UTC week and month a day (YYYY-MM-DD) is in. */
export function periodsOf(day: string): PeriodSpan[] {
  const at = Date.parse(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(at)) return []
  const d = new Date(at)
  // getUTCDay(): 0 is Sunday; a week starts on Monday.
  const monday = at - ((d.getUTCDay() + 6) % 7) * DAY_MS
  const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
  const nextMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  return [
    { period: "week", start: iso(monday), endsAt: monday + 7 * DAY_MS },
    { period: "month", start: iso(month), endsAt: nextMonth },
  ]
}

/** What a browser's requests carry by default, beside its network: read from the headers, never asked for. */
export interface VisitorHeaders {
  readonly userAgent?: string
  readonly acceptLanguage?: string
  readonly platform?: string
  readonly mobile?: string
}

/** The text a period key is made from. The network is the IPv4 address or the IPv6 /64, never the full IPv6 address. */
export function visitorTextOf(network: string, h: VisitorHeaders): string {
  return [network, h.userAgent ?? "", h.acceptLanguage ?? "", h.platform ?? "", h.mobile ?? ""].join("\n")
}

const ttlOf = (span: PeriodSpan, now: number) => Math.max(MARGIN_SECONDS, Math.ceil((span.endsAt - now) / 1000) + MARGIN_SECONDS)

/** The period's salt, made by its first request. Rejects when Redis fails: the caller then counts nothing. */
async function periodSaltOf(client: StepRedis, env: string, span: PeriodSpan, ttl: number): Promise<string> {
  const saltKey = `step:${env}:usalt:${span.period}:${span.start}`
  await client.set(saltKey, randomBytes(32).toString("base64"), "EX", ttl, "NX")
  const salt = await client.get(saltKey)
  if (!salt) throw new Error("the period salt could not be read back")
  return salt
}

/**
 * Counts a signed-out browser once in its week and once in its month. Returns
 * the failures (a count that could not be stored), never throws for one period
 * what it can still do for the other; a Redis failure rejects.
 */
export async function countUniqueVisitor(
  client: StepRedis,
  env: string,
  day: string,
  visitorText: string,
  now: number = Date.now(),
): Promise<string[]> {
  const failures: string[] = []
  for (const span of periodsOf(day)) {
    const ttl = ttlOf(span, now)
    const key = underSalt(await periodSaltOf(client, env, span, ttl), visitorText)
    const first = await client.set(`step:${env}:u:${span.period}:${span.start}:${key}`, "1", "EX", ttl, "NX")
    if (first !== "OK") continue
    const failure = await bumpSiteUnique(span, env, day)
    if (failure) failures.push(failure)
  }
  return failures
}

/** Adds one to a period's count (migration 910's `bump_site_unique`). Never throws: null means stored. */
async function bumpSiteUnique(span: PeriodSpan, env: string, day: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("bump_site_unique", { p_period: span.period, p_start_day: span.start, p_env: env, p_day: day })
    return error ? error.message : null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
