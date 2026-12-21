/**
 * The trend catalog's model.
 *
 * A trend is a ready-made Cast Swap recipe: a source clip, its slots (the
 * people, pets, products and place a user replaces) and its prompt parts. A
 * trend row (`trends`) carries the catalog fields; each version
 * (`trend_versions`) is a full `TrendVersionData` snapshot. Users only ever
 * see a trend's published version.
 *
 * HIDDEN: the uploaded `source` clip (its `videoUrl`, length and size),
 * `TrendSlot.roleName` and `previewRoleName`, `references` (their `line` and
 * `previewLine` too), `trendPrompt`, `prePrompt`, `previewTrendPrompt`,
 * `previewPrePrompt`, `faceMasking`, `faceMask`, `faceMaskJob`, `upscaleJobs`,
 * `sourceCrop`, `klingLength`, `pulseAudio`, `pulseReferenceAudio`, `prismReferenceAudio`, `promptParts`, `promptStyle`, `promptWording`, `steps`, `noPersonSourceClip` and `previewClip` never leave the server — public responses
 * are built from the other fields. The source's display copy
 * (`source.display`, a browser-safe re-encode in its own file) is public: the
 * trend's page shows it as the original, unless the trend hides its original
 * (`hideOriginal`), when Example 1 is shown in its place and the display copy
 * stays hidden too. `engine` is public: the trend's page
 * names it and offers its resolutions.
 */
import type { LocaleId } from "@nodaro/shared/i18n"
import type { CastSwapEngine, CastSwapKlingLength } from "@nodaro/shared/models"
import type { FaceMasking, FaceMaskingWithMarks } from "../../../lib/cast-swap-face-masking.js"
import type { CastSwapPulseAudio } from "../../../lib/cast-swap-pulse-audio.js"
import type { CastSwapPulseReferenceAudio } from "../../../lib/cast-swap-pulse-reference-audio.js"
import type { CastSwapPrismReferenceAudio, CastSwapPrismReferenceAudioId } from "../../../lib/cast-swap-prism-reference-audio.js"
import type { CastSwapPromptPartId, CastSwapPromptStyle, CastSwapPromptWording, TrendCropAspect, TrendUpscaleResolution } from "@nodaro/render-rules"
import type { CastSwapSteps } from "../../../lib/cast-swap-steps.js"

export type { CastSwapEngine, CastSwapKlingLength, FaceMasking, FaceMaskingWithMarks }

/** The platform's interface languages (the same set `/v1/user/settings` accepts). */
export type Locale = LocaleId

/** Text shown to users: English always, any other platform language optionally. */
export type LocalizedText = { en: string } & Partial<Record<Locale, string>>

export type TrendSlotKind = "person" | "location" | "product" | "pet"

/** A chip: make this trait anew, or keep the one in the user's picture. */
export type Choice = "new" | "original"

/** The chips each kind carries (Cast Swap's per-role traits). A location has none. */
/**
 * A person's `face` (the Face chip, decided 2026-11-20): "new" from the
 * pictures, "original" keeps the person's own face from the clip. Unlike the
 * other chips it is offered only where a slot lists it in `chips`, and a run
 * sends it only when it was chosen (the slot's default or the person's pick):
 * a trend that never names it sends no `face` at all.
 */
export interface PersonChips { body?: Choice; outfit?: Choice; hair?: Choice; face?: Choice }
export interface PetChips { body?: Choice; coat?: Choice }
export interface ProductChips { shape?: Choice; finish?: Choice }

interface TrendSlotBase {
  /** `^[a-z0-9_]{1,32}$`, unique within a version. */
  key: string
  label: LocalizedText
  required: boolean
  hint?: LocalizedText
  /**
   * A picture of who (or what) this slot replaces, e.g. a frame of that actor
   * from the original; in trend storage. Optional; shown with the slot, never
   * sent with a run.
   */
  hintImageUrl?: string
  /**
   * An OPTIONAL slot's original look (1–3 pictures, in trend storage): the
   * role as it is in the clip. A run sends its https pictures for the slot
   * when the person leaves it empty, whatever the slot's kind, except on a
   * trend that hides its original, which sends the shown original's (stored
   * Example 1's) pictures instead (empty-fill.ts has the whole rule). Shown
   * on the trend's public page as the slot's `defaultImages` exactly when a
   * run would send them (routes/trends.ts). Never on a required slot (the
   * schema refuses it).
   */
  defaultImages?: string[]
  /** HIDDEN. Who this is in the source clip, e.g. "the woman on the left" (1–200). */
  roleName: string
  /**
   * HIDDEN. Who this is in the 4 s preview, when the preview needs other words
   * (≤ 200). Empty or absent = `roleName`. Read only by a preview run
   * (prompt-parts.ts); a full run never does.
   */
  previewRoleName?: string
}

/**
 * A slot's `defaults` are the chips of its own kind. Its `chips` are the ones
 * shown to the person (absent = all of the kind's but the Face chip, which is
 * shown only when listed; `[]` = none). A chip not shown is fixed at its
 * default (else "new"; the Face chip with no default is not sent at all): a
 * run cannot change it.
 */
export type TrendSlot =
  | (TrendSlotBase & { kind: "person"; defaults?: PersonChips; chips?: Array<keyof PersonChips> })
  | (TrendSlotBase & { kind: "pet"; defaults?: PetChips; chips?: Array<keyof PetChips> })
  | (TrendSlotBase & { kind: "product"; defaults?: ProductChips; chips?: Array<keyof ProductChips> })
  | (TrendSlotBase & { kind: "location"; defaults?: never; chips?: never })

/**
 * HIDDEN. A fixed reference sent with every run: 1–3 images and its prompt
 * line (1–500). `previewLine` (≤ 500) is the line a 4 s preview run sends
 * instead; empty or absent = `line`.
 */
export interface TrendReference { images: string[]; line: string; previewLine?: string }

/**
 * HIDDEN. A trend's approved face mask: its WHOLE source clip with the faces
 * covered, made once ahead of time (a `cast-swap-face-mask` job of the admin
 * who made it) and copied into the trend's own storage. A run of the trend
 * sends it in place of masking per run (`storedFaceMask`), while it still
 * matches what it was made from: `settingsKey` (`faceMaskSettingsKey`: the
 * source clip and the resolved masking settings) and `recipe` (core's
 * `VIDEO_MASK_RECIPE` and the engine's `faceMaskRecipe`). Written only by the
 * face mask routes; a draft save keeps the stored one.
 */
export interface TrendFaceMask {
  /** The masked clip, in the trend's storage (`trends/<id>/…`). */
  url: string
  /** Its frame count (the source clip's). */
  frames: number
  recipe: { core: string | null; plugin: string }
  settingsKey: string
  /** The job that made it. */
  jobId: string
  /** `erasedRegions`: the regions its `"erased"` marks dropped (absent on a mask approved before marks = 0). */
  stats: { shots: number; heldFrames: number; coverage: number; droppedRegions: number; erasedRegions?: number }
  approvedAt: string
  /** The admin who approved it. */
  approvedBy: string
  /**
   * The face mesh (a setting with `faceMasking.faceMesh`): how many faces its
   * make drew lines on, summed over the frames (`output_data.faceMesh.facesDrawn`).
   * 0 = the clip has no lines, so a run is told so (`storedFaceMask.facesDrawn`)
   * and the engine leaves the mesh's prompt line out. Absent on a mask made
   * without the mesh, or by an engine that does not report it.
   */
  facesDrawn?: number
  /**
   * The face mesh's recipe (core's `VIDEO_FACE_MESH_RECIPE`) its make drew the
   * lines with (`output_data.faceMesh.recipe`): a run is told it
   * (`storedFaceMask.meshRecipe`) so the engine words the lines as they were
   * drawn. Absent on a mask made before it was recorded: the engine then
   * words them as the coloured lines of before.
   */
  meshRecipe?: string
  /**
   * Role outlines (a setting with `faceMasking.roleOutlines`, decided
   * 2026-11-01): what its make ringed, one entry per outline it was sent
   * (`makeOutlinesOf`: each person slot with slot marks, in role order), the
   * colour as drawn and the regions ringed, summed over the frames. A run is
   * told of the ones with `regionsDrawn > 0` (`runOutlinesFor`). The colours
   * are the ones drawn: a later slot reorder makes the mask out of date (the
   * settings key hashes the colours), never recolours it. Absent on a mask
   * made without outlines.
   */
  outlines?: TrendFaceMaskOutline[]
  /**
   * The raw mask, made from the base settings (`faceMaskBaseKey`: the
   * settings with the marks left out) BEFORE any mark was applied, copied into
   * the trend's storage like `url`, with `baseKey` the base it was made from
   * and `depthUrl` the depth view (fill "depth" only). While the draft's base
   * key is still `baseKey` (and the recipes are current), editing the marks
   * re-makes the mask from these (`fromMask`, `reusableFaceMaskBase`) instead
   * of finding the faces again. All three absent on a mask approved before
   * marks, or by an engine that keeps no raw mask: the first edit makes it whole.
   */
  rawMaskUrl?: string
  depthUrl?: string
  baseKey?: string
  /**
   * The raw mask's own stats (before any mark was applied; `stats.coverage` is
   * the delivered mask's), what a make from it (`fromMask.stats`) carries on.
   * Absent on a mask approved before it: its `stats` stand in when nothing was
   * erased from it, else the mask is no base (`reusableFaceMaskBase`).
   */
  baseStats?: { shots: number; heldFrames: number; coverage: number; droppedRegions: number }
  /**
   * The stored masked clip's video frame rate, probed when it was approved:
   * the editor counts a mark's frames on it (a container's duration can run
   * past the picture, with the sound). Absent: not read (the editor then
   * counts on the clip's duration).
   */
  fps?: number
  /**
   * The per-person variants (decided 2026-10-27): this mask with the faces
   * of a set of optional people (`emptySlots`) left out, for the runs that
   * leave exactly those people empty (face-mask-variants.ts). Made from this
   * mask's raw mask and approved as they finish. Absent = none.
   */
  variants?: TrendFaceMaskVariant[]
  /** The variants in the making (one per set of people at most). Absent = none. */
  variantJobs?: TrendFaceMaskVariantJob[]
  /**
   * HIDDEN. Full depth only (decided 2026-10-28): the make's LLM description
   * of the whole original clip (setting, light, props, then each shot with
   * its integer-second range; people named by role), copied from its
   * `output_data.sceneDescription` on approve, trimmed, ≤ 4000. The admin
   * may edit it (`PUT …/face-mask/scene-description`); editing never puts
   * the mask out of date (it is not part of the settings key). Every run
   * sends it as `sceneDescription`, a preview run with its 4 s window for the
   * engine to cut it to (scene-description.ts). Absent: a clip made before
   * descriptions existed (the run then describes the clip itself).
   */
  sceneDescription?: string
  /**
   * HIDDEN, UNUSED since 2026-11-01. An older make's text for the 4 s preview
   * window: kept in storage as it was, never sent, shown or written (a
   * preview run sends `sceneDescription` cut to its window). New makes are
   * not asked for one.
   */
  previewSceneDescription?: string
  /** UNUSED since 2026-11-01: the `previewStart` an older make's `previewSceneDescription` was made for. */
  previewSceneDescriptionStart?: number
  /**
   * Full depth: the scene description step (`steps.sceneDescription`) the
   * stored texts were made with, as `sceneStepKeyOf` hashes it (recorded at
   * the make, `TrendFaceMaskJob.sceneStepKey`); absent when the make was sent
   * none (unset, or an engine that does not take steps). Never part of the
   * settings key: a draft whose step differs keeps sending the stored texts,
   * and the editor says they were made with another scene setting
   * (`faceMaskState`'s `sceneStepChanged`).
   */
  sceneStepKey?: string
}

/** One role's outline as a stored face mask (or variant) recorded it: the slot, its colour and the regions ringed. */
export interface TrendFaceMaskOutline {
  slot: string
  /** `#RRGGBB`. */
  colour: string
  regionsDrawn: number
}

/**
 * HIDDEN. One per-person variant of a trend's face mask: the source clip
 * masked with the faces of the optional people `emptySlots` (sorted slot
 * keys) left out — their slot marks erased from the approved raw mask, the
 * other marked people's kept (a blob a filled person shares stays covered) —
 * then filled as the base is. Tied to `key` (`faceMaskVariantKey`): the
 * base's settings key and raw mask, and every slot mark. `url` absent:
 * nothing is left to cover, and a run that picks it goes unmasked.
 */
export interface TrendFaceMaskVariant {
  emptySlots: string[]
  key: string
  /** The masked clip in the trend's storage, or absent: nothing left to cover. */
  url?: string
  /** Its frame count (the source clip's). */
  frames: number
  /** The variant's own job (its mask erase and fill are its steps). */
  jobId: string
  /** What the delivered mask covers (`coverage`, 0–1) and the regions its erase dropped. */
  stats: { coverage: number; erasedRegions: number }
  approvedAt: string
  /** Role outlines (`TrendFaceMask.outlines`): what its fill ringed — the people it still covers only. Absent: none drawn. */
  outlines?: TrendFaceMaskOutline[]
}

/**
 * HIDDEN. A per-person variant in the making: its own job (`jobId`), the
 * mask erase it asked for first (`eraseJobId`; absent: recorded, not asked
 * for yet — the record is written before anything is paid), then the fill
 * (`makeJobId`, the engine's face-mask make on the erased mask), advanced
 * by `POST /v1/admin/trends/:id/face-mask/variants/advance`. `error`: it
 * failed (make it again).
 */
export interface TrendFaceMaskVariantJob {
  emptySlots: string[]
  key: string
  jobId: string
  eraseJobId?: string
  makeJobId?: string
  startedAt: string
  error?: { message: string; at: string }
}

/**
 * HIDDEN. The face mask being made: the job "Make face mask" started and the
 * settings key it was made from. Approving requires this job, made from the
 * draft's current settings; approving clears it. Written only by the face
 * mask routes; a draft save keeps the stored one.
 */
export interface TrendFaceMaskJob {
  jobId: string
  settingsKey: string
  startedAt: string
  /** The scene description step the make was sent (`sceneStepKeyOf`); absent when none. Carried to `TrendFaceMask.sceneStepKey`. */
  sceneStepKey?: string
}

/**
 * HIDDEN. An upscale to 720p or 1080p in the making: a Topaz `video-upscale` job of
 * the admin who started it, for the source clip or one example, named by the
 * video it was made FROM (`fromUrl`: the source's `videoUrl` or the
 * example's, each a file of its own) so a reorder or a removal never points
 * it at another example. "Use it" applies it while that video is still the
 * target's; applying (or discarding) clears it. Written only by the upscale
 * routes; a draft save keeps the stored ones.
 */
export interface TrendUpscaleJob {
  jobId: string
  target: "source" | "example"
  /** The target Topaz was asked for (the short side). Absent: 1080p (a record written before the choice). */
  resolution?: TrendUpscaleResolution
  fromUrl: string
  startedAt: string
  /**
   * "Use it" is being carried out in the background (the resize and the
   * store): since when, and by whom. One older than `UPSCALE_APPLY_STALE_MS`
   * (a server restart) may be tried again.
   */
  applying?: { startedAt: string; by: string }
  /** The last "Use it" failed: why. Cleared by the next try. */
  error?: { code: string; message: string; at: string }
}

/**
 * HIDDEN. A crop of the source clip to 16:9 or 9:16 in the making,
 * run on the server in the background (the download, the crop and the store
 * outlast a request). Named by the clip it was made FROM (`fromUrl`, the
 * source's `videoUrl`): it is put in the draft only while that is still the
 * source. Written only by the crop routes; a draft save keeps the stored one.
 * Putting the crop in the draft clears it; a failure leaves it carrying the
 * `error` until it is dismissed or another crop is started.
 */
export interface TrendSourceCrop {
  aspect: TrendCropAspect
  /**
   * Where the kept frame sits in the clip, 0–1: the share of the cut taken
   * from the LEFT (16:9) or the TOP (9:16); the rest comes off the other side.
   * 0.5 = centered.
   */
  position: number
  fromUrl: string
  /** When it started, and by whom. One older than `CROP_STALE_MS` (a server restart) may be started again. */
  startedAt: string
  by: string
  /** It failed: why. */
  error?: { code: string; message: string; at: string }
}

/** The shapes a source clip can be cropped to (`@nodaro/render-rules`, the rule the trend builder shows). */
export type { TrendCropAspect }

/**
 * A shown video's WEB copy: a light MP4 the platform made once for playback
 * (`makeWebCopy`, web-copy.ts: H.264 about 2.5 Mbit/s, AAC 160 kbit/s
 * stereo, faststart), in its own file under `trends/<id>/`, which clients
 * play as it is. Made in the background after a publish (and by the
 * backfill) for what the catalog shows, and attached by `attachWebCopies`.
 * `madeFrom` is the `videoUrl` of the display copy or example it stands
 * for: a copy whose `madeFrom` is no longer that entry's `videoUrl` (the
 * video was replaced since) is never served. Public as `webUrl` /
 * `webSizeBytes` beside the entry's own `videoUrl`.
 */
export interface TrendWebCopy {
  videoUrl: string
  sizeBytes: number
  madeFrom: string
}

/** A promoted example run: its result video and the pictures used per slot. */
export interface TrendExample {
  videoUrl: string
  posterUrl?: string
  width: number
  height: number
  durationSec: number
  /** Slot key → the images that example used for it. */
  slots: Record<string, string[]>
  sourceJobId: string
  /** Its web copy (see `TrendWebCopy`), once made. */
  web?: TrendWebCopy
}

/**
 * The source clip as it is SHOWN: an H.264 / yuv420p / AAC MP4 (faststart)
 * re-encoded from the upload into its OWN file under `trends/<id>/`, even when
 * the upload is already H.264, plus a poster frame. Width, height and length
 * are the copy's (rotation applied, so a portrait phone clip reads portrait).
 * Runs never read it: they edit the uploaded `source.videoUrl`.
 */
export interface TrendSourceDisplay {
  videoUrl: string
  posterUrl: string
  width: number
  height: number
  durationSec: number
  /** Its web copy (see `TrendWebCopy`; made from the uploaded clip, which has the fuller sound), once made. */
  web?: TrendWebCopy
}

/**
 * One prompt part's override: its text (1–2000; `"-"` removes the part) and
 * the hash of the engine's default it replaced (16 hex), so the editor can
 * say when that default has changed since.
 */
export interface TrendPromptPartOverride {
  text: string
  defaultHash: string
}

export type TrendPromptPartOverrides = Partial<Record<CastSwapPromptPartId, TrendPromptPartOverride>>

export interface TrendVersionData {
  name: LocalizedText
  description?: LocalizedText
  /**
   * The clip the trend recasts (2–45 s for Wave, otherwise 4–30 s); null while the draft has none. Its
   * `videoUrl`, length and size are HIDDEN; `display` is its public copy,
   * made when it is uploaded (absent on a version saved before that; such a
   * draft cannot publish: `source_display_missing`).
   */
  source: {
    videoUrl: string
    durationSec: number
    width?: number
    height?: number
    display?: TrendSourceDisplay
    /** HIDDEN. SHA-256 (hex) of the stored clip, recorded as it is stored (a full run's `sourceAsset`); absent on a clip stored before. */
    sha256?: string
  } | null
  /** Where the 4 s preview starts; null = no preview offered. */
  previewStart: number | null
  slots: TrendSlot[]
  references: TrendReference[]
  /** HIDDEN. Prompt text added to every run (≤ 3000). */
  trendPrompt?: string
  /** HIDDEN. Prompt text placed at the start of every run's prompt (≤ 3000): Cast Swap's `prePrompt`. */
  prePrompt?: string
  /**
   * HIDDEN. The trend prompt a 4 s preview run sends instead of `trendPrompt`
   * (≤ 3000; a preview has less to go on than the full clip). Empty or absent
   * = `trendPrompt`. Kept while the trend offers no preview, and read only by
   * a preview run (prompt-parts.ts).
   */
  previewTrendPrompt?: string
  /** HIDDEN. The pre prompt a 4 s preview run sends instead of `prePrompt` (≤ 3000); empty or absent = `prePrompt`. */
  previewPrePrompt?: string
  /**
   * HIDDEN. Cast Swap's face masking for every run of this trend. Absent or
   * `mode: "off"` = no masking. With `"auto"`, a full run whose preview was
   * masked (`TrendRunRequest.previewJobId`) is sent as `"always"`.
   */
  faceMasking?: FaceMaskingWithMarks
  /** HIDDEN. The approved face mask (see `TrendFaceMask`); absent = none. */
  faceMask?: TrendFaceMask
  /** HIDDEN. The face mask job started last and not approved yet (see `TrendFaceMaskJob`). */
  faceMaskJob?: TrendFaceMaskJob
  /** HIDDEN. The upscales started and not applied or discarded yet (see `TrendUpscaleJob`). */
  upscaleJobs?: TrendUpscaleJob[]
  /** HIDDEN. The source crop in the making, or the one that failed (see `TrendSourceCrop`). */
  sourceCrop?: TrendSourceCrop
  /**
   * HIDDEN. The admin's overrides of the engine's prompt parts for this
   * trend's runs (see `TrendPromptPartOverride`); absent = the engine's
   * defaults. Written only by the prompt parts route, which has the engine
   * check them first (admin-trends-prompt-parts.ts).
   */
  promptParts?: TrendPromptPartOverrides
  /**
   * HIDDEN. How the engine words this trend's prompt: `"precise"` or
   * `"flexible"`. Absent = Flexible for a full-depth clip, Precise otherwise
   * (`promptStyleOf`, prompt-style.ts). Stored as given; a run sends it
   * resolved.
   */
  promptStyle?: CastSwapPromptStyle
  /**
   * HIDDEN. How the engine words this trend's FLEXIBLE prompt: `"current"`
   * (today's) or `"new"` (a movement lock, the picture roles, a closing
   * restatement and the avoid part as a failure list). Absent = `"current"`.
   * Read only when the prompt style is Flexible (a Precise trend may carry it;
   * nothing reads it there). A run sends `"new"` only (prompt-style.ts `trendPromptWordingSent`),
   * and only to an engine whose `castSwap.promptWordings` lists it.
   */
  promptWording?: CastSwapPromptWording
  /**
   * The video engine every run of this trend uses; the person running it
   * never chooses. Absent = `"seedance-2-5"` (every version saved before the
   * choice): read it with `engineOf`. Kling 4 renders 720p (its default) and
   * 1080p, with no draft.
   */
  engine?: CastSwapEngine | "nodaro-wave" | "nodaro-wave-prime"
  /**
   * The trend runs on its engine's Flash choice (Nodaro Prism Flash, Nodaro Pulse Flash; decided 2026-11-22): the engine's run on
   * the faster, lower-cost model of the same family, at that model's own price. Absent = the engine itself. A run is
   * refused (409 `flash_not_offered`) while the deployment does not offer that Flash choice. Set by the trend's author.
   */
  flash?: true
  /**
   * HIDDEN. How a Kling 4 run fits the clip's length (`"cut-end"`, the default
   * when absent, or `"cut-start"`). Read only on a Kling 4 trend.
   */
  klingLength?: CastSwapKlingLength
  /**
   * HIDDEN. What sound a Kling 4 run delivers: `"original"` (the default when
   * absent: the original audio goes back on the result, exactly) or
   * `"generated"` (Kling's own track, as is). Read only on a Kling 4 trend; not
   * part of the face mask's settings, so changing it needs no new mask.
   */
  pulseAudio?: CastSwapPulseAudio
  /**
   * HIDDEN. What audio the clip a Kling 4 run sends to the video model
   * carries ("audio in"), per output resolution (`{ "720p"?, "1080p"? }` of
   * `{ mode, semitones }`, lib/cast-swap-pulse-reference-audio.ts). A missing
   * key or resolution follows `pulseAudio` (the full mix at +4 with the
   * original audio, unpitched with `"generated"`); a save stores only the
   * resolutions off that default, and the field only on a Kling 4 draft that
   * has one (never `{}`: an older platform's strict schema refuses the key).
   * Read only on a Kling 4 trend; not part of the face mask's settings, so
   * changing it needs no new mask.
   */
  pulseReferenceAudio?: CastSwapPulseReferenceAudio
  /**
   * HIDDEN. What audio the reference video a Prism run sends to the video
   * model carries, per output resolution (`{ "480p"?, "720p"?, "1080p"? }`):
   * a mode and a pitch shift (lib/cast-swap-prism-reference-audio.ts), a
   * missing key or a missing field being the default (the full mix at +4).
   * Stored as one of today's ids where one says the value (`"full"`,
   * `"voice"`, `"none"`, `"one-tone"`, `"octave"`), else as
   * `{ mode, semitones }`. The original audio goes back on the result in every
   * mode. A version saved before the per-resolution setting may still hold a
   * plain id, which reads as that id at every resolution: read it through
   * `prismReferenceAudioByResolutionOf` (a save through the schema writes the
   * object). Read only on a Prism trend; not part of the face mask's
   * settings, so changing it needs no new mask.
   */
  prismReferenceAudio?: CastSwapPrismReferenceAudio | CastSwapPrismReferenceAudioId
  /**
   * HIDDEN. The preparation steps of every run of this trend (reference
   * sheets by rules, the engine prompt and the scene description as Template
   * or LLM; `CastSwapSteps`). Absent = today's run exactly; a save never
   * stores `{}` (`normaliseSteps`). Sent only to an engine that declares
   * `castSwap.steps` (`withoutUnsupportedSteps`, run-helpers.ts), and a trend
   * that sets it publishes only where every engine does (`STEPS_NEED`). Not
   * part of the face mask's settings key.
   */
  steps?: CastSwapSteps
  /**
   * HIDDEN. The 4 s preview's INPUT clip, cut ahead of time from the source at
   * `previewStart` (see `TrendPreviewClip`); absent while the draft offers no
   * preview or has not been saved since the window moved. Server-owned:
   * written only by the preview clip preparation (preview-clip.ts), never by
   * a client's draft body.
   */
  previewClip?: TrendPreviewClip
  /**
   * The trend's original clip is never shown: every public response shows
   * Example 1 as the original (and lists the examples from Example 2), and
   * neither the source clip nor its display copy leaves the server. Absent or
   * false = the original is shown (`source.display`). A trend that hides it
   * publishes only with at least one example (`hide_original_needs_example`).
   */
  hideOriginal?: boolean
  /**
   * HIDDEN. With no person to replace, the first attempt sends the source clip
   * and the one masked retry uses the approved stored mask, when the trend has
   * one (`sendsSourceClipFirst`, prompt-style.ts). Read only on a Precise trend
   * that hides faces or does not mask, with no person slot; elsewhere it has no
   * effect. Absent = off. Outside `faceMasking`, so the mask's settings key does
   * not move and an approved mask stays approved, flag on or off.
   */
  noPersonSourceClip?: true
  examples: TrendExample[]
}

/**
 * HIDDEN. The preview's input clip: the source clip's preview window, cut
 * once by the server (ffmpeg, frame-accurate re-encode) into its own file
 * under `trends/<id>/`, so every preview run of a published version edits
 * exactly the same bytes and the admin can see what those bytes are. A
 * preview run sends it in place of the whole source (with `previewStart` 0)
 * to an engine that declares `castSwap.preparedPreview`; an engine without
 * it still gets the whole source and cuts the window itself.
 *
 * It is pinned to what it was cut from — `sourceVideoUrl` (the source
 * clip's hidden URL, which changes on every upload, upscale and crop),
 * `startSec` (the `previewStart` at the cut) and `recipe` — and is out of
 * date the moment any of them differs from the draft (`previewClipState`).
 * `faceMask`, when present, is the trend's approved stored face mask cut with
 * the SAME arguments, so its frame count matches the clip's and the engine
 * can use it as the preview's stored mask; it is pinned to the mask it was
 * cut from (`sourceMaskUrl`).
 */
export interface TrendPreviewClip {
  /** The cut clip, in the trend's storage. */
  videoUrl: string
  /** Its container length: the 4 s window plus up to `PREVIEW_CLIP_TAIL_SECONDS` of real footage after it. */
  durationSec: number
  width: number
  height: number
  /** Its video frame count. */
  frames: number
  /** SHA-256 (hex) of the stored file: what a run's `sourceAsset` carries. */
  sha256: string
  sourceVideoUrl: string
  startSec: number
  /** `PREVIEW_CLIP_RECIPE` at the cut; a recipe change puts every clip out of date. */
  recipe: string
  faceMask?: { url: string; frames: number; sha256: string; sourceMaskUrl: string }
  madeAt: string
}

/** `archived`: put away by an admin — off the catalog, kept with its runs (migration 559). */
export type TrendStatus = "draft" | "published" | "unpublished" | "archived"
export type TrendBadge = "trending" | "new"

export interface TrendRow {
  id: string
  slug: string
  status: TrendStatus
  tags: string[]
  badges: TrendBadge[]
  sortOrder: number
  /** The version the admin edits. */
  draftVersion: number
  /** The version users see; null = never published. Kept on unpublish. */
  publishedVersion: number | null
  createdAt: string
  updatedAt: string
}

/** One slot's part of a run request: the user's pictures and chips. */
export interface TrendRunSlot extends PersonChips, PetChips, ProductChips {
  images?: string[]
}

/** A size the trend's ENGINE makes a run at (what every engine before the delivered sizes reads `resolution` as). */
export type TrendResolution = "480p" | "720p" | "1080p"

/**
 * A size a trend run may ask for: an engine size, and "4k" where the loaded engine reads a trend run by the size
 * DELIVERED (sizes.ts). Which sizes a trend offers is `trendRunSizes`'s to say.
 */
export type TrendRunSize = TrendResolution | "4k"

export interface TrendRunRequest {
  slots: Record<string, TrendRunSlot>
  /** 1-based example whose pictures fill empty optional slots. */
  example?: number
  details?: string
  preview?: boolean
  resolution?: TrendRunSize
  draft?: boolean
  sessionId?: string
  projectId?: string
  /**
   * A full run's own preview (a completed preview run of this trend, by the
   * same caller). When the trend's masking is "auto" and that preview ran
   * masked, the full run is masked from the start. Anything else: ignored.
   */
  previewJobId?: string
}
