/**
 * The Text to Dialogue node's Seed Audio 1.5 lane (`provider: "seed-audio-1-5"`)
 * on `POST /v1/text-to-dialogue`: a whole scene from one prompt — the spoken
 * lines in double quotes, the sound effects and music around them — with up
 * to 6 reference voices OR one scene image. It takes no line-by-line script,
 * so it is not a dialogue model (`DIALOGUE_PROVIDERS`): the route asks
 * {@link isSeedAudioDialogue} first and hands the request here.
 *
 * Held at the 60-second row (the model says no length up front) and charged
 * for the seconds it delivers (workers/handlers/seed-audio.ts).
 */
import type { FastifyReply, FastifyRequest } from "fastify"
import { ROUTE_MEASURE_DEADLINE_MS } from "../lib/pre-charge-probe-bounds.js"
import { z } from "zod"
import {
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_LADDERS,
  SEED_AUDIO_LIMITS,
  SEED_AUDIO_OUTPUT_FORMATS,
  seedAudioCreditId,
} from "@nodaro/shared/models"
import { insertJob } from "../lib/insert-job.js"
import { videoQueue } from "../lib/queue.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { applyPromptPolicies } from "../lib/prompt-policy.js"
import { probeRefusalStatus } from "../providers/video/probe-guard.js"
import {
  checkSeedAudioSceneImage,
  checkSeedAudioVoices,
  seedAudioPromptProblem,
  seedAudioReferenceProblem,
  seedAudioVoiceLockProblem,
} from "../lib/seed-audio-checks.js"
import { voiceNotAvailableBody } from "../lib/voice-policy.js"

const seedAudioDialogueBody = z.object({
  provider: z.literal(SEED_AUDIO_DIALOGUE_ID),
  /** The scene: every spoken line in double quotes, the sounds and music around them. */
  prompt: z.string().min(1).max(SEED_AUDIO_LIMITS.PROMPT_MAX_CHARS),
  /** Up to 6 reference voices (MP3 / WAV, 2-30 s each, 180 s together), named in the prompt in this order. */
  referenceAudioUrls: z.array(safeUrlSchema).max(SEED_AUDIO_LIMITS.VOICE_REFS_MAX).optional(),
  /** One image of the scene; never with reference voices. */
  referenceImageUrl: safeUrlSchema.optional(),
  outputFormat: z.enum(SEED_AUDIO_OUTPUT_FORMATS).optional(),
  userId: z.string().uuid().optional(),
})

/** Whether a Text to Dialogue request (its raw body) asks for Seed Audio 1.5. */
export function isSeedAudioDialogue(body: unknown): boolean {
  return (body as Record<string, unknown> | undefined)?.provider === SEED_AUDIO_DIALOGUE_ID
}

/** The row every Seed Audio dialogue run holds: 60 seconds. */
export const SEED_AUDIO_DIALOGUE_HOLD_ID = seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, SEED_AUDIO_LADDERS[SEED_AUDIO_DIALOGUE_ID].defaultSec)

/**
 * preHandler half: refuses what the model refuses — no quoted line, a prompt
 * over 10,000 characters, voices and an image together, more than 6 voices, a
 * voice outside 2-30 s (or 180 s together), a scene image outside its limits —
 * before anything is held. Any other request passes untouched.
 */
export async function checkSeedAudioDialogue(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!isSeedAudioDialogue(req.body)) return
  const locked = seedAudioVoiceLockProblem()
  if (locked) return void reply.code(400).send(voiceNotAvailableBody(locked))
  const parsed = seedAudioDialogueBody.safeParse(req.body)
  if (!parsed.success) {
    return void reply.code(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  }
  const { prompt, referenceAudioUrls = [], referenceImageUrl } = parsed.data
  const refuse = (status: number, code: string, message: string) => void reply.code(status).send({ error: { code, message } })
  const promptProblem = seedAudioPromptProblem(prompt, true)
  if (promptProblem) return refuse(400, "validation_error", promptProblem)
  const refProblem = seedAudioReferenceProblem(SEED_AUDIO_DIALOGUE_ID, referenceAudioUrls, referenceImageUrl)
  if (refProblem) return refuse(400, "validation_error", refProblem)
  const voices = await checkSeedAudioVoices(SEED_AUDIO_DIALOGUE_ID, referenceAudioUrls, { deadlineAt: Date.now() + ROUTE_MEASURE_DEADLINE_MS })
  if (voices) return refuse(probeRefusalStatus(voices.code), voices.code, voices.message)
  const image = await checkSeedAudioSceneImage(referenceImageUrl)
  if (image) return refuse(400, image.code, image.message)
}

/** Files a Seed Audio dialogue run: its job, its 60-second hold and its queue entry. */
export async function submitSeedAudioDialogue(req: FastifyRequest, reply: FastifyReply) {
  const parsed = seedAudioDialogueBody.safeParse(req.body)
  if (!parsed.success) {
    return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  }
  const userId = req.userId
  if (!userId) {
    return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
  }
  const { referenceAudioUrls, referenceImageUrl, outputFormat } = parsed.data
  // The deployment's prompt policy reads the scene (kind "audio").
  const prompt = applyPromptPolicies({ prompt: parsed.data.prompt, negativePrompt: "", kind: "audio" }).prompt
  const fields = {
    provider: SEED_AUDIO_DIALOGUE_ID,
    prompt,
    ...(referenceAudioUrls?.length ? { referenceAudioUrls } : {}),
    ...(referenceImageUrl ? { referenceImageUrl } : {}),
    ...(outputFormat ? { outputFormat } : {}),
    bucketKey: SEED_AUDIO_DIALOGUE_HOLD_ID,
  }

  const { data: job, error } = await insertJob(req, {
    workflow_id: extractWorkflowId(req.body),
    node_id: extractNodeId(req.body),
    force_private: extractForcePrivate(req.body) || undefined,
    user_id: userId,
    status: "pending",
    input_data: { type: "text-to-dialogue", ...fields, resolvedModel: SEED_AUDIO_DIALOGUE_ID },
  })
  if (error) return sendInternalError(reply, req, error, "Failed to create job")

  const reservation = await reserveCreditsForJob(req, reply, job.id, SEED_AUDIO_DIALOGUE_HOLD_ID)
  if (reply.sent) return

  await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("text-to-dialogue", {
    jobId: job.id,
    ...fields,
    usageLogId: reservation?.usageLogId,
  }))
  if (reply.sent) return
  return { jobId: job.id }
}
