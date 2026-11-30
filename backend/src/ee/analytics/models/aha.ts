import { dayNumber, daysBetween, ranSomething, visitsKnownFrom, type CustomerDay } from "../facts/types.js"
import type { Words } from "./health.js"
import { compareShares, holm, type TwoShares } from "./stats.js"

/**
 * The moment the product clicks: which first-week action goes with paying
 * later. For each action, of the accounts that did it in their first week and
 * of those that did not, how many paid. The action is only counted when it
 * came before the first payment, since what a customer does after paying
 * cannot have led to it.
 *
 * Few people pay, so next to paying each action is also asked about coming
 * back after the first week, which many more do. An action is named the moment
 * only when the difference in paying is not chance (asked of every action at
 * once) and enough people paid; until then the best candidate by coming back
 * is shown as a candidate, and the screens say there is not enough data.
 *
 * Visits are kept only from a day on, so coming back is running something, and
 * the one action that is a visit is asked only of accounts from after that day.
 */

export const FIRST_WEEK_DAYS = 7
/** An account must be this old to have had a first week and some time after it. */
export const MIN_AGE_DAYS = 14
/** Coming back is being active on one of these days after signing up. */
const BACK_FROM = 7
const BACK_TO = 30
/** Fewer payers than this among those who did it say nothing. */
const MIN_PAYERS = 8
const MIN_PEOPLE = 20
const CHANCE = 0.05

export const AHA_ACTIONS = [
  "first-result",
  "three-results",
  "ten-results",
  "first-image",
  "first-video",
  "first-sound",
  "second-day",
  "saved-workflow",
  "from-template",
  "shared",
  "invited",
  "long-visit",
] as const
export type AhaAction = (typeof AHA_ACTIONS)[number]

export const AHA_WORDS: Readonly<Record<AhaAction, Words>> = {
  "first-result": { en: "Made a first result", he: "תוצאה ראשונה שיצאה טוב" },
  "three-results": { en: "Made three results", he: "שלוש תוצאות שיצאו טוב" },
  "ten-results": { en: "Made ten results", he: "עשר תוצאות שיצאו טוב" },
  "first-image": { en: "Made an image", he: "תמונה ראשונה" },
  "first-video": { en: "Made a video", he: "סרטון ראשון" },
  "first-sound": { en: "Made a sound", he: "קול ראשון" },
  "second-day": { en: "Ran something on a second day", he: "הרצה ביום נוסף" },
  "saved-workflow": { en: "Saved a workflow", he: "שמירת תהליך" },
  "from-template": { en: "Started from a template", he: "התחלה מתבנית" },
  shared: { en: "Shared a result", he: "שיתוף של תוצאה" },
  invited: { en: "Invited somebody", he: "הזמנה של אדם נוסף" },
  "long-visit": { en: "Stayed half an hour in one day", he: "חצי שעה באתר ביום אחד" },
}

export interface AhaPerson {
  readonly id: string
  readonly signedUpOn: string
  readonly days: readonly CustomerDay[]
  /** The day of the first real payment; null for somebody who never paid. */
  readonly firstPaidOn: string | null
}

const total = (days: readonly CustomerDay[], of: (d: CustomerDay) => number): number => days.reduce((sum, d) => sum + of(d), 0)

const LONG_VISIT_SECONDS = 30 * 60

const DID: Readonly<Record<AhaAction, (days: readonly CustomerDay[]) => boolean>> = {
  "first-result": (days) => total(days, (d) => d.succeeded) >= 1,
  "three-results": (days) => total(days, (d) => d.succeeded) >= 3,
  "ten-results": (days) => total(days, (d) => d.succeeded) >= 10,
  "first-image": (days) => total(days, (d) => d.images) >= 1,
  "first-video": (days) => total(days, (d) => d.videos) >= 1,
  "first-sound": (days) => total(days, (d) => d.audio) >= 1,
  "second-day": (days) => days.filter(ranSomething).length >= 2,
  "saved-workflow": (days) => total(days, (d) => d.workflows) >= 1,
  "from-template": (days) => total(days, (d) => d.fromTemplate) >= 1,
  shared: (days) => total(days, (d) => d.shares) >= 1,
  invited: (days) => total(days, (d) => d.invites) >= 1,
  "long-visit": (days) => days.some((d) => d.visitSeconds >= LONG_VISIT_SECONDS),
}

/** The days of the first week, and none from the day of the first payment on. */
export function firstWeek(person: Pick<AhaPerson, "signedUpOn" | "days" | "firstPaidOn">): readonly CustomerDay[] {
  const start = dayNumber(person.signedUpOn)
  const paid = person.firstPaidOn === null ? Number.POSITIVE_INFINITY : dayNumber(person.firstPaidOn)
  return person.days.filter((d) => {
    const at = dayNumber(d.day)
    return at >= start && at < start + FIRST_WEEK_DAYS && at < paid
  })
}

export const didAction = (action: AhaAction, days: readonly CustomerDay[]): boolean => DID[action](days)

/** Actions that are a visit. */
const BY_VISITS: ReadonlySet<AhaAction> = new Set(["long-visit"])

/** Somebody who paid on the day they signed up had no first week to speak of. */
const hadTime = (p: AhaPerson): boolean => p.firstPaidOn === null || daysBetween(p.signedUpOn, p.firstPaidOn) >= 1

function cameBack(p: AhaPerson): boolean {
  const start = dayNumber(p.signedUpOn)
  return p.days.some((d) => ranSomething(d) && dayNumber(d.day) >= start + BACK_FROM && dayNumber(d.day) <= start + BACK_TO)
}

export interface AhaRow {
  readonly action: AhaAction
  readonly words: Words
  /** Of those who did it against those who did not: how many paid. */
  readonly paid: TwoShares
  /** The chance that the difference in paying is luck, with every action asked about at once. */
  readonly paidChance: number | null
  /** Of those who did it against those who did not: how many came back after the first week. */
  readonly back: TwoShares
  readonly backChance: number | null
}

export interface AhaModel {
  readonly people: number
  readonly payers: number
  /** Accounts old enough to be asked whether they came back (a full 30 days). */
  readonly askedBack: number
  readonly rows: readonly AhaRow[]
  /** The moment, once it is more than luck. */
  readonly moment: AhaAction | null
  /** The action that goes best with coming back, until there is a moment. */
  readonly candidate: AhaAction | null
}

function compare(people: readonly AhaPerson[], did: (p: AhaPerson) => boolean, outcome: (p: AhaPerson) => boolean): TwoShares {
  const yes = people.filter(did)
  const no = people.filter((p) => !did(p))
  return compareShares(yes.filter(outcome).length, yes.length, no.filter(outcome).length, no.length)
}

const better = (c: TwoShares): boolean => (c.difference ?? 0) > 0
const enoughPeople = (c: TwoShares): boolean => c.a.of >= MIN_PEOPLE && c.b.of >= MIN_PEOPLE

/** The action most surely better: by the least it could be. */
function best(rows: readonly AhaRow[], of: (r: AhaRow) => TwoShares): AhaAction | null {
  const sorted = [...rows].sort((x, y) => (of(y).sure?.low ?? -1) - (of(x).sure?.low ?? -1))
  return sorted[0]?.action ?? null
}

export function ahaModel(everyone: readonly AhaPerson[], today: string, visitsSince?: string | null): AhaModel {
  const people = everyone.filter((p) => daysBetween(p.signedUpOn, today) >= MIN_AGE_DAYS && hadTime(p))
  const askedBack = people.filter((p) => daysBetween(p.signedUpOn, today) > BACK_TO)
  const weeks = new Map(people.map((p) => [p.id, firstWeek(p)]))
  const did = (action: AhaAction) => (p: AhaPerson) => didAction(action, weeks.get(p.id) ?? [])
  const paid = (p: AhaPerson) => p.firstPaidOn !== null

  const known = (action: AhaAction) => (p: AhaPerson) => !BY_VISITS.has(action) || visitsKnownFrom(dayNumber(p.signedUpOn), visitsSince)
  const compared = AHA_ACTIONS.map((action) => ({
    action,
    paid: compare(people.filter(known(action)), did(action), paid),
    back: compare(askedBack.filter(known(action)), did(action), cameBack),
  }))
  const paidChances = holm(compared.map((r) => r.paid.p))
  const backChances = holm(compared.map((r) => r.back.p))
  const rows: AhaRow[] = compared.map((r, i) => ({ ...r, words: AHA_WORDS[r.action], paidChance: paidChances[i] ?? null, backChance: backChances[i] ?? null }))

  const proven = rows.filter((r) => better(r.paid) && (r.paidChance ?? 1) < CHANCE && r.paid.a.count >= MIN_PAYERS && enoughPeople(r.paid))
  const likely = rows.filter((r) => better(r.back) && (r.backChance ?? 1) < CHANCE && enoughPeople(r.back))
  const moment = best(proven, (r) => r.paid)
  return {
    people: people.length,
    payers: people.filter(paid).length,
    askedBack: askedBack.length,
    rows,
    moment,
    candidate: moment ?? best(likely, (r) => r.back),
  }
}

/** Whether somebody reached the moment, whenever; null until there is one, and where they may have on days that are no longer kept. */
export function reachedAha(model: Pick<AhaModel, "moment" | "candidate">, days: readonly CustomerDay[], olderThanKept = false): boolean | null {
  const action = model.moment ?? model.candidate
  if (action === null) return null
  return didAction(action, days) ? true : olderThanKept ? null : false
}
