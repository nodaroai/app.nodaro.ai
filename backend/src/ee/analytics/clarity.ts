import { supabase } from "../../lib/supabase.js"
import { redactPath } from "../journey/arrival.js"
import { isOwnHost } from "../journey/channel.js"
import { withoutNames } from "./plain-words.js"
import { toldWords } from "./tag-words.js"

/**
 * The recording tool's own totals (Microsoft Clarity's Data Export API), once
 * a day: sessions, dead and rage clicks, quick backs and errors per page,
 * source, channel and device. It answers for the last one to three days only,
 * ten requests a day, and never with a person: whoever wants to watch somebody
 * opens the recordings. Four requests a night leave six for questions.
 *
 * Its numbers stay beside ours, never mixed in: it counts visits its own way.
 */

const ENDPOINT = "https://www.clarity.ms/export-data/api/v1/project-live-insights"
const REQUEST_TIMEOUT_MS = 60_000
const DAY_MS = 86_400_000

export const CLARITY_DIMENSIONS = { page: "URL", source: "Source", channel: "Channel", device: "Device" } as const
export type ClarityDimension = keyof typeof CLARITY_DIMENSIONS

export interface ClarityRow {
  readonly day: string
  readonly dimension: ClarityDimension
  readonly key: string
  readonly sessions: number
  readonly bot_sessions: number
  readonly users: number
  readonly dead_click_sessions: number
  readonly rage_click_sessions: number
  readonly quick_back_sessions: number
  readonly error_sessions: number
  readonly scroll_depth: number | null
  readonly active_seconds: number
}

type Information = Readonly<Record<string, unknown>>

interface Metric {
  readonly metricName: string
  readonly information: readonly Information[]
}

/** A field by its name whatever its capitals: the API's own spelling differs from page to page of its guide. */
function fieldOf(row: Information, ...names: readonly string[]): unknown {
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  return Object.entries(row).find(([name]) => wanted.has(name.toLowerCase()))?.[1]
}

const numberOf = (value: unknown): number => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const MAX_KEY = 300
const NO_KEY = "(none)"

/** A page as its host and path, as our own pages are kept (journey/arrival.ts, migration 874): no query, no fragment, no id or token of anything, no name somebody gave. Of another site, no page at all: its address is somebody's words. */
export function pageKey(raw: string): string {
  try {
    const url = new URL(raw)
    if (!isOwnHost(url.hostname)) return NO_KEY
    const path = withoutNames(redactPath(url.pathname))
      .split("/")
      .map((part) => {
        const plain = part.replace(UUID, ":id")
        return plain === "…" || /^\d+$/.test(plain) ? ":id" : plain
      })
      .join("/")
    return `${url.host}${path.length > 1 ? path.replace(/\/+$/, "") : path}`.slice(0, MAX_KEY)
  } catch {
    return NO_KEY
  }
}

function keyOf(dimension: ClarityDimension, row: Information): string {
  const raw = fieldOf(row, CLARITY_DIMENSIONS[dimension])
  const text = typeof raw === "string" ? raw.trim() : ""
  if (text === "") return NO_KEY
  if (dimension === "page") return pageKey(text)
  // A source is whatever a link said; a channel and a device are the tool's own words, as far as they are known ones.
  return toldWords(dimension === "source" ? text.toLowerCase().replace(/\s+/g, "-") : text.toLowerCase())
}

/** Sessions a thing happened in: how many sessions there were and the share of them it happened in. */
function sessionsWith(row: Information): number {
  const share = numberOf(fieldOf(row, "sessionsWithMetricPercentage"))
  return Math.round((numberOf(fieldOf(row, "sessionsCount")) * share) / 100)
}

type Counts = Omit<ClarityRow, "day" | "dimension" | "key" | "scroll_depth"> & { readonly scrollSum: number; readonly scrollRows: number }

const EMPTY: Counts = {
  sessions: 0, bot_sessions: 0, users: 0, dead_click_sessions: 0, rage_click_sessions: 0, quick_back_sessions: 0, error_sessions: 0, active_seconds: 0, scrollSum: 0, scrollRows: 0,
}

const READ: Readonly<Record<string, (row: Information) => Partial<Counts>>> = {
  Traffic: (row) => ({
    sessions: numberOf(fieldOf(row, "totalSessionCount")),
    bot_sessions: numberOf(fieldOf(row, "totalBotSessionCount")),
    // The API's own field is spelled both ways.
    users: numberOf(fieldOf(row, "distinctUserCount", "distantUserCount")),
  }),
  DeadClickCount: (row) => ({ dead_click_sessions: sessionsWith(row) }),
  RageClickCount: (row) => ({ rage_click_sessions: sessionsWith(row) }),
  QuickbackClick: (row) => ({ quick_back_sessions: sessionsWith(row) }),
  ScriptErrorCount: (row) => ({ error_sessions: sessionsWith(row) }),
  ScrollDepth: (row) => ({ scrollSum: numberOf(fieldOf(row, "averageScrollDepth")), scrollRows: 1 }),
  EngagementTime: (row) => ({ active_seconds: numberOf(fieldOf(row, "activeTime")) }),
}

const NAMES = new Map(Object.keys(READ).map((name) => [name.toLowerCase(), name]))

function add(a: Counts, b: Partial<Counts>): Counts {
  return Object.fromEntries(Object.entries(a).map(([name, value]) => [name, value + (b[name as keyof Counts] ?? 0)])) as unknown as Counts
}

/** What the API answered for one dimension, as rows: pages that differ only by an id are one. */
export function clarityRows(answer: unknown, dimension: ClarityDimension, day: string): readonly ClarityRow[] {
  if (!Array.isArray(answer)) throw new Error("[clarity] the answer is not a list")
  const byKey = new Map<string, Counts>()
  for (const metric of answer as readonly Metric[]) {
    const name = NAMES.get(String(metric?.metricName ?? "").replace(/\s+/g, "").toLowerCase())
    const read = name === undefined ? undefined : READ[name]
    if (!read || !Array.isArray(metric.information)) continue
    for (const row of metric.information) {
      const key = keyOf(dimension, row)
      byKey.set(key, add(byKey.get(key) ?? EMPTY, read(row)))
    }
  }
  return [...byKey].map(([key, { scrollSum, scrollRows, ...counts }]) => ({
    day, dimension, key, ...counts, active_seconds: Math.round(counts.active_seconds), scroll_depth: scrollRows > 0 ? Math.round((scrollSum / scrollRows) * 100) / 100 : null,
  }))
}

export interface ClarityDeps {
  readonly token: string
  readonly now: number
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>
  readonly save?: (rows: readonly ClarityRow[], day: string, dimension: ClarityDimension) => Promise<void>
}

/** A day's totals of a dimension, in place of what was there: first written, then what is not among them removed, so a failure leaves no day without any. */
async function saveRows(rows: readonly ClarityRow[], day: string, dimension: ClarityDimension): Promise<void> {
  const failed = (message: string) => new Error(`[clarity] the totals could not be saved: ${message}`)
  const pulledAt = new Date().toISOString()
  if (rows.length > 0) {
    const { error } = await supabase.from("clarity_days").upsert(rows.map((r) => ({ ...r, pulled_at: pulledAt })), { onConflict: "day,dimension,key" })
    if (error) throw failed(error.message)
  }
  const gone = await supabase.from("clarity_days").delete().eq("day", day).eq("dimension", dimension).neq("pulled_at", pulledAt)
  if (gone.error) throw failed(gone.error.message)
}

/** The last day's totals, dimension by dimension. The first that is refused ends it: the rest would be too. */
export async function pullClarity(deps: ClarityDeps): Promise<{ readonly day: string; readonly rows: number }> {
  const fetch = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
  // It answers for the 24 hours before the call, made in the small hours: the day before.
  const day = new Date(deps.now - DAY_MS).toISOString().slice(0, 10)
  let rows = 0
  for (const dimension of Object.keys(CLARITY_DIMENSIONS) as ClarityDimension[]) {
    const query = new URLSearchParams({ numOfDays: "1", dimension1: CLARITY_DIMENSIONS[dimension] })
    const res = await fetch(`${ENDPOINT}?${query}`, { headers: { authorization: `Bearer ${deps.token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`[clarity] answered ${res.status}${res.status === 429 ? ": today's requests are used up" : res.status === 401 || res.status === 403 ? ": the export token is missing, expired or not allowed" : ""}`)
    const found = clarityRows(await res.json(), dimension, day)
    await (deps.save ?? saveRows)(found, day, dimension)
    rows += found.length
  }
  return { day, rows }
}
