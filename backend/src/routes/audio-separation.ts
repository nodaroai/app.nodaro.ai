import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { ROUTE_MEASURE_DEADLINE_MS } from "../lib/pre-charge-probe-bounds.js"
import { z } from "zod"
import { AUDIO_SEPARATION_PROVIDERS, SEED_AUDIO_OUTPUT_FORMATS, SEED_AUDIO_SEPARATION_ID } from "@nodaro/shared/models"
import { insertJob } from "../lib/insert-job.js"
import { videoQueue } from "../lib/queue.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { dropClientMeasureFields } from "../lib/request-measure.js"
import { probeRefusalStatus } from "../providers/video/probe-guard.js"
import { measureSeedAudioSeparationInput, seedAudioPromptProblem } from "../lib/seed-audio-checks.js"
import { applyPromptPolicies } from "../lib/prompt-policy.js"
import { resolvedModelOfJob } from "../lib/job-resolved-model.js"
import { rawBodyRecord } from "../lib/run-model.js"

const audioSeparationBody = z.object({
  audioUrl: safeUrlSchema,
  // Omitted: Demucs, as before Seed Audio 1.5 joined the node.
  provider: z.enum(AUDIO_SEPARATION_PROVIDERS).optional(),
  // Demucs only.
  mode: z.enum(["vocal_instrumental", "stems"]).optional().default("vocal_instrumental"),
  quality: z.enum(["auto", "fast", "best"]).optional().default("auto"),
  // Seed Audio 1.5 only: the tracks wanted (omitted: dialogue, sound effects and music) and the file.
  prompt: z.string().max(10_000).optional(),
  outputFormat: z.enum(SEED_AUDIO_OUTPUT_FORMATS).optional(),
  userId: z.string().uuid().optional(),
})

/**
 * Composite credit id from the raw `mode`+`quality` (read before Zod strips
 * them). Mirrors `pickModel`: full-stems (auto/best) routes to htdemucs_6s
 * (6-stem, materially more GPU compute than the base 2/4-stem htdemucs), so it
 * must price above the base tier rather than charging the same as a 2-stem run.
 */
function audioSeparationCreditId(quality: unknown, mode: unknown): string {
  if (mode === "stems" && quality !== "fast") return "audio-separation:stems" // htdemucs_6s
  if (quality === "best") return "audio-separation:best" // htdemucs_ft (vocal/instrumental)
  return "audio-separation"
}

function isSeedAudio(body: unknown): boolean {
  return (body as Record<string, unknown> | undefined)?.provider === SEED_AUDIO_SEPARATION_ID
}

/** Body fields a client may send named like the measure: dropped, never read. */
const CLIENT_MEASURE_FIELDS: readonly string[] = ["__probedDuration", "__probedCreditId"]

/**
 * Seed Audio 1.5 is priced by the seconds of the tracks it returns, so its
 * input is measured before the hold (MP3 / WAV, 2–360 s) and held at three
 * tracks of it (`measureSeedAudioSeparationInput`); the worker charges the
 * tracks it delivers. A Demucs run is not measured.
 */
async function measureSeedAudioPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  dropClientMeasureFields(req.body, CLIENT_MEASURE_FIELDS)
  if (!isSeedAudio(req.body)) return
  const body = req.body as Record<string, unknown>
  if (!safeUrlSchema.safeParse(body.audioUrl).success) return
  const promptProblem = seedAudioPromptProblem(body.prompt, false)
  if (promptProblem) return void reply.code(400).send({ error: { code: "validation_error", message: promptProblem } })
  const measured = await measureSeedAudioSeparationInput(body.audioUrl as string, { deadlineAt: Date.now() + ROUTE_MEASURE_DEADLINE_MS })
  if (!measured.ok) return void reply.code(probeRefusalStatus(measured.code)).send({ error: { code: measured.code, message: measured.message } })
  req.probedDuration = measured.durationSec
  req.probedCreditId = measured.creditId
}

function creditIdOf(req: FastifyRequest): string {
  const body = req.body as Record<string, unknown> | undefined
  if (isSeedAudio(body)) return req.probedCreditId ?? SEED_AUDIO_SEPARATION_ID
  return audioSeparationCreditId(body?.quality, body?.mode)
}

export async function audioSeparationRoutes(app: FastifyInstance) {
  app.post("/v1/audio-separation", { config: { slowRoute: true },
    // Demucs (the catalog's `audio-separation`), or Seed Audio 1.5 when the body names it.
    preHandler: [measureSeedAudioPreHandler, creditGuard((req) => creditIdOf(req), {
      runModel: (req) => resolvedModelOfJob("audio-separation", rawBodyRecord(req)),
    })],
  }, async (req, reply) => {
    const parsed = audioSeparationBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { audioUrl, mode, quality, provider, outputFormat } = parsed.data
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // Seed Audio's prompt describes the tracks to split out: the deployment's prompt policy reads it (kind "audio").
    const seed = provider === SEED_AUDIO_SEPARATION_ID
    const prompt = seed && parsed.data.prompt
      ? applyPromptPolicies({ prompt: parsed.data.prompt, negativePrompt: "", kind: "audio" }).prompt
      : undefined
    const creditId = creditIdOf(req)

    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: {
          ...buildJobInputData({ ...parsed.data, ...(prompt !== undefined ? { prompt } : {}) }, "audio-separation"),
          ...(seed ? { bucketKey: creditId, duration_seconds: req.probedDuration } : {}),
          resolvedModel: resolvedModelOfJob("audio-separation", parsed.data),
        },
      })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    const reservation = await reserveCreditsForJob(req, reply, job.id, creditId)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("audio-separation", {
      jobId: job.id,
      audioUrl,
      mode,
      quality,
      ...(seed ? { provider, bucketKey: creditId, durationSec: req.probedDuration } : {}),
      ...(prompt !== undefined ? { prompt } : {}),
      ...(seed && outputFormat ? { outputFormat } : {}),
      usageLogId,
    }))
    if (reply.sent) return

    return { jobId: job.id }
  })
}
