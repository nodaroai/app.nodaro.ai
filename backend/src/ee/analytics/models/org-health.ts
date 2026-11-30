import { dayNumber, daysBetween, visitsKnownFrom } from "../facts/types.js"
import type { Words } from "./health.js"

/**
 * How an organization is doing: how many of its seats are in use, whether it
 * spends more or less than before, whether its credits will last and whether
 * the one who pays still comes. Pure, plain rules, each with its sentence. Who
 * was not here is said only where visits were kept all through.
 */

/** A seat is in use when its member ran something or visited within this many days. */
export const SEAT_DAYS = 30

export interface OrgMemberFacts {
  readonly status: string
  readonly role: string
  readonly lastActiveOn: string | null
  readonly risk: "low" | "medium" | "high" | null
}

export interface OrgFacts {
  readonly today: string
  /** The first whole day visits were kept on; null while there are none. */
  readonly visitsSince: string | null
  readonly status: string
  readonly members: readonly OrgMemberFacts[]
  readonly spent30: number
  readonly spentBefore30: number
  /** Credits left to spend, given to a workspace or not yet; null when it has no account of credits. */
  readonly creditsLeft: number | null
}

export interface OrgReason {
  readonly rule: string
  readonly points: number
  readonly text: Words
}

export interface OrgHealth {
  readonly score: number
  readonly seats: number
  readonly seatsInUse: number
  /** Visits were kept on all of the days asked of; without them it is at least so many. */
  readonly seatsKnown: boolean
  readonly membersAtRisk: number
  readonly reasons: readonly OrgReason[]
}

const BASE = 50
const OWNER_DAYS = 14

const isInUse = (m: OrgMemberFacts, today: string): boolean => m.lastActiveOn !== null && daysBetween(m.lastActiveOn, today) < SEAT_DAYS

/** Whether it is known of each member if their seat is in use: a visit from before visits were kept is not. */
export const seatsKnownOn = (today: string, visitsSince: string | null): boolean => visitsKnownFrom(dayNumber(today) - SEAT_DAYS, visitsSince)

type Rule = (f: OrgFacts, active: readonly OrgMemberFacts[], inUse: number) => OrgReason | null

const seats: Rule = (f, active, inUse) => {
  if (active.length === 0) return { rule: "seats", points: -30, text: { en: "No active members.", he: "אין חברים פעילים." } }
  const share = inUse / active.length
  const known = seatsKnownOn(f.today, f.visitsSince)
  const text: Words = known
    ? { en: `${inUse} of ${active.length} seats in use.`, he: `${inUse} מתוך ${active.length} מושבים בשימוש.` }
    : { en: `At least ${inUse} of ${active.length} seats in use.`, he: `לפחות ${inUse} מתוך ${active.length} מושבים בשימוש.` }
  if (share >= 0.7) return { rule: "seats", points: 20, text }
  if (share >= 0.4) return { rule: "seats", points: 5, text }
  return { rule: "seats", points: known ? -20 : 0, text }
}

const spend: Rule = (f) => {
  if (f.spent30 === 0 && f.spentBefore30 === 0) return { rule: "spend", points: -10, text: { en: "Nothing spent in the last 60 days.", he: "לא הוצא כלום ב־60 הימים האחרונים." } }
  const text: Words = {
    en: `Spent ${f.spent30.toLocaleString("en")} credits in the last 30 days, ${f.spentBefore30.toLocaleString("en")} in the 30 before.`,
    he: `הוצאו ${f.spent30.toLocaleString("en")} קרדיטים ב־30 הימים האחרונים, לעומת ${f.spentBefore30.toLocaleString("en")} ב־30 שלפניהם.`,
  }
  if (f.spent30 > f.spentBefore30) return { rule: "spend", points: 10, text }
  if (f.spent30 * 2 < f.spentBefore30) return { rule: "spend", points: -15, text }
  return { rule: "spend", points: 0, text }
}

const credits: Rule = (f) => {
  if (f.creditsLeft === null || f.spent30 === 0) return null
  const days = f.creditsLeft / (f.spent30 / 30)
  if (days >= 14) return null
  const whole = Math.max(0, Math.round(days))
  return {
    rule: "credits", points: days < 5 ? -15 : -5,
    text: {
      en: whole === 0 ? "Credits are about to run out." : `Credits for about ${whole} more days at this pace.`,
      he: whole === 0 ? "הקרדיטים עומדים להיגמר." : `בקצב הזה הקרדיטים יספיקו לעוד ${whole} ימים בערך.`,
    },
  }
}

const owner: Rule = (f) => {
  const it = f.members.find((m) => m.role === "owner")
  if (!it) return null
  const quiet = it.lastActiveOn === null ? null : daysBetween(it.lastActiveOn, f.today)
  if (quiet !== null && quiet <= OWNER_DAYS) return { rule: "owner", points: 10, text: { en: "The owner was here in the last two weeks.", he: "הבעלים היו כאן בשבועיים האחרונים." } }
  if (!visitsKnownFrom(dayNumber(f.today) - OWNER_DAYS, f.visitsSince)) return null
  return { rule: "owner", points: -10, text: { en: "The owner has not been here for two weeks.", he: "הבעלים לא היו כאן בשבועיים האחרונים." } }
}

const atRisk: Rule = (_f, active) => {
  const people = active.filter((m) => m.risk === "high").length
  if (active.length === 0 || people * 2 < active.length) return null
  return { rule: "at-risk", points: -10, text: { en: `${people} of ${active.length} members are at high risk of leaving.`, he: `${people} מתוך ${active.length} חברים בסיכון גבוה לעזוב.` } }
}

const state: Rule = (f) =>
  f.status === "suspended" ? { rule: "state", points: -30, text: { en: "Suspended.", he: "מושעה." } }
  : f.status === "pending" ? { rule: "state", points: 0, text: { en: "Waiting for approval.", he: "מחכה לאישור." } }
  : null

const RULES: readonly Rule[] = [state, seats, spend, credits, owner, atRisk]

export function orgHealth(f: OrgFacts): OrgHealth {
  const active = f.members.filter((m) => m.status === "active")
  const inUse = active.filter((m) => isInUse(m, f.today)).length
  const reasons = RULES.map((rule) => rule(f, active, inUse)).filter((r): r is OrgReason => r !== null)
  return {
    score: Math.max(0, Math.min(100, BASE + reasons.reduce((sum, r) => sum + r.points, 0))),
    seats: active.length,
    seatsInUse: inUse,
    seatsKnown: seatsKnownOn(f.today, f.visitsSince),
    membersAtRisk: active.filter((m) => m.risk === "high" || m.risk === "medium").length,
    reasons: [...reasons].sort((a, b) => Math.abs(b.points) - Math.abs(a.points) || a.points - b.points),
  }
}
