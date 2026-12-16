import { getAuthHeaders } from "@/lib/api"

/**
 * Admin → Content Check's client: `/v1/admin/content-check/*`, typed. The
 * wire types mirror the server's (`backend/src/ee/lib/content-check-admin.ts`,
 * `backend/src/ee/lib/content-check-reports.ts` and
 * `backend/src/ee/routes/admin-content-check.ts`); keep them in step.
 *
 * Content-free like the server: the modes a hook can be set to, and the
 * checker's own settings, are whatever the server answers. A failure becomes
 * a `ContentCheckApiError` with the server's code, message and status, so the
 * page can say the server's own sentence (the 409 of a stale save, the 503
 * while the database lacks the reports).
 *
 * Where the deployment hides its provider details (HIDE_PROVIDER_DETAILS), the
 * server names no supplier and says nothing of what the checks cost upstream:
 * no supplier switches, lists or labels, no `supplier` on a check, no
 * `providerCredits`. It ignores the `supplier` filter and refuses a save that
 * names suppliers (a save without them keeps the stored switches). Those
 * members are optional for that reason; every other server sends them.
 */

export type ContentCheckHook = "request" | "result"
export type ContentCheckSupplier = "alternate-route" | "fal" | "replicate" | "kie"
export type ContentCheckDecision = "pass" | "would_block" | "would_rewrite" | "rewritten" | "blocked" | "skipped"
export type ContentCheckReviewValue = "correct" | "wrong"
/** Why a check gave no usable answer (the record's `check_error`). */
export type ContentCheckError = "threw" | "timed_out" | "malformed"
/** The checker's own verdict, as the record keeps it. */
export type ContentCheckVerdict = "pass" | "block"
/** What a check that cannot answer does to the run, as the registered checker declares it. */
export type ContentCheckFailureEffect = "block" | "continue"

export const CONTENT_CHECK_DECISIONS: readonly ContentCheckDecision[] = ["pass", "would_block", "would_rewrite", "rewritten", "blocked", "skipped"]
export const CONTENT_CHECK_HOOKS: readonly ContentCheckHook[] = ["request", "result"]
export const CONTENT_CHECK_SUPPLIERS: readonly ContentCheckSupplier[] = ["alternate-route", "fal", "replicate", "kie"]

export type ContentCheckSettingField =
  | { key: string; label: string; help?: string; kind: "number"; min?: number; max?: number; integer?: boolean; default: number }
  | { key: string; label: string; help?: string; kind: "select"; options: { value: string; label: string }[]; default: string }
  | { key: string; label: string; help?: string; kind: "boolean"; default: boolean }

export interface ContentCheckSupplierSwitches {
  alternateRoute: boolean
  fal: boolean
  replicate: boolean
  /**
   * The default provider's own request mode (a mode the server offers, `modes`),
   * never the request hook's; its results are never checked. Off until an admin
   * sets it. Absent from an older server: off.
   */
  kie?: string
}

export interface ContentCheckSettings {
  /** A mode the server offers (`modes`). */
  request: string
  result: string
  /** Absent where provider details are hidden, in the answer and in a save to such a server. */
  suppliers?: ContentCheckSupplierSwitches
  /** The checker's own settings, as saved. */
  checker: Record<string, unknown>
}

export interface ContentCheckModeOption {
  value: string
  label: string
  consequence: string
}

export interface ContentCheckSettingsView {
  settings: ContentCheckSettings
  /** null = never saved in this environment. */
  updatedAt: string | null
  environment: string
  /** The registered checker: its settings, what a check that cannot answer does, and the longest wait for an answer. */
  /** `suppliers`: the suppliers it judges (absent from an older server: every one but the default provider). */
  checker: { id: string; settingFields: ContentCheckSettingField[]; onFailure: ContentCheckFailureEffect; maxWaitMs: number; suppliers?: ContentCheckSupplier[] } | null
  /** The checker's settings as a run reads them (saved when it fits, else the default). */
  checkerSettings: Record<string, unknown>
  modes: ContentCheckModeOption[]
  /** Every supplier a check can be recorded for. Absent from an older server. */
  suppliers?: ContentCheckSupplier[]
  /** The suppliers the installed checker does not judge (never asked about them). Absent from an older server. */
  notJudged?: ContentCheckSupplier[]
  /** The suppliers whose results the result hook checks (never the default provider). Absent from an older server. */
  resultSuppliers?: ContentCheckSupplier[]
  /** The names the installed plugin gives the suppliers; a supplier without one keeps its neutral label. */
  supplierLabels?: Partial<Record<ContentCheckSupplier, string>>
  /** Whether the caller may save (a platform operator). */
  canSave: boolean
}

export type DecisionCounts = Record<ContentCheckDecision, number>

export interface ContentCheckSummary {
  total: number
  byDecision: DecisionCounts
  byHook: Record<ContentCheckHook, { total: number; byDecision: DecisionCounts; medianLatencyMs: number | null }>
  skipped: number
  /** 0 to 1; null with no checks. */
  skippedShare: number | null
  /** Skipped because the check could not answer (the run went on). */
  skippedWithError: number
  /** Absent where provider details are hidden. */
  providerCredits?: number
  reviewed: { correct: number; wrong: number }
  severe: number
}

export interface ContentCheckDay {
  day: string
  counts: DecisionCounts
}

/**
 * What decided a check: the item's index among the items the check was asked
 * about (0 for the first: a request's texts, then its pictures, then its
 * videos), what it was, and the request field it came from. `kind` and `role`
 * are null on a record written before they were kept.
 */
export interface ContentCheckDecidingItem {
  index: number
  kind: "text" | "image" | "video" | null
  role: string | null
}

export interface ContentCheckListRow {
  id: string
  createdAt: string
  hook: ContentCheckHook
  /** Absent where provider details are hidden. */
  supplier?: ContentCheckSupplier
  model: string | null
  jobType: string | null
  jobId: string | null
  userId: string | null
  email: string | null
  mode: string
  decision: ContentCheckDecision
  severe: boolean
  checkError: ContentCheckError | null
  textReplaced: boolean | null
  level: string | null
  checkerVerdict: ContentCheckVerdict | null
  itemsChecked: number | null
  latencyMs: number | null
  skipReason: string | null
  chargeKept: boolean | null
  review: ContentCheckReviewValue | null
  reviewedAt: string | null
  /** A blocked result's hold (decided 2026-12-09), when the server read it: the page offers files only when "held"… */
  heldState?: HeldFilesState
  /** …with at least one copy held (a hold whose every file could not be copied, or one finished with the switch off, has none). */
  heldCount?: number
  flaggedAtSec?: number
  /** Present when the check's record names the item that decided it and the server read it. */
  decidingItem?: ContentCheckDecidingItem
}

export interface ContentCheckList {
  total: number
  rows: ContentCheckListRow[]
}

export interface ContentCheckAccount {
  userId: string
  email: string | null
  /** Flagged checks. */
  flagged: number
  /** Runs with at least one flagged check (never more than `runs`). */
  flaggedRuns: number
  /** Runs checked in all. */
  runs: number
  lastAt: string | null
}

export interface ContentCheckJobRow {
  heldState?: HeldFilesState
  heldCount?: number
  flaggedAtSec?: number
  id: string
  createdAt: string
  hook: ContentCheckHook
  /** Absent where provider details are hidden. */
  supplier?: ContentCheckSupplier
  model: string | null
  mode: string
  decision: ContentCheckDecision
  severe: boolean
  checkError: ContentCheckError | null
  level: string | null
  checkerVerdict: ContentCheckVerdict | null
  itemsChecked: number | null
  latencyMs: number | null
  skipReason: string | null
  /** The checker's named signals for this check (short words and figures), or null. */
  signals: Record<string, number | string> | null
  review: ContentCheckReviewValue | null
  /** Present when the check's record names the item that decided it and the server read it. */
  decidingItem?: ContentCheckDecidingItem
}

/** One text a rewritten request sent: the request field it went in, the text, whether the check changed it, and whether it was cut to fit before it was stored. */
export interface ContentCheckSentText {
  role: string
  text: string
  replaced: boolean
  cut: boolean
}

/** The texts one rewritten request check sent in place of the request's own. */
export interface ContentCheckSentTexts {
  checkId: string
  createdAt: string
  texts: ContentCheckSentText[]
}

/** One job's content checks, for the admin job page. */
export interface ContentCheckJobView {
  rows: ContentCheckJobRow[]
  /** The texts each rewritten request sent, oldest first; null when they could not be read. */
  sentTexts: ContentCheckSentTexts[] | null
}

export interface ContentCheckReview {
  id: string
  review: ContentCheckReviewValue | null
  reviewedBy: string | null
  reviewedAt: string | null
}

export interface ContentCheckRange {
  from: string
  to: string
}

/** One page of checks: a filter left out is no filter (the decisions: the four that flag a run). */
export interface ContentCheckListParams extends ContentCheckRange {
  decisions?: readonly ContentCheckDecision[]
  hook?: ContentCheckHook
  supplier?: ContentCheckSupplier
  model?: string
  userId?: string
  severe?: boolean
  disagree?: boolean
  unreviewed?: boolean
  /** Only checks that could not answer. */
  errored?: boolean
  offset: number
  limit: number
}

/** Why a kept charge stayed open the last time it was tried (a fixed code). */
export type StuckChargeReason = "settle_not_landed" | "routed_pending" | "read_failed" | "refund_not_landed"

/** A blocked result whose kept charge has not settled yet (decided 2026-12-10): ids, times, figures — never a text or media. */
export interface StuckCharge {
  checkId: string
  jobId: string
  blockedAt: string
  ageMinutes: number
  /** The credits its open hold holds; null when none is open (the next sweep records its outcome). */
  holdCredits: number | null
  attempts: number
  lastReason: StuckChargeReason | null
  nextRetryAt: string | null
}

/** The stuck charges, and whether the caller may act on them (a platform operator). */
export interface StuckCharges {
  rows: StuckCharge[]
  canAct: boolean
}

/** What an admin's action on a stuck charge did. */
export type StuckChargeOutcome = string

/** Where a blocked result's held files stand (decided 2026-12-09): none held, being held, held, or deleted. */
export type HeldFilesState = "none" | "pending" | "held" | "purged"
export type HeldFileKind = "image" | "video" | "audio" | "other"

/** One held file: its kind and size, never a key or an address. */
export interface HeldFile {
  index: number
  kind: HeldFileKind
  sizeBytes: number | null
  /** Whether a held copy exists (false: it could not be held, and was deleted all the same). */
  held: boolean
  /** The job's own output, or a file its video store kept beside it. */
  from: "output" | "stored"
}

/** A blocked check's held files. */
export function releaseHeldVideo(checkId: string): Promise<{ jobId: string }> {
  return sendData("POST", `/checks/${encodeURIComponent(checkId)}/release`, {})
}

export interface HeldFiles {
  release?: "ready" | "released"
  state: HeldFilesState
  heldUntil: string | null
  purgedAt: string | null
  count: number
  heldCount: number
  files: HeldFile[]
}

/** A request the server answered with a failure: its code and sentence, and the HTTP status. */
export class ContentCheckApiError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = "ContentCheckApiError"
    this.code = code
    this.status = status
  }
}

async function failureFrom(res: Response): Promise<ContentCheckApiError> {
  const payload = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null
  const code = payload?.error?.code
  const message = payload?.error?.message
  return new ContentCheckApiError(
    typeof code === "string" && code !== "" ? code : "http_error",
    typeof message === "string" && message !== "" ? message : `The request failed (HTTP ${res.status}).`,
    res.status,
  )
}

const BASE = "/v1/admin/content-check"

async function getData<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await failureFrom(res)
  return ((await res.json()) as { data: T }).data
}

async function sendData<T>(method: "PUT" | "POST", path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await failureFrom(res)
  return ((await res.json()) as { data: T }).data
}

const rangeQuery = (range: ContentCheckRange) => new URLSearchParams({ from: range.from, to: range.to })

/** The query string of a page of checks: a filter left out is no key at all. */
export function contentCheckListQueryOf(params: ContentCheckListParams): string {
  const q = rangeQuery(params)
  if (params.decisions !== undefined && params.decisions.length > 0) q.set("decision", params.decisions.join(","))
  if (params.hook !== undefined) q.set("hook", params.hook)
  if (params.supplier !== undefined) q.set("supplier", params.supplier)
  if (params.model !== undefined) q.set("model", params.model)
  if (params.userId !== undefined) q.set("userId", params.userId)
  if (params.severe === true) q.set("severe", "true")
  if (params.disagree === true) q.set("disagree", "true")
  if (params.unreviewed === true) q.set("unreviewed", "true")
  if (params.errored === true) q.set("errored", "true")
  q.set("offset", String(params.offset))
  q.set("limit", String(params.limit))
  return q.toString()
}

export function fetchContentCheckSettings(): Promise<ContentCheckSettingsView> {
  return getData("/settings")
}

export function saveContentCheckSettings(body: { settings: ContentCheckSettings; expectedUpdatedAt: string | null }): Promise<ContentCheckSettingsView> {
  return sendData("PUT", "/settings", body)
}

export function fetchContentCheckSummary(range: ContentCheckRange): Promise<ContentCheckSummary> {
  return getData(`/summary?${rangeQuery(range).toString()}`)
}

export async function fetchContentCheckDaily(range: ContentCheckRange & { tz: string }): Promise<ContentCheckDay[]> {
  const q = rangeQuery(range)
  q.set("tz", range.tz)
  return (await getData<{ days: ContentCheckDay[] }>(`/daily?${q.toString()}`)).days
}

export function fetchContentChecks(params: ContentCheckListParams): Promise<ContentCheckList> {
  return getData(`/checks?${contentCheckListQueryOf(params)}`)
}

/** The range's models, for the model filter: read once per range, not per page of checks. */
export async function fetchContentCheckModels(range: ContentCheckRange): Promise<string[]> {
  return (await getData<{ models: string[] }>(`/models?${rangeQuery(range).toString()}`)).models
}

export async function fetchContentCheckAccounts(range: ContentCheckRange): Promise<ContentCheckAccount[]> {
  return (await getData<{ accounts: ContentCheckAccount[] }>(`/accounts?${rangeQuery(range).toString()}`)).accounts
}

export function reviewContentCheck(id: string, review: ContentCheckReviewValue | null): Promise<ContentCheckReview> {
  return sendData("POST", `/checks/${encodeURIComponent(id)}/review`, { review })
}

export async function fetchJobContentChecks(jobId: string): Promise<ContentCheckJobView> {
  const data = await getData<{ rows?: ContentCheckJobRow[]; sentTexts?: ContentCheckSentTexts[] | null }>(`/jobs/${encodeURIComponent(jobId)}`)
  return {
    rows: Array.isArray(data.rows) ? data.rows : [],
    sentTexts: data.sentTexts === null ? null : Array.isArray(data.sentTexts) ? data.sentTexts : [],
  }
}

/** The open kept charges, oldest first, and whether the caller may settle or refund them. */
export async function fetchStuckCharges(): Promise<StuckCharges> {
  const data = await getData<{ rows?: StuckCharge[]; canAct?: boolean }>("/stuck-charges")
  return { rows: Array.isArray(data.rows) ? data.rows : [], canAct: data.canAct === true }
}

/** Settle one now (the same settle the sweep runs) or refund it; answers what it did. */
export async function actOnStuckCharge(checkId: string, action: "settle" | "refund"): Promise<StuckChargeOutcome> {
  return (await sendData<{ outcome: StuckChargeOutcome }>("POST", `/stuck-charges/${encodeURIComponent(checkId)}/${action}`, {})).outcome
}

/** A blocked check's held files: counts, kinds, sizes, state and expiry (404: nothing held for it here). */
export function fetchHeldFiles(checkId: string): Promise<HeldFiles> {
  return getData(`/checks/${encodeURIComponent(checkId)}/held`)
}

/**
 * One held file's bytes, through the admin route (each view is recorded in the
 * admin log before it is served). Downloaded whole and shown from an object
 * URL: an element cannot send the session header, and there is no public
 * address to fall back on, by design.
 */
export async function fetchHeldFileBlob(checkId: string, index: number): Promise<Blob> {
  const res = await fetch(`${BASE}/checks/${encodeURIComponent(checkId)}/held/${index}`, { headers: await getAuthHeaders() })
  if (!res.ok) throw await failureFrom(res)
  return res.blob()
}
