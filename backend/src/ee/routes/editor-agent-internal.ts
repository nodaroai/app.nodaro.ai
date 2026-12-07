import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { hasUrlParserHazard } from "@nodaro/shared/video"
import { isOurCdnUrl } from "../../lib/cdn-host.js"
import { importViaOf } from "../../lib/import-via.js"
import { mcpCallerAuthKindOf } from "../../lib/mcp-caller-auth.js"
import { isMissingTableError } from "../../lib/postgrest-errors.js"
import { readProject } from "../lib/editor-projects/rows.js"
import { sendRefusal, tabErrorOf } from "../lib/editor-agent/errors.js"
import { COMMAND_BUDGET_MS, EDIT_KINDS, MAX_FRAMES, newAddRequestId, newBatchId, type CommandKind } from "../lib/editor-agent/keys.js"
import { editorAgentRelay, type Relay } from "../lib/editor-agent/relay.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"
import { agentLink, toolsSiteBase } from "../lib/editor-agent/tools-link.js"

/**
 * The agent's side of an editor agent session (Cloud), reached ONLY by the
 * MCP hop (the internal secret and `x-internal-import-via: mcp`, as
 * `lib/mcp/internal-request.ts` sends): anything else — a person's sign-in,
 * an API key, an app token, another internal caller — is answered 404.
 * The MCP session must have been opened with the person's sign-in or an
 * OAuth app's token (`lib/mcp-caller-auth.ts`, named on every MCP request):
 * one opened with an API key (personal or billing) is refused
 * (`personal_key_refused`), and a request naming no credential is a 404. The
 * session's user is the MCP session's user; another account's session reads
 * as not found.
 *
 *   POST /v1/editor-agent/internal/sessions               { projectId?, clientName, agentName?, grant }
 *        → { sessionId, link, expiresAt, sessionExpiresAt, projectId, grant }
 *   GET  /v1/editor-agent/internal/sessions/:sid          → the session view
 *   POST /v1/editor-agent/internal/sessions/:sid/close    → { closed: true, alreadyEnded }
 *   POST /v1/editor-agent/internal/sessions/:sid/commands { kind, args } → { result, batchId?, requestId? }
 *
 * A frames command is held to 10 a minute per account, and its frames (one per
 * second asked, plus the sheet) to `FRAME_BUDGET_PER_HOUR` per account and
 * clock hour, counted before the tab is asked and given back only when no tab
 * was connected to ask.
 *
 * Times are milliseconds since the epoch. Refusals are `{ error: { code,
 * message, recovery, details? } }` (`ee/lib/editor-agent/errors.ts`). Ending a
 * session never touches the project's edit claim: the tab keeps editing. The
 * MCP-hop check runs as each route's first preHandler, so no other caller
 * reaches the rate limiter or counts against the person's budget.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** The editor address's `cut` value as an agent may give it; only a project id of the caller's opens one. */
const PROJECT_REF = /^[A-Za-z0-9_-]{1,64}$/
const AGENT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
/** Shown to the person in the panel: printable words only. */
const shownName = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}]+$/u, "printable characters only")

const createBody = z
  .object({ projectId: z.string().regex(PROJECT_REF).optional(), clientName: shownName(100), agentName: shownName(60).optional(), grant: z.enum(["read", "edit"]) })
  .strict()
const closeBody = z.object({}).strict()

/**
 * A file of this deployment's own storage, over https: the tab fetches what it
 * is told to add, and an agent may only name the caller's own stored files
 * (the MCP tool resolves each asset id as the caller). No credentials in the
 * address, no address two URL parsers read differently, and no transform of
 * the content network (`/cdn-cgi/…`, which can name another source).
 */
function isOwnStorageAddress(url: string): boolean {
  if (hasUrlParserHazard(url)) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return false
  if (/\/cdn-cgi\//i.test(parsed.pathname)) return false
  return isOurCdnUrl(url, process.env.R2_PUBLIC_URL ?? "", process.env.R2_PUBLIC_FALLBACK_DOMAIN ?? "")
}

const agent = z.string().regex(AGENT_ID).default("agent")
const label = shownName(80)
const commandBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("timeline"), args: z.object({ withOperations: z.boolean().default(false) }).strict() }).strict(),
  z
    .object({
      kind: z.literal("apply"),
      args: z
        .object({
          label,
          agent,
          // The editor's own operations, checked by the editor; media reach them only as refs of imports.
          ops: z.array(z.looseObject({ op: z.string().min(1).max(64) })).min(1).max(200),
          expectRevision: z.number().int().min(0).optional(),
        })
        .strict(),
    })
    .strict(),
  z.object({ kind: z.literal("undo"), args: z.object({ agent }).strict() }).strict(),
  z
    .object({
      kind: z.literal("add_media"),
      args: z
        .object({
          // Each resolved by the MCP tool, as the caller, to the caller's own stored asset.
          items: z
            .array(
              z
                .object({
                  assetId: z.string().min(1).max(64),
                  url: z.string().url().max(2_048).refine(isOwnStorageAddress, "a file of this deployment's own storage, over https"),
                  name: z.string().min(1).max(255),
                  mime: z.string().regex(/^(image|video|audio)\/[A-Za-z0-9.+-]{1,100}$/),
                })
                .strict(),
            )
            .min(1)
            .max(10),
          place: z
            .object({ atSeconds: z.number().finite().min(0), trackId: z.string().min(1).max(64).optional(), newTrack: z.enum(["above", "below"]).optional() })
            .strict()
            .optional(),
          label: label.default("Add media"),
          agent,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("frames"),
      args: z
        .object({
          seconds: z.array(z.number().finite().min(0)).min(1).max(MAX_FRAMES),
          width: z.union([z.literal(320), z.literal(480), z.literal(640)]).default(640),
          sheet: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
])

type SessionRequest = FastifyRequest<{ Params: { sid: string } }>

/**
 * Who may call: the MCP hop, for an MCP session opened with the person's
 * sign-in or an OAuth app's token. One opened with an API key is refused (no
 * API key ever gets the editor tools); anything else is not found.
 */
function callerOf(req: FastifyRequest): { userId: string } | "not_found" | "api_key" {
  if (req.authKind !== "internal" || importViaOf(req) !== "mcp" || typeof req.userId !== "string" || !UUID.test(req.userId)) return "not_found"
  const credential = mcpCallerAuthKindOf(req)
  if (credential === "api_token" || credential === "billing_key") return "api_key"
  if (credential !== "jwt" && credential !== "app_token") return "not_found"
  return { userId: req.userId }
}

/** The MCP session's user, or null when the caller is refused (answered here). */
function agentUserOf(req: FastifyRequest, reply: FastifyReply): string | null {
  const caller = callerOf(req)
  if (typeof caller === "object") return caller.userId
  if (caller === "api_key") void sendRefusal(reply, "personal_key_refused")
  else reply.callNotFound()
  return null
}

/** Each route's first preHandler: a refused caller is answered before the rate limiter counts it. */
async function onlyTheMcpHop(req: FastifyRequest, reply: FastifyReply) {
  if (!agentUserOf(req, reply)) return reply
}

const perUser = (name: string, max: number) => ({
  rateLimit: { max, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (req: FastifyRequest) => `editor-agent-internal-${name}:${req.userId ?? ""}` },
})

/** How many frames commands an account may send a minute. */
const FRAMES_COMMANDS_PER_MINUTE = 10

export interface EditorAgentInternalRouteDeps {
  store?: SessionStore
  relay?: Relay
}

export async function editorAgentInternalRoutes(app: FastifyInstance, deps: EditorAgentInternalRouteDeps = {}): Promise<void> {
  const store = () => deps.store ?? editorAgentSessions()
  const relay = () => deps.relay ?? editorAgentRelay()
  // Frames cost the tab a render and this server storage: a tighter limit than other commands, asked only of frames.
  const framesLimit = app.createRateLimit({
    max: FRAMES_COMMANDS_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (req: FastifyRequest) => `editor-agent-internal-frames:${req.userId ?? ""}`,
  })

  /** The caller's own session, or null when refused (not found, or ended — with why). */
  const ownSession = async (req: SessionRequest, reply: FastifyReply, userId: string, { live }: { live: boolean }): Promise<SessionRecord | null> => {
    const record = await store().load(req.params.sid)
    if (!record || record.userId !== userId) {
      await sendRefusal(reply, "session_not_found")
      return null
    }
    if (live && record.state === "ended") {
      await sendRefusal(reply, "session_ended", { reason: record.endedReason ?? "ended", by: record.endedBy ?? "system" })
      return null
    }
    return record
  }

  app.post(
    "/v1/editor-agent/internal/sessions",
    { preHandler: [onlyTheMcpHop], config: perUser("open", 30) },
    editorAgentHandler("Failed to open the editor session", async (req, reply) => {
      const userId = agentUserOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(createBody, req, reply)
      if (!body) return reply
      const base = toolsSiteBase()
      if (!base) return sendRefusal(reply, "not_available")
      let projectId: string | null = null
      if (body.projectId !== undefined) {
        const id = body.projectId.toLowerCase()
        if (!UUID.test(id)) return sendRefusal(reply, "project_not_found", { projectId: body.projectId })
        try {
          if (!(await readProject(userId, id))) return sendRefusal(reply, "project_not_found", { projectId: body.projectId })
        } catch (err) {
          if (isMissingTableError(err as { code?: string })) return sendRefusal(reply, "not_available")
          throw err
        }
        projectId = id
      }
      const created = await store().create({ userId, clientName: body.clientName, agentName: body.agentName ?? null, grant: body.grant, projectId })
      return reply.header("cache-control", "no-store").send({
        sessionId: created.sessionId,
        link: agentLink(base, created.token, projectId),
        expiresAt: created.linkExpiresAt,
        sessionExpiresAt: created.expiresAt,
        projectId,
        grant: body.grant,
      })
    }),
  )

  app.get<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid",
    { preHandler: [onlyTheMcpHop], config: perUser("read", 600) },
    editorAgentHandler("Failed to read the editor session", async (req: SessionRequest, reply) => {
      const userId = agentUserOf(req, reply)
      if (!userId) return reply
      const record = await ownSession(req, reply, userId, { live: false })
      if (!record) return reply
      return reply.header("cache-control", "no-store").send(await store().view(record))
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/close",
    { preHandler: [onlyTheMcpHop], config: perUser("close", 60) },
    editorAgentHandler("Failed to close the editor session", async (req: SessionRequest, reply) => {
      const userId = agentUserOf(req, reply)
      if (!userId) return reply
      if (!bodyOf(closeBody, req, reply)) return reply
      const record = await ownSession(req, reply, userId, { live: false })
      if (!record) return reply
      const ended = await store().end(record.sessionId, "closed_by_agent", "agent")
      if (!ended.found) return sendRefusal(reply, "session_not_found")
      return reply.header("cache-control", "no-store").send({ closed: true, alreadyEnded: ended.alreadyEnded })
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/commands",
    { preHandler: [onlyTheMcpHop], config: perUser("commands", 300) },
    editorAgentHandler("Failed to send the command to the editor", async (req: SessionRequest, reply) => {
      const userId = agentUserOf(req, reply)
      if (!userId) return reply
      const body = bodyOf(commandBody, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, userId, { live: true })
      if (!record) return reply
      const kind: CommandKind = body.kind
      if (EDIT_KINDS.has(kind) && record.grant !== "edit") return sendRefusal(reply, "read_only_session")
      if (record.state !== "paired") return sendRefusal(reply, "not_paired_yet", { linkExpiresAt: record.linkExpiresAt })
      if (!record.editorReady) return sendRefusal(reply, "editor_too_old")

      let frames: { count: number; hour: number } | null = null
      if (body.kind === "frames") {
        // `isAllowed` is true only for an allow-listed key: past the limit is `isExceeded`.
        const counted = await framesLimit(req)
        if (!counted.isAllowed && counted.isExceeded) return sendRefusal(reply, "frames_rate_limited")
        const count = body.args.seconds.length + ((body.args.sheet ?? body.args.seconds.length > 1) ? 1 : 0)
        const reserved = await store().reserveFrames(userId, count)
        if (!reserved.ok) return sendRefusal(reply, "frames_budget_exhausted", { limit: reserved.limit, retryAt: reserved.retryAt })
        frames = { count, hour: reserved.hour }
      }

      // Ids the server makes: the batch an edit is undone and found by, and the media request the tab reports on.
      const batchId = body.kind === "apply" ? newBatchId() : undefined
      const requestId = body.kind === "add_media" ? newAddRequestId() : undefined
      const args: Record<string, unknown> =
        body.kind === "apply"
          ? { ...body.args, batchId }
          : body.kind === "add_media"
            ? { ...body.args, requestId }
            : body.kind === "frames"
              ? { ...body.args, sheet: body.args.sheet ?? body.args.seconds.length > 1 }
              : { ...body.args }
      if (body.kind === "add_media" && requestId) {
        await store().registerAdd(record.sessionId, requestId, body.args.items.map((item) => item.assetId))
      }

      // The ids travel in the args, so an answer the server lost track of names them.
      const outcome = await relay().send(record, kind, args, { budgetMs: COMMAND_BUDGET_MS[kind] })
      if (outcome.status === "refused") {
        // Never asked of a tab: its frames are given back.
        if (frames && outcome.code === "tab_not_connected") await store().releaseFrames(userId, frames.count, frames.hour)
        // Only a command that was never sent is known not to have run: any other outcome leaves the request as the tab reports it.
        if (requestId && outcome.code === "tab_not_connected" && body.kind === "add_media") {
          // Never sent: the request is not left reading "requested".
          await store().recordMediaState(
            record.sessionId,
            requestId,
            body.args.items.map((item) => ({ assetId: item.assetId, state: "failed", reason: "tab_not_connected" })),
          )
        }
        return sendRefusal(reply, outcome.code, outcome.details)
      }
      const answer = outcome.reply
      if (!answer.ok) {
        if ("refusal" in answer) return sendRefusal(reply, answer.refusal.code, answer.refusal.details)
        const { status, body: refusal } = tabErrorOf(answer.error)
        return reply.status(status).header("cache-control", "no-store").send(refusal)
      }
      return reply.header("cache-control", "no-store").send({
        result: answer.result ?? null,
        ...(batchId ? { batchId } : {}),
        ...(requestId ? { requestId } : {}),
      })
    }),
  )
}
