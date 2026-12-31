/**
 * The Edit with AI panel's calls to the editor agent routes
 * (`backend/src/ee/routes/editor-agent.ts`), as the signed-in person:
 *
 *   POST /v1/editor-agent/pair                    { token, projectId, editorReady, commandKinds, drawsCrew, versionOutcome?, versionReason?, version? } → grant
 *   POST /v1/editor-agent/sessions/:sid/rejoin    { rejoinToken, projectId, editorReady, commandKinds, drawsCrew } → grant
 *   GET  /v1/editor-agent/sessions/:sid/stream    SSE (editor_crew, editor_ping, editor_command, editor_session_ended)
 *   POST /v1/editor-agent/sessions/:sid/heartbeat { projectId, streamId?, commandKinds, drawsCrew } → { state, agentRuns?, runLimit? }
 *   POST /v1/editor-agent/sessions/:sid/replies   { commandId, ok, result?, error?, images? }
 *   POST /v1/editor-agent/sessions/:sid/media     { requestId, items }
 *   POST /v1/editor-agent/sessions/:sid/end       { reason: disconnect | project_changed }
 *
 * Where the server offers agent-started Edit with AI runs (a heartbeat that
 * names their kinds is not answered `agentRuns: "off"`), the panel also posts:
 *
 *   POST /v1/editor-agent/sessions/:sid/runs/:rid    a run's report → 204; its end → 200 { limit }
 *   POST /v1/editor-agent/sessions/:sid/limit        { credits, runId } → { limit, run? }
 *   POST /v1/editor-agent/sessions/:sid/limit/lower  { credits | null } → { limit }
 *
 * and is told the session's spending limit for them (`runLimit`) with its
 * pairing, its rejoin and every heartbeat that names their kinds.
 *   POST /v1/editor-agent/sessions/:sid/held-run     { runId | null } → { interrupted }
 *   POST /v1/editor-agent/sessions/:sid/person-run   { on } → 204
 *
 * Where the page runs an agent's exports (`export-flow.ts`):
 *
 *   POST /v1/editor-agent/sessions/:sid/exports/:eid        an export's report → 204
 *   POST /v1/editor-agent/sessions/:sid/exports/:eid/allow  {} (the person's Allow) → { exportId, state: "starting" }
 *   POST /v1/editor-agent/sessions/:sid/held-export         { exportId | null } → { interrupted }
 *
 * Pairing, rejoining and every heartbeat say what this panel does: the
 * command kinds it runs and whether its view draws the crew now (`TabSays`).
 * A grant's `crew` is read again here (`readCrew`); an older server's grant
 * without one has none.
 *
 * The panel secret travels only in the `X-Editor-Panel` header, and no secret
 * ever goes in an address or a log. A refusal is read as the server sent it
 * (`{ error: { code, message, recovery, details? }, reason?, by? }`) and
 * marked `transient` when trying again can help: the network, an expired
 * sign-in (fetched again on the next call), a limit, or a server or store that
 * did not answer. Nothing here is ever sent as the page unloads.
 *
 * No call waits forever: each is stopped at its own limit, sign-in lookup and
 * body included, and a stopped call is `timeout`, worth trying again. A
 * heartbeat, a media state and an end get 8 s, a pairing and a rejoin 15 s,
 * an answer what its caller allows (the rest of its command's budget).
 */
import { getAuthHeaders } from "@/lib/api"
import { runtimeApiUrl } from "@/lib/runtime-config"
import { streamGet } from "@/lib/sse-client"
import { readCrew, type CrewEntry } from "../crew/crew-looks"
import { shownText } from "../crew/shown-text"
import type { AgentVersionOutcome, AgentVersionReason } from "./agent-protocol"

export const EDITOR_PANEL_HEADER = "X-Editor-Panel"
/** Beside the panel secret on each job request of an agent-started run: `<sessionId>/<runId>` (never on any other request). */
export const EDITOR_RUN_HEADER = "X-Editor-Run"

/** What pairing and rejoining hand the panel: the session, and its two new secrets. */
export interface PanelGrant {
  readonly sessionId: string
  readonly panelSecret: string
  readonly rejoinToken: string
  readonly clientName: string
  readonly agentName: string | null
  readonly grant: "read" | "edit"
  readonly expiresAt: number
  /** The session's declared crew (none from an older server). */
  readonly crew: readonly CrewEntry[]
  /** The server offers crews: every edit moves its agent's character (absent where they are off, or from an older server). */
  readonly crewOn?: true
  /** The session's spending limit for agent runs, where the server offers them and the panel said it runs them. */
  readonly runLimit?: LimitState
}

/** What the person chose for the version an agent's link named, said with the pairing when the page told it (`agentVersionOutcome`, `agentVersionReason`). */
export interface VersionSaid {
  readonly versionOutcome?: AgentVersionOutcome
  readonly versionReason?: AgentVersionReason
  /** The version the page asked the person about (the server keeps the outcome only when it is the session's own). */
  readonly version?: number
}

/** What the panel says of itself with its pairing, its rejoin and every heartbeat; what it said last holds. */
export interface TabSays {
  /** The command kinds this panel runs. */
  readonly commandKinds: readonly string[]
  /** Whether the panel's view draws the session's crew now. */
  readonly drawsCrew: boolean
}

export interface Refusal {
  /** 0 when the network did not answer. */
  readonly status: number
  readonly code: string
  readonly message?: string
  /** An ended session's reason and who ended it. */
  readonly reason?: string | null
  readonly by?: string | null
  readonly details?: Readonly<Record<string, unknown>>
  /** Trying again later can help. */
  readonly transient: boolean
  readonly retryAfterMs?: number
}

export type ApiResult<T> = { readonly ok: true; readonly value: T } | ({ readonly ok: false } & Refusal)

export interface ReplyBody {
  readonly commandId: string
  readonly ok: boolean
  readonly result?: unknown
  readonly error?: { readonly code: string; readonly message: string; readonly details?: Readonly<Record<string, unknown>> }
  readonly images?: { readonly frames: readonly string[]; readonly sheet?: string }
}

export interface MediaItemState {
  readonly assetId: string
  readonly ref: string
  readonly state: "fetching" | "importing" | "added" | "placed" | "failed"
  readonly mediaId?: string
  readonly reason?: string
}

export interface AgentApi {
  pair(input: { readonly token: string; readonly projectId: string | null; readonly editorReady: boolean } & TabSays & VersionSaid): Promise<ApiResult<PanelGrant>>
  rejoin(sessionId: string, input: { readonly rejoinToken: string; readonly projectId: string | null; readonly editorReady: boolean } & TabSays): Promise<ApiResult<PanelGrant>>
  heartbeat(sessionId: string, secret: string, input: { readonly projectId: string | null; readonly streamId: string | null } & TabSays): Promise<ApiResult<HeartbeatAnswer>>
  reply(sessionId: string, secret: string, body: ReplyBody, options?: { readonly timeoutMs?: number }): Promise<ApiResult<null>>
  media(sessionId: string, secret: string, body: { readonly requestId: string; readonly items: readonly MediaItemState[] }): Promise<ApiResult<null>>
  end(sessionId: string, secret: string, reason: "disconnect" | "project_changed"): Promise<ApiResult<null>>
  /** The session's command stream, read until it ends; a refusal throws `SseHttpError`. */
  openStream(sessionId: string, secret: string, signal: AbortSignal): AsyncIterable<unknown>
  /** A run's report; the report of its end is answered the person's limit as it stands after the run gave back what it did not use. */
  runReport(sessionId: string, secret: string, runId: string, body: unknown): Promise<ApiResult<{ readonly limit: LimitState } | null>>
  runLimit(sessionId: string, secret: string, body: { readonly credits: number; readonly runId: string }): Promise<ApiResult<{ readonly limit: LimitState; readonly starting: boolean }>>
  /** The person's limit line: the limit lowered to `credits`, or cleared (`null`). Never raised. */
  runLimitLower(sessionId: string, secret: string, credits: number | null): Promise<ApiResult<{ readonly limit: LimitState }>>
  heldRun(sessionId: string, secret: string, runId: string | null): Promise<ApiResult<{ readonly interrupted: string | null }>>
  personRun(sessionId: string, secret: string, on: boolean): Promise<ApiResult<null>>
  /** An export's report (204). Optional: a panel whose page runs no exports never calls it. */
  exportReport?(sessionId: string, secret: string, exportId: string, body: unknown): Promise<ApiResult<null>>
  /** The person's Allow of a waiting export: `starting` once the server took it. */
  exportAllow?(sessionId: string, secret: string, exportId: string): Promise<ApiResult<{ readonly state: string }>>
  heldExport?(sessionId: string, secret: string, exportId: string | null): Promise<ApiResult<{ readonly interrupted: string | null }>>
}

/** A heartbeat's answer: the session's state and, for a tab that said it runs agent runs, whether they are off, or the session's limit for them. */
export interface HeartbeatAnswer {
  readonly state: string
  readonly agentRuns?: "off"
  readonly runLimit?: LimitState
  /** For a tab that said it runs agent exports: the server turned them off (the panel cancels every one an agent started). */
  readonly agentExport?: "off"
}

/** The person's spending limit for the session, as the limit route answers it (raw credits). */
export interface LimitState {
  readonly set: boolean
  readonly credits: number
  readonly spent: number
  readonly left: number
}

const count = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0

/** A limit as the server sends it, or null for anything else. */
export function limitStateOf(value: unknown): LimitState | null {
  if (!isRecord(value)) return null
  const { set, credits, spent, left } = value
  if (typeof set !== "boolean" || !count(credits) || !count(spent) || !count(left)) return null
  return { set, credits, spent, left }
}

function limitAnswerOf(value: unknown): { readonly limit: LimitState; readonly starting: boolean } | null {
  const limit = isRecord(value) ? limitStateOf(value.limit) : null
  if (!limit || !isRecord(value)) return null
  return { limit, starting: isRecord(value.run) && value.run.state === "starting" }
}

/** Statuses worth trying again: an expired sign-in, a limit, a server or store that did not answer. */
const TRANSIENT = new Set([401, 408, 425, 429, 500, 502, 503, 504])

/** How long a call may take, sign-in lookup and body included. */
export const CALL_TIMEOUT_MS = { short: 8_000, pairing: 15_000 } as const

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
/** The longest app name and agent title the server hands over. */
const CLIENT_NAME_MAX = 100
const AGENT_TITLE_MAX = 60
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null)

/** A refusal read from a response body as the server sends it. */
export function refusalOf(status: number, body: unknown, retryAfter?: string | null): Refusal {
  const error = isRecord(body) && isRecord(body.error) ? body.error : {}
  const seconds = retryAfter ? Number(retryAfter) : NaN
  return {
    status,
    code: text(error.code) ?? `http_${status}`,
    ...(text(error.message) ? { message: text(error.message)! } : {}),
    ...(isRecord(body) && "reason" in body ? { reason: text(body.reason) } : {}),
    ...(isRecord(body) && "by" in body ? { by: text(body.by) } : {}),
    ...(isRecord(error.details) ? { details: error.details } : {}),
    transient: TRANSIENT.has(status),
    ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterMs: seconds * 1000 } : {}),
  }
}

function grantOf(value: unknown): PanelGrant | null {
  if (!isRecord(value)) return null
  const { sessionId, panelSecret, rejoinToken, clientName, agentName, grant, expiresAt, crew } = value
  if (typeof sessionId !== "string" || typeof panelSecret !== "string" || typeof rejoinToken !== "string") return null
  if (typeof clientName !== "string" || (grant !== "read" && grant !== "edit") || typeof expiresAt !== "number") return null
  // The app's name and the agent's title are shown to the person: cleaned again here, as the server cleans them.
  const runLimit = limitStateOf(value.runLimit)
  return { sessionId, panelSecret, rejoinToken, clientName: shownText(clientName, CLIENT_NAME_MAX) ?? "", agentName: shownText(agentName, AGENT_TITLE_MAX), grant, expiresAt, crew: readCrew(crew), ...(value.crewOn === true ? { crewOn: true as const } : {}), ...(runLimit ? { runLimit } : {}) }
}

export interface AgentApiDeps {
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: () => Promise<Record<string, string>>
  /** Where the stream is read from (the API's own address: SSE bypasses a dev proxy). */
  readonly streamBase?: () => string
}

export function createAgentApi(deps: AgentApiDeps = {}): AgentApi {
  const doFetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const headersOf = deps.headers ?? getAuthHeaders
  const streamBase = deps.streamBase ?? runtimeApiUrl
  const sessionPath = (sessionId: string, tail: string) => `/v1/editor-agent/sessions/${encodeURIComponent(sessionId)}/${tail}`

  async function call<T>(path: string, body: unknown, secret: string | null, read: (value: unknown) => T | null, timeoutMs: number): Promise<ApiResult<T>> {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), Math.max(0, timeoutMs))
    const timedOut = { ok: false, status: 0, code: "timeout", transient: true } as const
    // The sign-in lookup can hang too (a token refresh that never answers).
    const stopped = new Promise<never>((_resolve, reject) => stop.signal.addEventListener("abort", () => reject(stop.signal.reason), { once: true }))
    stopped.catch(() => undefined)
    try {
      let response: Response
      try {
        const headers: Record<string, string> = { ...(await Promise.race([headersOf(), stopped])), "Content-Type": "application/json" }
        if (secret) headers[EDITOR_PANEL_HEADER] = secret
        response = await doFetch(path, { method: "POST", headers, body: JSON.stringify(body), cache: "no-store", signal: stop.signal })
      } catch {
        return stop.signal.aborted ? timedOut : { ok: false, status: 0, code: "network", transient: true }
      }
      let parsed: unknown = null
      if (response.status !== 204) {
        try {
          parsed = await response.json()
        } catch {
          // A body cut off by the limit is a call that did not finish, not a broken answer.
          if (stop.signal.aborted) return timedOut
        }
      }
      if (!response.ok) return { ok: false, ...refusalOf(response.status, parsed, response.headers.get("retry-after")) }
      const value = read(parsed)
      if (value === null && response.status !== 204) return { ok: false, status: response.status, code: "invalid_answer", transient: false }
      return { ok: true, value: value as T }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    pair: (input) => call("/v1/editor-agent/pair", input, null, grantOf, CALL_TIMEOUT_MS.pairing),
    rejoin: (sessionId, input) => call(sessionPath(sessionId, "rejoin"), input, null, grantOf, CALL_TIMEOUT_MS.pairing),
    heartbeat: (sessionId, secret, { projectId, streamId, commandKinds, drawsCrew }) =>
      call(
        sessionPath(sessionId, "heartbeat"),
        { projectId, ...(streamId ? { streamId } : {}), commandKinds, drawsCrew },
        secret,
        (value) => {
          if (!isRecord(value) || typeof value.state !== "string") return null
          const runLimit = limitStateOf(value.runLimit)
          return {
            state: value.state,
            ...(value.agentRuns === "off" ? { agentRuns: "off" as const } : {}),
            ...(runLimit ? { runLimit } : {}),
            ...(value.agentExport === "off" ? { agentExport: "off" as const } : {}),
          }
        },
        CALL_TIMEOUT_MS.short,
      ),
    reply: (sessionId, secret, body, options) => call(sessionPath(sessionId, "replies"), body, secret, () => null, options?.timeoutMs ?? CALL_TIMEOUT_MS.pairing),
    media: (sessionId, secret, body) => call(sessionPath(sessionId, "media"), body, secret, () => null, CALL_TIMEOUT_MS.short),
    end: (sessionId, secret, reason) => call(sessionPath(sessionId, "end"), { reason }, secret, () => null, CALL_TIMEOUT_MS.short),
    runReport: (sessionId, secret, runId, body) =>
      call(
        sessionPath(sessionId, `runs/${encodeURIComponent(runId)}`),
        body,
        secret,
        // 204 for a report; an end report's `{ limit }` (an older server answered it 204 too).
        (value) => {
          const limit = isRecord(value) ? limitStateOf(value.limit) : null
          return limit ? { limit } : null
        },
        CALL_TIMEOUT_MS.short,
      ),
    runLimit: (sessionId, secret, body) => call(sessionPath(sessionId, "limit"), body, secret, limitAnswerOf, CALL_TIMEOUT_MS.short),
    runLimitLower: (sessionId, secret, credits) =>
      call(
        sessionPath(sessionId, "limit/lower"),
        { credits },
        secret,
        (value) => {
          const limit = isRecord(value) ? limitStateOf(value.limit) : null
          return limit ? { limit } : null
        },
        CALL_TIMEOUT_MS.short,
      ),
    heldRun: (sessionId, secret, runId) =>
      call(sessionPath(sessionId, "held-run"), { runId }, secret, (value) => (isRecord(value) ? { interrupted: text(value.interrupted) } : null), CALL_TIMEOUT_MS.short),
    personRun: (sessionId, secret, on) => call(sessionPath(sessionId, "person-run"), { on }, secret, () => null, CALL_TIMEOUT_MS.short),
    exportReport: (sessionId, secret, exportId, body) => call(sessionPath(sessionId, `exports/${encodeURIComponent(exportId)}`), body, secret, () => null, CALL_TIMEOUT_MS.short),
    exportAllow: (sessionId, secret, exportId) =>
      call(
        sessionPath(sessionId, `exports/${encodeURIComponent(exportId)}/allow`),
        {},
        secret,
        (value) => (isRecord(value) && typeof value.state === "string" ? { state: value.state } : null),
        CALL_TIMEOUT_MS.short,
      ),
    heldExport: (sessionId, secret, exportId) =>
      call(sessionPath(sessionId, "held-export"), { exportId }, secret, (value) => (isRecord(value) ? { interrupted: text(value.interrupted) } : null), CALL_TIMEOUT_MS.short),
    openStream: (sessionId, secret, signal) => ({
      async *[Symbol.asyncIterator]() {
        const headers = { ...(await headersOf()), [EDITOR_PANEL_HEADER]: secret }
        yield* streamGet<unknown>(sessionPath(sessionId, "stream"), { signal, headers, baseUrl: streamBase() || undefined })
      },
    }),
  }
}
