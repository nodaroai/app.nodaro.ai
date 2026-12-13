/**
 * Admin → Content Check: the reports' answers in the wire's names
 * (`ee/routes/admin-content-check.ts` serves them). The reports are read by
 * migration 929's functions; every reader here is tolerant of any shape (a
 * missing or malformed value is its empty form).
 */
import type { ContentCheckDecision, ContentCheckError, ContentCheckHook, ContentCheckSupplier } from "../../lib/content-check.js"
import { CONTENT_CHECK_DECISIONS, CONTENT_CHECK_HOOKS, CONTENT_CHECK_SUPPLIERS } from "./content-check-admin.js"

const CHECK_ERROR_SET: Record<ContentCheckError, true> = { threw: true, timed_out: true, malformed: true }
/** Why a check gave no usable answer (the record's `check_error`). */
export const CONTENT_CHECK_ERRORS = Object.keys(CHECK_ERROR_SET) as [ContentCheckError, ...ContentCheckError[]]
const CHECK_ERRORS = CONTENT_CHECK_ERRORS

/** The checker's own verdict, as the record keeps it. */
export type ContentCheckVerdictWord = "pass" | "block"
const VERDICTS: readonly ContentCheckVerdictWord[] = ["pass", "block"]

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === "string" ? v : null)
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v
  return typeof n === "number" && Number.isFinite(n) ? n : null
}
const int = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0))
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null)
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null)
const review = (v: unknown): "correct" | "wrong" | null => oneOf(["correct", "wrong"] as const, v)

/** Counts per decision, every decision present. */
export type DecisionCounts = Record<ContentCheckDecision, number>
const zeroCounts = (): DecisionCounts => Object.fromEntries(CONTENT_CHECK_DECISIONS.map((d) => [d, 0])) as DecisionCounts

export interface ContentCheckSummary {
  total: number
  byDecision: DecisionCounts
  byHook: Record<ContentCheckHook, { total: number; byDecision: DecisionCounts; medianLatencyMs: number | null }>
  skipped: number
  /** skipped / total, 0 to 1; null with no checks. */
  skippedShare: number | null
  /** Skipped because the check could not answer (the run went on). */
  skippedWithError: number
  /** What the checks cost upstream, as the checker recorded it, in the supplier's own unit. */
  providerCredits: number
  reviewed: { correct: number; wrong: number }
  severe: number
}

export function contentCheckSummaryOf(data: unknown): ContentCheckSummary {
  const d = isRec(data) ? data : {}
  const byDecision = zeroCounts()
  const byHook = Object.fromEntries(CONTENT_CHECK_HOOKS.map((h) => [h, { total: 0, byDecision: zeroCounts(), medianLatencyMs: null as number | null }])) as ContentCheckSummary["byHook"]
  for (const row of Array.isArray(d.counts) ? d.counts : []) {
    if (!isRec(row)) continue
    const hook = oneOf(CONTENT_CHECK_HOOKS, row.hook)
    const decision = oneOf(CONTENT_CHECK_DECISIONS, row.decision)
    const n = int(row.count)
    if (!hook || !decision) continue
    byDecision[decision] += n
    byHook[hook].byDecision[decision] += n
    byHook[hook].total += n
  }
  const latency = isRec(d.median_latency_ms) ? d.median_latency_ms : {}
  for (const hook of CONTENT_CHECK_HOOKS) {
    const ms = num(latency[hook])
    byHook[hook].medianLatencyMs = ms === null ? null : Math.round(ms)
  }
  const total = CONTENT_CHECK_DECISIONS.reduce((sum, k) => sum + byDecision[k], 0)
  return {
    total,
    byDecision,
    byHook,
    skipped: byDecision.skipped,
    skippedShare: total > 0 ? byDecision.skipped / total : null,
    skippedWithError: int(d.skipped_with_error),
    providerCredits: num(d.provider_credits) ?? 0,
    reviewed: { correct: int(d.reviewed_correct), wrong: int(d.reviewed_wrong) },
    severe: int(d.severe),
  }
}

export interface ContentCheckDay {
  /** yyyy-mm-dd, in the time zone asked. */
  day: string
  counts: DecisionCounts
}

export function contentCheckDailyOf(data: unknown): ContentCheckDay[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row) => {
    if (!isRec(row)) return []
    const day = str(row.day)
    if (day === null) return []
    const counts = zeroCounts()
    for (const decision of CONTENT_CHECK_DECISIONS) counts[decision] = int(row[decision])
    return [{ day, counts }]
  })
}

/**
 * What decided a check (migration 950), as the admin pages show it: the
 * item's index among the items the check was asked about (0 for the first:
 * a request's texts, then its pictures, then its videos), what it was, and
 * the request field it came from. `kind` and `role` are null on a record
 * written before they were kept. Read beside the report functions, by check
 * id (`lib/content-check-audit.ts` `readDecidingItems`), never by them.
 */
export interface ContentCheckDecidingItemView {
  index: number
  kind: "text" | "image" | "video" | null
  role: string | null
}

export interface ContentCheckListRow {
  id: string
  createdAt: string
  hook: ContentCheckHook
  supplier: ContentCheckSupplier
  model: string | null
  jobType: string | null
  jobId: string | null
  userId: string | null
  email: string | null
  mode: string
  decision: ContentCheckDecision
  severe: boolean
  /** Why the check gave no answer, on a blocked or skipped row. */
  checkError: ContentCheckError | null
  textReplaced: boolean | null
  level: string | null
  checkerVerdict: ContentCheckVerdictWord | null
  itemsChecked: number | null
  latencyMs: number | null
  skipReason: string | null
  chargeKept: boolean | null
  review: "correct" | "wrong" | null
  reviewedAt: string | null
  /** Set by the route, when the record names a deciding item and the read of it succeeded. */
  decidingItem?: ContentCheckDecidingItemView
}

export interface ContentCheckList {
  total: number
  rows: ContentCheckListRow[]
}

function listRowOf(row: Rec): ContentCheckListRow | null {
  const id = str(row.id)
  const hook = oneOf(CONTENT_CHECK_HOOKS, row.hook)
  const supplier = oneOf(CONTENT_CHECK_SUPPLIERS, row.supplier)
  const decision = oneOf(CONTENT_CHECK_DECISIONS, row.decision)
  if (id === null || !hook || !supplier || !decision) return null
  return {
    id,
    createdAt: str(row.created_at) ?? "",
    hook,
    supplier,
    model: str(row.model),
    jobType: str(row.job_type),
    jobId: str(row.job_id),
    userId: str(row.user_id),
    email: str(row.email),
    mode: str(row.mode) ?? "",
    decision,
    severe: row.severe === true,
    checkError: oneOf(CHECK_ERRORS, row.check_error),
    textReplaced: bool(row.text_replaced),
    level: str(row.level),
    checkerVerdict: oneOf(VERDICTS, row.checker_verdict),
    itemsChecked: num(row.items_checked),
    latencyMs: num(row.latency_ms),
    skipReason: str(row.skip_reason),
    chargeKept: bool(row.charge_kept),
    review: review(row.review),
    reviewedAt: str(row.reviewed_at),
  }
}

export function contentCheckListOf(data: unknown): ContentCheckList {
  const d = isRec(data) ? data : {}
  return {
    total: int(d.total),
    rows: Array.isArray(d.rows) ? d.rows.flatMap((r) => (isRec(r) ? [listRowOf(r)].filter((x): x is ContentCheckListRow => x !== null) : [])) : [],
  }
}

/** The range's distinct models (the page's model filter). */
export function contentCheckModelsOf(data: unknown): string[] {
  return Array.isArray(data) ? data.filter((m): m is string => typeof m === "string") : []
}

export interface ContentCheckAccount {
  userId: string
  email: string | null
  /** Checks that flagged a run (would block, would rewrite, rewritten, blocked). */
  flagged: number
  /** The runs those checks flagged (a run with two flagged checks is one). */
  flaggedRuns: number
  /** The account's runs checked in the range, flagged or not. */
  runs: number
  lastAt: string | null
}

export function contentCheckAccountsOf(data: unknown): ContentCheckAccount[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row) => {
    if (!isRec(row)) return []
    const userId = str(row.user_id)
    if (userId === null) return []
    return [{ userId, email: str(row.email), flagged: int(row.flagged), flaggedRuns: int(row.flagged_runs), runs: int(row.runs), lastAt: str(row.last_at) }]
  })
}

export interface ContentCheckJobRow {
  id: string
  createdAt: string
  hook: ContentCheckHook
  supplier: ContentCheckSupplier
  model: string | null
  mode: string
  decision: ContentCheckDecision
  severe: boolean
  checkError: ContentCheckError | null
  level: string | null
  checkerVerdict: ContentCheckVerdictWord | null
  itemsChecked: number | null
  latencyMs: number | null
  skipReason: string | null
  /** The checker's named signals for this check (short words and figures), or null. */
  signals: Record<string, number | string> | null
  review: "correct" | "wrong" | null
  /** Set by the route, when the record names a deciding item and the read of it succeeded. */
  decidingItem?: ContentCheckDecidingItemView
}

/** A row's signals: an object of short words and figures; anything else is dropped. */
function signalsOf(v: unknown): Record<string, number | string> | null {
  if (!isRec(v)) return null
  const kept = Object.entries(v).filter((e): e is [string, number | string] => typeof e[1] === "string" || (typeof e[1] === "number" && Number.isFinite(e[1])))
  return kept.length > 0 ? Object.fromEntries(kept) : null
}

export function contentCheckJobRowsOf(data: unknown): ContentCheckJobRow[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((raw) => {
    if (!isRec(raw)) return []
    const row = listRowOf(raw)
    if (!row) return []
    return [{
      id: row.id,
      createdAt: row.createdAt,
      hook: row.hook,
      supplier: row.supplier,
      model: row.model,
      mode: row.mode,
      decision: row.decision,
      severe: row.severe,
      checkError: row.checkError,
      level: row.level,
      checkerVerdict: row.checkerVerdict,
      itemsChecked: row.itemsChecked,
      latencyMs: row.latencyMs,
      skipReason: row.skipReason,
      signals: signalsOf(raw.signals),
      review: row.review,
    }]
  })
}

export interface ContentCheckReview {
  id: string
  review: "correct" | "wrong" | null
  reviewedBy: string | null
  reviewedAt: string | null
}

/** The review function's answer; null when no row of this environment has the id. */
export function contentCheckReviewOf(data: unknown): ContentCheckReview | null {
  if (!isRec(data)) return null
  const id = str(data.id)
  if (id === null) return null
  return { id, review: review(data.review), reviewedBy: str(data.reviewed_by), reviewedAt: str(data.reviewed_at) }
}
