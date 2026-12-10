/**
 * The Dubbing node's Seed Audio 1.5 lane (`provider: "seed-audio-1-5-dubbing"`)
 * on `POST /v1/dubbing`: a 4-360 s video whose speech is Chinese or English,
 * dubbed into one of 30 languages, the dubbed speech laid over the video in
 * place of its sound. Priced per second of the video: measured before the
 * hold and charged at that row (`@nodaro/shared` seed-audio.ts).
 *
 * The ElevenLabs lane (`routes/dubbing.ts`) keeps its own body, measure and
 * price; the route's preHandlers and its one credit guard ask {@link isSeedAudioDubbing}
 * and hand a Seed Audio request here.
 */
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_DUBBING_LANGUAGE_CODES,
  SEED_AUDIO_OUTPUT_FORMATS,
  seedAudioQuoteCreditId,
  type SeedAudioDubbingLanguage,
} from "@nodaro/shared/models"
import { insertJob } from "../lib/insert-job.js"
import { videoQueue } from "../lib/queue.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { probeRefusalStatus } from "../providers/video/probe-guard.js"
import { ROUTE_MEASURE_DEADLINE_MS } from "../lib/pre-charge-probe-bounds.js"
import { measureSeedAudioVideo, seedAudioVoiceLockProblem } from "../lib/seed-audio-checks.js"
import { voiceNotAvailableBody } from "../lib/voice-policy.js"
import { baseCreditCostFor } from "../lib/credit-base-cost.js"

const seedAudioDubbingBody = z.object({
  provider: z.literal(SEED_AUDIO_DUBBING_ID),
  /** The video to dub (MP4 / MOV, 4-360 s); Seed Audio takes no audio-only source and no page link. */
  videoUrl: safeUrlSchema,
  targetLanguage: z.enum(SEED_AUDIO_DUBBING_LANGUAGE_CODES as [SeedAudioDubbingLanguage, ...SeedAudioDubbingLanguage[]]),
  outputFormat: z.enum(SEED_AUDIO_OUTPUT_FORMATS).optional(),
  userId: z.string().uuid().optional(),
})

/** Whether a dubbing request (its raw body) asks for Seed Audio 1.5. */
export function isSeedAudioDubbing(body: unknown): boolean {
  return (body as Record<string, unknown> | undefined)?.provider === SEED_AUDIO_DUBBING_ID
}

/** The row a Seed Audio dub holds: the measured video's, else the 360-second row (the most a run is charged). */
export function seedAudioDubbingCreditId(req: FastifyRequest): string {
  return req.probedCreditId ?? seedAudioQuoteCreditId(SEED_AUDIO_DUBBING_ID, undefined)
}

/** BASE credits for the guard's check: the held row's. */
export async function seedAudioDubbingBaseCredits(req: FastifyRequest): Promise<number> {
  return baseCreditCostFor(seedAudioDubbingCreditId(req))
}

/**
 * preHandler half: refuses a dub under a voice lock (the dubbed speech is in
 * voices the platform cannot judge, as on the ElevenLabs lane), then what the
 * model refuses — a missing video, a language it does not dub into, a video
 * outside 4-360 s — and keeps the measured length and its row on the
 * server-side request.
 */
export async function measureSeedAudioDubbing(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const locked = seedAudioVoiceLockProblem()
  if (locked) return void reply.code(400).send(voiceNotAvailableBody(locked))
  const parsed = seedAudioDubbingBody.safeParse(req.body)
  if (!parsed.success) {
    return void reply.code(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  }
  const measured = await measureSeedAudioVideo(SEED_AUDIO_DUBBING_ID, parsed.data.videoUrl, {
    deadlineAt: Date.now() + ROUTE_MEASURE_DEADLINE_MS,
  })
  if (!measured.ok) {
    return void reply.code(probeRefusalStatus(measured.code)).send({ error: { code: measured.code, message: measured.message } })
  }
  req.probedDuration = measured.durationSec
  req.probedCreditId = measured.creditId
}

/** Files a Seed Audio dub: its job, its reservation at the measured row, and its queue entry. */
export async function submitSeedAudioDubbing(req: FastifyRequest, reply: FastifyReply) {
  const parsed = seedAudioDubbingBody.safeParse(req.body)
  if (!parsed.success) {
    return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  }
  const userId = req.userId
  if (!userId) {
    return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
  }
  const { videoUrl, targetLanguage, outputFormat } = parsed.data
  const creditId = seedAudioDubbingCreditId(req)
  const mcpClient = extractMcpClient(req.body)
  const fields = {
    provider: SEED_AUDIO_DUBBING_ID,
    videoUrl,
    targetLanguage,
    ...(outputFormat ? { outputFormat } : {}),
    bucketKey: creditId,
    ...(typeof req.probedDuration === "number" ? { durationSec: req.probedDuration } : {}),
  }

  const { data: job, error } = await insertJob(req, {
    workflow_id: extractWorkflowId(req.body),
    node_id: extractNodeId(req.body),
    force_private: extractForcePrivate(req.body) || undefined,
    user_id: userId,
    status: "pending",
    input_data: { type: "dubbing", ...fields, resolvedModel: SEED_AUDIO_DUBBING_ID },
    ...(mcpClient ? { mcp_client: mcpClient } : {}),
  })
  if (error) return sendInternalError(reply, req, error, "Failed to create job")

  const reservation = await reserveCreditsForJob(req, reply, job.id, creditId)
  if (reply.sent) return

  await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("dubbing", {
    jobId: job.id,
    ...fields,
    usageLogId: reservation?.usageLogId,
  }))
  if (reply.sent) return
  return { jobId: job.id }
}
