/**
 * POST /v1/video-route/internal/admit — the door the STANDALONE orchestrator
 * uses to admit a routable video job (ee/billing/video-route-admission.ts):
 * it loads no plugin, so this process (which loaded it) decides the job's
 * route, stores it on the job and answers the hold. Internal only (the
 * internal secret's caller). Answers `{ admitted: { stamp, holdCredits } | null }`,
 * or the refusal `route_cannot_take_request` with its reason
 * (lib/video-route-refusal.ts), which the caller re-raises as the same error.
 * `/admit-platform` is the same door for the platform-priced route, asked
 * after the hold; it answers `{ platform: boolean, served: boolean }` (`served`:
 * whether this process has a platform route at all; the orchestrator stops
 * asking for a while when it has none), or the route's refusal
 * (`route_cannot_take_request`, reason `unavailable`, 503) once the job has
 * been failed and its hold released here. It decides within a deadline
 * shorter than its caller's wait; past it, nothing is decided or written.
 */
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { routedRunPricing } from "../billing/video-route-planned.js"
import { admitRoutedVideo } from "../billing/video-route-admission.js"
import { PLATFORM_ADMISSION_SERVER_DEADLINE_MS, admitPlatformRoute, platformRouteServed } from "../billing/video-route-platform.js"
import { PriceNotConfiguredError } from "../billing/credits.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { replyIfRouteRefused } from "../../lib/video-route-refusal.js"

const body = z.strictObject({ jobId: z.string().uuid(), priceId: z.string().min(1).max(200) })
const platformBody = body.extend({
  heldCredits: z.number().int().nonnegative().max(100_000_000),
  addonCredits: z.number().int().nonnegative().max(100_000_000).optional(),
})

export async function videoRouteInternalRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/video-route/internal/plan", async (req, reply) => {
    if (req.authKind !== "internal") return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    const parsed = z.strictObject({
      service: z.enum(["generate-video-pro", "edit-video-pro"]), provider: z.string().max(64), resolution: z.string().max(16),
      segmentDurations: z.array(z.number().positive()).max(1000), tailSec: z.number().nonnegative(),
      segmentReferenceSec: z.array(z.array(z.number().positive()).max(10)).max(1000).optional(),
      generateAudio: z.boolean().optional(), feeBase: z.number().nonnegative(), feeId: z.enum(["generate-video-pro", "edit-video-pro"]),
      anchors: z.object({ reserveBase: z.number().nonnegative(), count: z.number().int().nonnegative() }).optional(),
    }).safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", message: "Invalid segment plan" } })
    try {
      return reply.header("Cache-Control", "no-store").send({ pricing: (await routedRunPricing(parsed.data)) ?? null })
    } catch (err) {
      if (replyIfRouteRefused(reply, err, "/v1/video-route/internal/plan")) return reply
      if (err instanceof PriceNotConfiguredError) return reply.status(503).send({ error: { code: "price_not_configured", message: "No price for the segment plan" } })
      return sendInternalError(reply, req, err, "Failed to quote the segment plan")
    }
  })
  // The standalone orchestrator's door to the platform-priced route (video-route-platform.ts):
  // asked right after it held a node's job as a default run. A route's refusal comes back as one.
  app.post("/v1/video-route/internal/admit-platform", async (req, reply) => {
    if (req.authKind !== "internal") return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    const parsed = platformBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", message: "jobId, priceId and heldCredits are required" } })
    // Decided within a deadline inside the caller's wait: a late decision is never written behind a run already queued.
    const admitted = await admitPlatformRoute({ ...parsed.data, deadlineAt: Date.now() + PLATFORM_ADMISSION_SERVER_DEADLINE_MS })
    if (replyIfRouteRefused(reply.header("Cache-Control", "no-store"), admitted, "/v1/video-route/internal/admit-platform")) return reply
    return reply.header("Cache-Control", "no-store").send({ platform: admitted !== null, served: platformRouteServed() })
  })
  app.post("/v1/video-route/internal/admit", async (req, reply) => {
    if (req.authKind !== "internal") return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", message: "jobId and priceId are required" } })
    try {
      return reply.header("Cache-Control", "no-store").send({ admitted: await admitRoutedVideo(parsed.data) })
    } catch (err) {
      if (replyIfRouteRefused(reply, err, "/v1/video-route/internal/admit")) return reply
      if (err instanceof PriceNotConfiguredError) {
        return reply.status(503).send({ error: { code: "price_not_configured", message: "The route gave no price for this run", identifier: err.modelIdentifier } })
      }
      return sendInternalError(reply, req, err, "Failed to admit the video job")
    }
  })
}
