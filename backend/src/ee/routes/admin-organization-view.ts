import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { requireAdminInApp } from "../middleware/require-admin-in-app.js"
import { readOrganization, readOrganizations } from "../analytics/orgs.js"

/**
 * An organization for the platform's admins, next to the per-user dashboard
 * (Cloud only):
 *
 * GET /v1/admin/organizations        every organization in one line: seats,
 *   seats in use, what it spent in the last 30 days, credits left
 * GET /v1/admin/organizations/:id    one of them: members, who is active, seats
 *   in use, spend, workspaces and budgets, credits and health
 *
 * Whether an organization may operate stays where it was (the admin
 * organizations page); these routes write nothing. They name people, so they
 * answer an admin signed in to the app only. What an organization's people
 * make is never in them.
 */

const READ_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute" } }
const params = z.object({ id: z.uuid() })

const SIGNED_IN = { preHandler: requireAdminInApp, config: READ_LIMIT }

export async function adminOrganizationViewRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/organizations", SIGNED_IN, async (req, reply) => {
    try {
      return { data: await readOrganizations() }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the organizations")
    }
  })

  app.get("/v1/admin/organizations/:id", SIGNED_IN, async (req, reply) => {
    const parsed = params.safeParse(req.params ?? {})
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", message: "Invalid organization id" } })
    try {
      const view = await readOrganization(parsed.data.id)
      if (!view) return reply.status(404).send({ error: { code: "not_found", message: "Organization not found" } })
      return { data: view }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the organization")
    }
  })
}
