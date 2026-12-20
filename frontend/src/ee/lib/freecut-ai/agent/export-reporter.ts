/**
 * An agent's export as the page tells it (NODARO_AGENT_EXPORT_STATE) and as
 * the panel reports it to the server
 * (`POST /v1/editor-agent/sessions/:sid/exports/:eid`).
 *
 * `readPageState` keeps a page's message only when every field it carries is
 * of its own kind (a `done` with the Media file it made); anything else is
 * ignored. A reason is passed on only from the closed list the server takes;
 * any other is `render_failed`.
 *
 * The reporter posts the newest state at most about once a second, each with
 * a newer `seq` (the first is 1: the server keeps 0 for the start); the end (`done`, `failed`, `cancelled`, `declined`) goes out
 * as soon as the one in flight is answered. A report the network or the
 * server did not take is tried again, waiting longer each time (up to half a
 * minute). Nothing more goes out once the server says the export is over or
 * unknown (409, 404, 410, or any other final refusal), or the reporter is
 * dropped (the session ended). A `done` the server could not match to the
 * person's video (422 `export_asset_not_found`) is reported `failed`
 * (`upload_failed`) instead. A report the server answers as not newer than the
 * one it kept (409 `export_report_stale`, with that seq) is sent again at once
 * above it: a panel reloaded while the page kept exporting counts from 1 again,
 * and its end is never lost. `onOver` hears a final refusal of the export
 * itself (it ended, or the server does not know it), for the page to be told.
 */
import type { ApiResult } from "./agent-api"

export const EXPORT_REPORT_GAP_MS = 1_000
export const EXPORT_REPORT_RETRY_MAX_MS = 30_000
/** Stale answers in a row after which the reporter gives up (a server and panel that cannot agree on a seq). */
export const EXPORT_STALE_ROUNDS_MAX = 3

export const EXPORT_ID = /^exp_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The only reasons a report carries. */
export const EXPORT_REASONS = [
  "storage_full",
  "too_long_for_media",
  "upload_failed",
  "render_failed",
  "codec_unsupported",
  "revision_changed",
  "media_missing",
  "nothing_to_export",
  "export_not_started",
  "page_refused",
  "person_busy",
] as const
export type ExportReason = (typeof EXPORT_REASONS)[number]
const REASONS: ReadonlySet<string> = new Set(EXPORT_REASONS)

export type PageExportState = "rendering" | "uploading" | "saving_version" | "done" | "failed" | "cancelled"
const PAGE_STATES: ReadonlySet<string> = new Set<PageExportState>(["rendering", "uploading", "saving_version", "done", "failed", "cancelled"])
export type ReportedExportState = PageExportState | "declined"

/** What the page and the report both carry beside the state. */
interface ExportFacts {
  readonly progress?: number
  readonly by?: "person" | "agent"
  readonly assetId?: string
  readonly version?: number
  readonly seconds?: number
  readonly width?: number
  readonly height?: number
}

/** A state as the page sent it; `reason` as the page wrote it (a short word), mapped only when it is reported. */
export interface PageState extends ExportFacts {
  readonly exportId: string
  readonly state: PageExportState
  readonly reason?: string
}

export interface ExportReport extends ExportFacts {
  readonly seq: number
  readonly state: ReportedExportState
  readonly reason?: ExportReason
}

export type ExportReportState = Omit<ExportReport, "seq">

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WORD = /^[a-z][a-z0-9_]{0,63}$/
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const whole = (value: unknown, min: number) => Number.isSafeInteger(value) && (value as number) >= min

/** A reason the server takes: the page's own when it is one of them, else `render_failed`. */
export const reportedReason = (reason: string | undefined): ExportReason => (reason && REASONS.has(reason) ? (reason as ExportReason) : "render_failed")

/** The page's NODARO_AGENT_EXPORT_STATE payload, or null when anything in it is not of its kind. */
export function readPageState(payload: unknown): PageState | null {
  if (!isRecord(payload)) return null
  const { exportId, state, progress, reason, by, assetId, version, seconds, width, height } = payload
  if (typeof exportId !== "string" || !EXPORT_ID.test(exportId) || typeof state !== "string" || !PAGE_STATES.has(state)) return null
  if (progress !== undefined && (typeof progress !== "number" || !Number.isFinite(progress) || progress < 0 || progress > 1)) return null
  if (reason !== undefined && (typeof reason !== "string" || !WORD.test(reason))) return null
  if (by !== undefined && by !== "person" && by !== "agent") return null
  if (assetId !== undefined && (typeof assetId !== "string" || !UUID.test(assetId))) return null
  if (version !== undefined && !whole(version, 1)) return null
  if (seconds !== undefined && (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0)) return null
  if ((width !== undefined && !whole(width, 1)) || (height !== undefined && !whole(height, 1))) return null
  // A finished export names the Media file it made.
  if (state === "done" && assetId === undefined) return null
  return {
    exportId,
    state: state as PageExportState,
    ...(progress !== undefined ? { progress } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(by !== undefined ? { by } : {}),
    ...(assetId !== undefined ? { assetId: assetId.toLowerCase() } : {}),
    ...(version !== undefined ? { version: version as number } : {}),
    ...(seconds !== undefined ? { seconds } : {}),
    ...(width !== undefined ? { width: width as number } : {}),
    ...(height !== undefined ? { height: height as number } : {}),
  }
}

/** A page's state as it is reported: its reason from the closed list (a failure always has one; the page busy is its refusal). */
export function reportOf(page: PageState): ExportReportState {
  const { exportId: _id, reason, ...facts } = page
  return { ...facts, ...(page.state === "failed" ? { reason: reason === "busy" ? "page_refused" : reportedReason(reason) } : {}) }
}

const ENDS: ReadonlySet<ReportedExportState> = new Set<ReportedExportState>(["done", "failed", "cancelled", "declined"])
export const isEnd = (state: ReportedExportState) => ENDS.has(state)

export interface ExportReporter {
  /** The export's newest state; an end is the last one taken. */
  update(next: ExportReportState): void
  /** Nothing more is posted. */
  drop(): void
  /** Settles once nothing is waiting to go out (tests). */
  idle(): Promise<void>
}

export interface ExportReporterDeps {
  /** Posts one report; null while the server cannot take it (no session). */
  readonly post: (body: ExportReport) => Promise<ApiResult<null>> | null
  readonly now: () => number
  readonly setTimeout: (fn: () => void, ms: number) => unknown
  readonly clearTimeout: (handle: unknown) => void
  readonly minGapMs?: number
  /** The server refused the export for good (it ended there, or is not known): its code. */
  readonly onOver?: (code: string) => void
}

export function createExportReporter(deps: ExportReporterDeps): ExportReporter {
  const gap = deps.minGapMs ?? EXPORT_REPORT_GAP_MS
  let seq = 0
  let current: ExportReportState | null = null
  let ended = false
  let done = false
  let dirty = false
  let inFlight: Promise<void> | null = null
  let timer: unknown = null
  let lastSentAt = Number.NEGATIVE_INFINITY
  let failures = 0
  let staleRounds = 0
  const retryWait = () => Math.min(EXPORT_REPORT_RETRY_MAX_MS, gap * 2 ** Math.min(failures, 10))

  const arm = (wait: number) => {
    if (done || timer !== null) return
    timer = deps.setTimeout(send, Math.max(0, wait))
  }
  const changed = (urgent: boolean) => {
    if (done) return
    dirty = true
    if (inFlight) return
    if (urgent && timer !== null) {
      deps.clearTimeout(timer)
      timer = null
    }
    arm(urgent ? 0 : lastSentAt + gap - deps.now())
  }

  function send() {
    timer = null
    if (done || inFlight || !dirty || !current) return
    const body: ExportReport = { seq: seq + 1, ...current }
    const posted = deps.post(body)
    if (!posted) {
      failures += 1
      arm(retryWait())
      return
    }
    seq += 1
    dirty = false
    lastSentAt = deps.now()
    inFlight = posted.then(
      (result) => {
        inFlight = null
        if (result.ok) {
          failures = 0
          staleRounds = 0
          if (ended && !dirty) done = true
        } else if (result.status === 422 && result.code === "export_asset_not_found" && body.state === "done") {
          // The file it names is not one the server can take as this export's: the export failed to upload.
          current = { state: "failed", reason: "upload_failed" }
          dirty = true
        } else if (result.status === 409 && result.code === "export_report_stale" && Number.isSafeInteger(result.details?.seq) && staleRounds < EXPORT_STALE_ROUNDS_MAX) {
          // Not newer than the one the server kept: the same state again, above it, at once (a few times at most).
          staleRounds += 1
          seq = Math.max(seq, result.details!.seq as number)
          dirty = true
        } else if (!result.transient) {
          done = true
          deps.onOver?.(result.code)
        }
        else {
          dirty = true
          failures += 1
        }
        // The end goes out as soon as this one is answered; any other state within the gap.
        if (dirty) arm(failures > 0 ? retryWait() : ended ? 0 : lastSentAt + gap - deps.now())
      },
      () => {
        inFlight = null
        dirty = true
        failures += 1
        arm(retryWait())
      },
    )
  }

  return {
    update(next) {
      if (ended || done) return
      current = next
      if (isEnd(next.state)) ended = true
      changed(ended)
    },
    drop() {
      done = true
      if (timer !== null) deps.clearTimeout(timer)
      timer = null
    },
    idle: async () => {
      while (inFlight) await inFlight
    },
  }
}
