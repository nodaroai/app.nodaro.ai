import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { liveErasureDeps } from "../lib/account-erasure/deps.js"
import { eraseAccount, previewErasure } from "../lib/account-erasure/erase.js"
import type { ErasureDeps } from "../lib/account-erasure/types.js"

/**
 * Deleting an account and everything it holds, for good (a GDPR erasure
 * request). Admin → user → Access & risk → "Delete account permanently…".
 *
 *   GET  /v1/admin/users/:id/erasure   what would be removed, kept, and what
 *                                      refuses it. Reads only.
 *   POST /v1/admin/users/:id/erasure   { confirm } the account's email (its id
 *                                      when it has none): erases it.
 *
 * Admin-only; refused for oneself, admins, the owner and operators, and the
 * deployment's billing account (as the block button refuses them), for an
 * account under legal hold or with a live subscription, and while a row the
 * erase does not know how to remove names it. Idempotent: a second run on a
 * gone account finishes what the first left and answers `already_erased` when
 * nothing was. The order and the checks: ee/lib/account-erasure/erase.ts.
 */

const params = z.object({ id: z.uuid().transform((s) => s.toLowerCase()) })
const body = z.object({ confirm: z.string().trim().min(1).max(320) })

const ERASE_LIMIT = { rateLimit: { max: 5, timeWindow: "1 minute" } }

export interface AdminAccountErasureOptions {
  /** For tests: the erase's reads and writes. */
  readonly deps?: (req: Parameters<typeof liveErasureDeps>[0]) => ErasureDeps
}

export async function adminAccountErasureRoutes(app: FastifyInstance, opts: AdminAccountErasureOptions = {}) {
  const depsFor = opts.deps ?? liveErasureDeps

  app.get("/v1/admin/users/:id/erasure", { preHandler: requireAdmin }, async (req, reply) => {
    const p = params.safeParse(req.params)
    if (!p.success) return reply.status(400).send({ error: { code: "validation_error", message: "Invalid user id" } })
    try {
      return { data: await previewErasure(depsFor(req), req.userId!, p.data.id) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to read what the account holds")
    }
  })

  app.post("/v1/admin/users/:id/erasure", { preHandler: requireAdmin, config: ERASE_LIMIT }, async (req, reply) => {
    const p = params.safeParse(req.params)
    const b = body.safeParse(req.body)
    if (!p.success || !b.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Type the account's email to confirm." } })
    }
    try {
      const result = await eraseAccount(depsFor(req), req.userId!, p.data.id, b.data.confirm)
      if (result.status === "refused") {
        const first = result.refusals[0]!
        return reply.status(first.code === "confirmation_mismatch" ? 400 : 409).send({
          error: { code: first.code, message: first.message },
          data: result,
        })
      }
      req.log.warn({ userId: p.data.id, status: result.status }, "admin account erasure")
      return { data: result }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to delete the account")
    }
  })
}
