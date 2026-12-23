/**
 * A video as a reference for an image model (Nano Banana 3, decided
 * 2026-12-23): the check every server path runs before anything is held —
 * the routes' preHandler (`POST /v1/generate-image`, `POST /v1/image-to-image`)
 * and the workflow run (node-executor, before its reservation).
 *
 * The rule itself is `@nodaro/shared`'s (`imageVideoReferenceProblem`): what
 * the request states (the models, how many videos, a mask, a YouTube page) is
 * judged first, for free; then the one video is read ONCE, through the guarded
 * ffprobe every link is read with (`readProbeSource`: the SSRF guard, the
 * own-storage fallback), and its container, length, size and picture are
 * judged. A read that could not run, or ran out of time, is the retryable 503
 * every measuring route answers (`probeLinkRefusal`); a file that cannot be
 * read is a 400. Nothing is charged on any refusal.
 */
import type { FastifyReply, FastifyRequest } from "fastify"
import { imageVideoReferenceProblem, type ImageVideoReferenceFile } from "@nodaro/shared/model-catalog"
import { readProbeSource } from "../providers/video/ffmpeg-utils.js"
import { probeLinkRefusal, probeRefusalStatus } from "../providers/video/probe-guard.js"
import { PRE_CHARGE_PROBE_TIMEOUT_MS } from "./pre-charge-probe-bounds.js"
import { safeUrlSchema } from "./url-validator.js"

/** A refusal of a run's video reference: its HTTP status, code and sentence. */
export interface ImageVideoReferenceRefusal {
  readonly status: number
  readonly code: string
  readonly message: string
}

/**
 * Read a video reference's container, length, size and whether it carries a
 * picture, in ONE guarded ffprobe call. A cover image (an audio file's
 * artwork) is not a picture. A field the file does not declare is absent.
 */
export async function probeImageVideoReference(url: string, opts: { readonly timeoutMs?: number } = {}): Promise<ImageVideoReferenceFile> {
  const timeoutMs = opts.timeoutMs ?? PRE_CHARGE_PROBE_TIMEOUT_MS
  const output = await readProbeSource(url, (input, probe) => probe.run([
    "-v", "error",
    ...probe.inputArgs,
    "-show_entries", "format=format_name,duration,size:stream=codec_type,width,height:stream_disposition=attached_pic",
    "-of", "json",
    input,
  ], { timeoutMs }), { downloadTimeoutMs: timeoutMs })
  const parsed = JSON.parse(output) as {
    format?: { format_name?: string; duration?: string; size?: string }
    streams?: Array<{ codec_type?: string; width?: number; height?: number; disposition?: { attached_pic?: number } }>
  }
  const formatNames = (parsed.format?.format_name ?? "").split(",").map((n) => n.trim()).filter((n) => n.length > 0)
  const durationSec = parseFloat(parsed.format?.duration ?? "")
  const sizeBytes = Number(parsed.format?.size ?? "")
  const hasPicture = (parsed.streams ?? []).some((s) => s.codec_type === "video" && (s.width ?? 0) > 0 && (s.height ?? 0) > 0 && s.disposition?.attached_pic !== 1)
  return {
    formatNames,
    hasPicture,
    ...(Number.isFinite(durationSec) && durationSec > 0 ? { durationSec } : {}),
    ...(Number.isFinite(sizeBytes) && sizeBytes > 0 ? { sizeBytes } : {}),
  }
}

const UNREADABLE = "Could not read the video reference. The file may be damaged or not a video. Nothing was charged."
const BAD_LINK = "The video reference must be a public http(s) link to a video file. Nothing was charged."

/** The video links a body carries in `referenceVideoUrls`, or undefined when it carries none (or not as a list of links). */
export function referenceVideoUrlsOf(body: unknown): string[] | undefined {
  const raw = body !== null && typeof body === "object" ? (body as { referenceVideoUrls?: unknown }).referenceVideoUrls : undefined
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  return raw.filter((u): u is string => typeof u === "string")
}

/**
 * Why a run cannot use its video reference, or undefined when it can (or has
 * none). `models`: every model the run uses. `masked`: the run sends an
 * inpainting mask of the model's own (Modify Image, `/v1/image-to-image`).
 * Reads the video once, only after everything the request states has passed.
 */
export async function imageVideoReferenceRefusal(args: {
  readonly models: readonly (string | undefined)[]
  readonly videoUrls: readonly string[] | undefined
  readonly masked?: boolean
  /** Told the read's failure before it is classified (the caller's log). */
  readonly onProbeFailure?: (err: unknown) => void
}): Promise<ImageVideoReferenceRefusal | undefined> {
  const videoUrls = args.videoUrls ?? []
  if (videoUrls.length === 0) return undefined
  const stated = imageVideoReferenceProblem({ models: args.models, videoUrls, masked: args.masked })
  if (stated) return { status: 400, ...stated }
  // One video by now (the rule refuses more), on models that all take it.
  const url = videoUrls[0]!.trim()
  if (!safeUrlSchema.safeParse(url).success) return { status: 400, code: "invalid_video_reference_url", message: BAD_LINK }
  let file: ImageVideoReferenceFile
  try {
    file = await probeImageVideoReference(url)
  } catch (err) {
    args.onProbeFailure?.(err)
    const refused = probeLinkRefusal(err)
    if (refused) return { status: probeRefusalStatus(refused.code), code: refused.code, message: refused.message }
    return { status: 400, code: "video_reference_unreadable", message: UNREADABLE }
  }
  const problem = imageVideoReferenceProblem({ models: args.models, videoUrls, masked: args.masked, file })
  return problem ? { status: 400, ...problem } : undefined
}

/**
 * The routes' preHandler, ahead of the credit check: refuses a request whose
 * video reference its run cannot use, with the rule's sentence, before
 * anything is held. `runModels`: every model the request runs (read from the
 * raw body, as the credit check reads it); `masked`: whether it sends the
 * model's own mask.
 */
export function imageVideoReferencePreHandler(opts: {
  readonly runModels: (body: Record<string, unknown>, req: FastifyRequest) => readonly (string | undefined)[] | undefined
  readonly masked?: (body: Record<string, unknown>) => boolean
}) {
  return async function refuseUnusableVideoReference(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
    const body = req.body
    if (body === null || typeof body !== "object" || Array.isArray(body)) return
    const videoUrls = referenceVideoUrlsOf(body)
    if (!videoUrls) return
    const record = body as Record<string, unknown>
    const models = opts.runModels(record, req)
    // Models the body names wrongly are the body check's to refuse.
    if (!models) return
    const refusal = await imageVideoReferenceRefusal({
      models,
      videoUrls,
      masked: opts.masked?.(record) ?? false,
      onProbeFailure: (err) => req.log.warn({ err }, "[image-video-reference] could not read the video reference"),
    })
    if (refusal) return reply.status(refusal.status).send({ error: { code: refusal.code, message: refusal.message } })
  }
}

/**
 * The workflow run's stated check (payload-builder, before any job row is
 * kept): the video links wired into an image node, held to the rule on what
 * the run states — its models (`models`: the model it runs and, on a node set
 * to several, every one of them), how many videos, a mask, a YouTube page.
 * Throws the rule's sentence for a run it refuses; returns the links to send
 * (undefined for none). The file itself is read by node-executor before the
 * reservation (`imageVideoReferenceRefusal`).
 */
export function wiredImageVideoReferences(args: {
  readonly models: readonly (string | undefined)[]
  readonly videoUrls: unknown
  readonly masked?: boolean
}): string[] | undefined {
  const videoUrls = Array.isArray(args.videoUrls)
    ? args.videoUrls.filter((u): u is string => typeof u === "string" && u.trim().length > 0).map((u) => u.trim())
    : []
  if (videoUrls.length === 0) return undefined
  const problem = imageVideoReferenceProblem({ models: args.models, videoUrls, masked: args.masked })
  if (problem) throw Object.assign(new Error(problem.message), { errorCode: problem.code })
  return videoUrls
}
