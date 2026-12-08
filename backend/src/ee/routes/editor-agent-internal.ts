import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { hasUrlParserHazard } from "@nodaro/shared/video"
import { isOurCdnUrl } from "../../lib/cdn-host.js"
import { importViaOf } from "../../lib/import-via.js"
import { callerGrantOf } from "../../lib/job-submission-context.js"
import { mcpCallerAppOf, mcpCallerAuthKindOf } from "../../lib/mcp-caller-auth.js"
import { isMissingTableError } from "../../lib/postgrest-errors.js"
import { readProject } from "../lib/editor-projects/rows.js"
import { sendRefusal, tabErrorOf } from "../lib/editor-agent/errors.js"
import { framesAskedCount, giveBackFrames } from "../lib/editor-agent/frame-budget.js"
import {
  AGENT_ID_PATTERN,
  BATCH_ID_PATTERN,
  COMMAND_BUDGET_MS,
  EDIT_KINDS,
  EDITOR_READ_SCOPE,
  EDITOR_WRITE_SCOPE,
  FRAME_WIDTHS,
  FRAMES_COMMANDS_PER_MINUTE,
  LABEL_MAX,
  MAX_ADD_ITEMS,
  MAX_FRAMES,
  MAX_OPS,
  PROJECT_REF_PATTERN,
  newAddRequestId,
  newBatchId,
  type CommandKind,
  type Grant,
} from "../lib/editor-agent/keys.js"
import { commandIdsOf, editorAgentRelay, type FramesAsked, type Relay } from "../lib/editor-agent/relay.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { editorAgentSessions, type SessionRecord, type SessionStore } from "../lib/editor-agent/sessions.js"
import { agentLink, toolsSiteBase } from "../lib/editor-agent/tools-link.js"

/**
 * The agent's side of an editor agent session (Cloud), reached ONLY by the
 * MCP hop (the internal secret and `x-internal-import-via: mcp`, as
 * `lib/mcp/internal-request.ts` sends): anything else — a person's sign-in,
 * an API key, an app token, another internal caller — is answered 404.
 *
 * Who may use it, all checked on every call, in each route's first preHandler:
 *  - the MCP session was opened with an OAuth app's token, and names that app
 *    (`lib/mcp-caller-auth.ts`, on every MCP request): one opened with an API
 *    key (personal or billing) is refused (`personal_key_refused`); one opened
 *    with the person's sign-in, or naming no credential or no app, is a 404;
 *  - the MCP session's own grant (`callerGrantOf`, carried into every request
 *    `mcpInject` makes) holds `editor:read`, else `editor_not_granted`; an
 *    unknown grant (none carried) is refused the same way.
 * A session belongs to the account AND the OAuth app that opened it: another
 * account's session, or one another app opened, reads as not found.
 *
 * What a session may do is the lesser of what was asked and what the grant
 * holds: `grant: "edit"` is kept only when the grant holds `editor:write`,
 * else the session is opened `read` (the answer says which). Every edit
 * (apply, undo, add_media) asks again: the caller's grant must still hold
 * `editor:write` (`editor_not_granted`), and the session must be an edit one
 * (`read_only_session`).
 *
 *   POST /v1/editor-agent/internal/sessions               { projectId?, clientName, agentName?, grant }
 *        → { sessionId, link, expiresAt, sessionExpiresAt, projectId, grant }
 *   GET  /v1/editor-agent/internal/sessions/:sid          → the session view
 *   POST /v1/editor-agent/internal/sessions/:sid/close    → { closed: true, alreadyEnded }
 *   POST /v1/editor-agent/internal/sessions/:sid/commands { kind, args } → { result, batchId?, requestId? }
 *
 * `clientName` and `agentName` are cleaned to printable characters (a name
 * with nothing printable left is a 400); an edit's `label` must be printable
 * as sent.
 *
 * A frames command is held to 10 a minute per account, and its images (one per
 * second asked, plus the sheet) to `FRAME_BUDGET_PER_HOUR` per account and
 * clock hour, reserved before the tab is asked. Only stored images stay
 * counted: the rest is given back (`frame-budget.ts` says by which side).
 *
 * Times are milliseconds since the epoch. Refusals are `{ error: { code,
 * message, recovery, details? } }` (`ee/lib/editor-agent/errors.ts`). Ending a
 * session never touches the project's edit claim: the tab keeps editing. The
 * MCP-hop check runs as each route's first preHandler, so no other caller
 * reaches the rate limiter or counts against the person's budget.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Every character that is not printable: controls, format characters (bidi overrides, zero-width), and the rest of `\p{C}`. */
const NOT_PRINTABLE = /\p{C}+/gu
/** Shown to the person in the panel, as the agent wrote it: printable characters only, or refused. */
const shownText = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}]+$/u, "printable characters only")
/**
 * A name shown to the person in the panel, from a client that names itself:
 * cleaned rather than refused — every run of characters that are not printable
 * becomes one space, then spaces are collapsed — and refused only when nothing
 * printable is left. Cut to `max` after cleaning.
 */
const cleanedName = (max: number) =>
  z
    .string()
    .max(max * 4)
    // Cut by code point, so no character is split in two.
    .transform((value) => Array.from(value.replace(NOT_PRINTABLE, " ").replace(/\s+/gu, " ").trim()).slice(0, max).join("").trim())
    .pipe(z.string().min(1, "a name with printable characters"))

const createBody = z
  .object({ projectId: z.string().regex(PROJECT_REF_PATTERN).optional(), clientName: cleanedName(100), agentName: cleanedName(60).optional(), grant: z.enum(["read", "edit"]) })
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

const agent = z.string().regex(AGENT_ID_PATTERN).default("agent")
const label = shownText(LABEL_MAX)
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
          ops: z.array(z.looseObject({ op: z.string().min(1).max(64) })).min(1).max(MAX_OPS),
          // The revision the batch was built on: the tab applies it only on that revision, so a batch sent twice cannot land twice.
          expectRevision: z.number().int().min(0),
        })
        .strict(),
    })
    .strict(),
  // The batch it undoes, as the apply that made it answered: the tab undoes it only while it is the newest change.
  z.object({ kind: z.literal("undo"), args: z.object({ batchId: z.string().regex(BATCH_ID_PATTERN), agent }).strict() }).strict(),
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
            .max(MAX_ADD_ITEMS),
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
          width: z.union([z.literal(FRAME_WIDTHS[0]), z.literal(FRAME_WIDTHS[1]), z.literal(FRAME_WIDTHS[2])]).default(640),
          sheet: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
])

type SessionRequest = FastifyRequest<{ Params: { sid: string } }>

/** The agent a call comes from: the MCP session's user, the OAuth app it was opened with, and whether its grant may edit. */
interface Agent {
  userId: string
  appId: string
  mayEdit: boolean
}

/**
 * Who may call: the MCP hop, for an MCP session opened with an OAuth app's
 * token that names its app. One opened with an API key is refused (no API key
 * ever gets the editor tools); anything else — the person's own sign-in, no
 * credential or app named — is not found.
 */
function callerOf(req: FastifyRequest): { userId: string; appId: string } | "not_found" | "api_key" {
  if (req.authKind !== "internal" || importViaOf(req) !== "mcp" || typeof req.userId !== "string" || !UUID.test(req.userId)) return "not_found"
  const credential = mcpCallerAuthKindOf(req)
  if (credential === "api_token" || credential === "billing_key") return "api_key"
  if (credential !== "app_token") return "not_found"
  const appId = mcpCallerAppOf(req)
  if (!appId) return "not_found"
  return { userId: req.userId, appId }
}

/**
 * What the MCP session's own grant allows in the editor. Only a grant this
 * request carries counts: an unknown one (`undefined`) or a first-party one
 * (`null`, which an OAuth app's session never has) allows nothing.
 */
function editorScopesOf(req: FastifyRequest): { read: boolean; write: boolean } {
  const grant = callerGrantOf(req)
  if (!Array.isArray(grant)) return { read: false, write: false }
  return { read: grant.includes(EDITOR_READ_SCOPE), write: grant.includes(EDITOR_WRITE_SCOPE) }
}

/** The agent behind the call, or null when it is refused (answered here). */
function agentOf(req: FastifyRequest, reply: FastifyReply): Agent | null {
  const caller = callerOf(req)
  if (caller === "api_key") {
    void sendRefusal(reply, "personal_key_refused")
    return null
  }
  if (caller === "not_found") {
    reply.callNotFound()
    return null
  }
  const scopes = editorScopesOf(req)
  if (!scopes.read) {
    void sendRefusal(reply, "editor_not_granted", { scope: EDITOR_READ_SCOPE })
    return null
  }
  return { ...caller, mayEdit: scopes.write }
}

/** Each route's first preHandler: a refused caller is answered before the rate limiter counts it. */
async function onlyTheMcpHop(req: FastifyRequest, reply: FastifyReply) {
  if (!agentOf(req, reply)) return reply
}

const perUser = (name: string, max: number) => ({
  rateLimit: { max, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (req: FastifyRequest) => `editor-agent-internal-${name}:${req.userId ?? ""}` },
})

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

  /** The caller's own session — its account's, opened by its app — or null when refused (not found, or ended — with why). */
  const ownSession = async (req: SessionRequest, reply: FastifyReply, agent: Agent, { live }: { live: boolean }): Promise<SessionRecord | null> => {
    const record = await store().load(req.params.sid)
    if (!record || record.userId !== agent.userId || record.appId !== agent.appId) {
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
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const userId = agent.userId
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
      // Editing only when the connection's grant allows it; otherwise the session reads.
      const grant: Grant = body.grant === "edit" && agent.mayEdit ? "edit" : "read"
      const created = await store().create({ userId, appId: agent.appId, clientName: body.clientName, agentName: body.agentName ?? null, grant, projectId })
      return reply.header("cache-control", "no-store").send({
        sessionId: created.sessionId,
        link: agentLink(base, created.token, projectId),
        expiresAt: created.linkExpiresAt,
        sessionExpiresAt: created.expiresAt,
        projectId,
        grant,
      })
    }),
  )

  app.get<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid",
    { preHandler: [onlyTheMcpHop], config: perUser("read", 600) },
    editorAgentHandler("Failed to read the editor session", async (req: SessionRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const record = await ownSession(req, reply, agent, { live: false })
      if (!record) return reply
      return reply.header("cache-control", "no-store").send(await store().view(record))
    }),
  )

  app.post<{ Params: { sid: string } }>(
    "/v1/editor-agent/internal/sessions/:sid/close",
    { preHandler: [onlyTheMcpHop], config: perUser("close", 60) },
    editorAgentHandler("Failed to close the editor session", async (req: SessionRequest, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      if (!bodyOf(closeBody, req, reply)) return reply
      const record = await ownSession(req, reply, agent, { live: false })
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
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const userId = agent.userId
      const body = bodyOf(commandBody, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      const kind: CommandKind = body.kind
      if (EDIT_KINDS.has(kind)) {
        // The connection asking now must still be granted editing, whatever the session was opened with.
        if (!agent.mayEdit) return sendRefusal(reply, "editor_not_granted", { scope: EDITOR_WRITE_SCOPE })
        if (record.grant !== "edit") return sendRefusal(reply, "read_only_session")
      }
      if (record.state !== "paired") return sendRefusal(reply, "not_paired_yet", { linkExpiresAt: record.linkExpiresAt })
      if (!record.editorReady) return sendRefusal(reply, "editor_too_old")

      let frames: FramesAsked | undefined
      if (body.kind === "frames") {
        // `isAllowed` is true only for an allow-listed key: past the limit is `isExceeded`.
        const counted = await framesLimit(req)
        if (!counted.isAllowed && counted.isExceeded) return sendRefusal(reply, "frames_rate_limited")
        const asked = { frames: body.args.seconds.length, sheet: body.args.sheet ?? body.args.seconds.length > 1 }
        const reserved = await store().reserveFrames(userId, framesAskedCount(asked))
        if (!reserved.ok) return sendRefusal(reply, "frames_budget_exhausted", { limit: reserved.limit, retryAt: reserved.retryAt })
        frames = { ...asked, hour: reserved.hour }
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
              ? { ...body.args, sheet: frames!.sheet }
              : { ...body.args }
      if (body.kind === "add_media" && requestId) {
        await store().registerAdd(record.sessionId, requestId, body.args.items.map((item) => item.assetId))
      }

      // The ids travel in the args, so an answer the server lost track of names them;
      // a frames command's ask travels on its waiting entry, for the process that takes the answer.
      let outcome: Awaited<ReturnType<Relay["send"]>>
      try {
        outcome = await relay().send(record, kind, args, { budgetMs: COMMAND_BUDGET_MS[kind], ...(frames ? { frames } : {}) })
      } catch (err) {
        // Thrown only before anything was published: never asked of a tab, so its frames are given back.
        if (frames) await giveBackFrames(req, store(), userId, frames, 0)
        throw err
      }
      if (outcome.status === "refused") {
        // Taken back before any answer was taken: nothing of it is stored, so its frames are given back
        // (otherwise the process that takes the answer settles them).
        if (frames && outcome.withdrawn) await giveBackFrames(req, store(), userId, frames, 0)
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
        const { status, body: refusal } = tabErrorOf(answer.error, { kind, ...commandIdsOf(args) })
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
