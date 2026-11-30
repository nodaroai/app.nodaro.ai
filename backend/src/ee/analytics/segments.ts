import { supabase } from "../../lib/supabase.js"
import { isInternalAccount } from "../lib/internal-accounts.js"
import { createPropertyEnsurer } from "../lib/loops-contact-properties.js"
import { findContact, updateContact, type LoopsContactLookup, type LoopsPropertyType, type LoopsResult } from "../lib/loops-client.js"
import type { CustomerHealth } from "./compute.js"
import { dayNumber } from "./facts/types.js"
import { stillIn, type ExperimentSettings, type Member } from "./models/experiment.js"
import { isExperimental } from "./models/next-action.js"
import { readAll } from "./paged-read.js"

/**
 * Tells the mailing tool which segment a customer is in: the stage, the risk
 * of leaving, whether they reached the step that goes with staying, and the
 * next action a message may be about. ONLY of accounts that said yes to
 * marketing messages, read again right before anything is sent, and only what
 * changed. The tool itself is asked first: somebody who unsubscribed there is
 * told nothing of, and somebody it does not have is not made there. Whether
 * somebody is subscribed is never sent from here. What was told of somebody who
 * took the consent back, who is the company's own, or whose account is gone, is
 * taken back the next night. That something is being told is written down before
 * it is, and what was told after: a night that dies between the two, or an
 * account deleted there, leaves nothing in the tool that nobody knows of.
 *
 * The next action is told only of people in the experiment's message half, while
 * they are in it and it still holds; of everybody else it says "none", so a
 * message that waits for it can never reach the control half.
 */

export const SEGMENT_PROPERTIES = {
  customerStage: "string",
  riskOfLeaving: "string",
  reachedAha: "boolean",
  nextBestAction: "string",
} as const satisfies Readonly<Record<string, LoopsPropertyType>>

export type Segment = {
  readonly customerStage: string
  readonly riskOfLeaving: string
  readonly reachedAha: boolean
  readonly nextBestAction: string
}

/** What is told of somebody there is nothing to tell of any more. */
const NOTHING: Segment = { customerStage: "none", riskOfLeaving: "none", reachedAha: false, nextBestAction: "none" }

/** More than this many changes in a night wait for the next one. */
const MAX_A_NIGHT = 2_000
/** The mailing tool takes ten requests a second. */
const PAUSE_MS = 150
const CHUNK = 100
/** This many refusals in a row are an outage, not a contact. */
const GIVE_UP_AFTER = 10
/** Postgres: a row names something that is not there. */
const NOT_THERE = "23503"

export interface Experiment {
  readonly settings: ExperimentSettings
  readonly members: readonly Member[]
}

/** Which half of the experiment an account is in, and whether it still is. */
export interface InExperiment {
  readonly arm: Member["arm"]
  readonly stillIn: boolean
}

export function segmentOf(customer: CustomerHealth, member: InExperiment | undefined): Segment {
  const { health } = customer
  const told = member?.arm === "message" && member.stillIn && health.stage !== "left" && isExperimental(health.nextAction.kind)
  return {
    customerStage: health.stage,
    riskOfLeaving: health.risk ?? "none",
    reachedAha: customer.reachedAha === true,
    nextBestAction: told ? health.nextAction.kind : "none",
  }
}

const same = (a: Segment, b: unknown): boolean => {
  const other = (b ?? {}) as Partial<Segment>
  return (Object.keys(SEGMENT_PROPERTIES) as (keyof Segment)[]).every((name) => a[name] === other[name])
}

/** An account as it is now. */
export interface AccountNow {
  readonly email: string
  /** The company's own, and no customer. */
  readonly isCompanys: boolean
}

export interface SegmentDeps {
  /** Whether the mailing tool has the properties; they are made the first time. */
  readonly ready: () => Promise<boolean>
  readonly sent: () => Promise<ReadonlyMap<string, unknown>>
  /** The addresses of the accounts that say yes to marketing messages now. */
  readonly addresses: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>
  /** Accounts, whatever they said. */
  readonly accounts: (ids: readonly string[]) => Promise<ReadonlyMap<string, AccountNow>>
  /** The addresses of deleted accounts that were told of. */
  readonly gone: () => Promise<readonly string[]>
  readonly find: (email: string) => Promise<LoopsContactLookup>
  readonly push: (email: string, segment: Segment) => Promise<LoopsResult>
  /** Something is about to be told of an account: whatever was told before is not known any more. False: the account is gone. Throws where it cannot be written down; nothing is told then. */
  readonly announce: (userId: string) => Promise<boolean>
  /** What was told. */
  readonly remember: (userId: string, segment: Segment) => Promise<void>
  /** Nothing is told of an account any more. */
  readonly forget: (userId: string) => Promise<void>
  /** The mailing tool holds nothing of an address any more. */
  readonly forgetAddress: (email: string) => Promise<void>
  readonly sleep: (ms: number) => Promise<void>
  readonly now: () => number
}

export interface SegmentReport {
  readonly changed: number
  readonly sent: number
  /** Taken back: the consent was, or the account is gone. */
  readonly cleared: number
  /** Not told: unsubscribed in the mailing tool, or not in it. */
  readonly notThere: number
  readonly failed: number
  /** Changes left for the next night. */
  readonly waiting: number
  readonly problem?: string
}

/** One thing to tell the mailing tool. */
interface Telling {
  readonly email: string
  readonly segment: Segment
  /** Told also of somebody who unsubscribed there: it takes back what was told. */
  readonly clears: boolean
  /** Right before it is told; false: there is nobody any more to tell of. */
  readonly begin?: () => Promise<boolean>
  readonly done: () => Promise<void>
}

type Told = "sent" | "cleared" | "not-there" | { readonly refused: string }

async function tell({ email, segment, clears, begin, done }: Telling, deps: SegmentDeps): Promise<Told> {
  const found = await deps.find(email)
  if (!found.ok) return { refused: String(found.status ?? "no answer") }
  const there = found.contact !== null && (clears || found.contact.subscribed)
  if (there) {
    if (begin && !(await begin())) return "not-there"
    const result = await deps.push(email, segment)
    if (!result.ok) return { refused: String(result.status ?? "no answer") }
  }
  // What is not there needs no taking back.
  if (there || clears) await done()
  return clears ? "cleared" : there ? "sent" : "not-there"
}

/** What is taken back: of deleted accounts, and of these of which nothing may be told any more; how many of them are customers of whom it may. */
async function takenBack(
  ids: readonly string[],
  saidNo: (id: string) => boolean,
  deps: SegmentDeps,
): Promise<{ readonly tellings: readonly Telling[]; readonly customers: number }> {
  const accounts = new Map<string, AccountNow>()
  for (let i = 0; i < ids.length; i += CHUNK) for (const [id, account] of await deps.accounts(ids.slice(i, i + CHUNK))) accounts.set(id, account)
  const stopped = [...accounts].filter(([id, account]) => saidNo(id) || account.isCompanys)
  return {
    tellings: [
      ...(await deps.gone()).map((email): Telling => ({ email, segment: NOTHING, clears: true, done: () => deps.forgetAddress(email) })),
      ...stopped.map(([id, { email }]): Telling => ({ email, segment: NOTHING, clears: true, done: () => deps.forget(id) })),
    ],
    customers: accounts.size - stopped.length,
  }
}

interface Change {
  readonly userId: string
  readonly segment: Segment
}

/** The changes a few at a time, with the consent read again right before: somebody who took it back since the night began has no address. */
async function* tellingsOf(changes: readonly Change[], deps: SegmentDeps): AsyncGenerator<Telling> {
  for (let i = 0; i < changes.length; i += CHUNK) {
    const chunk = changes.slice(i, i + CHUNK)
    const addresses = await deps.addresses(chunk.map((c) => c.userId))
    for (const { userId, segment } of chunk) {
      const email = addresses.get(userId)
      if (email) yield { email, segment, clears: false, begin: () => deps.announce(userId), done: () => deps.remember(userId, segment) }
    }
  }
}

/** This night's changes; of more than a night takes, the next ones in turn: who is not in the mailing tool stays a change, and would hold up the rest. */
function ofTonight(changes: readonly Change[], now: number): readonly Change[] {
  if (changes.length <= MAX_A_NIGHT) return changes
  const from = (dayNumber(new Date(now).toISOString()) * MAX_A_NIGHT) % changes.length
  return [...changes.slice(from), ...changes.slice(0, from)].slice(0, MAX_A_NIGHT)
}

/** Tells one thing after another: first what is taken back, which is owed, then this night's changes. */
async function tellAll(gone: readonly Telling[], changes: readonly Change[], tonight: readonly Change[], deps: SegmentDeps): Promise<SegmentReport> {
  const nothing = { changed: changes.length, sent: 0, cleared: 0, notThere: 0, failed: 0, waiting: changes.length - tonight.length }
  if (tonight.length === 0 && gone.length === 0) return nothing
  if (!(await deps.ready())) return { ...nothing, waiting: changes.length, problem: "the mailing tool does not have the properties" }

  let { sent, cleared, notThere, failed } = nothing
  let inARow = 0
  for (const list of [gone, tellingsOf(tonight, deps)]) {
    for await (const telling of list) {
      const told = await tell(telling, deps).catch((err: unknown): Told => ({ refused: err instanceof Error ? err.message : String(err) }))
      if (typeof told === "string") {
        inARow = 0
        if (told === "sent") sent += 1
        else if (told === "cleared") cleared += 1
        else notThere += 1
      } else {
        failed += 1
        inARow += 1
        if (inARow >= GIVE_UP_AFTER) return { ...nothing, sent, cleared, notThere, failed, waiting: changes.length - sent, problem: `${inARow} in a row could not be told to the mailing tool (${told.refused})` }
      }
      await deps.sleep(PAUSE_MS)
    }
  }
  return { ...nothing, sent, cleared, notThere, failed }
}

export async function syncSegments(
  health: readonly CustomerHealth[],
  experiment: Experiment,
  consented: ReadonlySet<string>,
  deps: SegmentDeps,
): Promise<SegmentReport> {
  const now = deps.now()
  const today = new Date(now).toISOString().slice(0, 10)
  const memberOf = new Map(experiment.members.map((m) => [m.userId, { arm: m.arm, stillIn: stillIn(experiment.settings, m.enteredOn, today) }]))
  const before = await deps.sent()
  const told = health.filter((c) => consented.has(c.userId))
  const changes = told
    .map((c): Change => ({ userId: c.userId, segment: segmentOf(c, memberOf.get(c.userId)) }))
    .filter((c) => !same(c.segment, before.get(c.userId)))
  // Who took the consent back, and who is the company's own. Anybody else of them is a customer, whom the night's list lacks.
  const may = new Set(told.map((c) => c.userId))
  const { tellings, customers } = await takenBack([...before.keys()].filter((id) => !may.has(id)), (id) => !consented.has(id), deps)
  const report = await tellAll(tellings, changes, ofTonight(changes, now), deps)
  if (customers === 0 || report.problem) return report
  return { ...report, problem: `${customers} ${customers === 1 ? "customer who was told of is" : "customers who were told of are"} not among the night's; nothing of them was taken back` }
}

/** In a night without numbers: only what is taken back, of who said no since, of who is the company's own, and of deleted accounts. */
export async function clearSegments(deps: SegmentDeps): Promise<SegmentReport> {
  const before = [...(await deps.sent()).keys()]
  const yes = new Set<string>()
  for (let i = 0; i < before.length; i += CHUNK) for (const id of (await deps.addresses(before.slice(i, i + CHUNK))).keys()) yes.add(id)
  return tellAll((await takenBack(before, (id) => !yes.has(id), deps)).tellings, [], [], deps)
}

const ensurers = Object.entries(SEGMENT_PROPERTIES).map(([name, type]) => createPropertyEnsurer(name, type))

async function consentedAddresses(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const { data: consents, error } = await supabase
    .from("user_consents")
    .select("user_id")
    .eq("kind", "marketing_email")
    .eq("status", "granted")
    .in("user_id", [...ids])
  if (error) throw new Error(`[analytics] who may be written to could not be read: ${error.message}`)
  const accounts = await accountsOf(((consents ?? []) as { user_id: string }[]).map((c) => c.user_id))
  return new Map([...accounts].map(([id, { email }]) => [id, email]))
}

async function accountsOf(ids: readonly string[]): Promise<ReadonlyMap<string, AccountNow>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabase.from("profiles").select("id, email, role").in("id", [...ids])
  if (error) throw new Error(`[analytics] the addresses could not be read: ${error.message}`)
  const rows = (data ?? []) as { id: string; email: string | null; role: string | null }[]
  return new Map(rows.flatMap((p) => (p.email?.trim() ? [[p.id, { email: p.email.trim(), isCompanys: isInternalAccount(p) }] as const] : [])))
}

export function segmentDeps(now: () => number = Date.now): SegmentDeps {
  return {
    ready: async () => (await Promise.all(ensurers.map((e) => e.ensure()))).every(Boolean),
    sent: async () => {
      const rows = await readAll({ source: "customer_segments", select: "user_id,sent", order: ["user_id"] })
      return new Map(rows.map((r) => [String(r.user_id), r.sent]))
    },
    addresses: consentedAddresses,
    accounts: accountsOf,
    gone: async () => (await readAll({ source: "segment_clears", select: "email", order: ["email"] })).map((r) => String(r.email)),
    find: findContact,
    push: (email, segment) => updateContact(email, { ...segment }),
    announce: async (userId) => {
      const { error } = await supabase
        .from("customer_segments")
        .upsert({ user_id: userId, sent: {}, sent_at: new Date(now()).toISOString() }, { onConflict: "user_id" })
      if (error?.code === NOT_THERE) return false
      if (error) throw new Error(`[analytics] that a segment is being sent could not be written down: ${error.message}`)
      return true
    },
    remember: async (userId, segment) => {
      // Of an account that was deleted meanwhile there is no row any more, and its address waits to be cleared there.
      const { error } = await supabase.from("customer_segments").update({ sent: segment, sent_at: new Date(now()).toISOString() }).eq("user_id", userId)
      // Not remembered: the same is sent again tomorrow, which changes nothing.
      if (error) console.warn(`[analytics] a sent segment could not be remembered: ${error.message}`)
    },
    // Not forgotten: it is taken back again tomorrow, which changes nothing.
    forget: async (userId) => {
      const { error } = await supabase.from("customer_segments").delete().eq("user_id", userId)
      if (error) console.warn(`[analytics] a segment that was taken back could not be forgotten: ${error.message}`)
    },
    forgetAddress: async (email) => {
      const { error } = await supabase.from("segment_clears").delete().eq("email", email)
      if (error) console.warn(`[analytics] an address that was cleared could not be forgotten: ${error.message}`)
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now,
  }
}
