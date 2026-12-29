import { MESH_TEXTURE_MODEL_FIELD, imageModel3dImagesOfRequest, imageModel3dRequestImages, meshTextureRunSettings } from "@nodaro/render-rules"
import type { UnitRoute } from "../kit.js"
import { creditGuard, reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../../lib/request-helpers.js"
import { extractMcpClient } from "../../lib/extract-mcp-client.js"
import { buildJobInputData } from "../../lib/job-input-data.js"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { insertJobIdempotent } from "../../lib/insert-job.js"
import { enqueueUnitJob } from "../../lib/enqueue-route-job.js"
import { SEED3D_TEXTURE_MODEL_KEY } from "../../providers/kie/models.js"
import { descriptor } from "./descriptor.generated.js"
import { quote, textureAMeshBody } from "./quote.js"

// POST /v1/texture-a-mesh: queue a video-queue job (worker.ts) that paints a
// texture onto a 3D model from one to six photos of the same object. The run
// holds, and is charged, the row of its texture size. Its preHandlers are the
// pricing chain quote.ts declares, the one POST /v1/quote runs: a run the
// model would refuse is answered there, before anything is held. The request
// reads no file from a link: it holds the credits, queues the job with the
// model's link as it was given, and answers at once. The job copies an outside
// link onto the deployment's own storage and sends the copy (worker.ts).
// `sessionId` /
// `origin` in the body are read by the job funnel (insertJob). The run has no
// prompt: nothing here is a text a prompt policy would rewrite.
export const route: UnitRoute = async function textureAMeshRoutes(app) {
  const body = textureAMeshBody()
  app.post("/v1/texture-a-mesh", {
    // The prechecks read the body alone; the guard's `beforePricing` step judges a model already on storage (quote.ts).
    preHandler: [...quote.pricing.prechecks, creditGuard(quote.pricing.modelResolver, quote.pricing.opts)],
  }, async (req, reply) => {
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    // The model's link as it was sent, the photos given, each under its own
    // field, and the settings normalized (judged by the precheck). Built from
    // the body's declared fields alone.
    const link = (parsed.data as Record<string, unknown>)[MESH_TEXTURE_MODEL_FIELD] as string
    const run: Record<string, unknown> = { [MESH_TEXTURE_MODEL_FIELD]: link, ...imageModel3dRequestImages(imageModel3dImagesOfRequest(parsed.data)), ...meshTextureRunSettings(parsed.data) }
    // The id the guard checked, from the same resolver (CHECK === DEBIT, and what a quote answers).
    const creditId = quote.pricing.modelResolver(req)
    const mcpClient = extractMcpClient(req.body)

    // The row carries the request's Idempotency-Key (the credit guard keeps it on
    // `req.idempotencyKey`), so a retry with the same key answers the job the
    // first request started.
    let inserted: { row: { id: string }; created: boolean }
    try {
      inserted = await insertJobIdempotent<{ id: string }>(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: buildJobInputData(run, descriptor.type),
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      }, req.idempotencyKey)
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to create job")
    }
    const job = inserted.row
    if (!inserted.created) {
      reply.header("X-Dedup-Hit", "1")
      return reply.code(200).send({ jobId: job.id, deduped: true })
    }
    const reservation = await reserveCreditsForJob(req, reply, job.id, creditId)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    // The BullMQ job name is the node type: the video worker dispatches it to ./worker.ts.
    // `model` names the provider model to the pickup's safety check.
    // A queue that refuses the job fails it, refunds it and frees its key at once (500).
    await enqueueUnitJob(req, reply, descriptor, { jobId: job.id, ...run, model: SEED3D_TEXTURE_MODEL_KEY, usageLogId })
    if (reply.sent) return
    return { jobId: job.id }
  })
}
