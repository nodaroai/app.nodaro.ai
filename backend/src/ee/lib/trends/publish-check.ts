/**
 * Whether a trend's draft may be published, and if not, every reason why
 * (pure; the admin route reads the engine environments and calls this).
 *
 * A Kling 4 trend is also held to Kling 4's prompt cap (`promptBudget`) and to
 * its 10 images a run, counted at the worst case as the route counts them
 * (every slot filled, a prepared person, pet or product as one picture, a
 * location's 3, plus the fixed references).
 *
 * The draft needs a source clip with its display copy (`source.display`, made
 * at upload: the trend's page shows it as the original), its preview input
 * clip when it offers a preview (`previewClip`, cut from THIS source at THIS
 * `previewStart` with the current recipe and the current stored face mask,
 * `previewClipState`: none is `preview_clip_missing`, a stale one
 * `preview_clip_out_of_date` with `why`; the publish route makes it first,
 * so these block only when making it failed), at least one
 * required slot, pictures for every slot in every example (a trend may have
 * no example at all: it shows only its original; one that hides its original,
 * `hideOriginal`, needs at least one: `hide_original_needs_example`), valid data
 * (`trendVersionDataSchema`), and pre and trend prompts that leave room for
 * the user's details (`promptBudget`), the 4 s preview's own too when the
 * trend offers one (`promptModesOf`), with each role name a preview can send
 * (`promptRunsOf`: a preview that carries the stored scene description names
 * its roles by their `roleName`). And the Cast Swap engine of EVERY
 * environment in `TREND_PUBLISH_ENVIRONMENTS` must support it: the slot kinds
 * it uses, fixed references when it has some, face masking when it masks
 * (mode not "off"), a trend pre prompt when it has one, the trend's video
 * engine when it is not Seedance 2.5 (the engine's `engines`), every
 * resolution that engine offers (Seedance 2.5: 480p, 720p and 1080p; Kling 4:
 * 720p and 1080p), Full Quality and trend runs, and stored face masks when
 * it masks (`storedFaceMask`), and the mask's target when it masks the face
 * only (`faceMaskTargets` with "face", need `FACE_ONLY_NEED`; the head, the
 * default, is what every engine that makes stored masks covers). An
 * environment with no recorded row is unknown, which blocks like an
 * unsupported one.
 *
 * A masked trend also needs an approved face mask that is up to date
 * (`faceMaskState`, face-mask.ts): none is `face_mask_missing`; one made from
 * other settings or a source clip since changed, under another Video Mask
 * recipe, or under another engine recipe than an environment's, is
 * `face_mask_out_of_date` (one reason each).
 *
 * A trend that prepares its clip in a depth mode (`faceMasking.source`
 * `"full-depth"` or `"keep-people"`) needs, in every environment, an engine
 * that declares that mode (`castSwap.sourceModes`; absent = faces only):
 * `face_mask_source_unsupported` otherwise. A face mask (absent or `"faces"`)
 * never needs it. Such a trend's runs use its stored clip only
 * (`storedFaceMaskRequired`), and keep people's whole-person target is a need
 * of its own (`faceMaskTarget:body`), as is a face mask's that hides the whole
 * person (`faceMaskHideTarget:body`, `castSwap.faceMaskHideTargets`). The
 * person-variant gates below are a face mask's alone. A trend that draws the
 * face mesh (`faceMasking.faceMesh: true`, faces hidden or full depth) needs
 * an engine that declares it (`castSwap.faceMesh`, need `FACE_MESH_NEED`):
 * one from before it would refuse the key, and a run there is sent without it.
 * A trend that draws role outlines (`faceMasking.roleOutlines: true`, faces
 * hidden) likewise needs an engine that declares them (`castSwap.roleOutlines`,
 * need `ROLE_OUTLINES_NEED`): one from before them would be sent a clip with
 * rings and no word of what they mean.
 * A trend that names a depth colormap (`faceMasking.depthColormap`, only when
 * it changes what is drawn: `depthColormapSent`) needs an engine that
 * declares that map (`castSwap.depthColormaps`, need `depthColormap:<map>`):
 * one from before the choice is sent no colormap and draws (and words) the
 * source's default.
 * A trend that names a depth model size (`faceMasking.depthModelSize`, only
 * when it changes the render: `depthModelSizeSent`) needs an engine that
 * declares that size (`castSwap.depthModelSizes`, need
 * `depthModelSize:<size>`): one from before the choice is sent none, and
 * draws with the large model.
 * A Prism trend whose reference audio needs more of an engine
 * (`prismReferenceAudioRequirementsOf`) needs an engine that meets it: an id
 * only some engines list ("one-tone", "octave", in
 * `castSwap.prismReferenceAudioModes`; need `prismReferenceAudio:<id>`), and
 * for a value no id says the pitch shift (`castSwap.prismReferenceAudioPitch`,
 * need `PRISM_REFERENCE_AUDIO_PITCH_NEED`) with its one-tone mode listed
 * (need `prismReferenceAudio:<mode>`): one that does not is sent the full
 * audio (the song) for that resolution. A value no id says that the live
 * version (the published version of a trend that is published, on Prism)
 * already holds at that resolution is not changed by this publish, so it raises
 * no need (`livePrismReferenceAudio`); an id always does.
 * A Kling 4 trend whose reference audio ("audio in") is off the default of its
 * audio out at some resolution (`pulseReferenceAudioNotDefault`) needs an
 * engine that declares it (`castSwap.pulseReferenceAudio`, need
 * `PULSE_REFERENCE_AUDIO_NEED`): one from before it is never sent the key and
 * sends the default.
 * A trend that sets its preparation steps (`steps`, anything but `{}`:
 * `stepsSet`) likewise needs an engine that declares them (`castSwap.steps`,
 * need `STEPS_NEED`): an older engine's body schema strips the key silently,
 * and a run there is sent without it (today's preparation). A trend that
 * sets "Body from the clip" On with an image prompt of its own
 * (`steps.clipBody`, `clipBodyNeedsEngine`) needs an engine that also
 * declares `castSwap.clipBodySheet` (need `CLIP_BODY_NEED`): an engine without
 * it is sent no `clipBody` and would run its default instead. Off (or On with
 * no prompt) needs nothing, not even steps: an engine without the step strips
 * it and does not run it. A trend that sets the shot list away from its
 * defaults (`steps.shotList`, `shotListNeedsEngine`: Precise on, or an LLM of
 * its own) needs an engine that declares `castSwap.shotList` (need
 * `SHOT_LIST_NEED`): an engine without it is sent no `shotList`. A trend
 * whose shot list asks for speech (`steps.shotList.<style>.speech` "who" or
 * "words", with its `speechMouth`; decided 2026-11-18) needs an engine that
 * declares `castSwap.shotListSpeech` too (need `SHOT_LIST_SPEECH_NEED`): an
 * engine without it is sent the shot list without them. A trend
 * that turns "Style the role pictures" On (`steps.styleRefs`,
 * `styleRefsNeedsEngine`) needs an engine that declares `castSwap.styleRefs`
 * (need `STYLE_REFS_NEED`); Off, its default, needs nothing. A Flexible
 * trend on the new prompt wording (`promptWording: "new"`,
 * `trendPromptWordingSent`) needs an engine that lists it in
 * `castSwap.promptWordings` (need `PROMPT_WORDING_NEED`): an engine without
 * it is sent no wording and words the prompt as today. A trend whose runs
 * can keep a person's own face (the Face chip, decided 2026-11-20: a person
 * slot's default "original", or the chip offered) needs an engine that
 * declares `castSwap.roleFace` (need `ROLE_FACE_NEED`), and, when it masks,
 * `castSwap.roleFaceStoredMask` too (need `ROLE_FACE_STORED_MASK_NEED`); a
 * masked one also needs what such a run's mask is remade from
 * (`face_chip_needs_role_outlines`, `face_chip_needs_raw_mask`), and none
 * whose mixed runs would use a per-person variant (`face_chip_with_person_masks`).
 *
 * A trend whose prompt style is not its clip preparation's default
 * (`promptStyle`), or a full-depth trend whose scene source an engine does not
 * take (`faceMasking.scene`; an engine without `castSwap.fullDepthScenes`
 * always sends the original), needs, in every environment, an engine that
 * declares it: `prompt_style_unsupported` / `full_depth_scene_unsupported`
 * otherwise (prompt-style.ts). A full-depth trend that sends the original as
 * a second video with a source clip over `FULL_DEPTH_ORIGINAL_PUBLISH_MAX_SEC`
 * is `full_depth_clip_too_long`, always (the engines refuse it at run).
 *
 * A trend that overrides the engine's prompt parts (`promptParts`) needs, in
 * every environment, an engine that takes them (`castSwap.promptParts`):
 * `prompt_parts_unsupported` otherwise (it would run on the defaults). And
 * the overrides must still fit the draft as it is now: the route asks this
 * environment's engine (prompt-parts-check.ts) and passes its problems in
 * (`promptPartProblems`); any is `prompt_parts_invalid` with every problem
 * (`problems`; `part_not_used` for an override the trend's clip preparation,
 * prompt style or scene no longer uses).
 *
 * Per-person variants (decided 2026-10-27, face-mask-variants.ts): more than
 * `MAX_MARKED_PEOPLE` optional people with slot marks that a run can leave
 * empty (none an original look fills, decided 2026-11-30) is
 * `face_mask_people_over_cap`, always. A trend whose runs can leave a marked
 * person empty (no examples) needs, once its face mask is approved, every
 * variant made and up to date: `face_mask_variant_missing` (none yet, in the
 * making, or failed; `slots` the people it leaves empty; no `slots` when the
 * approved mask cannot make any) or `face_mask_variant_out_of_date`. Such a
 * trend, like one with erased marks, needs `storedFaceMaskRequired`.
 */
import { VIDEO_DEPTH_MODEL_SIZES } from "@nodaro/shared/media"
import { supportsTrendMaskEffect, trendMaskEffectNeeds } from "./mask-effects.js"
import type { EngineEnvironment } from "../engine-environments.js"
import {
  PRISM_REFERENCE_AUDIO_REQUIREMENTS,
  engineMeetsPrismReferenceAudioRequirement,
  prismReferenceAudioByResolutionOf,
  prismReferenceAudioChangedFrom,
  prismReferenceAudioRequirementsOf,
  prismReferenceAudioUnreadableRequirementsOf,
  type PrismReferenceAudioRequirement,
} from "../../../lib/cast-swap-prism-reference-audio.js"
import {
  engineTakesPulseReferenceAudioIn,
  parseNodaroMotionPulseReferenceAudio,
  pulseReferenceAudioNotDefault,
} from "../../../lib/cast-swap-pulse-reference-audio.js"
import {
  depthColormapSent,
  depthModelSizeSent,
  engineDrawsDepthColormap,
  engineDrawsDepthModelSize,
  engineDrawsFaceMesh,
  engineDrawsRoleOutlines,
  engineMasksTarget,
  faceMaskTargetOf,
  faceMaskTargetsOf,
  faceMaskingOn,
  faceMaskingSourceOf,
  faceMeshOn,
  roleOutlinesOn,
  FACE_MASKING_DEPTH_COLORMAPS,
  type FaceMaskingDepthColormap,
  type FaceMaskingDepthModelSize,
  type FaceMaskingSource,
} from "../../../lib/cast-swap-face-masking.js"
import { castSwapEnginesOf, videoRemakeIdDeclared } from "../../../lib/cast-swap-engines.js"
import {
  clipBodyNeedsEngine,
  engineTakesClipBodySheet,
  engineTakesShotList,
  engineTakesShotListSpeech,
  engineTakesSteps,
  engineTakesStyleRefs,
  shotListNeedsEngine,
  shotListSpeechSet,
  styleRefsNeedsEngine,
  stepsSet,
  stepsThatNeedTheEngine,
} from "../../../lib/cast-swap-steps.js"
import {
  CAST_SWAP_ENGINES,
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  CAST_SWAP_KLING_MAX_IMAGES,
  CAST_SWAP_RESOLUTIONS_BY_ENGINE,
} from "@nodaro/shared/models"
import { castSwapImagesSent, promptRunsOf } from "@nodaro/render-rules"
import { offeredUnderRule, type VideoRemakeOffer } from "../../../lib/video-remake-offer.js"
import { engineOf, MAX_IMAGES_PER_SLOT, trendVersionDataSchema } from "./schemas.js"
import { promptBudget, promptModesOf, TREND_DETAILS_MAX } from "./prompt-budget.js"
import { withPromptsFor } from "./prompt-parts.js"
import { promptPartTexts } from "./prompt-parts-store.js"
import { FULL_DEPTH_ORIGINAL_PUBLISH_MAX_SEC, fullDepthClipTooLong, promptStyleBlockers, trendPromptWordingSent } from "./prompt-style.js"
import { engineTakesPromptWording } from "../../../lib/nodaro-motion-prompt-wording.js"
import { faceMaskState, faceMaskStoredRequired, type FaceMaskOutOfDate } from "./face-mask.js"
import { faceSlotsWithoutOutlines, facesHiddenMask, roleFaceRemakeFor, trendMayKeepFaces } from "./role-face.js"
import { engineTakesRoleFace, engineTakesRoleFaceStoredMask } from "../../../lib/cast-swap-role-face.js"
import { previewClipState, type PreviewClipState } from "./preview-clip.js"
import { MAX_MARKED_PEOPLE, emptiablePeople, faceMaskVariantsApply, faceMaskVariantsState } from "./face-mask-variants.js"
import type { TrendPromptPartProblem } from "./prompt-parts-check.js"
import type { CastSwapEngine, TrendResolution, TrendSlotKind, TrendVersionData } from "./types.js"

export interface PublishBlocker {
  code:
    | "source_missing"
    | "source_display_missing"
    | "hide_original_needs_example"
    | "preview_clip_missing"
    | "preview_clip_out_of_date"
    | "no_required_slot"
    | "example_slots_incomplete"
    | "invalid_data"
    | "prompt_budget"
    | "engine_unknown"
    | "engine_unsupported"
    | "too_many_images"
    | "face_mask_missing"
    | "face_mask_out_of_date"
    | "face_mask_people_over_cap"
    | "face_mask_variant_missing"
    | "face_mask_variant_out_of_date"
    | "face_mask_source_unsupported"
    | "prompt_parts_unsupported"
    | "prompt_parts_invalid"
    | "prompt_style_unsupported"
    | "full_depth_scene_unsupported"
    | "full_depth_clip_too_long"
    | "face_chip_needs_role_outlines"
    | "face_chip_needs_raw_mask"
    | "face_chip_with_person_masks"
  env?: string
  /**
   * What the engine lacks: a slot kind, "fixedReferences", "faceMasking",
   * "storedFaceMask", "faceMaskTarget:face", "faceMaskTarget:body", "faceMaskHideTarget:body", "faceMesh", "roleOutlines", "depthColormap:<map>" (e.g. "depthColormap:inferno"), "depthModelSize:<size>" (e.g. "depthModelSize:small"), "prismReferenceAudio:<mode>" (e.g. "prismReferenceAudio:one-tone"), "prismReferenceAudioPitch", "pulseReferenceAudio", "steps", "clipBodySheet", "shotList", "shotListSpeech", "styleRefs", "promptWording:new", "roleFace", "roleFaceStoredMask", "trendPrePrompt", a video engine ("kling-4"), a resolution, "fullQuality",
   * "trendRun" or "castSwap".
   */
  need?: string
  /** 1-based example, for `example_slots_incomplete`. */
  example?: number
  /**
   * The required slot keys an example has no pictures for, for `example_slots_incomplete`; the
   * people a person variant leaves empty, for `face_mask_variant_*`.
   */
  slots?: string[]
  /**
   * What is wrong, for `invalid_data`, `prompt_budget`, `too_many_images`, `hide_original_needs_example`
   * and the face mask codes.
   */
  message?: string
  /**
   * Why the face mask is out of date: "settings", "core_recipe" or "plugin_recipe" (with `env`);
   * why the preview clip is: "source", "start", "recipe" or "face_mask".
   */
  why?: FaceMaskOutOfDate["why"] | PreviewClipOutOfDate
  /** What the engine finds wrong with the trend's engine prompt changes, for `prompt_parts_invalid`. */
  problems?: TrendPromptPartProblem[]
}

const OUT_OF_DATE_MESSAGES: Readonly<Record<FaceMaskOutOfDate["why"], string>> = {
  settings: "The source clip or the face masking settings changed since the face mask was made. Make it again.",
  core_recipe: "Video Mask changed since the face mask was made. Make it again.",
  plugin_recipe: "This environment's Cast Swap engine masks faces differently since the face mask was made. Make it again.",
}

/** Why a stored preview input clip is out of date (`preview_clip_out_of_date`). */
export type PreviewClipOutOfDate = Extract<PreviewClipState, { kind: "out_of_date" }>["why"]

const PREVIEW_CLIP_OUT_OF_DATE_MESSAGES: Readonly<Record<PreviewClipOutOfDate, string>> = {
  source: "The source clip changed since the preview's input clip was cut. Save the draft, or publish again, to cut it again.",
  start: "The preview start moved since the preview's input clip was cut. Save the draft, or publish again, to cut it again.",
  recipe: "The preview's input clip is cut differently since it was made. Save the draft, or publish again, to cut it again.",
  face_mask: "The face mask changed since the preview's input clip was cut. Save the draft, or publish again, to cut it again.",
}

const RESOLUTIONS: readonly TrendResolution[] = ["480p", "720p", "1080p"]

/** The need of a trend whose masks cover the face only (`faceMasking.target: "face"`). */
export const FACE_ONLY_NEED = "faceMaskTarget:face"

/** The need of a keep-people trend whose masks cover the whole person (`faceMasking.target: "body"`, its default). */
export const BODY_NEED = "faceMaskTarget:body"

/** The need of a faces-hidden trend whose masks hide the whole person (`faceMasking.target: "body"`, `castSwap.faceMaskHideTargets`). */
export const HIDE_BODY_NEED = "faceMaskHideTarget:body"

/** The need of a trend that draws the face mesh (`faceMasking.faceMesh: true`, `castSwap.faceMesh`). */
export const FACE_MESH_NEED = "faceMesh"

/** The need of a trend that draws role outlines (`faceMasking.roleOutlines: true`, `castSwap.roleOutlines`). */
export const ROLE_OUTLINES_NEED = "roleOutlines"

/** The need of a trend that draws its depth with `colormap` (`faceMasking.depthColormap`, `castSwap.depthColormaps`). */
export function depthColormapNeed(colormap: FaceMaskingDepthColormap): string {
  return `${DEPTH_COLORMAP_NEED_PREFIX}${colormap}`
}
const DEPTH_COLORMAP_NEED_PREFIX = "depthColormap:"

/** The colormap a `depthColormap:<map>` need names, or null for any other need. */
function depthColormapOfNeed(need: string): FaceMaskingDepthColormap | null {
  if (!need.startsWith(DEPTH_COLORMAP_NEED_PREFIX)) return null
  const colormap = need.slice(DEPTH_COLORMAP_NEED_PREFIX.length)
  return (FACE_MASKING_DEPTH_COLORMAPS as readonly string[]).includes(colormap) ? (colormap as FaceMaskingDepthColormap) : null
}

/** The need of a trend that draws its depth with the model `size` (`faceMasking.depthModelSize`, `castSwap.depthModelSizes`). */
export function depthModelSizeNeed(size: FaceMaskingDepthModelSize): string {
  return `${DEPTH_MODEL_SIZE_NEED_PREFIX}${size}`
}
const DEPTH_MODEL_SIZE_NEED_PREFIX = "depthModelSize:"

/** The model size a `depthModelSize:<size>` need names, or null for any other need. */
function depthModelSizeOfNeed(need: string): FaceMaskingDepthModelSize | null {
  if (!need.startsWith(DEPTH_MODEL_SIZE_NEED_PREFIX)) return null
  const size = need.slice(DEPTH_MODEL_SIZE_NEED_PREFIX.length)
  return (VIDEO_DEPTH_MODEL_SIZES as readonly string[]).includes(size) ? (size as FaceMaskingDepthModelSize) : null
}

/** The need of a Prism trend whose reference audio names an id or a one-tone mode only some engines take (`castSwap.prismReferenceAudioModes`). */
export function prismReferenceAudioModeNeed(mode: Exclude<PrismReferenceAudioRequirement, "pitch">): string {
  return `${PRISM_REFERENCE_AUDIO_NEED_PREFIX}${mode}`
}
const PRISM_REFERENCE_AUDIO_NEED_PREFIX = "prismReferenceAudio:"

/** The need of a Prism trend holding a value no id says: an engine that takes the pitch shift (`castSwap.prismReferenceAudioPitch`). */
export const PRISM_REFERENCE_AUDIO_PITCH_NEED = "prismReferenceAudioPitch"

/** The need of a reference audio requirement. */
export function prismReferenceAudioNeedOf(requirement: PrismReferenceAudioRequirement): string {
  return requirement === "pitch" ? PRISM_REFERENCE_AUDIO_PITCH_NEED : prismReferenceAudioModeNeed(requirement)
}

/** The requirement a `prismReferenceAudio:<mode>` or `prismReferenceAudioPitch` need names, or null for any other need. */
function prismReferenceAudioRequirementOfNeed(need: string): PrismReferenceAudioRequirement | null {
  if (need === PRISM_REFERENCE_AUDIO_PITCH_NEED) return "pitch"
  if (!need.startsWith(PRISM_REFERENCE_AUDIO_NEED_PREFIX)) return null
  const mode = need.slice(PRISM_REFERENCE_AUDIO_NEED_PREFIX.length)
  return PRISM_REFERENCE_AUDIO_REQUIREMENTS.find((r) => r !== "pitch" && r === mode) ?? null
}

/** The need of a Kling 4 trend whose reference audio is off the default of its audio out (`pulseReferenceAudio`, `castSwap.pulseReferenceAudio`). */
export const PULSE_REFERENCE_AUDIO_NEED = "pulseReferenceAudio"

/** The need of a trend that sets its preparation steps (`steps`, `castSwap.steps`). */
export const STEPS_NEED = "steps"

/** The need of a trend that sets "Body from the clip" On with a prompt of its own (`steps.clipBody`, `castSwap.clipBodySheet`). */
export const CLIP_BODY_NEED = "clipBodySheet"

/** The need of a trend that sets the shot list away from its defaults (`steps.shotList`, `castSwap.shotList`). */
export const SHOT_LIST_NEED = "shotList"

/** The need of a trend whose shot list asks for speech (`steps.shotList.<style>.speech`, `castSwap.shotListSpeech`). */
export const SHOT_LIST_SPEECH_NEED = "shotListSpeech"

/** The need of a trend that turns "Style the role pictures" On (`steps.styleRefs`, `castSwap.styleRefs`). */
export const STYLE_REFS_NEED = "styleRefs"

/** The need of a Flexible trend on the new prompt wording (`promptWording: "new"`, `castSwap.promptWordings`). */
export const PROMPT_WORDING_NEED = "promptWording:new"

/** The need of a trend whose runs can keep a person's own face (the Face chip, `castSwap.roleFace`). */
export const ROLE_FACE_NEED = "roleFace"

/**
 * The need of a masked trend whose runs can keep a person's own face: a run that keeps one face while another person
 * takes a new one needs its stored mask remade (`castSwap.roleFaceStoredMask`).
 */
export const ROLE_FACE_STORED_MASK_NEED = "roleFaceStoredMask"

const SOURCE_MODE_NAMES: Readonly<Record<FaceMaskingSource, string>> = {
  faces: "Faces hidden",
  "full-depth": "Full depth",
  "keep-people": "Keep people",
}

export { castSwapEnginesOf }

/**
 * What every environment's engine must support for this draft, in report order
 * (`livePrismReferenceAudio`: the live version's reference audio, as stored; left
 * out: nothing live on Prism).
 */
function needsOf(data: TrendVersionData, livePrismReferenceAudio?: unknown): string[] {
  const engine = engineOf(data)
  const kinds: TrendSlotKind[] = []
  for (const s of data.slots) if (!kinds.includes(s.kind)) kinds.push(s.kind)
  return [
    "trendRun",
    ...kinds,
    ...(data.references.length > 0 ? ["fixedReferences"] : []),
    ...(faceMaskingOn(data.faceMasking) ? ["faceMasking", "storedFaceMask"] : []),
    // Erased marks, a depth mode, or person variants: a run must use the stored mask (or variant) it is
    // sent, and the engine must refuse to mask per run instead.
    ...(faceMaskStoredRequired(data) || faceMaskVariantsApply(data) ? ["storedFaceMaskRequired"] : []),
    // The head (the default) is every masking engine's: only the face alone, or the whole person, is a need of its own.
    ...(faceMaskingOn(data.faceMasking) && faceMaskTargetOf(data.faceMasking) === "face" ? [FACE_ONLY_NEED] : []),
    ...(faceMaskingOn(data.faceMasking) && faceMaskTargetOf(data.faceMasking) === "body"
      ? [faceMaskingSourceOf(data.faceMasking) === "faces" ? HIDE_BODY_NEED : BODY_NEED]
      : []),
    // The face mesh: an engine from before it refuses the key (and a run there is sent without it).
    ...(faceMaskingOn(data.faceMasking) && faceMeshOn(data.faceMasking) ? [FACE_MESH_NEED] : []),
    // Role outlines: an engine from before them would be sent the ringed clip and no word of the rings.
    ...(roleOutlinesOn(data.faceMasking) ? [ROLE_OUTLINES_NEED] : []),
    // A depth colormap: an engine from before it is sent none, and draws the source's default.
    ...depthColormapNeeds(data),
    // A depth model size: an engine from before it is sent none, and draws with the large model.
    ...depthModelSizeNeeds(data),
    ...trendMaskEffectNeeds(data.faceMasking),
    // Prism's reference audio beyond what every engine takes: an engine from before it is sent the full audio.
    ...prismReferenceAudioModeNeeds(data, livePrismReferenceAudio),
    // Pulse's reference audio off the default of its audio out: an engine from before it is never sent the key.
    ...(pulseReferenceAudioSet(data) ? [PULSE_REFERENCE_AUDIO_NEED] : []),
    // The preparation steps: an engine from before them strips the key (and a run there is sent without it).
    // ("Body from the clip" Off, or On with no prompt, is safe everywhere: not a need.)
    ...(stepsSet(stepsThatNeedTheEngine(data.steps)) ? [STEPS_NEED] : []),
    // "Body from the clip" On with a prompt of its own: an engine without it would run its default instead.
    ...(clipBodyNeedsEngine(data.steps?.clipBody) ? [CLIP_BODY_NEED] : []),
    // The shot list away from its defaults: an engine without it is sent none.
    ...(shotListNeedsEngine(data.steps?.shotList) ? [SHOT_LIST_NEED] : []),
    // The shot list's speech (and its mouths): an engine without it is sent the shot list without them.
    ...(shotListSpeechSet(data.steps?.shotList) ? [SHOT_LIST_SPEECH_NEED] : []),
    // "Style the role pictures" On: an engine without it is sent none (and would not style the pictures).
    ...(styleRefsNeedsEngine(data.steps?.styleRefs) ? [STYLE_REFS_NEED] : []),
    // The new Flex wording: an engine without it is sent none (and words the prompt as today).
    ...(trendPromptWordingSent(data) ? [PROMPT_WORDING_NEED] : []),
    // The Face chip: an engine without it ignores `face` and would hide a face nothing replaces; on a stored mask, one
    // that cannot remake it refuses the runs that keep one face and remake another.
    ...(trendMayKeepFaces(data) ? [ROLE_FACE_NEED] : []),
    ...(trendMayKeepFaces(data) && faceMaskingOn(data.faceMasking) ? [ROLE_FACE_STORED_MASK_NEED] : []),
    // A pre prompt either run sends: the full run's, or the preview's own while it offers one.
    ...(promptModesOf(data).some((mode) => withPromptsFor(data, mode).prePrompt) ? ["trendPrePrompt"] : []),
    // Seedance 2.5 is every engine's: only another engine is a need of its own.
    ...(engine !== CAST_SWAP_ENGINE_WHEN_OMITTED ? [engine] : []),
    ...CAST_SWAP_RESOLUTIONS_BY_ENGINE[engine],
    "fullQuality",
  ]
}

/** The draft's depth colormap need, when its masking is on and names a colormap that changes what is drawn. */
function depthColormapNeeds(data: TrendVersionData): string[] {
  const colormap = faceMaskingOn(data.faceMasking) ? depthColormapSent(data.faceMasking) : undefined
  return colormap === undefined ? [] : [depthColormapNeed(colormap)]
}

/** The draft's depth model size need, when its masking is on and names a size that changes the render. */
function depthModelSizeNeeds(data: TrendVersionData): string[] {
  const size = faceMaskingOn(data.faceMasking) ? depthModelSizeSent(data.faceMasking) : undefined
  return size === undefined ? [] : [depthModelSizeNeed(size)]
}

/**
 * A Prism draft's reference audio needs: each requirement of what it holds at
 * some resolution, less a value no id says that the live version holds there as
 * it is (publishing it changes nothing, so it is no reason to refuse).
 */
function prismReferenceAudioModeNeeds(data: TrendVersionData, livePrismReferenceAudio?: unknown): string[] {
  if (engineOf(data) !== "seedance-2-5") return []
  const choice = prismReferenceAudioByResolutionOf(data.prismReferenceAudio)
  const unreadable = prismReferenceAudioUnreadableRequirementsOf(choice)
  const changed = prismReferenceAudioUnreadableRequirementsOf(prismReferenceAudioChangedFrom(choice, prismReferenceAudioByResolutionOf(livePrismReferenceAudio)))
  return prismReferenceAudioRequirementsOf(choice)
    .filter((r) => !unreadable.includes(r) || changed.includes(r))
    .map(prismReferenceAudioNeedOf)
}

/** Whether a Kling 4 draft's reference audio is off the default of its audio out at some resolution (what its runs send). */
export function pulseReferenceAudioSet(data: Pick<TrendVersionData, "engine" | "pulseAudio" | "pulseReferenceAudio">): boolean {
  if (engineOf(data) !== "kling-4") return false
  return pulseReferenceAudioNotDefault(parseNodaroMotionPulseReferenceAudio(data.pulseReferenceAudio), data.pulseAudio) !== undefined
}

function missingNeeds(env: EngineEnvironment, needs: string[]): string[] {
  const cs = env.supports.castSwap
  if (!cs) return ["castSwap"]
  return needs.filter((need) => {
    if (need === "trendRun") return cs.trendRun !== true
    if (need === "fullQuality") return cs.fullQuality !== true
    if (need === "fixedReferences") return cs.fixedReferences !== true
    if (need === "faceMasking") return cs.faceMasking !== true
    if (need === "storedFaceMask") return cs.storedFaceMask !== true
    if (need === "storedFaceMaskRequired") return cs.storedFaceMaskRequired !== true
    if (need === FACE_ONLY_NEED) return !faceMaskTargetsOf(cs).includes("face")
    if (need === BODY_NEED) return !faceMaskTargetsOf(cs).includes("body")
    if (need === HIDE_BODY_NEED) return !engineMasksTarget(cs, "body", "faces")
    if (need === FACE_MESH_NEED) return !engineDrawsFaceMesh(cs)
    const supportsMaskEffect = supportsTrendMaskEffect(need, cs)
    if (supportsMaskEffect !== undefined) return !supportsMaskEffect
    if (need === ROLE_OUTLINES_NEED) return !engineDrawsRoleOutlines(cs)
    const colormap = depthColormapOfNeed(need)
    if (colormap !== null) return !engineDrawsDepthColormap(cs, colormap)
    const size = depthModelSizeOfNeed(need)
    if (size !== null) return !engineDrawsDepthModelSize(cs, size)
    const audio = prismReferenceAudioRequirementOfNeed(need)
    if (audio !== null) return !engineMeetsPrismReferenceAudioRequirement(cs, audio)
    if (need === STEPS_NEED) return !engineTakesSteps(cs)
    if (need === CLIP_BODY_NEED) return !engineTakesClipBodySheet(cs)
    if (need === SHOT_LIST_NEED) return !engineTakesShotList(cs)
    if (need === SHOT_LIST_SPEECH_NEED) return !engineTakesShotListSpeech(cs)
    if (need === STYLE_REFS_NEED) return !engineTakesStyleRefs(cs)
    if (need === PROMPT_WORDING_NEED) return !engineTakesPromptWording(cs, "new")
    if (need === ROLE_FACE_NEED) return !engineTakesRoleFace(cs)
    if (need === ROLE_FACE_STORED_MASK_NEED) return !engineTakesRoleFaceStoredMask(cs)
    if (need === PULSE_REFERENCE_AUDIO_NEED) return !engineTakesPulseReferenceAudioIn(cs)
    if (need === "trendPrePrompt") return cs.trendPrePrompt !== true
    if ((CAST_SWAP_ENGINES as readonly string[]).includes(need)) return !(castSwapEnginesOf(cs) as readonly string[]).includes(need)
    if ((RESOLUTIONS as readonly string[]).includes(need)) return !(cs.resolutions ?? []).includes(need as TrendResolution)
    return !(cs.roleKinds ?? []).includes(need as TrendSlotKind)
  })
}

/** The most images a run of this version sends, as the route counts them (a trend run prepares its references). */
export function klingWorstImages(data: Pick<TrendVersionData, "slots" | "references">): number {
  return castSwapImagesSent(
    data.slots.map((s) => ({ kind: s.kind, images: MAX_IMAGES_PER_SLOT })),
    data.references.reduce((n, r) => n + r.images.length, 0),
  )
}

export function publishBlockers(
  data: TrendVersionData,
  environments: readonly EngineEnvironment[],
  required: readonly string[],
  promptPartProblems: readonly TrendPromptPartProblem[] = [],
  livePrismReferenceAudio?: unknown,
  offer?: VideoRemakeOffer | null,
): PublishBlocker[] {
  const out: PublishBlocker[] = []
  if (!data.source) out.push({ code: "source_missing" })
  else if (!data.source.display) out.push({ code: "source_display_missing" })
  // A trend that hides its original shows Example 1 in its place: it needs one.
  if (data.hideOriginal === true && data.examples.length === 0) {
    out.push({
      code: "hide_original_needs_example",
      message: "This trend hides its original, so visitors see Example 1 in its place: add at least one example, or show the original.",
    })
  }
  // The preview's input clip, cut ahead of time: a trend that offers a preview publishes with a current one only.
  const clip = previewClipState(data)
  if (clip.kind === "missing") {
    out.push({ code: "preview_clip_missing", message: "The 4 s preview's input clip is not prepared yet. Save the draft, or publish again, to cut it." })
  } else if (clip.kind === "out_of_date") {
    out.push({ code: "preview_clip_out_of_date", why: clip.why, message: PREVIEW_CLIP_OUT_OF_DATE_MESSAGES[clip.why] })
  }
  if (!data.slots.some((s) => s.required)) out.push({ code: "no_required_slot" })
  // A required slot needs pictures in every example; an optional one an example has none for stays as in the clip.
  data.examples.forEach((ex, i) => {
    const missing = data.slots
      .filter((s) => s.required && !(Object.hasOwn(ex.slots, s.key) && (ex.slots[s.key]?.length ?? 0) > 0))
      .map((s) => s.key)
    if (missing.length > 0) out.push({ code: "example_slots_incomplete", example: i + 1, slots: missing })
  })
  const parsed = trendVersionDataSchema.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    out.push({ code: "invalid_data", message: issue ? `${issue.path.join(".") || "data"}: ${issue.message}` : "Invalid trend data." })
  }
  // One blocker per message: a preview held to both namings may be over in the same way twice.
  const budgetMessages = new Set<string>()
  for (const { mode, texts } of promptRunsOf(data)) {
    // The texts a run in this mode sends: the preview's own role names, reference lines and prompts where it has
    // them, and once more with each slot's roleName when a preview may carry the stored scene description.
    const budget = promptBudget(texts)
    const trendLen = texts.trendPrompt?.length ?? 0
    const what = mode === "preview" ? "4 s preview: the" : "The"
    let message: string | null = null
    if (trendLen > budget.trendPromptMax) {
      message = `${what} trend prompt is ${trendLen} characters; with the user's details (up to ${TREND_DETAILS_MAX}) the most is ${budget.trendPromptMax}.`
    } else if (budget.room < 0) {
      const kling = engineOf(data) === "kling-4" ? " on Kling 4" : ""
      message = `${what} pre and trend prompts are ${(texts.prePrompt?.length ?? 0) + trendLen} characters together; with the engine's own text and the user's details the most${kling} is ${Math.max(0, budget.promptsMax)}.`
    }
    if (message !== null && !budgetMessages.has(message)) {
      budgetMessages.add(message)
      out.push({ code: "prompt_budget", message })
    }
  }
  // Kling 4 takes at most 10 images a run, as the route counts them: every slot filled to its 3,
  // a prepared one (person, pet, product: a trend run prepares) as one, plus the fixed references.
  const images = klingWorstImages(data)
  if (engineOf(data) === "kling-4" && images > CAST_SWAP_KLING_MAX_IMAGES) {
    out.push({
      code: "too_many_images",
      message: `A run can send ${images} images (1 per person, pet or product slot, prepared; 3 per location slot; plus the fixed references); Kling 4 takes at most ${CAST_SWAP_KLING_MAX_IMAGES}.`,
    })
  }

  if (fullDepthClipTooLong(data)) {
    out.push({
      code: "full_depth_clip_too_long",
      message: `The source clip is ${data.source!.durationSec.toFixed(1)} s: sending the original as a second video takes clips up to ${FULL_DEPTH_ORIGINAL_PUBLISH_MAX_SEC} s. Use a shorter clip, or take the scene from a description or from nothing.`,
    })
  }

  if (promptPartProblems.length > 0) {
    out.push({
      code: "prompt_parts_invalid",
      problems: [...promptPartProblems],
      message: `The engine prompt changes no longer fit this trend: ${promptPartProblems.map((p) => p.message).join(" ")}`,
    })
  }

  const source = faceMaskingOn(data.faceMasking) ? faceMaskingSourceOf(data.faceMasking) : "faces"
  if (faceMaskingOn(data.faceMasking)) {
    const mask = faceMaskState(data, environments, required)
    if (mask.status === "none") {
      out.push({
        code: "face_mask_missing",
        message: source === "faces" ? "This trend masks faces: make its face mask and approve it." : "This trend prepares its clip ahead of time: make it and approve it.",
      })
    }
    for (const r of mask.reasons) {
      out.push({ code: "face_mask_out_of_date", why: r.why, ...(r.why === "plugin_recipe" ? { env: r.env } : {}), message: OUT_OF_DATE_MESSAGES[r.why] })
    }
    out.push(...variantBlockers(data, mask.status === "approved"))
    out.push(...faceChipStoredMaskBlockers(data, mask.status === "approved"))
  }

  const needs = needsOf(data, livePrismReferenceAudio)
  for (const env of required) {
    const row = environments.find((e) => e.env === env)
    if (!row) {
      out.push({ code: "engine_unknown", env })
      continue
    }
    if (engineOf(data) === "happywan") {
      const cs = row.supports.castSwap
      if (cs?.waveTrends !== true) out.push({ code: "engine_unsupported", env, need: "waveTrends" })
      for (const id of ["nodaro-wave", "nodaro-wave-prime"] as const) {
        if (id === "nodaro-wave-prime" && data.engine !== id) continue
        if (!offeredUnderRule(id, videoRemakeIdDeclared(cs, id), offer, env)) out.push({ code: "engine_unsupported", env, need: id })
      }
    }
    // A depth mode an engine does not declare: it would strip `source` and mask faces (or refuse the run).
    if (source !== "faces" && !(row.supports.castSwap?.sourceModes ?? []).includes(source)) {
      out.push({
        code: "face_mask_source_unsupported",
        env,
        need: source,
        message: `${env}: this environment's Cast Swap engine cannot run the clip preparation "${SOURCE_MODE_NAMES[source]}" yet.`,
      })
    }
    // Prompt part overrides an engine does not declare it takes: the run would be sent its defaults.
    if (promptPartTexts(data.promptParts) && row.supports.castSwap?.promptParts !== true) {
      out.push({
        code: "prompt_parts_unsupported",
        env,
        need: "promptParts",
        message: `${env}: this environment's Cast Swap engine cannot take the trend's engine prompt changes yet: reset them, or wait for the engine.`,
      })
    }
    out.push(...promptStyleBlockers(data, env, row.supports.castSwap))
    for (const need of missingNeeds(row, needs)) out.push({ code: "engine_unsupported", env, need })
  }
  return out
}

/**
 * The Face chip on a stored mask (decided 2026-11-20, role-face.ts): a run that
 * keeps one person's face while another takes a new one is sent what the
 * engine remakes the mask from, and refused without it
 * (`role_face_with_stored_mask`). So a faces-hidden trend (`facesHiddenMask`; a depth
 * preparation is left to the engine) with two people or more
 * whose runs can keep a face needs, for each slot that can keep its own,
 * that slot's role outline (role outlines on, with marks of the slot:
 * `face_chip_needs_role_outlines`, `slots` those people), and, once its mask
 * is approved, the mask as it was before its marks from these base settings
 * (`face_chip_needs_raw_mask`); and, when its runs can leave a marked person
 * empty (`faceMaskVariantsApply`), `face_chip_with_person_masks`: those runs
 * use a per-person variant, which cannot be remade for a kept face.
 */
function faceChipStoredMaskBlockers(data: TrendVersionData, maskApproved: boolean): PublishBlocker[] {
  const out: PublishBlocker[] = []
  const people = faceSlotsWithoutOutlines(data)
  if (people.length > 0) {
    out.push({
      code: "face_chip_needs_role_outlines",
      slots: people,
      message: `People can keep their own face in ${people.join(", ")}, and this trend runs on a stored face mask: turn on role outlines and draw ${people.length === 1 ? "that person's" : "each of those people's"} boxes, or hide Face there, or runs that keep one face and give another a new one are refused.`,
    })
  }
  const mayKeep = facesHiddenMask(data) && data.slots.filter((s) => s.kind === "person").length >= 2 && trendMayKeepFaces(data)
  if (mayKeep && maskApproved && roleFaceRemakeFor(data).raw === undefined) {
    out.push({
      code: "face_chip_needs_raw_mask",
      message: "People can keep their own face in this trend, but its approved face mask kept no copy from before its marks, so a run that keeps one face and gives another a new one is refused. Make the face mask again.",
    })
  }
  // A run that leaves a marked person empty is sent that person's mask (a per-person variant), which no engine can
  // remake for a kept face: the variant keeps a filled person's share of a blob (its `keep` boxes), which the remake's
  // raw mask, erase and role boxes cannot say. So such a run that mixes faces would be refused (decided 2026-11-20).
  const emptiable = mayKeep ? emptiablePeople(data) : []
  if (emptiable.length > 0) {
    out.push({
      code: "face_chip_with_person_masks",
      slots: emptiable,
      message: `People can keep their own face in this trend, and runs that leave ${emptiable.join(", ")} empty use a person mask, which cannot be made again for a kept face: such runs that keep one face and give another a new one are refused. Hide Face, or give ${emptiable.length === 1 ? "that person" : "those people"} pictures in every example.`,
    })
  }
  return out
}

/**
 * The person variants' blockers: the cap on marked people a run can leave empty (always), then,
 * when runs can leave a marked person empty and the base mask is approved
 * and up to date (`baseApproved`; otherwise the base's own blocker says it),
 * every variant missing or out of date.
 */
function variantBlockers(data: TrendVersionData, baseApproved: boolean): PublishBlocker[] {
  const people = emptiablePeople(data)
  if (people.length > MAX_MARKED_PEOPLE) {
    return [{
      code: "face_mask_people_over_cap",
      slots: people,
      message: `${people.length} optional people with face marks can be left empty by a run; at most ${MAX_MARKED_PEOPLE} may. Give ${people.length - MAX_MARKED_PEOPLE} of them an original look or pictures in every example, or remove their face marks.`,
    }]
  }
  const state = faceMaskVariantsState(data)
  if (!state.applies || !baseApproved) return []
  if (state.baseProblem !== null) {
    return [{
      code: "face_mask_variant_missing",
      message: "The approved face mask kept no copy from before its marks, so no person mask can be made from it. Make the face mask again, then the person masks.",
    }]
  }
  return state.variants.flatMap((v): PublishBlocker[] => {
    const who = v.emptySlots.join(", ")
    if (v.status === "approved") return []
    if (v.status === "out_of_date") {
      return [{ code: "face_mask_variant_out_of_date", slots: v.emptySlots, message: `The face mask for runs without ${who} was made from older marks or another face mask. Make the person masks again.` }]
    }
    const what = v.status === "making" ? "is still being made" : v.status === "failed" ? "failed" : "has not been made"
    return [{ code: "face_mask_variant_missing", slots: v.emptySlots, message: `The face mask for runs without ${who} ${what}. Make the person masks.` }]
  })
}
