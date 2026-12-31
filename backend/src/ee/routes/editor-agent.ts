import { randomUUID } from "node:crypto"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { rejectProgrammaticAuth } from "../../lib/api-auth-mode.js"
import { EDITOR_PANEL_HEADER } from "../../lib/editor-agent-headers.js"
import { rateLimitKeyGenerator } from "../../lib/rate-limit-key.js"
import { firstHeaderValue } from "../../lib/request-helpers.js"
import { editorAgentFeatureOn } from "../../lib/config.js"
import { createSSEStream } from "../../lib/sse.js"
import { crewFeed } from "../lib/editor-agent/crew-feed.js"
import type { CrewEntry } from "../lib/editor-agent/crew.js"
import { EditorAgentRefusal, refusalOf, sendRefusal } from "../lib/editor-agent/errors.js"
import { giveBackFrames } from "../lib/editor-agent/frame-budget.js"
import { editorAgentFrames, FramesNotStoredError, storedImageCount, type FrameImages, type FrameStore } from "../lib/editor-agent/frames-store.js"
import { SERVER_BUILT_ADDRESS_FIELDS } from "../lib/editor-agent/tab-answers.js"
import { ADD_REQUEST_ID_PATTERN, COMMAND_ID_PATTERN, EXPORT_COMMAND_KINDS, MAX_ANSWER_BYTES, MAX_FRAMES, PING_MS, RUN_COMMAND_KINDS, SECRET_PATTERN, sha256Hex } from "../lib/editor-agent/keys.js"
import { editorAgentExports, type ExportStore } from "../lib/editor-agent/export-store.js"
import { closeEditorAgentRelay, editorAgentRelay, type FramesAsked, type Relay, type TabReply } from "../lib/editor-agent/relay.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { exportsOn, runsOn } from "../lib/editor-agent/run-kinds.js"
import { editorAgentRuns, type LimitState, type RunStore } from "../lib/editor-agent/run-store.js"
import { editorAgentSessions, type EndReason, type PanelCheck, type SessionRecord, type SessionStore, type VersionSaid } from "../lib/editor-agent/sessions.js"
import { versionSaidOf } from "../lib/editor-agent/session-version.js"
import { closeEditorAgentRedis } from "../lib/editor-agent/store-client.js"

/**
 * The editor tab's side of an editor agent session (Cloud). The tab's Edit
 * with AI panel, signed in as the person (an app token, an API key or the
 * internal hop is refused: only the person's own tab may hold the session):
 *
 *   POST /v1/editor-agent/pair                  { token, projectId|null, editorReady, commandKinds?, drawsCrew? }
 *        → { sessionId, panelSecret, rejoinToken, clientName, agentName, grant, expiresAt, crew, runLimit? }
 *   POST /v1/editor-agent/sessions/:sid/rejoin  { rejoinToken, projectId|null, editorReady, commandKinds?, drawsCrew? }
 *        → the same, with a new panel secret and rejoin token (the old ones stop working)
 *   GET  /v1/editor-agent/sessions/:sid/stream  SSE: editor_ping, editor_command, editor_crew, editor_session_ended,
 *        editor_agent_runs_off, editor_agent_export_off
 *   POST /v1/editor-agent/sessions/:sid/heartbeat { projectId|null, streamId?, commandKinds?, drawsCrew? } → { state, agentRuns?, runLimit?, agentExport? } | 410
 *
 * What the tab says of itself — the command kinds its panel runs, and whether
 * it draws the crew in its view now — it says again with every heartbeat, and
 * what it last said holds (absent means none: a panel older than the list, or
 * than crews). So a tab that paired or rejoined through a server process older
 * than the list is right again within one heartbeat, whichever way it was
 * wrong. Where crews are off (`EDITOR_AGENT_FEATURES` without `crew`) the
 * pairing, the rejoin and the stream hand the tab an empty crew, even one
 * declared while crews were on; the stored crew is left as it is.
 *
 * Where agent-started Edit with AI runs are off (`EDITOR_AGENT_FEATURES`
 * without `runs`, read at each request: the switch also stops runs already
 * going), a tab that says it runs them is told so with every heartbeat
 * (`agentRuns: "off"`): it stops every run an agent started, never the
 * person's own. Where they are on, such a tab is told the session's spending
 * limit for them with the pairing, the rejoin and every heartbeat (`runLimit`:
 * `{ set, credits, spent, left }`), so the panel shows it after a reload and
 * can offer to lower or clear it. The session's runs still going end `interrupted` (reason
 * `runs_off`, keeping their debits), and a stream that attaches while one was
 * going says which (`editor_agent_runs_off`). A tab that names no run kind
 * sees nothing new; the stream of a session with no run going (one that never
 * had a run included) sends nothing new either.
 * Exports an agent started follow the same rule where the deployment turns
 * them off (`EDITOR_AGENT_FEATURES` without `export`): a tab that says it runs
 * them is told `agentExport: "off"` with every heartbeat and cancels every
 * export an agent started; the session's exports still going end `interrupted`
 * (reason `export_off`), the person's allowance for the session goes with them,
 * and a stream that attaches while one was going says which
 * (`editor_agent_export_off`).
 * Where the deployment turns project reads on (`EDITOR_AGENT_FEATURES` lists
 * `projects`), a pairing may say what the person chose for the version the
 * session was opened on (`versionOutcome`: `restored`, `kept_latest` or
 * `not_restored`, the last with `versionReason`: `storage_full`,
 * `held_elsewhere` or `failed`; `session-version.ts`), stored in the
 * pairing's step on a session that names a version and final from then on (a
 * rejoin never says it); elsewhere, and from any other value, nothing is read
 * of it and the answer is as before.
 * `clientName` is "" and `agentName` null when the name cannot be shown
 * as it is (`builtin-agent-names.ts` `shownOutsideName`); the app's name may
 * be a dotted name, shown as text and never as a link.
 *   POST /v1/editor-agent/sessions/:sid/replies { commandId, ok, result?, error?, images? } → 204 | 410 late
 *        (a frames answer's images are checked and stored here; the agent gets their addresses,
 *        or this server's refusal — 422 frames_refused, 403 upload_blocked — which the panel gets too;
 *        it must carry exactly the frames asked, and the frames reserved for it and not stored are
 *        given back here, by the process that took the answer)
 *   POST /v1/editor-agent/sessions/:sid/media   { requestId, items } → 204
 *   POST /v1/editor-agent/sessions/:sid/end     { reason: disconnect|project_changed } → 204
 *
 * Every route after pairing but rejoin needs the panel secret pairing (or the
 * last rejoin) handed out (`X-Editor-Panel`) AND the session's own account:
 * another account's session reads as not found, and a second tab that knows
 * only the session id is refused (`not_this_panel`). The end alone is held by
 * the panel secret whoever is signed in (another person signing in to the tab
 * ends the first one's session as their Disconnect would): an unknown session,
 * a missing secret and a wrong one are one answer there (404
 * `session_not_found`), so ending tells nothing. A reloaded page has lost
 * its panel secret: it rejoins with the rejoin token the tab kept, within the
 * grace window (`AWAY_END_S`) after its last heartbeat. A page never ends the
 * session as it unloads — it cannot tell a reload from a close; a closed tab
 * ends when the grace window runs out (`tab_closed`). Refusals are
 * `{ error: { code, message, recovery } }` (`ee/lib/editor-agent/errors.ts`);
 * a store that does not answer refuses (503 `store_unavailable`). The person
 * check runs as each route's first preHandler, so a refused caller never
 * reaches the rate limiter.
 *
 * Liveness. The tab counts as connected while its stream is live: named live
 * when it attached, and again by each heartbeat that names it (`streamId`) for
 * `LIVE_TTL_S`. The server pings the stream at once and every `PING_MS`
 * (`editor_ping { streamId, seq }`); the panel:
 *   - answers each ping (and each command) with a heartbeat
 *     `{ projectId, streamId }` sent from the stream's own read callback — a
 *     browser slows timers in a hidden tab, but not a stream it is reading —
 *     with one in flight at a time and at most one per 8 s;
 *   - keeps its own `HEARTBEAT_MS` timer as a backstop;
 *   - aborts and reopens the stream when no ping has come for 45 s.
 * Only the newest stream of a session (the session's attach count) carries
 * commands; an older one is told to close.
 */

/** The answers carry base64 frames: 12 at 512 KiB each would not fit, so the panel sends fewer or smaller. */
export const REPLY_BODY_LIMIT = 4 * 1024 * 1024

/** What a tab ends a session for: never its own unloading (a reload rejoins; a closed tab ends by the grace window). */
const END_REASONS = { disconnect: "disconnected_in_tab", project_changed: "project_changed" } as const satisfies Record<string, EndReason>

const projectId = z.string().uuid().transform((id) => id.toLowerCase()).nullable()
/**
 * What the tab says of itself: the command kinds its panel runs, so a command
 * it would not know is refused before it is sent (`tab_outdated`; a kind this
 * server does not know is dropped), and whether it draws the crew in its view
 * now (the crew route's `shown`). Absent means none.
 */
const tabSays = { commandKinds: z.array(z.string().max(32)).max(32).optional(), drawsCrew: z.boolean().optional() }
const pairBody = z.object({ token: z.string().regex(SECRET_PATTERN), projectId, editorReady: z.boolean(), ...tabSays })
const rejoinBody = z.object({ rejoinToken: z.string().regex(SECRET_PATTERN), projectId, editorReady: z.boolean(), ...tabSays })
/** `streamId`: the stream the tab is reading (from its pings), named live again only if it is still the session's. */
const heartbeatBody = z.object({ projectId, streamId: z.string().uuid().nullish(), ...tabSays })
const replyBody = z
  .object({
    commandId: z.string().regex(COMMAND_ID_PATTERN),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z
      .object({
        code: z.string().min(1).max(64),
        message: z.string().max(2_000),
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .optional(),
    images: z
      .object({
        frames: z.array(z.string().min(1)).min(1).max(MAX_FRAMES),
        sheet: z.string().min(1).optional(),
      })
      .optional(),
  })
  .refine((body) => body.ok || body.error !== undefined, { message: "an answer that is not ok carries its error", path: ["error"] })
const mediaBody = z.object({
  requestId: z.string().regex(ADD_REQUEST_ID_PATTERN),
  items: z
    .array(
      z.object({
        assetId: z.string().min(1).max(64),
        ref: z.string().min(1).max(200),
        state: z.enum(["fetching", "importing", "added", "placed", "failed"]),
        mediaId: z.string().min(1).max(200).optional(),
        reason: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(10),
})
const endBody = z.object({ reason: z.enum(["disconnect", "project_changed"]) })

type SessionRequest = FastifyRequest<{ Params: { sid: string } }>

/** The signed-in person, or null when the request was refused (anything but their own sign-in). */
export function personOf(req: FastifyRequest, reply: FastifyReply): string | null {
  const message = "Editor agent sessions are held by the person's own editor tab."
  if (rejectProgrammaticAuth(req, reply, message)) return null
  if (req.authKind !== "jwt" || !req.userId) {
    void reply.status(403).send({ error: { code: "forbidden", message } })
    return null
  }
  return req.userId
}

/** Each route's first preHandler: anything but the person's own sign-in is refused before the rate limiter counts it. */
export async function onlyThePerson(req: FastifyRequest, reply: FastifyReply) {
  if (!personOf(req, reply)) return reply
}

export function sendPanelRefusal(reply: FastifyReply, check: Exclude<PanelCheck, { ok: true }>) {
  if (check.code === "session_ended") return sendEnded(reply, check.reason, check.by)
  return sendRefusal(reply, check.code)
}

function sendEnded(reply: FastifyReply, reason: string | null, by: string | null) {
  const { status, body } = refusalOf("session_ended", { reason: reason ?? "ended" })
  return reply
    .status(status)
    .header("cache-control", "no-store")
    .send({ ...body, reason: reason ?? "ended", by: by ?? "system" })
}

/** Per account, after the auth hook has said who it is. */
const perPerson = (name: string, max: number) => ({
  rateLimit: {
    max,
    timeWindow: "1 minute",
    hook: "preHandler" as const,
    keyGenerator: (req: FastifyRequest) => `editor-agent-${name}:${req.userId ? `user:${req.userId}` : rateLimitKeyGenerator(req)}`,
  },
})
/**
 * Per account and session. The account is part of the key: a session id is not
 * a secret, and another account's requests (refused as not found) must never
 * use up the session's own allowance.
 */
export const perSession = (name: string, max: number) => ({
  rateLimit: {
    max,
    timeWindow: "1 minute",
    hook: "preHandler" as const,
    keyGenerator: (req: FastifyRequest) => `editor-agent-${name}:${req.userId ?? ""}:${String((req.params as { sid?: unknown }).sid ?? "")}`,
  },
})

export interface EditorAgentRouteDeps {
  store?: SessionStore
  relay?: Relay
  frames?: FrameStore
  /** How often the stream is pinged (tests make it short). */
  pingMs?: number
  /** Whether crews are on; read from `EDITOR_AGENT_FEATURES` at each request, unless given. */
  crew?: boolean
  /** The session's agent-started runs (ended when runs are off). */
  runs?: RunStore
  /** Whether agent-started runs are on; read from `EDITOR_AGENT_FEATURES` at each request, unless given. */
  runsOn?: boolean
  /** Whether project reads and sessions on a version are on; read from `EDITOR_AGENT_FEATURES` at each request, unless given. */
  projectsOn?: boolean
  /** The session's agent-started exports (ended when exports are off). */
  exports?: ExportStore
  /** Whether agent-started exports are on; read from `EDITOR_AGENT_FEATURES` at each request, unless given. */
  exportsOn?: boolean
}

const RUN_KINDS: ReadonlySet<string> = new Set(RUN_COMMAND_KINDS)
const EXPORT_KINDS: ReadonlySet<string> = new Set(EXPORT_COMMAND_KINDS)

/**
 * The keys of a frames answer this server writes itself, from what it stored:
 * never taken from the tab's own `result`, so an address or an image the agent
 * is shown is always one this server checked and stored.
 */
const STORED_FRAME_KEYS = SERVER_BUILT_ADDRESS_FIELDS.frames

/** A key as letters only, any case: `sheetUrl`, `sheet_url` and `SheetURL` are one key to an agent's tools. */
const keyLetters = (key: string): string => key.replace(/[^a-z0-9]/gi, "").toLowerCase()
const STORED_FRAME_KEY_LETTERS: ReadonlySet<string> = new Set(STORED_FRAME_KEYS.map(keyLetters))

/**
 * The tab's `result` of a frames answer without the keys this server writes (`STORED_FRAME_KEYS`), in any
 * spelling: the tools rename keys into the agent's (`sheetUrl` → `sheet_url`), so a tab's `sheet_url` would
 * otherwise reach the agent as an address this server never stored.
 */
export function tabFramesResult(result: unknown): Record<string, unknown> {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return {}
  return Object.fromEntries(Object.entries(result as Record<string, unknown>).filter(([key]) => !STORED_FRAME_KEY_LETTERS.has(keyLetters(key))))
}

/**
 * Where the agent's answer is the frames stored, or this server's refusal of
 * them (which the panel is told too), and how many images were stored (each
 * one is charged to the account's hourly budget; the rest of what was reserved
 * is given back). The tab must send exactly what was asked: as many frames as
 * seconds, and a sheet only when one was asked for.
 */
async function framesAnswer(
  frames: FrameStore,
  req: FastifyRequest,
  input: { sessionId: string; commandId: string; userId: string; result: unknown; images: FrameImages | undefined; asked: FramesAsked | undefined },
): Promise<{ answer: TabReply; refused: EditorAgentRefusal | null; stored: number }> {
  const refuse = (refusal: EditorAgentRefusal, stored = 0) => ({
    answer: { ok: false as const, refusal: { code: refusal.code, details: refusal.details } },
    refused: refusal,
    stored,
  })
  if (!input.images) return refuse(new EditorAgentRefusal("frames_refused", { images: 0 }))
  const sent = { frames: input.images.frames.length, sheet: input.images.sheet !== undefined }
  // An answer to a command whose ask is not known (one sent before this rule) is refused too.
  if (!input.asked || sent.frames !== input.asked.frames || sent.sheet !== input.asked.sheet) {
    return refuse(new EditorAgentRefusal("frames_refused", { asked: input.asked ? { frames: input.asked.frames, sheet: input.asked.sheet } : null, sent }))
  }
  try {
    const stored = await frames({ sessionId: input.sessionId, commandId: input.commandId, userId: input.userId, images: input.images })
    return { answer: { ok: true, result: { ...tabFramesResult(input.result), ...stored } }, refused: null, stored: storedImageCount(stored) }
  } catch (err) {
    if (err instanceof EditorAgentRefusal) return refuse(err)
    req.log.warn({ err: (err as Error).message }, "editor agent frames were not stored")
    return refuse(new EditorAgentRefusal("frames_not_stored"), err instanceof FramesNotStoredError ? err.stored : 0)
  }
}

export async function editorAgentRoutes(app: FastifyInstance, deps: EditorAgentRouteDeps = {}): Promise<void> {
  const store = () => deps.store ?? editorAgentSessions()
  const relay = () => deps.relay ?? editorAgentRelay()
  const frames = () => deps.frames ?? editorAgentFrames()
  // Where crews are off the tab is handed none, even one declared while they were on (left stored as it is).
  const crewsOn = () => deps.crew ?? editorAgentFeatureOn("crew")
  const crewHanded = (crew: CrewEntry[]): CrewEntry[] => (crewsOn() ? crew : [])
  // Told to the tab with its pairing and rejoin: it then moves an agent's character with every edit.
  const crewSaid = (): { crewOn?: true } => (crewsOn() ? { crewOn: true } : {})
  // A caller that gives its own session store gives its own run store, or none (then no run is ended here).
  const runs = (): RunStore | null => deps.runs ?? (deps.store ? null : editorAgentRuns())
  const runsAreOn = () => deps.runsOn ?? runsOn()
  // A caller that gives its own session store gives its own export store, or none (then no export is ended here).
  const exports = (): ExportStore | null => deps.exports ?? (deps.store ? null : editorAgentExports())
  const exportsAreOn = () => deps.exportsOn ?? exportsOn()
  /**
   * Exports are off: every export of the session an agent started and that is still going ends interrupted
   * (`export_off`), and the person's allowance goes. Best effort, as for runs: the tab is told whatever the store answers.
   */
  const endAgentExports = async (req: FastifyRequest, sessionId: string): Promise<string[]> => {
    const store = exports()
    if (!store) return []
    try {
      return await store.switchOff(sessionId)
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, "editor agent exports could not be ended where exports are off")
      return []
    }
  }
  /** What the person chose for the session's version, as the pairing body says it: read only where project reads are on. */
  const versionSaid = (body: unknown): VersionSaid => ((deps.projectsOn ?? editorAgentFeatureOn("projects")) ? versionSaidOf(body) : {})
  /**
   * Runs are off: every run of the session an agent started and that is still going ends interrupted, keeping its
   * debit. Best effort: the tab is told to stop them whatever the store answers, and the next heartbeat tries again.
   */
  const endAgentRuns = async (req: FastifyRequest, sessionId: string): Promise<string[]> => {
    const store = runs()
    if (!store) return []
    try {
      const off = await store.switchOff(sessionId)
      return typeof off === "object" ? off.interrupted : []
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, "editor agent runs could not be ended where runs are off")
      return []
    }
  }

  /**
   * The session's spending limit for agent runs (`runLimit`: `{ set, credits, spent, left }`), told a tab that runs
   * them (its kinds name a run kind) where runs are on, so the panel can show it after a reload and offer to lower
   * or clear it. Nothing is added for any other tab, or where runs are off; a limit that cannot be read now is left
   * out (the next heartbeat tells it), never failing the answer.
   */
  const runLimitFor = async (req: FastifyRequest, sessionId: string, kinds: readonly string[] | undefined): Promise<{ runLimit?: LimitState }> => {
    if (!runsAreOn() || !kinds?.some((kind) => RUN_KINDS.has(kind))) return {}
    const store = runs()
    if (!store) return {}
    try {
      const limit = await store.sessionLimit(sessionId)
      return limit ? { runLimit: limit } : {}
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, "editor agent run limit could not be read")
      return {}
    }
  }

  // The streams this process holds: a shutdown ends them first (the panel reconnects to
  // another instance), since the server waits for every open request before it closes.
  const liveStreams = new Set<() => void>()
  app.addHook("preClose", async () => {
    for (const finish of [...liveStreams]) finish()
  })
  // Then, with no request left to answer, this process's connections to the store.
  app.addHook("onClose", async () => {
    if (deps.relay || deps.store) return
    await closeEditorAgentRelay()
    await closeEditorAgentRedis()
  })

  /** The paired session the panel names, or null when refused. */
  const panelSession = async (req: SessionRequest, reply: FastifyReply, userId: string): Promise<SessionRecord | null> => {
    const check = await store().checkPanel(req.params.sid, userId, firstHeaderValue(req.headers[EDITOR_PANEL_HEADER]))
    if (check.ok) return check.record
    await sendPanelRefusal(reply, check)
    return null
  }

  app.post(
    "/v1/editor-agent/pair",
    { preHandler: [onlyThePerson], config: perPerson("pair", 20) },
    editorAgentHandler("Failed to connect the editor", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(pairBody, req, reply)
      if (!body) return reply
      const paired = await store().pair({
        tokenHash: sha256Hex(body.token),
        userId,
        projectId: body.projectId,
        editorReady: body.editorReady,
        commandKinds: body.commandKinds,
        drawsCrew: body.drawsCrew,
        ...versionSaid(req.body),
      })
      if (!paired.ok) return sendRefusal(reply, paired.code)
      const { ok: _ok, ...answer } = paired
      return reply.header("cache-control", "no-store").send({ ...answer, crew: crewHanded(answer.crew), ...crewSaid(), ...(await runLimitFor(req, answer.sessionId, body.commandKinds)) })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/rejoin",
    { preHandler: [onlyThePerson], config: perSession("rejoin", 20) },
    editorAgentHandler("Failed to rejoin the editor session", async (req: SessionRequest, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(rejoinBody, req, reply)
      if (!body) return reply
      const rejoined = await store().rejoin({
        sessionId: req.params.sid,
        rejoinToken: body.rejoinToken,
        userId,
        projectId: body.projectId,
        editorReady: body.editorReady,
        commandKinds: body.commandKinds,
        drawsCrew: body.drawsCrew,
      })
      if (!rejoined.ok) return rejoined.code === "session_ended" ? sendEnded(reply, rejoined.reason, rejoined.by) : sendRefusal(reply, rejoined.code)
      const { ok: _ok, ...answer } = rejoined
      return reply.header("cache-control", "no-store").send({ ...answer, crew: crewHanded(answer.crew), ...crewSaid(), ...(await runLimitFor(req, answer.sessionId, body.commandKinds)) })
    }),
  )

  app.get<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/stream",
    { preHandler: [onlyThePerson], config: perSession("stream", 30) },
    editorAgentHandler("Failed to open the editor stream", async (req: SessionRequest, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const record = await panelSession(req, reply, userId)
      if (!record) return reply

      const sse = await createSSEStream(req, reply, { cacheControl: "no-store" })
      // Headers go out with the first write: the panel learns at once that the stream is open.
      sse.sendComment("open")
      const streamId = randomUUID()
      let detach: (() => Promise<void>) | null = null
      let pingTimer: NodeJS.Timeout | null = null
      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        if (pingTimer) clearInterval(pingTimer)
        liveStreams.delete(finish)
        sse.close()
        if (detach) void detach().catch(() => undefined)
      }
      /** Tells the tab the session ended, as the store has it, and closes the stream. */
      const tellEnded = (ended: SessionRecord | null) => {
        sse.sendEvent({ type: "editor_session_ended", data: { reason: ended?.endedReason ?? "ended", by: ended?.endedBy ?? "system" } })
        finish()
      }
      // The session's crew: sent once the stream is attached, and again after every change.
      const crew = crewFeed({
        read: async () => crewHanded(await store().crewOf(record.sessionId)),
        send: (agents) => sse.sendEvent({ type: "editor_crew", data: { crew: agents } }),
        isOpen: () => !finished,
      })
      // The RESPONSE's close: the person's tab went away (or the stream was ended here).
      reply.raw.once("close", finish)
      liveStreams.add(finish)
      try {
        detach = await relay().attach(record.sessionId, streamId, {
          onCommand: (command) => sse.sendEvent({ type: "editor_command", data: { ...command } }),
          onEnded: (reason, by) => {
            sse.sendEvent({ type: "editor_session_ended", data: { reason, by } })
            finish()
          },
          onSuperseded: finish,
          onCrewChanged: () => void crew.refresh(),
        })
      } catch (err) {
        req.log.warn({ err: (err as Error).message }, "editor agent stream could not attach")
        const { body } = refusalOf("store_unavailable")
        sse.sendEvent({ type: "error", data: { code: body.error.code, message: body.error.message } })
        finish()
        return reply
      }
      // The session ended while the stream opened: nothing was attached.
      if (!detach) {
        tellEnded(await store().load(record.sessionId).catch(() => null))
        return reply
      }
      if (finished) {
        await detach().catch(() => undefined)
        return reply
      }
      // An end that landed while the stream attached is told now, not missed.
      const now = await store().load(record.sessionId).catch(() => null)
      if (now?.state === "ended") {
        tellEnded(now)
        return reply
      }
      // The crew before the first ping, so the tab draws the session's agents before it hears from them.
      await crew.refresh()
      // Runs are off: what an agent started and still goes ends now, and the tab is told which (it stops them).
      if (!runsAreOn()) {
        const interrupted = await endAgentRuns(req, record.sessionId)
        if (interrupted.length > 0 && !finished) sse.sendEvent({ type: "editor_agent_runs_off", data: { interrupted } })
      }
      // Exports are off: the same for an export an agent started (the tab cancels it).
      if (!exportsAreOn()) {
        const interrupted = await endAgentExports(req, record.sessionId)
        if (interrupted.length > 0 && !finished) sse.sendEvent({ type: "editor_agent_export_off", data: { interrupted } })
      }
      // The tab left while the end or the crew was read: `finish` has detached it, and nothing is pinged.
      if (finished) return reply
      // The pings the tab answers with heartbeats: the first at once, so the tab learns its stream id.
      let pings = 0
      const ping = () => sse.sendEvent({ type: "editor_ping", data: { streamId, seq: ++pings } })
      ping()
      pingTimer = setInterval(ping, deps.pingMs ?? PING_MS)
      pingTimer.unref?.()
      return reply
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/heartbeat",
    { preHandler: [onlyThePerson], config: perSession("heartbeat", 30) },
    editorAgentHandler("Failed to keep the editor session", async (req: SessionRequest, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(heartbeatBody, req, reply)
      if (!body) return reply
      const record = await panelSession(req, reply, userId)
      if (!record) return reply
      const beat = await store().heartbeat(record, body.projectId, body.streamId ?? null, { commandKinds: body.commandKinds, drawsCrew: body.drawsCrew })
      if ("ended" in beat) return sendEnded(reply, beat.ended.reason, beat.ended.by)
      if ("missing" in beat) return sendRefusal(reply, "session_not_found")
      // Exports are off and the tab runs them: it cancels every export an agent started (the server ends the ones going).
      const exportOff = !exportsAreOn() && body.commandKinds?.some((kind) => EXPORT_KINDS.has(kind)) ? { agentExport: "off" as const } : {}
      if ("agentExport" in exportOff) await endAgentExports(req, record.sessionId)
      // Runs are off and the tab runs them: it stops every run an agent started (the server ends the ones still going).
      if (!runsAreOn() && body.commandKinds?.some((kind) => RUN_KINDS.has(kind))) {
        await endAgentRuns(req, record.sessionId)
        return reply.header("cache-control", "no-store").send({ ...beat, agentRuns: "off", ...exportOff })
      }
      // Runs are on and the tab runs them: the session's limit as it stands, for the panel's limit line.
      return reply.header("cache-control", "no-store").send({ ...beat, ...(await runLimitFor(req, record.sessionId, body.commandKinds)), ...exportOff })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/replies",
    { bodyLimit: REPLY_BODY_LIMIT, preHandler: [onlyThePerson], config: perPerson("replies", 600) },
    editorAgentHandler("Failed to take the editor's answer", async (req: SessionRequest, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(replyBody, req, reply)
      if (!body) return reply
      const record = await panelSession(req, reply, userId)
      if (!record) return reply
      const pending = await relay().takePending(record.sessionId, body.commandId, userId)
      if (!pending) return sendRefusal(reply, "late_answer")
      const tabAnswer: TabReply = body.ok
        ? { ok: true, ...(body.result !== undefined ? { result: body.result } : {}) }
        : { ok: false, error: { code: body.error!.code, message: body.error!.message, ...(body.error!.details ? { details: body.error!.details } : {}) } }
      // This process took the command's answer, so it alone settles the frames reserved for it: what was stored
      // stays counted, and the rest (all of it on a tab error or a refusal) is given back, whatever happens next.
      let storedImages = 0
      let answer: TabReply = tabAnswer
      let refused: EditorAgentRefusal | null = null
      let delivered: Awaited<ReturnType<Relay["deliver"]>>
      try {
        // Frames are stored here, by the process that took the answer, and the agent is answered their addresses.
        if (pending.kind === "frames" && body.ok) {
          const taken = await framesAnswer(frames(), req, {
            sessionId: record.sessionId,
            commandId: body.commandId,
            userId,
            result: body.result,
            images: body.images,
            asked: pending.frames,
          })
          ;({ answer, refused, stored: storedImages } = taken)
        }
        delivered = await relay().deliver(pending, body.commandId, answer)
      } finally {
        if (pending.frames) await giveBackFrames(req, store(), userId, pending.frames, storedImages)
      }
      if (refused) return sendRefusal(reply, refused.code, refused.details)
      // The agent was told the answer was too large to pass on; the panel is told the same.
      if (delivered === "too_large") return sendRefusal(reply, "answer_too_large", { kind: pending.kind, limitBytes: MAX_ANSWER_BYTES })
      if (delivered === "gone") return sendRefusal(reply, "late_answer")
      return reply.status(204).send()
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/media",
    { preHandler: [onlyThePerson], config: perSession("media", 120) },
    editorAgentHandler("Failed to record the media state", async (req: SessionRequest, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(mediaBody, req, reply)
      if (!body) return reply
      const record = await panelSession(req, reply, userId)
      if (!record) return reply
      const known = await store().recordMediaState(record.sessionId, body.requestId, body.items)
      if (!known) return sendRefusal(reply, "unknown_request")
      return reply.status(204).send()
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/end",
    { preHandler: [onlyThePerson], config: perSession("end", 30) },
    editorAgentHandler("Failed to end the editor session", async (req: SessionRequest, reply) => {
      if (!personOf(req, reply)) return reply
      const body = bodyOf(endBody, req, reply)
      if (!body) return reply
      // The panel secret alone, not the account: the tab calls with whoever is signed in now, and
      // another person signing in to it ends the first one's session as their Disconnect would.
      // Ending an ended session is answered as ending it: the tab may send it twice.
      const ended = await store().endByPanel(req.params.sid, firstHeaderValue(req.headers[EDITOR_PANEL_HEADER]), END_REASONS[body.reason])
      if (ended === "not_found") return sendRefusal(reply, "session_not_found")
      return reply.status(204).send()
    }),
  )
}
