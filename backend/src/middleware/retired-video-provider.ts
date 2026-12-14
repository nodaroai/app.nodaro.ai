import type { FastifyInstance } from "fastify"
import { canonicalVideoProvider } from "@nodaro/shared/models"

declare module "fastify" {
  interface FastifyRequest {
    /** The retired video model id the request named, when the hook below
     *  rewrote its `provider` to the model it runs as; unset otherwise. For a
     *  route that must keep accepting what the old id accepted. */
    retiredVideoProvider?: string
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

export function registerRetiredVideoProviderHook(app: FastifyInstance): void {
  app.addHook("preValidation", async (req) => {
    const route = req.routeOptions?.url ?? req.url
    if (PASS_THROUGH_PREFIXES.some((prefix) => route.startsWith(prefix))) return
    const { body, retired } = withRunningVideoProviderBody(req.body)
    if (retired === undefined) return
    req.body = body
    req.retiredVideoProvider = retired
  })
}
