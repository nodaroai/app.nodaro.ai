import type Stripe from "stripe"
import { isActivity, type BalanceRow } from "../facts/money.js"

/**
 * Stripe's own totals for a stretch of time (its "balance change from
 * activity" report), and ours from the movements we keep, category by
 * category. They are worked out apart, so when they agree to the cent nothing
 * is missing and nothing is counted twice. Asking for a report makes Stripe
 * work one out; nothing of the account is changed.
 */

export const REPORT_TYPE = "balance_change_from_activity.summary.1"
const POLL_MS = 3_000
const POLL_LIMIT = 120
const DOWNLOAD_TIMEOUT_MS = 60_000

export interface CategoryTotal {
  readonly category: string
  readonly currency: string
  readonly count: number
  readonly grossMinor: number
  readonly feeMinor: number
  readonly netMinor: number
}

/** The cells of a line of CSV, quotes and all. */
export function csvCells(line: string): string[] {
  const cells: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted && ch === '"' && line[i + 1] === '"') {
      cell += '"'
      i += 1
    } else if (ch === '"') quoted = !quoted
    else if (ch === "," && !quoted) {
      cells.push(cell)
      cell = ""
    } else cell += ch
  }
  return [...cells, cell]
}

/** "1234.50" is 123450 of the smallest unit, without the error of multiplying a fraction. */
export function minorOf(amount: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?\d*$/.exec(amount.trim())
  if (!match) throw new Error(`[analytics] "${amount.slice(0, 20)}" in Stripe's report is not an amount`)
  const [, sign, whole = "0", part = ""] = match
  const minor = Number(whole) * 100 + Number(part.padEnd(2, "0"))
  return sign === "-" ? 0 - minor : minor
}

const COLUMNS = ["reporting_category", "currency", "count", "gross", "fee", "net"] as const

/** The report's rows. Its own line of totals is left out: what adds up is compared, not copied. */
export function parseReport(csv: string): readonly CategoryTotal[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "")
  const head = csvCells(lines[0] ?? "")
  const at = COLUMNS.map((name) => head.indexOf(name))
  if (at.some((i) => i < 0)) throw new Error("[analytics] Stripe's report does not have the columns expected of it")
  return lines.slice(1).flatMap((line): CategoryTotal[] => {
    const cells = csvCells(line)
    const [category = "", currency = "", count = "0", gross = "0", fee = "0", net = "0"] = at.map((i) => cells[i] ?? "")
    if (category === "" || category === "total") return []
    return [{ category, currency: currency.toLowerCase(), count: Number(count), grossMinor: minorOf(gross), feeMinor: minorOf(fee), netMinor: minorOf(net) }]
  })
}

/** Our totals of the same stretch, from the movements we keep. */
export function ourTotals(rows: readonly BalanceRow[], fromIso: string, toIso: string): readonly CategoryTotal[] {
  const from = Date.parse(fromIso)
  const to = Date.parse(toIso)
  const groups = new Map<string, CategoryTotal>()
  for (const r of rows) {
    const at = Date.parse(r.created_at)
    if (!isActivity(r.reporting_category) || at < from || at >= to) continue
    const key = `${r.reporting_category} ${r.currency}`
    const t = groups.get(key) ?? { category: r.reporting_category, currency: r.currency, count: 0, grossMinor: 0, feeMinor: 0, netMinor: 0 }
    groups.set(key, { ...t, count: t.count + 1, grossMinor: t.grossMinor + r.amount_minor, feeMinor: t.feeMinor + r.fee_minor, netMinor: t.netMinor + r.net_minor })
  }
  return [...groups.values()]
}

export interface CategoryDifference {
  readonly category: string
  readonly currency: string
  readonly oursMinor: number
  readonly theirsMinor: number
}

export interface TotalsComparison {
  readonly ok: boolean
  readonly oursNetMinor: number
  readonly theirsNetMinor: number
  /** The categories that differ, in what stayed of them or in how many there were. */
  readonly differences: readonly CategoryDifference[]
}

const netOf = (rows: readonly CategoryTotal[]): number => rows.reduce((sum, r) => sum + r.netMinor, 0)

export function compareTotals(ours: readonly CategoryTotal[], theirs: readonly CategoryTotal[]): TotalsComparison {
  const key = (t: CategoryTotal) => `${t.category} ${t.currency}`
  const mine = new Map(ours.map((t) => [key(t), t]))
  const stripe = new Map(theirs.map((t) => [key(t), t]))
  const differences = [...new Set([...mine.keys(), ...stripe.keys()])].sort().flatMap((k): CategoryDifference[] => {
    const a = mine.get(k)
    const b = stripe.get(k)
    const same = (a?.grossMinor ?? 0) === (b?.grossMinor ?? 0) && (a?.feeMinor ?? 0) === (b?.feeMinor ?? 0) && (a?.netMinor ?? 0) === (b?.netMinor ?? 0) && (a?.count ?? 0) === (b?.count ?? 0)
    if (same) return []
    const any = (a ?? b) as CategoryTotal
    return [{ category: any.category, currency: any.currency, oursMinor: a?.netMinor ?? 0, theirsMinor: b?.netMinor ?? 0 }]
  })
  return { ok: differences.length === 0, oursNetMinor: netOf(ours), theirsNetMinor: netOf(theirs), differences }
}

export interface ReportDeps {
  readonly stripe: Stripe
  readonly apiKey: string
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>
  readonly sleep?: (ms: number) => Promise<void>
}

/** Until when Stripe's report has everything, in seconds. */
export async function reportDataEnd(stripe: Stripe): Promise<number> {
  return (await stripe.reporting.reportTypes.retrieve(REPORT_TYPE)).data_available_end
}

/** Stripe's totals of a stretch of time. */
export async function stripeTotals(from: number, to: number, deps: ReportDeps): Promise<readonly CategoryTotal[]> {
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  const fetch = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
  let run = await deps.stripe.reporting.reportRuns.create({ report_type: REPORT_TYPE, parameters: { interval_start: from, interval_end: to } })
  for (let i = 0; i < POLL_LIMIT && run.status === "pending"; i++) {
    await sleep(POLL_MS)
    run = await deps.stripe.reporting.reportRuns.retrieve(run.id)
  }
  if (run.status !== "succeeded" || !run.result?.url) throw new Error(`[analytics] Stripe's report is ${run.status}${run.error ? `: ${run.error.slice(0, 200)}` : ""}`)
  const res = await fetch(run.result.url, { headers: { authorization: `Bearer ${deps.apiKey}` }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`[analytics] Stripe's report could not be read: ${res.status}`)
  return parseReport(await res.text())
}
