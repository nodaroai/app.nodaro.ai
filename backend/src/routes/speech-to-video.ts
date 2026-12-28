import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { PROMPT_HARD_CEILING } from "@nodaro/shared/models"
import { speechToVideoRun } from "@nodaro/shared/credits"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { applyPromptPolicies } from "../lib/prompt-policy.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"

const speechToVideoBody = z.object({
  imageUrl: safeUrlSchema,
  audioUrl: safeUrlSchema,
  prompt: z.string().min(1).max(PROMPT_HARD_CEILING),
  userPrompt: z.string().max(8000).optional(),
  resolution: z.enum(["480p", "580p", "720p"]).optional().default("480p"),
  negativePrompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  seed: z.number().int().optional(),
  numFrames: z.number().int().min(16).max(81).optional(),
  fps: z.number().int().min(8).max(24).optional(),
  inferenceSteps: z.number().int().min(1).max(50).optional(),
  guidanceScale: z.number().min(0).max(20).optional(),
  shift: z.number().min(0).max(20).optional(),
  userId: z.string().uuid().optional(),
})

export async function speechToVideoRoutes(app: FastifyInstance) {
  app.post("/v1/speech-to-video", {
    preHandler: creditGuard((req) => {
      const body = req.body as Record<string, unknown> | undefined
      return speechToVideoRun({ resolution: body?.resolution, numFrames: body?.numFrames, fps: body?.fps }).creditId
    }),
  }, async (req, reply) => {
    const parsed = speechToVideoBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    // B4c note: no voice-lock enforcement point here, by design — speech-to-video
    // animates an image to a PROVIDED audioUrl and selects no voice at all, so
    // there is no voice id to judge. Speech this platform generates was judged
    // where it was made (text-to-speech, dialogue, the voice changer, voiced
    // video); voice-creation nodes are gated by nodes.deny.
    const { imageUrl, audioUrl, prompt, resolution, negativePrompt, seed, numFrames, fps, inferenceSteps, guidanceScale, shift } = parsed.data
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // B4b: deployment prompt policy at this route's assembly point. Mirrored
    // into parsed.data so input_data persists the policed text. No policy
    // registered = identity.
    const policed = applyPromptPolicies({ prompt, negativePrompt: negativePrompt ?? "", kind: "video" })
    const finalPrompt = policed.prompt
    const finalNegativePrompt = policed.negativePrompt || undefined
    parsed.data.prompt = finalPrompt
    parsed.data.negativePrompt = finalNegativePrompt

    const mcpClient = extractMcpClient(req.body)

    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: buildJobInputData(parsed.data, "speech-to-video"),
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    // The clip the run renders, as the guard priced it (`speechToVideoRun`, which the run sends from too).
    const modelId = speechToVideoRun({ resolution, numFrames, fps }).creditId

    const reservation = await reserveCreditsForJob(req, reply, job.id, modelId)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("speech-to-video", {
      jobId: job.id,
      imageUrl, audioUrl, prompt: finalPrompt, resolution,
      negativePrompt: finalNegativePrompt, seed, numFrames, fps, inferenceSteps, guidanceScale, shift,
      usageLogId,
    }))
    if (reply.sent) return

    return { jobId: job.id }
  })
}
