import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import {
  ALL_CAPTION_STYLES,
  isKineticCaptionStyle,
  captionRoutesToRemotion,
  SUPPORTED_FONT_NAMES,
  CAPTION_LOOK_IDS,
  CAPTION_MAX_WORDS_PER_LINE_MIN,
  CAPTION_MAX_WORDS_PER_LINE_MAX,
  KINETIC_ONLY_CAPTION_LEVER_KEYS,
  captionFontWeightSchema,
  captionInputSchema,
  captionSegmentInputSchema,
  findSegmentOverlap,
  nonBlankCaptionText,
} from "@nodaro/shared/captions"
import {
  normalizeTranscript,
} from "@nodaro/shared/edl"
import {
  CAPTION_TRANSCRIBE_LANES,
  TRANSCRIBE_PROVIDER_CAPABILITIES,
} from "@nodaro/shared/models"

/** The lanes Add Captions may transcribe on that return word timings (named in its refusal). */
const CAPTION_WORD_TIMED_LANES = CAPTION_TRANSCRIBE_LANES.filter((p) => TRANSCRIBE_PROVIDER_CAPABILITIES[p].wordTimestamps)
import { captionsNeedWordTimings, isStaticTextCaptionSource } from "../providers/video/caption-segments.js"
import { NO_CAPTION_ENGINE_OFFERED_MESSAGE } from "@nodaro/render-rules"
import {
  addCaptionsEngine,
  addCaptionsRunModel,
  captionRenderTranscribes,
  defaultCaptionEngineCannotServe,
  defaultCaptionEngineCannotServeMessage,
} from "../lib/add-captions-engine.js"
import { deniedModelRejectionMessage, isModelDenied, modelRestrictionConfigured } from "../lib/surface-deny.js"
import { addCaptionsTranscribesOnNemotron, measureAddCaptionsNemotronHold, type AddCaptionsNemotronHold } from "../lib/add-captions-nemotron.js"
import { rawBodyRecord, textField } from "../lib/run-model.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { probeRefusalStatus } from "../providers/video/probe-guard.js"
import { captionsRenderLimited, readCaptionsVideoLength } from "../lib/add-captions-length.js"
import { ROUTE_MEASURE_DEADLINE_MS } from "../lib/pre-charge-probe-bounds.js"

/** Parse a stringified Transcript before normalization so this ingress behaves
 *  identically to the DAG payload-builder (which parses the stringified json
 *  handle value). A non-string passes through; unparseable → undefined → an
 *  empty (zero-word) transcript → 400. */
function safeParseJsonForTranscript(v: string): unknown {
  try {
    return JSON.parse(v)
  } catch {
    return undefined
  }
}

/**
 * The model this request RUNS on, for the guard's surface deny
 * (`CreditGuardOpts.runModel`): its transcription engine — `transcribe_provider`,
 * else the first engine this deployment offers (`addCaptionsEngine`; today's
 * default where nothing is restricted) — when the render transcribes at all,
 * which `captionsNeedTranscription` decides for the worker too. A request that
 * brings its own captions, transcript or text runs no model. Where no engine is
 * offered it answers every engine, each one withheld, so the guard refuses it.
 */
export function resolveAddCaptionsRunModel(req: FastifyRequest): string | readonly string[] | undefined {
  return addCaptionsRunModel(rawBodyRecord(req))
}

/**
 * Where the deployment restricts models, the engine a transcribing request runs
 * on is decided FIRST, before its video is measured or anything is held: an
 * engine it names that the deployment withholds, a request that names none
 * where no engine is offered, or one whose default cannot serve it (Whisper
 * for a kinetic render with no text), is refused here (403
 * `model_not_available`); a request that names none gets the first offered
 * engine written into its body,
 * so the Nemotron measure, the guard, the job and its row all see the engine
 * that runs. A deployment that restricts nothing is passed through untouched.
 */
async function decideCaptionEngineFirst(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!modelRestrictionConfigured()) return
  const body = req.body
  if (body === null || typeof body !== "object" || Array.isArray(body)) return
  const record = body as Record<string, unknown>
  if (!captionRenderTranscribes(record)) return
  const named = textField(record.transcribe_provider)
  const engine = addCaptionsEngine(named)
  if (engine === undefined) {
    return void reply.status(403).send({ error: { code: "model_not_available", message: NO_CAPTION_ENGINE_OFFERED_MESSAGE } })
  }
  if (isModelDenied(engine)) {
    return void reply.status(403).send({ error: { code: "model_not_available", message: deniedModelRejectionMessage([engine]) } })
  }
  if (named !== undefined || record.transcribe_provider !== undefined) return
  const render = {
    needsWordTimings: captionsNeedWordTimings({
      style: typeof record.style === "string" ? record.style : undefined,
      segments: Array.isArray(record.segments) ? (record.segments as Array<{ style?: string; text?: string; captions?: unknown[] }>) : undefined,
    }),
    hasFallbackText: typeof record.text === "string" && record.text.trim() !== "",
  }
  if (defaultCaptionEngineCannotServe(engine, render)) {
    return void reply.status(403).send({ error: { code: "model_not_available", message: defaultCaptionEngineCannotServeMessage(engine) } })
  }
  record.transcribe_provider = engine
}

function buildAddCaptionsCreditId(body: unknown): string {
  if (!body || typeof body !== "object") return "add-captions"
  const b = body as Record<string, unknown>
  // Price follows the RENDERER: anything that routes to Remotion (segments, a
  // kinetic style, or a styled/timed/transcribed subtitle) bills as :kinetic; a
  // plain-text subtitle on the cheap FFmpeg drawtext path bills as add-captions.
  // Same predicate the worker dispatches on (captionRoutesToRemotion) so the
  // price and the renderer can never drift.
  return captionRoutesToRemotion({
    style: typeof b.style === "string" ? b.style : undefined,
    text: typeof b.text === "string" ? b.text : undefined,
    segments: Array.isArray(b.segments) ? b.segments : undefined,
    transcript: b.transcript,
    captions: Array.isArray(b.captions) ? b.captions : undefined,
    look: b.look,
    fontFamily: b.fontFamily,
    fontWeight: b.fontWeight,
    strokeColor: b.strokeColor,
    strokeWidth: b.strokeWidth,
    uppercase: b.uppercase,
    positionY: b.positionY,
    maxWordsPerLine: b.maxWordsPerLine,
  })
    ? "add-captions:kinetic"
    : "add-captions"
}

// Optional "look" levers. A styling lever on `subtitle` is VALID — it moves that
// render from the FFmpeg drawtext burn to the Remotion SubtitleOverlay, which
// applies it (captionRoutesToRemotion). Only the levers that have no meaning at
// all outside a per-word render (KINETIC_ONLY_CAPTION_LEVER_KEYS) are REJECTED on
// a non-kinetic style rather than silently dropped — a silent no-op is the
// failure the refine below guards against.
export const addCaptionsBody = z.object({
  videoUrl: safeUrlSchema,
  text: nonBlankCaptionText.optional(),
  captions: z.array(captionInputSchema).optional(),
  // A wired upstream Transcript (from `transcribe` or `apply-edl`'s json
  // handle) used as the caption source. Object or JSON string — normalized +
  // word-checked at ingress below. The mapper (captions-mappers.ts) reshapes
  // its words into the caption list the kinetic burn-in expects.
  transcript: z.unknown().optional(),
  // Word-level (one caption per word — karaoke/word-highlight) vs grouped lines.
  // Only meaningful with a wired `transcript`; defaults to word-level.
  wordLevel: z.boolean().optional(),
  auto_transcribe: z.boolean().optional(),
  // Add Captions' own lanes (`CAPTION_TRANSCRIBE_LANES`). Its flat render price
  // covers the transcription on every lane but Nemotron 3.5 Transcribe, priced
  // by the video's length: a request that transcribes on it holds the render
  // plus the video's minutes as one charge (`measureNemotronCaptionsFirst`).
  transcribe_provider: z.enum(CAPTION_TRANSCRIBE_LANES).optional(),
  style: z.enum(ALL_CAPTION_STYLES).optional().default("subtitle"),
  position: z.enum(["bottom", "top", "center"]).optional().default("bottom"),
  fontSize: z.number().min(12).max(200).optional().default(32),
  color: z.string().optional().default("white"),
  backgroundColor: z.string().optional(),
  // Kinetic-style look levers (kinetic styles only — see KINETIC_ONLY_CAPTION_LEVER_KEYS).
  // `look` selects a named preset (outline/clean); the explicit levers below
  // override individual fields of it. An unset `look` resolves to the default
  // preset in the worker (resolveCaptionLook), so it is NOT defaulted here.
  look: z.enum(CAPTION_LOOK_IDS).optional(),
  fontFamily: z.enum(SUPPORTED_FONT_NAMES).optional(),
  fontWeight: captionFontWeightSchema.optional(),
  strokeColor: z.string().optional(),
  strokeWidth: z.number().min(0).max(40).optional(),
  highlightColor: z.string().optional(),
  uppercase: z.boolean().optional(),
  positionY: z.number().min(0).max(100).optional(),
  // Per-word motion switch for the kinetic styles (default true); rejected on
  // `subtitle` (nothing to animate) by the KINETIC_ONLY guard below.
  animate: z.boolean().optional(),
  // Cap on how many words one caption LINE (or tiktok-words page) may hold, on
  // top of the width budget / sentence end / pause rules. A STYLING lever, so
  // it is valid on `subtitle` too (it routes that render to the Remotion
  // SubtitleOverlay, which groups the lines); inert on word-pop (one word
  // always).
  maxWordsPerLine: z.number().int().min(CAPTION_MAX_WORDS_PER_LINE_MIN).max(CAPTION_MAX_WORDS_PER_LINE_MAX).optional(),
  // Optional per-segment captions: apply DIFFERENT treatments to time ranges of
  // the same video in one call (e.g. a large top intro, then a bottom body).
  segments: z.array(captionSegmentInputSchema).min(1).optional(),
  userId: z.string().uuid().optional(),
}).superRefine((v, ctx) => {
  const hasSegments = !!(v.segments && v.segments.length > 0)
  const hasTranscript = v.transcript !== undefined && v.transcript !== null
  // Need at least one caption source. auto_transcribe defaults to undefined,
  // which the worker treats as true — so absent flag = transcribe attempted.
  // With segments, a segment that carries its OWN text/captions is self-sourced.
  const hasTopLevelSource = !!(v.text || (v.captions && v.captions.length > 0) || hasTranscript || v.auto_transcribe !== false)
  const everySegmentSelfSourced = hasSegments && v.segments!.every((s) => s.text || (s.captions && s.captions.length > 0))
  if (!hasTopLevelSource && !everySegmentSelfSourced) {
    ctx.addIssue({
      code: "custom",
      message: "Provide text, captions, auto_transcribe, or give each segment its own text/captions",
    })
  }
  // The auto-transcribe lane feeds WORD timings to a KINETIC render, so a
  // transcription provider that cannot produce them has nothing to give that
  // render. (A `subtitle` is fine on any lane — the worker asks it for phrase
  // segments instead.) For the kinetic pair the worker SKIPS the vendor call
  // entirely (it would only earn `transcribe()`'s refusal) and falls through to
  // its text / no-source ladder — so the request is only impossible when
  // transcription is the ONLY caption source this render could have. Reject
  // exactly that case at ingress; anything the worker can still render must pass.
  // Four conditions, all required:
  //   1. the render actually needs word timings — a kinetic style, or a segment
  //      that falls back to the shared transcript and is kinetic itself. A
  //      `subtitle` does NOT: it draws whole lines, and the worker asks the lane
  //      for phrase segments instead. Shared with the worker
  //      (`captionsNeedWordTimings`) so ingress and render cannot disagree;
  //   2. transcription actually runs — MIRRORS the worker's own `needTranscribe`
  //      (workers/handlers/ffmpeg.ts): captions[] or a wired transcript replace
  //      it, `auto_transcribe: false` disables it, a static text block IS the
  //      caption (`isStaticTextCaptionSource`, the shared predicate both sides
  //      call so they cannot drift), and with segments it only runs when some
  //      segment needs the shared transcript. On a KINETIC style `text` does NOT
  //      disable transcription — there it is the FALLBACK source (condition 3),
  //      used whenever the transcription produced no words or was skipped;
  //   3. there is no `text` to fall back to. With `text`, a skipped/word-less
  //      transcription still renders — on a subtitle as the caller's own block,
  //      on a kinetic style as evenly-spaced synthetic captions off that text,
  //      which is what this node did before word timings existed. Rejecting it
  //      would break a previously-working call;
  //   4. the caller explicitly named a provider that can't do word timings.
  //      An absent provider is fine: the worker defaults to a capable lane.
  if (v.transcribe_provider && !TRANSCRIBE_PROVIDER_CAPABILITIES[v.transcribe_provider].wordTimestamps) {
    const needsWordTimings = captionsNeedWordTimings({ style: v.style, segments: v.segments })
    const someSegmentNeedsShared =
      hasSegments && v.segments!.some((s) => !(s.text || (s.captions && s.captions.length > 0)))
    const willTranscribe =
      !isStaticTextCaptionSource(v) &&
      !(v.captions && v.captions.length > 0) &&
      !hasTranscript &&
      v.auto_transcribe !== false &&
      (!hasSegments || someSegmentNeedsShared)
    if (needsWordTimings && willTranscribe && !v.text) {
      ctx.addIssue({
        code: "custom",
        path: ["transcribe_provider"],
        message:
          `"${v.transcribe_provider}" does not return word timestamps, and this render has no other ` +
          `caption source — use ${CAPTION_WORD_TIMED_LANES.join(" or ")}, or supply ` +
          `text/captions/transcript instead`,
      })
    }
  }
  // Segments must be non-overlapping (each renders its own overlay; overlapping
  // ranges would draw two captions at once).
  if (hasSegments) {
    const overlap = findSegmentOverlap(v.segments!)
    if (overlap) ctx.addIssue({ code: "custom", path: ["segments"], message: overlap })
  }
  // `highlightColor` and `animate` are meaningless on `subtitle` (no spoken-word
  // cursor to colour, no motion to switch off), so reject them on it. The STYLING
  // levers are NO LONGER rejected — a subtitle carrying one routes to the Remotion
  // SubtitleOverlay (captionRoutesToRemotion), which applies it. The key list is
  // shared (KINETIC_ONLY_CAPTION_LEVER_KEYS) so it stays in step with the frontend
  // strip; iterating `v[k]` also makes tsc fail if a key isn't a field of this
  // body (totality guard). A wired transcript on `subtitle` is now VALID (it
  // routes to Remotion and renders as timed phrase lines) — no rejection.
  if (!hasSegments && !isKineticCaptionStyle(v.style)) {
    for (const k of KINETIC_ONLY_CAPTION_LEVER_KEYS) {
      if (v[k] !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: [k],
          message: `${k} only applies to the kinetic caption styles (word-highlight, karaoke, tiktok-words, word-pop, bouncy); the "${v.style}" style ignores it`,
        })
      }
    }
  }
})

/**
 * What `measureNemotronCaptionsFirst` decided for a request that transcribes on
 * Nemotron 3.5 Transcribe: the per-minute hold, or none (the render's own
 * price: the transcription is relayed to the cloud, which bills it itself).
 * Kept beside the request, never on its body, so no caller can name a hold.
 */
const nemotronHolds = new WeakMap<FastifyRequest, { readonly hold?: AddCaptionsNemotronHold }>()

/**
 * Add Captions on Nemotron 3.5 Transcribe is ONE charge, the render plus the
 * video's minutes (decided 2026-11-13), so a request that will transcribe on it
 * has its video measured BEFORE the credit guard, by the Transcribe node's
 * rule (an https link to a public host, the SSRF guard first, a video over 60
 * minutes refused; its size is not judged, as the worker sends only the audio
 * track): refused with nothing held, or held at
 * `add-captions:kinetic:nemotron:<N>m` (60 minutes when its length cannot be
 * read), which the render worker settles at the minutes KIE decoded. Every
 * other request passes through untouched (validated in the handler, as before).
 */
async function measureNemotronCaptionsFirst(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  // The body's `userId` says nothing about the engine or the video (the handler
  // ignores it for the authenticated user, and refuses a malformed one itself),
  // so it never decides whether the video is measured.
  const { userId: _bodyUserId, ...body } = (req.body ?? {}) as Record<string, unknown>
  const parsed = addCaptionsBody.safeParse(body)
  if (!parsed.success || !addCaptionsTranscribesOnNemotron(parsed.data)) return
  const measured = await measureAddCaptionsNemotronHold(parsed.data, (err) => {
    req.log.warn({ err }, "add-captions (nemotron): ffprobe could not read the length; holding 60 minutes")
  })
  if (!measured.ok) {
    return void reply.status(probeRefusalStatus(measured.code)).send({ error: { code: measured.code, message: measured.message } })
  }
  nemotronHolds.set(req, measured.hold ? { hold: measured.hold } : {})
}

/**
 * The credit guard's `beforePricing` step (decided 2026-11-22): a caption the
 * Remotion render draws takes a video of at most 5 minutes, read before
 * anything is held (lib/add-captions-length.ts); a longer one, or one whose
 * length cannot be read, is refused with nothing held. A plain-text subtitle,
 * and a body the handler's schema refuses, pass through unread.
 */
export async function addCaptionsLengthStep(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const { userId: _bodyUserId, ...body } = (req.body ?? {}) as Record<string, unknown>
  const parsed = addCaptionsBody.safeParse(body)
  if (!parsed.success || !captionsRenderLimited(parsed.data)) return
  const read = await readCaptionsVideoLength(parsed.data.videoUrl, (err) => {
    req.log.warn({ err }, "add-captions: the video's length could not be read; refusing the run")
  }, { deadlineAt: Date.now() + ROUTE_MEASURE_DEADLINE_MS })
  if (!read.ok) {
    return void reply.status(probeRefusalStatus(read.code)).send({ error: { code: read.code, message: read.message } })
  }
}

/** The id a request is checked and held on: a Nemotron run's per-minute hold, else the renderer's row. One for the guard and the reservation. */
function addCaptionsCreditIdOf(req: FastifyRequest, body: unknown): string {
  return nemotronHolds.get(req)?.hold?.creditId ?? buildAddCaptionsCreditId(body)
}

export async function addCaptionsRoutes(app: FastifyInstance) {
  app.post("/v1/add-captions", { config: { slowRoute: true },
    preHandler: [
      decideCaptionEngineFirst,
      measureNemotronCaptionsFirst,
      creditGuard((req) => addCaptionsCreditIdOf(req, req.body), { runModel: resolveAddCaptionsRunModel, beforePricing: addCaptionsLengthStep }),
    ],
  }, async (req, reply) => {
    const parsed = addCaptionsBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { userId: _bodyUserId, ...restData } = parsed.data
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // Validate the wired transcript at ingress (apply-edl's rule) so we never
    // reserve credits for a render that would die producing an empty caption
    // plan. Two distinct failures: a non-JSON input (someone wired a text/media
    // pip into the json handle) vs a genuinely empty transcript.
    if (parsed.data.transcript !== undefined && parsed.data.transcript !== null) {
      const t = parsed.data.transcript
      const raw = typeof t === "string" ? safeParseJsonForTranscript(t) : t
      if (typeof t === "string" && raw === undefined) {
        return reply.status(400).send({
          error: { code: "invalid_transcript", message: "transcript input is not JSON — wire the Transcript (json) output" },
        })
      }
      if (normalizeTranscript(raw).words.length === 0) {
        return reply.status(400).send({
          error: { code: "invalid_transcript", message: "transcript has no words to caption" },
        })
      }
    }

    // Never unmeasured past the preHandler; refused rather than held at the plain render if it ever were.
    const nemotron = nemotronHolds.get(req)
    if (addCaptionsTranscribesOnNemotron(parsed.data) && nemotron === undefined) {
      return reply.status(400).send({ error: { code: "validation_error", message: "The video's length was not measured" } })
    }
    const modelIdentifier = addCaptionsCreditIdOf(req, parsed.data)
    // Nemotron: the per-minute id the run holds and the measured length (when
    // read), on the job and for the worker, whose render settles against them.
    const measured = nemotron?.hold
      ? {
          bucketKey: nemotron.hold.creditId,
          ...(nemotron.hold.durationSec !== undefined ? { duration_seconds: nemotron.hold.durationSec } : {}),
        }
      : {}

    const mcpClient = extractMcpClient(req.body)
    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: { ...buildJobInputData(parsed.data, "add-captions"), ...measured },
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    // Reserve credits
    const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("add-captions", { jobId: job.id, ...restData, ...measured, usageLogId }))
    if (reply.sent) return
    return { jobId: job.id }
  })
}
