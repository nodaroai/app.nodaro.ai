import type { FastifyInstance, FastifyRequest, onSendHookHandler } from "fastify"
import { canonicalVideoProvider, retiredModelAdjustment, retiredVideoProviderNotice, type RetiredModelNotice } from "@nodaro/shared/models"

declare module "fastify" {
  interface FastifyRequest {
    /** The retired video model id the request named, when the hook below
     *  rewrote its `provider` to the model it runs as; unset otherwise. For a
     *  route that must keep accepting what the old id accepted. */
    retiredVideoProvider?: string
    /** What the request named that is retired, each with what runs instead
     *  (`RetiredModelNotice`), not yet said in the answer. A route says them
     *  in its own answer through {@link takeRetiredModelNotices}; whatever is
     *  still here when a 2xx answer leaves is said by the answer net below. */
    retiredModelNotices?: RetiredModelNotice[]
  }
  interface FastifyContextConfig {
    /** The route starts a run of the video model a body's top-level
     *  `provider` names, charged at that model's price: every 2xx JSON answer
     *  it gives (the job it started, or the one a replay of the same request
     *  answers with) tells a retired one, through the answer net
     *  (`registerRetiredVideoProviderHook`), as a correction of `provider` in
     *  `adjustments`, and also in `warnings` with `alsoInWarnings` (a route
     *  that reports every correction in both). A notice the route's own
     *  pre-check leaves (`noteRetiredModelNotice`: VEO Extend's retired tier,
     *  a correction of `model`) is told the same way. Any other route's answer
     *  is left exactly as it was. */
    retiredModelNotice?: boolean | { readonly alsoInWarnings: true }
  }
}

/**
 * A request naming a retired video model (`RETIRED_VIDEO_PROVIDERS`, e.g.
 * `seedance` → `seedance-2-mini`) runs as the model it became. The body's
 * `provider` is rewritten before every route's own hooks and handler, so the
 * credit guard (which reads the raw body), the route's Zod and the job all see
 * the id that runs: priced, validated and dispatched as one model. Saved app
 * runs, SDK / CLI callers and older clients that still send the old id keep
 * working without a second list of aliases in each route. The id the request
 * named is kept on `req.retiredVideoProvider`.
 *
 * The caller is told (`retiredVideoProviderNotice`, @nodaro/shared): the
 * rewrite leaves its notice on `req.retiredModelNotices`, and the answer of a
 * route that runs the model says it. A run route opts in with
 * `config: { retiredModelNotice: … }` and the net in
 * {@link registerRetiredVideoProviderHook} says it on every 2xx JSON answer
 * the route gives — the job it started, and a replay of the same request
 * (the credit guard's, the insert's or the reservation's dedupe answer) —
 * as a correction in `adjustments` (the net is attached to such a route only,
 * so a route must be registered after the hook to opt in). `POST /v1/quote`,
 * whose run body sits under `params`, says it in its own words. Every other
 * route (one that names a model it does not run at that model's price: a
 * prompt helper, an estimate, an admin setting, an internal planner) answers
 * exactly as before: the sentence would be false there. Telling changes
 * nothing that runs or is charged.
 *
 * A webhook trigger (`POST /v1/webhooks/:token`) is left alone: its body is
 * someone else's payload, handed to the workflow as data, not a request to us.
 */
const PASS_THROUGH_PREFIXES = ["/v1/webhooks/"] as const

/**
 * A run body with its retired video model (`provider`) rewritten to the model
 * it runs as, and the id it named; any other body comes back as it is, with no
 * `retired`. The request hook below applies it to every request body, and a
 * route that carries a run's body inside its own (`POST /v1/quote`'s `params`)
 * applies it to that body, so the quote and the run agree.
 */
export function withRunningVideoProviderBody<T>(body: T): { body: T; retired?: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { body }
  const provider = (body as { provider?: unknown }).provider
  const runsAs = canonicalVideoProvider(provider)
  if (runsAs === provider) return { body }
  return { body: { ...(body as Record<string, unknown>), provider: runsAs } as T, retired: provider as string }
}

/**
 * The notices this request has not said yet, handed to a route that says them
 * in its own answer; each is handed out once (the net then says nothing more).
 * Empty for a request that named nothing retired.
 */
export function takeRetiredModelNotices(req: FastifyRequest): RetiredModelNotice[] {
  const notices = req.retiredModelNotices ?? []
  req.retiredModelNotices = undefined
  return notices
}

/**
 * Leaves a notice of a retired choice the request named for its answer to say:
 * the answer net on an opted-in run route, or a route's own words
 * ({@link takeRetiredModelNotices}, `POST /v1/quote`). For a retired choice a
 * route's own pre-check reads in a field of its own (VEO Extend's tier in
 * `model`, `routes/extend-video.ts`), so its run and its quote say it alike.
 */
export function noteRetiredModelNotice(req: FastifyRequest, notice: RetiredModelNotice): void {
  req.retiredModelNotices = [...(req.retiredModelNotices ?? []), notice]
}

/** Leaves the notice for a retired id the request named, for its answer to say. */
function noteRetired(req: FastifyRequest, retired: string): void {
  const notice = retiredVideoProviderNotice(retired)
  if (notice) noteRetiredModelNotice(req, notice)
}

/** Whether a reply's content type is JSON. */
function isJsonReply(contentType: unknown): boolean {
  return typeof contentType === "string" && /^application\/(?:[\w.+-]+\+)?json\b/i.test(contentType)
}

/**
 * A JSON object answer with each notice added, first, to its `adjustments` as
 * the `{ field, from, to, reason }` correction the run routes answer, and with
 * `alsoInWarnings` to its `warnings` as `{ code: "model_retired", message }`
 * (an absent or `null` list becomes the list of notices); anything else (not
 * JSON, not an object, a list field that is something else) comes back
 * exactly as it was.
 */
export function answerWithRetiredModelNotices(
  payload: string,
  notices: readonly RetiredModelNotice[],
  opts: { readonly alsoInWarnings?: boolean } = {},
): string {
  let body: unknown
  try {
    body = JSON.parse(payload)
  } catch {
    return payload
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return payload
  const answer = body as Record<string, unknown>
  const listOrNothing = (v: unknown): v is unknown[] | null | undefined => v == null || Array.isArray(v)
  if (!listOrNothing(answer.adjustments) || (opts.alsoInWarnings && !listOrNothing(answer.warnings))) return payload
  const adjustments = [...notices.map(retiredModelAdjustment), ...((answer.adjustments as unknown[] | null | undefined) ?? [])]
  const warnings = opts.alsoInWarnings
    ? { warnings: [...notices.map((n) => ({ code: n.code, message: n.message })), ...((answer.warnings as unknown[] | null | undefined) ?? [])] }
    : {}
  return JSON.stringify({ ...answer, ...warnings, adjustments })
}

export function registerRetiredVideoProviderHook(app: FastifyInstance): void {
  app.addHook("preValidation", async (req) => {
    const route = req.routeOptions?.url ?? req.url
    if (PASS_THROUGH_PREFIXES.some((prefix) => route.startsWith(prefix))) return
    const { body, retired } = withRunningVideoProviderBody(req.body)
    if (retired === undefined) return
    req.body = body
    req.retiredVideoProvider = retired
    noteRetired(req, retired)
  })

  // The net: a route that runs the model a body names and opted in
  // (`config.retiredModelNotice`) says here what it did not say in its own
  // answer. It is attached to those routes alone (`onRoute`), so every other
  // route keeps its reply exactly as before, hooks and timing included. Only
  // a 2xx JSON object answer; a refusal says nothing of it. Synchronous
  // (`done`): it adds no turn of the event loop to the reply.
  const net: onSendHookHandler = (req, reply, payload, done) => {
    const notices = takeRetiredModelNotices(req)
    if (notices.length === 0 || reply.statusCode < 200 || reply.statusCode >= 300 || typeof payload !== "string" || !isJsonReply(reply.getHeader("content-type"))) {
      done(null, payload)
      return
    }
    const mode = req.routeOptions?.config?.retiredModelNotice
    done(null, answerWithRetiredModelNotices(payload, notices, { alsoInWarnings: typeof mode === "object" && mode.alsoInWarnings === true }))
  }
  app.addHook("onRoute", (route) => {
    const mode = (route.config as { retiredModelNotice?: unknown } | undefined)?.retiredModelNotice
    if (mode !== true && !(typeof mode === "object" && mode !== null)) return
    const own = route.onSend === undefined ? [] : Array.isArray(route.onSend) ? route.onSend : [route.onSend]
    route.onSend = [...own, net]
  })
}
