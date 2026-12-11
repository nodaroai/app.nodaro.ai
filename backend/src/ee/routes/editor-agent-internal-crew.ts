import type { FastifyInstance } from "fastify"
import { editorAgentFeatureOn } from "../../lib/config.js"
import { agentOf, onlyTheMcpHop, ownSessionOf, perUser, type SessionRequest } from "../lib/editor-agent/agent-gate.js"
import { crewBody, resolveCrew, type CrewEntry } from "../lib/editor-agent/crew.js"
import { sendRefusal } from "../lib/editor-agent/errors.js"
import { CREW_WRITES_PER_MINUTE } from "../lib/editor-agent/keys.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"

/**
 * An agent declares its crew (Cloud): the sub-agents it works with in the
 * person's editor tab, each drawn there as a character of its own. Reached
 * only by the MCP hop, checked as every route of the agent's side is
 * (`ee/lib/editor-agent/agent-gate.ts`): an OAuth app's MCP session whose
 * grant holds `editor:read` (declaring a crew changes nothing in the
 * project), on a session of its own account and app that has not ended.
 *
 *   PUT /v1/editor-agent/internal/sessions/:sid/crew { agents: [{ agent, name, color?, role?, home? }] }
 *       → { crew: [{ agent, name, color, role, home }], shown, note? }
 *
 * The declaration replaces the session's crew whole (`[]` clears it); what an
 * agent may declare, and why one is refused, is `ee/lib/editor-agent/crew.ts`.
 * At most `CREW_WRITES_PER_MINUTE` declarations a minute per session
 * (`crew_rate_limited`; a refused one is not counted).
 *
 * `shown` says whether the tab draws it now, and is false (with a `note`
 * saying when it will) while no tab is paired (once it opens the link), while
 * the tab is away (when it comes back), while the tab has not said it draws
 * crews (an older panel: after a reload) or says its view cannot draw one now
 * (once it can: its next heartbeat says so), and while the tab's stream is
 * held by a server process that does not pass crews on (an older one during an
 * update, or one that stopped: when its stream reconnects).
 *
 * Nothing here is logged: names and roles are the agent's own words, and can
 * be personal.
 *
 * The route exists only where the deployment has turned crews on
 * (`EDITOR_AGENT_FEATURES` lists `crew`): elsewhere it is not registered, and
 * a call finds no route (404), as before crews existed.
 */

export interface EditorAgentInternalCrewRouteDeps {
  store?: SessionStore
  /** Whether crews are on; read from `EDITOR_AGENT_FEATURES` when the route registers, unless given. */
  crew?: boolean
}

/**
 * Whether the tab draws the crew now, and if not, when it will. `receivers`:
 * the streams that heard the change; `liveStream`: the stream the session names
 * live, read only when none heard it.
 */
async function shownTo(record: SessionRecord, receivers: number, liveStream: () => Promise<string | null>): Promise<{ shown: boolean; note?: string }> {
  if (record.state === "waiting") return { shown: false, note: "No tab has opened the link yet: the tab draws the crew when it does." }
  if (receivers === 0 && (await liveStream()) === null) return { shown: false, note: "The tab is not connected now: it draws the crew when it comes back." }
  if (!record.drawsCrew) {
    return record.panelKinds.includes("show")
      ? { shown: false, note: "The tab cannot draw the crew in its current view: it draws it as soon as it can." }
      : { shown: false, note: "The tab has not said it draws crews: an older panel draws the crew after a reload." }
  }
  if (receivers === 0) {
    return { shown: false, note: "The tab's stream is held by a server process that does not pass crews on (an older one during an update): the tab draws the crew when its stream reconnects." }
  }
  return { shown: true }
}

export async function editorAgentInternalCrewRoutes(app: FastifyInstance, deps: EditorAgentInternalCrewRouteDeps = {}): Promise<void> {
  if (!(deps.crew ?? editorAgentFeatureOn("crew"))) return
  const store = () => deps.store ?? editorAgentSessions()
  const ownSession = ownSessionOf(store)

  app.put<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/crew",
    { preHandler: [onlyTheMcpHop], config: perUser("crew", 60) },
    editorAgentHandler("Failed to set the editor session's crew", async (req: SessionRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const body = bodyOf(crewBody, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      const resolved = resolveCrew(body.agents, await store().crewOf(record.sessionId))
      if (!resolved.ok) return sendRefusal(reply, resolved.code, resolved.details)
      const counted = await store().countPerMinute("crew-writes", record.sessionId, CREW_WRITES_PER_MINUTE)
      if (!counted.ok) return sendRefusal(reply, "crew_rate_limited", { retryAfterSeconds: counted.retryAfterSeconds })
      const set = await store().setCrew(record.sessionId, resolved.crew)
      if (set.state !== "set") {
        if (set.state === "missing") return sendRefusal(reply, "session_not_found")
        // Ended while it was declared (or past its lifetime): said as the session's end, with why.
        const ended = await store().load(record.sessionId)
        return sendRefusal(reply, "session_ended", { reason: ended?.endedReason ?? "session_expired", by: ended?.endedBy ?? "system" })
      }
      const crew: CrewEntry[] = resolved.crew
      const shown = await shownTo(record, set.receivers, () => store().liveStream(record.sessionId))
      return reply.header("cache-control", "no-store").send({ crew, ...shown })
    }),
  )
}
