/**
 * The check behind a job request's run label (`lib/editor-agent-run.ts`):
 * whether the agent-started Edit with AI run the editor tab names is one this
 * server made, for the signed-in person, in the session that tab holds, and
 * whether it is going now.
 *
 * Kept only when ALL hold:
 *  - runs are on here (`EDITOR_AGENT_FEATURES` lists `runs`): elsewhere the
 *    person's own request naming a run is refused `runs_off` before anything
 *    is read (runs were turned off while the tab still runs one: its jobs never
 *    run outside the limit until the tab hears it);
 *  - the request is the person's own sign-in: an OAuth app's token (the agent's
 *    own connection), an API key, a billing key or the internal hop never
 *    names a run, so an agent cannot get a job of its own treated as a run's;
 *  - the request's route can be a paid part of a run (`run-parts.ts`): any
 *    other route's job is no part of one;
 *  - the label is `<sessionId>/<runId>` in the ids' own shapes;
 *  - the session is paired, the person's, and the request carries its panel
 *    secret (`X-Editor-Panel`): the tab that holds the session;
 *  - the run is one the server made in that session (its record names the
 *    session, the account and the session's app), and it is going: started
 *    (not waiting for the person's say-so) and not ended.
 *
 * The label is dropped (null: the job is an ordinary one) only where it cannot
 * name a run of this person's: not the person's own sign-in, or not
 * `<sessionId>/<runId>`. Every other label that does not check out is
 * refused (`runs_off`, `not_this_panel`, `session_closed`, `not_live`): the caller chose
 * to name a run, and nothing of an agent's run is held outside it. On a route
 * a run's part is started on the refusal is answered at once (`atOnce`); on
 * any other, where the request would reserve a hold, so one that reserves
 * nothing goes on. A label that checks out on a route no part of a run is
 * started on is refused there too (`not_a_run_route`). A store that does not answer throws
 * `EditorAgentRunUnverifiable`, so the request is refused rather than run
 * unchecked.
 *
 * A kept label is not yet a bound job: the job's hold is bound to one of the
 * run's quoted parts when it is reserved (`run-job-binding.ts`), within that
 * part's quoted credits and the run's debit, and only then is it capped.
 */
import type { FastifyRequest } from "fastify"
import { EDITOR_PANEL_HEADER } from "../../../lib/editor-agent-headers.js"
import { EditorAgentRunUnverifiable, type EditorAgentRun, type EditorAgentRunRefused } from "../../../lib/editor-agent-run.js"
import { RUN_ID_PATTERN, SESSION_ID_PATTERN } from "./keys.js"
import { runsOn } from "./run-kinds.js"
import { runPartsOfRoute } from "./run-parts.js"
import { LIVE_RUN_STATES } from "./run-claims.js"
import { editorAgentRuns, type RunStore } from "./run-store.js"
import { editorAgentSessions, type SessionStore } from "./sessions.js"

export { LIVE_RUN_STATES }

export interface RunLabelDeps {
  runsOn?: () => boolean
  sessions?: () => Pick<SessionStore, "checkPanel">
  runs?: () => Pick<RunStore, "runOf">
}

const firstHeaderValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)

/** `<sessionId>/<runId>`, or null when the label is not in that shape. */
export function parseRunLabel(label: string): { sessionId: string; runId: string } | null {
  const slash = label.indexOf("/")
  if (slash < 0) return null
  const sessionId = label.slice(0, slash)
  const runId = label.slice(slash + 1)
  return SESSION_ID_PATTERN.test(sessionId) && RUN_ID_PATTERN.test(runId) ? { sessionId, runId } : null
}

/** Whether the request is the person's own sign-in, and nothing an app or a key could send. */
function personsOwnSignIn(req: FastifyRequest): req is FastifyRequest & { userId: string } {
  return req.authKind === "jwt" && typeof req.userId === "string" && req.userId !== "" &&
    !req.appAuthorization && !req.apiToken && !req.billingKey && !req.isInternalCall
}

export async function verifyEditorAgentRun(req: FastifyRequest, label: string, deps: RunLabelDeps = {}): Promise<EditorAgentRun | EditorAgentRunRefused | null> {
  if (!personsOwnSignIn(req)) return null
  const named = parseRunLabel(label)
  if (!named) return null
  // On a route a run's part is started on, a refusal is answered before the route runs; on any other, where the
  // request would reserve a hold (a read, an upload, the panel's own reports reserve none, and go on).
  const atOnce = runPartsOfRoute(req.routeOptions?.url ?? req.url.split("?")[0] ?? "").length > 0
  const refused = (why: string): EditorAgentRunRefused => ({ refused: why, runId: named.runId, atOnce })
  // Runs were turned off while the tab still runs one: its jobs are refused, never run outside its limit. Nothing is
  // read for it (a tab that never ran one never sends the label).
  if (!(deps.runsOn ?? runsOn)()) return refused("runs_off")
  const panelSecret = firstHeaderValue(req.headers[EDITOR_PANEL_HEADER] as string | string[] | undefined)
  if (!panelSecret) return refused("not_this_panel")
  try {
    const panel = await (deps.sessions ?? editorAgentSessions)().checkPanel(named.sessionId, req.userId, panelSecret)
    if (!panel.ok) return refused(panel.code === "not_this_panel" ? "not_this_panel" : "session_closed")
    const run = await (deps.runs ?? editorAgentRuns)().runOf(named.sessionId, named.runId)
    if (!run || !LIVE_RUN_STATES.has(run.state)) return refused("not_live")
    const by = run.meta.by
    if (by.sessionId !== named.sessionId || by.userId !== req.userId || by.appId !== panel.record.appId) return refused("not_live")
    return { sessionId: named.sessionId, runId: named.runId, appId: by.appId }
  } catch (err) {
    throw new EditorAgentRunUnverifiable(err instanceof EditorAgentRunUnverifiable ? err.cause : err, atOnce)
  }
}
