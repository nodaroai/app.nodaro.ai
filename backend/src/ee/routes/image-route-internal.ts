/**
 * The standalone orchestrator's doors to image route admission
 * (ee/billing/image-route-admission.ts): it loads no plugins, so it asks this
 * container's API, which does. Internal secret only.
 *
 *   POST /v1/image-route/internal/admit — before a node's credits are held:
 *     `{ admitted: { holdCredits } | null, served }`.
 *   POST /v1/image-route/internal/admit-platform — right after they were held
 *     as a default run's: `{ platform: boolean, served }`, plus `wanted: false`
 *     when the route says it never takes the job's priced model
 *     (`platformRouteImageWanted`; the orchestrator then does not ask about
 *     that model for a while); or the route's refusal
 *     (`route_cannot_take_request`, reason `unavailable`, 503) once the job has
 *     been failed and its hold released here, which the orchestrator re-raises.
 *
 * `served` says whether THIS door is served here (the route's own price may
 * be off while the platform's is asked); the orchestrator stops asking a door
 * for a while when it is not. Each admission is given a deadline that ends
 * before the orchestrator stops waiting (`IMAGE_ROUTE_ADMIT_DEADLINE_MS`), so
 * no decision (and no refusal) is made once it went on without one. Any other
 * failure leaves the node on the default path.
 */
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import {
  IMAGE_ROUTE_ADMIT_DEADLINE_MS,
  admitPlatformImageRoute,
  admitRoutedImage,
  imageRouteAdmissionMayAsk,
  platformImageRouteMayAsk,
  platformImageRouteWanted,
} from "../billing/image-route-admission.js"
import { replyIfRouteRefused } from "../../lib/video-route-refusal.js"

const body = z.strictObject({
  jobId: z.string().uuid(),
  priceId: z.string().min(1).max(200),
  /** The workflow node's job type, as the orchestrator dispatches it. */
  jobType: z.string().min(1).max(64).optional(),
})
const platformBody = body.extend({ heldCredits: z.number().int().nonnegative().max(100_000_000) })

export async function imageRouteInternalRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/image-route/internal/admit", async (req, reply) => {
    if (req.authKind !== "internal") return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", message: "jobId and priceId are required" } })
    const deadlineAt = Date.now() + IMAGE_ROUTE_ADMIT_DEADLINE_MS
    const admitted = await admitRoutedImage({ ...parsed.data, deadlineAt })
    return reply.header("Cache-Control", "no-store").send({ admitted, served: imageRouteAdmissionMayAsk() })
  })
  app.post("/v1/image-route/internal/admit-platform", async (req, reply) => {
    if (req.authKind !== "internal") return reply.status(403).send({ error: { code: "forbidden", message: "Internal only" } })
    const parsed = platformBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", message: "jobId, priceId and heldCredits are required" } })
    const deadlineAt = Date.now() + IMAGE_ROUTE_ADMIT_DEADLINE_MS
    const admitted = await admitPlatformImageRoute({ ...parsed.data, deadlineAt })
    // The route's refusal comes back as one: the job already failed and its hold was released here.
    if (replyIfRouteRefused(reply.header("Cache-Control", "no-store"), admitted, "/v1/image-route/internal/admit-platform")) return reply
    const served = platformImageRouteMayAsk()
    const unwanted = served && !platformImageRouteWanted(parsed.data.priceId)
    return reply.header("Cache-Control", "no-store").send({ platform: admitted !== null, served, ...(unwanted ? { wanted: false } : {}) })
  })
}
