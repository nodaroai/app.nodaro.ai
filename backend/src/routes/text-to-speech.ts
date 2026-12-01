import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { clientOriginSchema } from "../lib/client-origin-schema.js"
import { supabase } from "../lib/supabase.js"
import { insertJob } from "../lib/insert-job.js"
import { videoQueue } from "../lib/queue.js"
import { laneParentPayload } from "../lib/concurrency-lanes/lane-parent.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { TTS_OUTPUT_FORMATS, TTS_PROVIDERS, getMaxTtsChars } from "@nodaro/shared/models"
import { ttsAcceptsVoice, ttsAngleTags, ttsDirectionFor, ttsDirectionProblem, ttsNamedVoices, ttsReplicaProblem, replicaConsentProblem, ttsSupportsStitching } from "@nodaro/shared/model-catalog"
import { resolveOmittedTtsProvider, ttsModelOf } from "../lib/omitted-tts-provider.js"
import { speechLengthPricingEnabled } from "../lib/config.js"
import { speechBaseCredits } from "../lib/speech-credits.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { judgeVoice, voiceNotAvailableBody } from "../lib/voice-gender.js"
import { judgeNamedVoiceModel } from "../lib/voice-lock.js"
import { readReplica, ReplicaRecordingError, withoutReplicaLinks } from "../lib/voice-replica.js"
import { TTS_VOICE_SETTING_RANGES, type TtsVoiceSettingKey } from "../providers/elevenlabs/voice-settings.js"
import { TTS_NEIGHBOUR_TEXT_MAX_CHARS } from "../providers/elevenlabs/neighbour-text.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"

/**
 * A voice setting, validated with the range the provider funnel clamps into (one source of truth, so the route and
 * the funnel cannot disagree). The route still rejects what the funnel would clamp or ignore: a REST caller gets a
 * 400, not a silently changed request.
 */
const voiceSetting = (key: TtsVoiceSettingKey) =>
  z.number().min(TTS_VOICE_SETTING_RANGES[key].min).max(TTS_VOICE_SETTING_RANGES[key].max).optional()

// An omitted `provider` resolves through `resolveOmittedTtsProvider` (lib/omitted-tts-provider.ts):
// the default speech model up to its own cap, turbo above it. A legacy integration that always omits
// `provider` and sends long text keeps its lossless behaviour (turbo, cap 40,000) instead of being
// truncated by the default model's clamp below. The workflow engine, the narration pipeline and the
// worker read the same function, so every lane picks the same model for the same text.

/**
 * The model a request runs as: the legacy `elevenlabs` id maps to turbo, an omitted provider resolves length-aware
 * to the default speech model. The schema's neighbour-text check and the handler both read this one function, so
 * they cannot disagree about which model's sheet applies.
 */
const resolveRequestProvider = ttsModelOf

export const textToSpeechBody = z.object({
  /** The client app that sent this request (`GET /v1/jobs?origin=` filters on it). */
  origin: clientOriginSchema.optional(),
  // Generous ceiling (eleven_turbo_v2.5 accepts 40000); the per-model cap is
  // clamped in the handler and the editor warns first (warn-don't-block).
  text: z.string().min(1).max(40000),
  userPrompt: z.string().max(8000).optional(),
  voice: z.string().optional(),
  provider: z.enum(TTS_PROVIDERS).optional(),
  userId: z.string().uuid().optional(),
  voiceType: z.enum(["premade", "custom", "library"]).optional().default("premade"),
  stability: voiceSetting("stability"),
  similarityBoost: voiceSetting("similarityBoost"),
  style: voiceSetting("style"),
  speed: voiceSetting("speed"),
  languageCode: z.string().optional(),
  // Ask for per-word timings (`output_data.transcript`). Every speech model returns them
  // (measured 2026-10-06), through the model's sheet (`timestamps`); without the flag the
  // request is exactly the plain one. No price change.
  withTimestamps: z.boolean().optional(),
  // The file to deliver (`TTS_OUTPUT_FORMATS`): omitted ⇒ the MP3 every request delivered before
  // the field existed, so the payload and the vendor request stay byte-identical without it.
  outputFormat: z.enum(TTS_OUTPUT_FORMATS).optional(),
  // A one-off clone of a speaker's voice (Gemini 3.8 Flash, decided 2026-11-13): two https links to WAV
  // recordings — a reference and a consent recording — in place of `voice`. Judged in the refinement (the
  // model must clone) and again before any hold (the recordings themselves, `lib/voice-replica.ts`).
  // `consent: true` is the caller's confirmation of the editor checkbox's sentence (REPLICA_CONSENT_ATTESTATION).
  replica: z.object({ sourceAudioUrl: z.string().max(2048), consentAudioUrl: z.string().max(2048), consent: z.boolean().optional() }).optional(),
  // What is spoken just before / after this clip in the finished piece — context a stitching
  // model (v4) uses for one continuous intonation across clips; the funnel sends it only to a
  // model whose sheet takes it. Checked in the refinement below, because whether a value can
  // matter depends on the model the request runs as.
  previousText: z.unknown().optional(),
  nextText: z.unknown().optional(),
  // Style direction, for a model whose sheet takes it (Gemini): `styleDirection` is free text on
  // 3.8 and one of the model's styles on 3.1 / 2.5; `pace`, `accent`, `audioProfile` on 3.1 / 2.5.
  // Judged in the refinement below against the model the request runs as; a field the model does
  // not take is never sent (as the neighbour text on a model that does not stitch). Never spoken,
  // never billed (decided 2026-11-12).
  styleDirection: z.unknown().optional(),
  pace: z.unknown().optional(),
  accent: z.unknown().optional(),
  audioProfile: z.unknown().optional(),
})
  // The route REJECTS an unusable value (a REST caller gets a 400, not a silently shortened
  // request) — but ONLY for a model whose sheet stitches: on any other model the fields are
  // never sent, so they cannot fail the request (it behaved that way before the fields existed:
  // an unknown key was stripped). The cap is measured on the TRIMMED text, as the funnel does.
  // The orchestrator path, which skips this Zod, is trimmed at the exit (neighbour-text.ts).
  .superRefine((body, ctx) => {
    const runsAs = resolveRequestProvider(body.provider, body.text)
    // A model with named voices speaks only those (Gemini): any other voice — an ElevenLabs id, a
    // clone, a voice of the other Gemini generation — is refused here, before any hold, with the list.
    const named = ttsNamedVoices(runsAs)
    if (named && body.voice !== undefined && body.voice !== "" && !ttsAcceptsVoice(runsAs, body.voice)) {
      ctx.addIssue({
        code: "custom",
        path: ["voice"],
        message: `${body.voice} is not a voice of ${runsAs}. Its voices: ${named.map((v) => v.id).join(", ")}`,
      })
    }
    const direction = ttsDirectionProblem(runsAs, body)
    if (direction) ctx.addIssue({ code: "custom", path: [direction.field], message: direction.message })
    // A one-off clone on a model that does not clone is refused, never dropped (someone else's voice would speak).
    const replica = ttsReplicaProblem(runsAs, body.replica) ?? replicaConsentProblem(body.replica)
    if (replica) ctx.addIssue({ code: "custom", path: ["replica"], message: replica })
    if (!ttsSupportsStitching(runsAs)) return
    for (const key of ["previousText", "nextText"] as const) {
      const value = body[key]
      if (value === undefined) continue
      if (typeof value !== "string") {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} must be a string` })
      } else if (value.trim().length > TTS_NEIGHBOUR_TEXT_MAX_CHARS) {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} must be at most ${TTS_NEIGHBOUR_TEXT_MAX_CHARS} characters` })
      }
    }
  })
  // Past validation a value is a string or absent — what the queue payload and the job row carry.
  .transform((body) => ({
    ...body,
    previousText: typeof body.previousText === "string" ? body.previousText : undefined,
    nextText: typeof body.nextText === "string" ? body.nextText : undefined,
    styleDirection: typeof body.styleDirection === "string" ? body.styleDirection : undefined,
    pace: typeof body.pace === "string" ? body.pace : undefined,
    accent: typeof body.accent === "string" ? body.accent : undefined,
    audioProfile: typeof body.audioProfile === "string" ? body.audioProfile : undefined,
  }))

/**
 * The model the credit guard bills a RAW (pre-Zod) body as — and, while
 * length pricing is on, prices it on. An omitted provider runs on the default
 * speech model up to its own cap and on turbo above it (one shared function,
 * also read by the handler, the workflow engine and the worker), so a long
 * request is never priced for one model then truncated by that model's clamp;
 * the legacy "elevenlabs" alias intentionally stays on turbo. Exported for the
 * route tests and for the seam-parity test.
 */
export function resolveTextToSpeechGuardProvider(body: Record<string, unknown> | undefined): string {
  const provider = (body?.provider as string) ?? resolveOmittedTtsProvider((body?.text as string) ?? "")
  // Map legacy "elevenlabs" to "elevenlabs-turbo" for credit lookup
  return provider === "elevenlabs" ? "elevenlabs-turbo" : provider
}

export async function textToSpeechRoutes(app: FastifyInstance) {
  app.post("/v1/text-to-speech", {
    preHandler: creditGuard(
      (req) => resolveTextToSpeechGuardProvider(req.body as Record<string, unknown>),
      // `denyResolvedModel`: the id priced above is the model that runs, so the
      // surface deny reads it too.
      // Length-based pricing (decided 2026-10-06), attached only while the flag
      // is on so the flag-off guard is the one that runs today, byte for byte.
      // BASE credits of the text as it will be SENT — the handler's clamp (below)
      // and the worker's tag strip are both folded into the count, so the guard
      // never reserves for 40,000 characters of a 5,000-character run. The guard
      // marks it up once and carries it to reserveCreditsForJob.
      speechLengthPricingEnabled()
        ? {
            denyResolvedModel: true,
            computeCredits: (body) => {
              const b = body as Record<string, unknown> | undefined
              return speechBaseCredits(resolveTextToSpeechGuardProvider(b), b?.text)
            },
          }
        : { denyResolvedModel: true },
    ),
  }, async (req, reply) => {
    const parsed = textToSpeechBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // B4c: under a voice lock, refuse a voice whose gender the platform cannot
    // vouch for as allowed — judged by the voice's id alone, never by the
    // request's own voiceType: a premade voice (by name or id), the caller's own
    // clone, a library voice this deployment listed (lib/voice-gender.ts). A
    // voice of unknown gender is refused too. No lock: no lookup at all, and
    // the request is byte-identical to before.
    const voiceVerdict = await judgeVoice(parsed.data.voice, { userId })
    if (!voiceVerdict.allowed) {
      return reply.status(400).send(voiceNotAvailableBody())
    }

    // Map legacy "elevenlabs" to "elevenlabs-turbo" for credit check; an omitted
    // provider runs on the default speech model. Same length-aware resolution as the creditGuard resolver above — kept
    // in the one shared helper so the two seams can't drift.
    const resolvedProvider = resolveRequestProvider(parsed.data.provider, parsed.data.text)
    const modelIdentifier = resolvedProvider

    // A model that speaks only its own named voices (Gemini) under a voice lock: refused whole, whatever voice is
    // named — no gender is recorded for its voices, and naming none runs its default (decided 2026-11-13).
    if (!judgeNamedVoiceModel(resolvedProvider).allowed) {
      return reply.status(400).send(voiceNotAvailableBody())
    }

    // Clamp to the model's verified per-request character cap (turbo 40000 /
    // multilingual 10000 / v3 5000) so an over-long request can't be rejected by
    // the provider. Mutate parsed.data BEFORE destructuring below so both
    // input_data (built from parsed.data) and the queue payload (built from
    // the destructured `text`) see the clamped value. On an angle-tag model
    // (Gemini 3.8) the text is kept as given: its tags are rewritten first and
    // the cap applied after (`sentSpeechText`, the worker's and the credit
    // guard's one rule), since a rewrite can lengthen it (decided 2026-11-13).
    if (!ttsAngleTags(resolvedProvider)) parsed.data.text = parsed.data.text.slice(0, getMaxTtsChars(resolvedProvider))

    const { text, voice, voiceType, stability, similarityBoost, style, speed, languageCode, previousText, nextText, withTimestamps, outputFormat, replica } = parsed.data

    // A one-off clone's recordings are judged before anything is held: an https link, allowed here, a WAV
    // within 10 MB, the reference 10–30 s. Nothing is stored; the worker judges them again and sends its own
    // scratch copies. Their links are never written on the job row.
    if (replica) {
      try {
        await readReplica(replica)
      } catch (err) {
        if (err instanceof ReplicaRecordingError) return reply.status(400).send({ error: { code: err.code, message: err.message } })
        throw err
      }
    }

    const mcpClient = extractMcpClient(req.body)
    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: { ...buildJobInputData(withoutReplicaLinks(parsed.data), "text-to-speech"), resolvedModel: resolvedProvider },
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    // Reserve credits
    const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("text-to-speech", {
      jobId: job.id,
      text,
      voice,
      provider: resolvedProvider,
      voiceType,
      usageLogId,
      stability,
      similarityBoost,
      style,
      speed,
      languageCode,
      // Only when asked: an absent key keeps the payload byte-identical.
      ...(withTimestamps ? { withTimestamps } : {}),
      ...(outputFormat ? { outputFormat } : {}),
      ...(replica ? { replica } : {}),
      previousText,
      nextText,
      // The direction the model takes, and only that (an ElevenLabs model takes none, so its
      // payload is byte-identical to before the fields existed).
      ...ttsDirectionFor(resolvedProvider, parsed.data),
      // No default-voice fallback on a request, a person's or an agent's
      // (decided 2026-12-01): a voice the provider does not have fails the job
      // with one clear sentence (providers/elevenlabs/voice-not-found.ts). An
      // agent that passed a Voice Design preview id used to get audio in the
      // default voice and no error.
      // A coordinator's child (the video director's speech job) goes ahead in its lane; nothing else changes.
      ...laneParentPayload(req),
    }))
    if (reply.sent) return

    return { jobId: job.id }
  })
}
