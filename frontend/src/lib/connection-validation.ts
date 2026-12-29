import { isValidGenerateImageConnection } from "./generate-image-handles"
import { isValidGenerateVideoConnection } from "./generate-video-handles"
import { isValidGenerateVideoProConnection } from "./generate-video-pro-handles"
import { isValidEditVideoProConnection } from "./edit-video-pro-handles"
import { isValidVideoRetakeConnection, type VideoRetakeHandleId } from "./video-retake-handles"
import { isValidVideoSfxConnection } from "./video-sfx-handles"
import { FFMPEG_NODE_TYPES, isValidFfmpegConnection, ACCEPTS_VIDEO, ACCEPTS_AUDIO, ACCEPTS_MEDIA } from "./ffmpeg-handles"
import { isValidReplaceAudioConnection } from "./replace-audio-handles"
import {
  isValidTextToSpeechConnection,
  isValidTextToAudioConnection,
  isValidGenerateMusicConnection,
  isValidAudioIsolationConnection,
  isValidAudioSeparationConnection,
  isValidTextToDialogueConnection,
  isValidVoiceChangerConnection,
  isValidDubbingConnection,
  isValidVoiceRemixConnection,
  isValidVoiceDesignConnection,
  isValidForcedAlignmentConnection,
  isValidSunoGenerateConnection,
  isValidSunoCoverConnection,
  isValidSunoExtendConnection,
  isValidSunoLyricsConnection,
  isValidSunoSeparateConnection,
  isValidSunoMusicVideoConnection,
  isValidSunoMashupConnection,
  isValidSunoReplaceSectionConnection,
  isValidSunoStyleBoostConnection,
  isValidSunoAddInstrumentalConnection,
  isValidSunoAddVocalsConnection,
  isValidSunoConvertWavConnection,
  isValidSunoUploadExtendConnection,
  isValidGenerateScriptConnection,
  isValidLlmChatConnection,
  isValidTranscribeConnection,
  isValidSplitMediaConnection,
  isValidCombineTextConnection,
  isValidSplitTextConnection,
  isValidPreviewConnection,
} from "./audio-text-handles"
import { SCENE3D_NODE_TYPES, isValidScene3DConnection } from "./scene3d-handles"
import {
  isValidListNodeConnection,
  isValidWebScrapeConnection,
  isValidExtractFieldConnection,
  isValidFilterListConnection,
  isValidDeduplicateConnection,
  isValidMergeListsConnection,
  isValidSortListConnection,
  isValidSelectorConnection,
  isValidLoopCoarse,
  ACCEPTS_ANALYSIS,
  ACCEPTS_JSON,
  ACCEPTS_SPEAKER_TRACKS,
} from "./data-handles"
import { isValidContentConnection } from "./content-handles"
import { ACCEPTS_VIDEO_OR_POST_LINK, SOCIAL_SEARCH_POSTS_HANDLE } from "./video-analysis-handles"
import {
  isValidEditImageConnection,
  isValidModifyImageConnection,
  isValidImageToImageConnection,
  isValidGenerateMaskConnection,
  isValidPaintMaskConnection,
  isValidImageCollageConnection,
  isValidImageOverlayConnection,
  isValidVideoOverlayConnection,
  isValidUpscaleImageConnection,
  isValidRemoveBackgroundConnection,
  isValidFaceSwapConnection,
  isValidImageToTextConnection,
} from "./image-producer-handles"
import {
  isValidVideoToVideoConnection,
  isValidVideoUpscaleConnection,
  isValidVideoDepthConnection,
  isValidExtendVideoConnection,
  isValidLipSyncConnection,
  isValidStillToVideoConnection,
  isValidSlideshowConnection,
  isValidSpeechToVideoConnection,
  isValidMotionTransferConnection,
  isValidAiAvatarConnection,
  isValidCinematicAvatarConnection,
  isValidSwitchXConnection,
  isValidVideoMaskConnection,
  isValidMaskCompositeConnection,
} from "./video-producer-handles"
import {
  isValidCharacterConnection,
  isValidFaceConnection,
  isValidObjectConnection,
  isValidCreatureConnection,
  isValidLocationConnection,
} from "./identity-handles"
import { isAnalyzablePicker } from "@nodaro/prompts/picker-catalogs"
import {
  resolveEffectiveSourceType,
  ENTITY_IMAGE_HANDLE_TYPES,
  AGGREGATE_LANE_SOURCE_TYPES,
} from "@nodaro/shared/entities"
import {
  AGGREGATEABLE_TYPES,
  groupHandleId,
} from "@nodaro/shared/workflow"
import {
  AUDIO_PRODUCER_TYPES,
  DYNAMIC_PRODUCER_TYPES,
  IMAGE_PRODUCER_TYPES,
  MODEL3D_PRODUCER_TYPES,
  VIDEO_PRODUCER_TYPES,
  jsonKindMismatch,
  jsonKindMismatchMessage,
} from "@nodaro/shared/nodes"
import {
  UGC_NODE_TYPES,
} from "@nodaro/shared/ugc"
import { isValidUgcConnection } from "./ugc-handles"
import { unitConnectionVerdict } from "./unit-connections"
import { isTargetHandleWithheld } from "./target-handle-availability"
import { isUseCaseNodeType, resolveTeleportOrigin, type TeleportEdgeLike } from "@nodaro/render-rules"
import { usecaseHandsOnEpisode } from "./use-case-pips"
import { ugcPlanInputVerdict, ugcPrivateOutputVerdict } from "./ugc-plan-inputs"
import { isVisualPickerType } from "./parameter-picker-types"
import { isScrapeNodeType } from "./scrape-node-types"
import { ACCEPTS_CHARACTER_REF, ACCEPTS_ENTITY_REF, ACCEPTS_LOTTIE_ASSET, ACCEPTS_PARAMETER_PICKER, ACCEPTS_PICKER_JSON } from "./target-handle-registry"

const MEDIA_ONLY_HANDLES: ReadonlySet<string> = new Set([
  "image",
  "video",
  "audio",
  "startFrame",
  "endFrame",
  "video1",
  "video2",
  "video3",
  "video4",
  "audio1",
  "audio2",
  "audio3",
  "audio4",
  "audio5",
  "ref-audio",
])

// Re-exported from @nodaro/shared so the connection surfaces, run assemblers,
// preview builders, and backend all consult ONE definition. Existing importers
// of `@/lib/connection-validation` (handle-popover, handle-with-popover, tests)
// are unaffected.
export { resolveEffectiveSourceType, ENTITY_IMAGE_HANDLE_TYPES }

/**
 * The SOURCE handle ids a node can be wired FROM, for reverse (target-
 * direction) candidate enumeration. Entity nodes render an `image` passthrough
 * source handle that is intentionally NOT declared in `NODE_DEFINITIONS.outputs`
 * — their declared output is the `*Ref` identity handle, which drives execution
 * and ref resolution. We surface the `image` handle HERE so an image input's
 * popover can offer the entity wired to its plain-image output. Sourced from the
 * SAME `ENTITY_IMAGE_HANDLE_TYPES` set as `resolveEffectiveSourceType`, so the
 * two can't drift; non-entity nodes get their declared outputs verbatim.
 */
export function enumerableSourceHandles(
  nodeType: string,
  declaredOutputs: readonly string[],
): string[] {
  if (ENTITY_IMAGE_HANDLE_TYPES.has(nodeType) && !declaredOutputs.includes("image")) {
    return [...declaredOutputs, "image"]
  }
  // Aggregates render one lane pip per aggregateable type (Collect: always;
  // Group: per membership) — NODE_DEFINITIONS declares a placeholder `out`
  // that never exists on canvas. Enumerate the real lane handles so an input
  // popover can offer "Collect → out-image" (the accepts predicate + the
  // effective-type remap then pick the lane matching the input's type).
  // MEDIA LANES FIRST: `out-text` remaps to `list`, a DYNAMIC producer that
  // every media input admits, so under "first match wins" it would shadow
  // the exact-type lane (an image input offered `out-text`). Listing the
  // typed media lanes ahead of text keeps the specific lane the winner and
  // leaves `out-text` for prompt / list inputs, where it is the only match.
  if (AGGREGATE_LANE_SOURCE_TYPES.has(nodeType)) {
    const lanes = AGGREGATEABLE_TYPES.map(groupHandleId)
    const textLane = groupHandleId("text")
    return [...lanes.filter((h) => h !== textLane), textLane]
  }
  return [...declaredOutputs]
}

export interface ConnectionShape {
  readonly source?: string | null
  readonly target?: string | null
  readonly sourceHandle?: string | null
  readonly targetHandle?: string | null
}

export interface EdgeShape {
  readonly source: string
  readonly target: string
}

/**
 * Adjacency index: source-id → list of target-ids. Build once per
 * connection-validation pass (memoize on the edges array) and reuse across
 * every probe — the alternative, rescanning all edges per probe, is
 * O(N×E) and gets very slow on large flows during drag-to-connect (React
 * Flow probes isValidConnection on every cursor move).
 */
export type AdjacencyIndex = ReadonlyMap<string, readonly string[]>

export function buildAdjacency(edges: readonly EdgeShape[]): AdjacencyIndex {
  const adj = new Map<string, string[]>()
  for (const e of edges) {
    const arr = adj.get(e.source)
    if (arr) arr.push(e.target)
    else adj.set(e.source, [e.target])
  }
  return adj
}

/**
 * Why a connection is refused for what its JSON carries, in a sentence the
 * editor can show — `null` when it is not (the other refusals are shape rules
 * with no message of their own). Same rule, same shared kinds as the early
 * return in `isValidWorkflowConnection`.
 */
export function workflowConnectionProblem(
  rawConnection: ConnectionShape,
  getNodeType: (id: string) => string | undefined,
  labelOf?: (nodeType: string) => string | undefined,
  edges?: readonly TeleportEdgeLike[],
): string | null {
  const connection = throughTeleports(rawConnection, getNodeType, edges)
  const sourceType = connection.source ? getNodeType(connection.source) : undefined
  const targetType = connection.target ? getNodeType(connection.target) : undefined
  const mismatch = jsonKindMismatch(sourceType, connection.sourceHandle, targetType, connection.targetHandle)
  if (!mismatch) return null
  return jsonKindMismatchMessage(mismatch, {
    sourceLabel: sourceType ? labelOf?.(sourceType) : undefined,
    targetLabel: targetType ? labelOf?.(targetType) : undefined,
  })
}

/**
 * Pure validity check for a workflow connection. Mirrors the rules enforced
 * by `<ReactFlow isValidConnection>` in `workflow-canvas.tsx` so any code path
 * that creates edges outside of drag-to-connect (e.g., HandlePopover's
 * Connect button) can reuse the SAME rules without duplicating logic.
 *
 * Pass `getNodeType(id)` so the helper stays decoupled from React Flow's
 * `getNode` API — call sites either reach into the store or the React Flow
 * instance and project to just the type string.
 *
 * Pass `graph` (a precomputed `AdjacencyIndex`) to enable acyclic-DAG
 * enforcement (rejects self-loops and connections whose target already has
 * a downstream path to the source). Optional so call sites without the
 * edge list still get type-validation; every UI surface should pass it.
 *
 * Pass `edges` (the store's FULL list, teleporter edges included) so a
 * Teleport Receive is judged by what its Send carries rather than refused by
 * every typed input. Every UI surface over existing nodes should pass it.
 */
/** The UGC rules for an output going outside the UGC inputs (ugc-plan-inputs.ts), judged on the source's effective type. */
function ugcOutsideRulesRefuse(effectiveSourceType: string, sourceHandle: string | null | undefined, targetType: string, targetHandle: string): boolean {
  return (
    ugcPlanInputVerdict(targetType, targetHandle, effectiveSourceType, sourceHandle) === false ||
    ugcPrivateOutputVerdict(effectiveSourceType, sourceHandle, targetType, targetHandle) === false
  )
}

/**
 * Every UGC rule a drop applies, for a pip's drag glow, which sees the pip a
 * drag started from but judges candidates by node type: a UGC wire reads one
 * output of one node, a private UGC output goes only to a UGC input, the public
 * input made for it or a sink, and a public plan input takes only the UGC
 * output made for it. `true` where no UGC rule has a say.
 */
export function ugcWireAllowed(rawSourceType: string, sourceHandle: string | null | undefined, targetType: string, targetHandle: string): boolean {
  const effective = resolveEffectiveSourceType(rawSourceType, sourceHandle)
  if (ugcOutsideRulesRefuse(effective, sourceHandle, targetType, targetHandle)) return false
  // A UGC input judges the source node itself and its pip (ugc-handles.ts).
  return UGC_NODE_TYPES.has(targetType) ? isValidUgcConnection(targetType, targetHandle, rawSourceType, sourceHandle) : true
}

/**
 * The plain sources a data pip is judged against: one text (Combine Text — one
 * string, not a list) and one JSON (an Edit Plan's edit). An input either of
 * them reaches takes data.
 */
const DATA_SOURCE_STAND_INS: ReadonlyArray<readonly [type: string, pip: string]> = [["combine-text", "text"], ["edit-plan", "edl"]]

/**
 * Whether a wire from a use-case node's data pip — its plan (`json`), its
 * text — is refused because the input takes only media. The node is a media
 * producer (video, or video-or-audio) for its episode only, and the input rules
 * read the node's type, so without this its plan reached Trim Audio's `in` or
 * Generate Image's `references`. A data pip connects where a plain text or
 * JSON source would (`DATA_SOURCE_STAND_INS`); its episode, and every other
 * node, are judged as before. Read by the drop validator and the drag glow
 * alike, like `jsonKindMismatch`.
 */
export function usecaseDataPipRefused(
  sourceType: string | null | undefined,
  sourceHandle: string | null | undefined,
  targetType: string | null | undefined,
  targetHandle: string | null | undefined,
): boolean {
  if (!isUseCaseNodeType(sourceType) || usecaseHandsOnEpisode(sourceType, sourceHandle)) return false
  // Only a node the input rules take as a media producer gets the leniency to take away.
  const mediaProducer = [VIDEO_PRODUCER_TYPES, AUDIO_PRODUCER_TYPES, IMAGE_PRODUCER_TYPES, DYNAMIC_PRODUCER_TYPES].some((set) => set.has(sourceType))
  if (!mediaProducer) return false
  return !DATA_SOURCE_STAND_INS.some(([type, pip]) =>
    connectionTypesAccepted(
      { source: "data-source", sourceHandle: pip, target: "data-target", targetHandle: targetHandle ?? null },
      (id) => (id === "data-source" ? type : id === "data-target" ? targetType ?? undefined : undefined),
    ))
}

export function isValidWorkflowConnection(
  connection: ConnectionShape,
  getNodeType: (id: string) => string | undefined,
  graph?: AdjacencyIndex,
  edges?: readonly TeleportEdgeLike[],
): boolean {
  // Reject self-loops outright (cycle of length 1). Also covers the case
  // where the user drags an output handle back to a different input on the
  // same node — the workflow engine is a DAG and cannot execute a node
  // before itself. Self-loops and cycles are judged on the wire as drawn
  // (a Teleport Receive's own id), before any teleport resolution.
  if (connection.source && connection.target && connection.source === connection.target) {
    return false
  }
  // Reject any connection that would close a directed cycle. Starting from
  // the prospective target, DFS downstream along existing edges — if we
  // reach the prospective source, adding source→target closes a cycle.
  if (graph && connection.source && connection.target) {
    if (wouldCreateCycle(graph, connection.source, connection.target)) {
      return false
    }
  }
  // An input withheld with the node it exists for (Camera Switch's Speaker map
  // while Speaker Map is hidden from the viewer) takes no new wire; a saved
  // one still runs (target-handle-availability.ts).
  if (connection.target && isTargetHandleWithheld(getNodeType(connection.target), connection.targetHandle)) {
    return false
  }
  // What the wire carries is judged at its origin: a Teleport Receive passes
  // on whatever entered its Send (@nodaro/render-rules teleport-bypass.ts).
  return connectionTypesAccepted(throughTeleports(connection, getNodeType, edges), getNodeType)
}

/**
 * A connection whose source is a teleport, re-pointed at the node and pip
 * feeding the pair — the source every type rule should see. Unchanged when the
 * source is not a teleport, no `edges` were passed, or the pair is not fed yet.
 */
function throughTeleports(
  connection: ConnectionShape,
  getNodeType: (id: string) => string | undefined,
  edges: readonly TeleportEdgeLike[] | undefined,
): ConnectionShape {
  if (!edges || !connection.source) return connection
  const origin = resolveTeleportOrigin(connection.source, getNodeType, edges)
  return origin ? { ...connection, source: origin.nodeId, sourceHandle: origin.sourceHandle } : connection
}

/** The type rules of `isValidWorkflowConnection`, on a source already resolved through teleports. */
function connectionTypesAccepted(
  connection: ConnectionShape,
  getNodeType: (id: string) => string | undefined,
): boolean {
  // Helper to resolve a connection endpoint to its node type. Uses the
  // ternary form (not `?? ""`) so we don't do a Map lookup with an empty-
  // string key — both spellings yield the same answer today, but the
  // ternary makes the intent explicit and matches the pattern used below.
  const typeOf = (id: string | null | undefined): string | undefined =>
    id ? getNodeType(id) : undefined

  // An EDL-shaped JSON output (Edit Plan, Camera Switch, an EDL-emitting
  // render) is not a Transcript: refused at connect time, whatever the target
  // node (decided 2026-10-07). Read from the shared output kinds, not a name list.
  if (jsonKindMismatch(typeOf(connection.source), connection.sourceHandle, typeOf(connection.target), connection.targetHandle)) {
    return false
  }

  // A use-case node's plan or text is not its episode: it never feeds an input
  // that takes only media (usecaseDataPipRefused).
  if (usecaseDataPipRefused(typeOf(connection.source), connection.sourceHandle, typeOf(connection.target), connection.targetHandle)) {
    return false
  }

  // Composition output may ONLY target render-video, or the `scene` input of a
  // node that consumes an existing revision — Edit 3D Scene (which derives a
  // new revision from it) and 3D Render Pro (which exports it, or revises it
  // first). A 3D scene plan is the one composer plan another AUTHORING node
  // consumes.
  // (workflow-canvas.tsx::isValidConnection delegates here, so this is the
  // single rule.)
  if (connection.sourceHandle === "composition") {
    const compositionTarget = typeOf(connection.target)
    if (compositionTarget === "render-video") return true
    return (
      (compositionTarget === "edit-3d-scene" || compositionTarget === "pro-3d-render") &&
      connection.targetHandle === "scene" &&
      SCENE3D_NODE_TYPES.has(typeOf(connection.source) ?? "")
    )
  }

  // motion-graphics `lottie` source (the authored Lottie JSON URL, lottie
  // engine only) may ONLY feed a lottie-overlay `lottie` target — that is the
  // single consumer of authored-animation assets. Symmetric to the
  // `composition` rule above; keeps the source pip from lighting up arbitrary
  // targets during a drag.
  if (connection.sourceHandle === "lottie") {
    return typeOf(connection.target) === "lottie-overlay" && connection.targetHandle === "lottie"
  }

  // describe-to-picker `picker-json` source (catalog-valid picker JSON from a
  // vision-LLM image analysis) may ONLY feed an analyzable picker's
  // `picker-json` target — the consumers that apply the JSON to their fields.
  // Set-driven via `isAnalyzablePicker` (@nodaro/shared) so registering a new
  // analyzable picker auto-extends this rule. Symmetric to the `composition` /
  // `lottie` source rules above; keeps the source pip from lighting up
  // arbitrary targets during a drag.
  if (connection.sourceHandle === "picker-json") {
    return isAnalyzablePicker(typeOf(connection.target) ?? "") && connection.targetHandle === "picker-json"
  }

  // JSON output cannot feed media-only inputs — except a Social Search's
  // posts into Video Analysis's video, which reads each post's page link.
  if (connection.sourceHandle === "json") {
    const th = connection.targetHandle ?? ""
    const postsIntoAnalysis = typeOf(connection.source) === "social-search" && typeOf(connection.target) === "video-analysis" && th === "video"
    if (MEDIA_ONLY_HANDLES.has(th) && !postsIntoAnalysis) return false
  }

  // Generate Image v2.1 — enforce typed-handle compatibility.
  const targetType = typeOf(connection.target)

  // PR #3369 + Phase 1 (entity-studios-parity §3): every entity node
  // (character / location / object / creature) exposes a plain `image` source
  // handle alongside its identity `*Ref` handle, behaving as a plain image
  // PRODUCER there (valid into image inputs: generate-image `references`,
  // image-to-image, lip-sync image, etc.) and NOT as an identity ref.
  // `resolveEffectiveSourceType` is the single source of truth for that remap;
  // the drag-glow + source-direction popover call it too, so the visual
  // "possible connections" can't drift from this drop rule. For every other
  // source it returns the raw type, so existing connections are unaffected.
  const rawSourceType = typeOf(connection.source)
  // Despite the historical name, this is the EFFECTIVE source type for ANY
  // per-handle remap — entity `image` pips AND aggregate (group / collect)
  // lane pips (`out-image` → upload-image, `out-video` → upload-video, …).
  // Every media / text / data gate below consults it so a Collect lane
  // reaches typed inputs exactly like the equivalent upload node. Identity /
  // picker gates deliberately keep the RAW type: an entity is an identity
  // there regardless of which pip the wire leaves.
  const imageSourceType = resolveEffectiveSourceType(rawSourceType, connection.sourceHandle)

  // Where UGC outputs may go outside the UGC inputs (ugc-plan-inputs.ts): a
  // public input made for one UGC output takes, from a UGC node, only that
  // output, and a private UGC output (the nodes' own data) goes only to a UGC
  // input, the public input made for it, or a sink. Both only ever narrow; the
  // input's own rule follows.
  if (ugcOutsideRulesRefuse(imageSourceType, connection.sourceHandle, targetType ?? "", connection.targetHandle ?? "")) {
    return false
  }

  // A 3D model goes only to an input declared to take one (decided
  // 2026-12-27): a model file is not a picture, a video or a sound, so no
  // other input, typed or generic, reads it. Asked of the source node's type
  // (a 3D model is its node's only produced kind), ahead of every rule below,
  // the ones ending in "anything connects" included.
  if (MODEL3D_PRODUCER_TYPES.has(imageSourceType ?? "")) {
    return unitConnectionVerdict(targetType, connection.targetHandle, imageSourceType) === true
  }

  // A node unit's inputs are judged by what its manifest declares they accept
  // (unit.json handles.inputs[].accepts — unit-connections.ts): the validator is
  // the legacy rules below ∪ the units'. A unit is never a legacy type, so no
  // per-type rule below would have answered for it; the rules above, which
  // every node shares, still apply to a unit.
  const unitVerdict = unitConnectionVerdict(targetType, connection.targetHandle, imageSourceType)
  if (unitVerdict !== undefined) return unitVerdict

  if (targetType === "generate-image" && connection.targetHandle) {
    return isValidGenerateImageConnection(
      connection.targetHandle,
      imageSourceType,
      isVisualPickerType,
    )
  }

  // Camera Motion — startState/endState only accept hint-producer nodes
  // (their wires carry prompt fragments, not image frames; see
  // packages/shared/src/parameter-prompt-hint.ts:195-307). Other handles
  // (legacy/external) are not validated here.
  if (targetType === "camera-motion" && connection.targetHandle) {
    if (connection.targetHandle !== "startState" && connection.targetHandle !== "endState") {
      return true
    }
    // `?? ""` so unknown / undefined source types route to the predicate's
    // negative branch instead of falling through to default `return true`.
    return ACCEPTS_PARAMETER_PICKER(typeOf(connection.source) ?? "")
  }

  // Transition — same semantics as camera-motion. startState/endState wires
  // carry prompt hints, not image frames; see
  // packages/shared/src/parameter-prompt-hint.ts:150-176.
  if (targetType === "transition" && connection.targetHandle) {
    if (connection.targetHandle !== "startState" && connection.targetHandle !== "endState") {
      return true
    }
    return ACCEPTS_PARAMETER_PICKER(typeOf(connection.source) ?? "")
  }

  // Character-fx — `target` accepts ONLY identity refs (character/face/
  // object/location). The shared hint-builder reads `characterName` etc.
  // from the source; see packages/shared/src/parameter-prompt-hint.ts:178-202.
  if (targetType === "character-fx" && connection.targetHandle) {
    if (connection.targetHandle !== "target") return true
    return ACCEPTS_CHARACTER_REF(typeOf(connection.source) ?? "")
  }

  // Character-motion — `target` and `partner` accept ONLY identity refs; its
  // other handles fall through (mirrors the character-fx rule above).
  if (targetType === "character-motion" && connection.targetHandle) {
    if (connection.targetHandle !== "target" && connection.targetHandle !== "partner") return true
    return ACCEPTS_CHARACTER_REF(typeOf(connection.source) ?? "")
  }

  // Any analyzable picker's `picker-json` target accepts ONLY the
  // describe-to-picker producer (catalog-valid picker JSON). Set-driven via
  // `isAnalyzablePicker` (@nodaro/shared). Scoped to the `picker-json` handle
  // ONLY — the pickers' other handles (e.g. the default `in`) deliberately
  // fall through to their own rules / the default-allow below. (Person has
  // only a `picker-json` input, so there is nothing to fall through for it.)
  // Mirrors the source-side `picker-json` rule above so the canvas validator
  // and the target pip's accepts predicate agree.
  if (isAnalyzablePicker(targetType ?? "") && connection.targetHandle === "picker-json") {
    return ACCEPTS_PICKER_JSON(typeOf(connection.source) ?? "")
  }

  // 3D Scene (generate / edit) — `references` accepts image + video producers;
  // `scene` accepts only another 3D-scene node's plan. The `scene` wire also
  // has to satisfy the `composition` source rule above, so both ends agree.
  if (SCENE3D_NODE_TYPES.has(targetType ?? "") && connection.targetHandle) {
    return isValidScene3DConnection(connection.targetHandle, imageSourceType ?? "")
  }

  // Reference Sheet — `in` accepts ONLY composable entity refs (character /
  // object / location; NOT face). The executor resolves the upstream entity's
  // (kind, DB id) and composes a sheet from its existing panels.
  if (targetType === "reference-sheet" && connection.targetHandle) {
    if (connection.targetHandle !== "in") return true
    return ACCEPTS_ENTITY_REF(typeOf(connection.source) ?? "")
  }

  // Generate Video — enforce typed-handle compatibility.
  if (targetType === "generate-video" && connection.targetHandle) {
    if (imageSourceType) {
      return isValidGenerateVideoConnection(
        connection.targetHandle,
        imageSourceType,
        isVisualPickerType,
      )
    }
  }

  // Generate Video Pro — trimmed sibling of Generate Video (prompt/startFrame/
  // imageReferences only). Uses imageSourceType (not raw typeOf) like
  // generate-video above, since startFrame/imageReferences need the entity
  // "image" source-handle remap that AUDIO_TEXT_VALIDATORS doesn't apply.
  if (targetType === "generate-video-pro" && connection.targetHandle) {
    if (imageSourceType) {
      return isValidGenerateVideoProConnection(
        connection.targetHandle,
        imageSourceType,
        isVisualPickerType,
      )
    }
  }

  // Edit Video Pro — span-replace sibling of Generate Video Pro. Uses
  // imageSourceType for the same reason as generate-video-pro above (its
  // imageReferences handle needs the entity "image" source-handle remap);
  // the `video` handle also routes through it harmlessly — the remap only
  // ever substitutes entity types to "upload-image", never a video producer,
  // so VIDEO_PRODUCER_TYPES membership is unaffected either way.
  if (targetType === "edit-video-pro" && connection.targetHandle) {
    if (imageSourceType) {
      return isValidEditVideoProConnection(
        connection.targetHandle,
        imageSourceType,
        isVisualPickerType,
      )
    }
  }

  // Video Retake — enforce typed-handle compatibility.
  if (targetType === "video-retake" && connection.targetHandle) {
    const handleId = connection.targetHandle as VideoRetakeHandleId | null
    if (!handleId) return false
    const sourceType = imageSourceType
    return isValidVideoRetakeConnection(handleId, sourceType, isVisualPickerType)
  }

  // Video SFX — enforce typed-handle compatibility. Mirrors generate-video
  // wiring but uses the narrower predicate from video-sfx-handles.ts:
  // prompt/negative accept text producers OR pickers; video accepts video
  // producers; unknown handles return false.
  if (targetType === "video-sfx" && connection.targetHandle) {
    const sourceType = imageSourceType
    return isValidVideoSfxConnection(
      connection.targetHandle,
      sourceType ?? "",
      isVisualPickerType,
    )
  }

  // Image-producer nodes (edit-image, modify-image, image-to-image,
  // generate-mask, upscale-image, remove-background, face-swap,
  // image-to-text) — each owns its target-handle predicate, dispatched
  // here so connection-validation and HandlePopover share one rule set.
  if (connection.targetHandle) {
    const validator = IMAGE_PRODUCER_VALIDATORS[targetType ?? ""]
    if (validator) {
      return validator(
        connection.targetHandle,
        imageSourceType,
        isVisualPickerType,
      )
    }
  }

  // Video-producer nodes (video-to-video, video-upscale, extend-video,
  // lip-sync, speech-to-video, motion-transfer) — Phase 21.
  if (connection.targetHandle) {
    const validator = VIDEO_PRODUCER_VALIDATORS[targetType ?? ""]
    if (validator) {
      return validator(
        connection.targetHandle,
        imageSourceType,
        isVisualPickerType,
      )
    }
  }

  // Identity nodes (character, face, object, creature, location) — Phase 23.
  // Each has a `in` text-prompt input; object + creature add a `type` picker
  // target and location adds a `cinematography` picker target.
  if (connection.targetHandle) {
    const validator = IDENTITY_VALIDATORS[targetType ?? ""]
    if (validator) {
      return validator(
        connection.targetHandle,
        typeOf(connection.source) ?? "",
        isVisualPickerType,
      )
    }
  }

  // FFmpeg / pure-processing nodes (trim-video, combine-videos,
  // merge-video-audio, extract-frame, loop-video, resize-video,
  // add-captions, trim-audio, adjust-volume, combine-audio, mix-audio).
  // Shared validator in `ffmpeg-handles.ts` — all 11 nodes route through
  // a single switch so the type rules stay co-located. `?? ""` so unknown
  // / undefined source types route to the predicate's negative branch
  // instead of falling through to default `return true`.
  if (targetType && FFMPEG_NODE_TYPES.has(targetType) && connection.targetHandle) {
    return isValidFfmpegConnection(
      targetType,
      connection.targetHandle,
      imageSourceType,
    )
  }

  // Assemble Narrated Video — two DISTINCT typed handles (video clips list,
  // voice audio list), unlike the ffmpeg family above which shares one `in`
  // handle per node. Mirrors the accepts predicates registered in
  // target-handle-registry.ts so drag-to-connect, the Connect button, and
  // the source-direction popover all agree.
  if (targetType === "assemble-narrated-video" && connection.targetHandle) {
    const sourceType = imageSourceType
    if (connection.targetHandle === "video") return ACCEPTS_VIDEO(sourceType)
    if (connection.targetHandle === "audio") return ACCEPTS_AUDIO(sourceType)
    return false
  }

  // Replace Audio — a video on `in`, the new music (an audio, or a video's
  // sound) on `music`: the same rows as its pips and the source-direction
  // popover (replace-audio-handles.ts).
  if (targetType === "replace-audio" && connection.targetHandle) {
    return isValidReplaceAudioConnection(connection.targetHandle, imageSourceType)
  }

  // ─── Data root-category nodes ─────────────────────────────────────────
  // Each predicate covers one node's full set of typed input handles. The
  // loop-node case uses a coarse gate (any-column-type producer) because
  // the per-column accepts depend on the column's type stored in node
  // data — unreachable from `getNodeType`. Per-column refinement happens
  // in `loop-node.tsx`'s per-pip `accepts` predicate (which drives the
  // drag-glow visual and popover candidate filtering).
  if (targetType === "list" && connection.targetHandle) {
    // "list" SceneNodeType renders via LoopNode (nodes/index.ts:166), which
    // uses per-column target handles (`col_xxx_in`) — not the bare `"in"`
    // that isValidListNodeConnection's switch checks. Without the coarse
    // gate, every column-handle drop falls through to `return false` and
    // any text-prompt → list connection gets rejected at drag time.
    if (connection.targetHandle === "in") {
      return isValidListNodeConnection(
        connection.targetHandle,
        imageSourceType,
        isVisualPickerType,
      )
    }
    return isValidLoopCoarse(imageSourceType, isVisualPickerType)
  }
  if (isScrapeNodeType(targetType) && connection.targetHandle) {
    return isValidWebScrapeConnection(
      connection.targetHandle,
      imageSourceType,
    )
  }
  // Video Analysis — single `video` target: a video file, a post's link from
  // a text output, or a Social Search's posts. The same predicate as the node
  // pip and the handle popover, so drag-to-connect and the source-direction
  // popover agree; a Social Search connects by its posts (`json`), never its
  // digest.
  if (targetType === "video-analysis" && connection.targetHandle === "video") {
    if (imageSourceType === "social-search") return connection.sourceHandle === SOCIAL_SEARCH_POSTS_HANDLE
    return ACCEPTS_VIDEO_OR_POST_LINK(imageSourceType)
  }
  // Content Recipe (`in` material, `link` source post) and Content Ideas
  // (`recipes`, `field-brand`) — the same predicates as the node pips and the
  // source-direction popovers (content-handles.ts), so the three agree.
  if ((targetType === "content-recipe" || targetType === "content-ideas") && connection.targetHandle) {
    return isValidContentConnection(targetType, connection.targetHandle, imageSourceType)
  }
  // The UGC video nodes — the same rows as their pips and the source-direction
  // popovers (ugc-handles.ts). Judged on the RAW source node and its pip: a UGC
  // wire input reads one output of one node (a UGC text pip passes for a plain
  // text everywhere else, never here), and a media or text input reads what the
  // pip emits.
  if (UGC_NODE_TYPES.has(targetType ?? "") && connection.targetHandle) {
    return isValidUgcConnection(targetType!, connection.targetHandle, rawSourceType ?? "", connection.sourceHandle)
  }
  // AI Audit — `video` takes the clip (same predicate as video-analysis);
  // `analysis` takes a finished analysis to re-verify (leave it unwired and the
  // node runs its own fast analysis first, at the pricier auto family).
  if (targetType === "video-audit" && connection.targetHandle) {
    const auditSourceType = imageSourceType
    if (connection.targetHandle === "video") return ACCEPTS_VIDEO(auditSourceType)
    if (connection.targetHandle === "analysis") return ACCEPTS_ANALYSIS(auditSourceType)
    return false
  }
  // audio-sync — its one `sources` target takes 2–6 recordings, audio OR video
  // (the worker reads each one's audio proxy). Same predicate as the handle
  // popover (TARGET_HANDLE_ACCEPTS), so drag-to-connect and the source-direction
  // popover agree. Like apply-edl's `sources`, it is NOT an ffmpeg-family `in`
  // handle, so it lives here rather than in isValidFfmpegConnection.
  if (targetType === "audio-sync" && connection.targetHandle) {
    return connection.targetHandle === "sources" && ACCEPTS_MEDIA(imageSourceType)
  }
  // apply-edl — `edl` (required) and `transcript` (optional) take json/data
  // producers; `sources` takes optional media-URL overrides (video or audio).
  // camera-switch — `edl`, `transcript` and `speakerMap` all take json/data producers.
  // speaker-view — the same two json lanes, `edl` and `transcript`, and
  // `tracks` (P3.9): Speaker Frames' face tracks only.
  // `video` (decided 2026-10-11) takes a bare video INSTEAD of an edit.
  if (targetType === "speaker-view" && connection.targetHandle) {
    if (connection.targetHandle === "tracks") return ACCEPTS_SPEAKER_TRACKS(imageSourceType)
    if (connection.targetHandle === "video") return ACCEPTS_VIDEO(imageSourceType)
    return (connection.targetHandle === "edl" || connection.targetHandle === "transcript") && ACCEPTS_JSON(imageSourceType)
  }
  // speaker-frames — `edl` and `transcript` take json/data producers, `video` a
  // bare video (P3-5 (c)).
  if (targetType === "speaker-frames" && connection.targetHandle) {
    if (connection.targetHandle === "edl" || connection.targetHandle === "transcript") return ACCEPTS_JSON(imageSourceType)
    if (connection.targetHandle === "video") return ACCEPTS_VIDEO(imageSourceType)
    return false
  }
  if (targetType === "camera-switch" && connection.targetHandle) {
    return (connection.targetHandle === "edl" || connection.targetHandle === "transcript" || connection.targetHandle === "speakerMap") && ACCEPTS_JSON(imageSourceType)
  }
  if (targetType === "apply-edl" && connection.targetHandle) {
    if (connection.targetHandle === "edl" || connection.targetHandle === "transcript") return ACCEPTS_JSON(imageSourceType)
    if (connection.targetHandle === "sources") return ACCEPTS_MEDIA(imageSourceType)
    return false
  }
  // edit-plan — the json inputs (transcript, silence ranges, audio-sync
  // offsets) take a data producer; `sources` takes the recordings.
  if (targetType === "edit-plan" && connection.targetHandle) {
    if (connection.targetHandle === "transcript" || connection.targetHandle === "silence" || connection.targetHandle === "offsets") return ACCEPTS_JSON(imageSourceType)
    if (connection.targetHandle === "sources") return ACCEPTS_MEDIA(imageSourceType)
    return false
  }

  if (targetType === "extract-field" && connection.targetHandle) {
    return isValidExtractFieldConnection(
      connection.targetHandle,
      imageSourceType,
    )
  }
  if (targetType === "filter-list" && connection.targetHandle) {
    return isValidFilterListConnection(
      connection.targetHandle,
      imageSourceType,
      isVisualPickerType,
    )
  }
  if (targetType === "deduplicate" && connection.targetHandle) {
    return isValidDeduplicateConnection(
      connection.targetHandle,
      imageSourceType,
    )
  }
  if (targetType === "merge-lists" && connection.targetHandle) {
    return isValidMergeListsConnection(
      connection.targetHandle,
      imageSourceType,
    )
  }
  if (targetType === "sort-list" && connection.targetHandle) {
    return isValidSortListConnection(
      connection.targetHandle,
      imageSourceType,
    )
  }
  if (targetType === "selector" && connection.targetHandle) {
    return isValidSelectorConnection(
      connection.targetHandle,
      imageSourceType,
      isVisualPickerType,
    )
  }

  // Lottie Overlay — `lottie` target accepts the authored-animation producers
  // (motion-graphics lottie engine + upload nodes that pass a URL); `video`
  // accepts video producers. Keeps the canvas validator and the source-pip
  // glow in agreement with the source-handle rule above (motion-graphics
  // `lottie` → lottie-overlay `lottie`). Other handles are not validated here.
  if (targetType === "lottie-overlay" && connection.targetHandle === "lottie") {
    return ACCEPTS_LOTTIE_ASSET(imageSourceType)
  }

  // Audio & Speech, Suno Music, Script & Text, and Processing (Audio + Text)
  // — 31 nodes covered by audio-text-handles.ts predicates. The dispatch
  // table keeps this list flat: adding a new node here means one tuple
  // entry instead of another `if (targetType === "...") { ... }` branch.
  // Predicates own their per-handle switch.
  //
  // NOTE: the 5 ffmpeg-overlapping nodes (merge-video-audio, trim-audio,
  // mix-audio, combine-audio, adjust-volume) are NOT in this table — they
  // already route through `isValidFfmpegConnection` above (shipped in #2809).
  if (connection.targetHandle) {
    const validator = AUDIO_TEXT_VALIDATORS[targetType ?? ""]
    if (validator) {
      const sourceType = imageSourceType
      return validator(connection.targetHandle, sourceType, isVisualPickerType)
    }
  }

  return true
}

type AudioTextValidator = (
  targetHandleId: string,
  sourceType: string,
  isVisualPicker: (t: string) => boolean,
) => boolean

const IMAGE_PRODUCER_VALIDATORS: Record<string, AudioTextValidator> = {
  "edit-image":        isValidEditImageConnection,
  "modify-image":      isValidModifyImageConnection,
  "image-to-image":    isValidImageToImageConnection,
  "generate-mask":     (h, s) => isValidGenerateMaskConnection(h, s),
  "paint-mask":        (h, s) => isValidPaintMaskConnection(h, s),
  "image-collage":     (h, s) => isValidImageCollageConnection(h, s),
  "image-overlay":     (h, s) => isValidImageOverlayConnection(h, s),
  "video-overlay":     (h, s) => isValidVideoOverlayConnection(h, s),
  "upscale-image":     (h, s) => isValidUpscaleImageConnection(h, s),
  "remove-background": (h, s) => isValidRemoveBackgroundConnection(h, s),
  "face-swap":         (h, s) => isValidFaceSwapConnection(h, s),
  "image-to-text":     (h, s) => isValidImageToTextConnection(h, s),
  // describe-to-picker has a single `image` target input; reuse the
  // image-to-text predicate (image OR video producers accepted, the
  // producer only consumes the image handle).
  "describe-to-picker": (h, s) => isValidImageToTextConnection(h, s),
}

const VIDEO_PRODUCER_VALIDATORS: Record<string, AudioTextValidator> = {
  "video-to-video":   isValidVideoToVideoConnection,
  "video-upscale":    (h, s) => isValidVideoUpscaleConnection(h, s),
  "video-depth":      (h, s) => isValidVideoDepthConnection(h, s),
  "extend-video":     isValidExtendVideoConnection,
  "lip-sync":         (h, s) => isValidLipSyncConnection(h, s),
  "still-to-video":   (h, s) => isValidStillToVideoConnection(h, s),
  "slideshow":        (h, s) => isValidSlideshowConnection(h, s),
  "speech-to-video":  isValidSpeechToVideoConnection,
  "motion-transfer":  (h, s) => isValidMotionTransferConnection(h, s),
  "ai-avatar":        isValidAiAvatarConnection,
  "cinematic-avatar": isValidCinematicAvatarConnection,
  "switchx":          isValidSwitchXConnection,
  "video-mask":       isValidVideoMaskConnection,
  "mask-composite":   (h, s) => isValidMaskCompositeConnection(h, s),
}

const IDENTITY_VALIDATORS: Record<string, AudioTextValidator> = {
  "character": isValidCharacterConnection,
  "face":      isValidFaceConnection,
  "object":    isValidObjectConnection,
  "creature":  isValidCreatureConnection,
  "location":  isValidLocationConnection,
}

const AUDIO_TEXT_VALIDATORS: Record<string, AudioTextValidator> = {
  // Batch 1: AI > Audio & Speech
  "text-to-speech":    isValidTextToSpeechConnection,
  "text-to-audio":     isValidTextToAudioConnection,
  "generate-music":    isValidGenerateMusicConnection,
  // Predicates that don't take isVisualPicker get a thin adapter so the
  // dispatch table is homogeneous (Record<string, AudioTextValidator>).
  "audio-isolation":   (h, s) => isValidAudioIsolationConnection(h, s),
  "audio-separation":  (h, s) => isValidAudioSeparationConnection(h, s),
  "text-to-dialogue":  isValidTextToDialogueConnection,
  "voice-changer":     (h, s) => isValidVoiceChangerConnection(h, s),
  "voice-changer-pro":      (h, s) => isValidVoiceChangerConnection(h, s),
  "dubbing":           (h, s) => isValidDubbingConnection(h, s),
  "voice-remix":       (h, s) => isValidVoiceRemixConnection(h, s),
  "voice-design":      isValidVoiceDesignConnection,
  "forced-alignment":  (h, s) => isValidForcedAlignmentConnection(h, s),
  // Batch 2: AI > Suno Music
  "suno-generate":         isValidSunoGenerateConnection,
  "suno-cover":            isValidSunoCoverConnection,
  "suno-extend":           isValidSunoExtendConnection,
  "suno-lyrics":           isValidSunoLyricsConnection,
  "suno-separate":         (h, s) => isValidSunoSeparateConnection(h, s),
  "suno-music-video":      (h, s) => isValidSunoMusicVideoConnection(h, s),
  "suno-mashup":           (h, s) => isValidSunoMashupConnection(h, s),
  "suno-replace-section":  isValidSunoReplaceSectionConnection,
  "suno-style-boost":      isValidSunoStyleBoostConnection,
  "suno-add-instrumental": (h, s) => isValidSunoAddInstrumentalConnection(h, s),
  "suno-add-vocals":       isValidSunoAddVocalsConnection,
  "suno-convert-wav":      (h, s) => isValidSunoConvertWavConnection(h, s),
  "suno-upload-extend":    isValidSunoUploadExtendConnection,
  // Batch 3: AI > Script & Text
  "generate-script": isValidGenerateScriptConnection,
  "llm-chat":        isValidLlmChatConnection,
  "transcribe":      (h, s) => isValidTranscribeConnection(h, s),
  // Batch 4: Processing > Audio + Text (only non-ffmpeg-overlapping ones)
  "split-media":     (h, s) => isValidSplitMediaConnection(h, s),
  "combine-text":    isValidCombineTextConnection,
  "split-text":      (h, s) => isValidSplitTextConnection(h, s),
  "preview":         (h) => isValidPreviewConnection(h),
}

/**
 * DFS downstream from `newTarget` along the adjacency index. Returns true
 * iff we can reach `newSource` — meaning a path `newTarget → … → newSource`
 * already exists, and adding `newSource → newTarget` would close a cycle.
 *
 * DFS over BFS: `stack.pop()` is O(1) where `Array.prototype.shift()` is
 * O(n) on a growing queue — a big deal on dense flows. Reachability is
 * direction-agnostic, so DFS is equally correct here.
 *
 * Uses a visited set so dense graphs don't re-explore subtrees. Early-exits
 * the moment `newSource` is hit (typical case: small bounce on a sink).
 */
function wouldCreateCycle(
  adj: AdjacencyIndex,
  newSource: string,
  newTarget: string,
): boolean {
  const visited = new Set<string>()
  const stack: string[] = [newTarget]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === newSource) return true
    if (visited.has(current)) continue
    visited.add(current)
    const outs = adj.get(current)
    if (outs) {
      for (const t of outs) {
        if (!visited.has(t)) stack.push(t)
      }
    }
  }
  return false
}

/**
 * Returns the set of nodes reachable downstream from `root` (inclusive).
 * Run ONCE per consumer in callers that probe many candidate sources —
 * any candidate whose id is in this set would create a cycle if used as
 * the source of an edge into `root`, so candidate filtering collapses
 * from O(N × cycle-BFS) to O(1) membership tests after a single O(V+E)
 * traversal.
 */
export function collectDescendants(
  adj: AdjacencyIndex,
  root: string,
): ReadonlySet<string> {
  const visited = new Set<string>()
  const stack: string[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (visited.has(current)) continue
    visited.add(current)
    const outs = adj.get(current)
    if (outs) {
      for (const t of outs) {
        if (!visited.has(t)) stack.push(t)
      }
    }
  }
  return visited
}

/**
 * Reverse adjacency: target-id → list of source-ids. Together with
 * `collectDescendants` this gives ancestor traversal — pass the reverse
 * adjacency as the `adj` arg and the function walks UPSTREAM.
 *
 * Same one-pass build complexity as `buildAdjacency` (O(E)), so building
 * both forward + reverse off a single edges array is still O(E) total.
 */
export function buildReverseAdjacency(edges: readonly EdgeShape[]): AdjacencyIndex {
  const adj = new Map<string, string[]>()
  for (const e of edges) {
    const arr = adj.get(e.target)
    if (arr) arr.push(e.source)
    else adj.set(e.target, [e.source])
  }
  return adj
}

/**
 * Single-entry memo of `collectDescendants(buildReverseAdjacency(edges), fromNodeId)`
 * — the set of nodes that can reach `fromNodeId` upstream, i.e. the
 * ancestors of `fromNodeId` (inclusive of itself).
 *
 * Why a module-level cache: during a drag-to-connect, every visible
 * HandleWithPopover re-derives `isValidCandidate` and needs to ask
 * "would my node create a cycle if I accept this drag?" The answer
 * depends only on (edges ref, drag-source nodeId) — both stable for the
 * duration of one drag. Without the cache, each handle (often dozens
 * per visible viewport) would rebuild the same reverse adjacency + run
 * the same DFS, O(V+E) per handle. With the cache, exactly one of them
 * pays that cost; the rest hit the cache.
 *
 * Cache invalidates on any change to `edges` reference or `fromNodeId`,
 * which matches every drag start/end and every edge mutation.
 */
let cachedAncestorsEdges: readonly EdgeShape[] | null = null
let cachedAncestorsFromId: string | null = null
let cachedAncestorsResult: ReadonlySet<string> | null = null

export function getDragAncestorSet(
  edges: readonly EdgeShape[],
  fromNodeId: string,
): ReadonlySet<string> {
  if (
    edges === cachedAncestorsEdges &&
    fromNodeId === cachedAncestorsFromId &&
    cachedAncestorsResult !== null
  ) {
    return cachedAncestorsResult
  }
  const result = collectDescendants(buildReverseAdjacency(edges), fromNodeId)
  cachedAncestorsEdges = edges
  cachedAncestorsFromId = fromNodeId
  cachedAncestorsResult = result
  return result
}

export interface TargetCandidate {
  readonly nodeId: string
  readonly nodeType: string
  readonly sourceHandle: string
}

export interface CollectTargetCandidatesParams {
  readonly nodes: ReadonlyArray<{ readonly id: string; readonly type?: string }>
  readonly edges: readonly EdgeShape[]
  /** The consumer (input) node whose handle the popover was opened on. */
  readonly consumerId: string
  readonly consumerHandleId: string
  /** Source-node ids already wired to (consumerId, consumerHandleId) — skipped. */
  readonly alreadyConnectedIds: ReadonlySet<string>
  /** The input handle's predicate, called with a producer's EFFECTIVE output type. */
  readonly accepts: (effectiveSourceType: string) => boolean
  readonly nodeTypeById: (id: string) => string | undefined
  /** Declared output handles for a node type (`NODE_DEFINITIONS.outputs`), or
   *  undefined when the type has no descriptor. */
  readonly outputsOf: (nodeType: string) => readonly string[] | undefined
}

/**
 * Enumerate producer candidates for a target (input) handle's popover — the
 * upstream nodes that can be wired INTO (consumerId, consumerHandleId).
 *
 * For each in-graph node (newest first), pick the FIRST of its source handles
 * (`enumerableSourceHandles`) whose effective output type the input `accepts`
 * AND that passes the global validator, and emit a candidate wired to that
 * handle. "First match wins" keeps single-output nodes identical to the legacy
 * `outputs[0]` behavior, while letting an entity resolve to its `image` handle
 * for image inputs and its `*Ref` handle for identity inputs.
 *
 * `hasDynamicOutputCandidates` flags accepted dynamic-output nodes (list/loop)
 * that have no static handle to wire — the popover shows a "drag for column
 * outputs" hint instead of a row, matching the legacy gate (accepted type +
 * empty declared outputs).
 */
export function collectTargetCandidates(
  params: CollectTargetCandidatesParams,
): { candidates: TargetCandidate[]; hasDynamicOutputCandidates: boolean } {
  const {
    nodes,
    edges,
    consumerId,
    consumerHandleId,
    alreadyConnectedIds,
    accepts,
    nodeTypeById,
    outputsOf,
  } = params
  // Any node already downstream of the consumer would close a cycle if wired as
  // a new source into it — filter them all with one O(V+E) descendant pass.
  const cycleInducingIds = collectDescendants(buildAdjacency(edges), consumerId)
  const candidates: TargetCandidate[] = []
  let hasDynamicOutputCandidates = false
  // Reverse iteration: newest nodes (appended last) surface first.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    if (n.id === consumerId) continue // skip the consumer itself
    if (alreadyConnectedIds.has(n.id)) continue // already wired on this handle
    if (cycleInducingIds.has(n.id)) continue // would create a cycle
    const t = n.type ?? ""
    if (!t) continue
    const declared = outputsOf(t)
    if (declared === undefined) continue // unknown type / no descriptor
    const handles = enumerableSourceHandles(t, declared)
    if (handles.length === 0) {
      // Dynamic-output node (list/loop): no static handle to wire. Flag it
      // exactly where the legacy code did — when its node type is accepted.
      if (accepts(t)) hasDynamicOutputCandidates = true
      continue
    }
    // A Teleport Receive offers what its Send carries: judge the pair's origin.
    const origin = resolveTeleportOrigin(n.id, nodeTypeById, edges)
    let chosen: string | undefined
    for (const handle of handles) {
      const carried = origin
        ? resolveEffectiveSourceType(nodeTypeById(origin.nodeId), origin.sourceHandle)
        : resolveEffectiveSourceType(t, handle)
      if (!accepts(carried)) continue
      // Global rules (json→media, composition→render-video, …). Cycle filtering
      // already happened above, so the graph arg is omitted.
      if (
        !isValidWorkflowConnection(
          { source: n.id, sourceHandle: handle, target: consumerId, targetHandle: consumerHandleId },
          nodeTypeById,
          undefined,
          edges,
        )
      ) {
        continue
      }
      chosen = handle
      break
    }
    if (!chosen) continue
    candidates.push({ nodeId: n.id, nodeType: t, sourceHandle: chosen })
  }
  return { candidates, hasDynamicOutputCandidates }
}
