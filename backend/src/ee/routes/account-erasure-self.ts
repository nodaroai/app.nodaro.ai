import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { liveSelfErasureDeps } from "../lib/account-erasure/deps.js"
import { eraseOwnAccount } from "../lib/account-erasure/erase.js"
import { SELF_CONFIRM_WORD, SELF_REFUSAL_MESSAGE, type ErasureDeps } from "../lib/account-erasure/types.js"

/**
 * Deleting your own account and everything in it, for good. Settings →
 * Danger zone → "Delete my account".
 *
 *   POST /v1/me/account/erase  { confirm: "DELETE" }
 *
 * A signed-in browser session only: an API key, an app token or an MCP
 * session is refused (401), so no integration or AI agent can destroy the
 * account it acts for. The same erase as the admin action
 * (ee/lib/account-erasure/erase.ts, `eraseOwnAccount`): an admin account, the
 * owner/operators, the deployment payer and an account under legal hold are
 * refused with a contact-support message (409); a live subscription is
 * cancelled first. The answer carries only the outcome, never what was deleted.
 * Idempotent: a second call answers `already_erased`.
 */

const body = z.object({ confirm: z.string().max(64) })

/** Strict: one person, a handful of tries an hour. Slow: deleting every stored file can take past a minute. */
const ERASE_CONFIG = { rateLimit: { max: 3, timeWindow: "1 hour" }, slowRoute: true as const }

export interface AccountErasureSelfOptions {
  /** For tests: the erase's reads and writes. */
  readonly deps?: (req: Parameters<typeof liveSelfErasureDeps>[0]) => ErasureDeps
}

export async function accountErasureSelfRoutes(app: FastifyInstance, opts: AccountErasureSelfOptions = {}) {
  const depsFor = opts.deps ?? liveSelfErasureDeps

  app.post("/v1/me/account/erase", { config: ERASE_CONFIG }, async (req, reply) => {
    if (!req.userId || req.authKind !== "jwt") {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Sign in required" } })
    }
    const b = body.safeParse(req.body)
    if (!b.success || b.data.confirm !== SELF_CONFIRM_WORD) {
      return reply.status(400).send({
        error: { code: "confirmation_mismatch", message: SELF_REFUSAL_MESSAGE.confirmation_mismatch },
      })
    }
    try {
      const userId = req.userId.toLowerCase()
      const result = await eraseOwnAccount(depsFor(req), userId, b.data.confirm)
      if (result.status === "refused") {
        const first = result.refusals[0]!
        return reply.status(first.code === "confirmation_mismatch" ? 400 : 409).send({
          error: { code: first.code, message: first.message },
        })
      }
      req.log.warn({ userId, status: result.status }, "self-service account erasure")
      if (result.status === "stopped") {
        return reply.status(503).send({
          error: { code: "erase_stopped", message: "Your account could not be fully deleted right now. Try again in a few minutes; if it keeps failing, contact support." },
        })
      }
      return { data: { status: result.status } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to delete the account")
    }
  })
}
