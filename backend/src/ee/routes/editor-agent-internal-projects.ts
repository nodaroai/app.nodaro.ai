import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { editorAgentFeatureOn } from "../../lib/config.js"
import { createEditorProjectGates, type EditorProjectGates } from "../lib/editor-projects/gates.js"
import { HEAVY_WORKERS, heavyJobMaxMs, heavyJobWarmMaxMs } from "../lib/editor-projects/heavy.js"
import { createAgentReadQueue, type AgentReadQueue } from "../lib/editor-agent/agent-read-queue.js"
import { versionNumber } from "../lib/editor-projects/request.js"
import { agentOf, onlyTheMcpHop, UUID } from "../lib/editor-agent/agent-gate.js"
import { EditorAgentRefusal, sendRefusal } from "../lib/editor-agent/errors.js"
import { editorAgentHandler } from "../lib/editor-agent/route-kit.js"
import { agentProjectList, agentProjectRead } from "../lib/editor-agent/project-reads.js"
import {
  PROJECT_FILE_READS_PER_MINUTE,
  PROJECT_LIST_DEFAULT,
  PROJECT_LIST_MAX,
  PROJECT_NAME_FILTER_MAX,
  PROJECT_READ_TURN_WAIT_MS,
  PROJECT_READS_PER_MINUTE,
} from "../lib/editor-agent/project-limits.js"
import { PRINTABLE } from "../lib/editor-agent/shown-text.js"

/**
 * The person's editor projects, read by an agent without a tab (Cloud), where
 * the deployment turns them on (`EDITOR_AGENT_FEATURES` lists `projects`;
 * elsewhere neither route is registered, and a call finds no route, 404).
 * Reached only by the MCP hop, checked as every route of the agent's side is
 * (`ee/lib/editor-agent/agent-gate.ts`): an OAuth app's MCP session whose
 * grant holds `editor:read` (an API key is refused `personal_key_refused`;
 * anything else finds no route). Only the caller's own live projects:
 * another account's project reads as `project_not_found`, exactly as one that
 * does not exist.
 *
 *   GET /v1/editor-agent/internal/projects?limit&before&nameContains   (`before`: a page's `nextBefore`)
 *       → { projects: [{ projectId, name, updatedAt, revision, sizeBytes, openInTab }], nextBefore }
 *   GET /v1/editor-agent/internal/projects/:id?version&withFile
 *       → { projectId, name, revision, updatedAt, openInTab, versions, versionsMore?,
 *           content: { version, media, mediaMore?, file?, removedAddresses? } }
 *
 * No address of the person's leaves through them, in either direction: they
 * take ids, numbers and a name filter, and every answer is built field by
 * field, every string it holds read by one allowlist
 * (`ee/lib/editor-agent/project-content.ts`, `mayStay`).
 *
 * What one account may cost, per server instance (the limiter keeps its
 * counts in each process): lists and reads `PROJECT_READS_PER_MINUTE` a minute
 * together, and of those, reads of a file or an earlier version
 * `PROJECT_FILE_READS_PER_MINUTE` (`projects_rate_limited`, with
 * `retryAfterSeconds`). A read of stored bytes takes its account's turn on
 * these routes' own gates (one at a time per account, never the person's own
 * save turn; waited for a moment, then `busy`), and each of its heavy jobs one
 * of the instance's agent-read slots, one fewer than the heavy-work threads
 * everyone's saves share, handed out fairly between accounts
 * (`agent-read-queue.ts`; held until the job ends, or by itself only past
 * the longest one job can be on the pool, `heavyJobMaxMs`; waited for as long
 * as one job takes on a running worker, `heavyJobWarmMaxMs`, then `busy`),
 * never across a storage read.
 * A read without the file answers from the summary kept for its content when
 * there is one. A refused request is counted too, but for a query that does not
 * parse or a malformed project id, refused before the count. Nothing is logged of a request: the name filter is
 * redacted from the request log (`lib/log-redaction.ts`), and no name or
 * file content is ever written to a log.
 */

const time = z.iso.datetime({ offset: true })
/**
 * `before`: a page's `nextBefore` as it was answered, `<updatedAt>|<projectId>` (the time as the database wrote
 * it, microseconds and offset kept); a time alone reads the projects updated before it.
 */
const cursor = z
  .string()
  .max(120)
  .transform((value, ctx) => {
    const bar = value.lastIndexOf("|")
    const at = bar < 0 ? value : value.slice(0, bar)
    const id = bar < 0 ? undefined : value.slice(bar + 1).toLowerCase()
    if (!time.safeParse(at).success || (id !== undefined && !UUID.test(id))) {
      ctx.addIssue({ code: "custom", message: "a nextBefore as answered, or a time with its offset" })
      return z.NEVER
    }
    return id === undefined ? { updatedAt: at } : { updatedAt: at, id }
  })
const listQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(PROJECT_LIST_MAX).default(PROJECT_LIST_DEFAULT),
    before: cursor.optional(),
    nameContains: z.string().trim().min(1).max(PROJECT_NAME_FILTER_MAX).regex(PRINTABLE).optional(),
  })
  .strict()
const readQuery = z.object({ version: versionNumber.optional(), withFile: z.stringbool().default(false) }).strict()

/** The parsed query, or a 400 naming the first problem (null: already answered). */
function queryOf<T extends z.ZodType>(schema: T, req: FastifyRequest, reply: FastifyReply): z.infer<T> | null {
  const parsed = schema.safeParse(req.query ?? {})
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  void sendRefusal(reply, "validation_error", { issue: issue ? `${issue.path.join(".") || "query"}: ${issue.message}` : "invalid query" })
  return null
}

export interface EditorAgentInternalProjectsRouteDeps {
  /** Whether project reads are on; read from `EDITOR_AGENT_FEATURES` when the routes register, unless given. */
  projectsOn?: boolean
  /** The account turns these routes hold (tests give their own). */
  gates?: EditorProjectGates
  /** The instance's agent reads, shared between accounts (tests give their own). */
  queue?: AgentReadQueue
  /** How long a read waits for the account's turn (tests make it short). */
  turnWaitMs?: number
  /** How long a heavy job waits for a slot (tests make it short). */
  slotWaitMs?: number
}

export async function editorAgentInternalProjectsRoutes(app: FastifyInstance, deps: EditorAgentInternalProjectsRouteDeps = {}): Promise<void> {
  if (!(deps.projectsOn ?? editorAgentFeatureOn("projects"))) return
  // These routes' own: an agent's read never takes the person's save turn. No cut is ever counted on them.
  const gates = deps.gates ?? createEditorProjectGates({ max: 0, windowMs: 60_000 })
  // One fewer slot than the heavy-work threads, so saves always have one. A slot is taken around one heavy job
  // only (never across a storage read) and given back when the job ends, or by itself only past the longest the job
  // can be on the pool (`heavyJobMaxMs`: its wait for a thread, a new thread's start-up, its run, a killed thread's
  // stop), so never while the job can still hold a thread. A job waits for a slot as long as one job takes on a
  // running thread (`heavyJobWarmMaxMs`): arrival order holds behind jobs on running threads, and behind a new thread
  // still starting the request is answered `busy` (try again shortly) rather than kept for minutes.
  const queue = deps.queue ?? createAgentReadQueue({ slots: HEAVY_WORKERS - 1, holdMaxMs: heavyJobMaxMs })
  const reads = app.createRateLimit({
    max: PROJECT_READS_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (req: FastifyRequest) => `editor-agent-internal-projects:${req.userId ?? ""}`,
  })
  const fileReads = app.createRateLimit({
    max: PROJECT_FILE_READS_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (req: FastifyRequest) => `editor-agent-internal-project-files:${req.userId ?? ""}`,
  })

  /** Counts the request in `limit`: false when it is past it (answered here). */
  const counted = async (req: FastifyRequest, reply: FastifyReply, limit: typeof reads, scope: "reads" | "file"): Promise<boolean> => {
    const result = await limit(req)
    // `isAllowed` is true only for an allow-listed key: past the limit is `isExceeded`.
    if (result.isAllowed || !result.isExceeded) return true
    const retryAfterSeconds = Math.max(1, result.ttlInSeconds)
    await sendRefusal(reply.header("retry-after", String(retryAfterSeconds)), "projects_rate_limited", { retryAfterSeconds, scope })
    return false
  }

  /** The answer, or the refusal the read ended in (a busy one says when to ask again); anything else is a sanitized 500. */
  const answer = async (reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      return reply.header("cache-control", "no-store").send(await work())
    } catch (err) {
      if (!(err instanceof EditorAgentRefusal)) throw err
      const retryAfter = err.details.retryAfterSeconds
      if (typeof retryAfter === "number") reply.header("retry-after", String(retryAfter))
      return sendRefusal(reply, err.code, err.details)
    }
  }

  app.get(
    "/v1/editor-agent/internal/projects",
    { preHandler: [onlyTheMcpHop] },
    editorAgentHandler("Failed to list the editor projects", async (req, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const query = queryOf(listQuery, req, reply)
      if (!query) return reply
      if (!(await counted(req, reply, reads, "reads"))) return reply
      return answer(reply, () => agentProjectList(agent.userId, query))
    }),
  )

  app.get<{ Params: { id: string } }>(
    "/v1/editor-agent/internal/projects/:id",
    { preHandler: [onlyTheMcpHop] },
    editorAgentHandler("Failed to read the editor project", async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
      const agent = agentOf(req, reply)
      if (!agent) return reply
      const query = queryOf(readQuery, req, reply)
      if (!query) return reply
      const id = req.params.id.toLowerCase()
      // A malformed id is a project that does not exist, refused before it is counted: it costs nothing.
      if (!UUID.test(id)) return sendRefusal(reply, "project_not_found")
      if (!(await counted(req, reply, reads, "reads"))) return reply
      if ((query.version !== undefined || query.withFile) && !(await counted(req, reply, fileReads, "file"))) return reply
      return answer(reply, () => agentProjectRead({ userId: agent.userId, log: req.log, gates, queue, turnWaitMs: deps.turnWaitMs ?? PROJECT_READ_TURN_WAIT_MS, slotWaitMs: deps.slotWaitMs ?? heavyJobWarmMaxMs() }, id, { version: query.version, withFile: query.withFile }))
    }),
  )
}
