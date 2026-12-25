import { midiRefusal } from "../lib/suno-midi.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { isAllowedSocialVideoUrl, safeUrlSchema } from "../lib/url-validator.js"
import { insertJob, insertSyncJob } from "../lib/insert-job.js"
import { isImportRefusal, requireImportAllowed } from "../lib/import-gate.js"
import { unusableLinkError } from "../lib/unusable-link.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { importJobFields, importViaOf } from "../lib/import-via.js"
import { linkImportRefusal } from "../lib/link-imports.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { withResolvedModel } from "../lib/job-resolved-model.js"
import {
  SUNO_MODELS, DEFAULT_SUNO_MODEL, SUNO_HARD_CEILING, SUNO_TITLE_MAX, getMaxSunoPromptChars, getMaxSunoStyleChars,
  SUNO_MASHUP_LYRICS_MAX, SUNO_MASHUP_STYLE_MAX, SUNO_MASHUP_VOCALS, SUNO_MASHUP_LINES_PER_TURN, sunoMashupVocalsRequested, sunoMashupLinesPerTurnOf,
  SUNO_SEPARATE_TYPES, SUNO_STEM_NAMES, DEFAULT_SUNO_STEM_NAME, sunoSeparateCreditId,
} from "@nodaro/shared/models"
import { sunoMashupCreditId, sunoMaxProblem, sunoMaxCreditId } from "@nodaro/shared/credits"
import {
  sunoStyleBoost,
  sunoVoiceValidate,
  sunoVoiceValidateInfo,
  sunoVoiceRegenerate,
  sunoVoiceGenerate,
  sunoVoiceRecordInfo,
  sunoCreditType,
} from "../providers/kie/suno-client.js"
import { CreditsService } from "../ee/billing/credits.js"
import { markProviderCallStart } from "../lib/reconcile/persistence.js"
import {
  commitReservedCreditsForJob,
  refundReservedCreditsForJob,
} from "../lib/credits-job-lifecycle.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { resolveRequestOrigin } from "../lib/client-origin-scope.js"
import { completedJobColumns } from "../lib/job-status.js"
import { markJobFailed } from "../lib/job-failure.js"
import type { SunoSeparateJobData } from "../workers/handlers/suno-separate.js"
import { pickSunoSeparateSource } from "@nodaro/render-rules"
import { TRASHED_JOB_COLUMN } from "../lib/public-job-data.js"
import { providerMetaShown } from "../lib/provider-meta-shown.js"
import { laneGuard } from "../lib/concurrency-lanes/request-scope.js"
import { syncRouteLane } from "../lib/concurrency-lanes/sync-route-lanes.js"
import { jobRunModel } from "../lib/run-model.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { resolveSunoCoverSource, resolveSunoWavSource, sunoSpeechTakeRefusal } from "../lib/suno-id-source.js"
import { sunoAddTrackRoutes } from "./suno-add-track.js"

const SUNO_VOICE_CREATE_CREDIT_ID = "suno-voice-create"
const SUNO_VOICE_VALIDATE_TAG = "suno-voice-validate"

// Ownership tracked via the caller's `jobs` rows of that step (`job_type` = the
// tag) holding the KIE task id in `provider_task_id`. Without this check,
// auth'd callers could poll arbitrary KIE task ids (IDOR). Both are real
// columns: the table has no `model_identifier` or `metadata`, and a filter on
// either fails the whole query — every check answered "not yours".
async function userOwnsVoiceTask(
  taskId: string,
  userId: string,
  tag: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("jobs")
    .select("id")
    .is(TRASHED_JOB_COLUMN, null)
    .eq("user_id", userId)
    .eq("job_type", tag)
    .eq("provider_task_id", taskId)
    .limit(1)
  return Boolean(data?.length)
}

/**
 * A voice's task as its job's output keeps it from the start: the generate
 * route's own answer, under both the task's names (lib/provider-meta-shown.ts).
 */
const voiceTaskOutput = (taskId: string) => ({ providerTaskId: taskId, kieTaskId: taskId })

// SUNO_MODELS = the V6 family first, then every earlier version (all offered,
// all accepted — see @nodaro/shared). The default is KIE's own (V6).
const sunoModelEnum = z.enum(SUNO_MODELS).optional().default(DEFAULT_SUNO_MODEL)

/**
 * The credit key the guard RESERVES under must be the key the worker later
 * egresses under (`sunoCreditType(parsed.model, op)`). The guard runs on the
 * RAW body, before Zod applies the model default, so it has to apply the same
 * default itself — otherwise an omitted model reserves under the operation
 * key and egresses under the version key.
 */
export function guardSunoCreditType(body: unknown, operation: string): string {
  const model = (body as Record<string, unknown> | undefined)?.model
  return sunoCreditType(typeof model === "string" ? model : DEFAULT_SUNO_MODEL, operation, (body as { maxMode?: unknown } | undefined)?.maxMode)
}

/**
 * The price id a mashup request is held under: its Vocals choice's
 * (`sunoMashupCreditId`), read off the RAW body as the schema reads it after
 * (`sunoMashupVocalsRequested`), so the guard and the reservation name the
 * same row. A field of the wrong type is read as absent here; the schema then
 * refuses the request.
 */
export function guardSunoMashupCreditId(body: unknown): string {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>
  return sunoMashupCreditId(sunoMashupVocalsRequested({
    vocals: b.vocals,
    instrumental: typeof b.instrumental === "boolean" ? b.instrumental : undefined,
    lyrics: typeof b.lyrics === "string" ? b.lyrics : undefined,
  }), b.maxMode)
}

const personaModelEnum = z.enum(["voice_persona", "style_persona"])

// Zod bounds are the generous SUNO_HARD_CEILING; clampSunoFields() below trims
// every text field to the SELECTED VERSION's verified provider cap before the
// job row is built. Warn-don't-block: the editor warns at the per-version cap,
// and a programmatically-set prompt (agent / app run / FieldMapping) is trimmed
// rather than 400'd. Do not put a per-version number in a schema — the schema
// is built once at module load and cannot see `model`.
function checkMax(generate = false) {
  return (settings: { maxMode?: boolean; model?: string; customMode?: boolean }, ctx: z.RefinementCtx) => {
    const message = sunoMaxProblem(settings, generate)
    if (message) ctx.addIssue({ code: "custom", path: ["maxMode"], message })
  }
}

const sunoGenerateBody = z.object({
  midiUrl: z.string().url().optional(),
  maxMode: z.boolean().optional(),
  prompt: z.string().max(SUNO_HARD_CEILING).default(""),
  userPrompt: z.string().max(SUNO_HARD_CEILING).optional(),
  model: sunoModelEnum,
  lyrics: z.string().max(SUNO_HARD_CEILING).optional(),
  style: z.string().max(1000).optional(),
  title: z.string().max(SUNO_TITLE_MAX).optional(),
  negativeStyle: z.string().max(500).optional(),
  vocalGender: z.enum(["male", "female"]).optional(),
  styleWeight: z.number().min(0).max(1).optional(),
  weirdnessConstraint: z.number().min(0).max(1).optional(),
  audioWeight: z.number().min(0).max(1).optional(),
  customMode: z.boolean().optional().default(false),
  instrumental: z.boolean().optional().default(false),
  // Song length in seconds — KIE honors it only in custom mode on the V6
  // family (the provider client gates the send; earlier models ignore it).
  duration: z.number().min(10).max(360).optional(),
  personaId: z.string().min(1).max(200).optional(),
  personaModel: personaModelEnum.optional(),
  userId: z.string().uuid().optional(),
}).superRefine(checkMax(true)).refine((b) => !!b.prompt || !!b.midiUrl, { path: ["prompt"], message: "Provide a prompt or a MIDI reference." })

const sunoCoverBody = z.object({
  maxMode: z.boolean().optional(),
  prompt: z.string().min(1).max(SUNO_HARD_CEILING),
  userPrompt: z.string().max(SUNO_HARD_CEILING).optional(),
  // The source: any audio by URL, or a Suno song of the caller's own by its
  // ids alone (`taskId` + `audioId`, both or neither; decided 2026-11-17) —
  // covered by id, with no re-upload, when the task is provably the caller's
  // finished song and the cover's fields fit a by-id body. With a URL beside
  // the ids the URL is covered and the ids are not used, while the gate
  // `SUNO_COVER_BY_ID_WHEN_FILE_PRESENT` is closed (lib/suno-id-source.ts).
  uploadUrl: safeUrlSchema.optional(),
  taskId: z.string().min(1).max(200).optional(),
  audioId: z.string().min(1).max(200).optional(),
  model: sunoModelEnum,
  lyrics: z.string().max(SUNO_HARD_CEILING).optional(),
  style: z.string().max(1000).optional(),
  title: z.string().max(SUNO_TITLE_MAX).optional(),
  negativeStyle: z.string().max(500).optional(),
  vocalGender: z.enum(["male", "female"]).optional(),
  customMode: z.boolean().optional().default(false),
  instrumental: z.boolean().optional().default(false),
  personaId: z.string().min(1).max(200).optional(),
  personaModel: personaModelEnum.optional(),
  userId: z.string().uuid().optional(),
  // The content rights confirmation (`POST /v1/content-rights/confirm`) a
  // SOCIAL link as the source is imported under: checked here, spent by the
  // worker right before the fetch. Optional until `content_rights_required` is
  // on; a direct file needs none.
  confirmationId: z.string().uuid().optional(),
}).superRefine(checkMax()).superRefine((body, ctx) => {
  if (!body.taskId !== !body.audioId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [body.taskId ? "audioId" : "taskId"], message: "Pass a Suno track's taskId and audioId together" })
  } else if (!body.uploadUrl && !body.taskId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["uploadUrl"], message: "Pass the audio to cover as uploadUrl, or a Suno track made here as taskId and audioId" })
  }
})

const sunoExtendBody = z.object({
  maxMode: z.boolean().optional(),
  audioId: z.string().min(1),
  defaultParamFlag: z.boolean().optional().default(true),
  prompt: z.string().max(SUNO_HARD_CEILING).optional(),
  userPrompt: z.string().max(SUNO_HARD_CEILING).optional(),
  model: sunoModelEnum,
  style: z.string().max(1000).optional(),
  title: z.string().max(80).optional(),
  continueAt: z.number().min(0).optional(),
  negativeStyle: z.string().max(500).optional(),
  vocalGender: z.enum(["male", "female"]).optional(),
  styleWeight: z.number().min(0).max(1).optional(),
  weirdnessConstraint: z.number().min(0).max(1).optional(),
  audioWeight: z.number().min(0).max(1).optional(),
  personaId: z.string().min(1).max(200).optional(),
  personaModel: personaModelEnum.optional(),
  userId: z.string().uuid().optional(),
}).superRefine(checkMax())

const sunoLyricsBody = z.object({
  prompt: z.string().min(1).max(1000),
  userPrompt: z.string().max(SUNO_HARD_CEILING).optional(),
  userId: z.string().uuid().optional(),
})

// The source is a Suno track by its task id (`audioId` defaults to the task
// id) or any audio by URL. With both, the ids win and the URL is not enqueued
// — the rule the editor and workflow runs apply (@nodaro/render-rules
// suno-separate-source.ts). `stemName` only means something in one-instrument
// mode (`split_stem_advanced`), where the handler defaults it.
const sunoSeparateSourceOf = (body: { taskId?: string; audioId?: string; audioUrl?: string }) =>
  pickSunoSeparateSource({ taskIds: [body.taskId], audioIds: [body.audioId], audioUrl: body.audioUrl })

const sunoSeparateBody = z
  .object({
    taskId: z.string().min(1).optional(),
    audioId: z.string().min(1).optional(),
    audioUrl: safeUrlSchema.optional(),
    type: z.enum(SUNO_SEPARATE_TYPES).optional().default("separate_vocal"),
    stemName: z.enum(SUNO_STEM_NAMES).optional(),
    fallbackToDemucs: z.boolean().optional().default(false),
    userId: z.string().uuid().optional(),
  })
  .superRefine((body, ctx) => {
    if (sunoSeparateSourceOf(body)) return
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["audioUrl"],
      message: "Pass a Suno track (taskId, with its audioId) or any audio as audioUrl",
    })
  })

const sunoMusicVideoBody = z.object({
  taskId: z.string().min(1),
  audioId: z.string().min(1),
  userId: z.string().uuid().optional(),
})

/**
 * Song Mashup (decided 2026-12-05). `vocals` is the Vocals choice: both
 * songs' own words (`songs`, the default), the first song's or the second's
 * only (`song1` / `song2`), none (`music-only`), or the `lyrics` given
 * (`lyrics`). The older spellings still read: `lyrics` alone is the
 * person's own, `instrumental: true` is music only; a spelling that says
 * otherwise than `vocals` is refused. `customMode` and `negativeStyle` are
 * still accepted from older requests and not sent: the mashup endpoint has
 * no custom/simple switch and no field for styles to keep out.
 */
const sunoMashupBody = z.object({
  maxMode: z.boolean().optional(),
  uploadUrlList: z.tuple([safeUrlSchema, safeUrlSchema]),
  model: sunoModelEnum,
  customMode: z.boolean().optional(),
  style: z.string().max(SUNO_MASHUP_STYLE_MAX).optional(),
  title: z.string().max(SUNO_TITLE_MAX).optional(),
  negativeStyle: z.string().max(500).optional(),
  vocalGender: z.enum(["male", "female"]).optional(),
  vocals: z.enum(SUNO_MASHUP_VOCALS).optional(),
  // Lines each song sings before the other where its words have no sections
  // of their own; read only when the two songs' own words take turns.
  linesPerTurn: z.union([
    z.literal(SUNO_MASHUP_LINES_PER_TURN[0]),
    z.literal(SUNO_MASHUP_LINES_PER_TURN[1]),
    z.literal(SUNO_MASHUP_LINES_PER_TURN[2]),
  ]).optional(),
  instrumental: z.boolean().optional(),
  lyrics: z.string().max(SUNO_MASHUP_LYRICS_MAX).optional(),
  userId: z.string().uuid().optional(),
}).superRefine(checkMax()).superRefine((b, ctx) => {
  const vocals = sunoMashupVocalsRequested(b)
  if (b.instrumental === true && vocals !== "music-only") {
    ctx.addIssue({ code: "custom", path: ["instrumental"], message: `instrumental: true is music only; vocals is "${vocals}"` })
  }
  if (vocals === "lyrics" && !b.lyrics?.trim()) {
    ctx.addIssue({ code: "custom", path: ["lyrics"], message: 'vocals "lyrics" needs the words to sing in lyrics' })
  }
  if (vocals !== "lyrics" && b.lyrics?.trim()) {
    ctx.addIssue({ code: "custom", path: ["lyrics"], message: `lyrics are sung only with vocals "lyrics"; vocals is "${vocals}"` })
  }
})

const sunoReplaceSectionBody = z.object({
  model: z.enum(["V6", "V6_1"]).optional(),
  maxMode: z.boolean().optional(),
  taskId: z.string().min(1),
  audioId: z.string().min(1),
  infillStartS: z.number().min(0),
  infillEndS: z.number().min(0),
  prompt: z.string().min(1).max(SUNO_HARD_CEILING),
  userPrompt: z.string().max(SUNO_HARD_CEILING).optional(),
  tags: z.string().max(500),
  title: z.string().max(SUNO_TITLE_MAX).optional(),
  fullLyrics: z.string().max(SUNO_HARD_CEILING).optional(),
  negativeTags: z.string().max(500).optional(),
  userId: z.string().uuid().optional(),
}).superRefine(checkMax()).refine(
  // KIE constrains the REPLACED INTERVAL (end − start) to 6-60s — not the end
  // timestamp itself (the old `.max(60)` on infillEndS wrongly rejected any
  // replacement past the first minute of a song).
  (v) => v.infillEndS - v.infillStartS >= 6 && v.infillEndS - v.infillStartS <= 60,
  { message: "The replaced interval (infillEndS − infillStartS) must be between 6 and 60 seconds", path: ["infillEndS"] },
)

const sunoStyleBoostBody = z.object({
  content: z.string().min(1).max(SUNO_HARD_CEILING),
  userPrompt: z.string().max(SUNO_HARD_CEILING).optional(),
  userId: z.string().uuid().optional(),
})

const sunoConvertWavBody = z.object({
  taskId: z.string().min(1),
  audioId: z.string().min(1),
  userId: z.string().uuid().optional(),
})

const sunoVoiceLanguageEnum = z.enum([
  "en", "zh", "es", "fr", "pt", "de", "ja", "ko", "hi", "ru",
])

const sunoVoiceSkillLevelEnum = z.enum([
  "beginner", "intermediate", "advanced", "professional",
])

const sunoVoiceValidateBody = z
  .object({
    voiceUrl: safeUrlSchema,
    vocalStartS: z.number().int().min(0).max(600),
    vocalEndS: z.number().int().min(1).max(600),
    language: sunoVoiceLanguageEnum.optional(),
    userId: z.string().uuid().optional(),
  })
  .refine((d) => d.vocalEndS > d.vocalStartS, {
    message: "vocalEndS must be greater than vocalStartS",
    path: ["vocalEndS"],
  })

const sunoVoiceTaskIdQuery = z.object({
  taskId: z.string().min(1),
})

const sunoVoiceRegenerateBody = z.object({
  taskId: z.string().min(1),
  userId: z.string().uuid().optional(),
})

const sunoVoiceGenerateBody = z.object({
  taskId: z.string().min(1),
  verifyUrl: safeUrlSchema,
  voiceName: z.string().max(200).optional(),
  description: z.string().max(500).optional(),
  style: z.string().max(1000).optional(),
  singerSkillLevel: sunoVoiceSkillLevelEnum.optional(),
  userId: z.string().uuid().optional(),
})

const sunoUploadExtendBody = z.object({
  maxMode: z.boolean().optional(),
  uploadUrl: safeUrlSchema,
  continueAt: z.number().min(0),
  defaultParamFlag: z.boolean().optional().default(false),
  instrumental: z.boolean().optional().default(false),
  model: sunoModelEnum,
  style: z.string().max(1000).optional(),
  title: z.string().max(SUNO_TITLE_MAX).optional(),
  negativeStyle: z.string().max(500).optional(),
  vocalGender: z.enum(["male", "female"]).optional(),
  userId: z.string().uuid().optional(),
  // As on the cover: the confirmation a SOCIAL link as the source is imported under.
  confirmationId: z.string().uuid().optional(),
}).superRefine(checkMax())

/**
 * A social link as the source is an import of the link (the worker downloads
 * its sound first, on the same test): the site's policy and the rights check
 * (reads) answer here, before any job row exists or credits are held, and the
 * worker spends the confirmation when it fetches. A link two parsers would
 * read differently is refused first (400). True once a refusal is sent.
 */
async function refusedSourceImport(
  req: FastifyRequest,
  reply: FastifyReply,
  uploadUrl: string,
  userId: string,
  confirmationId: string | undefined,
): Promise<boolean> {
  const unusable = unusableLinkError(uploadUrl)
  if (unusable) {
    reply.status(400).send({ error: unusable })
    return true
  }
  // A link to outside content on a deployment that turned link imports off
  // (lib/link-imports.ts): a social link or a direct file alike.
  const switchRefusal = linkImportRefusal(uploadUrl)
  if (switchRefusal) {
    reply.status(403).send({ error: switchRefusal })
    return true
  }
  if (!isAllowedSocialVideoUrl(uploadUrl)) return false
  try {
    await requireImportAllowed(uploadUrl, { userId, confirmationId, lane: "route", requestId: req.id, via: importViaOf(req) })
    return false
  } catch (e) {
    if (!isImportRefusal(e)) throw e
    reply.status(403).send({ error: { code: e.code, message: e.message } })
    return true
  }
}

/**
 * Return a COPY of the parsed Suno body with every text field trimmed to the
 * SELECTED VERSION's verified provider caps.
 *
 * The route schemas bound these fields at SUNO_HARD_CEILING (a Zod schema is
 * built once and cannot read `model`), so this is the only place the real
 * caps apply. Does NOT mutate `data` — callers pass the clamped copy to the
 * queue/provider call and keep the ORIGINAL `parsed.data` for
 * `buildJobInputData`, so `input_data` records exactly what the user
 * submitted while the provider only ever receives text it can accept.
 *
 * prompt / lyrics / fullLyrics / content -> getMaxSunoPromptChars(model, custom)
 * style                                  -> getMaxSunoStyleChars(model)
 * title                                  -> already Zod-capped at SUNO_TITLE_MAX
 */
function clampSunoFields<
  T extends {
    model?: string
    customMode?: boolean
    prompt?: string
    lyrics?: string
    fullLyrics?: string
    content?: string
    style?: string
  },
>(data: T, opts?: { customMode?: boolean }): T {
  const custom = opts?.customMode ?? data.customMode ?? false
  const promptCap = getMaxSunoPromptChars(data.model, custom)
  const styleCap = getMaxSunoStyleChars(data.model)
  return {
    ...data,
    ...(data.prompt !== undefined ? { prompt: data.prompt.slice(0, promptCap) } : {}),
    ...(data.lyrics !== undefined ? { lyrics: data.lyrics.slice(0, promptCap) } : {}),
    ...(data.fullLyrics !== undefined ? { fullLyrics: data.fullLyrics.slice(0, promptCap) } : {}),
    ...(data.content !== undefined ? { content: data.content.slice(0, promptCap) } : {}),
    ...(data.style !== undefined ? { style: data.style.slice(0, styleCap) } : {}),
  }
}

export async function sunoRoutes(app: FastifyInstance) {
  // ── Generate Song ──
  app.post(
    "/v1/suno/generate",
    {
      preHandler: creditGuard((req) => guardSunoCreditType(req.body, "suno-generate"), { runModel: jobRunModel("suno-generate") }),
    },
    async (req, reply) => {
      const parsed = sunoGenerateBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const clamped = clampSunoFields(parsed.data)

      const {
        prompt, model, lyrics, style, title,
        negativeStyle, vocalGender, styleWeight,
        weirdnessConstraint, audioWeight, customMode,
        instrumental, duration, personaId, personaModel,
      } = clamped
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      const refusal = await midiRefusal(parsed.data)
      if (refusal) return reply.status(400).send({ error: { code: "suno_midi", message: refusal } })
      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: withResolvedModel(buildJobInputData(parsed.data, "suno-generate"), "suno-generate"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const creditType = sunoCreditType(model, "suno-generate", parsed.data.maxMode)
      const reservation = await reserveCreditsForJob(req, reply, job.id, creditType)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-generate", {
        ...(parsed.data.midiUrl ? { midiUrl: parsed.data.midiUrl } : {}),
        ...(parsed.data.maxMode ? { maxMode: true } : {}),
        jobId: job.id,
        prompt,
        model,
        lyrics,
        style,
        title,
        negativeStyle,
        vocalGender,
        styleWeight,
        weirdnessConstraint,
        audioWeight,
        customMode,
        instrumental,
        duration,
        personaId,
        personaModel: personaId ? (personaModel ?? "voice_persona") : undefined,
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Cover Song ──
  app.post(
    "/v1/suno/cover",
    {
      preHandler: creditGuard((req) => guardSunoCreditType(req.body, "suno-cover"), { runModel: jobRunModel("suno-cover") }),
    },
    async (req, reply) => {
      const parsed = sunoCoverBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const clamped = clampSunoFields(parsed.data)

      const {
        prompt, model, lyrics, style,
        title, negativeStyle, vocalGender, customMode,
        instrumental, personaId, personaModel,
      } = clamped
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      // By id or by URL, before the row and the hold. A request with a URL
      // covers the URL, as it always did (the gate in lib/suno-id-source.ts);
      // ids alone go by id only for the caller's own finished song, with
      // fields a by-id body can say, and are refused otherwise.
      const source = await resolveSunoCoverSource({
        taskId: parsed.data.taskId, audioId: parsed.data.audioId, uploadUrl: parsed.data.uploadUrl, userId,
        fields: { model, prompt, lyrics, style, title, negativeStyle, vocalGender, customMode, instrumental, personaId, personaModel },
      })
      if (!source) {
        return reply.status(400).send({ error: { code: "validation_error", message: "Pass the audio to cover as uploadUrl, or a Suno track made here as taskId and audioId" } })
      }
      if (!source.ok) return reply.status(source.status).send({ error: { code: source.code, message: source.message } })
      // The file, whenever the request carries one: what a by-file run covers,
      // and what a by-id run falls back to. Its import is judged as before.
      const uploadUrl = source.uploadUrl

      const confirmationId = parsed.data.confirmationId
      if (uploadUrl && await refusedSourceImport(req, reply, uploadUrl, userId, confirmationId)) return reply

      const mcpClient = extractMcpClient(req.body)
      // The request as the run will send it: the ids only when the run goes by id.
      const { taskId: _taskId, audioId: _audioId, uploadUrl: _uploadUrl, ...rest } = parsed.data
      const recorded = { ...rest, ...(source.byId ? { taskId: source.taskId, audioId: source.audioId } : {}), ...(uploadUrl ? { uploadUrl } : {}) }

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: withResolvedModel(buildJobInputData(recorded, "suno-cover"), "suno-cover"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const creditType = sunoCreditType(model, "suno-cover", parsed.data.maxMode)
      const reservation = await reserveCreditsForJob(req, reply, job.id, creditType)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-cover", {
        ...(parsed.data.maxMode ? { maxMode: true } : {}),
        jobId: job.id,
        // A link as the source is an import of the link: the confirmation, the
        // way in (and the connected app), for the worker's gate (`importRightsOf`).
        ...(confirmationId && uploadUrl ? { confirmationId } : {}),
        ...importJobFields(req),
        prompt,
        ...(source.byId ? { taskId: source.taskId, audioId: source.audioId } : {}),
        ...(uploadUrl ? { uploadUrl } : {}),
        model,
        lyrics,
        style,
        title,
        negativeStyle,
        vocalGender,
        customMode,
        instrumental,
        personaId,
        personaModel: personaId ? (personaModel ?? "voice_persona") : undefined,
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Extend Song ──
  app.post(
    "/v1/suno/extend",
    {
      preHandler: creditGuard((req) => guardSunoCreditType(req.body, "suno-extend"), { runModel: jobRunModel("suno-extend") }),
    },
    async (req, reply) => {
      const parsed = sunoExtendBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      // `customMode: true` = the LARGER of the two per-version caps (5000 for
      // V4.5+/V5, 3000 for V4). This route carries no customMode flag —
      // `defaultParamFlag` is a different lever ("use default parameters"), not
      // the custom/inspiration switch — and clamping to the larger cap can only
      // ever preserve text the previous flat bound already allowed.
      const clamped = clampSunoFields(parsed.data, { customMode: true })

      const {
        audioId, defaultParamFlag, prompt, model, style,
        title, continueAt, negativeStyle, vocalGender,
        styleWeight, weirdnessConstraint, audioWeight,
        personaId, personaModel,
      } = clamped
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      // A Suno Speech take is not a song: its id is refused before the row and the hold.
      const notATrack = await sunoSpeechTakeRefusal({ audioId, userId })
      if (notATrack) return reply.status(notATrack.status).send({ error: { code: notATrack.code, message: notATrack.message } })

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: withResolvedModel(buildJobInputData(parsed.data, "suno-extend"), "suno-extend"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const creditType = sunoCreditType(model, "suno-extend", parsed.data.maxMode)
      const reservation = await reserveCreditsForJob(req, reply, job.id, creditType)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-extend", {
        ...(parsed.data.maxMode ? { maxMode: true } : {}),
        jobId: job.id,
        audioId,
        defaultParamFlag,
        prompt,
        model,
        style,
        title,
        continueAt,
        negativeStyle,
        vocalGender,
        styleWeight,
        weirdnessConstraint,
        audioWeight,
        personaId,
        personaModel: personaId ? (personaModel ?? "voice_persona") : undefined,
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Generate Lyrics ──
  app.post(
    "/v1/suno/lyrics",
    {
      preHandler: creditGuard(() => "suno-lyrics"),
    },
    async (req, reply) => {
      const parsed = sunoLyricsBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const { prompt } = parsed.data
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: buildJobInputData(parsed.data, "suno-lyrics"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, "suno-lyrics")
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-lyrics", {
        jobId: job.id,
        prompt,
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Separate / Stem Split ──
  app.post(
    "/v1/suno/separate",
    {
      preHandler: creditGuard((req) => sunoSeparateCreditId((req.body as { type?: unknown } | undefined)?.type)),
    },
    async (req, reply) => {
      const parsed = sunoSeparateBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const { type, fallbackToDemucs } = parsed.data
      // Never null after the schema's refine; the check narrows it.
      const source = sunoSeparateSourceOf(parsed.data)
      if (!source) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "Pass a Suno track (taskId, with its audioId) or any audio as audioUrl" },
        })
      }
      const stemName = type === "split_stem_advanced" ? (parsed.data.stemName ?? DEFAULT_SUNO_STEM_NAME) : undefined
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      // A Suno Speech take is not a song: its ids are refused before the row and the hold.
      if ("taskId" in source) {
        const notATrack = await sunoSpeechTakeRefusal({ taskId: source.taskId, userId })
        if (notATrack) return reply.status(notATrack.status).send({ error: { code: notATrack.code, message: notATrack.message } })
      }

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: { ...buildJobInputData(parsed.data, "suno-separate"), separateType: type, stemName },
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const creditType = sunoSeparateCreditId(type)
      const reservation = await reserveCreditsForJob(req, reply, job.id, creditType)
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      // Exactly the `SunoSeparateJobData` keys, each only when it says
      // something — a Suno-track vocals/stems run enqueues what it always did.
      // The source is the ids or the URL, never both, and always both ids, so
      // the job also replays on a connected cloud that still requires them.
      const jobData: SunoSeparateJobData = {
        jobId: job.id,
        ...source,
        separateType: type,
        ...(stemName ? { stemName } : {}),
        ...(fallbackToDemucs ? { fallbackToDemucs: true } : {}),
        usageLogId,
      }
      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-separate", jobData))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Music Video ──
  app.post(
    "/v1/suno/music-video",
    {
      preHandler: creditGuard(() => "suno-music-video"),
    },
    async (req, reply) => {
      const parsed = sunoMusicVideoBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const { taskId, audioId } = parsed.data
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: buildJobInputData(parsed.data, "suno-music-video"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, "suno-music-video")
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-music-video", {
        jobId: job.id,
        taskId,
        audioId,
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Mashup ──
  app.post(
    "/v1/suno/mashup",
    {
      preHandler: creditGuard((req) => guardSunoMashupCreditId(req.body), { runModel: jobRunModel("suno-mashup") }),
    },
    async (req, reply) => {
      const parsed = sunoMashupBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      // The style is held to the chosen model's limit, as on every Suno run;
      // the lyrics are never cut (the schema refuses them past the limit).
      const { uploadUrlList, model, title, vocalGender } = parsed.data
      const style = parsed.data.style?.slice(0, getMaxSunoStyleChars(model))
      const vocals = sunoMashupVocalsRequested(parsed.data)
      const lyrics = vocals === "lyrics" ? parsed.data.lyrics?.trim() : undefined
      // Always sent resolved (4 when left out), as the workflow run sends it.
      const linesPerTurn = sunoMashupLinesPerTurnOf(parsed.data.linesPerTurn)
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: withResolvedModel(buildJobInputData(parsed.data, "suno-mashup"), "suno-mashup"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, sunoMashupCreditId(vocals, parsed.data.maxMode))
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-mashup", {
        ...(parsed.data.maxMode ? { maxMode: true } : {}),
        jobId: job.id,
        uploadUrlList,
        model,
        style,
        title,
        vocalGender,
        vocals,
        linesPerTurn,
        ...(lyrics ? { lyrics } : {}),
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Replace Section ──
  app.post(
    "/v1/suno/replace-section",
    {
      preHandler: creditGuard((req) => guardSunoCreditType(req.body, "suno-replace-section"), { runModel: jobRunModel("suno-replace-section") }),
    },
    async (req, reply) => {
      const parsed = sunoReplaceSectionBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      // `customMode: true` = the LARGER of the two per-version caps (5000 for
      // V4.5+/V5, 3000 for V4). This route carries no customMode flag at all,
      // and clamping to the larger cap can only ever preserve text the
      // previous flat bound already allowed.
      const clamped = clampSunoFields(parsed.data, { customMode: true })

      const { taskId, audioId, infillStartS, infillEndS, prompt, tags, title, fullLyrics, negativeTags } = clamped
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: buildJobInputData(parsed.data, "suno-replace-section"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, sunoMaxCreditId("suno-replace-section", parsed.data.maxMode))
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-replace-section", {
        ...(parsed.data.model ? { model: parsed.data.model } : {}),
        ...(parsed.data.maxMode ? { maxMode: true } : {}),
        jobId: job.id,
        taskId,
        audioId,
        infillStartS,
        infillEndS,
        prompt,
        tags,
        title,
        fullLyrics,
        negativeTags,
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Style Boost (Synchronous — inline call, no worker) ──
  app.post(
    "/v1/suno/style-boost",
    { config: { slowRoute: true },
      // The lane last: the style boost calls the provider in the request, so it
      // waits for its slot before the handler reserves.
      preHandler: [creditGuard(() => "suno-style-boost"), laneGuard(...syncRouteLane("/v1/suno/style-boost"))],
    },
    async (req, reply) => {
      const parsed = sunoStyleBoostBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      // `customMode: true` = the LARGER of the two per-version caps (5000 for
      // V4.5+/V5, 3000 for V4). This route carries no customMode flag at all,
      // and clamping to the larger cap can only ever preserve text the
      // previous flat bound already allowed.
      const clamped = clampSunoFields(parsed.data, { customMode: true })

      const { content } = clamped
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      // Create a job for credit tracking
      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertSyncJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: buildJobInputData(parsed.data, "suno-style-boost"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, "suno-style-boost")
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      try {
        const result = await sunoStyleBoost({ content })

        // Mark job as completed with text result
        await supabase.from("jobs").update({ // tenant-scope-ignore: job.id is server-generated in this request
          status: "completed",
          ...completedJobColumns(),
          output_data: { text: result.text },
        }).eq("id", job.id)

        // Commit credits
        if (usageLogId) {
          await CreditsService.commitCredits(usageLogId)
        }

        // jobId included so MCP dispatchJob → parseJobId resolves (it was
        // missing, making the suno_style_boost MCP verb return isError on
        // every SUCCESSFUL, billed boost). Additive — REST callers keying on
        // `text` are unaffected. The job row is already completed with
        // output_data.text above, so a get_asset poll resolves immediately.
        return { jobId: job.id, text: result.text }
      } catch (err) {
        // Refund credits on failure
        if (usageLogId) {
          await CreditsService.refundCredits(usageLogId)
        }
        const message = err instanceof Error ? err.message : "Style boost failed"
        await markJobFailed(job.id, { error_message: message, extra: { output_data: { error: message } } })

        return sendInternalError(reply, req, err, "Style boost failed")
      }
    }
  )

  // ── Add Instrumental / Add Vocals (routes/suno-add-track.ts) ──
  await sunoAddTrackRoutes(app)

  // ── Convert WAV ──
  app.post(
    "/v1/suno/convert-wav",
    {
      preHandler: creditGuard(() => "suno-convert-wav"),
    },
    async (req, reply) => {
      const parsed = sunoConvertWavBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const { taskId, audioId } = parsed.data
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      // A track, or one stem of a Suno separation (decided 2026-11-17), before
      // the row and the hold. Whose task it is is not asked, as it never was;
      // refused are a separation Demucs made, an id that is not one of its
      // stems, and a Suno Speech take.
      const wav = await resolveSunoWavSource({ taskId, audioId, userId })
      if (!wav.ok) return reply.status(wav.status).send({ error: { code: wav.code, message: wav.message } })

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: buildJobInputData({ ...parsed.data, ...(wav.stem ? { stem: true } : {}) }, "suno-convert-wav"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, "suno-convert-wav")
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-convert-wav", {
        jobId: job.id,
        taskId,
        audioId,
        ...(wav.stem ? { stem: true } : {}),
        usageLogId,
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ── Upload Extend ──
  app.post(
    "/v1/suno/upload-extend",
    {
      preHandler: creditGuard((req) => guardSunoCreditType(req.body, "suno-upload-extend"), { runModel: jobRunModel("suno-upload-extend") }),
    },
    async (req, reply) => {
      const parsed = sunoUploadExtendBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      const clamped = clampSunoFields(parsed.data)

      const {
        uploadUrl, continueAt, defaultParamFlag, instrumental, model,
        style, title, negativeStyle, vocalGender,
      } = clamped
      const userId = req.userId

      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }

      const confirmationId = parsed.data.confirmationId
      if (await refusedSourceImport(req, reply, uploadUrl, userId, confirmationId)) return reply

      const mcpClient = extractMcpClient(req.body)

      const { data: job, error } = await insertJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: withResolvedModel(buildJobInputData(parsed.data, "suno-upload-extend"), "suno-upload-extend"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })

      if (error) {
        return sendInternalError(reply, req, error, "Failed to create job")
      }

      const reservation = await reserveCreditsForJob(req, reply, job.id, sunoMaxCreditId("suno-upload-extend", parsed.data.maxMode))
      if (reply.sent) return
      const usageLogId = reservation?.usageLogId

      await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("suno-upload-extend", {
        ...(parsed.data.maxMode ? { maxMode: true } : {}),
        jobId: job.id,
        uploadUrl,
        continueAt,
        defaultParamFlag,
        instrumental,
        model,
        style,
        title,
        negativeStyle,
        vocalGender,
        usageLogId,
        ...(confirmationId ? { confirmationId } : {}),
        ...importJobFields(req),
      }))
      if (reply.sent) return

      return { jobId: job.id }
    }
  )

  // ────────────────────────────────────────────────────────────────────────
  // Voice Persona — 2-stage human-in-the-loop flow
  // ────────────────────────────────────────────────────────────────────────
  // Stage 1: validate → poll validate-info → user reads phrase
  // Stage 2: generate → poll record-info → voiceId
  //
  // Credits (20cr) are reserved on POST /voice/generate against a `jobs`
  // row; the GET /voice/record-info endpoint commits or refunds when KIE
  // reports terminal state.

  // POST /v1/suno/voice/validate — kicks off validation (no credits).
  // Inserts a `jobs` row of `job_type="suno-voice-validate"` (holding the KIE task id) so
  // subsequent polls / regenerate / generate calls can verify the caller owns
  // the returned taskId.
  // Its provider call runs in the request: it waits for a provider slot first.
  app.post("/v1/suno/voice/validate", { config: { slowRoute: true }, preHandler: laneGuard("provider", { provider: () => "kie" }) }, async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }
    const parsed = sunoVoiceValidateBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    // The job funnel refuses an origin that is not a slug — but this route's
    // insert runs AFTER the provider call, where a refusal could only be
    // warned. So the same rule is asked here first: a bad origin is a 400
    // before KIE is called, as on every other lane.
    try {
      resolveRequestOrigin(req)
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to validate voice")
    }
    let result
    try {
      result = await sunoVoiceValidate({
        voiceUrl: parsed.data.voiceUrl,
        vocalStartS: parsed.data.vocalStartS,
        vocalEndS: parsed.data.vocalEndS,
        language: parsed.data.language,
      })
    } catch (err) {
      return reply.status(502).send({
        error: { code: "upstream_error", message: (err as Error).message },
      })
    }
    // Record ownership AFTER KIE succeeds. If the insert fails the user can
    // still retry validate; nothing has been charged. The reconcile cron's
    // sync-sweep handles abandoned `kie-suno-voice-validate` rows past 24h.
    const nowIso = new Date().toISOString()
    // Best-effort — the modal flow can still proceed if the insert raced, so the
    // error is warned rather than surfaced. `insertJob` RETURNS the error
    // instead of throwing, so this is a check, not a rejection handler.
    const { error: validateOwnErr } = await insertSyncJob(req, {
      user_id: userId,
      status: "processing",
      provider: "kie",
      started_at: nowIso,
      provider_kind: "kie-suno-voice-validate",
      provider_call_started_at: nowIso,
      provider_task_id: result.taskId,
      // job_type = this type (insertSyncJob): the tag the ownership check reads.
      input_data: buildJobInputData(parsed.data, SUNO_VOICE_VALIDATE_TAG),
    })
    if (validateOwnErr) {
      console.warn(`[suno-voice] validate ownership insert failed: ${validateOwnErr.message}`)
    }
    return result
  })

  // GET /v1/suno/voice/validate-info?taskId=… — poll for the validation phrase.
  // 404s if the caller doesn't own the taskId.
  app.get("/v1/suno/voice/validate-info", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }
    const parsed = sunoVoiceTaskIdQuery.safeParse(req.query)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    if (!(await userOwnsVoiceTask(parsed.data.taskId, userId, SUNO_VOICE_VALIDATE_TAG))) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Voice validate task not found" },
      })
    }
    try {
      return await sunoVoiceValidateInfo(parsed.data.taskId)
    } catch (err) {
      return reply.status(502).send({
        error: { code: "upstream_error", message: (err as Error).message },
      })
    }
  })

  // POST /v1/suno/voice/regenerate — get a fresh validation phrase for an
  // existing validate task. 404s if the caller doesn't own the input taskId.
  app.post("/v1/suno/voice/regenerate", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }
    const parsed = sunoVoiceRegenerateBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    if (!(await userOwnsVoiceTask(parsed.data.taskId, userId, SUNO_VOICE_VALIDATE_TAG))) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Voice validate task not found" },
      })
    }
    let result
    try {
      result = await sunoVoiceRegenerate(parsed.data.taskId)
    } catch (err) {
      return reply.status(502).send({
        error: { code: "upstream_error", message: (err as Error).message },
      })
    }
    // Record ownership of the new taskId returned by regenerate.
    const { error: regenOwnErr } = await insertSyncJob(req, {
      user_id: userId,
      status: "processing",
      provider: "kie",
      started_at: new Date().toISOString(),
      provider_task_id: result.taskId,
      input_data: { type: SUNO_VOICE_VALIDATE_TAG, regeneratedFrom: parsed.data.taskId },
    })
    if (regenOwnErr) {
      console.warn(`[suno-voice] regenerate ownership insert failed: ${regenOwnErr.message}`)
    }
    return result
  })

  // POST /v1/suno/voice/generate — reserves 20cr, kicks off voice generation
  app.post(
    "/v1/suno/voice/generate",
    {
      // Pass 3 — rate-limit so a stolen JWT can't burn 20cr×N quickly.
      config: { slowRoute: true, rateLimit: { max: 5, timeWindow: "1m" } },
      // The lane last: the request waits for its provider slot before the
      // handler reserves; the provider call runs in the request.
      preHandler: [creditGuard(() => SUNO_VOICE_CREATE_CREDIT_ID), laneGuard("provider", { provider: () => "kie" })],
    },
    async (req, reply) => {
      const userId = req.userId
      if (!userId) {
        return reply.status(401).send({
          error: { code: "unauthorized", message: "Authentication required" },
        })
      }
      const parsed = sunoVoiceGenerateBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "validation_error", ...formatZodError(parsed.error) },
        })
      }

      // IDOR guard — the validate taskId must belong to this user. We do this
      // BEFORE creating the generate jobs row and BEFORE reserving credits so
      // a malicious caller passing someone else's validate taskId is rejected
      // cleanly without touching their balance.
      if (!(await userOwnsVoiceTask(parsed.data.taskId, userId, SUNO_VOICE_VALIDATE_TAG))) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Voice validate task not found" },
        })
      }

      // Step 1 — create a jobs row so credit lifecycle (reserve/commit/refund)
      // is consistent with the rest of the codebase.
      const mcpClient = extractMcpClient(req.body)
      const { data: job, error: jobErr } = await insertSyncJob(req, {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          status: "pending",
          input_data: buildJobInputData(parsed.data, "suno-voice-create"),
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        })
      if (jobErr || !job) {
        return sendInternalError(reply, req, jobErr, "Failed to create job")
      }

      // Step 2 — reserve credits AGAINST the jobs row.
      const reservation = await reserveCreditsForJob(
        req,
        reply,
        job.id,
        SUNO_VOICE_CREATE_CREDIT_ID,
      )
      if (reply.sent) return
      if (!reservation) {
        return reply.status(503).send({
          error: { code: "reservation_failed", message: "Could not reserve credits" },
        })
      }

      // Step 3 — call KIE generate synchronously; on failure refund + mark failed.
      // markProviderCallStart sets `provider_kind` + `provider_call_started_at`
      // so reconcile's sync-sweep can refund the 20cr reservation if the user
      // abandons the modal (past 2h). Migrated from `sweepStaleVoiceJobs`.
      await markProviderCallStart(job.id, "kie-suno-voice-create")
      try {
        const { taskId: kieTaskId } = await sunoVoiceGenerate({
          taskId: parsed.data.taskId,
          verifyUrl: parsed.data.verifyUrl,
          voiceName: parsed.data.voiceName,
          description: parsed.data.description,
          style: parsed.data.style,
          singerSkillLevel: parsed.data.singerSkillLevel,
        })

        await supabase
          .from("jobs")
          .update({
            status: "processing",
            provider: "kie",
            started_at: new Date().toISOString(),
            // The record-info poll finds this row by it (job_type is set at insert).
            provider_task_id: kieTaskId,
            // What this request is answered with, for one that is sent twice: the
            // second copy is told this job's id and reads the task from it.
            output_data: voiceTaskOutput(kieTaskId),
          })
          .eq("id", job.id)
          .eq("user_id", userId)

        // The task the record-info poll asks about, as a job output serves it:
        // `providerTaskId` alone where the deployment hides its provider details.
        return providerMetaShown({ jobId: job.id, ...voiceTaskOutput(kieTaskId) })
      } catch (err) {
        const message = (err as Error).message
        if (await markJobFailed(job.id, { error_message: message })) await refundReservedCreditsForJob(job.id)
        return reply.status(502).send({
          error: { code: "upstream_error", message },
        })
      }
    },
  )

  // GET /v1/suno/voice/record-info?taskId=… — poll for voiceId.
  // 404s if the caller doesn't own the taskId.
  // Doubles as the commit/refund site: when KIE reports a terminal status the
  // matching `suno-voice-create` jobs row is marked completed/failed and the
  // 20cr reservation is committed or refunded. CreditsService commit/refund
  // are idempotent (CAS on status='reserved'), so concurrent polls are safe.
  app.get("/v1/suno/voice/record-info", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }
    const parsed = sunoVoiceTaskIdQuery.safeParse(req.query)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    // Ownership check — find the caller's jobs row for this generate taskId.
    // Includes terminal statuses so a successful row can be re-polled
    // idempotently after the modal closes and re-opens.
    const { data: ownedJobs } = await supabase
      .from("jobs")
      .select("id, status")
      .is(TRASHED_JOB_COLUMN, null)
      .eq("user_id", userId)
      .eq("job_type", SUNO_VOICE_CREATE_CREDIT_ID)
      .eq("provider_task_id", parsed.data.taskId)
      .limit(1)
    const ownedJob = ownedJobs?.[0]
    if (!ownedJob) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Voice generate task not found" },
      })
    }

    let info
    try {
      info = await sunoVoiceRecordInfo(parsed.data.taskId)
    } catch (err) {
      return reply.status(502).send({
        error: { code: "upstream_error", message: (err as Error).message },
      })
    }

    // Side effect — commit/refund credits when KIE first flips to a terminal
    // state. Only runs while the jobs row is still in a non-terminal state, so
    // re-polls after success are no-ops.
    if (
      (info.status === "success" || info.status === "fail") &&
      (ownedJob.status === "pending" || ownedJob.status === "processing")
    ) {
      if (info.status === "success" && info.voiceId) {
        await supabase
          .from("jobs")
          .update({
            status: "completed",
            ...completedJobColumns(),
            output_data: { voiceId: info.voiceId, ...voiceTaskOutput(parsed.data.taskId) },
          })
          .eq("id", ownedJob.id)
          .eq("user_id", userId)
          .in("status", ["pending", "processing"])
          .then(() => {}, () => {})
        await commitReservedCreditsForJob(ownedJob.id)
      } else if (info.status === "fail") {
        // The failure funnel: `error_message` (the table has no `error` column —
        // an update naming one is rejected whole, so the row stayed in flight
        // until the sweep), CAS on the in-flight statuses, and the refund only
        // when this poll is the one that flipped it.
        const flipped = await markJobFailed(ownedJob.id, {
          error_message: info.errorMessage || "voice generation failed",
        })
        if (flipped) await refundReservedCreditsForJob(ownedJob.id)
      }
    }

    return info
  })
}
