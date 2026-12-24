import type { FastifyInstance, FastifyRequest } from "fastify"
import { castSwapEngineFrom, type CastSwapEngine } from "@nodaro/shared/models"
import { supabase } from "../../lib/supabase.js"
import { castSwapSpelling } from "../../lib/video-remake-paths.js"
import { loadedEngineDeliversResolution, loadedEngineDeliversTrendResolution } from "../../lib/video-remake-delivered-resolution.js"
import { invalidateBalanceCache } from "../billing/balance-cache.js"
import type { BillingContext } from "../../lib/billing-context.js"
import { readQuoteRecord } from "./motion-price-check/records.js"

/**
 * "First Remake on us" (migration 684): an account that never paid gets its
 * FIRST Video Remake run — a direct run or a trend run — even when the run's
 * quote is above its balance. The run reserves and charges as every run does;
 * the offer covers only what the balance could not, and the balance ends at 0.
 * The offer is that first run, needed or not: a first run its
 * credits pay for alone takes it too, with a cover of 0.
 *
 * The money moves in the database, atomically (684). The cover is NEVER in
 * the account's pools: it is held on the offer row, and only the covered run's
 * own holds (its job, its descendants, its LLM side holds) draw on it, after
 * the account's own credits (reserve_credits); what they leave unused goes back
 * to the cover. The offer ends by triggers on the run job's status and on
 * every settlement of the account's holds, with a sweep behind them
 * (`sweep_first_remake_offers`): the unspent cover is dropped. This module is
 * the request side:
 *
 *  1. `firstRemakeAdmit` — the run's balance check (`checkPayerCanAfford`,
 *     the Video Remake run route only) failed: the offer, when the account
 *     may take it and the run is one it covers, admits the run with a pending
 *     cover recorded on the request; a run it does not cover is refused with
 *     its own code.
 *  2. `pendingFirstRemakeCover` — the run's fee check (the credit guard)
 *     counts the pending cover: it has not landed yet (no job id).
 *  3. `takeFirstRemakeOffer` — the run's fee reservation, now that the job
 *     exists, for EVERY Video Remake run of a personal payer: the offer is
 *     taken by the account's first run, BEFORE the fee is reserved — with the
 *     pending cover, or with none (a cover of 0) when the balance paid.
 *
 * Only a personal payer: a workspace or a deployment pays for its members'
 * runs. Only a run admitted for its cover is refused when the offer cannot be
 * taken; any other run pays and runs as before.
 *
 * Three rules from migration 948 (decided 2026-12-13), each off until it lands:
 *
 *  - The offer covers a run only when its expected price is below the price
 *    ceiling the database answers with the offer's status
 *    (`first_remake_price_ceiling`). `firstRemakeRunCovered` is that rule, the
 *    one the estimate answers with and the run's fee reservation grants by.
 *  - An account that has not claimed its signup credits yet, and would get the
 *    offer once it does, reads `needs_claim`: shown on the balance, never taken.
 *  - A run that took the offer and FAILED costs the account nothing: the
 *    database gives back everything it charged, a limited number of times per
 *    account (948 `first_remake_return_failed_run`). Nothing here asks for it.
 *    Only a run expected under the price ceiling is given back (migration 949,
 *    decided 2026-12-13): the offer is also taken by a first run the account
 *    pays itself, at any price, and a failed one far above what the offer
 *    covers keeps what its finished steps cost. The database reads the run's
 *    expected price from the same record, by the same rule, as
 *    `expectedCreditsOfRecord` below (949 `first_remake_run_expected_credits`).
 */

/** The 402 code for a run the offer would have to cover but does not take. */
export const FIRST_REMAKE_OPTION_LOCKED = "first_remake_option_locked" as const

export const FIRST_REMAKE_OPTION_LOCKED_MESSAGE =
  "Your first Remake on us covers a 4-second preview with Nodaro Prism or Nodaro Wave at 480p, or Nodaro Pulse at 720p. Add credits to run this one."

/** The same refusal for a request whose `resolution` is the size delivered (lib/video-remake-delivered-resolution.ts). */
export const FIRST_REMAKE_OPTION_LOCKED_MESSAGE_DELIVERED =
  "Your first Remake on us covers a 4-second preview at 720p with Nodaro Prism, Nodaro Pulse or Nodaro Wave. Add credits to run this one."

/**
 * The refusal's sentence: the runs the offer covers, named by the engine's size or by the size delivered, and, once
 * the database has a price ceiling (948), the price they must be estimated under. Without one, the text of before.
 */
export function firstRemakeLockedMessage(delivered: boolean, priceCeiling: number | null): string {
  const base = delivered ? FIRST_REMAKE_OPTION_LOCKED_MESSAGE_DELIVERED : FIRST_REMAKE_OPTION_LOCKED_MESSAGE
  if (priceCeiling === null) return base
  const runs = base.replace(/\. Add credits to run this one\.$/, "")
  return `${runs}, estimated at under ${priceCeiling} credits. Add credits to run this one.`
}

/** One run the offer covers. */
export interface FirstRemakeAllowedRun {
  readonly engine: "nodaro-prism" | "nodaro-pulse" | "nodaro-wave"
  readonly resolution: "480p" | "720p"
  readonly preview: true
}

/** The runs the offer covers: a 4 s preview, on Prism or Wave at 480p or on Pulse at 720p, each by the size the ENGINE makes. */
export const FIRST_REMAKE_ALLOWED_RUNS: readonly FirstRemakeAllowedRun[] = [
  { engine: "nodaro-prism", resolution: "480p", preview: true },
  { engine: "nodaro-pulse", resolution: "720p", preview: true },
  { engine: "nodaro-wave", resolution: "480p", preview: true },
]

/** One covered run named by the size it is DELIVERED at (a request read the new way). */
export interface FirstRemakeAllowedDeliveredRun {
  readonly engine: "nodaro-prism" | "nodaro-pulse" | "nodaro-wave"
  readonly resolution: "480p" | "720p"
  readonly preview: true
}

/**
 * The same covered runs as `FIRST_REMAKE_ALLOWED_RUNS`, named by the size delivered: Nodaro Prism's 480p take
 * stepped up once is delivered at 720p, Nodaro Pulse's 720p is delivered as made, and Nodaro Wave's 480p take is
 * delivered as made or stepped up to 720p.
 */
export const FIRST_REMAKE_ALLOWED_DELIVERED_RUNS: readonly FirstRemakeAllowedDeliveredRun[] = [
  { engine: "nodaro-prism", resolution: "720p", preview: true },
  { engine: "nodaro-pulse", resolution: "720p", preview: true },
  { engine: "nodaro-wave", resolution: "480p", preview: true },
  { engine: "nodaro-wave", resolution: "720p", preview: true },
]

/**
 * The state of an account's offer (684 `first_remake_offer_state`; 948 adds `needs_claim`: every fact of
 * `available` but the signup credits, still to be claimed — it is never taken, like `not_eligible`).
 */
export type FirstRemakeOfferState = "available" | "in_use" | "needs_claim" | "used" | "not_eligible"

const OFFER_STATES: ReadonlySet<string> = new Set<FirstRemakeOfferState>(["available", "in_use", "needs_claim", "used", "not_eligible"])

/** What `GET /v1/user/credits` carries while an account may still take the offer (or will, once it claims its signup credits). */
export interface FirstRemakeOfferBalanceField {
  readonly status: "available" | "in_use" | "needs_claim"
  /** By the engine's size: what a request carrying `upscale` (or any request, on an engine before delivered sizes) names. */
  readonly allowed: readonly FirstRemakeAllowedRun[]
  /** By the size delivered: present only while the engine reads a request without `upscale` that way. */
  readonly allowedDelivered?: readonly FirstRemakeAllowedDeliveredRun[]
}

/** What a Video Remake estimate carries while an account may still take the offer. */
export interface FirstRemakeOfferEstimateField {
  /** Whether the offer covers this run: its options, and its expected price below the ceiling (`firstRemakeRunCovered`). */
  readonly allowed: boolean
  /** What the offer would cover of this quote: 0 when the balance pays it, or the options are not covered. */
  readonly coverCredits: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// ---------------------------------------------------------------------------
// The schema may not be there. Staging runs `dev`'s code against the database
// production shares, and migrations reach it only on a push to `main`: until
// 684 lands, none of its functions exist. Every call here goes through
// `offerRpc`, which reads a missing function or relation as "no offer" — no
// error answered, nothing logged past one line, normal billing unchanged —
// and stops asking for a while (a minute), so a request pays no extra round
// trip; it asks again after that, so the offer turns on by itself when 684
// lands.
// ---------------------------------------------------------------------------
const ABSENT_RECHECK_MS = 60_000
let absentUntil = 0
let absentLogged = false

/**
 * Whether a PostgREST / Postgres error says the function called (or its table)
 * is not there: PostgREST's own "not in the schema cache" (PGRST202 for a
 * function, PGRST205 for a table), or Postgres' undefined function / table
 * (42883 / 42P01) naming THIS function or the offer's table. Anything else —
 * a missing column, another function's error — is a real error.
 */
export function isAbsentSchemaError(error: unknown, rpcName: string): boolean {
  if (!isRecord(error)) return false
  const code = typeof error.code === "string" ? error.code : ""
  if (code === "PGRST202" || code === "PGRST205") return true
  if (code !== "42883" && code !== "42P01") return false
  const message = typeof error.message === "string" ? error.message : ""
  return message.includes(rpcName) || message.includes("first_remake_offers")
}

type OfferRpcResult = { data: unknown; error: { message?: string } | null; absent: boolean }

/** A call to one of 684's functions; `absent` when the schema is not there (no call is made while it is known absent). */
async function offerRpc(name: string, args?: Record<string, unknown>): Promise<OfferRpcResult> {
  if (Date.now() < absentUntil) return { data: null, error: null, absent: true }
  const { data, error } = args === undefined ? await supabase.rpc(name) : await supabase.rpc(name, args)
  if (error && isAbsentSchemaError(error, name)) {
    absentUntil = Date.now() + ABSENT_RECHECK_MS
    if (!absentLogged) {
      absentLogged = true
      console.info(`[first-remake] the offer's schema is not in this database yet (${name}); the offer is off until it is`)
    }
    return { data: null, error: null, absent: true }
  }
  if (!error) absentLogged = false
  else console.warn(`[first-remake] ${name} failed: ${(error as { message?: string }).message ?? "unknown error"}`)
  return { data, error: (error as { message?: string } | null) ?? null, absent: false }
}

/** Tests: forget what was learned about the schema. */
export function resetFirstRemakeSchemaCheck(): void {
  absentUntil = 0
  absentLogged = false
}

/**
 * Whether a Video Remake run body is one the offer covers, read as the engine
 * reads it: the engine in any vocabulary (`castSwapEngineFrom`; absent =
 * Nodaro Prism; a choice id names no engine, so a choice's run is never
 * covered), its resolution (absent = the engine's default: 480p on
 * Prism, 720p on Pulse; a draft is 480p, and the legacy `quality: "draft"`
 * means 480p draft; read by the size delivered, `readsDeliveredResolution`:
 * Prism's 720p, or its 480p where no step is offered), and a preview. On
 * Nodaro Prism read the new way, a run that asks for `quality: "full"` above
 * 480p is not covered (the covered run is the stepped-up one). Everything else
 * in the body is allowed. A trend run is judged the same way: its injected body
 * is the one the engine reads. Nodaro Wave is covered as Prism's stepped-up run
 * is; no per-run choice is ever covered (`COVERED_RUN_ON`).
 */
export function firstRemakeRunAllowed(body: unknown): boolean {
  if (!isRecord(body)) return false
  if (body.preview !== true) return false
  const engine = body.engine === undefined ? "seedance-2-5" : castSwapEngineFrom(body.engine)
  if (engine === undefined) return false
  return COVERED_RUN_ON[engine](body, body.resolution)
}

/**
 * Per engine, whether the offer covers a preview body on it (`resolution`: the
 * body's). A record over every engine, so a new engine states whether its run
 * is covered: none is until that is decided for it.
 */
const COVERED_RUN_ON: Readonly<Record<CastSwapEngine, (body: Record<string, unknown>, resolution: unknown) => boolean>> = {
  // Nodaro Prism.
  "seedance-2-5": (body, resolution) => {
    // Nodaro Prism's covered run is the 480p take (stepped up to 720p where the size is the one delivered): what
    // "economy" (and no `quality`) asks for. "full" above 480p has the engine make that size itself, a different and
    // dearer run: never covered, however the body is read here. (An engine that reads the body the new way although
    // this rule would not, a body with an `upscale` key the engine now ignores, would make it Full.) At 480p there is
    // no step, so "full" is the same run. An engine that does not take the choice is never sent it
    // (middleware/video-remake-quality.ts).
    if (body.quality === "full" && resolution !== "480p") return false
    // Read the new way, Nodaro Prism's covered run is asked by the size it delivers: 720p (its 480p take stepped up),
    // absent = 720p; 480p where the deployment offers no step (then the engine's own size). Never 1080p or 4K.
    if (readsDeliveredResolution(body)) return resolution === undefined || resolution === "480p" || resolution === "720p"
    return resolution === undefined || resolution === "480p"
  },
  // Nodaro Pulse: 720p (its default); it has no draft.
  "kling-4": (body, resolution) => {
    if (body.draft === true || body.quality === "draft") return false
    return resolution === undefined || resolution === "720p"
  },
  // Nodaro Wave: the 480p take, as Prism's (it has no draft): delivered as made, or stepped up to 720p. A Full 720p is
  // the engine's own dearer take, never covered. Its Prime choice names no engine here, so it is never covered either.
  happywan: (body, resolution) => {
    if (body.draft === true || body.quality === "draft") return false
    if (resolution === undefined || resolution === "480p") return true
    return resolution === "720p" && body.quality !== "full" && readsDeliveredResolution(body)
  },
}

/**
 * Whether the loaded engine reads this body's `resolution` as the size delivered, as the engine decides it: it
 * declares `castSwap.deliveredResolution`, and the body is no draft (`draft: true`, the legacy `quality: "draft"`),
 * carries no `upscale` key, and is a direct run (no `trendRun`) or a trend run that says so (`trendRun.delivered:
 * true`, ee/lib/trends/sizes.ts) on an engine that reads trend runs that way (`castSwap.trendDeliveredResolution`).
 *
 * A body that still sends `upscale` (no Nodaro client does) keeps being judged by the engine's size, whichever engine
 * is loaded: an engine from before stage 5 reads it so, and against one that drops the key the judgement errs only
 * toward not covering (a 720p preview it would make from 480p is judged a 720p take), never toward covering a larger
 * run than the offer pays for. It goes once no engine version in use reads `upscale`.
 */
export function readsDeliveredResolution(body: Record<string, unknown>): boolean {
  if (!loadedEngineDeliversResolution()) return false
  if (Object.hasOwn(body, "upscale") || body.draft === true || body.quality === "draft") return false
  if (body.trendRun === undefined) return true
  return isRecord(body.trendRun) && body.trendRun.delivered === true && loadedEngineDeliversTrendResolution()
}

/**
 * THE rule of what the offer covers, the one the estimate answers with and the run's fee reservation grants the
 * cover by: a run whose options are covered (`firstRemakeRunAllowed`) and whose expected price — the quote's
 * `expectedCredits`, the "about N" a client shows (`expectedCreditsOf`) — is below the database's price ceiling.
 * `priceCeiling` null (a database before 948): the options alone, as before.
 */
export function firstRemakeRunCovered(body: unknown, expectedCredits: number, priceCeiling: number | null): boolean {
  if (!firstRemakeRunAllowed(body)) return false
  return priceCeiling === null || expectedCredits < priceCeiling
}

/**
 * The price the ceiling is held to, from a Video Remake quote: its `expectedCredits`, else (a quote without one) its
 * `totalCredits` — the hold, never below what the run is expected to cost. Null when the quote has neither.
 */
export function expectedCreditsOf(quote: { readonly expectedCredits?: unknown; readonly totalCredits?: unknown }): number | null {
  for (const figure of [quote.expectedCredits, quote.totalCredits]) {
    if (typeof figure === "number" && Number.isFinite(figure) && figure >= 0) return figure
  }
  return null
}

/** Whether the request is a Video Remake RUN (either prefix), the one route the offer admits. */
export function isVideoRemakeRunRequest(req: FastifyRequest): boolean {
  if (req.method !== "POST") return false
  const route = req.routeOptions?.url ?? (req.url.split("?")[0] ?? "")
  return castSwapSpelling(route) === "/v1/cast-swap"
}

/** Whether the request is a Video Remake QUOTE (either prefix). */
export function isVideoRemakeEstimateRequest(req: FastifyRequest): boolean {
  if (req.method !== "POST") return false
  const route = req.routeOptions?.url ?? (req.url.split("?")[0] ?? "")
  return castSwapSpelling(route) === "/v1/cast-swap/estimate"
}

/** Whether `ctx` is a personal payer: the offer is never a workspace's or a deployment's. */
export function personalPayer(ctx: BillingContext | undefined): boolean {
  return ctx === undefined || ctx.payer === "user"
}

/** The account's offer as the database answers it (`first_remake_offer_status`). */
export interface FirstRemakeOfferStatus {
  readonly state: FirstRemakeOfferState
  /** The spendable balance (subscription + top-up credits). */
  readonly balance: number
  /** The price ceiling (948): the offer covers a run expected under it. Null before 948: no ceiling, as before. */
  readonly priceCeiling: number | null
}

/**
 * The account's offer, spendable balance and price ceiling, or null when it
 * cannot be read (a failed read offers nothing: the safe direction for credits).
 */
export async function firstRemakeOfferStatus(userId: string): Promise<FirstRemakeOfferStatus | null> {
  try {
    const { data, error, absent } = await offerRpc("first_remake_offer_status", { p_user_id: userId })
    if (absent || error || !isRecord(data)) return null
    const state = data.state
    const balance = data.balance
    if (typeof state !== "string" || !OFFER_STATES.has(state)) return null
    if (typeof balance !== "number" || !Number.isFinite(balance)) return null
    const ceiling = data.price_ceiling
    const priceCeiling = typeof ceiling === "number" && Number.isFinite(ceiling) && ceiling > 0 ? ceiling : null
    return { state: state as FirstRemakeOfferState, balance, priceCeiling }
  } catch {
    return null
  }
}

/**
 * The balance route's field: present only while the account may still take the offer, or will once it claims its
 * signup credits (`needs_claim`: a client may say so; the offer is not taken until then).
 */
export async function firstRemakeOfferForBalance(userId: string, ctx: BillingContext | undefined): Promise<FirstRemakeOfferBalanceField | null> {
  if (!personalPayer(ctx)) return null
  const status = await firstRemakeOfferStatus(userId)
  if (!status || (status.state !== "available" && status.state !== "in_use" && status.state !== "needs_claim")) return null
  return {
    status: status.state,
    allowed: FIRST_REMAKE_ALLOWED_RUNS,
    ...(loadedEngineDeliversResolution() ? { allowedDelivered: FIRST_REMAKE_ALLOWED_DELIVERED_RUNS } : {}),
  }
}

/** The cover a run's quote needs from a balance: never negative, 0 for an overdrawn balance (never covered). */
export function coverNeeded(quote: number, balance: number): number {
  if (balance < 0) return 0
  return Math.max(0, Math.ceil(quote) - balance)
}

// ---------------------------------------------------------------------------
// The pending cover, from the balance check to the job's fee reservation. The
// engine hands the SAME request to all three toolkit calls; a trend run's
// injected request likewise. Never on the wire: a caller cannot set it.
// ---------------------------------------------------------------------------
interface PendingCover {
  /** The run's whole quote, as its balance check asked it. */
  readonly quote: number
  readonly cover: number
  /** The balance the cover was sized from. */
  readonly balance: number
  /** The price ceiling read with the offer's status (null before 948): the take holds the run's expected price to it. */
  readonly priceCeiling: number | null
}
const pending = new WeakMap<FastifyRequest, PendingCover>()

/** The cover the request's run was admitted with, not yet granted; undefined when none. */
export function pendingFirstRemakeCover(req: FastifyRequest): PendingCover | undefined {
  return pending.get(req)
}

export type FirstRemakeAdmit =
  | { readonly kind: "cover"; readonly cover: number }
  | { readonly kind: "locked"; readonly statusCode: 402; readonly body: unknown }

/** The 402 a run the offer does not cover is refused with (`first_remake_option_locked`). */
function lockedRefusal(body: unknown, required: number, balance: number, priceCeiling: number | null) {
  return {
    statusCode: 402 as const,
    body: {
      error: {
        code: FIRST_REMAKE_OPTION_LOCKED,
        message: firstRemakeLockedMessage(isRecord(body) && readsDeliveredResolution(body), priceCeiling),
      },
      required,
      balance,
    },
  }
}

/**
 * The run's balance check failed (`credits` = the run's whole quote, as the
 * engine asks it: the holds plus what may run beside them). Null = the offer
 * changes nothing (the refusal of before is sent). A run whose options the
 * offer does not cover is refused here; its price is held to the ceiling at
 * the take (`takeFirstRemakeOffer`), where the run's expected price is known.
 */
export async function firstRemakeAdmit(
  req: FastifyRequest,
  ctx: BillingContext | undefined,
  credits: number,
): Promise<FirstRemakeAdmit | null> {
  const userId = req.userId
  if (!userId || !isVideoRemakeRunRequest(req) || !personalPayer(ctx)) return null
  const status = await firstRemakeOfferStatus(userId)
  if (!status || status.state !== "available") return null
  const cover = coverNeeded(credits, status.balance)
  if (cover <= 0) return null
  if (!firstRemakeRunAllowed(req.body)) {
    return { kind: "locked", ...lockedRefusal(req.body, Math.ceil(credits), status.balance, status.priceCeiling) }
  }
  pending.set(req, { quote: Math.ceil(credits), cover, balance: status.balance, priceCeiling: status.priceCeiling })
  return { kind: "cover", cover }
}

/** What the run's fee reservation does with the offer: go on, or refuse the run with this answer. */
export type FirstRemakeTake =
  | { readonly ok: true }
  | { readonly ok: false; readonly statusCode: 402; readonly body: unknown }

const TAKE_OK: FirstRemakeTake = { ok: true }

/** A run admitted for its cover that could not take the offer: refused as the balance check would have refused it. */
function insufficientRefusal(cover: PendingCover): FirstRemakeTake {
  return { ok: false, statusCode: 402, body: { error: { code: "insufficient_credits", message: "Insufficient credits" }, required: cover.quote } }
}

/**
 * The expected price a run's recorded quote states (`input_data.__castSwapQuote` as stored): `expectedCreditsOf` of
 * the record `readQuoteRecord` reads, null when it reads none (another version, no total of 0 or more, no record).
 *
 * The database reads the same record by this same rule when it decides a failed first run's return (migration 949
 * `first_remake_run_expected_credits`). A change here is a change there, in a new migration: the test of this
 * function and supabase/tests/first-remake-failed-run-return.behavior.sql (section J) hold the same records.
 */
export function expectedCreditsOfRecord(value: unknown): number | null {
  const record = readQuoteRecord(value)
  return record ? expectedCreditsOf(record) : null
}

/**
 * The run's expected price as its job recorded the quote it was admitted on (`input_data.__castSwapQuote`, the
 * same quote the estimate answers): `expectedCreditsOfRecord` of it. Null when the job has no readable record.
 */
async function recordedExpectedCredits(userId: string, jobId: string): Promise<number | null> {
  try {
    // trash-read: the reservation's own read of the run it is about to reserve, a job this request just inserted.
    const { data, error } = await supabase
      .from("jobs")
      .select("quote:input_data->__castSwapQuote")
      .eq("id", jobId)
      .eq("user_id", userId)
      .maybeSingle()
    if (error || !isRecord(data)) return null
    return expectedCreditsOfRecord(data.quote)
  } catch {
    return null
  }
}

/**
 * The account's first Video Remake run takes the offer (the cast-swap fee's
 * reservation of the run job `jobId`, before the fee is reserved): with the
 * request's pending cover, or with none (a cover of 0) for a run the balance
 * paid. Only the Video Remake run route, model `cast-swap`, a personal payer.
 *
 * A run admitted FOR its cover is refused (`ok: false`, the caller sends the
 * answer) when the offer does not cover it — its expected price, as its job
 * recorded the quote, at or above the price ceiling (`first_remake_option_locked`;
 * a job without a readable record is held to its whole quote, never less) —
 * or when it could not take the offer (it was taken meanwhile:
 * `insufficient_credits`). Any other failure is logged and the run goes on as
 * before. Idempotent per job.
 */
export async function takeFirstRemakeOffer(req: FastifyRequest, jobId: string, modelIdentifier: string): Promise<FirstRemakeTake> {
  const cover = pending.get(req)
  pending.delete(req)
  const userId = req.userId
  const notTaken = (): FirstRemakeTake => (cover === undefined ? TAKE_OK : insufficientRefusal(cover))
  if (!userId || modelIdentifier !== "cast-swap" || !isVideoRemakeRunRequest(req) || !personalPayer(req.billingContext)) return notTaken()
  if (cover && cover.priceCeiling !== null) {
    const expected = (await recordedExpectedCredits(userId, jobId)) ?? cover.quote
    if (!firstRemakeRunCovered(req.body, expected, cover.priceCeiling)) {
      return { ok: false, ...lockedRefusal(req.body, cover.quote, cover.balance, cover.priceCeiling) }
    }
  }
  try {
    const { error, absent } = await offerRpc("grant_first_remake_cover", {
      p_user_id: userId,
      p_job_id: jobId,
      p_quote: cover ? cover.quote : null,
    })
    if (absent) return notTaken()
    invalidateBalanceCache(userId)
    if (error) {
      console.warn(`[first-remake] the offer was not taken user=${userId} job=${jobId}: ${error.message}`)
      return notTaken()
    }
    return TAKE_OK
  } catch (err) {
    invalidateBalanceCache(userId)
    console.warn(`[first-remake] taking the offer failed user=${userId} job=${jobId}: ${(err as Error).message}`)
    return notTaken()
  }
}

/**
 * The run job is about to be deleted (a refused or failed reservation): take
 * back whatever cover it holds, now — a deleted job fires no status trigger.
 * Also undoes a grant that committed although its answer was lost. Never
 * throws; the sweep finalizes an offer whose job is gone in any case.
 */
export async function abandonFirstRemakeCover(userId: string, jobId: string): Promise<void> {
  try {
    const { error } = await offerRpc("finalize_first_remake_offer", { p_job_id: jobId, p_abandoned: true })
    if (error) console.warn(`[first-remake] abandon failed job=${jobId}: ${error.message}`)
  } catch (err) {
    console.warn(`[first-remake] abandon failed job=${jobId}: ${(err as Error).message}`)
  } finally {
    invalidateBalanceCache(userId)
  }
}

/**
 * The cover a request for `jobId` (a step of the account's covered run, or the
 * run's own job) may draw on now, for the API's credit pre-checks: 0 when the
 * job is no part of a running covered run, or the read fails (the reserve
 * stays the authority). Personal payers only.
 */
export async function firstRemakeCoverAvailable(userId: string | undefined, jobId: string | undefined, ctx: BillingContext | undefined): Promise<number> {
  if (!userId || !jobId || !personalPayer(ctx)) return 0
  try {
    const { data, error, absent } = await offerRpc("first_remake_cover_available", { p_user_id: userId, p_job_id: jobId })
    if (absent || error || typeof data !== "number" || !Number.isFinite(data)) return 0
    return Math.max(0, data)
  } catch {
    return 0
  }
}

/** One thing the sweep alerts on: a finalize that raised, or an offer in use for hours. */
export interface FirstRemakeAlert {
  readonly offer_id: string
  readonly user_id: string
  readonly job_id: string | null
  readonly status: string
  readonly reason: "finalize_error" | "in_use_too_long"
  readonly detail: string | null
}

/**
 * The backstop (the billing cron): finalizes every offer still in use, and
 * logs an [ALERT] for a finalize that raised and for an offer in use for more
 * than 6 hours (each once). Never throws; returns what it alerted on.
 */
export async function sweepFirstRemakeOffers(): Promise<FirstRemakeAlert[]> {
  try {
    const { data, error, absent } = await offerRpc("sweep_first_remake_offers")
    if (absent) return []
    if (error) {
      console.warn(`[first-remake] sweep failed: ${error.message}`)
      return []
    }
    const rows = (Array.isArray(data) ? data : []) as FirstRemakeAlert[]
    for (const row of rows) {
      invalidateBalanceCache(row.user_id)
      console.error(
        `[ALERT] [first-remake] offer ${row.offer_id} (${row.status}, job ${row.job_id ?? "deleted"}): ` +
          (row.reason === "finalize_error" ? `its end failed: ${row.detail ?? "unknown"}` : `in use for over 6 hours (${row.detail ?? ""})`),
      )
    }
    return rows
  } catch (err) {
    console.warn(`[first-remake] sweep failed: ${(err as Error).message}`)
    return []
  }
}

/** What the offer adds to a quote: the sum the run's admit checks (holds + privacy + the sheet retry). */
export function quoteCreditsOf(quote: Record<string, unknown>): number | null {
  const total = quote.totalCredits
  if (typeof total !== "number" || !Number.isFinite(total)) return null
  const extra = (key: string) => (typeof quote[key] === "number" && Number.isFinite(quote[key]) ? (quote[key] as number) : 0)
  return total + extra("privacyCredits") + extra("referencesRetryCredits")
}

/**
 * The estimate's field for `userId`, or null while the account may not take the offer. An account that has not
 * claimed its signup credits (`needs_claim`) gets none either: what the offer would cover depends on a claim that
 * may yet be withheld, and on the balance it would bring.
 */
export async function firstRemakeOfferForEstimate(
  userId: string,
  ctx: BillingContext | undefined,
  body: unknown,
  quote: Record<string, unknown>,
): Promise<FirstRemakeOfferEstimateField | null> {
  if (!personalPayer(ctx)) return null
  const credits = quoteCreditsOf(quote)
  const expected = expectedCreditsOf(quote)
  if (credits === null || expected === null) return null
  const status = await firstRemakeOfferStatus(userId)
  if (!status || status.state !== "available") return null
  const allowed = firstRemakeRunCovered(body, expected, status.priceCeiling)
  return { allowed, coverCredits: allowed ? coverNeeded(credits, status.balance) : 0 }
}

/**
 * The Video Remake quote (the engine's route, either prefix) carries
 * `firstRemakeOffer` while the account may take the offer: decorated on its
 * way out, so the engine is unchanged. The trend estimate, which asks this
 * route, relays it. Best effort: a failed read sends the quote as it was.
 */
export function registerFirstRemakeEstimateHook(app: FastifyInstance): void {
  app.addHook("preSerialization", async (req, reply, payload) => {
    if (!isVideoRemakeEstimateRequest(req) || reply.statusCode !== 200 || !req.userId) return payload
    if (!isRecord(payload) || typeof payload.totalCredits !== "number") return payload
    const field = await firstRemakeOfferForEstimate(req.userId, req.billingContext, req.body, payload)
    return field ? { ...payload, firstRemakeOffer: field } : payload
  })
}
