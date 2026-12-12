/**
 * The agent-started Edit with AI run a request belongs to, as the SERVER
 * checked it.
 *
 * An editor agent can start an Edit with AI run in the person's open editor
 * tab. The run is the panel's: each paid part is one of the person's own jobs,
 * started by the panel through the job's ordinary route. The panel names the
 * run on each of those requests (`EDITOR_RUN_HEADER`, `<sessionId>/<runId>`,
 * beside its `EDITOR_PANEL_HEADER` secret). That name is only a claim: a
 * deployment that offers runs registers a verifier
 * (`ee/lib/editor-agent/run-label.ts`) which keeps it only when
 *
 *  - the request is the person's own sign-in (never an app token, an API key,
 *    a billing key or the internal hop: an agent cannot name a run for a job),
 *  - it carries the session's panel secret (the tab that holds the session),
 *  - the run is one the server made in that session, for that account, and it
 *    is going (started, and not ended).
 *
 * A label is dropped (the request goes on exactly as without the header)
 * only where it cannot name a run of this person's: runs are off, the request
 * is not the person's own sign-in, the label is not `<sessionId>/<runId>`, or
 * the route is no part of a run. Any other label that does not check out (a
 * run that ended or was never made, a session that ended, a wrong panel
 * secret) refuses the request `409 run_part_refused`: the caller chose to name
 * a run, and a job of an agent's run never runs outside it. A run that cannot
 * be checked at all (the store does not answer) is refused `503`. Both before
 * the route runs, so nothing is held.
 *
 * What a checked run means for the request is read through
 * {@link editorAgentRunOf}: the job's provenance names the app that started the
 * run (`lib/job-source.ts`), and its hold is marked so no settle charges it more
 * than what was held (`ee/billing/agent-run-cap.ts`). Nothing a client sends
 * reaches either except through the check here.
 *
 * Inert by default: with no verifier registered (Community, Business, or a
 * Cloud deployment whose `EDITOR_AGENT_FEATURES` does not list `runs`, where
 * the verifier answers null before reading anything) and on every request
 * without the header, the hook returns at once.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { EDITOR_RUN_HEADER } from "./editor-agent-headers.js"

/** A run the server checked: the session and run it made, and the app that started it. */
export interface EditorAgentRun {
  readonly sessionId: string
  readonly runId: string
  readonly appId: string
}

/** A label refused: why, and the run it named when it could be read. */
export interface EditorAgentRunRefused {
  readonly refused: string
  readonly runId: string | null
}

/**
 * Checks a request's run label: the run, null to drop the label, or a
 * refusal. Throws {@link EditorAgentRunUnverifiable} when it cannot tell.
 */
export type EditorAgentRunVerifier = (req: FastifyRequest, label: string) => Promise<EditorAgentRun | EditorAgentRunRefused | null>

/** The code a job of an agent's run is refused with when the run does not cover it (here, or at its hold). */
export const RUN_PART_REFUSED = "run_part_refused"

/** The answer to a refused job of an agent's run (409). No credit figure is stated. */
export function runPartRefusedBody(runId: string | null, reason: string) {
  return {
    error: {
      code: RUN_PART_REFUSED,
      message: "This step is not part of what the agent's Edit with AI run was quoted and allowed for, so it was not started. Nothing was charged.",
      details: { runId, reason },
    },
  }
}

/** The run could not be checked (its store did not answer): the request is refused, never run unchecked. */
export class EditorAgentRunUnverifiable extends Error {
  constructor(cause?: unknown) {
    super("The editor agent's run could not be checked")
    this.name = "EditorAgentRunUnverifiable"
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause
  }
}

/** The answer to a request whose run could not be checked. */
export const EDITOR_RUN_UNVERIFIABLE_BODY = {
  error: {
    code: "store_unavailable",
    message: "The editor agent's run could not be checked just now. Nothing was started. Try again in a moment.",
  },
} as const

let verifier: EditorAgentRunVerifier | null = null
const checked = new WeakMap<FastifyRequest, EditorAgentRun>()

/** The deployment's verifier (the composition root registers it; null removes it). */
export function registerEditorAgentRunVerifier(fn: EditorAgentRunVerifier | null): void {
  verifier = fn
}

/** The run this request belongs to, as checked; null for every request whose label was absent or dropped. */
export function editorAgentRunOf(req: FastifyRequest): EditorAgentRun | null {
  return checked.get(req) ?? null
}

const firstHeaderValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)

/**
 * The check, run once per request ahead of the route's own preHandlers (its
 * credit guard, its holds). Answers the reply when it refused the request.
 */
export async function checkEditorAgentRun(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
  const verify = verifier
  if (!verify) return undefined
  const label = firstHeaderValue(req.headers[EDITOR_RUN_HEADER] as string | string[] | undefined)
  if (!label) return undefined
  let run: EditorAgentRun | EditorAgentRunRefused | null
  try {
    run = await verify(req, label)
  } catch (err) {
    if (!(err instanceof EditorAgentRunUnverifiable)) throw err
    console.warn(`[editor-agent-run] ${req.method} ${req.url.split("?")[0]}: the run could not be checked — refused`)
    return reply.status(503).header("retry-after", "2").send(EDITOR_RUN_UNVERIFIABLE_BODY)
  }
  if (run && "refused" in run) {
    console.warn(`[editor-agent-run] ${req.method} ${req.url.split("?")[0]}: a run label that does not check out (${run.refused}) — refused`)
    return reply.status(409).send(runPartRefusedBody(run.runId, run.refused))
  }
  if (run) checked.set(req, run)
  return undefined
}

/** Registers the check on every route; after the auth hook, which says who is signed in. */
export function registerEditorAgentRunHook(app: FastifyInstance): void {
  app.addHook("preHandler", async (req, reply) => {
    const refused = await checkEditorAgentRun(req, reply)
    if (refused) return refused
  })
}

/**
 * The usage-log `metadata` key that marks a hold as one of a checked run's
 * jobs, written by the reservation of a request whose run checked out
 * (`ee/lib/credit-guard-impl.ts`), never by a client. Every settle that could
 * charge more than the hold reads it (`ee/billing/agent-run-cap.ts`). Its ids
 * are also how a run's holds and charges are found again: the usage logs of
 * the account whose mark names the run.
 */
export const AGENT_RUN_METADATA_KEY = "agent_run"

/** The mark as stored: snake_case, like the rest of a usage log's metadata. */
export interface AgentRunMetadata {
  readonly session_id: string
  readonly run_id: string
  readonly app_id: string
}

/** The mark a reservation writes for a checked run. */
export function agentRunMetadataOf(run: EditorAgentRun): AgentRunMetadata {
  return { session_id: run.sessionId, run_id: run.runId, app_id: run.appId }
}

/** The run a usage log's metadata marks it as one of, or null for any other hold. */
export function agentRunMarkOf(metadata: unknown): EditorAgentRun | null {
  if (!metadata || typeof metadata !== "object") return null
  const mark = (metadata as Record<string, unknown>)[AGENT_RUN_METADATA_KEY]
  if (!mark || typeof mark !== "object") return null
  const { session_id: sessionId, run_id: runId, app_id: appId } = mark as Record<string, unknown>
  if (typeof sessionId !== "string" || sessionId === "" || typeof runId !== "string" || runId === "") return null
  return { sessionId, runId, appId: typeof appId === "string" ? appId : "" }
}
