import type { FastifyInstance } from "fastify"
import { clientCountry, clientRegionCode } from "../../lib/client-address.js"
import { consentRegionOf, emailDefaultOf, type EmailDefault } from "../lib/consent-region.js"
import { getEmailOptInConfig } from "../lib/email-optin-config.js"

/**
 * GET /v1/consent/region: which privacy choices this visitor is asked for, and
 * whether an "email me" box starts ticked for them (`emailDefault`). Public,
 * stores nothing, and never cached between visitors. The place comes from the
 * edge's headers; a caller that states another one changes only what it is
 * asked itself. The email answer never holds the banner's back: a list that
 * cannot be read answers "off".
 */
export async function consentRegionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/consent/region", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store")
    const country = clientCountry(req)
    const region = clientRegionCode(req)
    let emailDefault: EmailDefault = "off"
    try {
      emailDefault = emailDefaultOf(country, region, (await getEmailOptInConfig()).offCountries)
    } catch {
      // Unticked: never a yes the person did not give.
    }
    return { ...consentRegionOf(country, region), emailDefault }
  })
}
