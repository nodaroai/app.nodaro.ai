import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import { EDITOR_PANEL_HEADER } from "../../lib/editor-agent-headers.js"
import { firstHeaderValue } from "../../lib/request-helpers.js"
import { sendRefusal } from "../lib/editor-agent/errors.js"
import { editorAgentExports, isExportEnd, type ExportResult, type ExportStore } from "../lib/editor-agent/export-store.js"
import { EXPORT_REPORT_BODY_LIMIT, exportReportBody, isExportId, verifiedExportAsset, verifiedExportVersion } from "../lib/editor-agent/export-wire.js"
import { EXPORT_ID_PATTERN } from "../lib/editor-agent/keys.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { exportsOn } from "../lib/editor-agent/run-kinds.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"
import { onlyThePerson, perSession, personOf, sendPanelRefusal } from "./editor-agent.js"

/**
 * The editor tab's side of an agent's exports (Cloud), where the deployment
 * turns them on (`EDITOR_AGENT_FEATURES` lists `export`; elsewhere none is
 * registered, 404). Held exactly as the tab's other routes are
 * (`editor-agent.ts`): the person's own sign-in only (an app token, an API
 * key, a billing key or the internal hop is refused `403 forbidden`), the
 * session's panel secret (`X-Editor-Panel`) and the session's own account.
 *
 *   POST /v1/editor-agent/sessions/:sid/exports/:eid        the export's report → 204
 *   POST /v1/editor-agent/sessions/:sid/exports/:eid/allow  {} → { exportId, state: "starting" }
 *   POST /v1/editor-agent/sessions/:sid/held-export         { exportId | null } → { interrupted }
 *
 * The allowance is the person's: the panel sends it only from the person's
 * own press in its Allow dialog, which no agent command can press; an agent
 * never reaches these routes (its connection is an app token or the internal
 * hop). Once allowed, the session's later exports start without asking.
 *
 * A report is kept only when newer than the last (`seq`, the first is 1), and
 * only along the export's lifecycle: an export waiting for the person is never
 * reported as going. A report no newer than the last kept is answered
 * `409 export_report_stale` with that seq, so the panel sends it again above it
 * (a panel reloaded while the page kept exporting starts its count over). A
 * person's Not now (`declined`, any reason but `person_busy`) refuses the
 * session's later exports. A finished export names the Media file the page uploaded, by id: the
 * server keeps it only when it is a video of the person's own, made since the
 * export began and not already another export's result (`export_asset_not_found`
 * otherwise), with its name and size read from that file's row; the version the
 * page cut is kept only when the session's project has one of that number
 * labelled "Exported", cut since the export began. After a
 * reload, the panel names the export it still holds (none: a reloaded page
 * holds none), and the one it no longer holds ends `interrupted`. Nothing
 * here is logged of a body.
 */

const allowBody = z.object({}).strict()
const heldBody = z.object({ exportId: z.string().regex(EXPORT_ID_PATTERN).nullable() }).strict()

type ExportRequest = { params: { sid: string; eid: string } }

export interface EditorAgentExportsRouteDeps {
  store?: SessionStore
  exports?: ExportStore
  /** Whether exports are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  exportsOn?: boolean
  /** The finished export's Media file, as the person's own (tests give their own). */
  asset?: typeof verifiedExportAsset
  /** The version the page cut, as the session's project's own (tests give their own). */
  version?: typeof verifiedExportVersion
}

export async function editorAgentExportsRoutes(app: FastifyInstance, deps: EditorAgentExportsRouteDeps = {}): Promise<void> {
  if (!(deps.exportsOn ?? exportsOn())) return
  const store = () => deps.store ?? editorAgentSessions()
  const exports = () => deps.exports ?? editorAgentExports()
  const assetOf = deps.asset ?? verifiedExportAsset
  const versionOf = deps.version ?? verifiedExportVersion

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

  app.post<{ Params: { sid: string; eid: string } }>(
    "/v1/editor-agent/sessions/:sid/exports/:eid",
    { bodyLimit: EXPORT_REPORT_BODY_LIMIT, preHandler: [onlyThePerson], config: perSession("export-report", 180) },
    editorAgentHandler("Failed to record the export", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(exportReportBody, req, reply)
      if (!body) return reply
      const { sid, eid } = (req as unknown as ExportRequest).params
      const record = await panelSession(sid, req.headers, reply, userId)
      if (!record) return reply
      if (!isExportId(eid)) return sendRefusal(reply, "export_not_found", { exportId: eid })
      let result: ExportResult | null = null
      if (body.state === "done") {
        const current = await exports().exportOf(record.sessionId, eid)
        if (!current) return sendRefusal(reply, "export_not_found", { exportId: eid })
        if (isExportEnd(current.state)) return sendRefusal(reply, "export_ended", { state: current.state })
        // The video is the person's own, made since the export began; what is shown of it is read from its row.
        const asset = await assetOf(record.userId, body.assetId!, current.createdAt, {
          ...(body.seconds !== undefined ? { seconds: body.seconds } : {}),
          ...(body.width !== undefined ? { width: body.width } : {}),
          ...(body.height !== undefined ? { height: body.height } : {}),
        })
        if (!asset) return sendRefusal(reply, "export_asset_not_found")
        result = { asset, ...(await versionOf(record.userId, current.meta.projectId, body.version, current.createdAt)) }
      }
      const kept = await exports().report(record.sessionId, eid, {
        seq: body.seq,
        state: body.state,
        progress: body.progress ?? null,
        reason: body.reason ?? null,
        by: body.by ?? null,
        result,
      })
      if ("refused" in kept) return ended(reply, record.sessionId, kept.refused)
      if (kept.state === "export_not_found") return sendRefusal(reply, "export_not_found", { exportId: eid })
      if (kept.state === "export_ended") return sendRefusal(reply, "export_ended", { state: kept.ended })
      if (kept.state === "not_allowed") return sendRefusal(reply, "export_not_allowed")
      // The file is already the result of another export: this one names no file of its own.
      if (kept.state === "asset_claimed") return sendRefusal(reply, "export_asset_not_found")
      // Not newer than the newest kept: never dropped silently, so the panel sends it again above that seq.
      if (kept.state === "stale") return sendRefusal(reply, "export_report_stale", { seq: kept.newest })
      return reply.status(204).send()
    }),
  )

  app.post<{ Params: { sid: string; eid: string } }>(
    "/v1/editor-agent/sessions/:sid/exports/:eid/allow",
    { preHandler: [onlyThePerson], config: perSession("export-allow", 20) },
    editorAgentHandler("Failed to allow the export", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      if (!bodyOf(allowBody, req, reply)) return reply
      const { sid, eid } = (req as unknown as ExportRequest).params
      const record = await panelSession(sid, req.headers, reply, userId)
      if (!record) return reply
      if (!isExportId(eid)) return sendRefusal(reply, "export_not_found", { exportId: eid })
      const allowed = await exports().allow(record.sessionId, eid)
      if ("refused" in allowed) {
        if (allowed.refused === "session_not_found" || allowed.refused === "session_ended") return ended(reply, record.sessionId, allowed.refused)
        if (allowed.refused === "not_waiting") return sendRefusal(reply, isExportEnd(allowed.state) ? "export_ended" : "export_not_waiting", { state: allowed.state })
        return sendRefusal(reply, "export_not_found", { exportId: eid })
      }
      return reply.header("cache-control", "no-store").send({ exportId: eid, state: "starting" })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/sessions/:sid/held-export",
    { preHandler: [onlyThePerson], config: perSession("held-export", 20) },
    editorAgentHandler("Failed to record the export the tab holds", async (req, reply) => {
      const userId = personOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(heldBody, req, reply)
      if (!body) return reply
      const record = await panelSession((req.params as { sid: string }).sid, req.headers, reply, userId)
      if (!record) return reply
      const { active } = await exports().sessionExports(record.sessionId)
      // The session's export that holds the tab (one at a time) and that the tab no longer holds ends interrupted.
      if (!active || active === body.exportId) return reply.header("cache-control", "no-store").send({ interrupted: null })
      const done = await exports().end(record.sessionId, active, "interrupted", "tab_reloaded")
      if (done === "session_not_found" || done === "session_ended") return ended(reply, record.sessionId, done)
      return reply.header("cache-control", "no-store").send({ interrupted: done === "done" ? active : null })
    }),
  )
}
