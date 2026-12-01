import type { FastifyInstance } from "fastify"
import { clientCountry } from "../../lib/client-address.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { bumpConsentCount, consentCountBody, countDayOf, countEnvOf } from "../lib/consent-count.js"

/**
 * POST /v1/consent/count: one show or one answer of the privacy popup, counted
 * (ee/lib/consent-count.ts, migration 888). Sent by the shared header of the
 * Nodaro sites, fire and forget, with no cookie and no credential.
 *
 * Public, and anonymous by construction: it reads no account, stores no
 * address and no identifier. What it keeps is a count per day (UTC), this
 * backend's environment, the popup's version, the popup, the country the edge
 * names ("??" where it names none) and the event. Staging and production
 * share one database, so a row says which wrote it; any other install counts
 * nothing.
 *
 * The body is JSON, sent as `application/json` or as plain text (a request a
 * browser sends without asking first). A body it cannot count is a 400; after
 * that it answers 204 whatever happens to the write, so the popup never waits
 * on it or sees it fail.
 */

/**
 * Counted after the auth hook, per network (lib/rate-limit-key.ts: a route
 * that takes no credential is never keyed by an Authorization header). A
 * visitor sends a show and an answer or two; 30 a minute leaves room for a
 * household or an office behind one address.
 */
const COUNT_LIMIT = { rateLimit: { max: 30, timeWindow: "1 minute", hook: "preHandler" as const } }

/** A count is a few dozen bytes. */
const COUNT_BODY_LIMIT = 1024

/** The body as sent: JSON already parsed, or plain text still to parse. Undefined when the text is not JSON. */
function bodyOf(body: unknown): unknown {
  if (typeof body !== "string") return body
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

export async function consentCountRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/consent/count", { config: COUNT_LIMIT, bodyLimit: COUNT_BODY_LIMIT }, async (req, reply) => {
    reply.header("Cache-Control", "no-store")
    const parsed = consentCountBody.safeParse(bodyOf(req.body))
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Not a privacy popup count" } })
    }
    const env = countEnvOf(getRuntimeEnv())
    if (!env) return reply.status(204).send()
    const { version, mode, event } = parsed.data
    const { error } = await bumpConsentCount({
      day: countDayOf(new Date()),
      env,
      version,
      mode,
      country: clientCountry(req) ?? "??",
      event,
    })
    if (error) req.log.warn({ err: error }, "[consent] popup count not stored")
    return reply.status(204).send()
  })
}
