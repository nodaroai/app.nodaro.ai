import cron from "node-cron"
import { getRuntimeEnv } from "../../../lib/runtime-env.js"
import { israelParts } from "../../notifications/israel-time.js"
import { loadFacts } from "../facts/load.js"
import { refreshDays, unsettledFrom } from "../facts/refresh.js"
import { leased, type LeaseDeps } from "../lease.js"
import type { AhaAction } from "../models/aha.js"
import { readAll } from "../paged-read.js"
import { runsHere } from "../runs-here.js"
import { readResult } from "../store.js"
import { pullPayments } from "../stripe/pull-payments.js"
import { paymentsOff } from "../stripe/source.js"
import { daysState, moneyReadAt } from "../sync-state.js"
import { readCreditUnitChange } from "../warehouse/source-reader.js"
import { buildWeek, linksCheck } from "./build.js"
import { readWeek } from "./facts.js"
import { postWeek } from "./post.js"
import { accountsThere, readSummary, saveWeek, type WeekSummary } from "./store.js"
import { lastWeek, weekBefore, weekOf, weekRange, type WeekRange } from "./week.js"
import { writeWeek } from "./write.js"

/**
 * The week's summary, made and posted: every Monday from eight in the morning
 * (Israel), on one process and only where the numbers are made. A Monday the
 * process was down at eight is caught up later the same day. An admin can make
 * the last whole week's, and again on the day after it ended; a week that has a
 * summary is not made again later, since how things stand then is not how they
 * stood. Making it again never posts it again.
 */

/** Every quarter of an hour of a Monday, Israel time; what is already done is not done again. */
const SCHEDULE = "*/15 8-20 * * 1"
const TIME_ZONE = "Asia/Jerusalem"
const FROM_HOUR = 8
/** A week is summed up the day after it ended. */
const LATE_MS = 24 * 3_600_000

/** Whether a week is being summed up long after it ended. */
export const isLate = (week: string, now: number): boolean => now - Date.parse(weekRange(week).to) > LATE_MS

const makingKey = (): string => `analytics:${getRuntimeEnv()}:weekly`

export interface FreeCredits {
  /** What each account was given when it signed up, in today's credits. */
  readonly amounts: ReadonlyMap<string, number>
  /** When each account's first free credits landed. */
  readonly firstAt: ReadonlyMap<string, string>
}

async function readFreeCredits(): Promise<FreeCredits> {
  const [rows, changedAt] = await Promise.all([
    readAll({ source: "credit_transactions", select: "user_id,amount,created_at", order: ["id"], only: { column: "source", values: ["signup_grant"] } }),
    readCreditUnitChange(),
  ])
  const amounts = new Map<string, number>()
  const firstAt = new Map<string, string>()
  for (const r of rows) {
    const at = String(r.created_at)
    const factor = changedAt !== null && at < changedAt ? 10 : 1
    const id = String(r.user_id)
    amounts.set(id, (amounts.get(id) ?? 0) + Number(r.amount ?? 0) * factor)
    const first = firstAt.get(id)
    if (first === undefined || Date.parse(at) < Date.parse(first)) firstAt.set(id, at)
  }
  return { amounts, firstAt }
}

async function knownAha(): Promise<AhaAction | null> {
  const aha = await readResult("aha")
  return aha?.data.moment ?? aha?.data.candidate ?? null
}

const NOT_COUNTED = "the days were not counted from the beginning yet"

/** Why a week cannot be told yet: half of its money, or of the days, would be told as all of it. */
export async function notReadyYet(range: WeekRange): Promise<string | null> {
  const moneyAt = await moneyReadAt()
  if (moneyAt === null && paymentsOff() === null) return "the payment account was not read whole yet"
  if (moneyAt !== null && moneyAt < Date.parse(range.to)) return "the payment account was not read since the week ended"
  return (await daysState().read()).full ? null : NOT_COUNTED
}

/** Why it cannot be made however the payments are read again for it; null where that is all there is to do. */
export async function cannotBeMade(range: WeekRange): Promise<string | null> {
  if (paymentsOff() !== null) return notReadyYet(range)
  return (await daysState().read()).full ? null : NOT_COUNTED
}

/** The payments once more, where the night could not read them: the week waits for them, and nothing else would read them that day. */
export async function readMoneyAgain(range: WeekRange): Promise<void> {
  if (paymentsOff() !== null) return
  const moneyAt = await moneyReadAt()
  if (moneyAt === null || moneyAt < Date.parse(range.to)) await pullPayments()
}

export interface MakeDeps {
  readonly notReady?: (range: WeekRange) => Promise<string | null>
  readonly readMoney?: (range: WeekRange) => Promise<void>
  readonly moneyAt?: () => Promise<number | null>
  readonly refresh?: typeof refreshDays
  /** The day the days were counted last. */
  readonly countedOn?: () => Promise<string | null>
  readonly facts?: typeof loadFacts
  readonly week?: typeof readWeek
  readonly aha?: () => Promise<AhaAction | null>
  readonly freeCredits?: () => Promise<FreeCredits>
  readonly write?: typeof writeWeek
  readonly save?: typeof saveWeek
  /** Which of some accounts are there now. */
  readonly there?: typeof accountsThere
}

export interface Made {
  readonly week: string
  readonly findings: number
  readonly people: number
  readonly writtenBy: string | null
}

const lastCounted = async (): Promise<string | null> => (await daysState().read()).countedOn

/** Makes the summary of a week that is over. */
export async function makeWeek(week: string, now: number = Date.now(), deps: MakeDeps = {}): Promise<Made> {
  const range = weekRange(week)
  const before = weekRange(weekBefore(week))
  if (Date.parse(range.to) > now) throw new Error("[weekly] the week is not over yet")
  const check = deps.notReady ?? notReadyYet
  if ((await check(range)) !== null) await (deps.readMoney ?? readMoneyAgain)(range)
  const notReady = await check(range)
  if (notReady !== null) throw new Error(`[weekly] ${notReady}`)
  const moneyAt = await (deps.moneyAt ?? moneyReadAt)()
  // Also the days of nights that were missed: a week may have none that was counted.
  const today = new Date(now).toISOString().slice(0, 10)
  const countedOn = await (deps.countedOn ?? lastCounted)()
  await (deps.refresh ?? refreshDays)(today, countedOn === null ? null : unsettledFrom(countedOn, today))
  const read = deps.week ?? readWeek
  const [facts, inWeek, inBefore, aha, freeCredits] = await Promise.all([
    (deps.facts ?? loadFacts)(now, { moneyAt }),
    read(range, new Date(now).toISOString()),
    // As long after its own end, so that who pays a day late is left out of both.
    read(before, new Date(Date.parse(before.to) + now - Date.parse(range.to)).toISOString()),
    (deps.aha ?? knownAha)(),
    (deps.freeCredits ?? readFreeCredits)(),
  ])
  const built = buildWeek({ facts, now: inWeek, before: inBefore, aha, freeCredits: freeCredits.amounts, creditsAt: freeCredits.firstAt, late: isLate(week, now) })
  const { numbers, findings } = built.data
  const written = await (deps.write ?? writeWeek)({ week, now: numbers.now, before: numbers.before, findings })
  const there = await (deps.there ?? accountsThere)(built.examples)
  const checks = [...built.data.checks, linksCheck(built.examples.length, built.examples.filter((id) => there.has(id)).length)]
  await (deps.save ?? saveWeek)({ data: { ...built.data, checks, refused: written.refused }, words: written.words, writtenBy: written.writtenBy, people: built.people })
  return { week, findings: findings.length, people: built.people.length, writtenBy: written.writtenBy }
}

export interface RunDeps extends MakeDeps, LeaseDeps {
  readonly summary?: (week: string) => Promise<WeekSummary | null>
  readonly post?: typeof postWeek
  readonly make?: typeof makeWeek
  /** One that is there is replaced. */
  readonly replace?: boolean
}

/** Makes the last whole week's summary, unless it is being made, or there is one that stays: it is not to be replaced, or it is late to. Null then. */
export async function makeLastWeek(now: number = Date.now(), deps: RunDeps = {}): Promise<Made | null> {
  const week = lastWeek(now)
  if (!runsHere()) return null
  const stays = async () => (deps.replace !== true || isLate(week, now)) && (await (deps.summary ?? readSummary)(week)) !== null
  const done = await leased<Made | null>(makingKey(), async () => ((await stays()) ? null : (deps.make ?? makeWeek)(week, now, deps)), () => null, deps)
  return done?.value ?? null
}

export type Ticked = "not-now" | "made" | "posted" | "nothing"

/** One look on a Monday: the summary is made if it is not there, and posted if it was not. */
export async function weeklyTick(now: number = Date.now(), deps: RunDeps = {}): Promise<Ticked> {
  if (!runsHere()) return "not-now"
  const { date, hour } = israelParts(new Date(now))
  if (weekOf(date) !== date || hour < FROM_HOUR) return "not-now"
  const week = lastWeek(now)
  const read = deps.summary ?? readSummary
  const there = await read(week)
  const made = there === null ? await makeLastWeek(now, deps) : null
  if (there === null && made === null) return "nothing"
  const summary = there ?? (await read(week))
  const posted = summary !== null && summary.postedAt === null && (await (deps.post ?? postWeek)(summary, now))
  return posted ? "posted" : made ? "made" : "nothing"
}

export function startWeeklyCron(): void {
  cron.schedule(SCHEDULE, async () => {
    try {
      await weeklyTick()
    } catch (err) {
      console.error("[weekly] the week's summary failed:", err)
    }
  }, { timezone: TIME_ZONE })
}
