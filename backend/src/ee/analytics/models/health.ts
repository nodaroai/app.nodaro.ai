import { dayNumber, daysBetween, isActive, isInUse, ranSomething, visitsKnownFrom, type CustomerDay, type OldDays } from "../facts/types.js"
import { ACTIONS, ACTION_ORDER, type ActionKind, type NextAction } from "./next-action.js"

/**
 * How one customer is doing: a score of 0 to 100, how likely they are to
 * leave, why, and the next thing to do about it. Pure and made of plain rules,
 * so the same facts always give the same score and every point says why, in
 * English and in Hebrew.
 *
 * The score starts at 50 and each rule adds or takes away. How often somebody
 * comes and how long ago they last did weigh most, because that is what went
 * with staying in what really happened; the rest says what is in their way.
 * Somebody LEFT when nothing was run and nothing visited for 30 days and no
 * plan is being paid. What a schedule, a webhook or a bot runs for an account is
 * no sign that somebody came, and an account it goes on for has not left.
 * Stretches of days that are compared or counted end on the day before: the day
 * itself has hardly begun when the nightly run looks. The same rules answer for
 * any past day from the days before it, which is how they are checked: people
 * marked at risk must really have left more often (models/risk-check.ts).
 *
 * Visits are kept only from a day on. What cannot be told without them is not
 * said: a stretch that began before it is compared by what was run, and says
 * so, and nobody is told to have come once when there may be more.
 */

/** Nothing for this long is having left. */
export const LEFT_AFTER_DAYS = 30
/** The first days of an account: too early to say how it is doing by what it did before. */
export const NEW_DAYS = 7

const BASE = 50
/** Below it the risk is high; below the second it is medium. */
export const HIGH_RISK_BELOW = 40
export const MEDIUM_RISK_BELOW = 60

export interface Words {
  readonly en: string
  readonly he: string
}

export interface PlanFacts {
  /** The plan is paid for now. */
  readonly paid: boolean
  /** The day it renews; null when it does not or it is not known. */
  readonly renewsOn: string | null
  /** The day its credits are given next: every month, of a yearly plan too. Null when the plan is ending. */
  readonly creditsRenewOn: string | null
  /** The day it is set to end. */
  readonly endsOn: string | null
  /** A payment failed and has not gone through since. */
  readonly paymentFailed: boolean
  /** The share of the plan's credits used in this period, 0 to 1. */
  readonly usedShare: number | null
}

export interface HealthInput {
  /** The day the score is for, `YYYY-MM-DD`. */
  readonly asOf: string
  readonly signedUpOn: string
  /** The account's days, oldest first. Days after `asOf` are not looked at. */
  readonly days: readonly CustomerDay[]
  /** The first whole day visits were kept on; null while there are none. Left out: they always were. */
  readonly visitsSince?: string | null
  readonly creditsLeft: number | null
  readonly plan: PlanFacts | null
  /** Whether it did the thing that goes with staying (models/aha.ts); null when that is not known yet. */
  readonly reachedAha: boolean | null
  /** What the days that are no longer kept came to; null or left out where all of them are. */
  readonly oldDays?: OldDays | null
}

export type Stage = "new" | "active" | "left"
export type Risk = "low" | "medium" | "high"

export interface HealthReason {
  readonly rule: string
  readonly points: number
  readonly text: Words
}

export interface Health {
  readonly score: number
  readonly stage: Stage
  /** Null for somebody who already left: there is nobody to lose. */
  readonly risk: Risk | null
  /** Every rule that said something, the one that counts most first. */
  readonly reasons: readonly HealthReason[]
  readonly nextAction: NextAction
  readonly lastActiveOn: string | null
  /** It is the day they left. */
  readonly leftNow: boolean
}

interface Hit {
  readonly rule: string
  readonly points: number
  readonly text: Words
  readonly action?: ActionKind
}

/** What the rules look at, worked out once. */
interface Facts {
  readonly input: HealthInput
  readonly lastActiveOn: string | null
  /** Days since somebody last came; null when nobody was seen to. */
  readonly quietDays: number | null
  /** Days since anything at all, also what ran by itself; null when there was nothing. */
  readonly idleDays: number | null
  /** What runs by itself went on after that, in the last seven days. */
  readonly runsAlone: boolean
  /** Visits were kept ever since: there was no other that nobody knows of. */
  readonly knownSinceLast: boolean
  readonly ageDays: number
  /** The seven days before, and today so far. */
  readonly week: readonly CustomerDay[]
  /** Of the same seven days: what was used of the account's own credits. */
  readonly creditsOfWeek: number
  /** An organization paid for some of what they ran in the last 30 days. */
  readonly organizationPays: boolean
  /** Days they are known to have come on, of the last 30. */
  readonly activeMonth: number
  /** Visits were kept all through them. */
  readonly monthKnown: boolean
  /** Of the last 14, and of the 14 before: days they came on where visits were kept all through both, else days they ran something. */
  readonly activeNow: number
  readonly activeBefore: number
  readonly fortnightsKnown: boolean
}

const WEEK = 7
const FORTNIGHT = 14
const MONTH = 30

const sum = (days: readonly CustomerDay[], of: (d: CustomerDay) => number): number => days.reduce((total, d) => total + of(d), 0)
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const heDays = (n: number): string => (n === 1 ? "יום אחד" : n === 2 ? "יומיים" : `${n} ימים`)

const lastOf = (days: readonly CustomerDay[], is: (d: CustomerDay) => boolean): string | null => [...days].reverse().find(is)?.day ?? null

function factsOf(input: HealthInput): Facts {
  const asOf = dayNumber(input.asOf)
  const signedUp = dayNumber(input.signedUpOn)
  const known = input.days.filter((d) => dayNumber(d.day) <= asOf)
  const last = lastOf(known, isActive)
  const lastUse = lastOf(known, isInUse)
  // From so many days before to so many days before, both included.
  const between = (from: number, to: number) => (d: CustomerDay) => dayNumber(d.day) >= asOf - from && dayNumber(d.day) <= asOf - to
  // Visits were kept from a day on, or from the day they signed up when that is later.
  const keptFrom = (day: number): boolean => visitsKnownFrom(Math.max(day, signedUp), input.visitsSince)
  const fortnightsKnown = keptFrom(asOf - 2 * FORTNIGHT)
  // A stretch that began before visits were kept is compared by what was run.
  const compared = known.filter(fortnightsKnown ? isActive : ranSomething)
  const month = known.filter(between(MONTH, 0))
  return {
    input,
    lastActiveOn: last,
    quietDays: last === null ? null : daysBetween(last, input.asOf),
    idleDays: lastUse === null ? null : daysBetween(lastUse, input.asOf),
    runsAlone: known.some((d) => d.runs > 0 && (last === null || d.day > last) && dayNumber(d.day) >= asOf - WEEK),
    knownSinceLast: keptFrom(last === null ? signedUp : dayNumber(last)),
    ageDays: Math.max(0, daysBetween(input.signedUpOn, input.asOf)),
    week: known.filter(between(WEEK, 0)),
    creditsOfWeek: sum(known.filter(between(WEEK, 1)), (d) => d.ownCreditsUsed),
    organizationPays: sum(month, (d) => d.creditsUsed) > sum(month, (d) => d.ownCreditsUsed),
    activeMonth: Math.min(MONTH, month.filter(isActive).length),
    monthKnown: keptFrom(asOf - MONTH),
    activeNow: compared.filter(between(FORTNIGHT, 1)).length,
    activeBefore: compared.filter(between(2 * FORTNIGHT, FORTNIGHT + 1)).length,
    fortnightsKnown,
  }
}

type Rule = (f: Facts) => Hit | null

function neverSeen({ input, idleDays, knownSinceLast, ageDays }: Facts): Hit {
  if (idleDays === null && (input.oldDays?.runs ?? 0) > 0) {
    return { rule: "recency", points: -25, text: { en: "Nothing run for over two years.", he: "אף הרצה כבר יותר משנתיים." }, action: "win-back" }
  }
  if (idleDays !== null) return { rule: "recency", points: 0, text: { en: "Only what runs by itself so far.", he: "עד עכשיו רק הרצות אוטומטיות." } }
  const text: Words = knownSinceLast ? { en: "Nothing done yet.", he: "עוד לא נעשה כלום בחשבון." } : { en: "Nothing run yet.", he: "עוד לא הייתה אף הרצה בחשבון." }
  // On the day they sign up they may still be on their way to it.
  return ageDays >= 1 ? { rule: "recency", points: -25, text, action: "help-first-result" } : { rule: "recency", points: -25, text }
}

function lastSeenWords(quietDays: number, knownSinceLast: boolean): Words {
  if (quietDays === 0) return { en: "Active today.", he: "פעילות היום." }
  const ago = plural(quietDays, "day")
  return knownSinceLast
    ? { en: `Last active ${ago} ago.`, he: `פעילות אחרונה לפני ${heDays(quietDays)}.` }
    : { en: `Last ran something ${ago} ago.`, he: `הרצה אחרונה לפני ${heDays(quietDays)}.` }
}

const recency: Rule = (f) => {
  const { quietDays, runsAlone, knownSinceLast } = f
  if (quietDays === null) return neverSeen(f)
  const text = lastSeenWords(quietDays, knownSinceLast)
  if (quietDays <= 2) return { rule: "recency", points: 15, text }
  if (quietDays <= 7) return { rule: "recency", points: 5, text }
  if (runsAlone) {
    return {
      rule: "recency", points: -5, action: "check-in",
      text: { en: `Last came ${plural(quietDays, "day")} ago; what runs by itself goes on.`, he: `כניסה אחרונה לפני ${heDays(quietDays)}; ההרצות האוטומטיות ממשיכות.` },
    }
  }
  if (quietDays <= 14) return { rule: "recency", points: -10, text }
  return { rule: "recency", points: -20, text, action: "win-back" }
}

function daysOfMonthWords(days: number, known: boolean): Words {
  if (days === 1) return { en: "Came on one day only in the last 30.", he: "הגעה ביום אחד בלבד מתוך 30 הימים האחרונים." }
  return known
    ? { en: `Came on ${days} different days of the last 30.`, he: `הגעה ב־${days} ימים שונים מתוך 30 הימים האחרונים.` }
    : { en: `Came on ${days} different days of the last 30, at least.`, he: `הגעה ב־${days} ימים שונים לפחות מתוך 30 הימים האחרונים.` }
}

const returning: Rule = ({ activeMonth, monthKnown, ageDays, quietDays }) => {
  if (quietDays === null || activeMonth === 0) return null
  const text = daysOfMonthWords(activeMonth, monthKnown)
  if (activeMonth >= 10) return { rule: "returning", points: 25, text }
  if (activeMonth >= 4) return { rule: "returning", points: 20, text }
  if (activeMonth >= 2) return { rule: "returning", points: 5, text }
  // In its first week an account has hardly had a second day to come on; and there may have been one nobody knows of.
  return ageDays < NEW_DAYS || !monthKnown ? null : { rule: "returning", points: -15, text }
}

const trend: Rule = ({ activeNow, activeBefore, ageDays, fortnightsKnown }) => {
  // An account younger than both fortnights has no fortnight before to compare with.
  if (ageDays < 2 * FORTNIGHT || (activeNow === 0 && activeBefore === 0)) return null
  const text: Words = {
    en: `${fortnightsKnown ? "Active" : "Ran something"} on ${plural(activeNow, "day")} of the last 14, ${activeBefore} of the 14 before.`,
    he: `${fortnightsKnown ? "פעילות" : "הרצות"} ב־${activeNow} מתוך 14 הימים האחרונים, לעומת ${activeBefore} ב־14 שלפניהם.`,
  }
  if (activeNow > activeBefore) return { rule: "trend", points: 5, text }
  if (activeNow === activeBefore) return null
  if (activeNow * 2 < activeBefore) return { rule: "trend", points: -15, text, action: "check-in" }
  return { rule: "trend", points: -5, text }
}

const results: Rule = ({ week }) => {
  const ok = sum(week, (d) => d.succeeded)
  const ended = ok + sum(week, (d) => d.failed)
  if (ok >= 10) return { rule: "results", points: 10, text: { en: `${ok} results came out well in the last 7 days.`, he: `${ok} תוצאות יצאו טוב ב־7 הימים האחרונים.` } }
  if (ok >= 1) return { rule: "results", points: 5, text: { en: `${plural(ok, "result")} came out well in the last 7 days.`, he: `${ok === 1 ? "תוצאה אחת יצאה" : `${ok} תוצאות יצאו`} טוב ב־7 הימים האחרונים.` } }
  if (ended === 0) return null
  return { rule: "results", points: -10, text: { en: `${plural(ended, "run")} in the last 7 days, none came out well.`, he: `${ended === 1 ? "הרצה אחת" : `${ended} הרצות`} ב־7 הימים האחרונים, ואף אחת לא יצאה טוב.` }, action: "review-failures" }
}

const STREAK_DAYS = 3

/** How many of the newest attempts failed in a row, over the last three days and today. */
export function failedStreak(days: readonly CustomerDay[], asOf: string): number {
  const recent = days.filter((d) => daysBetween(d.day, asOf) >= 0 && daysBetween(d.day, asOf) <= STREAK_DAYS && d.succeeded + d.failed > 0)
  let streak = 0
  for (const d of [...recent].reverse()) {
    streak += d.failedInARow
    if (d.succeeded > 0) break
  }
  return streak
}

const failures: Rule = ({ input, week }) => {
  const streak = failedStreak(input.days, input.asOf)
  if (streak >= 3) return { rule: "failures", points: -20, text: { en: `The last ${streak} attempts failed one after another.`, he: `${streak} הניסיונות האחרונים נכשלו זה אחר זה.` }, action: "review-failures" }
  const failed = sum(week, (d) => d.failed)
  const ended = failed + sum(week, (d) => d.succeeded)
  if (ended < 4 || failed * 2 < ended) return null
  return { rule: "failures", points: -10, text: { en: `${failed} of ${ended} runs failed in the last 7 days.`, he: `${failed} מתוך ${ended} הרצות נכשלו ב־7 הימים האחרונים.` }, action: "review-failures" }
}

const never: Rule = ({ input }) => {
  const asOf = dayNumber(input.asOf)
  const known = input.days.filter((d) => dayNumber(d.day) <= asOf)
  if (sum(known, (d) => d.runs) === 0 || known.some((d) => d.succeeded > 0) || (input.oldDays?.succeeded ?? 0) > 0) return null
  return { rule: "never", points: -10, text: { en: "Ran things, but nothing has come out yet.", he: "נעשו הרצות, אבל עוד לא יצאה תוצאה אחת." }, action: "help-first-result" }
}

const LONG_WAIT_MS = 10 * 60_000
const SLOW_WAIT_MS = 3 * 60_000

const waiting: Rule = ({ week }) => {
  const runs = sum(week, (d) => d.waitedRuns)
  if (runs < 3) return null
  const average = sum(week, (d) => d.waitMs) / runs
  if (average < SLOW_WAIT_MS) return null
  const minutes = Math.round(average / 60_000)
  return { rule: "waiting", points: average >= LONG_WAIT_MS ? -10 : -5, text: { en: `Waited ${plural(minutes, "minute")} on average for a run to start.`, he: `המתנה ממוצעת של ${minutes} דקות עד שהרצה מתחילה.` } }
}

const credits: Rule = ({ input, creditsOfWeek, organizationPays, quietDays }) => {
  const left = input.creditsLeft
  // What an organization pays for does not stop when their own are gone.
  if (left === null || quietDays === null || (left <= 0 && organizationPays)) return null
  if (left <= 0) return { rule: "credits", points: -10, text: { en: "No credits left.", he: "לא נשארו קרדיטים." }, action: "offer-credits" }
  const perDay = creditsOfWeek / WEEK
  const daysLeft = perDay > 0 ? left / perDay : null
  if (daysLeft === null || daysLeft > 3) return null
  const whole = Math.max(1, Math.round(daysLeft))
  return { rule: "credits", points: 0, text: { en: `Credits for about ${plural(whole, "more day")} at this pace.`, he: `בקצב הזה הקרדיטים יספיקו לעוד ${heDays(whole)} בערך.` }, action: "offer-credits" }
}

const paying: Rule = ({ input: { plan } }) => (plan?.paid ? { rule: "paying", points: 10, text: { en: "Pays for a plan.", he: "יש מנוי בתשלום." } } : null)

const payment: Rule = ({ input: { plan } }) =>
  plan?.paymentFailed ? { rule: "payment", points: -25, text: { en: "A payment failed and has not gone through since.", he: "תשלום נכשל ועוד לא עבר." }, action: "fix-payment" } : null

const ending: Rule = ({ input }) => {
  const endsOn = input.plan?.endsOn
  if (!endsOn) return null
  const days = daysBetween(input.asOf, endsOn)
  if (days < 0) return null
  return { rule: "ending", points: -30, text: { en: `The plan is set to end in ${plural(days, "day")}.`, he: days === 0 ? "המנוי מסתיים היום." : `המנוי מוגדר להסתיים בעוד ${heDays(days)}.` }, action: "save-cancel" }
}

const planUse: Rule = ({ input }) => {
  const { plan } = input
  if (!plan?.paid || plan.usedShare === null || plan.creditsRenewOn === null) return null
  const days = daysBetween(input.asOf, plan.creditsRenewOn)
  if (days < 0) return null
  const percent = Math.round(plan.usedShare * 100)
  const text: Words = { en: `Used ${percent}% of the plan's credits, ${plural(days, "day")} before they renew.`, he: `נוצלו ${percent}% מהקרדיטים של המנוי, ${heDays(days)} לפני שהם מתחדשים.` }
  if (plan.usedShare < 0.2 && days <= 7) return { rule: "plan-use", points: -10, text, action: "nudge-usage" }
  if (plan.usedShare >= 0.8 && days > 7) return { rule: "plan-use", points: 5, text, action: "offer-upgrade" }
  return null
}

const aha: Rule = ({ input, ageDays }) => {
  if (input.reachedAha === null) return null
  if (input.reachedAha) return { rule: "aha", points: 10, text: { en: "Reached the step that goes with staying.", he: "הגעה לצעד שמי שנשארים עושים." } }
  if (ageDays < NEW_DAYS) return { rule: "aha", points: 0, text: { en: "Has not reached the step that goes with staying, yet.", he: "עוד לא הייתה הגעה לצעד שמי שנשארים עושים." }, action: "show-aha" }
  return { rule: "aha", points: -5, text: { en: "Has not reached the step that goes with staying.", he: "לא הייתה הגעה לצעד שמי שנשארים עושים." }, action: "show-aha" }
}

const RULES: readonly Rule[] = [recency, returning, trend, results, failures, never, waiting, credits, paying, payment, ending, planUse, aha]

function stageOf(f: Facts): Stage {
  if (f.ageDays < NEW_DAYS) return "new"
  if (f.input.plan?.paid) return "active"
  return (f.idleDays ?? f.ageDays) >= LEFT_AFTER_DAYS ? "left" : "active"
}

function riskOf(score: number, stage: Stage, { input: { plan }, quietDays, ageDays, runsAlone }: Facts): Risk | null {
  if (stage === "left") return null
  if (plan?.endsOn) return "high"
  // Paying for a month without coming, and nothing running either: whatever else is well, the next renewal is the question.
  if (plan?.paid && !runsAlone && (quietDays ?? ageDays) >= LEFT_AFTER_DAYS) return "high"
  const byScore: Risk = score < HIGH_RISK_BELOW ? "high" : score < MEDIUM_RISK_BELOW ? "medium" : "low"
  return plan?.paymentFailed && byScore === "low" ? "medium" : byScore
}

function actionOf(hits: readonly Hit[], stage: Stage): NextAction {
  // Somebody who left is past a tip: the one thing left to do is to win them back.
  const wanted = new Set(hits.map((h) => h.action).filter((a): a is ActionKind => a !== undefined))
  const kind = stage === "left" ? (wanted.has("help-first-result") ? "help-first-result" : "win-back") : (ACTION_ORDER.find((k) => wanted.has(k)) ?? "none")
  return { kind, label: ACTIONS[kind].label }
}

export function healthOf(input: HealthInput): Health {
  const facts = factsOf(input)
  const hits = RULES.map((rule) => rule(facts)).filter((h): h is Hit => h !== null)
  const score = Math.max(0, Math.min(100, BASE + hits.reduce((total, h) => total + h.points, 0)))
  const stage = stageOf(facts)
  const reasons = hits.map(({ rule, points, text }) => ({ rule, points, text }))
  return {
    score,
    stage,
    risk: riskOf(score, stage, facts),
    reasons: [...reasons].sort((a, b) => Math.abs(b.points) - Math.abs(a.points) || a.points - b.points),
    nextAction: actionOf(hits, stage),
    lastActiveOn: facts.lastActiveOn,
    leftNow: stage === "left" && (facts.idleDays ?? facts.ageDays) === LEFT_AFTER_DAYS,
  }
}

/** The main reason to worry: what took the most points; null when nothing did. */
export function mainReason(health: Pick<Health, "reasons">): HealthReason | null {
  return [...health.reasons].filter((r) => r.points < 0).sort((a, b) => a.points - b.points)[0] ?? null
}
