import type { UnitRoute } from "../kit.js"
import { creditGuard, reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { rateLimiter } from "../../middleware/rate-limit.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../../lib/request-helpers.js"
import { extractMcpClient } from "../../lib/extract-mcp-client.js"
import { buildJobInputData } from "../../lib/job-input-data.js"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { insertJobIdempotent } from "../../lib/insert-job.js"
import { enqueueUnitJob } from "../../lib/enqueue-route-job.js"
import { descriptor } from "./descriptor.generated.js"
import { mergeLayersBody, mergeLayersRun, quote } from "./quote.js"

// POST /v1/merge-layers: queue a video-queue job (worker.ts) that draws the
// layers back on the base, locally. Flat-priced: every run reserves the row of
// the unit's type. Its preHandlers are the pricing chain quote.ts declares, the
// one POST /v1/quote runs, and nothing else: a quote refuses exactly what a
// run refuses before its guard. The burst limit is the run's own (a quote
// starts nothing), so it is asked in the handler, before the job row and any
// hold (local compute at a flat price: it keeps one caller from parking the
// shared render slots behind a queue of large merges, as Image Overlay's does).
// `sessionId` / `origin` in the body are read by the job funnel (insertJobIdempotent).
export const route: UnitRoute = async function mergeLayersRoutes(app) {
  const body = mergeLayersBody()
  const burstLimit = rateLimiter({ windowMs: 60_000, max: 30, keyPrefix: descriptor.type })
  app.post("/v1/merge-layers", {
    preHandler: [...quote.pricing.prechecks, creditGuard(quote.pricing.modelResolver, quote.pricing.opts)],
  }, async (req, reply) => {
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    await burstLimit(req, reply)
    if (reply.sent) return
    // The layers the run draws, bottom to top (the precheck already refused a request that has none).
    const result = mergeLayersRun(parsed.data)
    if ("message" in result) return reply.status(400).send({ error: { code: "validation_error", message: result.message } })
    const run = result.run
    // The id the guard checked, from the same resolver (CHECK === DEBIT, and what a quote answers).
    const creditId = quote.pricing.modelResolver(req)
    const mcpClient = extractMcpClient(req.body)

    // The row carries the request's Idempotency-Key (the credit guard keeps it on
    // `req.idempotencyKey`), so a retry with the same key answers the job the
    // first request started and holds nothing new: found by the guard at any
    // age, before any credit check, or losing the insert race here.
    let inserted: { row: { id: string }; created: boolean }
    try {
      inserted = await insertJobIdempotent<{ id: string }>(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: buildJobInputData({ ...run }, descriptor.type),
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
    // A queue that refuses the job fails it, refunds it and frees its key at once (500).
    await enqueueUnitJob(req, reply, descriptor, { jobId: job.id, ...run, usageLogId })
    if (reply.sent) return
    return { jobId: job.id }
  })
}
