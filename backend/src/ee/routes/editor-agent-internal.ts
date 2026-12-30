import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { editorAgentFeatureOn } from "../../lib/config.js"
import { isOwnStorageAddress } from "../../lib/own-storage-address.js"
import { isMissingTableError } from "../../lib/postgrest-errors.js"
import { readProject } from "../lib/editor-projects/rows.js"
import { sendRefusal } from "../lib/editor-agent/errors.js"
import { tabAnswerForApp } from "../lib/editor-agent/tab-answers.js"
import { framesAskedCount, giveBackFrames } from "../lib/editor-agent/frame-budget.js"
import { agentOf, onlyTheMcpHop, ownSessionOf, perUser, UUID, type SessionRequest } from "../lib/editor-agent/agent-gate.js"
import { isReservedAgentId } from "../lib/editor-agent/builtin-agent-names.js"
import { addedFileNaming, agentArg, applyArgs, checkAddedFileNaming, cleanedName, filesForTab, labelArg } from "../lib/editor-agent/command-args.js"
import {
  AGENT_TITLE_MAX,
  BATCH_ID_PATTERN,
  CLIENT_NAME_MAX,
  COMMAND_BUDGET_MS,
  EDITOR_WRITE_SCOPE,
  FRAME_WIDTHS,
  FRAMES_COMMANDS_PER_MINUTE,
  MAX_ADD_ITEMS,
  MAX_FRAMES,
  PROJECT_REF_PATTERN,
  SHOWS_PER_MINUTE,
  isEditCommand,
  newAddRequestId,
  newBatchId,
  type CommandKind,
  type Grant,
} from "../lib/editor-agent/keys.js"
import { commandIdsOf, editorAgentRelay, type FramesAsked, type Relay } from "../lib/editor-agent/relay.js"
import { bodyOf, editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { editorAgentSessions, type SessionStore, type SessionView } from "../lib/editor-agent/sessions.js"
import { exportsOn, runsOn } from "../lib/editor-agent/run-kinds.js"
import { editorAgentExports, type ExportStore } from "../lib/editor-agent/export-store.js"
import { editorAgentRuns, type RunStore } from "../lib/editor-agent/run-store.js"
import { EDITOR_ID_PATTERN, showArgs, showBudgetMs } from "../lib/editor-agent/show.js"
import { agentLink, toolsSiteBase } from "../lib/editor-agent/tools-link.js"
import { versionExists } from "../lib/editor-agent/project-reads.js"
import { sessionVersionNumber, sessionVersionView } from "../lib/editor-agent/session-version.js"
import { shownMediaAdds } from "../lib/editor-agent/media-adds-shown.js"

/**
 * The agent's side of an editor agent session (Cloud), reached ONLY by the
 * MCP hop (the internal secret and `x-internal-import-via: mcp`, as
 * `lib/mcp/internal-request.ts` sends): anything else — a person's sign-in,
 * an API key, an app token, another internal caller — is answered 404.
 *
 * Who may call, and whose sessions it may use, is checked on every call, in
 * each route's first preHandler (`ee/lib/editor-agent/agent-gate.ts`): only
 * an MCP session opened with an OAuth app's token (an API key is refused
 * `personal_key_refused`), whose grant holds `editor:read`; a session belongs
 * to the account AND the OAuth app that opened it.
 *
 * What a session may do is the lesser of what was asked and what the grant
 * holds: `grant: "edit"` is kept only when the grant holds `editor:write`,
 * else the session is opened `read` (the answer says which). Every edit
 * (apply, undo, add_media, and a show that carries an edit) asks again: the
 * caller's grant must still hold `editor:write` (`editor_not_granted`), and
 * the session must be an edit one (`read_only_session`).
 *
 * No command is filed under an id the name rule reserves (`reserved_agent`,
 * `isReservedAgentId`): one of the editor's own agents' ids or names, in any
 * of its languages, or an id holding the platform's name. The person must
 * always tell an outside agent from the editor's crew. An undo names its
 * batch, so one sent by batch id alone still undoes any batch.
 *
 * A `show` exists only where the deployment has turned crews on
 * (`EDITOR_AGENT_FEATURES` lists `crew`); elsewhere it is refused as a kind
 * the route does not know (400 `validation_error`), as before shows existed.
 * A `show` (`ee/lib/editor-agent/show.ts`) is drawn by a tab that says it runs
 * shows (when it pairs or rejoins, and with every heartbeat; `tab_outdated`
 * otherwise), at most `SHOWS_PER_MINUTE` a minute per session
 * (`shows_rate_limited`). One that carries an edit gets a batch id, as an
 * apply does, and waits as an apply does plus its gesture.
 *
 *   POST /v1/editor-agent/internal/sessions               { projectId?, version?, clientName, agentName?, grant }
 *        → { sessionId, link, expiresAt, sessionExpiresAt, projectId, grant, version? }
 *        (`version` only where `EDITOR_AGENT_FEATURES` lists `projects`, and only with `projectId`: a
 *        version of that project, else 404 `version_not_found`; its link asks the person whether to
 *        restore it. Elsewhere it is refused as a field the route does not know, 400.)
 *   GET  /v1/editor-agent/internal/sessions/:sid          → the session view (where runs are on, with
 *        `run`: the session's newest Edit with AI run `{ runId, state }` or null, and `personRun`:
 *        whether the person's own run is on in the tab; `editor-agent-internal-runs.ts`; where projects
 *        are on and the session was opened on a version, with `version: { asked, outcome }`,
 *        `session-version.ts`)
 *   POST /v1/editor-agent/internal/sessions/:sid/close    → { closed: true, alreadyEnded }
 *   POST /v1/editor-agent/internal/sessions/:sid/commands { kind, args } → { result, batchId?, requestId?, renamed? }
 *   PUT  /v1/editor-agent/internal/sessions/:sid/crew     (`editor-agent-internal-crew.ts`)
 *
 * `clientName` and `agentName` are cleaned (`shown-text.ts`; a name with
 * nothing printable left is a 400), and kept as given: the tab is handed them
 * only when they can be shown as they are (`shownOutsideName`). An edit's
 * `label`, and every text a show carries, must be printable as sent and hold
 * no web address, though they may name a media file ("intro.mov"). So must an
 * added file's `name` when the agent gives it (`fileNameProblem`); the stored
 * file's own name (`nameFrom: "stored"`, as the MCP tool marks every name it
 * sends) is untrusted text too, but never refused: when it cannot be shown as
 * written the tab gets `madeName` instead, and the answer lists the file in
 * `renamed`.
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

/** The names a session is opened with are held to the rule as the tab is handed them: their letters drawn as nothing are kept for it to see. */
const KEPT_FOR_LATER = { keepBlankLetters: true }
const createBody = z
  .object({ projectId: z.string().regex(PROJECT_REF_PATTERN).optional(), clientName: cleanedName(CLIENT_NAME_MAX, KEPT_FOR_LATER), agentName: cleanedName(AGENT_TITLE_MAX, KEPT_FOR_LATER).optional(), grant: z.enum(["read", "edit"]) })
  .strict()
/** Where project reads are on: a session may be opened on a version of its project (`session-version.ts`). */
const createBodyWithVersion = createBody.extend({ version: sessionVersionNumber.optional() }).strict()
const closeBody = z.object({}).strict()
/** What opening and closing a session take: read by the guard that no operation reaches a tab unchecked (`op-addresses-guard.test.ts`). */
export const AGENT_SESSION_BODIES = [createBodyWithVersion, closeBody] as const

const agent = agentArg
const label = labelArg
/** Every command kind but a show. */
const COMMANDS = [
  z.object({ kind: z.literal("timeline"), args: z.object({ withOperations: z.boolean().default(false) }).strict() }).strict(),
  z.object({ kind: z.literal("apply"), args: applyArgs }).strict(),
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
                  // The tab fetches what it is told to add: a file of this deployment's own storage (lib/own-storage-address.ts),
                  // which the MCP tool resolved as the caller to the caller's own stored asset.
                  url: z.string().url().max(2_048).refine((url) => isOwnStorageAddress(url), "a file of this deployment's own storage, over https"),
                  mime: z.string().regex(/^(image|video|audio)\/[A-Za-z0-9.+-]{1,100}$/),
                  // A name the agent gives is refused unless it can be shown as written; the stored file's own never is (`filesForTab`).
                  ...addedFileNaming,
                })
                .strict()
                .superRefine(checkAddedFileNaming),
            )
            .min(1)
            .max(MAX_ADD_ITEMS),
          place: z
            // The tab writes `trackId` into the placement it makes: a track id of the editor's, never anything else.
            .object({ atSeconds: z.number().finite().min(0), trackId: z.string().max(64).regex(EDITOR_ID_PATTERN).optional(), newTrack: z.enum(["above", "below"]).optional() })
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
  // The person's player: nothing in the project changes, so a read session may send it.
  z
    .object({
      kind: z.literal("playback"),
      args: z
        .object({ action: z.enum(["play", "pause", "seek"]), atSeconds: z.number().finite().min(0).optional(), agent })
        .strict()
        .refine((args) => args.action !== "seek" || args.atSeconds !== undefined, { path: ["atSeconds"], message: "a seek needs a time" }),
    })
    .strict(),
] as const
const commandBody = z.discriminatedUnion("kind", [...COMMANDS, z.object({ kind: z.literal("show"), args: showArgs }).strict()])
/** Every command an agent may send a tab, as the route reads it: read by the guard that no operation reaches a tab unchecked (`op-addresses-guard.test.ts`). */
export const AGENT_COMMAND_BODY = commandBody
/** Where crews are off there is no show: a show is refused as any kind the route does not know (400), as before shows existed. */
const commandBodyWithoutShow = z.discriminatedUnion("kind", [...COMMANDS])

/** A session's view with no crew in it. */
function withoutCrew(view: SessionView): Omit<SessionView, "crew"> {
  const { crew: _crew, ...rest } = view
  return rest
}

export interface EditorAgentInternalRouteDeps {
  store?: SessionStore
  relay?: Relay
  /** Whether crews and shows are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  crew?: boolean
  runs?: RunStore
  /** Whether agent-started Edit with AI runs are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  runsOn?: boolean
  /** Whether project reads and sessions on a version are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  projectsOn?: boolean
  exports?: ExportStore
  /** Whether agent-started exports are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  exportsOn?: boolean
}

export async function editorAgentInternalRoutes(app: FastifyInstance, deps: EditorAgentInternalRouteDeps = {}): Promise<void> {
  const store = () => deps.store ?? editorAgentSessions()
  const relay = () => deps.relay ?? editorAgentRelay()
  const crewOn = deps.crew ?? editorAgentFeatureOn("crew")
  const withRuns = deps.runsOn ?? runsOn()
  const runs = () => deps.runs ?? editorAgentRuns()
  const withProjects = deps.projectsOn ?? editorAgentFeatureOn("projects")
  const withExports = deps.exportsOn ?? exportsOn()
  const exports = () => deps.exports ?? editorAgentExports()
  // Frames cost the tab a render and this server storage: a tighter limit than other commands, asked only of frames.
  const framesLimit = app.createRateLimit({
    max: FRAMES_COMMANDS_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (req: FastifyRequest) => `editor-agent-internal-frames:${req.userId ?? ""}`,
  })

  /** The caller's own session — its account's, opened by its app — or null when refused (not found, or ended — with why). */
  const ownSession = ownSessionOf(store)

  app.post(
    "/v1/editor-agent/internal/sessions",
    { preHandler: [onlyTheMcpHop], config: perUser("open", 30) },
    editorAgentHandler("Failed to open the editor session", async (req, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const userId = agent.userId
      const body = bodyOf(withProjects ? createBodyWithVersion : createBody, req, reply)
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
      // A version of the project: only with one, and only one it has. Nothing is restored here: the link asks the person.
      const asked = (body as { version?: number }).version
      const version: number | null = typeof asked === "number" ? asked : null
      if (version !== null) {
        if (projectId === null) return sendRefusal(reply, "validation_error", { issue: "version: a version needs a projectId" })
        const exists = await versionExists(projectId, version)
        if (exists === "not_available") return sendRefusal(reply, "not_available")
        if (!exists) return sendRefusal(reply, "version_not_found", { projectId, version })
      }
      // Editing only when the connection's grant allows it; otherwise the session reads.
      const grant: Grant = body.grant === "edit" && agent.mayEdit ? "edit" : "read"
      const created = await store().create({ userId, appId: agent.appId, clientName: body.clientName, agentName: body.agentName ?? null, grant, projectId, ...(version !== null ? { version } : {}) })
      return reply.header("cache-control", "no-store").send({
        sessionId: created.sessionId,
        link: agentLink(base, created.token, projectId, version),
        expiresAt: created.linkExpiresAt,
        sessionExpiresAt: created.expiresAt,
        projectId,
        grant,
        ...(version !== null ? { version } : {}),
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
      const view = await store().view(record)
      // Where crews are off the view names none (one declared before they were turned off included).
      // Where projects are on, a session opened on a version names it and what the person chose.
      const versionShown = withProjects ? sessionVersionView(record) : null
      // The tab's media reports reach the agent only as known codes and checked ids (media-adds-shown.ts).
      const base = { ...(crewOn ? view : withoutCrew(view)), mediaAdds: shownMediaAdds(view.mediaAdds), ...(versionShown ? { version: versionShown } : {}) }
      // Where exports are on: the session's newest export (still named the hour an ended session is kept).
      if (withExports && record.state !== "ended") await exports().expireDue(record.sessionId)
      const shown = withExports ? { ...base, export: (await exports().sessionExports(record.sessionId, { afterEnd: record.state === "ended" })).newest } : base
      if (!withRuns) return reply.header("cache-control", "no-store").send(shown)
      // Where runs are on: the session's newest run (still named the hour an ended session is kept), and whether the person's own run is on.
      const { newest, personRun } = await runs().sessionRuns(record.sessionId, { afterEnd: record.state === "ended" })
      return reply.header("cache-control", "no-store").send({ ...shown, run: newest, personRun })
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
      const body = bodyOf(crewOn ? commandBody : commandBodyWithoutShow, req, reply)
      if (!body) return reply
      const record = await ownSession(req, reply, agent, { live: true })
      if (!record) return reply
      const kind: CommandKind = body.kind
      // The person must always tell an outside agent from the editor's own crew: whatever the command, it is never filed under one of its ids.
      const filedUnder = "agent" in body.args ? body.args.agent : undefined
      if (filedUnder !== undefined && isReservedAgentId(filedUnder)) return sendRefusal(reply, "reserved_agent", { agent: filedUnder, field: "agent" })
      const isEdit = isEditCommand(kind, body.args)
      if (isEdit) {
        // The connection asking now must still be granted editing, whatever the session was opened with.
        if (!agent.mayEdit) return sendRefusal(reply, "editor_not_granted", { scope: EDITOR_WRITE_SCOPE })
        if (record.grant !== "edit") return sendRefusal(reply, "read_only_session")
      }
      if (record.state !== "paired") return sendRefusal(reply, "not_paired_yet", { linkExpiresAt: record.linkExpiresAt })
      if (!record.editorReady) return sendRefusal(reply, "editor_too_old")
      // A panel older than playback does not run it.
      if (body.kind === "playback" && !record.panelKinds.includes("playback")) return sendRefusal(reply, "tab_outdated")
      if (body.kind === "show") {
        // A tab that did not say it runs shows (a panel older than them) would refuse one it does not know.
        if (!record.panelKinds.includes("show")) return sendRefusal(reply, "tab_outdated")
        // Counted last, so a show refused above costs the session none of its allowance.
        const counted = await store().countPerMinute("shows", record.sessionId, SHOWS_PER_MINUTE)
        if (!counted.ok) return sendRefusal(reply, "shows_rate_limited", { retryAfterSeconds: counted.retryAfterSeconds })
      }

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
      const batchId = body.kind === "apply" || (body.kind === "show" && isEdit) ? newBatchId() : undefined
      const requestId = body.kind === "add_media" ? newAddRequestId() : undefined
      // The files under names the tab may show: a stored name that cannot be shown goes as the name made for the file.
      const files = body.kind === "add_media" ? filesForTab(body.args.items) : undefined
      const args: Record<string, unknown> =
        batchId !== undefined
          ? { ...body.args, batchId }
          : body.kind === "add_media"
            ? { ...body.args, items: files!.items, requestId }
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
        const budgetMs = body.kind === "show" ? showBudgetMs(body.args) : COMMAND_BUDGET_MS[kind]
        outcome = await relay().send(record, kind, args, { budgetMs, ...(frames ? { frames } : {}) })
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
      // What the tab wrote reaches the app only as the read allowlist passes it (`tab-answers.ts`).
      const answer = tabAnswerForApp(kind, outcome.reply, { kind, ...commandIdsOf(args) })
      if (!answer.ok) return reply.status(answer.status).header("cache-control", "no-store").send(answer.body)
      return reply.header("cache-control", "no-store").send({
        result: answer.result,
        // What was withheld from a result that is not an object, counted beside it (an object result counts its own).
        ...(answer.removedAddresses !== undefined ? { removedAddresses: answer.removedAddresses } : {}),
        ...(batchId ? { batchId } : {}),
        ...(requestId ? { requestId } : {}),
        ...(files && files.renamed.length > 0 ? { renamed: files.renamed } : {}),
      })
    }),
  )
}
