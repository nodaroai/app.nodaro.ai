import { AUDIO_PRODUCER_TYPES, DYNAMIC_PRODUCER_TYPES, IMAGE_PRODUCER_TYPES, VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { supabase } from "../supabase.js"
import { TRASHED_JOB_COLUMN } from "../public-job-data.js"
import { RESTRICTED_ASSET_COLUMN } from "../content-restrictions-column.js"

/** The media kinds an asset id resolves to. */
export type AssetKind = "image" | "video" | "audio"

interface ResolveOpts {
  assetId: string | null | undefined
  userId: string
  expectedKind: AssetKind
}

/**
 * Job names that produce an IMAGE in `output_data.imageUrl`.
 * Mirrors `IMAGE_JOBS` in `routes/gallery.ts` plus generators (character/
 * location/object/creature) that the MCP plan exposes via image_asset_id, plus
 * `extract-frame` (FFmpeg job that emits an imageUrl).
 */
const IMAGE_TYPES = new Set<string>([
  "generate-image",
  "edit-image",
  "image-to-image",
  "generate-character",
  "generate-character-asset",
  "generate-object",
  "generate-object-asset",
  "generate-creature",
  "generate-creature-asset",
  "generate-location",
  "generate-location-asset",
  "extract-frame",
  "image-overlay",
  "image-collage",
  "image-edit",
])

/**
 * Job names that produce a VIDEO in `output_data.videoUrl`.
 * Includes generation, editing, and FFmpeg post-processing jobs that
 * v1.1 verbs accept as `video_asset_id`.
 */
const VIDEO_TYPES = new Set<string>([
  "image-to-video",
  "text-to-video",
  "generate-video",
  "generate-video-pro",
  "edit-video-pro",
  "video-to-video",
  "lip-sync",
  "motion-transfer",
  "extend-video",
  "combine-videos",
  "add-captions",
  "video-upscale",
  "merge-video-audio",
  "resize-video",
  "trim-video",
  "fade-video",
  "video-overlay",
  "video-mask",
  "mask-composite",
  "loop-video",
  "transcode-video",
  "speech-to-video",
  // UGC Clip: one rendered clip of a UGC video (a plugin job; `videoUrl` on completion).
  "ugc-clip",
  // Video Remake (and a trend run, which is one) and its Full Quality version: `videoUrl` on completion.
  "cast-swap",
  "cast-swap-full-quality",
])

/**
 * Job names that produce an AUDIO file in `output_data.audioUrl`.
 */
/** Dual-mode generators: audio in → audio out; video in → video out (+ audio
 *  sidecar). Their job_type alone cannot decide the media kind — the run does. */
const DUAL_MODE_TYPES = new Set<string>(["voice-changer", "voice-changer-pro", "dubbing", "pitch-tempo"])

const AUDIO_TYPES = new Set<string>([
  "text-to-speech",
  "generate-music",
  "text-to-audio",
  "suno-generate",
  "suno-cover",
  "suno-extend",
  "text-to-dialogue",
  "voice-changer",
  "voice-changer-pro",
  "dubbing",
  "voice-remix",
  "voice-design",
  "audio-isolation",
  "audio-separation",
  "audio-fx",
  "trim-audio",
  "mix-audio",
  "combine-audio",
  "extract-youtube-audio",
])

/**
 * Whether a job of this type can be the media asked for. A job type is taken
 * for a kind when the list above names it OR when the shared producer set of
 * that kind does (the set the canvas and the workflow engine read, which every
 * new node joins): a node added there is accepted here with no second list to
 * remember. A type whose output is decided by the run (the dual-mode types
 * above, and the shared dynamic producers) is accepted for any kind it can
 * give. The type only admits the job: the URL field read from its
 * `output_data` is what decides, so a job without that media still fails.
 */
export function jobTypeGives(jobType: string, kind: AssetKind): boolean {
  const listed = kind === "image" ? IMAGE_TYPES : kind === "video" ? VIDEO_TYPES : AUDIO_TYPES
  const produced = kind === "image" ? IMAGE_PRODUCER_TYPES : kind === "video" ? VIDEO_PRODUCER_TYPES : AUDIO_PRODUCER_TYPES
  if (listed.has(jobType) || produced.has(jobType) || DYNAMIC_PRODUCER_TYPES.has(jobType)) return true
  return DUAL_MODE_TYPES.has(jobType) && kind !== "image"
}

/**
 * Resolve a Nodaro asset id to the URL of its media.
 *
 * Looks up `jobs` first (generations) and falls back to `assets` (uploads)
 * — this lets MCP verbs accept BOTH a generated job's id and an uploaded
 * asset's id under the same `*_asset_id` parameter, so users can pipe a
 * `browse_uploads` result straight into modify_image / animate_image / etc.
 *
 * v1.1 MCP verbs also accept a direct URL (`image_url` / `video_url`); the
 * resolver returns null for null/empty input so callers can `??` the URL.
 *
 * Per-user enforcement: jobs and assets are both scoped by `user_id`;
 * caller can only resolve their own ids. Media-kind validation: jobs use
 * `job_type` (mapped via the type sets above) and assets use `type`
 * (`image|video|audio` directly).
 */
export async function resolveAssetId(opts: ResolveOpts): Promise<string | null> {
  const { assetId, userId, expectedKind } = opts
  if (!assetId || assetId.length === 0) return null

  // 1. Try jobs (generations) first — most common case for v1.1 verbs.
  // trash-read: the row's deleted_at is checked in code just below (a job in the Trash is no asset).
  const jobResult = await supabase
    .from("jobs")
    .select(`id, user_id, job_type, output_data, ${TRASHED_JOB_COLUMN}`)
    .eq("id", assetId)
    .maybeSingle()
  if (jobResult.error) throw new Error(`Failed to resolve asset: ${jobResult.error.message}`)
  // A job in the Trash is no asset: it reads as an id that names nothing.
  const found = jobResult.data as Record<string, unknown> | null
  if (found && found[TRASHED_JOB_COLUMN] == null) {
    const job = found as { user_id: unknown; job_type: unknown; output_data: unknown }
    if (job.user_id !== userId) {
      throw new Error("forbidden: asset belongs to a different user")
    }
    const jobType = job.job_type as string | null
    // Dual-mode types (voice-changer / voice-changer-pro / dubbing) deliver
    // audio OR video depending on the run — accept them for either expected
    // kind and let the output_data field check below be the real validator
    // (a video-mode row carries videoUrl + the audio sidecar; an audio-mode
    // row asked for as video fails honestly on the missing videoUrl).
    if (!jobType || !jobTypeGives(jobType, expectedKind)) {
      throw new Error(`expected ${expectedKind}, got job of type ${jobType ?? "unknown"}`)
    }
    const outputData = (job.output_data ?? {}) as Record<string, unknown>
    const urlField =
      expectedKind === "image" ? "imageUrl" : expectedKind === "video" ? "videoUrl" : "audioUrl"
    const url = outputData[urlField]
    if (typeof url !== "string" || url.length === 0) {
      throw new Error(`Asset ${assetId} has no ${urlField} yet`)
    }
    return url
  }

  // 2. Fall back to assets (uploads). The `assets.type` column stores the
  // media kind directly (image / video / audio) — no job_type mapping
  // needed. The R2 url is on `r2_url`.
  // restricted-read: the column is read and a restricted file resolves as one that does not exist, below
  const assetResult = await supabase
    .from("assets")
    // fileless-read: a lookup by id; a row with no address is an error, below
    .select(`id, user_id, type, r2_url, ${RESTRICTED_ASSET_COLUMN}`)
    .eq("id", assetId)
    .maybeSingle()
  if (assetResult.error) {
    throw new Error(`Failed to resolve asset: ${assetResult.error.message}`)
  }
  if (!assetResult.data || (assetResult.data as { restricted_at?: string | null }).restricted_at) {
    throw new Error(`Asset ${assetId} not found`)
  }
  const asset = assetResult.data
  if (asset.user_id !== userId) {
    throw new Error("forbidden: asset belongs to a different user")
  }
  const assetKind = asset.type as string | null
  if (assetKind !== expectedKind) {
    throw new Error(`expected ${expectedKind}, got upload of type ${assetKind ?? "unknown"}`)
  }
  const r2Url = asset.r2_url as string | null
  if (!r2Url) {
    throw new Error(`Asset ${assetId} has no url`)
  }
  return r2Url
}
