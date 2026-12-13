import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import { EDITOR_PANEL_HEADER } from "../../lib/editor-agent-headers.js"
import { firstHeaderValue } from "../../lib/request-helpers.js"
import { sendRefusal } from "../lib/editor-agent/errors.js"
import { RUN_ID_PATTERN, RUN_LIMIT_MAX } from "../lib/editor-agent/keys.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { runsOn } from "../lib/editor-agent/run-kinds.js"
import { editorAgentRuns, isEndState, type RunStore } from "../lib/editor-agent/run-store.js"
import { runReportBody } from "../lib/editor-agent/run-wire.js"
import { runChargeRead, settleEndedRun, settleEndedRuns, type RunChargeReader } from "../lib/editor-agent/run-settle.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"
import { onlyThePerson, perSession, personOf, sendPanelRefusal } from "./editor-agent.js"

/**
 * The editor tab's side of an agent's Edit with AI runs (Cloud), where the
 * deployment turns them on (`EDITOR_AGENT_FEATURES` lists `runs`; elsewhere
 * none is registered, 404). Held exactly as the tab's other routes are
 * (`editor-agent.ts`): the person's own sign-in only (an app token, an API
 * key, a billing key or the internal hop is refused `403 forbidden`), the
 * session's panel secret (`X-Editor-Panel`) and the session's own account.
 *
 *   POST /v1/editor-agent/sessions/:sid/runs/:rid   the run's report → 204; a kept end → { limit } (after what the run did not use went back)
 *   POST /v1/editor-agent/sessions/:sid/limit       { credits, runId? } → { limit, run? }
 *   POST /v1/editor-agent/sessions/:sid/limit/lower { credits | null } → { limit }
 *   POST /v1/editor-agent/sessions/:sid/held-run    { runId | null } → { interrupted }
 *   POST /v1/editor-agent/sessions/:sid/person-run  { on } → 204
 *
 * The limit is the person's: the panel sends it only from the person's own
 * Allow in its dialog, which no agent command can press; an agent never
 * reaches these routes (its connection is an app token or the internal hop).
 * The panel's limit line can only lower the limit or clear it (`limit/lower`:
 * a figure above the limit changes nothing, `409 limit_not_lower`); raising it
 * stays the dialog's, behind its wait for a deliberate press.
 * With a waiting run named, setting the limit and starting that run are one
 * step: the panel starts a paid run of an agent's only once this route, or
 * the run_start command, says it is starting.
 *
 * A report is kept only when newer than the last (`seq`), and only along the
 * run's lifecycle: a run waiting for the person is never reported as going.
 * After a reload, the panel names the run it still holds (none: a reloaded
 * page holds none), and the run it no longer holds ends `interrupted`. Nothing
 * here is logged of a body.
 */

/** A report carries the run's log and results: bounded by its shape well below this. */
const REPORT_BODY_LIMIT = 128 * 1024

const limitBody = z.object({ credits: z.number().int().min(0).max(RUN_LIMIT_MAX), runId: z.string().regex(RUN_ID_PATTERN).optional() }).strict()
/** A lower limit, or `null` to clear it (every next run that costs anything asks the person again). */
const lowerBody = z.object({ credits: z.number().int().min(0).max(RUN_LIMIT_MAX).nullable() }).strict()
const heldBody = z.object({ runId: z.string().regex(RUN_ID_PATTERN).nullable() }).strict()
const personRunBody = z.object({ on: z.boolean() }).strict()

type RunRequest = { params: { sid: string; rid: string } }

export interface EditorAgentRunsRouteDeps {
  store?: SessionStore
  runs?: RunStore
  /** Whether runs are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  runsOn?: boolean
  /** What a run's holds charged, read from its own usage logs (tests give their own). */
  runCharge?: RunChargeReader
}

export async function editorAgentRunsRoutes(app: FastifyInstance, deps: EditorAgentRunsRouteDeps = {}): Promise<void> {
  if (!(deps.runsOn ?? runsOn())) return
  const store = () => deps.store ?? editorAgentSessions()
  const runs = () => deps.runs ?? editorAgentRuns()
  const runCharge = deps.runCharge ?? runChargeRead

  /** The paired session the panel names, of the signed-in person, or null when refused (answered here). */
  const panelSession = async (sid: string, headers: Record<string, unknown>, reply: FastifyReply, userId: string): Promise<SessionRecord | null> => {
    const check = await store().checkPanel(sid, userId, firstHeaderValue(headers[EDITOR_PANEL_HEADER] as string | string[] | undefined))
    if (check.ok) return check.record
    await sendPanelRefusal(reply, check)
    return null
  }
  const ended = async (reply: FastifyReply, sessionId: string, refused: "session_not_found" | "session_ended") => {
    if (refused === "session_not_found") return sendRefusal(reply, "session_not_found")
    const record = await store().load(sessionId)
    return sendRefusal(reply, "session_ended", { reason: record?.endedReason ?? "ended", by: record?.endedBy ?? "system" })
  }

  app.post<{ Params: { sid: string; rid: string } }>(
    "/v1/editor-agent/sessions/:sid/runs/:rid",
    { bodyLimit: REPORT_BODY_LIMIT, preHandler: [onlyThePerson], config: perSession("run-report", 180) },
    editorAgentHandler("Failed to record the Edit with AI run", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(runReportBody, req, reply)
      if (!body) return reply
      const { sid, rid } = (req as unknown as RunRequest).params
      const record = await panelSession(sid, req.headers, reply, userId)
      if (!record) return reply
      if (!RUN_ID_PATTERN.test(rid)) return sendRefusal(reply, "run_not_found", { runId: rid })
      const kept = await runs().report(record.sessionId, rid, {
        seq: body.seq,
        state: body.state,
        body,
        ...(body.question ? { question: { id: body.question.id, extraCredits: body.question.extraCredits } } : {}),
        ...(body.answered ? { answered: body.answered } : {}),
        jobCount: body.jobIds?.length ?? 0,
      })
      if ("refused" in kept) return ended(reply, record.sessionId, kept.refused)
      if (kept.state === "run_not_found") return sendRefusal(reply, "run_not_found", { runId: rid })
      if (kept.state === "run_ended") return sendRefusal(reply, "run_ended", { state: kept.ended })
      if (kept.state === "not_started") return sendRefusal(reply, "run_not_started")
      // The run's end: once its jobs have settled, the part of its debit it did not use goes back to the limit
      // (asked again on the session's next quote, start, Allow or read while they have not). Never fails the report.
      // The panel is answered the limit as it stands after it, to show what is left.
      if (kept.state === "kept" && isEndState(body.state)) {
        await settleEndedRun(runs(), runCharge, record.userId, record.sessionId, rid)
        const { limit } = await runs().sessionRuns(record.sessionId)
        return reply.header("cache-control", "no-store").send({ limit })
      }
      // Kept, or older than the newest kept (nothing to do).
      return reply.status(204).send()
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/limit",
    { preHandler: [onlyThePerson], config: perSession("run-limit", 20) },
    editorAgentHandler("Failed to set the session's spending limit", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(limitBody, req, reply)
      if (!body) return reply
      const record = await panelSession((req.params as { sid: string }).sid, req.headers, reply, userId)
      if (!record) return reply
      // What ended runs did not use is back in the limit before the person's Allow is measured against it.
      await settleEndedRuns(runs(), runCharge, record.userId, record.sessionId)
      const allowed = await runs().allow(record.sessionId, body.credits, body.runId ?? null)
      if ("refused" in allowed) {
        if (allowed.refused === "session_not_found" || allowed.refused === "session_ended") return ended(reply, record.sessionId, allowed.refused)
        if (allowed.refused === "limit_below_run") return sendRefusal(reply, "limit_below_run", { required: allowed.required })
        const state = "state" in allowed ? allowed.state : null
        if (state === null) return sendRefusal(reply, "run_not_found", { runId: body.runId })
        return isEndState(state) ? sendRefusal(reply, "run_ended", { state }) : sendRefusal(reply, "run_not_waiting", { state })
      }
      const { limit } = await runs().sessionRuns(record.sessionId)
      return reply.header("cache-control", "no-store").send({ limit, ...(body.runId && allowed.state === "starting" ? { run: { runId: body.runId, state: "starting" } } : {}) })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/limit/lower",
    { preHandler: [onlyThePerson], config: perSession("run-limit-lower", 20) },
    editorAgentHandler("Failed to lower the session's spending limit", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(lowerBody, req, reply)
      if (!body) return reply
      const record = await panelSession((req.params as { sid: string }).sid, req.headers, reply, userId)
      if (!record) return reply
      // What ended runs did not use is back in the limit first, so the answer says what is really left.
      await settleEndedRuns(runs(), runCharge, record.userId, record.sessionId)
      const lowered = await runs().lower(record.sessionId, body.credits)
      if ("refused" in lowered) {
        if (lowered.refused === "limit_not_lower") return sendRefusal(reply, "limit_not_lower", { limit: lowered.limit })
        return ended(reply, record.sessionId, lowered.refused)
      }
      return reply.header("cache-control", "no-store").send({ limit: lowered.limit })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/held-run",
    { preHandler: [onlyThePerson], config: perSession("held-run", 20) },
    editorAgentHandler("Failed to record the run the tab holds", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(heldBody, req, reply)
      if (!body) return reply
      const record = await panelSession((req.params as { sid: string }).sid, req.headers, reply, userId)
      if (!record) return reply
      const { active } = await runs().sessionRuns(record.sessionId)
      // The session's run that holds the tab (one at a time) and that the tab no longer holds ends interrupted.
      if (!active || active === body.runId) return reply.header("cache-control", "no-store").send({ interrupted: null })
      const done = await runs().interrupt(record.sessionId, active)
      if (done === "session_not_found" || done === "session_ended") return ended(reply, record.sessionId, done)
      return reply.header("cache-control", "no-store").send({ interrupted: done === "interrupted" ? active : null })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/person-run",
    { preHandler: [onlyThePerson], config: perSession("person-run", 60) },
    editorAgentHandler("Failed to record the person's own run", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(personRunBody, req, reply)
      if (!body) return reply
      const record = await panelSession((req.params as { sid: string }).sid, req.headers, reply, userId)
      if (!record) return reply
      const set = await runs().setPersonRun(record.sessionId, body.on)
      if (set !== "set") return ended(reply, record.sessionId, set)
      return reply.status(204).send()
    }),
  )
}
