import { createHash } from "node:crypto"
import { dayNumber, daysBetween, ranSomething, type CustomerDay } from "../facts/types.js"
import type { Health } from "./health.js"
import { isExperimental, type ActionKind } from "./next-action.js"
import { compareShares, peoplePerArm, type TwoShares } from "./stats.js"

/**
 * The experiment that asks whether a "next best action" message changes what
 * people do. Customers at a medium or high risk of leaving, whose next action
 * is a tip or an offer, enter once; a draw that never changes for a person
 * puts half of them in the control half, who get no message. One question,
 * settled before it started: did they run something in the 14 days from the
 * one they entered on? The message goes out in the same run, so that day
 * counts, and whoever already ran something on it does not enter that day.
 *
 * The two halves are compared among the people who may be written to
 * (marketing consent on the day they entered), the same rule on both sides:
 * only they can get the message, and among them the draw is the only
 * difference. Somebody is counted once their 14 days are over, whatever
 * happened to the message since. It is answered once, by the first people of
 * each half it was planned for: asked again every night with more of them,
 * chance would sooner or later look like an effect. When it is over, a tenth
 * stays without messages for good, so the effect goes on being known.
 */

export const OUTCOME_DAYS = 14

export interface ExperimentSettings {
  readonly key: string
  /** The share of people who get no message: 0.5 while it runs, 0.1 after. */
  readonly controlShare: number
  /** `YYYY-MM-DD`; null = nobody enters yet. */
  readonly startedOn: string | null
  /** Nobody enters from this day on. */
  readonly endedOn: string | null
}

export const FIRST_EXPERIMENT: ExperimentSettings = { key: "next-action-1", controlShare: 0.5, startedOn: null, endedOn: null }

/**
 * What is expected, said before it starts: the share that runs something in
 * the 14 days without a message, and with one. It says how many people are
 * needed.
 */
export const EXPECTED = { control: 0.01, message: 0.04 } as const

export type Arm = "message" | "control"

export interface Member {
  readonly userId: string
  readonly arm: Arm
  readonly enteredOn: string
  readonly action: ActionKind
  readonly reachable: boolean
}

/** Where a person falls in the draw, 0 to 1: the same every time for the same experiment and person. */
export function draw(key: string, userId: string): number {
  return Number.parseInt(createHash("sha256").update(`${key}:${userId}`).digest("hex").slice(0, 8), 16) / 2 ** 32
}

export const armOf = (settings: Pick<ExperimentSettings, "key" | "controlShare">, userId: string): Arm =>
  draw(settings.key, userId) < settings.controlShare ? "control" : "message"

export function isOpen(settings: ExperimentSettings, today: string): boolean {
  if (settings.startedOn === null || settings.startedOn > today) return false
  return settings.endedOn === null || today < settings.endedOn
}

/** Whether somebody is still in it: all who entered while it is open, then each until their own days are over. What is told and what is withheld holds that long. */
export const stillIn = (settings: ExperimentSettings, enteredOn: string, today: string): boolean =>
  settings.startedOn !== null && (isOpen(settings, today) || daysBetween(enteredOn, today) < OUTCOME_DAYS)

/** Whether a customer enters today, given how they are doing. */
export function enters(health: Pick<Health, "stage" | "risk" | "nextAction">): boolean {
  return (health.risk === "medium" || health.risk === "high") && isExperimental(health.nextAction.kind)
}

export interface Candidate {
  readonly userId: string
  readonly health: Pick<Health, "stage" | "risk" | "nextAction">
  readonly reachable: boolean
  /** Already ran something today, before any message. */
  readonly ranToday: boolean
}

/** Who enters today: each once, for good. */
export function newMembers(settings: ExperimentSettings, candidates: readonly Candidate[], already: ReadonlySet<string>, today: string): readonly Member[] {
  if (!isOpen(settings, today)) return []
  return candidates
    .filter((c) => !already.has(c.userId) && !c.ranToday && enters(c.health))
    .map((c) => ({ userId: c.userId, arm: armOf(settings, c.userId), enteredOn: today, action: c.health.nextAction.kind, reachable: c.reachable }))
}

/** Ran something in the 14 days from the one of entering. */
export function cameBack(member: Member, days: readonly CustomerDay[]): boolean {
  const entered = dayNumber(member.enteredOn)
  return days.some((d) => ranSomething(d) && dayNumber(d.day) >= entered && dayNumber(d.day) < entered + OUTCOME_DAYS)
}

/** `ending`: nobody enters any more, and some have not had their 14 days. `stopped`: all have, and they are too few to say. */
export type Verdict = "not-started" | "running" | "ending" | "stopped" | "helps" | "no-difference" | "hurts"

export interface ExperimentResult {
  readonly key: string
  readonly startedOn: string | null
  readonly endedOn: string | null
  readonly members: number
  /** People whose 14 days are over. */
  readonly counted: number
  /** Message against control, among the first people of each half who may be written to. */
  readonly among: TwoShares
  /** People needed in each half for what is expected to show. */
  readonly neededPerArm: number | null
  readonly verdict: Verdict
}

/** What an experiment said at its end. */
export type ExperimentAnswer = Pick<ExperimentResult, "key" | "startedOn" | "endedOn" | "members" | "counted" | "among" | "verdict">

const FINAL: ReadonlySet<Verdict> = new Set(["stopped", "helps", "no-difference", "hurts"])

/**
 * A stopped experiment's answer, once a night after it was stopped gave it and everybody in it had their 14 days; null until then. Another
 * experiment draws again, so none may begin before.
 */
export function finalAnswer(settings: ExperimentSettings, last: ExperimentResult | null): ExperimentAnswer | null {
  if (settings.endedOn === null || last === null || last.key !== settings.key || last.endedOn !== settings.endedOn) return null
  if (last.counted !== last.members || !FINAL.has(last.verdict)) return null
  const { key, startedOn, endedOn, members, counted, among, verdict } = last
  return { key, startedOn, endedOn, members, counted, among, verdict }
}

const CHANCE = 0.05

function verdictOf(settings: ExperimentSettings, among: TwoShares, needed: number | null, allCounted: boolean): Verdict {
  if (settings.startedOn === null) return "not-started"
  // The answer waits for the people it was planned for.
  if (needed === null || among.a.of < needed || among.b.of < needed) return settings.endedOn === null ? "running" : allCounted ? "stopped" : "ending"
  if ((among.p ?? 1) >= CHANCE) return "no-difference"
  return (among.difference ?? 0) > 0 ? "helps" : "hurts"
}

export function experimentResult(settings: ExperimentSettings, members: readonly Member[], days: ReadonlyMap<string, readonly CustomerDay[]>, today: string): ExperimentResult {
  const over = members.filter((m) => daysBetween(m.enteredOn, today) >= OUTCOME_DAYS)
  const reachable = over.filter((m) => m.reachable)
  const back = (m: Member) => cameBack(m, days.get(m.userId) ?? [])
  const neededPerArm = peoplePerArm(EXPECTED.control, EXPECTED.message)
  const inOrder = [...reachable].sort((a, b) => a.enteredOn.localeCompare(b.enteredOn) || a.userId.localeCompare(b.userId))
  const firstOf = (arm: Arm) => inOrder.filter((m) => m.arm === arm).slice(0, neededPerArm ?? undefined)
  const message = firstOf("message")
  const control = firstOf("control")
  const among = compareShares(message.filter(back).length, message.length, control.filter(back).length, control.length)
  return {
    key: settings.key, startedOn: settings.startedOn, endedOn: settings.endedOn, members: members.length, counted: over.length,
    among, neededPerArm, verdict: verdictOf(settings, among, neededPerArm, over.length === members.length),
  }
}
