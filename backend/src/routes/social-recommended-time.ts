import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../lib/http-errors.js"
import { sendNotFound } from "../lib/scoped-delete.js"
import { VALID_ACTIONS } from "../services/social/actions.js"
import { COUNTRY_TIME_ZONES } from "../services/social/recommended-time/countries.js"
import { countrySchema, recommendFor } from "../services/social/recommended-time/post-timing.js"
import { SLOT_TABLE_VERSION } from "../services/social/recommended-time/slots.js"
import { loadOwnConnections } from "../services/social/schedule-post.js"

const accountParams = z.object({ id: z.string().uuid() })
const askSchema = z.object({
  country: countrySchema,
  action: z.enum(VALID_ACTIONS),
  /** A saved post being changed. */
  postId: z.string().uuid().optional(),
})

export async function socialRecommendedTimeRoutes(app: FastifyInstance) {
  // GET /v1/social/audience-countries — every country, and state of a country with several clocks, a time can be recommended for
  app.get("/v1/social/audience-countries", async (req, reply) => {
    if (!req.userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    return { countries: Object.entries(COUNTRY_TIME_ZONES).map(([code, timeZone]) => ({ code, timeZone })) }
  })

  // GET /v1/social/connections/:id/recommended-time?country=&action=&postId= — nothing is saved
  app.get("/v1/social/connections/:id/recommended-time", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    const params = accountParams.safeParse(req.params)
    const asked = askSchema.safeParse(req.query)
    if (!params.success || !asked.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: (params.error ?? asked.error)!.message } })
    }
    const { id } = params.data
    try {
      const platform = (await loadOwnConnections(userId, [id])).get(id)
      if (!platform) return sendNotFound(reply, "Connection not found")
      const found = await recommendFor({ userId, connectionId: id, platform, ...asked.data })
      return {
        recommendation: found && {
          scheduledAt: found.at.toISOString(),
          timeZone: found.timeZone,
          withinHorizon: found.withinHorizon,
          days: found.days.map((at) => at.toISOString()),
          tableVersion: SLOT_TABLE_VERSION,
        },
      }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to recommend a time")
    }
  })
}
