/**
 * THE DIRECTION REGISTRY — the single, ordered table of every cinematic
 * dimension the flat `direction` channel carries, plus the one renderer that
 * folds it into prompt text.
 *
 * WHY IT EXISTS: before this module, five of the ~35 cinematic dimensions rode
 * the `direction` wire channel and every other dimension was folded into prompt
 * TEXT by the client. A production copied between clients therefore froze stale
 * catalog wording, and each client re-implemented the fold. The table below is
 * the platform-owned replacement: the wire carries ids, the platform renders
 * the clauses, and the fold ORDER is exported so a client preview cannot drift
 * from what the server actually emits.
 *
 * WIRE VOCABULARY: the keys are the platform's OWN node-data field names — the
 * ones `SINGLE_PICKER_WIRING[].valueField` and the four `*_FIELD_BY_CATEGORY`
 * maps already use (`shotSize`, `lightingStyle`, `isoValue`, `style`, `mood`,
 * `cameraMotion`, …). A Studio-emitted graph and a hand-built canvas node
 * therefore speak ONE vocabulary for one catalog, and every `build*Hints`
 * already consumes these names.
 *
 * IMPORT RULE (hard): this module imports only `get*PromptHint` / `get*Term` /
 * `build*Hints` FUNCTIONS — never a raw UPPERCASE catalog array.
 * `catalog-funnel-ratchet.test.ts` derives its watch set from
 * `picker-catalogs.ts`'s uppercase value imports and can only SHRINK, so a raw
 * array import here would be a new offender. Nothing here reads an environment
 * variable either (`content-free-contract.test.ts`) — verbosity and surface are
 * threaded parameters, never deployment state.
 *
 * DELIBERATELY EXCLUDED, so neither is filed as a gap:
 *  - `characterFx` — a per-shot composer with catalog timing levers
 *    (`composeCharacterFxHintFromConnections`) positioned at an in-prose effect
 *    token, not a bare id. A single-id channel cannot carry it.
 *  - Subject / Styling / prop dimensions (`animal`, `heldProp`, `material`,
 *    Person, Styling) — a separate `subject` channel, deliberately out of scope
 *    here. It now exists: `subject-registry.ts`, same table-driven shape, its
 *    key set DISJOINT from this one (pinned by a test) so nothing folds twice.
 *
 * PACK BLINDNESS (parity, not a regression): `get*PromptHint` reads the frozen
 * base arrays, so ids added by a deployment-registered catalog pack resolve to
 * `""` and contribute no clause. This is identical to the behavior of the five
 * keys that shipped before this table; routing through `getPickerCatalog` is a
 * deliberate non-goal.
 */
import type { PickerHintMode } from "./term.js"
import { getFramingPromptHint, getFramingTerm } from "./framing.js"
import { LIGHTING_FIELD_BY_CATEGORY, getLighting, getLightingPromptHint, getLightingTerm } from "./lighting.js"
import { getLensPromptHint, getLensTerm } from "./lens.js"
import { getCameraFormatPromptHint, getCameraFormatTerm } from "./camera-format.js"
import { getCameraMotionPromptHint, getCameraMotionTerm, renderCameraMotionVideoHints } from "./camera-motions.js"
import { getPosePromptHint, getPoseTerm } from "./pose.js"
import {
  getCompositionEffectPromptHint,
  getCompositionEffectTerm,
} from "./composition-effects.js"
import { getExposurePromptHint, getExposureTerm } from "./exposure-settings.js"
import { getColorLookPromptHint, getColorLookTerm } from "./color-look.js"
import { buildAtmosphereHints } from "./atmosphere.js"
import { buildPostProcessHints } from "./post-process-effects.js"
import { getStylePromptHint, getStyleTerm, getStyleVideoPromptHint } from "./style.js"
import { buildMoodHints } from "./mood.js"
import { buildAestheticHints } from "./aesthetic.js"
import { getPhotoGenrePromptHint, getPhotoGenreTerm } from "./photo-genre.js"
import { buildPhotographerHints } from "./photographer.js"
import { getRenderQualityPromptHint, getRenderQualityTerm } from "./render-quality.js"
import { getSettingPromptHint, getSettingTerm } from "./setting.js"
import { getEraPromptHint, getEraTerm } from "./era.js"
import { getBackdropPromptHint, getBackdropTerm } from "./backdrop.js"
import { buildActionFxHints, buildActionFxVideoHints } from "./action-fx.js"
import { getTemporalPromptHint, getTemporalTerm, renderTemporalVideoHints } from "./temporal.js"
import { renderTransitionBases } from "./transitions.js"
import { getLoopSubjectPromptHint, getLoopSubjectTerm, renderLoopSubjectVideoHints } from "./loop-subject.js"
import { parseUserDirectionRef, type UserDirectionRefKind } from "./user-direction-refs.js"

/** Which generation stages fold a dimension. */
export type DirectionSurface = "image" | "video" | "both"
/**
 * Verbosity family — the video policy folds `look` full; every `motion` row
 * renders `term (hint)` whatever the mode (its catalog's own video adapter).
 *
 * It is ALSO the body/section split (`prompt-style-section.ts`): `motion` stays
 * in the prompt body as shot prose, `look` moves to the `[style]` section. The
 * two meanings are deliberately the same column: camera motion is part of the
 * shot, not part of the look, on both axes, and a second column would let the
 * verbosity policy and the section boundary drift apart one row at a time.
 */
export type DirectionFamily = "look" | "motion"
/**
 * Which `[style]` line a LOOK row renders on. `"film"` = the four dimensions
 * that describe the CAPTURE (stock, grade, style, era) plus the legacy camera
 * format key; every other look row falls to the scene line. Absent on `motion`
 * rows, which never reach the section at all.
 */
export type DirectionStyleGroup = "film"

/**
 * What a row's clause is to a VIDEO prompt over its model's limit, which must
 * shorten and then drop clauses (decided 2026-12-13), least important first
 * ({@link DIRECTION_DROP_ORDER}):
 *
 *  - `look` — style, lighting, mood, colour, render, post-process and the like.
 *    Every look clause shortens, then goes, before any other.
 *  - `scene` — when and where: time of day, atmosphere, era, setting, backdrop.
 *  - `framing` — what the frame holds: shot size, angle, coverage,
 *    composition, vantage, pose, lens.
 *  - `effect` — Loop Subject, Transition, the Temporal rows, Action FX.
 *  - `camera` — the camera move, the last to go.
 *
 * Scene, framing, effect and camera are one rank: the fold drops the FEWEST of
 * their clauses that make the prompt fit, and this order only decides between
 * sets of as many clauses. `effect` and `camera` are exactly the motion family
 * (`direction-registry.test.ts` pins every row). Read only by the video fold
 * (`assemble-video-input.ts`); it changes no rendered text, and the image cap
 * shed keeps the table order.
 */
export type DirectionDropGroup = "look" | "scene" | "framing" | "effect" | "camera"

/** The drop groups, least important first: the order a video prompt over its limit gives them up in. */
export const DIRECTION_DROP_ORDER: readonly DirectionDropGroup[] = ["look", "scene", "framing", "effect", "camera"]

/** A drop group's place in {@link DIRECTION_DROP_ORDER}: higher = more important, kept longer. */
export function directionDropImportance(group: DirectionDropGroup): number {
  return DIRECTION_DROP_ORDER.indexOf(group)
}

export interface DirectionFieldSpec {
  /**
   * Wire key — also the `DirectionFields` property name and the canvas
   * node-data field name for the same catalog.
   */
  readonly key: string
  /**
   * Which generation stages fold this dimension. Filtering happens in the
   * RENDERER, never in the wire schema: an image-only key sent to
   * `/v1/generate-video` is accepted and simply contributes no hint.
   */
  readonly surface: DirectionSurface
  /** Verbosity family. The video policy folds `look` full; `motion` rows render `term (hint)` in every mode. */
  readonly family: DirectionFamily
  /**
   * `[style]`-section line for a `look` row. Omitted = the scene line. Meaningless
   * on a `motion` row (those stay in the body), which is why it is optional
   * rather than a required column with a null member.
   */
  readonly styleGroup?: DirectionStyleGroup
  /**
   * Which clauses a video prompt over its model's limit drops first
   * ({@link DirectionDropGroup}). Required on every row, so a new dimension
   * states where it stands rather than inheriting a default.
   */
  readonly dropGroup: DirectionDropGroup
  /**
   * A whole-catalog row whose ids span drop groups: the group of one id, read
   * from its catalog entry's own field ({@link directionDropGroupFor}).
   * `dropGroup` stays the row's group for an id the catalog does not have.
   */
  readonly dropGroupOfId?: (id: string) => DirectionDropGroup | undefined
  /** Ids honored per dimension. Extras are SLICED at render, never a 400. */
  readonly maxPicks: number
  /**
   * The kind of the caller's OWN saved resource this row also takes, as
   * `<kind>:<uuid>` (`user-direction-refs.ts`) — a palette on `colorLook`, a
   * moodboard on `style`. Only single-pick rows carry one, so a pick budget can
   * never slice a reference away. The platform resolves the reference before
   * the fold and hands the rendered clause in as `refs`.
   */
  readonly userRef?: UserDirectionRefKind
  /**
   * Render selected ids in this catalog's own doctrine: per-id for independent
   * catalogs, ONE blended clause for Mood / Aesthetic / Photographer, the
   * catalog's own multi builder where it has one. `[]` when nothing resolves.
   *
   * `surface` is the stage being folded. Nearly every row ignores it (one
   * wording serves stills and video); a row whose catalog authors a video-only
   * wording (`style`, via `getStyleVideoPromptHint`) reads it. Absent reads as
   * `"image"`.
   */
  readonly render: (ids: readonly string[], mode: PickerHintMode, surface?: "image" | "video") => string[]
  /**
   * The row's shorter text, for a video prompt over its model's limit: what the
   * row rendered before it read `term (hint)` — a compact pick as its bare term.
   * Only the `motion` rows whose `render` gained the hint carry one. The video
   * composer swaps a row to it before it drops any clause
   * (`assemble-video-input.ts`, `bareRows` below). Absent = no shorter form.
   */
  readonly bare?: (ids: readonly string[], mode: PickerHintMode, surface?: "image" | "video") => string[]
}

// ── Render adapters (module-private) ────────────────────────────────────────

/**
 * Independent per-id emission — the default doctrine.
 *
 * Only ever passes NON-EMPTY strings (the normalizer drops empties), which is
 * what makes `getLoopSubjectPromptHint(id: string)`'s required-string signature
 * safe here alongside the `string | undefined | null` getters.
 */
const perId =
  (full: (id: string) => string, compact: (id: string) => string) =>
  (ids: readonly string[], mode: PickerHintMode): string[] => {
    const out: string[] = []
    for (const id of ids) {
      const frag = mode === "compact" ? compact(id) : full(id)
      if (frag.length > 0) out.push(frag)
    }
    return out
  }

/** Catalogs whose own builder returns a LIST (atmosphere, post-process, action FX). */
const viaListBuilder =
  (build: (v: unknown, mode: PickerHintMode) => string[]) =>
  (ids: readonly string[], mode: PickerHintMode): string[] =>
    build(ids.length === 1 ? ids[0] : [...ids], mode).filter((s) => s.length > 0)

/** Catalogs whose own builder returns ONE blended clause (aesthetic, photographer). */
const viaStringBuilder =
  (build: (v: unknown, mode: PickerHintMode) => string) =>
  (ids: readonly string[], mode: PickerHintMode): string[] => {
    const s = build(ids.length === 1 ? ids[0] : [...ids], mode)
    return s.length > 0 ? [s] : []
  }

/**
 * Per-id emission whose FULL wording depends on the surface: the image getter
 * on a still, the video getter on video (which falls back to the image wording
 * for an id that authors none). The compact term is the same on both.
 */
const perIdBySurface =
  (image: (id: string) => string, video: (id: string) => string, compact: (id: string) => string) =>
  (ids: readonly string[], mode: PickerHintMode, surface?: "image" | "video"): string[] =>
    perId(surface === "video" ? video : image, compact)(ids, mode)

/** Mood's builder takes a RECORD and returns a list — and blends multi picks. */
const viaMood = (ids: readonly string[], mode: PickerHintMode): string[] =>
  buildMoodHints({ mood: ids.length === 1 ? ids[0] : [...ids] }, mode).filter(
    (s) => s.length > 0,
  )

const framing = perId(getFramingPromptHint, getFramingTerm)
const lighting = perId(getLightingPromptHint, getLightingTerm)

/**
 * A Lighting id's drop group: the group of the row its catalog entry belongs
 * to (a time of day is a `timeOfDay` entry, so it ranks as a scene pick; every
 * other Lighting entry is a look). The legacy `lightingId` takes any Lighting
 * id, so its group follows the id (decided 2026-12-13), as `timeOfDay` and a
 * wired Lighting picker do.
 */
function lightingIdDropGroup(id: string): DirectionDropGroup | undefined {
  const entry = getLighting(id)
  return entry === undefined ? undefined : directionDropGroup(LIGHTING_FIELD_BY_CATEGORY[entry.category])
}
const exposure = perId(getExposurePromptHint, getExposureTerm)
/** The temporal rows' `bare` form: the bare term in compact, the hint in full. */
const temporalBare = perId(getTemporalPromptHint, getTemporalTerm)

/**
 * THE MOTION FAMILY RENDERS `term (hint)` IN BOTH MODES. Every `motion` row below
 * is wired to its catalog's own video adapter (`renderCameraMotionVideoHints`,
 * `buildActionFxVideoHints`, `renderTemporalVideoHints`, `renderTransitionBases`,
 * `renderLoopSubjectVideoHints`), each of which ignores the mode: in side-by-side
 * video tests a bare compact term did not steer the model (a "truck left" became
 * a pickup truck, "avalanche" did nothing), and the term followed by its
 * model-facing hint did. These rows are `surface: "video"` only, so the image
 * fold is untouched. The consequence is deliberate: `VIDEO_HINT_MODE_DEFAULT`'s
 * `motion` half (and a caller's `hintMode` override) no longer changes any
 * motion row — only the `look` half is mode-sensitive — and
 * `direction-registry.test.ts` pins that invariance. Each of these rows (bar
 * `transition`, which already read this way) keeps its earlier text as `bare`:
 * the shorter form a video prompt over its model's limit falls back to before
 * any clause is dropped (`assemble-video-input.ts`).
 */

/**
 * THE TABLE. Declaration order IS fold order (`DIRECTION_KEYS`), pinned by
 * `__tests__/direction-registry.test.ts`.
 *
 * Group order: camera motion leads (matching the video hint order the canvas
 * and Studio both emit today), then composition → camera → exposure → light →
 * style → scene → motion, then the LEGACY BLOCK last.
 *
 * THE LEGACY BLOCK (the last five rows) is the pre-registry published
 * `DirectionFields`, placed LAST in today's exact `composePromptText` order so
 * every existing caller's fold is byte-identical. They are WHOLE-CATALOG keys —
 * `framingId` accepts ANY `FRAMINGS` id and `lightingId` ANY `LIGHTINGS` id —
 * so they are NOT aliases of `shotSize` / `lightingStyle`, and an alias table
 * would wrongly suppress a legal second selection. Overlap is handled instead
 * by the exact-string dedupe in `renderDirectionHints`.
 *
 * SECOND MEANING OF POSITION, ON STILLS ONLY — SURVIVAL: `assembleImageInput`
 * sheds hint clauses from the TAIL of this order when a provider's prompt cap
 * overflows (`hint-shedding.ts`), so on a still a row's position is its survival
 * order. What position is NOT any more is the clause's place in the assembled
 * STRING: every `look` row is lifted out of the body into the trailing `[style]`
 * section (`prompt-style-section.ts`), so a look clause reads after every motion
 * clause however early it folds. That is a consequence of reusing the fold
 * order, not a ranking — this table stays a compatibility order, and the one
 * real importance ranking is the `dropGroup` column (the priority column this
 * note used to ask for): the video fold drops by it, never by row position.
 *
 * WHERE THIS TABLE SITS IN THE COMBINED ORDER: both assemblers fold the SUBJECT
 * channel (`subject-registry.ts`) BEFORE this one, and both drop every direction
 * clause here before any subject clause. Deliberate — see `hint-shedding.ts` for
 * the argument.
 */
export const DIRECTION_FIELDS = [
  { key: "cameraMotion", surface: "video", family: "motion", dropGroup: "camera", maxPicks: 1, render: renderCameraMotionVideoHints, bare: perId(getCameraMotionPromptHint, getCameraMotionTerm) },

  // Composition (the Framing catalog, one row per category).
  { key: "shotSize", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: framing },
  { key: "angle", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: framing },
  { key: "coverage", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: framing },
  { key: "composition", surface: "both", family: "look", dropGroup: "framing", maxPicks: 2, render: framing },
  { key: "vantage", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: framing },
  { key: "pose", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: perId(getPosePromptHint, getPoseTerm) },
  { key: "compositionEffect", surface: "both", family: "look", dropGroup: "look", maxPicks: 1, render: perId(getCompositionEffectPromptHint, getCompositionEffectTerm) },

  // Camera.
  { key: "cameraFormat", surface: "both", family: "look", styleGroup: "film", dropGroup: "look", maxPicks: 1, render: perId(getCameraFormatPromptHint, getCameraFormatTerm) },
  { key: "lens", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: perId(getLensPromptHint, getLensTerm) },

  // Exposure (stills only — a video's exposure rides its own temporal levers).
  { key: "aperture", surface: "image", family: "look", dropGroup: "look", maxPicks: 1, render: exposure },
  { key: "shutterSpeed", surface: "image", family: "look", dropGroup: "look", maxPicks: 1, render: exposure },
  { key: "isoValue", surface: "image", family: "look", dropGroup: "look", maxPicks: 1, render: exposure },

  // Light (the Lighting catalog, one row per category).
  { key: "timeOfDay", surface: "both", family: "look", dropGroup: "scene", maxPicks: 1, render: lighting },
  { key: "lightingStyle", surface: "both", family: "look", dropGroup: "look", maxPicks: 2, render: lighting },
  { key: "lightingDirection", surface: "both", family: "look", dropGroup: "look", maxPicks: 1, render: lighting },
  { key: "lightingRatio", surface: "both", family: "look", dropGroup: "look", maxPicks: 1, render: lighting },
  { key: "colorTemperature", surface: "both", family: "look", dropGroup: "look", maxPicks: 1, render: lighting },
  { key: "colorLook", surface: "both", family: "look", styleGroup: "film", dropGroup: "look", maxPicks: 1, userRef: "palette", render: perId(getColorLookPromptHint, getColorLookTerm) },
  { key: "atmosphere", surface: "both", family: "look", dropGroup: "scene", maxPicks: 2, render: viaListBuilder(buildAtmosphereHints) },
  { key: "postProcess", surface: "image", family: "look", dropGroup: "look", maxPicks: 2, render: viaListBuilder(buildPostProcessHints) },

  // Style.
  { key: "style", surface: "both", family: "look", styleGroup: "film", dropGroup: "look", maxPicks: 1, userRef: "moodboard", render: perIdBySurface(getStylePromptHint, getStyleVideoPromptHint, getStyleTerm) },
  { key: "mood", surface: "both", family: "look", dropGroup: "look", maxPicks: 2, render: viaMood },
  { key: "aesthetic", surface: "both", family: "look", dropGroup: "look", maxPicks: 2, render: viaStringBuilder(buildAestheticHints) },
  { key: "photoGenre", surface: "image", family: "look", dropGroup: "look", maxPicks: 1, render: perId(getPhotoGenrePromptHint, getPhotoGenreTerm) },
  { key: "photographer", surface: "image", family: "look", dropGroup: "look", maxPicks: 2, render: viaStringBuilder(buildPhotographerHints) },
  { key: "renderQuality", surface: "image", family: "look", dropGroup: "look", maxPicks: 1, render: perId(getRenderQualityPromptHint, getRenderQualityTerm) },

  // Scene.
  { key: "setting", surface: "both", family: "look", dropGroup: "scene", maxPicks: 1, render: perId(getSettingPromptHint, getSettingTerm) },
  { key: "era", surface: "both", family: "look", styleGroup: "film", dropGroup: "scene", maxPicks: 1, render: perId(getEraPromptHint, getEraTerm) },
  { key: "backdrop", surface: "both", family: "look", dropGroup: "scene", maxPicks: 1, render: perId(getBackdropPromptHint, getBackdropTerm) },

  // Motion & time.
  { key: "actionFx", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 2, render: viaListBuilder(buildActionFxVideoHints), bare: viaListBuilder(buildActionFxHints) },
  { key: "temporalSpeed", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 1, render: renderTemporalVideoHints, bare: temporalBare },
  { key: "temporalFreeze", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 1, render: renderTemporalVideoHints, bare: temporalBare },
  { key: "temporalDirection", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 1, render: renderTemporalVideoHints, bare: temporalBare },
  { key: "temporalShutter", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 1, render: renderTemporalVideoHints, bare: temporalBare },
  // Wrapped: `renderTransitionBases`' third parameter is a row's option values,
  // not the surface `render` is handed.
  { key: "transition", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 2, render: (ids, mode) => renderTransitionBases(ids, mode) },
  { key: "loopSubject", surface: "video", family: "motion", dropGroup: "effect", maxPicks: 1, render: renderLoopSubjectVideoHints, bare: perId(getLoopSubjectPromptHint, getLoopSubjectTerm) },

  // ── LEGACY BLOCK — see the table doc above. Placed LAST, in today's exact
  //    `composePromptText` order, so every pre-registry caller is byte-identical.
  { key: "framingId", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: framing },
  { key: "framingAngleId", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: framing },
  { key: "lightingId", surface: "both", family: "look", dropGroup: "look", dropGroupOfId: lightingIdDropGroup, maxPicks: 1, render: lighting },
  { key: "lensId", surface: "both", family: "look", dropGroup: "framing", maxPicks: 1, render: perId(getLensPromptHint, getLensTerm) },
  { key: "cameraFormatId", surface: "both", family: "look", styleGroup: "film", dropGroup: "look", maxPicks: 1, render: perId(getCameraFormatPromptHint, getCameraFormatTerm) },
] as const satisfies ReadonlyArray<DirectionFieldSpec>

/**
 * The table read at its DECLARED type. `styleGroup` is optional, so on the
 * `as const` tuple only the rows that carry it have the property at all — a
 * member-wise read would not compile. Every walk over the table goes through
 * this binding.
 */
const DIRECTION_SPECS: ReadonlyArray<DirectionFieldSpec> = DIRECTION_FIELDS

export type DirectionFieldRow = (typeof DIRECTION_FIELDS)[number]
export type DirectionKey = DirectionFieldRow["key"]
export type ImageDirectionKey = Extract<DirectionFieldRow, { surface: "image" | "both" }>["key"]
export type VideoDirectionKey = Extract<DirectionFieldRow, { surface: "video" | "both" }>["key"]

/**
 * Flat cinematic-direction ids (Studio / MCP / canvas node data).
 *
 * Every key accepts a single id OR an array: multi-pick dimensions always carry
 * an array, and a single-pick key may legitimately carry one (a client's
 * partition writer preserving legacy out-of-catalog ids). Absent ≠ empty — a
 * missing key means "no hint", never a default.
 */
export type DirectionFields = { readonly [K in DirectionKey]?: string | readonly string[] }

/**
 * Table order — THE canonical fold order. Exported so a client's "will inject
 * into prompt" preview folds in the exact order the server does instead of
 * re-deriving one.
 */
export const DIRECTION_KEYS: ReadonlyArray<DirectionKey> = DIRECTION_FIELDS.map((f) => f.key)

/**
 * The rows that render on the `[style]` section's FILM line, in table order —
 * derived from the table's `styleGroup` column so the grouping has exactly one
 * definition. Exported for clients that render the section themselves; the
 * platform's own renderer reads the column, not this list.
 */
export const FILM_STYLE_KEYS: ReadonlyArray<DirectionKey> = DIRECTION_SPECS.filter(
  (f) => f.styleGroup === "film",
).map((f) => f.key as DirectionKey)

/**
 * The direction key that takes a reference of this kind — `colorLook` for a
 * palette, `style` for a moodboard. Derived from the table's `userRef` column.
 */
export function directionKeyForUserRef(kind: UserDirectionRefKind): DirectionKey {
  const row = DIRECTION_SPECS.find((f) => f.userRef === kind)
  if (!row) throw new Error(`no direction row takes a ${kind} reference`)
  return row.key as DirectionKey
}

/** The kind of saved resource a direction key takes, or undefined (most keys). */
export function userRefKindOfDirectionKey(key: string): UserDirectionRefKind | undefined {
  return DIRECTION_SPECS.find((f) => f.key === key)?.userRef
}

/** Verbosity for a whole fold, or split per family. */
export type DirectionHintMode =
  | PickerHintMode
  | { readonly look: PickerHintMode; readonly motion: PickerHintMode }

/** How a direction bag is folded. */
export interface DirectionRenderOptions {
  readonly surface: "image" | "video"
  readonly mode?: DirectionHintMode
  /**
   * Rendered clauses for the caller's OWN saved resources, keyed by the
   * direction value (`palette:<id>` → `color palette: …`), resolved by the
   * platform before the fold. A reference absent from the map renders nothing,
   * exactly like an unknown catalog id. Absent = no reference resolves.
   */
  readonly refs?: ReadonlyMap<string, string>
  /**
   * Keys of the rows to render in their shorter `bare` form — the video
   * composer's over-limit fallback (`assemble-video-input.ts`). A row with no
   * `bare` form ignores it. Absent = every row renders as usual.
   */
  readonly bareRows?: ReadonlySet<string>
  /**
   * Keys of the `look`-family rows to render `compact` whatever `mode` says —
   * the video composer's over-limit shorter form for a stored look, scene or
   * framing pick (`close-up` for `close-up shot, the subject's face fills the
   * frame`). Absent = every row renders in `mode`.
   */
  readonly compactRows?: ReadonlySet<string>
}

/** Image policy: full clause for every dimension (today's behavior). */
export const IMAGE_HINT_MODE_DEFAULT: DirectionHintMode = "full"

/**
 * Video policy: full look clauses. The `motion` half is kept for the type and
 * for callers that pass it through, but no motion row reads it any more — each
 * renders `term (hint)` in both modes (see the note above the table).
 */
export const VIDEO_HINT_MODE_DEFAULT: DirectionHintMode = { look: "full", motion: "compact" }

export function modeForFamily(mode: DirectionHintMode, family: DirectionFamily): PickerHintMode {
  return typeof mode === "string" ? mode : family === "motion" ? mode.motion : mode.look
}

/**
 * Wire tolerance ceiling for an array-valued direction key. The SEMANTIC cap is
 * the per-row render-time slice (`maxPicks`) — this is only the point past
 * which a body is malformed rather than merely over-generous.
 */
export const DIRECTION_ARRAY_CEILING = 8

/**
 * Tolerance ceiling for the LENGTH of a single direction id. Catalog ids are
 * short slugs (<= ~40 chars); 100 is generous and closes an otherwise unbounded
 * string channel that lands verbatim in `jobs.input_data`.
 *
 * ONE literal for BOTH doors into the fold — the route's `directionSchema`
 * (`backend/src/lib/direction-schema.ts`) and the persisted-node reader
 * (`read-node-direction.ts`) — so the wire and the canvas cannot start
 * disagreeing about which strings are ids at all.
 */
export const DIRECTION_ID_MAX_CHARS = 100

/**
 * `string | string[]` → deduped, non-empty, capped id list.
 *
 * The `ids.length >= maxPicks` bail is load-bearing, not an optimization: the
 * dedupe is an `includes` scan, so without it the cost is quadratic in the
 * CALLER's array length — and one caller (`readDirectionFields`) reads
 * untrusted persisted JSONB. Bailing is semantics-preserving: once `maxPicks`
 * unique ids exist, no later entry can change the sliced result (and
 * `maxPicks = 0` still yields `[]`).
 */
function normalizeDirectionIds(value: unknown, maxPicks: number): string[] {
  const ids: string[] = []
  if (typeof value === "string") {
    if (value) ids.push(value)
  } else if (Array.isArray(value)) {
    for (const v of value) {
      if (ids.length >= maxPicks) break
      if (typeof v === "string" && v && !ids.includes(v)) ids.push(v)
    }
  }
  return ids.slice(0, maxPicks)
}

/**
 * One row's clauses. A row with no user-owned reference among its ids renders
 * through its catalog doctrine exactly as before (byte parity). On a row that
 * takes a reference (`userRef`), each id renders on its own, in order: a
 * reference of the row's kind becomes its resolved clause from `refs` (nothing
 * when unresolved), any other value goes through the catalog.
 */
function renderRow(
  spec: DirectionFieldSpec,
  ids: readonly string[],
  mode: PickerHintMode,
  surface: "image" | "video",
  refs: ReadonlyMap<string, string> | undefined,
  bare: boolean,
): string[] {
  const render = bare && spec.bare !== undefined ? spec.bare : spec.render
  if (spec.userRef === undefined || !ids.some((id) => parseUserDirectionRef(id) !== null)) {
    return render(ids, mode, surface)
  }
  return ids.flatMap((id) => {
    const ref = parseUserDirectionRef(id)
    if (ref === null) return render([id], mode, surface)
    const clause = ref.kind === spec.userRef ? refs?.get(id) : undefined
    return clause ? [clause] : []
  })
}

/**
 * The `look`-family rows of `direction` that `surface` folds, in table order —
 * the rows the video composer may render `compact` (`compactRows`), one row at
 * a time, when a prompt is over its model's limit. A row with no picks is left
 * out; a row whose compact text is no shorter is the caller's to skip.
 */
export function compactableDirectionKeys(
  direction: DirectionFields | undefined,
  surface: "image" | "video",
): string[] {
  if (!direction) return []
  const keys: string[] = []
  for (const spec of DIRECTION_SPECS) {
    if (spec.family !== "look") continue
    if (spec.surface !== "both" && spec.surface !== surface) continue
    const ids = normalizeDirectionIds((direction as Record<string, unknown>)[spec.key], spec.maxPicks)
    if (ids.length > 0) keys.push(spec.key)
  }
  return keys
}

/**
 * The rows of `direction` that `surface` folds and that have a shorter `bare`
 * form, in table order — what the video composer may swap, one row at a time,
 * when a prompt is over its model's limit. A row with no picks is left out.
 */
export function bareDirectionKeys(
  direction: DirectionFields | undefined,
  surface: "image" | "video",
): string[] {
  if (!direction) return []
  const keys: string[] = []
  for (const spec of DIRECTION_SPECS) {
    if (spec.bare === undefined) continue
    if (spec.surface !== "both" && spec.surface !== surface) continue
    const ids = normalizeDirectionIds((direction as Record<string, unknown>)[spec.key], spec.maxPicks)
    if (ids.length > 0) keys.push(spec.key)
  }
  return keys
}

const DROP_GROUP_BY_KEY: ReadonlyMap<string, DirectionDropGroup> = new Map(
  DIRECTION_SPECS.map((spec) => [spec.key, spec.dropGroup]),
)

/**
 * The drop group of a registry row, by key — `undefined` for a key the table
 * does not have. The video fold reads it per rendered clause
 * (`DirectionHintClause.key`), and the wired-picker hint builder per picker
 * value field.
 */
export function directionDropGroup(key: string): DirectionDropGroup | undefined {
  return DROP_GROUP_BY_KEY.get(key)
}

const SPEC_BY_KEY: ReadonlyMap<string, DirectionFieldSpec> = new Map(DIRECTION_SPECS.map((spec) => [spec.key, spec]))

/**
 * The drop group of a row as `direction` fills it: its `dropGroup`, except on
 * a whole-catalog row whose ids span groups (`lightingId`), where each picked
 * id takes its own catalog entry's group and the row the most important of
 * them. The video fold reads this per rendered clause.
 */
export function directionDropGroupFor(key: string, direction: DirectionFields | undefined): DirectionDropGroup | undefined {
  const spec = SPEC_BY_KEY.get(key)
  if (spec === undefined) return undefined
  if (spec.dropGroupOfId === undefined || direction === undefined) return spec.dropGroup
  const groups = normalizeDirectionIds((direction as Record<string, unknown>)[key], spec.maxPicks)
    .map((id) => spec.dropGroupOfId!(id))
    .filter((group): group is DirectionDropGroup => group !== undefined)
  if (groups.length === 0) return spec.dropGroup
  return groups.reduce((a, b) => (directionDropImportance(b) > directionDropImportance(a) ? b : a))
}

/** The rows a given generation stage folds, in table order. */
export function directionFieldsForSurface(
  surface: "image" | "video",
): ReadonlyArray<DirectionFieldSpec> {
  return DIRECTION_SPECS.filter((f) => f.surface === "both" || f.surface === surface)
}

/** One rendered clause, still carrying the table attributes it came from. */
export interface DirectionHintClause {
  readonly key: DirectionKey
  readonly family: DirectionFamily
  readonly styleGroup?: DirectionStyleGroup
  readonly text: string
}

/**
 * `renderDirectionHints` with the row each clause came from still attached —
 * what the `[style]` section needs to decide which line a clause belongs on
 * without a second table. Same order, same surface filter, same dedupe; the
 * plain renderer is this one's `.text` projection, so the two cannot drift.
 */
export function renderDirectionHintClauses(
  direction: DirectionFields | undefined,
  opts: DirectionRenderOptions,
): DirectionHintClause[] {
  if (!direction) return []
  const mode = opts.mode ?? "full"
  const out: DirectionHintClause[] = []
  const seen = new Set<string>()
  for (const spec of DIRECTION_SPECS) {
    if (spec.surface !== "both" && spec.surface !== opts.surface) continue
    const ids = normalizeDirectionIds(
      (direction as Record<string, unknown>)[spec.key],
      spec.maxPicks,
    )
    if (ids.length === 0) continue
    const bare = opts.bareRows?.has(spec.key) === true
    const rowMode = opts.compactRows?.has(spec.key) === true ? "compact" : modeForFamily(mode, spec.family)
    for (const hint of renderRow(spec, ids, rowMode, opts.surface, opts.refs, bare)) {
      if (hint.length > 0 && !seen.has(hint)) {
        seen.add(hint)
        out.push({
          key: spec.key as DirectionKey,
          family: spec.family,
          ...(spec.styleGroup !== undefined ? { styleGroup: spec.styleGroup } : {}),
          text: hint,
        })
      }
    }
  }
  return out
}

/**
 * Every clause the `direction` channel injects, in canonical table order.
 *
 * Iterates the TABLE (never the caller's object), so unknown wire keys are
 * ignored, the order is platform-owned, and off-surface dimensions are inert.
 * Unknown IDS are silently skipped too — every `get*PromptHint` returns `""` on
 * a miss, so a retired or pack-only id contributes no clause rather than a 400.
 *
 * DEDUPE: the result is de-duplicated by exact clause string, FIRST OCCURRENCE
 * WINS (order-preserving). This is what lets the five legacy whole-catalog keys
 * (`framingId`, `lightingId`, …) coexist with their canonical counterparts
 * without an alias table: a caller sending `framingId` and `shotSize` with the
 * SAME id emits the clause once, while `lightingId: "golden-hour"` alongside
 * `lightingStyle: "rembrandt"` correctly emits BOTH (they are different ids in
 * the same catalog — an alias table would have wrongly suppressed one).
 * A caller sending two DIFFERENT ids for the same dimension gets both clauses,
 * exactly as two wired picker nodes of one family behave today.
 *
 * Exported so a client's "will inject into prompt" preview renders the exact
 * clauses the server does instead of re-implementing the fold. A preview of the
 * assembled STRING needs `prompt-style-section.ts` on top: the look clauses in
 * this list do not read in this position any more.
 */
export function renderDirectionHints(
  direction: DirectionFields | undefined,
  opts: DirectionRenderOptions,
): string[] {
  return renderDirectionHintClauses(direction, opts).map((c) => c.text)
}
