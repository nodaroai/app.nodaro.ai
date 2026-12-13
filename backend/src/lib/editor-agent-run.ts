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
 * only where it cannot name a run of this person's: the request is not the
 * person's own sign-in, or the label is not `<sessionId>/<runId>`. Any other
 * label that does not check out (runs turned off while the tab still runs one,
 * a run that ended or was never made, a session that ended, a wrong panel
 * secret), and one that checks out on a
 * route no part of a run is started on, refuses the request
 * `409 run_part_refused` WHERE A HOLD WOULD BE RESERVED: the caller chose to
 * name a run, and nothing of an agent's run is held outside it. A request that
 * reserves nothing (a read, an upload, the panel's own reports) goes on. On a
 * route a run's part is started on, the refusal comes before the route runs;
 * on any other, at the route's reservation, before anything is held. A run
 * that cannot be checked at all (the store does not answer) is refused `503`
 * the same way.
 *
 * What a checked run means for the request is read through
 * {@link editorAgentRunOf}: the job's provenance names the app that started the
 * run (`lib/job-source.ts`), and its hold is marked so no settle charges it more
 * than what was held (`ee/billing/agent-run-cap.ts`). Nothing a client sends
 * reaches either except through the check here.
 *
 * Inert by default: with no verifier registered (Community, Business) and on
 * every request without the header, the hook returns at once. A Cloud
 * deployment whose `EDITOR_AGENT_FEATURES` does not list `runs` reads nothing
 * for a label either: a panel only names a run it got from a server that had
 * runs on, so the label reaches it only when runs were turned off while a run
 * was going, and is refused (`runs_off`) where the request would hold.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { EDITOR_RUN_HEADER } from "./editor-agent-headers.js"

/** A run the server checked: the session and run it made, and the app that started it. */
export interface EditorAgentRun {
  readonly sessionId: string
  readonly runId: string
  readonly appId: string
}

/** A label refused: why, the run it named when it could be read, and whether to answer before the route runs (a run part's route). */
export interface EditorAgentRunRefused {
  readonly refused: string
  readonly runId: string | null
  readonly atOnce?: boolean
}

/**
 * Checks a request's run label: the run, null to drop the label, or a
 * refusal. Throws {@link EditorAgentRunUnverifiable} when it cannot tell.
 */
export type EditorAgentRunVerifier = (req: FastifyRequest, label: string) => Promise<EditorAgentRun | EditorAgentRunRefused | null>

/** The code a job of an agent's run is refused with when the run does not cover it (here, or at its hold). */
export const RUN_PART_REFUSED = "run_part_refused"

/** Why a step of an agent's run was refused, in a sentence of its own for each reason. */
const REFUSED_BECAUSE: Readonly<Record<string, string>> = {
  not_in_plan: "This step is not part of the plan the agent's Edit with AI run was quoted for",
  part_spent: "This step would hold more than what is left of its part of the agent's Edit with AI run's quote",
  total_spent: "This step would hold more than what is left of what the agent's Edit with AI run was allowed",
  zero_hold: "This step holds nothing, and every step of an agent's Edit with AI run must hold what it may cost",
  not_live: "The agent's Edit with AI run this step names is not going (it ended, or it was never started)",
  session_closed: "The editor session of the agent's Edit with AI run this step names has ended",
  not_this_panel: "This step names an agent's Edit with AI run without the editor tab's key for that session",
  not_a_run_route: "This step names an agent's Edit with AI run, but no part of a run is made this way",
  runs_off: "Agent-started Edit with AI runs are turned off here, so the run this step names cannot go on",
}

/** The answer to a refused job of an agent's run (409). No credit figure is stated. */
export function runPartRefusedBody(runId: string | null, reason: string) {
  const because = REFUSED_BECAUSE[reason] ?? "This step is not part of what the agent's Edit with AI run was quoted and allowed for"
  return {
    error: {
      code: RUN_PART_REFUSED,
      message: `${because}, so it was not started. Nothing was charged.`,
      details: { runId, reason },
    },
  }
}

/** The run could not be checked (its store did not answer): the request is refused where it would hold, never run unchecked. */
export class EditorAgentRunUnverifiable extends Error {
  constructor(
    cause?: unknown,
    /** Answer before the route runs (a run part's route); otherwise at its reservation. */
    readonly atOnce = true,
  ) {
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
/** A label refused on a route that is no run part's: answered where the request would hold (`editorAgentRunAtHold`). */
const refusedLater = new WeakMap<FastifyRequest, EditorAgentRunRefused | { unverifiable: true }>()
/** Every request whose label the hook asked the verifier about (whatever it answered). */
const considered = new WeakSet<FastifyRequest>()

/** The deployment's verifier (the composition root registers it; null removes it). */
export function registerEditorAgentRunVerifier(fn: EditorAgentRunVerifier | null): void {
  verifier = fn
}

/** The run this request belongs to, as checked; null for every request whose label was absent, dropped or refused. */
export function editorAgentRunOf(req: FastifyRequest): EditorAgentRun | null {
  return checked.get(req) ?? null
}

/** What a request's run label says where the request reserves a hold. */
export type EditorAgentRunAtHold = { run: EditorAgentRun } | { refused: EditorAgentRunRefused } | { unverifiable: true } | null

/**
 * The run label of a request where it reserves a hold: the run it checked out
 * as; a refusal, or a run that could not be checked, to answer there (a route
 * no run part is started on goes on until then: it may reserve nothing); or
 * null (no label, or one dropped). A labelled request the hook never saw (a
 * route outside its reach) is checked here, by the same verifier, so no label
 * is ever silently dropped at a hold.
 */
export async function editorAgentRunAtHold(req: FastifyRequest): Promise<EditorAgentRunAtHold> {
  const run = checked.get(req)
  if (run) return { run }
  const later = refusedLater.get(req)
  if (later) return "unverifiable" in later ? { unverifiable: true } : { refused: later }
  if (considered.has(req)) return null
  const verify = verifier
  if (!verify) return null
  const label = firstHeaderValue(req.headers[EDITOR_RUN_HEADER] as string | string[] | undefined)
  if (!label) return null
  considered.add(req)
  try {
    const verdict = await verify(req, label)
    if (!verdict) return null
    if ("refused" in verdict) {
      refusedLater.set(req, verdict)
      return { refused: verdict }
    }
    checked.set(req, verdict)
    return { run: verdict }
  } catch (err) {
    if (!(err instanceof EditorAgentRunUnverifiable)) throw err
    refusedLater.set(req, { unverifiable: true })
    return { unverifiable: true }
  }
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
  considered.add(req)
  let run: EditorAgentRun | EditorAgentRunRefused | null
  try {
    run = await verify(req, label)
  } catch (err) {
    if (!(err instanceof EditorAgentRunUnverifiable)) throw err
    if (!err.atOnce) {
      refusedLater.set(req, { unverifiable: true })
      return undefined
    }
    console.warn(`[editor-agent-run] ${req.method} ${req.url.split("?")[0]}: the run could not be checked — refused`)
    return reply.status(503).header("retry-after", "2").send(EDITOR_RUN_UNVERIFIABLE_BODY)
  }
  if (run && "refused" in run) {
    if (run.atOnce === false) {
      refusedLater.set(req, run)
      return undefined
    }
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
