import { supabase } from "../../../lib/supabase.js"
import { named, OTHER_NAME, readNames, type Names } from "../known-names.js"
import type { Words } from "../models/health.js"
import { toldPage } from "../own-pages.js"
import { readAll } from "../paged-read.js"
import { modelAsServed } from "../provider-details-view.js"
import { failureKindOf, type FailureKind } from "../warehouse/failure-kind.js"
import { failureWords, kindWords } from "./names.js"
import type { WeekRange } from "./week.js"

/**
 * From a finding down to what is behind it: the failed runs of its people, by
 * model and by kind of run, and what one person did, in order. A run is told
 * by its id, its model and the kind of failure it was, the model and the kind
 * only by names the app knows (known-names.ts), and the model never by the
 * provider that served it where provider details are hidden
 * (provider-details-view.ts); its prompt, its files and its full error stay on
 * the run's own page. A page is told to an assistant only by the words our own
 * pages are made of (own-pages.ts). Read when asked, never kept.
 */

/** A name as the code has it, and how it reads in English. A screen in another language reads it by the name. */
export interface Called {
  readonly name: string
  readonly label: string
}

export interface FailedRun {
  readonly id: string
  readonly userId: string
  readonly at: string
  /** The kind of run as the code calls it, and as it reads. */
  readonly kind: string
  readonly kindName: string
  readonly model: string
  readonly failure: FailureKind
  readonly what: Words
}

/** A group is filtered by its name. */
export interface FailureGroup extends Called {
  readonly runs: number
  readonly failed: number
  readonly commonFailure: Words | null
  /** The models (of a kind) or kinds (of a model) most of its failures were with. */
  readonly mostlyWith: readonly Called[]
}

export interface Verdict {
  readonly kind: "model" | "kind" | "one-moment" | "unclear"
  readonly title: Words
  readonly text: Words
  /** The kind of run the text names. */
  readonly ran: Called | null
}

export interface Failures {
  readonly total: number
  /** There are more than were read: the newest ones are here. */
  readonly truncated: boolean
  readonly verdict: Verdict
  readonly byModel: readonly FailureGroup[]
  readonly byKind: readonly FailureGroup[]
  readonly runs: readonly FailedRun[]
}

interface RunRow {
  readonly id: string
  readonly user_id: string
  readonly at: string
  readonly kind: string
  readonly model: string
  readonly error: string | null
}

const MAX_RUNS = 5_000
/** A run, and a model, nothing is known of; and those that are many things. */
const NO_ONE_NAME: ReadonlySet<string> = new Set(["unknown", OTHER_NAME])

/** A run's model as it may be told: a known one, and as this deployment serves it (provider-details-view.ts). */
const modelOf = (names: Names, model: string): string => modelAsServed(named(names.models, model))

const runOf = (r: RunRow, names: Names): FailedRun => {
  const failure = failureKindOf("failed", r.error) ?? "unknown"
  const kind = named(names.kinds, r.kind)
  return { id: r.id, userId: r.user_id, at: r.at, kind, kindName: kindWords(kind), model: modelOf(names, r.model), failure, what: failureWords(failure) }
}

const calledKind = (name: string): Called => ({ name, label: kindWords(name) })

type Stretch = Pick<WeekRange, "from" | "to">

/** Whose runs: some accounts', or everyone's a finding of a week is about. */
type Whose = { readonly users: readonly string[] } | { readonly week: string; readonly finding: string }

async function readRuns(range: Stretch, whose: Whose, limit = MAX_RUNS): Promise<{ readonly total: number; readonly runs: readonly FailedRun[] }> {
  const of = "users" in whose ? { p_users: [...whose.users] } : { p_users: null, p_week: whose.week, p_finding: whose.finding }
  const [{ data, error }, names] = await Promise.all([supabase.rpc("analytics_failed_runs", { p_from: range.from, p_to: range.to, p_limit: limit, ...of }), readNames()])
  if (error) throw new Error(`[weekly] the failed runs could not be read: ${error.message}`)
  const answer = data as { total?: number; runs?: readonly RunRow[] } | null
  return { total: Number(answer?.total ?? 0), runs: (answer?.runs ?? []).map((r) => runOf(r, names)) }
}

/** The newest failed runs of some accounts in a stretch of time. */
export async function readFailedRuns(range: Stretch, people: readonly string[], limit: number): Promise<readonly FailedRun[]> {
  return people.length === 0 ? [] : (await readRuns(range, { users: people }, limit)).runs
}

export interface ModelCount {
  readonly kind: string
  readonly model: string
  readonly runs: number
  readonly failed: number
}

/** The company's own accounts: what they run and how it fails says nothing of the customers. */
const OWN_ACCOUNTS = "internal"

/** All runs of the week by model and kind: the customers', and those of accounts that are gone. */
async function readModelCounts(range: WeekRange): Promise<readonly ModelCount[]> {
  const rows = await readAll({
    source: "model_days", select: "day,lane,kind,model,account,runs,failed", order: ["day", "lane", "kind", "model", "account"], since: range.week, until: range.to.slice(0, 10),
  })
  const byKey = new Map<string, ModelCount>()
  for (const r of rows) {
    if (r.account === OWN_ACCOUNTS) continue
    const kind = String(r.kind)
    // Counted by the names known then; told as its failed runs are, so they are counted together.
    const model = modelAsServed(String(r.model))
    const key = `${kind}\u0000${model}`
    const was = byKey.get(key)
    byKey.set(key, { kind, model, runs: (was?.runs ?? 0) + Number(r.runs ?? 0), failed: (was?.failed ?? 0) + Number(r.failed ?? 0) })
  }
  return [...byKey.values()]
}

type Of = (r: { readonly kind: string; readonly model: string }) => string
type Naming = (name: string) => string

const asItIs: Naming = (name) => name

function mostCommon<T>(list: readonly T[]): T | null {
  const counts = new Map<T, number>()
  for (const x of list) counts.set(x, (counts.get(x) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

const MOSTLY = 2
const GROUPS = 8

/** The failed runs in groups, with how many runs each group had in all. A group is filtered by its name and read by its label. */
export function groupsOf(runs: readonly FailedRun[], counts: readonly ModelCount[], of: Of, other: Of, label: Naming = asItIs, otherLabel: Naming = asItIs): readonly FailureGroup[] {
  const groups = new Map<string, FailedRun[]>()
  for (const r of runs) {
    const list = groups.get(of(r))
    if (list) list.push(r)
    else groups.set(of(r), [r])
  }
  return [...groups]
    .sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
    .slice(0, GROUPS)
    .map(([name, list]): FailureGroup => {
      const all = counts.filter((c) => of(c) === name)
      const common = mostCommon(list.map((r) => r.failure))
      const others = new Map<string, number>()
      for (const r of list) others.set(other(r), (others.get(other(r)) ?? 0) + 1)
      return {
        name,
        label: label(name),
        // A name that became known since the days were counted is in them under another: never fewer than are shown.
        runs: Math.max(list.length, all.reduce((sum, c) => sum + c.runs, 0)),
        failed: Math.max(list.length, all.reduce((sum, c) => sum + c.failed, 0)),
        commonFailure: common === null ? null : failureWords(common),
        mostlyWith: [...others].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MOSTLY).map(([n]) => ({ name: n, label: otherLabel(n) })),
      }
    })
}

const HALF = 0.5
const MOST = 0.6
const HOURS = 4
const HOUR_MS = 3_600_000

/** The four hours most of the failures were in; null when they are spread. */
export function busiestHours(runs: readonly FailedRun[]): { readonly from: string; readonly to: string; readonly share: number } | null {
  if (runs.length < 5) return null
  const times = runs.map((r) => Date.parse(r.at)).sort((a, b) => a - b)
  let best = { start: 0, count: 0 }
  let from = 0
  times.forEach((t, i) => {
    while (t - (times[from] ?? t) > HOURS * HOUR_MS) from += 1
    if (i - from + 1 > best.count) best = { start: times[from] ?? t, count: i - from + 1 }
  })
  const share = best.count / times.length
  return share >= HALF ? { from: new Date(best.start).toISOString(), to: new Date(best.start + HOURS * HOUR_MS).toISOString(), share } : null
}

const ALSO_FAILED = 0.15
/** Fewer than this are a few failures, not a pattern. */
const MIN_FAILURES = 5

/** The share of all runs of the week that failed. */
function failureRate(counts: readonly ModelCount[]): number | null {
  const all = counts.reduce((sum, c) => sum + c.runs, 0)
  return all > 0 ? counts.reduce((sum, c) => sum + c.failed, 0) / all : null
}

interface StandsOut {
  readonly name: string
  readonly its: readonly FailedRun[]
  /** How often everything else failed. */
  readonly othersRate: number
}

/** The one most of the failures were with, when its own runs fail more often than the rest; null when there is none. */
function standsOut(runs: readonly FailedRun[], counts: readonly ModelCount[], of: Of): StandsOut | null {
  const name = mostCommon(runs.map(of).filter((n) => !NO_ONE_NAME.has(n)))
  if (name === null) return null
  const its = runs.filter((r) => of(r) === name)
  if (its.length < MIN_FAILURES || its.length / runs.length < MOST) return null
  const ownRate = failureRate(counts.filter((c) => of(c) === name))
  const othersRate = failureRate(counts.filter((c) => of(c) !== name)) ?? 0
  return ownRate !== null && ownRate > othersRate ? { name, its, othersRate } : null
}

/**
 * What the failures look like, from how they fall: one model over several
 * kinds of run, one kind over several models, or one stretch of hours. Said as
 * what it looks like, never as the cause; and of a model or a kind only when
 * everyone's runs with it fail more often than the rest do.
 */
export function verdictOf(runs: readonly FailedRun[], counts: readonly ModelCount[]): Verdict {
  const unclear: Verdict = {
    kind: "unclear",
    title: { en: "The failures are spread out.", he: "הכישלונות מפוזרים." },
    text: { en: "No one model and no one kind of run stands out.", he: "אין מודל אחד או סוג הרצה אחד שבולט." },
    ran: null,
  }
  if (runs.length === 0) return unclear
  const model = standsOut(runs, counts, (r) => r.model)
  const modelRuns = model?.its ?? []
  const kindsOfModel = new Set(modelRuns.map((r) => r.kind)).size
  if (model && (kindsOfModel >= 2 || model.othersRate < ALSO_FAILED)) {
    return {
      kind: "model",
      title: { en: "Looks like a problem of one model.", he: "נראה כמו בעיה במודל אחד." },
      text: {
        en: `${modelRuns.length} of the ${runs.length} failures were with ${model.name}${kindsOfModel >= 2 ? `, in ${kindsOfModel} kinds of run` : ""}.`,
        he: `${modelRuns.length} מתוך ${runs.length} הכישלונות היו עם ${model.name}${kindsOfModel >= 2 ? `, ב־${kindsOfModel} סוגי הרצות` : ""}.`,
      },
      ran: null,
    }
  }
  const kind = standsOut(runs, counts, (r) => r.kind)
  const kindRuns = kind?.its ?? []
  const modelsOfKind = new Set(kindRuns.map((r) => r.model)).size
  if (kind && modelsOfKind >= 2) {
    return {
      kind: "kind",
      title: { en: "Looks like a problem of one kind of run.", he: "נראה כמו בעיה בסוג הרצה אחד." },
      text: {
        en: `${kindRuns.length} of the ${runs.length} failures were in ${kindWords(kind.name)}, with ${modelsOfKind} different models.`,
        he: `${kindRuns.length} מתוך ${runs.length} הכישלונות היו ברכיב "${kindWords(kind.name)}", עם ${modelsOfKind} מודלים שונים.`,
      },
      ran: calledKind(kind.name),
    }
  }
  const hours = busiestHours(runs)
  if (hours) {
    const share = Math.round(hours.share * 100)
    return {
      kind: "one-moment",
      title: { en: "Most of it was in a few hours.", he: "רוב הכישלונות היו בתוך כמה שעות." },
      text: { en: `${share}% of the failures were within ${HOURS} hours.`, he: `${share} אחוז מהכישלונות היו בתוך ${HOURS} שעות.` },
      ran: null,
    }
  }
  return unclear
}

export interface FailuresQuery {
  readonly model?: string
  readonly kind?: string
  readonly page: number
  readonly pageSize: number
}

/** The failed runs of everyone a finding of a week is about, in groups and one by one. */
export async function readFailures(range: WeekRange, finding: string, q: FailuresQuery): Promise<Failures> {
  const [{ total, runs }, counts] = await Promise.all([readRuns(range, { week: range.week, finding }), readModelCounts(range)])
  const byModel = groupsOf(runs, counts, (r) => r.model, (r) => r.kind, asItIs, kindWords)
  const byKind = groupsOf(runs, counts, (r) => r.kind, (r) => r.model, kindWords)
  const asked = runs.filter((r) => (q.model === undefined || r.model === q.model) && (q.kind === undefined || r.kind === q.kind))
  return {
    total: q.model === undefined && q.kind === undefined ? total : asked.length,
    truncated: total > runs.length,
    verdict: verdictOf(runs, counts),
    byModel,
    byKind,
    runs: asked.slice(q.page * q.pageSize, (q.page + 1) * q.pageSize),
  }
}

// ── One person ───────────────────────────────────────────────────────────────

export interface Thing {
  readonly at: string
  readonly what: "step" | "page" | "run" | "workflow" | "share"
  /** In words: "Ran Generate video, and it failed". */
  readonly words: Words
  /** The run's id, where it is one. */
  readonly run: string | null
  readonly model: string | null
  /** The kind of run the words name. */
  readonly ran: Called | null
}

interface ThingRow {
  readonly at: string
  readonly what: Thing["what"]
  readonly name: string | null
  readonly run: string | null
  readonly kind: string | null
  readonly model: string | null
  readonly status: string | null
  readonly error: string | null
}

const STEPS: Readonly<Record<string, Words>> = {
  signup: { en: "Signed up", he: "הרשמה" },
  login: { en: "Signed in", he: "כניסה לחשבון" },
  credits_claimed: { en: "Took the free credits", he: "קבלת הקרדיטים החינמיים" },
  first_generation: { en: "Made a first generation", he: "ההרצה הראשונה" },
  checkout_started: { en: "Opened the payment page", he: "פתיחת דף התשלום" },
  paid: { en: "Paid", he: "תשלום" },
  onboarding_answer: { en: "Answered the welcome question", he: "תשובה לשאלת הפתיחה" },
  pricing_opened: { en: "Opened the pricing", he: "פתיחת המחירון" },
}

/** A message to the assistant is a run like any other, and reads as what it is. */
const MESSAGE = "copilot-turn"
/** A run whose kind nobody wrote down. */
const NO_KIND = "run"

function messageWords(status: string | null): Words {
  return status === "failed"
    ? { en: "Wrote to the assistant, and got no answer", he: "הודעה לעוזר שלא קיבלה תשובה" }
    : { en: "Wrote to the assistant", he: "הודעה לעוזר" }
}

function runWords(r: ThingRow): Words {
  if (r.kind === MESSAGE) return messageWords(r.status)
  const name = kindWords(r.kind ?? NO_KIND)
  if (r.status === "failed") {
    const why = failureWords(failureKindOf("failed", r.error))
    return { en: `Ran ${name}, and it failed: ${why.en}`, he: `הרצה של "${name}" שנכשלה: ${why.he}` }
  }
  if (r.status === "completed") return { en: `Ran ${name}, and it came out well`, he: `הרצה של "${name}" שיצאה טוב` }
  if (r.status === "cancelled") return { en: `Ran ${name}, and it was stopped`, he: `הרצה של "${name}" שנעצרה` }
  return { en: `Ran ${name}, not ended yet`, he: `הרצה של "${name}" שעוד לא הסתיימה` }
}

/** An address inside Hebrew, so that a slash at its end stays at its end. */
const leftToRight = (text: string): string => `\u2066${text}\u2069`

export function thingWords(r: ThingRow): Words {
  switch (r.what) {
    case "step":
      return STEPS[r.name ?? ""] ?? { en: r.name ?? "A step", he: r.name ?? "צעד" }
    case "run":
      return runWords(r)
    case "workflow":
      return r.kind === "template" ? { en: "Started a workflow from a template", he: "התחלת תהליך מתבנית" } : { en: "Saved a new workflow", he: "שמירת תהליך חדש" }
    case "share":
      return { en: "Shared a result", he: "שיתוף של תוצאה" }
    case "page":
      return r.kind === "editor" ? { en: "Opened the editor", he: "פתיחת העורך" } : { en: `Opened ${r.name ?? "a page"}`, he: r.name === null ? "פתיחת דף" : `פתיחת הדף ${leftToRight(r.name)}` }
  }
}

/** A thing as it may be told: its kind and its model only when they are known ones, and `outside` the admin's own screens its page by known words. */
function knownThing(r: ThingRow, names: Names, outside: boolean): ThingRow {
  if (r.what === "run") return { ...r, kind: r.kind === null ? null : named(names.kinds, r.kind), model: r.model === null ? null : modelOf(names, r.model) }
  return r.what === "page" && outside && r.name !== null ? { ...r, name: toldPage(r.name) } : r
}

function thingOf(r: ThingRow, names: Names, outside: boolean): Thing {
  const known = knownThing(r, names, outside)
  const ran = r.what === "run" && known.kind !== MESSAGE ? calledKind(known.kind ?? NO_KIND) : null
  return { at: r.at, what: r.what, words: thingWords(known), run: r.run, model: known.model, ran }
}

/** The same page opened again and again is one line. */
function withoutRepeats(things: readonly Thing[]): readonly Thing[] {
  return things.filter((t, i) => {
    const before = things[i - 1]
    return !(t.what === "page" && before?.what === "page" && before.words.en === t.words.en)
  })
}

export interface Timeline {
  readonly things: readonly Thing[]
  /** How many there are in all, repeats of a page too. */
  readonly total: number
  /** There are more after these. */
  readonly truncated: boolean
}

const TIMELINE_PAGE = 500

/** What one account did, in order. `outside` the admin's own screens its pages are told by known words. */
export async function readTimeline(userId: string, range: Stretch, page = 0, pageSize = TIMELINE_PAGE, outside = false): Promise<Timeline> {
  const [{ data, error }, names] = await Promise.all([
    supabase.rpc("analytics_person_timeline", { p_user: userId, p_from: range.from, p_to: range.to, p_limit: pageSize, p_offset: page * pageSize }),
    readNames(),
  ])
  if (error) throw new Error(`[weekly] what the account did could not be read: ${error.message}`)
  const answer = data as { total?: number; things?: readonly ThingRow[] } | null
  const total = Number(answer?.total ?? 0)
  return { things: withoutRepeats((answer?.things ?? []).map((r) => thingOf(r, names, outside))), total, truncated: total > (page + 1) * pageSize }
}

/** The last thing each of some accounts did in a week. `outside` as above. */
export async function readLastThings(userIds: readonly string[], range: WeekRange, outside = false): Promise<ReadonlyMap<string, Thing>> {
  if (userIds.length === 0) return new Map()
  const [{ data, error }, names] = await Promise.all([supabase.rpc("analytics_last_things", { p_users: userIds, p_from: range.from, p_to: range.to }), readNames()])
  if (error) throw new Error(`[weekly] the last things could not be read: ${error.message}`)
  return new Map(Object.entries((data ?? {}) as Record<string, ThingRow>).map(([id, row]) => [id, thingOf(row, names, outside)]))
}
