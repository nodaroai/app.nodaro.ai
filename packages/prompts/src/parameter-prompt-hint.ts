import type { HintNodeLike, HintEdgeLike, HintGraphContext } from "@nodaro/shared/types"
export type { HintNodeLike, HintEdgeLike, HintGraphContext }
/**
 * Single source of truth for parameter-node prompt-hint text.
 *
 * Every parameter node (framing, lens, camera-format, lighting, color-look,
 * atmosphere, style, setting, person, mood, pose, styling, temporal, tone,
 * text-prompt, camera-motion) dispatches through `getParameterPromptHint` to
 * produce the descriptive clause it contributes to a consumer's prompt.
 *
 * The frontend DAG executor and backend workflow orchestrator both call this,
 * so the text injected via the `cinematography` handle is identical to the
 * text injected when the node is wired directly into a Text Prompt / LLM Chat
 * / Combine Text input.
 *
 * Camera-motion is graph-aware: when `ctx` is provided the function walks the
 * node's `startState`/`endState` incoming edges and composes a fully formed
 * sentence via `composeCameraMotionHintFromConnections`. Without `ctx` only
 * the bare motion description is returned.
 */

import { buildFramingHints } from "./framing.js"
import { buildLightingHints } from "./lighting.js"
import { getLensPromptHint, getLensTerm } from "./lens.js"
import { getCameraFormatPromptHint, getCameraFormatTerm } from "./camera-format.js"
import { getColorLookPromptHint, getColorLookTerm } from "./color-look.js"
import { buildAtmosphereHints } from "./atmosphere.js"
import { buildActionFxHints, buildActionFxVideoHints } from "./action-fx.js"
import { getStylePromptHint, getStyleTerm, getStyleVideoPromptHint } from "./style.js"
import { getSettingPromptHint, getSettingTerm } from "./setting.js"
import { getLoopSubjectPromptHint, getLoopSubjectTerm, renderLoopSubjectVideoHints } from "./loop-subject.js"
import { buildPersonHints } from "./person.js"
import { buildMoodHints } from "./mood.js"
import { buildPoseHints } from "./pose.js"
import { buildStylingHints } from "./styling.js"
import { buildTemporalHints, buildTemporalVideoHints } from "./temporal.js"
import { composeCameraMotionHintFromConnections, composeCameraMotionVideoHintFromConnections } from "./camera-motions.js"
import { joinHintFragments } from "./hint-join.js"
import { composeTransitionHintFromConnections, readTransitionOptionValues, type TransitionDuration, type TransitionIntensity, type TransitionPosition, type TransitionTiming } from "./transitions.js"
import { composeCharacterFxHintFromConnections, type CharacterFxDuration, type CharacterFxIntensity, type CharacterFxPosition, type CharacterFxTiming } from "./character-fx.js"
import { composeCharacterMotionHintFromConnections, type CharacterMotionPace, type CharacterMotionPosition, type CharacterMotionTiming } from "./character-motion.js"
import { containsMinorAgeHint, isMinorAge } from "./age-floor.js"
import { buildMaterialHints } from "./materials.js"
import { curatedAnimalPromptHint, curatedAnimalTerm, curatedVehicleText, curatedWeaponText, curatedFurnitureText } from "./shared-catalog-overlay.js"
import { getPhotoGenrePromptHint, getPhotoGenreTerm } from "./photo-genre.js"
import { getBackdropPromptHint, getBackdropTerm } from "./backdrop.js"
import { buildHeldPropHints } from "./held-prop.js"
import { buildPhotographerHints } from "./photographer.js"
import { buildAestheticHints } from "./aesthetic.js"
import { getEraPromptHint, getEraTerm } from "./era.js"
import { buildExposureHints } from "./exposure-settings.js"
import { getRenderQualityPromptHint, getRenderQualityTerm } from "./render-quality.js"
import { getCompositionEffectPromptHint, getCompositionEffectTerm } from "./composition-effects.js"
import { buildPostProcessHints } from "./post-process-effects.js"
import { buildMusicGenreHints } from "./music-genre.js"
import { buildMusicMoodHints } from "./music-mood.js"
import { buildInstrumentationHints } from "./instrumentation.js"
import { buildVoiceCharacterHints } from "./voice-character.js"
import { buildVoiceDeliveryHints } from "./voice-delivery.js"
import { getPickerCatalog } from "./picker-catalogs.js"
import { resolveTerm, type PickerHintMode } from "./term.js"
import { renderTermWithHint } from "./term-with-hint.js"

/**
 * The picker node types that read differently on a video consumer in `compact`
 * mode: `term (hint)` instead of the bare term (see `getParameterPromptHint`'s
 * SURFACE note). A picker's own "will inject" preview asks this set before it
 * previews on the video surface, so no other picker's preview changes.
 */
export const VIDEO_TERM_WITH_HINT_PICKER_TYPES: ReadonlySet<string> = new Set([
  "camera-motion",
  "action-fx",
  "temporal",
  "loop-subject",
])

/** The single-dimension picker types whose pick renders `term (hint)` on a video
 *  consumer (the multi-dimension ones — Action FX, Temporal — and Camera Motion
 *  are dispatched by their own builders). */
const VIDEO_TERM_WITH_HINT_SINGLE_DIM: ReadonlySet<string> = new Set(["loop-subject"])


function asStr(v: unknown): string {
  return typeof v === "string" ? v : ""
}

/** Extract the display name from a character / face / object / location ref node. */
function extractCharacterRefName(node: HintNodeLike): string | undefined {
  const d = (node.data ?? {}) as Record<string, unknown>
  const candidates = [d.characterName, d.faceName, d.objectName, d.locationName]
  for (const v of candidates) {
    if (typeof v === "string" && v.trim().length > 0) return v.trim()
  }
  return undefined
}

/** Character Motion's name read: the shared character / face / object / location
 *  read, then a creature's `creatureName`. Local to Character Motion so the
 *  Character FX prompt, which shares `extractCharacterRefName`, stays unchanged. */
function extractCharacterMotionRefName(node: HintNodeLike): string | undefined {
  const name = extractCharacterRefName(node)
  if (name) return name
  const creatureName = asStr(((node.data ?? {}) as Record<string, unknown>).creatureName).trim()
  return creatureName.length > 0 ? creatureName : undefined
}

/** Free-text fields a character / face / object / location ref node describes its subject in.
 *  A creature ref uses the same `description` / `canonicalDescription` names. */
const REF_DESCRIPTION_FIELDS = ["description", "seedPrompt", "canonicalDescription"] as const

/** True when a character / face / object / location ref node describes a minor:
 *  its structured `person` age (the primary signal) or an age phrase in its
 *  free-text description. Feeds the Character Motion floor (adult-only moves
 *  dropped) — errs toward flooring, never toward letting an adult-only move through. */
function extractCharacterRefMinor(node: HintNodeLike): boolean {
  const d = (node.data ?? {}) as Record<string, unknown>
  const person = d.person
  if (person && typeof person === "object" && !Array.isArray(person) && isMinorAge(person as Parameters<typeof isMinorAge>[0])) {
    return true
  }
  return REF_DESCRIPTION_FIELDS.some((field) => containsMinorAgeHint(asStr(d[field])))
}

/** The preview, diagnostics and execution use identical graph bindings. */
export function getCharacterMotionBindings(node: HintNodeLike, ctx?: HintGraphContext) {
  const targetNames: string[] = []
  const partnerNames: string[] = []
  const targetIds = new Set<string>()
  const partnerIds = new Set<string>()
  let subjectMinor = false
  for (const edge of ctx?.edges ?? []) {
    if (edge.target !== node.id || (edge.targetHandle !== "target" && edge.targetHandle !== "partner")) continue
    const src = ctx?.nodes.find(n => n.id === edge.source)
    if (!src) continue
    if (edge.targetHandle === "target") targetIds.add(src.id)
    else partnerIds.add(src.id)
    if (extractCharacterRefMinor(src)) subjectMinor = true
    const name = extractCharacterMotionRefName(src)
    if (!name) continue
    const names = edge.targetHandle === "target" ? targetNames : partnerNames
    if (!names.includes(name)) names.push(name)
  }
  return { targetNames, partnerNames, subjectMinor, selfPairing: [...targetIds].some(id => partnerIds.has(id)) }
}

/** Compose `[preText, mainHint, postText]` into a comma-joined string,
 *  honoring the user's free-text fragments around the structured hint.
 *  Helpers like `getStylePromptHint` that already include preText/postText
 *  composition (build*Hints in mood/person/etc.) bypass this — they
 *  return the fully-composed string directly. */
function withCustomText(data: Record<string, unknown>, mainHint: string): string {
  const fragments: string[] = []
  const pre = typeof data.preText === "string" ? data.preText.trim() : ""
  if (pre) fragments.push(pre)
  if (mainHint) fragments.push(mainHint)
  const post = typeof data.postText === "string" ? data.postText.trim() : ""
  if (post) fragments.push(post)
  return joinHintFragments(fragments)
}

/**
 * A picker node's own free text — its `preText` and `postText`, joined exactly
 * as {@link getParameterPromptHint} joins them around the catalog fragment
 * (`""` when the node has neither). What a video prompt over its model's limit
 * keeps of a wired picker it drops: the catalog fragment goes, the words the
 * user typed stay (`wired-video-hint.ts`).
 */
export function getParameterCustomText(node: HintNodeLike | undefined): string {
  return withCustomText((node?.data ?? {}) as Record<string, unknown>, "")
}

/**
 * The node-level hint mode a picker declares via `data.hintMode`.
 *
 * Only the two documented values count; anything else (a stale value, a typo,
 * a non-string) is treated as UNDECLARED and falls back — to the inherited
 * mode when the node is resolved as an upstream input, and to `"full"`
 * otherwise. Compact is opt-in, so an unrecognized value can never silently
 * shorten a prompt.
 */
function readHintMode(data: Record<string, unknown>): PickerHintMode | undefined {
  const raw = data.hintMode
  return raw === "compact" || raw === "full" ? raw : undefined
}

/** Pick the full-hint or the compact-term getter for the active mode. */
function byMode<T>(mode: PickerHintMode, full: T, compact: T): T {
  return mode === "compact" ? compact : full
}

/** How much a shot moves (the Motion node's three steps), as the clause it
 *  adds to a video prompt; the compact form is the bare term. */
const MOTION_INTENSITY_HINTS: Readonly<Record<string, { readonly full: string; readonly compact: string }>> = {
  subtle: { full: "subtle, gentle motion with slow, minimal movement", compact: "subtle motion" },
  moderate: { full: "moderate, natural motion at an even pace", compact: "moderate motion" },
  dynamic: { full: "dynamic, energetic motion with fast, pronounced movement", compact: "dynamic motion" },
}

/**
 * Dispatch by parameter-node type to its prompt-hint string. For camera-motion,
 * pass `ctx` to include the composed start/end clauses; otherwise only the
 * bare motion description is returned.
 *
 * VERBOSITY — a picker node may set `data.hintMode` to `"compact"` to inject
 * its short professional `term` ("whip pan left", "hard cut") instead of the
 * long `promptHint`. Absent, or any unrecognized value, means `"full"`, whose
 * output is byte-identical to what this function returned before hint modes
 * existed. ONLY the base catalog fragment swaps: `preText`/`postText`, the
 * transition / camera-motion / character-fx timing and start-state/end-state
 * clauses, multi-pick joining and multi-dimension composition are emitted the
 * same way in both modes.
 *
 * SURFACE — `opts.surface: "video"` is for a caller folding the hint into ONE
 * video consumer's prompt (the canvas's video nodes). Two node families read it:
 *  - a Style node injects its video wording (`getStyleVideoPromptHint`);
 *  - a COMPACT motion picker (Camera Motion, Action FX, Temporal, Loop Subject)
 *    injects `term (hint)` (Camera Motion: `term (videoHint)`), the fragment the
 *    direction registry's video rows fold for a stored `direction.<field>`,
 *    because a bare term did not steer the video model. A `full` motion picker
 *    sends its full text on video too, byte for byte what it sent before (the
 *    approved camera paragraphs included), so the Full / Compact lever means the
 *    same on every surface. Only the picker wired into the consumer reads it
 *    this way: one nested in a composer's start/end state keeps its own text.
 * Absent (or `"image"`) is the output this function always returned — what a
 * still, a `{Label}` reference and every preview of the node's own text read,
 * since a node's own output text has no single consumer. Every other node type
 * ignores it.
 */
export function getParameterPromptHint(
  node: HintNodeLike | undefined,
  ctx?: HintGraphContext,
  opts?: ParameterHintOptions,
): string {
  return resolveParameterHint(
    node,
    ctx,
    undefined,
    opts?.surface === "video" ? "video" : "image",
    opts?.bareMotionTerms === true,
  )
}

/** How `getParameterPromptHint` resolves a node. */
export interface ParameterHintOptions {
  /** The stage the hint is folded into. Absent = `"image"`. */
  readonly surface?: "image" | "video"
  /**
   * On `surface: "video"`, a compact motion picker (Camera Motion, Action FX,
   * Temporal, Loop Subject) reads its bare term instead of `term (hint)` — the
   * text it read before the video form, and what a video prompt over its
   * model's limit falls back to before any clause is dropped
   * (`assemble-video-input.ts`). Every other node, and every other surface,
   * ignores it.
   */
  readonly bareMotionTerms?: boolean
}

/** The node types whose hint composes the nodes wired into their start and end state. */
const STATE_COMPOSER_TYPES: ReadonlySet<string> = new Set(["camera-motion", "transition"])

/**
 * The hints of the nodes wired into a composer's `startState` / `endState`, in
 * edge order, each resolved by `resolve` (an empty hint contributes nothing).
 * The walk passes no graph to a nested node — the start/end inputs are
 * themselves parameter nodes, and not recursing keeps it cycle-safe.
 */
function collectStateHints(
  node: HintNodeLike,
  ctx: HintGraphContext,
  resolve: (src: HintNodeLike) => string,
): { start: string[]; end: string[] } {
  const start: string[] = []
  const end: string[] = []
  for (const edge of ctx.edges) {
    if (edge.target !== node.id) continue
    if (edge.targetHandle !== "startState" && edge.targetHandle !== "endState") continue
    const src = ctx.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const hint = resolve(src)
    if (!hint) continue
    ;(edge.targetHandle === "startState" ? start : end).push(hint)
  }
  return { start, end }
}

/**
 * The nodes wired into a composer's start/end state that keep their own text
 * whatever the composer reads: they resolve in `mode` (the composer's own mode)
 * when `keeps` says so, while the composer itself reads another form. Internal
 * to the package, like the two helpers below: the `picker-catalogs` entry
 * re-exports this module by name and leaves the three out.
 */
export interface KeepNestedForm {
  readonly mode: PickerHintMode
  readonly keeps: (node: HintNodeLike) => boolean
}

/**
 * A picker's hint as {@link getParameterPromptHint} resolves it, with the nodes
 * `keepNested` names held at their own form inside a composer (Camera Motion,
 * Transition). The video fold's shorter forms of a wired composer
 * (`wired-video-hint.ts`) read it, so text the user wired into a start or end
 * state reads the same in every form. Internal to the package.
 */
export function getParameterPromptHintKeepingNested(
  node: HintNodeLike | undefined,
  ctx: HintGraphContext | undefined,
  opts: ParameterHintOptions,
  keepNested: KeepNestedForm,
): string {
  return resolveParameterHint(
    node,
    ctx,
    undefined,
    opts.surface === "video" ? "video" : "image",
    opts.bareMotionTerms === true,
    keepNested,
  )
}

/**
 * What a picker's hint keeps of the user's own words, in the order the hint
 * reads them: its pre text, then — for a composer (Camera Motion, Transition)
 * given the graph — each node wired into its start state, then its end state,
 * then its post text. A wired node `keeps` names counts whole (its hint as the
 * composer resolves it); any other counts only its own pre/post text. Joined as
 * the hint joins its fragments; `""` when there is none. Internal to the
 * package (`wiredPickerHint` reads it).
 */
export function getParameterKeptText(
  node: HintNodeLike | undefined,
  ctx: HintGraphContext | undefined,
  opts: ParameterHintOptions,
  keeps: (node: HintNodeLike) => boolean,
): string {
  const data = (node?.data ?? {}) as Record<string, unknown>
  const pre = asStr(data.preText).trim()
  const post = asStr(data.postText).trim()
  const nested: string[] = []
  if (node?.type !== undefined && STATE_COMPOSER_TYPES.has(node.type) && ctx !== undefined) {
    const mode = readHintMode(data) ?? "full"
    const surface = opts.surface === "video" ? "video" : "image"
    const { start, end } = collectStateHints(node, ctx, (src) =>
      keeps(src) ? resolveParameterHint(src, undefined, mode, surface) : resolveParameterHint(src, undefined, mode, surface) && getParameterCustomText(src),
    )
    nested.push(...start, ...end)
  }
  return joinHintFragments([pre, ...nested, post].filter((t) => t.length > 0))
}

/**
 * The dispatch body. `inherited` carries the mode DOWN into the nodes wired to
 * a composer's `startState` / `endState` handles, so a compact transition
 * composes compact start/end clauses rather than mixing a term with two
 * paragraphs. A node that declares its own `hintMode` still wins over what it
 * inherits.
 */
function resolveParameterHint(
  node: HintNodeLike | undefined,
  ctx?: HintGraphContext,
  inherited?: PickerHintMode,
  surface: "image" | "video" = "image",
  bareMotionTerms = false,
  keepNested?: KeepNestedForm,
): string {
  if (!node?.type) return ""
  const data = (node.data ?? {}) as Record<string, unknown>
  const mode: PickerHintMode = readHintMode(data) ?? inherited ?? "full"
  // The mode a node wired into this composer's start/end state resolves in.
  const nestedMode = (src: HintNodeLike): PickerHintMode =>
    keepNested !== undefined && keepNested.keeps(src) ? keepNested.mode : mode
  // A COMPACT motion picker on a video consumer reads `term (hint)` — the
  // direction registry's video fragment. `full` keeps its full (approved) text
  // on every surface, so the Full / Compact lever means the same on video. Only
  // the top-level picker (`inherited` unset): a picker nested in a composer's
  // start/end state keeps its own text, so a full composer stays byte-identical.
  const video =
    surface === "video" && mode === "compact" && inherited === undefined && !bareMotionTerms &&
    VIDEO_TERM_WITH_HINT_PICKER_TYPES.has(node.type)

  if (node.type === "camera-motion") {
    const motionId = asStr(data.cameraMotion) || undefined
    const compose = (start: string[], end: string[]): string =>
      video
        ? composeCameraMotionVideoHintFromConnections(motionId, start, end)
        : composeCameraMotionHintFromConnections(motionId, start, end, mode)
    if (!ctx) return withCustomText(data, compose([], []))
    // The mode rides down so the composed clause stays at one level of detail.
    const { start, end } = collectStateHints(node, ctx, (src) => resolveParameterHint(src, undefined, nestedMode(src), surface))
    return withCustomText(data, compose(start, end))
  }

  if (node.type === "transition") {
    const raw = data.transition
    const transitionId: string | string[] | undefined =
      Array.isArray(raw)
        ? raw.filter((s): s is string => typeof s === "string" && s.length > 0)
        : (asStr(raw) || undefined)
    const timing: TransitionTiming = {
      position:  asStr(data.position)  as TransitionPosition  | undefined,
      duration:  asStr(data.duration)  as TransitionDuration  | undefined,
      intensity: asStr(data.intensity) as TransitionIntensity | undefined,
    }
    // A picked row's own options (a wipe's `wipeDirection`), off the same node data.
    const optionValues = readTransitionOptionValues(data)
    const hintOptions = optionValues ? { optionValues } : undefined
    if (!ctx) {
      return withCustomText(data, composeTransitionHintFromConnections(transitionId, [], [], timing, mode, hintOptions))
    }
    const { start, end } = collectStateHints(node, ctx, (src) => resolveParameterHint(src, undefined, nestedMode(src), surface))
    return withCustomText(data, composeTransitionHintFromConnections(transitionId, start, end, timing, mode, hintOptions))
  }

  if (node.type === "character-fx") {
    const raw = data.characterFx
    const effectId: string | string[] | undefined =
      Array.isArray(raw)
        ? raw.filter((s): s is string => typeof s === "string" && s.length > 0)
        : (asStr(raw) || undefined)
    const timing: CharacterFxTiming = {
      position:  asStr(data.position)  as CharacterFxPosition  | undefined,
      duration:  asStr(data.duration)  as CharacterFxDuration  | undefined,
      intensity: asStr(data.intensity) as CharacterFxIntensity | undefined,
    }
    if (!ctx) {
      return withCustomText(data, composeCharacterFxHintFromConnections(effectId, [], timing, mode))
    }
    const targetNames: string[] = []
    for (const edge of ctx.edges) {
      if (edge.target !== node.id) continue
      if (edge.targetHandle !== "target") continue
      const src = ctx.nodes.find((n) => n.id === edge.source)
      if (!src) continue
      const name = extractCharacterRefName(src)
      if (name) targetNames.push(name)
    }
    return withCustomText(data, composeCharacterFxHintFromConnections(effectId, targetNames, timing, mode))
  }

  if (node.type === "character-motion") {
    const raw = data.characterMotion
    const motionId: string | string[] | undefined =
      Array.isArray(raw)
        ? raw.filter((s): s is string => typeof s === "string" && s.length > 0)
        : (asStr(raw) || undefined)
    const timing: CharacterMotionTiming = {
      position: asStr(data.position) as CharacterMotionPosition | undefined,
      pace:     asStr(data.pace)     as CharacterMotionPace     | undefined,
    }
    if (!ctx) {
      return withCustomText(data, composeCharacterMotionHintFromConnections(motionId, [], [], timing, mode))
    }
    const { targetNames, partnerNames, subjectMinor } = getCharacterMotionBindings(node, ctx)
    return withCustomText(
      data,
      composeCharacterMotionHintFromConnections(motionId, targetNames, partnerNames, timing, mode, { subjectMinor }),
    )
  }

  const base = resolveBaseHint(node.type, data, mode, surface, video)
  if (base) return base
  // Pack-extend fallback: a single-dim pack entry the per-catalog getter (which
  // reads the frozen base array) can't resolve. Resolve it against the
  // registered (pack-composed) catalog's options. Composition already resolved
  // `PickerOption.term`; `resolveTerm` is idempotent over a resolved option and
  // is called anyway so a pack option that reached this array by some other
  // route still injects SOMETHING in compact mode rather than `undefined`.
  const cat = getPickerCatalog(node.type)
  if (cat?.kind === "single" && cat.valueField) {
    const id = typeof data[cat.valueField] === "string" ? (data[cat.valueField] as string) : ""
    const opt = cat.options?.find((o) => o.id === id)
    if (opt) {
      const hint = surface === "video" ? (opt.videoPromptHint ?? opt.promptHint) : opt.promptHint
      // A pack-added Loop Subject id, compact on a video consumer, reads
      // `term (hint)` like every stock id (`VIDEO_TERM_WITH_HINT_SINGLE_DIM`).
      return video && VIDEO_TERM_WITH_HINT_SINGLE_DIM.has(node.type)
        ? renderTermWithHint(resolveTerm(opt), hint)
        : byMode(mode, hint, resolveTerm(opt))
    }
  }
  return base
}

/**
 * Base (upstream) hint dispatch by node type — the per-catalog getters read the
 * frozen base arrays. Pack-added single-dim ids are resolved by the caller
 * against the registered (pack-composed) catalog.
 *
 * `mode` selects the base fragment only: the compact `get<Name>Term` getter /
 * `build<Name>Terms` builder instead of the verbose one. The `withCustomText`
 * wrapper, the builders' own pre/post composition, and the free-text node
 * types (tone / style-guide / text-prompt — user prose, not catalog copy) are
 * identical in both modes.
 *
 * `motionVideo` is set for a COMPACT motion picker folded into a video
 * consumer (see `resolveParameterHint`): Action FX, Temporal and Loop Subject
 * then render through their catalog's `term (hint)` video adapter.
 */
function resolveBaseHint(
  type: string,
  data: Record<string, unknown>,
  mode: PickerHintMode = "full",
  surface: "image" | "video" = "image",
  motionVideo = false,
): string {
  switch (type) {
    case "framing":
      return withCustomText(data, buildFramingHints(data, false, mode).join(", "))
    case "lighting":
      return withCustomText(data, buildLightingHints(data, mode).join(", "))
    case "lens":
      return withCustomText(data, byMode(mode, getLensPromptHint, getLensTerm)(asStr(data.lens)))
    case "camera-format":
      return withCustomText(data, byMode(mode, getCameraFormatPromptHint, getCameraFormatTerm)(asStr(data.cameraFormat)))
    case "color-look":
      return withCustomText(data, byMode(mode, getColorLookPromptHint, getColorLookTerm)(asStr(data.colorLook)))

    // build*Hints in music-* / voice-* / mood / person / etc. compose
    // preText/postText internally — bypass the wrapper to avoid double-
    // composition.
    case "music-genre":
      return buildMusicGenreHints((data ?? {}) as Parameters<typeof buildMusicGenreHints>[0], mode)
    case "music-mood":
      return buildMusicMoodHints((data ?? {}) as Parameters<typeof buildMusicMoodHints>[0], mode)
    case "instrumentation":
      return buildInstrumentationHints((data ?? {}) as Parameters<typeof buildInstrumentationHints>[0], mode)
    case "voice-character":
      return buildVoiceCharacterHints((data ?? {}) as Parameters<typeof buildVoiceCharacterHints>[0], mode)
    case "voice-delivery":
      return buildVoiceDeliveryHints((data ?? {}) as Parameters<typeof buildVoiceDeliveryHints>[0], mode)
    case "person":
      return buildPersonHints(data, mode).join(", ")
    case "mood":
      return buildMoodHints(data, mode).join(", ")
    case "pose":
      return buildPoseHints(data, mode).join(", ")
    case "styling":
      return buildStylingHints(data, mode).join(", ")

    case "atmosphere":
      return withCustomText(data, buildAtmosphereHints(data.atmosphere, mode).join(", "))
    case "action-fx":
      return withCustomText(data, (motionVideo ? buildActionFxVideoHints(data.actionFx) : buildActionFxHints(data.actionFx, mode)).join(", "))
    case "style":
      return withCustomText(data, byMode(mode, surface === "video" ? getStyleVideoPromptHint : getStylePromptHint, getStyleTerm)(asStr(data.style)))
    case "setting":
      return withCustomText(data, byMode(mode, getSettingPromptHint, getSettingTerm)(asStr(data.setting)))
    case "loop-subject":
      return withCustomText(
        data,
        motionVideo
          ? renderLoopSubjectVideoHints([asStr(data.loopSubject)]).join(", ")
          : byMode(mode, getLoopSubjectPromptHint, getLoopSubjectTerm)(asStr(data.loopSubject)),
      )
    case "material":
      return withCustomText(data, buildMaterialHints(data.material, mode))
    // The four object-entity catalogs are owned by @nodaro/shared and overlaid
    // in shared-catalog-overlay.ts — the ONE module every prompt-text read of
    // them goes through (the subject fold uses it too). Each returns "" on a
    // miss, so the entry lookup is the module's job, not this switch's.
    case "animal":
      return withCustomText(data, byMode(mode, curatedAnimalPromptHint, curatedAnimalTerm)(asStr(data.animal)))
    case "vehicle": {
      const t = curatedVehicleText(asStr(data.vehicle))
      return withCustomText(data, byMode(mode, t.hint, t.term))
    }
    case "weapon": {
      const t = curatedWeaponText(asStr(data.weapon))
      return withCustomText(data, byMode(mode, t.hint, t.term))
    }
    case "furniture": {
      const t = curatedFurnitureText(asStr(data.furniture))
      return withCustomText(data, byMode(mode, t.hint, t.term))
    }
    case "photo-genre":
      return withCustomText(data, byMode(mode, getPhotoGenrePromptHint, getPhotoGenreTerm)(asStr(data.photoGenre)))
    case "backdrop":
      return withCustomText(data, byMode(mode, getBackdropPromptHint, getBackdropTerm)(asStr(data.backdrop)))
    case "held-prop":
      return withCustomText(data, buildHeldPropHints(data.heldProp, mode).join(", "))
    case "photographer":
      return withCustomText(data, buildPhotographerHints(data.photographer, mode))
    case "aesthetic":
      return withCustomText(data, buildAestheticHints(data.aesthetic, mode))
    case "era":
      return withCustomText(data, byMode(mode, getEraPromptHint, getEraTerm)(asStr(data.era)))
    case "temporal":
      return withCustomText(data, (motionVideo ? buildTemporalVideoHints(data) : buildTemporalHints(data, mode)).join(", "))
    case "exposure-settings":
      return withCustomText(data, buildExposureHints(data, mode).join(", "))
    case "render-quality":
      return withCustomText(data, byMode(mode, getRenderQualityPromptHint, getRenderQualityTerm)(asStr(data.renderQuality)))
    case "composition-effects":
      return withCustomText(data, byMode(mode, getCompositionEffectPromptHint, getCompositionEffectTerm)(asStr(data.compositionEffect)))
    case "post-process-effects":
      return withCustomText(data, buildPostProcessHints(data.postProcess, mode).join(", "))
    // Motion intensity: a Generation Settings node that a video node's
    // Settings input takes as a prompt fragment (video only).
    case "motion": {
      const hint = MOTION_INTENSITY_HINTS[asStr(data.motion)]
      return hint ? byMode(mode, hint.full, hint.compact) : ""
    }

    // Free text authored by the user, not catalog copy — there is no shorter
    // professional form to swap in, so these are identical in both modes.
    case "tone":
      return asStr(data.tone).trim()
    case "style-guide":
      // The node's whole purpose is injecting its style text into consumer
      // prompts; without this case, {Style Guide} refs stayed as literal
      // brace text and direct wires injected nothing (only fieldMappings
      // worked, via getParameterValue).
      return asStr(data.text).trim()
    case "text-prompt":
      return asStr(data.text).trim()
    default:
      return ""
  }
}
