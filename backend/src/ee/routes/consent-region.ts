import type { FastifyInstance } from "fastify"
import { clientCountry, clientRegionCode } from "../../lib/client-address.js"
import { consentRegionOf } from "../lib/consent-region.js"

/**
 * GET /v1/consent/region: which privacy choices this visitor is asked for.
 * Public, stores nothing, and never cached between visitors. The place comes
 * from the edge's headers; a caller that states another one changes only what
 * it is asked itself.
 */
export async function consentRegionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/consent/region", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store")
    return consentRegionOf(clientCountry(req), clientRegionCode(req))
  })
}
