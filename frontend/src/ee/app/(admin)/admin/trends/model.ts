/**
 * The trend editor's form model (pure): the server draft ↔ the form the
 * screen edits, the limits the server enforces (so Save is off before a 400),
 * the image count against the 30 cap, and publish blockers as sentences.
 *
 * The server's schemas are strict (backend/src/ee/lib/trends/schemas.ts): a
 * save must carry no client-only field, a slot only its own kind's chips (a
 * location none), and no optional text whose English is empty.
 *
 * The 4 s preview's own prompt parts (a slot's `previewRoleName`, a
 * reference's `previewLine`, `previewPrePrompt`, `previewTrendPrompt`) are
 * saved only when they have text: an empty one runs the full run's text
 * (`withPromptsFor` in `@nodaro/render-rules`, the server's rule too). They are kept while
 * the trend offers no preview, and checked against the budget only while it
 * does.
 */
import { SOURCE_SECONDS, WAVE_SECONDS } from "./components/source-intake/edit"
import { LANGUAGES } from "@nodaro/shared/i18n"
import { DEFAULT_VIDEO_MASK_PROVIDER } from "@nodaro/shared/media"
import {
  CAST_SWAP_FACE_MASKING_BOUNDS,
  CAST_SWAP_FACE_MASKING_DEFAULTS,
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  castSwapEngineOfRun,
  CAST_SWAP_KLING_MAX_IMAGES,
  TREND_PROMPT_LIMITS,
} from "@nodaro/shared/models"
import {
  CAST_SWAP_DEPTH_BLUR_BOUNDS,
  CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS,
  CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS,
  castSwapImagesSent,
  faceMaskMarkSlot,
  previewMayUseStoredRoleNames,
  promptRunsOf,
  slotMarkAllowed,
  TREND_DETAILS_MAX,
  trendPromptBudget,
  withPromptsFor,
  type TrendPromptBudget,
  type TrendPromptSource,
} from "@nodaro/render-rules"
import {
  clipPreparationIssues,
  clipPreparationName,
  clipPreparationOf,
  depthBlurKindOf,
  depthColormapSaved,
  depthModelSizeSaved,
  faceMeshMinFaceHeightSaved,
  roleOutlinesOn,
} from "./clip-preparation"
import { FULL_DEPTH_SCENES } from "./prompt-style"
import { faceMeshLinesSaved } from "./face-mesh-layers"
import { normaliseShotList } from "./shot-list"
import type {
  AdminTrendData,
  AdminTrendEngine,
  AdminTrendModel,
  AdminTrendKlingLength,
  AdminTrendFaceMasking,
  AdminTrendFaceMaskingZone,
  AdminTrendPreviewClip,
  AdminTrendReference,
  AdminTrendSlot,
  TrendChipKey,
  TrendChoice,
  TrendDraftBody,
  TrendLocalizedText,
  TrendPublishBlocker,
  TrendSlotKind,
  CastSwapPromptStyleId,
  CastSwapPromptWordingId,
  CastSwapPulseAudioId,
  CastSwapPrismReferenceAudioByResolution,
  CastSwapPulseReferenceAudioByResolution,
  CastSwapSteps,
} from "@/lib/api"
import { prismReferenceAudioByResolutionOf, prismReferenceAudioNotDefault } from "./prism-reference-audio"
import { pulseReferenceAudioNotDefault, pulseReferenceAudioOf } from "./pulse-reference-audio"

export const MAX_TREND_IMAGES = 30
export const MAX_IMAGES_PER_SLOT = 3
export const MAX_REFERENCES = 5
export const PREVIEW_SECONDS = 4
export const MAX_TREND_PROMPT = TREND_PROMPT_LIMITS.trendPromptMax
export const MAX_PRE_PROMPT = TREND_PROMPT_LIMITS.prePromptMax

/**
 * The room a trend's prompts leave for the user's details, and the texts a 4 s
 * preview run sends: `@nodaro/render-rules`' trend-prompts.ts, the one rule
 * the server's publish check and composition run too
 * (backend/src/ee/lib/trends/prompt-budget.ts, prompt-parts.ts).
 */
export { hasOwnPreviewPrompts } from "@nodaro/render-rules"
export { TREND_DETAILS_MAX }

export type PromptBudget = TrendPromptBudget

/**
 * The budget of these texts: the trend prompt shares the engine's post prompt
 * field with the details, and the pre and trend prompts share the whole-prompt
 * cap (Kling 4's less the engine text of its own slots and references).
 */
export function promptBudget(
  form: Pick<TrendForm, "prePrompt" | "trendPrompt"> & Partial<Pick<TrendForm, "engine" | "slots" | "references">>,
): PromptBudget {
  return trendPromptBudget(form)
}

/** The form with the texts a 4 s preview run sends in the full run's fields (the preview's own, else the full run's). */
export function withPreviewPrompts<F extends TrendPromptSource>(form: F): F {
  return withPromptsFor(form, "preview")
}

/**
 * The 4 s preview's budget at its tightest: with its own role names, and,
 * while a preview may carry the stored scene description
 * (`previewMayUseStoredRoleNames`: it then names each role by its role name),
 * with those too. What the preview's room counter shows.
 */
export function previewPromptBudget(
  form: Pick<TrendForm, "prePrompt" | "trendPrompt" | "previewPrePrompt" | "previewTrendPrompt" | "slots" | "references" | "faceMasking"> &
    Partial<Pick<TrendForm, "engine">>,
): PromptBudget {
  const own = promptBudget(withPromptsFor(form, "preview"))
  if (!previewMayUseStoredRoleNames(form)) return own
  const stored = promptBudget(withPromptsFor(form, "preview", "stored"))
  return stored.room < own.room ? stored : own
}

/**
 * Face masking's engine defaults (shown as placeholders, never written into the
 * draft) and bounds (`@nodaro/shared`'s, which the server's schema reads too:
 * backend/src/lib/cast-swap-face-masking.ts).
 */
export const FACE_MASKING_DEFAULTS = CAST_SWAP_FACE_MASKING_DEFAULTS
export const FACE_MASKING_BOUNDS = CAST_SWAP_FACE_MASKING_BOUNDS
/**
 * The blur strength a trend's and the Motion setting take (`[0.1, 5]` %,
 * what every engine takes), and the Precise setting's heavier one (`[0.1, 20]`):
 * the server's schemas read the same.
 */
export const TREND_BLUR_STRENGTH_PCT_BOUNDS = FACE_MASKING_BOUNDS.blurStrengthPct
export const PRECISE_BLUR_STRENGTH_PCT_BOUNDS = CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS
/** A full-depth setting's depth blur: whole steps, 0 (off) to 40 (`@nodaro/render-rules`, which the server's schema reads too). */
export const DEPTH_BLUR_BOUNDS = CAST_SWAP_DEPTH_BLUR_BOUNDS
export const ZONE_SIDES = ["leftPct", "rightPct", "topPct", "bottomPct"] as const satisfies ReadonlyArray<keyof AdminTrendFaceMaskingZone>
export const SLOT_KEY_RE = /^[a-z0-9_]{1,32}$/
/** The server's slug rule (migration 549's CHECK); `runs` and `tags` are taken by the run and tag lists. */
const TREND_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const RESERVED_SLUGS: ReadonlySet<string> = new Set(["runs", "tags"])
export const isTrendSlug = (slug: string): boolean => TREND_SLUG_RE.test(slug) && !RESERVED_SLUGS.has(slug)
export const SLOT_KINDS: readonly TrendSlotKind[] = ["person", "location", "product", "pet"]
export const SLOT_CAPS: Readonly<Record<TrendSlotKind, number>> = { person: 6, location: 1, product: 3, pet: 3 }

/** The chips each kind carries (Cast Swap's per-role traits). A location has none. */
export const CHIPS_BY_KIND: Readonly<Record<TrendSlotKind, readonly TrendChipKey[]>> = {
  person: ["body", "outfit", "hair", "face"],
  pet: ["body", "coat"],
  product: ["shape", "finish"],
  location: [],
}

export const CHIP_LABELS: Readonly<Record<TrendChipKey, string>> = {
  body: "Body",
  outfit: "Outfit",
  hair: "Hair",
  face: "Face",
  coat: "Coat",
  shape: "Shape",
  finish: "Finish",
}

/**
 * The chips a slot shows only when its `chips` lists them (the server's `OPT_IN_CHIPS`, decided 2026-11-20): the Face
 * chip came after trends, so a slot with no `chips` keeps showing what it did, and a run of it sends no face.
 */
export const OPT_IN_CHIPS: readonly TrendChipKey[] = ["face"]

/** What a slot with no `chips` shows: every chip of its kind but the opt-in ones. */
function defaultShownChips(kind: TrendSlotKind): TrendChipKey[] {
  return CHIPS_BY_KIND[kind].filter((c) => !OPT_IN_CHIPS.includes(c))
}

/** Whether a list of shown chips (in the kind's order) is what a slot with no `chips` shows. */
function isDefaultShown(kind: TrendSlotKind, shown: readonly TrendChipKey[]): boolean {
  const all = defaultShownChips(kind)
  return shown.length === all.length && all.every((c) => shown.includes(c))
}

/** A chip's line under its select, where it needs one. */
export const CHIP_HINTS: Readonly<Partial<Record<TrendChipKey, string>>> = {
  face: "From the picture (default) or from the video. From the video keeps the person's own face; use it to change only clothes, hair or build.",
}

export interface FormSlot extends AdminTrendSlot {
  /** Client-only list identity (never sent). */
  uid: string
  /** Not in the saved draft yet, so its key may still change (saved keys are stable). */
  isNew: boolean
}

export interface FormReference extends AdminTrendReference {
  uid: string
}

export interface TrendForm {
  name: TrendLocalizedText
  description: TrendLocalizedText
  source: AdminTrendData["source"]
  previewStart: number | null
  slots: FormSlot[]
  references: FormReference[]
  trendPrompt: string
  prePrompt: string
  /** The 4 s preview's own trend prompt; "" = the trend prompt. */
  previewTrendPrompt: string
  /** The 4 s preview's own pre prompt; "" = the pre prompt. */
  previewPrePrompt: string
  /** As stored: undefined = the draft has none (masking off). */
  faceMasking: AdminTrendFaceMasking | undefined
  /** As stored: undefined = the draft names none (Seedance 2.5), so loading an old draft is no change. */
  engine: AdminTrendModel | undefined
  /** As stored: the trend runs on its engine's Flash choice (Nodaro Prism Flash, Nodaro Pulse Flash); undefined = the engine itself. */
  flash?: true
  /** As stored: undefined = none set ("cut-end"). Saved only while the engine is Kling 4. */
  klingLength: AdminTrendKlingLength | undefined
  /** As stored: undefined = none set ("original"). Saved only while the engine is Kling 4. */
  pulseAudio: CastSwapPulseAudioId | undefined
  /**
   * Per output resolution, a mode and a pitch shift (as stored, or as the
   * select set it): undefined, or a resolution left out, = the default, the
   * full mix at +4 (a plain id stored earlier is read as that id at every
   * resolution). Saved, its resolutions off the default only, each as today's
   * id where one says it, only while the engine is Prism (Seedance 2.5, also a
   * draft naming none).
   */
  prismReferenceAudio: CastSwapPrismReferenceAudioByResolution | undefined
  /**
   * Per output resolution, a mode and a pitch shift (as stored, or as the
   * select set it): undefined, or a resolution left out, = the default of the
   * form's Pulse audio (the full mix at +4 with the original audio, at 0 with
   * Kling's audio). Saved, its resolutions off that default only, only while
   * the engine is Pulse (Kling 4).
   */
  pulseReferenceAudio: CastSwapPulseReferenceAudioByResolution | undefined
  /** As stored: undefined = the clip preparation's default (prompt-style.ts). */
  promptStyle: CastSwapPromptStyleId | undefined
  /** As stored: undefined = "current" (prompt-wording.ts). Read only when the prompt style is Flexible. */
  promptWording: CastSwapPromptWordingId | undefined
  /**
   * The 4 s preview's input clip as loaded, READ-ONLY: server-owned (made on
   * save), never sent by `fromForm`, so it never makes the form dirty. Read
   * it through `previewClipStatus`.
   */
  previewClip: AdminTrendPreviewClip | undefined
  /** Visitors see Example 1 as the original; the original clip is never shown. Saved only when on. */
  hideOriginal: boolean
  /** With no person to replace, the first try sends the source clip. Saved only when on. */
  noPersonSourceClip: boolean
  /** The preparation steps, as stored: undefined (or `{}`) = none set, today's run; saved only when something is set. */
  steps?: CastSwapSteps
}

let uidSeq = 0
export const newUid = () => `u${++uidSeq}`

export function toForm(draft: AdminTrendData): TrendForm {
  return {
    name: { ...draft.name },
    description: { en: "", ...draft.description },
    source: draft.source ? { ...draft.source } : null,
    previewStart: draft.previewStart,
    slots: draft.slots.map((s) => ({ ...s, ...(s.defaultImages ? { defaultImages: [...s.defaultImages] } : {}), uid: newUid(), isNew: false })),
    references: draft.references.map((r) => ({ ...r, images: [...r.images], uid: newUid() })),
    trendPrompt: draft.trendPrompt ?? "",
    prePrompt: draft.prePrompt ?? "",
    previewTrendPrompt: draft.previewTrendPrompt ?? "",
    previewPrePrompt: draft.previewPrePrompt ?? "",
    faceMasking: draft.faceMasking ? structuredClone(draft.faceMasking) : undefined,
    engine: draft.engine,
    ...(draft.flash === true ? { flash: true as const } : {}),
    klingLength: draft.klingLength,
    pulseAudio: draft.pulseAudio,
    prismReferenceAudio: prismReferenceAudioByResolutionOf(draft.prismReferenceAudio),
    pulseReferenceAudio: draft.pulseReferenceAudio ? pulseReferenceAudioOf(draft.pulseReferenceAudio) : undefined,
    promptStyle: draft.promptStyle,
    promptWording: draft.promptWording,
    previewClip: draft.previewClip ? { ...draft.previewClip } : undefined,
    hideOriginal: draft.hideOriginal === true,
    noPersonSourceClip: draft.noPersonSourceClip === true,
    ...(draft.steps ? { steps: structuredClone(draft.steps) } : {}),
  }
}

/**
 * The 4 s preview's input clip against this draft: `"current"` = the stored
 * clip was cut from this source at this preview start, so a preview run of
 * the draft as it is edits it; `"stale"` = one is stored, but from another
 * source clip or start (remade on save); `"none"` = none stored, or no
 * preview offered. The server's `previewClipState` (backend preview-clip.ts),
 * less what only it knows: the cut's recipe and the face mask's pin (a
 * publish blocker says those).
 */
export type PreviewClipStatus = "none" | "current" | "stale"

export function previewClipStatus(form: Pick<AdminTrendData, "source" | "previewStart" | "previewClip">): PreviewClipStatus {
  const clip = form.previewClip
  if (!clip || form.previewStart === null || !form.source) return "none"
  return clip.sourceVideoUrl === form.source.videoUrl && clip.startSec === form.previewStart ? "current" : "stale"
}

/** The engine a run of this form uses: its own, else Seedance 2.5 (the server's `engineOf`). */
export function engineOfForm(form: Pick<TrendForm, "engine">): AdminTrendModel {
  return form.engine ?? CAST_SWAP_ENGINE_WHEN_OMITTED
}

export function trendBaseEngine(model: AdminTrendModel): AdminTrendEngine {
  return castSwapEngineOfRun(model)!
}

export function sourceLimits(model: AdminTrendModel) {
  return trendBaseEngine(model) === "happywan" ? WAVE_SECONDS : SOURCE_SECONDS
}

/** Only the keys that hold a number; undefined (the default margins) when none do; null (no margins) as it is. */
function cleanZone(z: AdminTrendFaceMaskingZone | null | undefined): AdminTrendFaceMaskingZone | null | undefined {
  if (z === null) return null
  if (!z) return undefined
  const out: AdminTrendFaceMaskingZone = {}
  for (const side of ZONE_SIDES) if (typeof z[side] === "number") out[side] = z[side]
  return Object.keys(out).length > 0 ? out : undefined
}

/** Whether the setting's fill is blur (a fill left out is the engine's default). Only then does
 *  the blur strength apply: the editor shows it, checks it and saves it only then. */
export function maskingUsesBlur(m: Pick<AdminTrendFaceMasking, "fill">): boolean {
  return (m.fill ?? FACE_MASKING_DEFAULTS.fill) === "blur"
}

/** The setting as saved: the mode, then only the keys that are set (the engine fills the rest). Also Admin → Video Remake's. */
export function cleanMasking(m: AdminTrendFaceMasking): AdminTrendFaceMasking {
  const zone = cleanZone(m.zone)
  const num = (v: number | undefined) => typeof v === "number" && Number.isFinite(v)
  return {
    mode: m.mode,
    // A trend's clip preparation; Faces hidden (the default) is saved as no key, as before it existed.
    ...(m.source && m.source !== "faces" ? { source: m.source } : {}),
    // Full depth's scene source (left out = a description); no other preparation takes it.
    ...(m.source === "full-depth" && m.scene ? { scene: m.scene } : {}),
    ...(m.target ? { target: m.target } : {}),
    ...(m.fill ? { fill: m.fill } : {}),
    ...(num(m.minFaceHeightPct) ? { minFaceHeightPct: m.minFaceHeightPct } : {}),
    ...(num(m.maxFaceHeightPct) ? { maxFaceHeightPct: m.maxFaceHeightPct } : {}),
    ...(zone !== undefined ? { zone } : {}),
    ...(maskingUsesBlur(m) && num(m.blurStrengthPct) ? { blurStrengthPct: m.blurStrengthPct } : {}),
    ...(num(m.threshold) ? { threshold: m.threshold } : {}),
    // The face mesh: only when on (off is no key, as before it existed), and never with Keep people.
    ...(m.faceMesh === true && clipPreparationOf(m) !== "keep-people" ? { faceMesh: true } : {}),
    // Role outlines: only when on (off is no key, as before they existed), Faces hidden only.
    ...(m.roleOutlines === true && clipPreparationOf(m) === "faces" ? { roleOutlines: true } : {}),
    // The depth colormap: only where it changes what is drawn (`depthColormapSaved`: depth drawn, not the
    // source's default, not under role outlines); else no key, as before the choice existed.
    ...(depthColormapSaved(m) ? { depthColormap: depthColormapSaved(m) } : {}),
    // The depth model size: only where it changes the render (`depthModelSizeSaved`: depth drawn, not large;
    // role outlines or not); else no key, as before the choice existed.
    ...(depthModelSizeSaved(m) ? { depthModelSize: depthModelSizeSaved(m) } : {}),
    // The depth blur: Full depth, or a Faces hidden depth fill, a whole number above 0 (0, or where no depth is drawn,
    // is no key, as before it existed).
    ...(depthBlurKindOf(m) !== null && num(m.depthBlur) && m.depthBlur! > 0 ? { depthBlur: m.depthBlur } : {}),
    // What the face mesh draws: its parts (not the full mesh, the default) or its layers, only with the mesh on, never Keep people's.
    ...faceMeshLinesSaved(m, m.faceMesh === true && clipPreparationOf(m) !== "keep-people"),
    // Full depth's smallest face with mesh lines: only with the mesh on, and only when set (empty is the engine's default,
    // no key, as before it existed; 0 and 10 are values).
    ...(faceMeshMinFaceHeightSaved(m) !== undefined ? { faceMeshMinFaceHeightPct: faceMeshMinFaceHeightSaved(m) } : {}),
    // The mask step's model (Admin → Video Remake's Precise setting alone): only when it is not the default (the
    // default is no key, as before it existed), in any mode (the Precise setting is read whatever its mode). Or, in its
    // place, its conditional mode's person-role count (never both: the count is the choice).
    ...(m.maskModelAutoMinRoles !== undefined
      ? { maskModelAutoMinRoles: m.maskModelAutoMinRoles }
      : m.maskModel !== undefined && m.maskModel !== DEFAULT_VIDEO_MASK_PROVIDER
        ? { maskModel: m.maskModel }
        : {}),
    // The wide head cover (Admin → Video Remake's Precise setting alone): only when chosen (as found is no key, as
    // before it existed), in any mode (the Precise setting is read whatever its mode).
    ...(m.headCover === "wide" ? { headCover: "wide" as const } : {}),
    // The trend's face mask marks, kept as they are (none = no key, as before marks existed).
    ...(m.marks && m.marks.length > 0 ? { marks: m.marks.map((mark) => ({ ...mark })) } : {}),
  }
}

/** Non-empty entries only, English first then the platform's language order (a stable shape to compare). */
function cleanText(t: TrendLocalizedText): TrendLocalizedText {
  const out: TrendLocalizedText = { en: t.en.trim() }
  for (const { id } of LANGUAGES) {
    const v = t[id]
    if (id !== "en" && typeof v === "string" && v.trim()) out[id] = v.trim()
  }
  return out
}

/** The source as saved; its display copy (what users see) is kept field by field, as the server's strict schema takes it. */
function cleanSource(s: AdminTrendData["source"]): AdminTrendData["source"] {
  if (!s) return null
  const d = s.display
  return {
    videoUrl: s.videoUrl,
    durationSec: s.durationSec,
    ...(s.width !== undefined ? { width: s.width } : {}),
    ...(s.height !== undefined ? { height: s.height } : {}),
    ...(s.sha256 !== undefined ? { sha256: s.sha256 } : {}),
    ...(d
      ? { display: { videoUrl: d.videoUrl, posterUrl: d.posterUrl, width: d.width, height: d.height, durationSec: d.durationSec } }
      : {}),
  }
}

const hasAnyText = (t: TrendLocalizedText | undefined) => !!t && Object.values(t).some((v) => typeof v === "string" && v.trim())

function cleanSlot(s: FormSlot): AdminTrendSlot {
  const out: AdminTrendSlot = {
    key: s.key,
    label: cleanText(s.label),
    kind: s.kind,
    required: s.required,
    roleName: s.roleName.trim(),
  }
  const previewRole = s.previewRoleName?.trim()
  if (previewRole) out.previewRoleName = previewRole
  if (hasAnyText(s.hint)) out.hint = cleanText(s.hint!)
  if (s.hintImageUrl) out.hintImageUrl = s.hintImageUrl
  // Saved as they are (a required slot with some is refused by the server, and named by `formIssues`), never empty.
  if (s.defaultImages && s.defaultImages.length > 0) out.defaultImages = [...s.defaultImages]
  const defaults: Partial<Record<TrendChipKey, TrendChoice>> = {}
  for (const chip of CHIPS_BY_KIND[s.kind]) {
    const v = s.defaults?.[chip]
    if (v) defaults[chip] = v
  }
  if (Object.keys(defaults).length > 0) out.defaults = defaults
  const shown = shownChips(s)
  // What a slot with no chips shows is saved as none listed (the server's default), so a trend nobody limited stays as
  // it was; showing the Face chip lists them all.
  if (!isDefaultShown(s.kind, shown)) out.chips = shown
  return out
}

/** The chips a slot shows to people, in its kind's order: its `chips`, else all of its kind's but the Face chip. */
export function shownChips(s: Pick<AdminTrendSlot, "kind" | "chips">): TrendChipKey[] {
  const all = CHIPS_BY_KIND[s.kind]
  return s.chips ? all.filter((c) => s.chips!.includes(c)) : defaultShownChips(s.kind)
}

/** Show (or hide) one chip of a slot to people. Back to what a slot with no chips shows = none listed. */
export function withChipShown(s: FormSlot, chip: TrendChipKey, show: boolean): FormSlot {
  const all = CHIPS_BY_KIND[s.kind]
  const shown = shownChips(s)
  const next = all.filter((c) => (c === chip ? show : shown.includes(c)))
  const rest: FormSlot = { ...s }
  delete rest.chips
  return isDefaultShown(s.kind, next) ? rest : { ...rest, chips: next }
}

/**
 * The draft body to save (examples are never sent: only the example routes
 * write them; nor the preview input clip, which the server makes on save).
 */
export function fromForm(form: TrendForm): TrendDraftBody {
  const prismAudio = prismReferenceAudioNotDefault(form.prismReferenceAudio)
  const pulseRefAudio = pulseReferenceAudioNotDefault(form.pulseReferenceAudio, form.pulseAudio)
  return {
    name: cleanText(form.name),
    ...(hasAnyText(form.description) ? { description: cleanText(form.description) } : {}),
    source: cleanSource(form.source),
    previewStart: form.previewStart,
    slots: form.slots.map(cleanSlot),
    references: form.references.map((r) => {
      const previewLine = r.previewLine?.trim()
      return { images: [...r.images], line: r.line.trim(), ...(previewLine ? { previewLine } : {}) }
    }),
    ...(form.trendPrompt.trim() ? { trendPrompt: form.trendPrompt } : {}),
    ...(form.prePrompt.trim() ? { prePrompt: form.prePrompt } : {}),
    // Kept while the trend offers no preview, so turning it back on finds them again.
    ...(form.previewTrendPrompt.trim() ? { previewTrendPrompt: form.previewTrendPrompt } : {}),
    ...(form.previewPrePrompt.trim() ? { previewPrePrompt: form.previewPrePrompt } : {}),
    ...(form.faceMasking ? { faceMasking: cleanMasking(form.faceMasking) } : {}),
    ...(form.engine ? { engine: form.engine } : {}),
    ...(form.flash === true && trendBaseEngine(engineOfForm(form)) !== "happywan" ? { flash: true as const } : {}),
    // Read only on Kling 4: kept out of a Seedance draft.
    ...(form.engine === "kling-4" && form.klingLength ? { klingLength: form.klingLength } : {}),
    ...(form.engine === "kling-4" && form.pulseAudio ? { pulseAudio: form.pulseAudio } : {}),
    // Read only on Kling 4: kept out of a Prism draft. Only the resolutions off the default of the Pulse audio
    // saved beside it, and none at all when every one is.
    ...(form.engine === "kling-4" && pulseRefAudio ? { pulseReferenceAudio: pulseRefAudio } : {}),
    // Read only on Prism (a draft naming no engine is one): kept out of a Kling 4 draft. Only the
    // resolutions off the default (the full mix at +4), and none at all when every one is.
    ...(engineOfForm(form) === "seedance-2-5" && prismAudio ? { prismReferenceAudio: prismAudio } : {}),
    // Left out = the clip preparation's default, so loading an old draft is no change.
    ...(form.promptStyle ? { promptStyle: form.promptStyle } : {}),
    // Left out = the current wording, so loading an old draft is no change (one stored as "current" stays so).
    ...(form.promptWording ? { promptWording: form.promptWording } : {}),
    // Left out when off (the original shown), so loading an old draft is no change.
    ...(form.hideOriginal ? { hideOriginal: true } : {}),
    // Left out when off, so loading an old draft is no change. Kept while the switch is hidden: a run ignores it there.
    ...(form.noPersonSourceClip ? { noPersonSourceClip: true as const } : {}),
    // Left out when nothing is set (`{}` included), so loading an old draft is no change.
    ...(stepsOfForm(form.steps) ? { steps: stepsOfForm(form.steps) } : {}),
  }
}

/** The preparation steps as saved: only the steps set (a copy), undefined when none is. */
function stepsOfForm(s: CastSwapSteps | undefined): CastSwapSteps | undefined {
  const shotList = normaliseShotList(s?.shotList)
  if (!s || (s.sheets === undefined && s.enginePrompt === undefined && s.sceneDescription === undefined && s.clipBody === undefined && !shotList && s.styleRefs === undefined)) return undefined
  return structuredClone({
    ...(s.sheets !== undefined ? { sheets: s.sheets } : {}),
    ...(s.enginePrompt !== undefined ? { enginePrompt: s.enginePrompt } : {}),
    ...(s.sceneDescription !== undefined ? { sceneDescription: s.sceneDescription } : {}),
    ...(s.clipBody !== undefined ? { clipBody: s.clipBody } : {}),
    ...(shotList ? { shotList } : {}),
    // Kept as set, Off included: never trimmed to a default (the setting is shared by environments).
    ...(s.styleRefs !== undefined ? { styleRefs: s.styleRefs } : {}),
  })
}

/** The most images a run of this form may send: 10 on Kling 4, else 30. */
export function maxImagesFor(form: Pick<TrendForm, "engine">): number {
  return form.engine === "kling-4" ? CAST_SWAP_KLING_MAX_IMAGES : MAX_TREND_IMAGES
}

/**
 * What a run of this form can send at most, as the engine's route counts it.
 * Kling 4: a person, pet or product slot sends its ONE prepared picture (a
 * trend run prepares them), a location its 3, plus the reference pictures.
 * Seedance 2.5: 3 per slot plus every reference picture (`imageCount`).
 */
export function imagesSentAtMost(form: Pick<TrendForm, "engine" | "slots" | "references">): number {
  if (form.engine !== "kling-4") return imageCount(form)
  return castSwapImagesSent(
    form.slots.map((s) => ({ kind: s.kind, images: MAX_IMAGES_PER_SLOT })),
    form.references.reduce((n, r) => n + r.images.length, 0),
  )
}

/** What a run of this form can send at most: 3 per slot plus every reference picture. */
export function imageCount(form: Pick<TrendForm, "slots" | "references">): number {
  return MAX_IMAGES_PER_SLOT * form.slots.length + form.references.reduce((n, r) => n + r.images.length, 0)
}

/** A slot kind changed: keep only the defaults the new kind takes, and show all of its chips again. */
export function withKind(s: FormSlot, kind: TrendSlotKind): FormSlot {
  const defaults: Partial<Record<TrendChipKey, TrendChoice>> = {}
  for (const chip of CHIPS_BY_KIND[kind]) if (s.defaults?.[chip]) defaults[chip] = s.defaults[chip]
  const rest: FormSlot = { ...s, kind }
  delete rest.defaults
  delete rest.chips
  return kind === "location" || Object.keys(defaults).length === 0 ? rest : { ...rest, defaults }
}

/** The next free key for a new slot of `kind` (`person_1`, `person_2`, …). */
export function nextSlotKey(kind: TrendSlotKind, slots: readonly Pick<AdminTrendSlot, "key">[]): string {
  const taken = new Set(slots.map((s) => s.key))
  for (let i = 1; ; i++) if (!taken.has(`${kind}_${i}`)) return `${kind}_${i}`
}

export function newSlot(kind: TrendSlotKind, slots: readonly Pick<AdminTrendSlot, "key">[]): FormSlot {
  return { uid: newUid(), isNew: true, key: nextSlotKey(kind, slots), label: { en: "" }, kind, required: true, roleName: "" }
}

/** Keep the 4 s preview inside the clip after the clip changes. */
export function clampPreview(start: number | null, durationSec: number | undefined): number | null {
  if (start === null || durationSec === undefined) return start
  if (durationSec < PREVIEW_SECONDS) return null
  return Math.max(0, Math.min(start, Math.max(0, durationSec - PREVIEW_SECONDS)))
}

/** Every reason the server would refuse this form, as sentences. Empty = savable. */
export function formIssues(form: TrendForm): string[] {
  const out: string[] = []
  if (!form.name.en.trim()) out.push("Name: English is required.")
  else if (form.name.en.trim().length > 200) out.push("Name: at most 200 characters.")
  if (hasAnyText(form.description) && !form.description.en.trim()) out.push("Description: English is required when any language has text.")

  const seen = new Set<string>()
  form.slots.forEach((s, i) => {
    const n = `Slot ${i + 1}`
    if (!SLOT_KEY_RE.test(s.key)) out.push(`${n}: the key must be 1–32 of a–z, 0–9 and _.`)
    else if (seen.has(s.key)) out.push(`${n}: the key "${s.key}" is used twice.`)
    seen.add(s.key)
    if (!s.label.en.trim()) out.push(`${n}: the label needs English.`)
    else if (s.label.en.trim().length > 100) out.push(`${n}: the label is at most 100 characters.`)
    const role = s.roleName.trim()
    if (!role) out.push(`${n}: "In the clip" is required: describe them as the clip shows them.`)
    else if (role.length > 200) out.push(`${n}: "In the clip" is at most 200 characters.`)
    if ((s.previewRoleName?.trim().length ?? 0) > 200) out.push(`${n}: "In the 4 s preview" is at most 200 characters.`)
    if (hasAnyText(s.hint) && !s.hint!.en.trim()) out.push(`${n}: the hint needs English when any language has text.`)
    const defaults = s.defaultImages?.length ?? 0
    if (defaults > 0 && s.required) out.push(`${n}: a required slot cannot have a default image. Remove its default images, or make it optional.`)
    if (defaults > MAX_IMAGES_PER_SLOT) out.push(`${n}: at most ${MAX_IMAGES_PER_SLOT} default images.`)
  })
  for (const kind of SLOT_KINDS) {
    const count = form.slots.filter((s) => s.kind === kind).length
    if (count > SLOT_CAPS[kind]) out.push(`At most ${SLOT_CAPS[kind]} ${kind} slot${SLOT_CAPS[kind] === 1 ? "" : "s"}.`)
  }

  if (form.references.length > MAX_REFERENCES) out.push(`At most ${MAX_REFERENCES} fixed references.`)
  form.references.forEach((r, i) => {
    const n = `Reference ${i + 1}`
    if (r.images.length < 1 || r.images.length > MAX_IMAGES_PER_SLOT) out.push(`${n}: 1–3 pictures.`)
    const line = r.line.trim()
    if (!line) out.push(`${n}: the prompt line is required.`)
    else if (line.length > 500) out.push(`${n}: the prompt line is at most 500 characters.`)
    if ((r.previewLine?.trim().length ?? 0) > 500) out.push(`${n}: the prompt line in the 4 s preview is at most 500 characters.`)
  })

  out.push(...promptIssues(form, ""))
  if (form.previewTrendPrompt.length > MAX_TREND_PROMPT) out.push(`Trend prompt in the 4 s preview: at most ${MAX_TREND_PROMPT} characters.`)
  if (form.previewPrePrompt.length > MAX_PRE_PROMPT) out.push(`Pre prompt in the 4 s preview: at most ${MAX_PRE_PROMPT} characters.`)
  // The preview's texts are held to the budget only while the trend offers a preview and has
  // text of its own (else it sends the full run's), with each role name a preview can send: the
  // server's publish check (`promptRunsOf`).
  for (const run of promptRunsOf(form)) {
    if (run.mode !== "preview") continue
    for (const issue of promptIssues(run.texts, " in the 4 s preview")) if (!out.includes(issue)) out.push(issue)
  }
  if (form.faceMasking) out.push(...clipPreparationIssues(form.faceMasking), ...maskingIssues(form.faceMasking), ...personMarkIssues(form))
  const limits = sourceLimits(engineOfForm(form))
  if (form.source && (form.source.durationSec < limits.min || form.source.durationSec > limits.max)) {
    out.push(`Choose a source clip of ${limits.min}–${limits.max} s for this model.`)
  }
  if (form.source && form.previewStart !== null && form.previewStart + PREVIEW_SECONDS > form.source.durationSec) {
    out.push(`The ${PREVIEW_SECONDS} s preview must fit inside the ${form.source.durationSec.toFixed(1)} s clip.`)
  }
  const images = imagesSentAtMost(form)
  const most = maxImagesFor(form)
  if (images > most) {
    out.push(
      form.engine === "kling-4"
        ? `${images} images: at most ${most} on Nodaro Pulse (Kling 4) (1 prepared picture per person, pet or product slot, 3 per location, plus the reference pictures).`
        : `${images} images: at most ${most} (3 per slot plus the reference pictures).`,
    )
  }
  return out
}

/** The prompt length and budget issues of these texts (the full run's, or the preview's with `where`). */
function promptIssues(form: TrendForm, where: string): string[] {
  const out: string[] = []
  const budget = promptBudget(form)
  if (form.trendPrompt.length > MAX_TREND_PROMPT) {
    if (!where) out.push(`Trend prompt: at most ${MAX_TREND_PROMPT} characters.`)
  } else if (form.trendPrompt.length > budget.trendPromptMax) {
    out.push(`Trend prompt${where}: at most ${budget.trendPromptMax} characters, to leave room for the user's details (up to ${TREND_DETAILS_MAX}).`)
  }
  if (form.prePrompt.length > MAX_PRE_PROMPT) {
    if (!where) out.push(`Pre prompt: at most ${MAX_PRE_PROMPT} characters.`)
  } else if (form.trendPrompt.length <= budget.trendPromptMax && budget.room < 0) {
    const on = form.engine === "kling-4" ? " on Nodaro Pulse (Kling 4)" : ""
    out.push(
      `Pre and trend prompts${where}: at most ${Math.max(0, budget.promptsMax)} characters together${on}, to leave room for the engine's text and the user's details.`,
    )
  }
  return out
}

/**
 * A face mark for a person whose slot is no longer an optional person (made
 * required, made another kind, or removed — a rename is a removal), as
 * sentences: the server refuses such a save rather than dropping the marks,
 * so the editor says why first (Save is held).
 */
export function personMarkIssues(form: Pick<TrendForm, "slots" | "faceMasking">): string[] {
  const out: string[] = []
  const counted = new Set<string>()
  for (const mark of form.faceMasking?.marks ?? []) {
    const key = faceMaskMarkSlot(mark)
    if (key === null || counted.has(key)) continue
    counted.add(key)
    const slot = form.slots.find((s) => s.key === key)
    // Any person while role outlines are on (a required person's boxes say whose ring a region gets).
    if (slotMarkAllowed(slot, roleOutlinesOn(form.faceMasking))) continue
    const name = slot?.label.en || key
    const why = !slot ? "is no longer a slot" : slot.kind !== "person" ? "is no longer a person" : "is required"
    // Role outlines are Faces hidden's alone: offered as the way out only there.
    const fix =
      slot?.kind === "person" && clipPreparationOf(form.faceMasking) === "faces"
        ? "Remove that person's face marks, or turn Role outlines on (6. Face masking)."
        : "Remove that person's face marks first (6. Face masking)."
    out.push(`Face masking: "${name}" ${why}, but has face marks. ${fix}`)
  }
  return out
}

/**
 * A face masking setting's out-of-range values, as sentences (Save is held on any). Also Admin → Video Remake's: its
 * Precise column passes its heavier blur bound (`PRECISE_BLUR_STRENGTH_PCT_BOUNDS`); left out, a trend's.
 */
export function maskingIssues(
  m: AdminTrendFaceMasking,
  { blurStrengthPct = TREND_BLUR_STRENGTH_PCT_BOUNDS }: { blurStrengthPct?: readonly [number, number] } = {},
): string[] {
  const out: string[] = []
  // Full depth reads the mode (its depth blur, and its face mesh's smallest face) only: whatever else is kept (from Faces
  // hidden) is neither shown nor sent.
  if (clipPreparationOf(m) === "full-depth") {
    const { min, max } = CAST_SWAP_DEPTH_BLUR_BOUNDS
    if (m.depthBlur !== undefined && !(Number.isInteger(m.depthBlur) && m.depthBlur >= min && m.depthBlur <= max)) {
      out.push(`Clip preparation: the depth blur is a whole number from ${min} to ${max}.`)
    }
    const minFace = faceMeshMinFaceHeightSaved(m)
    const [lo, hi] = FACE_MASKING_BOUNDS.faceHeightPct
    if (minFace !== undefined && !(minFace >= lo && minFace <= hi)) out.push(`Clip preparation: the smallest face with mesh lines is ${lo}–${hi} %.`)
    return out
  }
  const outside = (v: number | undefined, [lo, hi]: readonly [number, number]) => v !== undefined && !(v >= lo && v <= hi)
  const range = ([lo, hi]: readonly [number, number]) => `${lo}–${hi}`
  const { faceHeightPct, zonePct, threshold } = FACE_MASKING_BOUNDS
  if (outside(m.minFaceHeightPct, faceHeightPct)) out.push(`Face masking: the smallest face height is ${range(faceHeightPct)} %.`)
  if (outside(m.maxFaceHeightPct, faceHeightPct)) out.push(`Face masking: the largest face height is ${range(faceHeightPct)} %.`)
  else if (m.maxFaceHeightPct !== undefined && m.maxFaceHeightPct > 0) {
    const min = m.minFaceHeightPct ?? FACE_MASKING_DEFAULTS.minFaceHeightPct
    if (!outside(m.minFaceHeightPct, faceHeightPct) && m.maxFaceHeightPct < min) {
      out.push(`Face masking: the largest face height must be at least the smallest (${min} %), or 0 for no limit.`)
    }
  }
  if (ZONE_SIDES.some((side) => outside(m.zone?.[side], zonePct))) out.push(`Face masking: each margin is ${range(zonePct)} %.`)
  // Keep people has no fill (outside the people is always depth): no blur strength either.
  if (clipPreparationOf(m) !== "keep-people" && maskingUsesBlur(m) && outside(m.blurStrengthPct, blurStrengthPct)) out.push(`Face masking: the blur strength is ${range(blurStrengthPct)} %.`)
  if (outside(m.threshold, threshold)) out.push(`Face masking: the detection threshold is ${range(threshold)}.`)
  // The mask model's conditional mode (Admin → Video Remake's Precise setting): a whole person-role count.
  {
    const { min, max } = CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS
    const n = m.maskModelAutoMinRoles
    if (n !== undefined && !(Number.isInteger(n) && n >= min && n <= max)) out.push(`Face masking: SAM 3.1's person-role count is a whole number from ${min} to ${max}.`)
  }
  // A depth fill's depth blur (Admin → Video Remake), as Full depth's.
  if (depthBlurKindOf(m) === "depth-fill") {
    const { min, max } = CAST_SWAP_DEPTH_BLUR_BOUNDS
    if (m.depthBlur !== undefined && !(Number.isInteger(m.depthBlur) && m.depthBlur >= min && m.depthBlur <= max)) {
      out.push(`Face masking: the depth blur is a whole number from ${min} to ${max}.`)
    }
  }
  // The fill "None" (Admin → Video Remake) keeps the faces as filmed: only the face mesh changes anything.
  if (clipPreparationOf(m) === "faces" && m.fill === "none" && m.faceMesh !== true) {
    out.push('Face masking: the fill "None" draws only the face mesh, so it needs the face mesh on.')
  }
  // The wide head cover (Admin → Video Remake's Precise setting) covers heads with a fill that carries nothing of the hair.
  if (m.headCover !== undefined && !headCoverApplies(m)) {
    out.push('Face masking: the wide head cover needs Covers "Head" and the fill Blur or Solid grey.')
  }
  return out
}

/**
 * Where the wide head cover (`headCover`) can be set: Faces hidden, the target Head (left out: Head) and the fill
 * Blur (left out) or Solid grey — the server refuses it anywhere else (a depth fill would draw the covered hair's
 * relief inside the cover).
 */
export function headCoverApplies(m: Pick<AdminTrendFaceMasking, "source" | "target" | "fill">): boolean {
  const fill = m.fill ?? FACE_MASKING_DEFAULTS.fill
  return clipPreparationOf(m) === "faces" && (m.target ?? FACE_MASKING_DEFAULTS.target) === "head" && (fill === "blur" || fill === "solid")
}

const NEED_LABELS: Readonly<Record<string, string>> = {
  person: "person slots",
  pet: "pet slots",
  product: "product slots",
  location: "location slots",
  fixedReferences: "fixed references",
  faceMasking: "face masking",
  storedFaceMask: "stored face masks",
  storedFaceMaskRequired: "stored face masks a run must use (marks, person masks)",
  "faceMaskTarget:face": "face-only masks",
  "faceMaskTarget:body": "whole-person masks (Keep people)",
  "faceMaskHideTarget:body": "whole-person hiding (Faces hidden)",
  faceMesh: "the face mesh",
  depthBlur: "full-depth blur",
  trendDepthFillBlur: "depth-fill blur",
  trendFaceMeshLayers: "custom face mesh layers",
  "faceMeshParts:features": "the Eyes and mouth mesh preset",
  "faceMeshParts:mouth": "the Mouth only mesh preset",
  roleOutlines: "role outlines",
  steps: "the preparation steps",
  clipBodySheet: "the Body from the clip step",
  shotList: "the shot list step",
  shotListSpeech: "Speech in the script",
  roleFace: "the Face chip (keeping a person's own face)",
  roleFaceStoredMask: "the Face chip on a stored face mask (one face kept, another new)",
  styleRefs: "the Style the role pictures step",
  "promptWording:new": "the new Flex prompt wording",
  promptParts: "engine prompt changes",
  trendPrePrompt: "pre prompts",
  prismReferenceAudioPitch: "the Prism reference audio pitch shift",
  pulseReferenceAudio: "the Pulse reference audio",
  "kling-4": "Nodaro Pulse (Kling 4)",
  happywan: "Nodaro Wave",
  "nodaro-wave": "Nodaro Wave",
  "nodaro-wave-prime": "Nodaro Wave Prime",
  fullQuality: "Full Quality",
  trendRun: "trend runs",
  castSwap: "Cast Swap",
}

/** A `prismReferenceAudio:<mode>` need's label ("the Prism reference audio one-tone", "… voice-one-tone"), else undefined. */
function prismReferenceAudioNeedLabel(need: string): string | undefined {
  return need.startsWith("prismReferenceAudio:") ? `the Prism reference audio ${need.slice("prismReferenceAudio:".length)}` : undefined
}

/** A `depthColormap:<map>` need's label ("the depth colormap inferno"), else undefined. */
function depthColormapNeedLabel(need: string): string | undefined {
  return need.startsWith("depthColormap:") ? `the depth colormap ${need.slice("depthColormap:".length)}` : undefined
}

/** A `depthModelSize:<size>` need's label ("the small depth model"), else undefined. */
function depthModelSizeNeedLabel(need: string): string | undefined {
  return need.startsWith("depthModelSize:") ? `the ${need.slice("depthModelSize:".length)} depth model` : undefined
}

/** One publish blocker as a sentence ("production: pet slots not supported yet"). */
export function describeBlocker(r: TrendPublishBlocker): string {
  switch (r.code) {
    case "source_missing":
      return "No source clip yet."
    case "no_required_slot":
      return "At least one slot must be required."
    case "source_display_missing":
      return "The source clip has no display copy (the copy users see). Upload the clip again to make one."
    case "hide_original_needs_example":
      return "This trend hides its original, so visitors see Example 1 in its place: add an example from a test run, or show the original (1. Source clip)."
    case "preview_clip_missing":
      return "The 4 s preview's input clip is not prepared yet. Save the draft, or publish again, to make it (1. Source clip → Preview input)."
    case "preview_clip_out_of_date":
      return `The 4 s preview's input clip is out of date: ${describePreviewClipOutOfDate(r.why)}. Save the draft, or publish again, to make it again (1. Source clip → Preview input).`
    case "example_slots_incomplete":
      return `Example ${r.example ?? "?"} has no pictures for: ${(r.slots ?? []).join(", ")}.`
    case "invalid_data":
      return `The draft is not valid: ${r.message ?? "unknown problem"}.`
    case "face_mask_missing":
      return "This trend masks faces: make its face mask and approve it (6. Face masking)."
    case "face_mask_out_of_date":
      return `The face mask is out of date: ${describeFaceMaskOutOfDate({ why: r.why ?? "settings", env: r.env ?? "?" })}`
    case "face_mask_people_over_cap":
      return `More than 3 people with face marks can be left empty by a run (${(r.slots ?? []).join(", ")}): give some of them an original look, or remove their marks (6. Face masking).`
    case "face_mask_variant_missing":
      return r.slots?.length
        ? `The person mask for runs without ${r.slots.join(", ")} is not made yet: make the person masks (6. Face masking).`
        : (r.message ?? "Make the person masks (6. Face masking).")
    case "face_mask_variant_out_of_date":
      return `The person mask for runs without ${(r.slots ?? []).join(", ")} is out of date: make the person masks again (6. Face masking).`
    case "face_mask_source_unsupported":
      return `${r.env ?? "?"}: the clip preparation ${clipPreparationName(r.need ?? "?")} not supported yet. Choose Faces hidden, or wait for the engine (6. Face masking).`
    case "prompt_style_unsupported":
      return `${r.env ?? "?"}: the ${r.need === "promptStyle:flexible" ? "Flexible" : "Precise"} prompt style not supported yet for this clip preparation. Choose the default, or wait for the engine (4. Prompts).`
    case "full_depth_scene_unsupported":
      return `${r.env ?? "?"}: the Full depth scene "${FULL_DEPTH_SCENES.find((s) => `scene:${s.value}` === r.need)?.label ?? r.need ?? "?"}" not supported yet. Choose another scene, or wait for the engine (6. Face masking).`
    case "full_depth_clip_too_long":
      return r.message ?? "The clip is too long to send the original as a second video: use a shorter clip, or take the scene from a description (6. Face masking)."
    case "prompt_parts_invalid": {
      const problems = (r.problems ?? []).map((p) => `${p.mode === "preview" ? "4 s preview: " : ""}${p.part ? `${p.part}: ` : ""}${p.message}`)
      return `The engine prompt changes no longer fit this trend${problems.length ? `: ${problems.join(" ")}` : "."} Change or reset them (4. Prompts → Engine prompt).`
    }
    case "prompt_parts_unsupported":
      return `${r.env ?? "?"}: engine prompt changes not supported yet. Reset them (4. Prompts → Engine prompt), or wait for the engine.`
    case "engine_unknown":
      return `${r.env ?? "?"}: engine not reported yet`
    case "engine_unsupported": {
      const need = r.need ?? "?"
      return `${r.env ?? "?"}: ${NEED_LABELS[need] ?? depthColormapNeedLabel(need) ?? depthModelSizeNeedLabel(need) ?? prismReferenceAudioNeedLabel(need) ?? need} not supported yet`
    }
    default:
      return r.message ?? r.code
  }
}

/** Why a stored face mask is out of date, as a sentence. */
export function describeFaceMaskOutOfDate(r: { why: string; env?: string }): string {
  switch (r.why) {
    case "settings":
      return "the source clip or the face masking settings changed since it was made. Make it again."
    case "core_recipe":
      return "Video Mask changed how it masks since it was made. Make it again."
    case "plugin_recipe":
      return `${r.env ?? "?"}'s Cast Swap engine masks faces differently since it was made. Make it again.`
    default:
      return "make it again."
  }
}

/** Why a stored face mask is worth making again although it is up to date (a flag, never a reason), as a sentence. */
export function describeFaceMaskFlag(f: { why: string }): string {
  switch (f.why) {
    case "face_mesh_before_stray_fix":
      return "Make again: its face mesh was drawn before the stray-face fix (3 Nov 2026)."
    default:
      return "Make it again."
  }
}

/** Why the 4 s preview's input clip is out of date (`preview_clip_out_of_date`'s `why`), as a clause. */
function describePreviewClipOutOfDate(why: string | undefined): string {
  switch (why) {
    case "source":
      return "the source clip changed since it was cut"
    case "start":
      return "the preview start moved since it was cut"
    case "recipe":
      return "clips are cut differently since it was made"
    case "face_mask":
      return "the face mask changed since it was cut"
    default:
      return "the draft changed since it was cut"
  }
}

export function formatSeconds(s: number): string {
  return `${s.toFixed(1)} s`
}
