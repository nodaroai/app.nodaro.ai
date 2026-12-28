import { useCallback } from "react"
import { useQuery } from "@tanstack/react-query"
import { getJobStatus, type Job } from "@/lib/api"
import { queryKeys } from "@/lib/query-keys"
import { nonEmptyString } from "@/lib/utils"
import { isValidUuid } from "@/lib/uuid"
import { hasVideoSoundSwitch, videoSoundAsked, videoSoundPatch } from "@/lib/video-sound"
import { useReadOnlyCanvas } from "@/components/nodes/read-only-canvas-context"
import { kling26SoundOn, kling3NodeRun, kling3SizePatch, klingSoundPatch } from "@/components/editor/config-panels/kling-settings"
import { KLING_3_PROVIDER, listedSeedanceTaskType, supportsReferenceTaskType, type Kling3Mode, type SeedanceReferenceTaskType } from "@nodaro/shared/models"

/**
 * The generation config that produced a single output, read back from the
 * job that created it. The backend persists the full user-submitted body in
 * `jobs.input_data` (see `buildJobInputData`) precisely so "what config
 * produced this result" can be reconstructed later by `jobId` — every
 * `GeneratedResult` carries that `jobId`. This is the single source of truth;
 * we never duplicate it onto the result object.
 */
export interface ResultGenerationSettings {
  readonly provider?: string
  readonly aspectRatio?: string
  readonly resolution?: string
  /** Image Collage layout ("smart" | "grid"). Absent on other node types. */
  readonly layout?: string
  /** Image Collage storyboard mode — 1-based badges. Absent on other node types. */
  readonly numbered?: boolean
  readonly quality?: string
  readonly seed?: number
  readonly renderingSpeed?: string
  readonly styleType?: string
  readonly expandPrompt?: boolean
  // Video-specific generation params. Image jobs never record these, so they
  // stay undefined there and the shared patch-builder simply skips them.
  readonly duration?: number
  readonly videoSize?: string
  /** The sound the run asked its model for; undefined when it asked for none and had the model's own. */
  readonly generateAudio?: boolean
  /** The size a Kling 3.0 run rendered, and whether its clip was made of
   *  shots; the sound of a Kling 2.6 or Kling 3.0 run. Set for every such run:
   *  a job records a size and a sound only when its node had them set, and
   *  rendered the model's own otherwise. Absent for every other model. */
  readonly kling3Size?: Kling3Mode
  readonly kling3FromShots?: boolean
  readonly klingSound?: boolean
  /** Seedance 2.5's reference task type, for a model that takes it: the type
   *  the run declared, or `"auto"` when it declared none — a draft's as any
   *  other run's, since a draft declares as any other run does. Absent for
   *  every other model (and every image result). Re-applied with the ratio and
   *  length, so applying a past run reproduces it. */
  readonly referenceTaskType?: SeedanceReferenceTaskType
  /** A Seedance 2.5 DRAFT (480p) — display-only (the tile's "Draft" badge);
   *  never re-applied, since the node's Draft toggle is its own setting. */
  readonly draft?: boolean
  /** A non-fatal notice code on the result's job (`output_data.warningCode`),
   *  e.g. `draft_audio_not_reapplied` on a Seedance 2.5 HD finalize whose
   *  draft audio could not be re-applied. Display-only. */
  readonly warningCode?: string
  /** The user-typed prompt template (pre-resolution), mirrored to `userPrompt`
   *  by the backend. Falls back to the assembled `prompt` for older jobs. This
   *  is what gets restored to the node (it re-resolves on the next run). */
  readonly prompt?: string
  /** The FINAL assembled prompt actually sent to the provider (post-resolution:
   *  cinematography hints, identity clauses, resolved @-mentions, style, etc.).
   *  Display-only — used to show "what was actually used". */
  readonly finalPrompt?: string
  readonly negativePrompt?: string
}

/**
 * The task type a job ran with, for a model that takes one (`"auto"` = none
 * declared). A draft is read as any other run: it declares as one does.
 */
function recordedTaskType(provider: string | undefined, recorded: unknown): SeedanceReferenceTaskType | undefined {
  if (!supportsReferenceTaskType(provider)) return undefined
  return listedSeedanceTaskType(provider, recorded) ?? "auto"
}

/** The sound a job asked its model for, by the run's own reading of the names it recorded. */
function recordedSound(provider: string | undefined, input: Readonly<Record<string, unknown>>): boolean | undefined {
  if (hasVideoSoundSwitch(provider)) return videoSoundAsked(provider, input)
  // boolean — `false` is a real value (audio explicitly off), so guard on type.
  return typeof input.generateAudio === "boolean" ? input.generateAudio : undefined
}

export function selectSettings(job: Job): ResultGenerationSettings {
  const d = (job.input_data ?? {}) as Record<string, unknown>
  // What a Kling 3.0 run rendered, by the run's own reading of its job: its size, and its clip's length and sound.
  const kling3 = d.provider === KLING_3_PROVIDER ? kling3NodeRun(d) : undefined
  const str = nonEmptyString
  return {
    provider: str(d.provider),
    aspectRatio: str(d.aspectRatio),
    resolution: str(d.resolution),
    layout: str(d.layout),
    // boolean — `false` is a real value (numbering explicitly off), so guard on type.
    numbered: typeof d.numbered === "boolean" ? d.numbered : undefined,
    quality: str(d.quality),
    seed: typeof d.seed === "number" ? d.seed : undefined,
    renderingSpeed: str(d.renderingSpeed),
    styleType: str(d.styleType),
    expandPrompt: typeof d.expandPrompt === "boolean" ? d.expandPrompt : undefined,
    duration: kling3 ? kling3.clip.durationSec : typeof d.duration === "number" ? d.duration : undefined,
    videoSize: str(d.videoSize),
    generateAudio: recordedSound(str(d.provider), d),
    kling3Size: kling3?.mode,
    kling3FromShots: kling3?.clip.fromShots,
    klingSound: d.provider === "kling" ? kling26SoundOn(d) : kling3?.clip.sound,
    referenceTaskType: recordedTaskType(str(d.provider), d.referenceTaskType),
    draft: d.draft === true ? true : undefined,
    warningCode: str((job.output_data ?? {}).warningCode),
    prompt: str(d.userPrompt) ?? str(d.prompt),
    finalPrompt: str(d.prompt) ?? str(d.userPrompt),
    negativePrompt: str(d.negativePrompt),
  }
}

/**
 * Fetch the immutable generation config for a completed result's job, keyed by
 * `jobId`. The config never changes once a job completes, so it's cached
 * indefinitely (one fetch per distinct job, shared across consumers).
 */
export function useResultGenerationSettings(
  jobId: string | undefined,
  opts: { readonly enabled?: boolean } = {},
) {
  return useResultJob(jobId, selectSettings, opts)
}

/**
 * Any reading of the input the job that created a result ran with (its
 * `jobs.input_data`), by `jobId`: the same cached lookup as
 * {@link useResultGenerationSettings}, read through the caller's own `select`
 * (a module-level function, so the reading is computed once per job). E.g.
 * the object names a Segment Objects take was made with. Undefined while the
 * job is unknown: loading, a failed read, a view-only canvas, a synthetic id.
 */
export function useResultJobInput<T>(
  jobId: string | undefined,
  select: (input: Readonly<Record<string, unknown>>) => T,
  opts: { readonly enabled?: boolean } = {},
): T | undefined {
  const pick = useCallback((job: Job) => select((job.input_data ?? {}) as Record<string, unknown>), [select])
  return useResultJob(jobId, pick, opts).data
}

/**
 * Any reading of what the job that created a result recorded about its own
 * run (its `jobs.output_data`), by `jobId`: the same cached lookup as
 * {@link useResultJobInput} (one fetch per job, whichever it reads), through
 * the caller's own module-level `select`. E.g. how many cutouts a Segment
 * Objects take's model returned. Undefined while the job is unknown.
 */
export function useResultJobOutput<T>(
  jobId: string | undefined,
  select: (output: Readonly<Record<string, unknown>>) => T,
  opts: { readonly enabled?: boolean } = {},
): T | undefined {
  const pick = useCallback((job: Job) => select((job.output_data ?? {}) as Record<string, unknown>), [select])
  return useResultJob(jobId, pick, opts).data
}

function useResultJob<T>(
  jobId: string | undefined,
  select: (job: Job) => T,
  opts: { readonly enabled?: boolean },
) {
  // A view-only canvas may be open to someone signed out: a job belongs to
  // its owner, so it is never asked about there.
  const readOnly = useReadOnlyCanvas()
  return useQuery({
    queryKey: queryKeys.jobs.detail(jobId ?? ""),
    // Only real backend jobs (UUIDs) have settings to fetch. Synthetic result
    // ids (Filerobot edits = `image-edit-<ts>`, imported/refined uploads, etc.)
    // are never persisted jobs → guarding here stops the GET /v1/jobs/:id 404
    // spam on every load of such a result. See lib/uuid.ts. A caller that
    // only reads a field some results can carry passes `enabled: false` for
    // the rest, so they never pay the lookup.
    enabled: !readOnly && (opts.enabled ?? true) && !!jobId && isValidUuid(jobId),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: 1,
    queryFn: () => getJobStatus(jobId as string),
    select,
  })
}

/**
 * Build the node-data patch that re-applies a result's generation settings to
 * its Generate Image / Generate Video node. Only generation *parameters* are
 * restored — never the reference/character wiring (that's graph-edge-derived,
 * not node config). Image-only fields (renderingSpeed/styleType/expandPrompt)
 * and video-only fields (duration/videoSize/generateAudio/referenceTaskType) coexist here: each
 * is gated on `!== undefined`, so a job only restores what it actually recorded.
 *
 * `providers` is cleared so a stale multi-provider cohort can't override the
 * single restored `provider`. With `includePrompt`, the user-typed prompt and
 * negative prompt are also restored.
 */
export function buildAppliedConfigPatch(
  s: ResultGenerationSettings,
  opts: { readonly includePrompt: boolean },
): Record<string, unknown> {
  const patch: Record<string, unknown> = { providers: undefined }
  if (s.provider !== undefined) patch.provider = s.provider
  if (s.aspectRatio !== undefined) patch.aspectRatio = s.aspectRatio
  if (s.resolution !== undefined) patch.resolution = s.resolution
  if (s.quality !== undefined) patch.quality = s.quality
  if (s.seed !== undefined) patch.seed = s.seed
  if (s.renderingSpeed !== undefined) patch.renderingSpeed = s.renderingSpeed
  if (s.styleType !== undefined) patch.styleType = s.styleType
  if (s.expandPrompt !== undefined) patch.expandPrompt = s.expandPrompt
  if (s.duration !== undefined) patch.duration = s.duration
  if (s.videoSize !== undefined) patch.videoSize = s.videoSize
  // Written as a choice, so a sound another model left on the node is not read in its place. A run that asked for
  // none had the model's own: the node asks for none either.
  if (hasVideoSoundSwitch(s.provider)) Object.assign(patch, videoSoundPatch(s.generateAudio))
  else if (s.generateAudio !== undefined) patch.generateAudio = s.generateAudio
  // In the settings a Kling run reads first, so they win over the ones the node has.
  if (s.kling3Size !== undefined) Object.assign(patch, kling3SizePatch(s.kling3Size))
  if (s.klingSound !== undefined) Object.assign(patch, klingSoundPatch(s.klingSound))
  // A clip that was not made of shots: with multi-shot left on, the node would run its own shots, with sound, and
  // read neither this length nor this sound. Its shots stay on it.
  if (s.kling3FromShots === false) patch.multiShot = false
  // Seedance 2.5: the declared type comes back with the ratio and length it ran
  // at; a run that declared none sets the node back to Auto (the key removed).
  // A draft result restores its choice like any other result.
  if (s.referenceTaskType !== undefined) patch.referenceTaskType = s.referenceTaskType === "auto" ? undefined : s.referenceTaskType
  // A result from a model that takes no task type moves the node onto that
  // model: a choice left on it would come back, unseen, on a switch back.
  else if (s.provider !== undefined && !supportsReferenceTaskType(s.provider)) patch.referenceTaskType = undefined
  if (opts.includePrompt) {
    patch.prompt = s.prompt ?? ""
    patch.negativePrompt = s.negativePrompt ?? ""
  }
  return patch
}
