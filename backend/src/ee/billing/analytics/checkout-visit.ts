import type { FastifyRequest } from "fastify"
import { clientCountry } from "../../../lib/client-address.js"
import { deviceCategoryOf, gaVisitMetadata } from "./visit-ids.js"

/**
 * The Stripe metadata of a checkout's visit: the GA ids the browser sent, and
 * the country and device of the request that opened it.
 *
 * A checkout without a client id is still made (a purchase never waits on
 * analytics), but it is logged: its purchase reaches GA4 under a stand-in id,
 * filed as Unassigned, and the log is how a page that opens checkout without
 * the ids is found.
 */

export function checkoutVisitMetadata(
  req: FastifyRequest,
  ids: { readonly gaClientId?: string; readonly gaSessionId?: string },
  where: string,
): Record<string, string> {
  const userAgent = req.headers["user-agent"]
  const metadata = gaVisitMetadata({
    ...ids,
    country: clientCountry(req),
    device: deviceCategoryOf(Array.isArray(userAgent) ? userAgent[0] : userAgent),
  })
  if (!ids.gaClientId) {
    const origin = req.headers.origin
    req.log.warn(
      { where, origin: typeof origin === "string" ? origin : null, hasSessionId: Boolean(ids.gaSessionId) },
      "[analytics] checkout opened without a Google Analytics client id; its purchase will be Unassigned",
    )
  }
  return metadata
}
