import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import { clientAddress, clientCountry, type AddressedRequest } from "../../lib/client-address.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { supabase } from "../../lib/supabase.js"
import { deviceCategoryOf } from "../billing/analytics/visit-ids.js"
import { countDayOf, countEnvOf } from "../lib/consent-count.js"
import { isInternalAccount } from "../lib/internal-accounts.js"
import { getSiteStepConfig, isSiteStepOffIn } from "../lib/site-step-config.js"
import { isLikelyBot } from "./bots.js"
import { bumpSiteStep } from "./bump.js"
import { dayKeyOf } from "./day-key.js"
import { isStagingPageOnProduction, siteOriginOf } from "./site.js"
import { stepRedis } from "./redis.js"
import { joinNoteOf, TTL_SECONDS, type JoinNote, type StepDims, type StepRedis } from "./step-store.js"

/**
 * The meeting at sign-up: the first signed-in request of a brand-new account
 * (made in the last 24 hours) adds one to the day's `signup` rows (audience
 * `in`), their reason saying what its browser did signed out that same day —
 * read from the join note under its day key (`joinNoteOf`). Counts only: the
 * account is never written next to the visitor's steps, and the key that says
 * an account was met (`step:<env>:joined:<id>`) expires after 48 hours. That
 * key is set for every signed-in account that makes a request, new or not, so
 * each active account's profile is read once per 48 hours. A request from a
 * staging page (`next.`) on production joins nothing.
 *
 * The rows, each on the request's site (from its `Origin`) and on every site:
 *  - `counted-visitor` (the browser was counted signed out today) or
 *    `not-counted`, and the same under reason `*`;
 *  - `after-blocked`, with the service a run was blocked on;
 *  - `after-signin-<reason>`, the reason a sign-in was offered.
 */

/** How long a process waits before asking Redis about the same account again. */
const THROTTLE_MS = 3_600_000
/** The most accounts the in-process throttle remembers; it starts over when full. */
const THROTTLE_MAX = 10_000
/** An account older than this is not new. */
const NEW_ACCOUNT_MS = 86_400_000

/** What the join reads of a request. */
export interface JoinRequest extends AddressedRequest {
  readonly authKind?: string
  readonly userId?: string
  readonly log: Pick<FastifyBaseLogger, "warn">
}

export interface JoinDeps {
  /** The accounts asked about lately, and when. */
  readonly throttle?: Map<string, number>
  readonly now?: () => Date
}

const sharedThrottle = new Map<string, number>()

/** True when this account was asked about within the hour; else notes it now. */
function throttled(throttle: Map<string, number>, userId: string, now: number): boolean {
  const last = throttle.get(userId)
  if (last !== undefined && now - last < THROTTLE_MS) return true
  if (throttle.size >= THROTTLE_MAX && last === undefined) throttle.clear()
  throttle.set(userId, now)
  return false
}

const header = (req: JoinRequest, name: string): string | undefined => {
  const v = req.headers[name]
  return typeof v === "string" && v !== "" ? v : undefined
}

/**
 * Joins a brand-new account to its browser's day, once. Called after every
 * answer, never awaited by it; never throws (a failure is logged once, with no
 * address in it).
 */
export async function maybeJoinNewAccount(req: JoinRequest, statusCode: number, deps: JoinDeps = {}): Promise<void> {
  if (req.authKind !== "jwt" || !req.userId || statusCode < 200 || statusCode >= 300) return
  try {
    await join(req, req.userId, deps)
  } catch (err) {
    req.log.warn({ err: err instanceof Error ? err.message : String(err) }, "[site-step] sign-up not joined")
  }
}

async function join(req: JoinRequest, userId: string, deps: JoinDeps): Promise<void> {
  const env = countEnvOf(getRuntimeEnv())
  if (!env) return
  // A staging page on production: counted nowhere, and the account is not
  // claimed, so its real first request on production still joins it.
  const origin = siteOriginOf(header(req, "origin"))
  if (isStagingPageOnProduction(env, origin)) return
  const userAgent = header(req, "user-agent")
  if (isLikelyBot(userAgent)) return
  const address = clientAddress(req)
  if (!address) return

  const now = (deps.now ?? (() => new Date()))()
  if (throttled(deps.throttle ?? sharedThrottle, userId, now.getTime())) return

  const client = await stepRedis()
  if (!client) return
  // Once per account: once its profile is read, it is never asked about again for 48 hours.
  const joinedKey = `step:${env}:joined:${userId}`
  if ((await client.set(joinedKey, "1", "EX", TTL_SECONDS, "NX")) !== "OK") return

  const profile = await profileOf(client, joinedKey, userId)
  const created = typeof profile.created_at === "string" ? Date.parse(profile.created_at) : Number.NaN
  if (!Number.isFinite(created) || now.getTime() - created > NEW_ACCOUNT_MS) return
  if (isInternalAccount(profile)) return

  const country = clientCountry(req)
  if (isSiteStepOffIn(await getSiteStepConfig(), country)) return

  const day = countDayOf(now)
  const key = await dayKeyOf(client, env, day, address, userAgent ?? "")
  const note = await joinNoteOf(client, env, day, key)

  const site = origin?.site ?? "*"
  const device = deviceCategoryOf(userAgent) ?? ""
  const failures: string[] = []
  for (const row of joinRows({ env, day, site, audience: "in", mark: "signup", service: "", reason: "" }, note)) {
    const failure = await bumpSiteStep(row, country ?? "??", device)
    if (failure) failures.push(failure)
  }
  if (failures.length > 0) throw new Error(`count not stored: ${failures[0]}`)
}

/**
 * The account's profile. When it cannot be read (an error, or no row yet),
 * the claim just set is handed back so a later request can try again: nothing
 * has been counted at this point. Never after a bump.
 */
async function profileOf(client: StepRedis, joinedKey: string, userId: string): Promise<Record<string, unknown>> {
  let failure: string
  try {
    const { data, error } = await supabase.from("profiles").select("created_at, role, email").eq("id", userId).maybeSingle()
    if (!error && data) return data as Record<string, unknown>
    failure = error ? `profile not read: ${error.message}` : "profile not found"
  } catch (err) {
    failure = `profile not read: ${err instanceof Error ? err.message : String(err)}`
  }
  try {
    await client.del(joinedKey)
  } catch {
    // The claim then simply expires: the account goes uncounted, as before.
  }
  throw new Error(failure)
}

/** The rows one sign-up adds to: each on its own site and on every site, none twice. */
export function joinRows(base: StepDims, note: JoinNote): StepDims[] {
  const own: StepDims[] = [
    { ...base, reason: note.visited ? "counted-visitor" : "not-counted" },
    { ...base, reason: "*" },
    ...(note.blocked ? [{ ...base, service: note.blocked, reason: "after-blocked" }] : []),
    ...(note.signin ? [{ ...base, reason: `after-signin-${note.signin}` }] : []),
  ]
  const seen = new Set<string>()
  const rows: StepDims[] = []
  // The visited row and its total first, on the site then on every site; then each "after" row the same way.
  const groups = [own.slice(0, 2), ...own.slice(2).map((r) => [r])]
  for (const group of groups) {
    for (const site of [base.site, "*"]) {
      for (const r of group) {
        const row = { ...r, site }
        const id = `${row.site}|${row.service}|${row.reason}`
        if (seen.has(id)) continue
        seen.add(id)
        rows.push(row)
      }
    }
  }
  return rows
}

/**
 * After every answer, in the background: the request's response is never held
 * by the join, which is started with `void` and settles on its own.
 */
export function registerNewAccountJoin(app: FastifyInstance, joinFn: typeof maybeJoinNewAccount = maybeJoinNewAccount): void {
  app.addHook("onResponse", async (req, reply) => {
    void joinFn(req, reply.statusCode)
  })
}
