import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import { agentOf, onlyTheMcpHop, ownSessionOf, perUser, type Agent, type SessionRequest } from "../lib/editor-agent/agent-gate.js"
import { sendRefusal, type Details } from "../lib/editor-agent/errors.js"
import { editorAgentExports, isExportEnd, type ExportStore } from "../lib/editor-agent/export-store.js"
import { endReasonOf, exportCommandArgs, exportStartBody, exportView, isExportId, type ExportTab } from "../lib/editor-agent/export-wire.js"
import { AWAY_END_S, COMMAND_BUDGET_MS, EDITOR_WRITE_SCOPE, newExportId, type ExportCommandKind } from "../lib/editor-agent/keys.js"
import { editorAgentRelay, neverReachedTab, type Relay, type RelayOutcome } from "../lib/editor-agent/relay.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { exportsOn } from "../lib/editor-agent/run-kinds.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"
import { tabAnswerForApp, tabFieldsForApp } from "../lib/editor-agent/tab-answers.js"

/**
 * An agent's exports of the project open in the person's editor tab (Cloud),
 * where the deployment turns them on (`EDITOR_AGENT_FEATURES` lists `export`;
 * elsewhere none of these routes is registered, and a call finds no route,
 * 404). Reached only by the MCP hop, checked as every route of the agent's
 * side is (`ee/lib/editor-agent/agent-gate.ts`): an OAuth app's MCP session,
 * on a session of its own account AND app. Starting and cancelling need the
 * grant's `editor:write` and a session opened for editing; reading needs
 * `editor:read`. An agent sees only its own session's exports.
 *
 *   POST /v1/editor-agent/internal/sessions/:sid/exports { expectRevision, size?, quality? } → { exportId, state }
 *   GET  /v1/editor-agent/internal/sessions/:sid/exports/:eid                                → the export
 *   POST /v1/editor-agent/internal/sessions/:sid/exports/:eid/cancel {}                      → { exportId, state }
 *
 * The export itself is the tab's, in the person's browser: the editor renders
 * the timeline exactly at the revision the agent checked (it refuses a moved
 * one), the page uploads the video to the person's Media and cuts a version
 * labelled "Exported", and the panel posts the export's state to the server
 * (`editor-agent-exports.ts`), which is what reading an export answers,
 * whether the tab is busy, hidden or gone.
 *
 * The person allows exports once per session, in the panel: until they did,
 * a start waits for them (`awaiting_person`), and only their press in the
 * panel's Allow dialog moves it on (the panel's `allow` route). No route here
 * sets the allowance.
 *
 * An export waits for the person at most `EXPORT_WAIT_S` (ten minutes), then
 * ends `expired`. Once the person said Not now, the session's later exports
 * are refused (`exports_declined`); an expiry never refuses them by itself, but
 * after `EXPORTS_UNANSWERED_MAX` asks the person never answered (expired, or
 * cancelled by the agent while waiting for them) the session's later exports
 * are refused too (`exports_unanswered`).
 *
 * One export at a time per session (`export_busy`), none while an Edit with AI
 * run an agent started holds the tab (`run_busy`), and at most
 * `EXPORTS_PER_HOUR` starts an hour per account (`exports_rate_limited`; a
 * start the tab never got or refused is given back). A start whose outcome is
 * not known keeps the slot until the panel reports it, a cancel the tab
 * answers `export_not_found` frees it (`interrupted`), a reloaded tab names
 * another, or the session ends. Nothing of a body is logged.
 *
 * Exports cost no credits; the video counts toward the person's storage.
 */

const cancelBody = z.object({}).strict()
/** What an agent sends the export routes, which the export commands a tab gets are built from: read by the guard that no operation reaches a tab unchecked. */
export const EXPORT_BODIES = [exportStartBody, cancelBody] as const

type ExportRequest = SessionRequest & { params: { sid: string; eid: string } }

export interface EditorAgentInternalExportsRouteDeps {
  store?: SessionStore
  relay?: Relay
  exports?: ExportStore
  /** Whether exports are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  exportsOn?: boolean
}

const HOUR_MS = 3_600_000

export async function editorAgentInternalExportsRoutes(app: FastifyInstance, deps: EditorAgentInternalExportsRouteDeps = {}): Promise<void> {
  if (!(deps.exportsOn ?? exportsOn())) return
  const store = () => deps.store ?? editorAgentSessions()
  const relay = () => deps.relay ?? editorAgentRelay()
  const exports = () => deps.exports ?? editorAgentExports()
  const ownSession = ownSessionOf(store)
  const send = <T>(reply: FastifyReply, body: T) => reply.header("cache-control", "no-store").send(body)

  /** An export command may be sent: the grant and the session may edit, the tab is paired, ready, and says it runs the kind. */
  const mayExport = async (reply: FastifyReply, agent: Agent, record: SessionRecord, kind: ExportCommandKind): Promise<boolean> => {
    if (!agent.mayEdit) return void (await sendRefusal(reply, "editor_not_granted", { scope: EDITOR_WRITE_SCOPE })), false
    if (record.grant !== "edit") return void (await sendRefusal(reply, "read_only_session")), false
    if (record.state !== "paired") return void (await sendRefusal(reply, "not_paired_yet", { linkExpiresAt: record.linkExpiresAt })), false
    if (!record.editorReady) return void (await sendRefusal(reply, "editor_too_old")), false
    // A panel older than exports would refuse a kind it does not know.
    if (!record.panelKinds.includes(kind)) return void (await sendRefusal(reply, "tab_outdated")), false
    return true
  }

  /** The tab's answer to an export command that was not a result: the relay's refusal, or the tab's shaped for the app. */
  const refuseOutcome = (reply: FastifyReply, outcome: RelayOutcome, command: Details) => {
    if (outcome.status === "refused") return sendRefusal(reply, outcome.code, { ...outcome.details, ...command })
    if (outcome.reply.ok) return sendRefusal(reply, "editor_error")
    // A timeline that moved is said in an export's own words (the batch words would not fit).
    const refused = tabRefusalOf(outcome)
    if (refused?.code === "revision_changed") {
      const revision = typeof refused.details?.revision === "number" ? refused.details.revision : undefined
      return sendRefusal(reply, "export_revision_changed", { ...command, ...(revision !== undefined ? { revision } : {}) })
    }
    // The tab's refusal reaches the app only as the read allowlist passes its words and details (`tab-answers.ts`).
    const answer = tabAnswerForApp(String(command.kind), outcome.reply, command)
    if (answer.ok) return sendRefusal(reply, "editor_error")
    return reply.status(answer.status).header("cache-control", "no-store").send(answer.body)
  }

  const tabOf = async (record: SessionRecord): Promise<ExportTab> => {
    if (record.state === "ended") return "ended"
    if (record.state === "waiting") return "waiting_for_tab"
    return (await store().liveStream(record.sessionId)) ? "connected" : "tab_away"
  }

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/exports",
    { preHandler: [onlyTheMcpHop], config: perUser("exports", 30) },
    editorAgentHandler("Failed to start the export", async (req: SessionRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const body = bodyOf(exportStartBody, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      if (!(await mayExport(reply, agent, record, "export_start"))) return reply
      if (!(await store().liveStream(record.sessionId))) {
        return sendRefusal(reply, "tab_not_connected", { rejoinableUntil: (record.lastSeenAt ?? record.pairedAt ?? Date.now()) + AWAY_END_S * 1000 })
      }
      const exportId = newExportId()
      const settings = { size: body.size, quality: body.quality }
      const started = await exports().start(record.sessionId, {
        exportId,
        expectRevision: body.expectRevision,
        settings,
        projectId: record.heldProjectId || record.projectId,
        by: { sessionId: record.sessionId, userId: record.userId, appId: record.appId, clientName: record.clientName },
        createdAt: Date.now(),
      })
      if ("refused" in started) {
        if (started.refused === "exports_declined") return sendRefusal(reply, "exports_declined")
        if (started.refused === "exports_unanswered") return sendRefusal(reply, "exports_unanswered")
        if (started.refused === "export_busy") return sendRefusal(reply, "export_busy", { exportId: started.exportId })
        if (started.refused === "run_busy") return sendRefusal(reply, "run_busy", { runId: started.runId, kind: "export_start" })
        if (started.refused === "exports_rate_limited") return sendRefusal(reply, "exports_rate_limited", { retryAfterSeconds: Math.ceil((HOUR_MS - (Date.now() % HOUR_MS)) / 1000) })
        if (started.refused === "session_ended") return sendEndedOf(reply, store(), record.sessionId)
        return sendRefusal(reply, "session_not_found")
      }
      const command = { kind: "export_start", exportId }
      let outcome: RelayOutcome
      try {
        outcome = await relay().send(record, "export_start", exportCommandArgs.start(exportId, body.expectRevision, settings, started.state === "awaiting_person"), {
          budgetMs: COMMAND_BUDGET_MS.export_start,
        })
      } catch (err) {
        // Nothing was sent (the relay throws only before it publishes): the export did not start, and the hour gets it back.
        await exports()
          .end(record.sessionId, exportId, "failed", "not_sent", { refund: true })
          .catch(() => null)
        throw err
      }
      if (outcome.status === "answered" && outcome.reply.ok) {
        const said = isRecordOf(outcome.reply.result)?.state
        return send(reply, { exportId, state: said === "awaiting_person" || said === "rendering" ? said : started.state, settings })
      }
      const refused = tabRefusalOf(outcome)
      if (neverReachedTab(outcome) || refused) {
        // Never reached a tab, or the tab answered that it did not start it: the export failed, and the hour gets it back.
        // Kept from the closed list of reasons, never as the tab's own code.
        const reason = endReasonOf(neverReachedTab(outcome) ? outcome.code : typeof refused?.code === "string" ? refused.code : "")
        await exports().end(record.sessionId, exportId, "failed", reason, { refund: true })
      }
      // Any other outcome (no answer in time, an answer lost) may hide an export the tab took: it keeps the slot as
      // `starting` until the panel reports it, a cancel frees it, or the session ends. Its refusal says to read it first.
      return refuseOutcome(reply, outcome, command)
    }),
  )

  app.get<{ Params: { sid: string; eid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/exports/:eid",
    { preHandler: [onlyTheMcpHop], config: perUser("export-read", 600) },
    editorAgentHandler("Failed to read the export", async (req: ExportRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      // An ended session's exports stay readable (only read) for the hour the ended session is kept.
      const record = await ownSession(req, reply, agent, { live: false })
      if (!record) return reply
      const eid = req.params.eid
      // One that waited for the person past its time is read as it ended: expired.
      if (record.state !== "ended") await exports().expireDue(record.sessionId)
      const found = isExportId(eid) ? await exports().exportOf(record.sessionId, eid, { afterEnd: record.state === "ended" }) : null
      if (!found) return sendRefusal(reply, "export_not_found", { exportId: eid })
      // What the panel reported reaches the app only as the read allowlist passes it.
      return send(reply, tabFieldsForApp(exportView(found, await tabOf(record))))
    }),
  )

  app.post<{ Params: { sid: string; eid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/exports/:eid/cancel",
    { preHandler: [onlyTheMcpHop], config: perUser("export-cancel", 60) },
    editorAgentHandler("Failed to cancel the export", async (req: ExportRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      if (!bodyOf(cancelBody, req, reply)) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      if (!(await mayExport(reply, agent, record, "export_cancel"))) return reply
      const eid = req.params.eid
      const found = isExportId(eid) ? await exports().exportOf(record.sessionId, eid) : null
      if (!found) return sendRefusal(reply, "export_not_found", { exportId: eid })
      // An export that ended is over already: cancelling it changes nothing.
      if (isExportEnd(found.state)) return send(reply, { exportId: eid, state: found.state })
      const outcome = await relay().send(record, "export_cancel", exportCommandArgs.cancel(eid), { budgetMs: COMMAND_BUDGET_MS.export_cancel })
      if (outcome.status === "answered" && outcome.reply.ok) return send(reply, { exportId: eid, state: "cancelling" })
      if (tabRefusalOf(outcome)?.code === "export_not_found") {
        // The tab does not hold it (a start whose outcome was not known and never reached it, or a reloaded page): it
        // ends interrupted, and the session can export again — unless it had ended otherwise first.
        const done = await exports().end(record.sessionId, eid, "interrupted", "tab_lost")
        if (done === "session_ended") return sendEndedOf(reply, store(), record.sessionId)
        if (done === "session_not_found") return sendRefusal(reply, "session_not_found")
        if (done === "export_not_found") return sendRefusal(reply, "export_not_found", { exportId: eid })
        return send(reply, { exportId: eid, state: done === "done" ? "interrupted" : done.kept })
      }
      return refuseOutcome(reply, outcome, { kind: "export_cancel", exportId: eid })
    }),
  )
}

const isRecordOf = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

/**
 * The tab's own refusal of an export command, read for its code only: it did
 * not carry the command out. Null for anything else — a result, a refusal the
 * relay made, or one this server put in place of the tab's answer.
 */
function tabRefusalOf(outcome: RelayOutcome): { code: string; details?: Record<string, unknown> } | null {
  if (outcome.status !== "answered" || outcome.reply.ok || !("error" in outcome.reply)) return null
  return outcome.reply.error
}

/** The session ended while the call was made: said with why, as every route of the agent's side says it. */
async function sendEndedOf(reply: FastifyReply, store: SessionStore, sessionId: string) {
  const ended = await store.load(sessionId)
  return sendRefusal(reply, "session_ended", { reason: ended?.endedReason ?? "ended", by: ended?.endedBy ?? "system" })
}

