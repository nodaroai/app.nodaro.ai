import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { requireAdminInApp } from "../middleware/require-admin-in-app.js"
import { listKeys, makeKey, MAX_KEYS_EACH, removeKey } from "../analytics/assistant/keys.js"

/**
 * The keys admins made for their assistants (Cloud only, analytics/assistant/keys.ts):
 *
 * GET    /v1/admin/analytics/keys       every key there is; never the key itself
 * POST   /v1/admin/analytics/keys       make one: it is in this answer and never again
 * DELETE /v1/admin/analytics/keys/:id   take one away, anybody's
 *
 * An admin signed in to the app alone: a key never makes a key.
 */

const READ_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute" } }
const MAKE_LIMIT = { rateLimit: { max: 10, timeWindow: "10 minutes" } }
const keyParams = z.object({ id: z.uuid() })

const TOO_MANY = { error: { code: "too_many_keys", message: `An administrator has ${MAX_KEYS_EACH} keys at most. Take one away first.` } }
const NO_KEY = { error: { code: "not_found", message: "There is no such key." } }

export async function adminNumbersKeysRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/analytics/keys", { preHandler: requireAdminInApp, config: READ_LIMIT }, async (req, reply) => {
    try {
      return { data: await listKeys(req.userId ?? "") }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the keys")
    }
  })

  app.post("/v1/admin/analytics/keys", { preHandler: requireAdminInApp, config: MAKE_LIMIT }, async (req, reply) => {
    try {
      const made = await makeKey(req.userId ?? "")
      if (made === null) return reply.status(409).send(TOO_MANY)
      req.log.info({ admin: req.userId, key: made.id }, "a numbers key was made")
      return reply.status(201).header("cache-control", "no-store").send({ data: made })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to make a key")
    }
  })

  app.delete("/v1/admin/analytics/keys/:id", { preHandler: requireAdminInApp, config: READ_LIMIT }, async (req, reply) => {
    const params = keyParams.safeParse(req.params ?? {})
    if (!params.success) return reply.status(400).send({ error: { code: "validation_error", message: "id: is not a key's" } })
    try {
      if (!(await removeKey(params.data.id))) return reply.status(404).send(NO_KEY)
      req.log.info({ admin: req.userId, key: params.data.id }, "a numbers key was taken away")
      return { data: { removed: true } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to take the key away")
    }
  })
}
