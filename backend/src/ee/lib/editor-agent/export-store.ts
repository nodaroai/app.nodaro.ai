/**
 * Agent-started exports in Redis, beside their session: each export's record
 * (what the server fixed when it was made, the panel's newest report of it,
 * and what the server verified of the finished video), the export that holds
 * the tab, and whether the person allowed exports for the session.
 *
 * The allowance is the person's: only the panel's Allow route sets it, from
 * the person's own press in the Allow dialog (`allow`). No route of the
 * agent's side writes it. Every step that reads and writes the record runs as
 * one Lua step (`export-scripts.ts`), so two starts at once, a start racing
 * the Allow, or a start racing the session's end can never both win.
 *
 * Every Redis failure becomes an `EditorAgentStoreError` (503). When the
 * session ends, every export still going ends `interrupted` and the allowance
 * is deleted; the records stay readable, only by `exportOf` and
 * `sessionExports` asked `afterEnd`, for the hour the ended session is kept.
 */
import { EditorAgentStoreError } from "./errors.js"
import {
  EXPORT_ALLOW_SCRIPT,
  EXPORT_END_SCRIPT,
  EXPORT_END_STATES,
  EXPORT_EXPIRE_SCRIPT,
  EXPORT_REPORT_SCRIPT,
  EXPORT_START_SCRIPT,
  EXPORT_SWITCH_OFF_SCRIPT,
} from "./export-scripts.js"
import { ENDED_KEEP_S, EXPORTS_KEPT, EXPORTS_PER_HOUR, SESSION_ID_PATTERN, SESSION_MAX_S, editorAgentNamespace, keysFor, type EditorAgentKeys } from "./keys.js"
import type { EditorAgentRedis } from "./sessions.js"
import { editorAgentRedis } from "./store-client.js"

/** The states an export goes through. The first two are the server's; the panel reports the rest. */
export const EXPORT_STATES = ["awaiting_person", "starting", "rendering", "uploading", "saving_version", ...EXPORT_END_STATES] as const
export type ExportState = (typeof EXPORT_STATES)[number]
/** The states the panel may report (`interrupted` is only ever the server's). */
export const REPORTED_EXPORT_STATES = ["rendering", "uploading", "saving_version", "done", "failed", "cancelled", "declined"] as const
export type ReportedExportState = (typeof REPORTED_EXPORT_STATES)[number]
const ENDS: ReadonlySet<string> = new Set(EXPORT_END_STATES)
export const isExportEnd = (state: string): boolean => ENDS.has(state)

export const EXPORT_SIZES = ["project", "1080", "720"] as const
export const EXPORT_QUALITIES = ["high", "standard"] as const
export interface ExportSettings {
  size: (typeof EXPORT_SIZES)[number]
  quality: (typeof EXPORT_QUALITIES)[number]
}

/** What the server fixed when the export was made. */
export interface ExportMeta {
  exportId: string
  expectRevision: number
  settings: ExportSettings
  /** The project the session is on (the one the version is cut in). */
  projectId: string | null
  by: { sessionId: string; userId: string; appId: string; clientName: string }
  createdAt: number
}

/** The finished video, as this server verified it: a Media file of the person's, never an address. */
export interface ExportAsset {
  assetId: string
  name: string
  bytes: number | null
  seconds: number | null
  width: number | null
  height: number | null
}

/** What the server kept of a finished export. */
export interface ExportResult {
  asset: ExportAsset | null
  version: { number: number } | null
  /** Why there is no version, as a code of the server's. */
  versionNote: string | null
}

export interface ExportRecord {
  exportId: string
  state: ExportState
  reason: string | null
  by: "person" | "agent" | null
  /** Of the current phase, 0 to 1; null when none was reported. */
  progress: number | null
  seq: number
  createdAt: number
  updatedAt: number
  meta: ExportMeta
  result: ExportResult | null
}

export type ExportStartResult =
  | { state: "starting" | "awaiting_person" }
  | { refused: "export_busy"; exportId: string }
  | { refused: "run_busy"; runId: string }
  | { refused: "exports_rate_limited" }
  /** The person said Not now to an export of this session. */
  | { refused: "exports_declined" }
  /** The session's asks the person never answered reached the limit. */
  | { refused: "exports_unanswered" }
  | { refused: "session_not_found" | "session_ended" }

export type ExportAllowResult =
  | { state: "starting" }
  | { refused: "not_waiting"; state: string }
  | { refused: "export_not_found" | "session_not_found" | "session_ended" }

export type ExportReportResult =
  | { state: "kept" | "not_allowed" | "asset_claimed" | "export_not_found" }
  /** Not newer than the newest kept: `newest` is its seq, for the panel to send again above it. */
  | { state: "stale"; newest: number }
  | { state: "export_ended"; ended: string }
  | { refused: "session_not_found" | "session_ended" }

export type ExportEndResult = "done" | { kept: string } | "export_not_found" | "session_not_found" | "session_ended"

/** The panel's report, as the store keeps it (`export-wire.ts` checks its shape; the result is the server's). */
export interface ExportReport {
  seq: number
  state: ReportedExportState
  progress: number | null
  reason: string | null
  by: "person" | "agent" | null
  result: ExportResult | null
}

export interface SessionExports {
  newest: { exportId: string; state: ExportState } | null
  /** The export that holds the tab (waiting for the person, starting or going), or null. */
  active: string | null
  /** Whether the person allowed exports for this session. */
  allowed: boolean
}

export interface ReadOpts {
  afterEnd?: boolean
}

export interface ExportStore {
  start(sessionId: string, meta: ExportMeta): Promise<ExportStartResult>
  /** The person's Allow for the export waiting for them: kept for the session, and that export starts. */
  allow(sessionId: string, exportId: string): Promise<ExportAllowResult>
  report(sessionId: string, exportId: string, report: ExportReport): Promise<ExportReportResult>
  /** The server ends an export: `failed` or `interrupted`; `refund` gives the account's hourly count the start back. */
  end(sessionId: string, exportId: string, state: "failed" | "interrupted", reason: string, opts?: { refund?: boolean }): Promise<ExportEndResult>
  exportOf(sessionId: string, exportId: string, opts?: ReadOpts): Promise<ExportRecord | null>
  /** An export waiting for the person past its time ends `expired`; read paths call it first. */
  expireDue(sessionId: string): Promise<void>
  /** Exports are turned off: every export of the session still going ends interrupted, and the allowance goes. */
  switchOff(sessionId: string): Promise<string[]>
  sessionExports(sessionId: string, opts?: ReadOpts): Promise<SessionExports>
}

async function io<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    throw err instanceof EditorAgentStoreError ? err : new EditorAgentStoreError(err)
  }
}

function repliesOf(results: Array<[Error | null, unknown]> | null): unknown[] {
  if (!results) throw new EditorAgentStoreError(new Error("Redis discarded the transaction"))
  for (const [error] of results) if (error) throw new EditorAgentStoreError(error)
  return results.map(([, reply]) => reply)
}

const OPEN: ReadonlySet<unknown> = new Set(["waiting", "paired"])
const STATES: ReadonlySet<string> = new Set(EXPORT_STATES)
const str = (v: unknown): string => (typeof v === "string" ? v : "")
const int = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
function json<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || raw === "") return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}
const sessionRefusal = (outcome: string): "session_not_found" | "session_ended" | null =>
  outcome === "missing" ? "session_not_found" : outcome === "ended" ? "session_ended" : null

const FIELDS = ["meta", "state", "seq", "created", "updated", "reason", "by", "progress", "result"] as const
const HOUR_MS = 3_600_000
/**
 * How long a Media file's claim by an export is kept: as long as any export
 * can still be reported (a session's life and the hour after). After it, the
 * file is older than any export that could name it, which the server already
 * refuses (`verifiedExportAsset`, made since the export began).
 */
export const ASSET_CLAIM_MS = (SESSION_MAX_S + ENDED_KEEP_S) * 1000

export function createExportStore(opts: { redis: () => Promise<EditorAgentRedis>; namespace: string; now?: () => number }): ExportStore {
  const keys: EditorAgentKeys = keysFor(opts.namespace)
  const now = opts.now ?? Date.now
  const client = () => io(opts.redis)
  const run = async (script: string, keyList: string[], ...argv: Array<string | number>): Promise<string[]> => {
    const r = await client()
    const reply = await io(() => r.eval(script, keyList.length, ...keyList, ...argv.map(String)))
    return (Array.isArray(reply) ? reply : [reply]).map(str)
  }
  const hourKey = (userId: string, at: number) => keys.exportBudget(userId, Math.floor(at / HOUR_MS))
  /** Fields of the session's exports hash, with the session open — or, with `afterEnd`, ended within the hour kept. */
  const read = async (sessionId: string, fields: readonly string[], readOpts: ReadOpts = {}): Promise<unknown[] | null> => {
    if (!SESSION_ID_PATTERN.test(sessionId)) return null
    const r = await client()
    const session = keys.session(sessionId)
    let chain = r.multi().hget(session, "state").hget(session, "expiresAt").hget(session, "endedAt")
    for (const field of fields) chain = chain.hget(keys.exports(sessionId), field)
    const [state, expiresAt, endedAt, ...values] = repliesOf(await io(() => chain.exec()))
    if (OPEN.has(state) && int(expiresAt) > now()) return values
    if (readOpts.afterEnd && state === "ended" && int(endedAt) + ENDED_KEEP_S * 1000 > now()) return values
    return null
  }

  const store: ExportStore = {
    async start(sessionId, meta) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const at = now()
      const [outcome, id] = await run(
        EXPORT_START_SCRIPT,
        [keys.session(sessionId), keys.exports(sessionId), keys.runs(sessionId), hourKey(meta.by.userId, at)],
        meta.exportId,
        at,
        JSON.stringify(meta),
        EXPORTS_PER_HOUR,
        // The count outlives its clock hour a little, never less.
        Math.ceil(HOUR_MS / 1000) + 60,
        EXPORTS_KEPT,
      )
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "starting" || outcome === "awaiting_person") return { state: outcome }
      if (outcome === "export_busy") return { refused: "export_busy", exportId: id ?? "" }
      if (outcome === "run_busy") return { refused: "run_busy", runId: id ?? "" }
      if (outcome === "exports_declined") return { refused: "exports_declined" }
      if (outcome === "exports_unanswered") return { refused: "exports_unanswered" }
      return { refused: "exports_rate_limited" }
    },

    async allow(sessionId, exportId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const [outcome, state] = await run(EXPORT_ALLOW_SCRIPT, [keys.session(sessionId), keys.exports(sessionId)], exportId, now())
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "starting") return { state: "starting" }
      if (outcome === "not_waiting") return { refused: "not_waiting", state: state ?? "" }
      return { refused: "export_not_found" }
    },

    async report(sessionId, exportId, report) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const assetId = report.result?.asset?.assetId
      const [outcome, ended] = await run(
        EXPORT_REPORT_SCRIPT,
        [keys.session(sessionId), keys.exports(sessionId), ...(assetId ? [keys.exportAsset(assetId)] : [])],
        exportId,
        report.seq,
        report.state,
        now(),
        report.progress === null ? "" : report.progress,
        report.reason ?? "",
        report.by ?? "",
        report.result ? JSON.stringify(report.result) : "",
        ASSET_CLAIM_MS,
      )
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "export_ended") return { state: "export_ended", ended: ended ?? "" }
      if (outcome === "stale") return { state: "stale", newest: int(ended) }
      if (outcome === "kept" || outcome === "not_allowed" || outcome === "asset_claimed") return { state: outcome }
      return { state: "export_not_found" }
    },

    async end(sessionId, exportId, state, reason, endOpts = {}) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return "session_not_found"
      const record = endOpts.refund ? await store.exportOf(sessionId, exportId) : null
      const [outcome, kept] = await run(
        EXPORT_END_SCRIPT,
        [keys.session(sessionId), keys.exports(sessionId), hourKey(record?.meta.by.userId ?? "", record?.createdAt ?? now())],
        exportId,
        state,
        reason.slice(0, 64),
        now(),
        record ? "1" : "0",
      )
      const session = sessionRefusal(outcome!)
      if (session) return session
      if (outcome === "done" || outcome === "export_not_found") return outcome
      return { kept: kept ?? "" }
    },

    async exportOf(sessionId, exportId, readOpts) {
      const values = await read(
        sessionId,
        FIELDS.map((field) => `x:${exportId}:${field}`),
        readOpts,
      )
      if (!values) return null
      const at = Object.fromEntries(FIELDS.map((field, i) => [field, values[i]])) as Record<(typeof FIELDS)[number], unknown>
      const meta = json<ExportMeta>(at.meta)
      const state = str(at.state)
      if (!meta || !STATES.has(state)) return null
      const by = str(at.by)
      const progress = str(at.progress)
      return {
        exportId,
        state: state as ExportState,
        reason: str(at.reason) || null,
        by: by === "person" || by === "agent" ? by : null,
        progress: progress !== "" && Number.isFinite(Number(progress)) ? Number(progress) : null,
        seq: int(at.seq),
        createdAt: int(at.created),
        updatedAt: int(at.updated),
        meta,
        result: json<ExportResult>(at.result),
      }
    },

    async expireDue(sessionId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return
      await run(EXPORT_EXPIRE_SCRIPT, [keys.session(sessionId), keys.exports(sessionId)], now())
    },

    async switchOff(sessionId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return []
      const [outcome, ids] = await run(EXPORT_SWITCH_OFF_SCRIPT, [keys.session(sessionId), keys.exports(sessionId)], now())
      return outcome === "interrupted" ? (ids ?? "").split(",").filter((id) => id !== "") : []
    },

    async sessionExports(sessionId, readOpts) {
      const none: SessionExports = { newest: null, active: null, allowed: false }
      const values = await read(sessionId, ["newest", "active", "allowed"], readOpts)
      if (!values) return none
      const [newest, active, allowed] = values
      let newestExport: SessionExports["newest"] = null
      if (typeof newest === "string" && newest !== "") {
        const state = str((await read(sessionId, [`x:${newest}:state`], readOpts))?.[0])
        if (STATES.has(state)) newestExport = { exportId: newest, state: state as ExportState }
      }
      return { newest: newestExport, active: typeof active === "string" && active !== "" ? active : null, allowed: allowed === "1" }
    },
  }
  return store
}

let defaultStore: ExportStore | null = null

/** This deployment's export store, on the editor agent sessions' command connection. */
export function editorAgentExports(): ExportStore {
  defaultStore ??= createExportStore({ redis: editorAgentRedis, namespace: editorAgentNamespace() })
  return defaultStore
}
