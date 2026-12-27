import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { rejectProgrammaticAuth } from "../lib/api-auth-mode.js"
import { requestBillingContext } from "../lib/billing-context.js"
import { sendInternalError } from "../lib/http-errors.js"
import { sendNotFound } from "../lib/scoped-delete.js"
import { supabase } from "../lib/supabase.js"
import { markReconnectNeeded, usableAccessToken, type TokenBearingConnection } from "../services/social/connection-token.js"
import { getProvider } from "../services/social/providers/registry.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../services/social/providers/types.js"
import { tiktokPlanProblem } from "../services/social/tiktok-plan.js"

const paramsSchema = z.object({ id: z.string().uuid() })

export async function socialCreatorInfoRoutes(app: FastifyInstance) {
  // GET /v1/social/connections/:id/creator-info — what this account may post
  // right now (TikTok): its name, who can see a post, what it switched off.
  app.get("/v1/social/connections/:id/creator-info", async (req, reply) => {
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized" } })
    if (
      rejectProgrammaticAuth(req, reply, "Social account management is not available to OAuth apps.", {
        allowPersonalToken: true,
      })
    ) return

    const params = paramsSchema.safeParse(req.params)
    if (!params.success) return sendNotFound(reply, "Connection not found")

    const { data, error } = await supabase
      .from("social_connections")
      .select("*")
      .eq("user_id", userId)
      .eq("id", params.data.id)
      .maybeSingle()
    if (error) return sendInternalError(reply, req, error, "Failed to read the connection")
    if (!data) return sendNotFound(reply, "Connection not found")

    const connection = data as TokenBearingConnection
    const provider = getProvider(connection.platform)
    if (!provider?.creatorInfo) {
      return reply.status(400).send({
        error: { code: "not_supported", message: "This network has no posting limits to read." },
      })
    }

    try {
      const planProblem = connection.platform === "tiktok"
        // A read is not stamped with its payer, so it is resolved here: a
        // member of a paying workspace is not judged by the personal plan.
        ? await tiktokPlanProblem({
            userId,
            billingContext: await requestBillingContext({
              userId, workspaceId: req.workspaceId, isAppRun: false, internal: req.authKind === "internal",
            }),
          })
        : null
      if (planProblem) throw new BadBodyError(planProblem)
      const accessToken = await usableAccessToken(connection, provider)
      return { creatorInfo: await provider.creatorInfo(accessToken) }
    } catch (err) {
      if (err instanceof RefreshTokenError) {
        await markReconnectNeeded(connection.id, true)
        return reply.status(400).send({ error: { code: "reconnect_needed", message: err.message } })
      }
      if (err instanceof BadBodyError) {
        return reply.status(400).send({ error: { code: "cannot_post", message: err.message } })
      }
      if (err instanceof NotPublishedError) {
        return reply.status(503).send({ error: { code: "network_busy", message: err.message } })
      }
      return sendInternalError(reply, req, err, "Failed to read the account's posting limits")
    }
  })
}
