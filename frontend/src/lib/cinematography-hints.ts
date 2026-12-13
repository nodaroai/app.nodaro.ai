import { composeCameraMotionHintFromConnections, composeTransitionHintFromConnections, readTransitionOptionValues, type TransitionTiming, composeCharacterFxHintFromConnections, type CharacterFxTiming, composeCharacterMotionHintFromConnections, type CharacterMotionTiming } from "@nodaro/prompts/pickers"
import { getParameterPromptHint, VIDEO_TERM_WITH_HINT_PICKER_TYPES, wiredPickerHint } from "@nodaro/prompts/picker-catalogs"
import type { VideoPromptHint } from "@nodaro/prompts/assembly"
import { extractReferencedLabels, canonicalVarName } from "@nodaro/shared/workflow"
import { VIDEO_ONLY_PARAMETER_NODE_TYPES, EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES } from "@nodaro/shared/catalogs"
import { isSettingsHintEdge, VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import type { WorkflowNode, WorkflowEdge, TransitionData, CharacterFxData, CharacterMotionData } from "@/types/nodes"
import { savedNodeType } from "@/lib/workflow-node"
import { collectCharacterElementInjections } from "@/components/editor/workflow-editor/node-input-resolver"

/**
 * Dispatch by parameter-node type to that node's prompt-hint string. Used by
 * both the frontend DAG executor (when injecting camera-motion's start/end
 * clauses into a consumer's prompt) and the camera-motion config panel
 * preview (so users can see exactly what the connected nodes will contribute).
 *
 * Single source of truth lives in `@nodaro/shared` so
 * the frontend DAG executor and backend orchestrator emit identical text.
 * Camera-motion is composed by `composeCameraMotionHintForNode` below; this
 * dispatcher only needs the static-text (data-only) variant.
 */
export function getNodePromptHint(node: WorkflowNode | undefined, surface?: "image" | "video"): string {
  return getParameterPromptHint(node, undefined, surface ? { surface } : undefined)
}

/**
 * Compose the full structured camera-motion prompt for a given motion id by
 * walking incoming edges to the camera-motion node to find what's connected
 * to its `startState` and `endState` input handles, dispatching each
 * connected node through {@link getNodePromptHint}.
 *
 * Returns the bare motion hint when no connections exist.
 */
export function composeCameraMotionHintForNode(
  motionId: string | undefined,
  cameraMotionNodeId: string | undefined,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
): string {
  if (!cameraMotionNodeId) {
    return composeCameraMotionHintFromConnections(motionId, [], [])
  }
  const startHints: string[] = []
  const endHints: string[] = []
  for (const edge of edges) {
    if (edge.target !== cameraMotionNodeId) continue
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (!srcNode) continue
    const hint = getNodePromptHint(srcNode)
    if (!hint) continue
    if (edge.targetHandle === "startState") startHints.push(hint)
    else if (edge.targetHandle === "endState") endHints.push(hint)
  }
  return composeCameraMotionHintFromConnections(motionId, startHints, endHints)
}

/**
 * Walk a consumer node's `cinematography` target handle and aggregate one
 * prompt-hint string per connected source. Graph-composed sources
 * (`EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES`: camera-motion's and
 * transition's startState/endState walk, character-motion's target/partner
 * names, character-fx's target name) are dispatched WITH the graph; all other
 * parameter nodes dispatch through {@link getNodePromptHint}.
 *
 * Returns an array of non-empty hint strings — the caller decides how to join
 * and append them onto the user prompt. Used by:
 *  - the frontend DAG executor (appends to each AI gen node's prompt),
 *  - the backend workflow-engine payload builder (same),
 *  - the FinalPromptPreview + ConnectedCinematographySources UI components.
 */
/**
 * Compose the full structured transition prompt for a given transition node
 * by forwarding the transition id(s) along with timing options and any
 * start/end hints from connected nodes.
 *
 * Returns the bare transition hint when no start/end context exists.
 */
export function composeTransitionHintForNode(
  data: TransitionData,
  startHints: ReadonlyArray<string> = [],
  endHints: ReadonlyArray<string> = [],
): string {
  const timing: TransitionTiming = {
    position:  data.position,
    duration:  data.duration,
    intensity: data.intensity,
  }
  // A picked row's own options (a wipe's `wipeDirection`), off the same node data.
  const optionValues = readTransitionOptionValues(data)
  return composeTransitionHintFromConnections(
    data.transition, startHints, endHints, timing, undefined,
    optionValues ? { optionValues } : undefined,
  )
}

/**
 * Compose the full structured character-fx prompt for a given character-fx
 * node by forwarding the effect id(s) along with timing options and any
 * target hints from connected nodes.
 *
 * Returns the bare character-fx hint when no target context exists.
 */
export function composeCharacterFxHintForNode(
  data: CharacterFxData,
  targetHints: ReadonlyArray<string> = [],
): string {
  const timing: CharacterFxTiming = {
    position:  data.position,
    duration:  data.duration,
    intensity: data.intensity,
  }
  return composeCharacterFxHintFromConnections(data.characterFx, targetHints, timing)
}

/**
 * Compose the Character Motion fragment for the config-panel preview. Names
 * are passed in when the caller has them; with none, "the subject" stays and an
 * unwired partner reads "another person" — exactly what execution injects for
 * an unwired node.
 */
export function composeCharacterMotionHintForNode(
  data: CharacterMotionData,
  targetHints: ReadonlyArray<string> = [],
  partnerHints: ReadonlyArray<string> = [],
): string {
  const timing: CharacterMotionTiming = { position: data.position, pace: data.pace }
  return composeCharacterMotionHintFromConnections(data.characterMotion, targetHints, partnerHints, timing)
}

/** Video-only cinematography dims. Still-image consumers (generate-image,
 *  edit-image, image-to-image, Location entity reference-image gen) pass
 *  these via `options.excludeTypes` to `collectCinematographyHints` so a
 *  stray Motion/Temporal connection doesn't inject incoherent hints.
 *  The shared set itself — the backend payload builder and the add-node
 *  popup alias the same object, so the three can never drift. */
export const STILL_IMAGE_EXCLUDE_TYPES: ReadonlySet<string> = VIDEO_ONLY_PARAMETER_NODE_TYPES

/** The edges `collectCinematographyHints` folds into a consumer's prompt. */
function isCinematographyHintEdge(
  edge: WorkflowEdge,
  consumerType: string,
  edges: ReadonlyArray<WorkflowEdge>,
  typeOf: (id: string) => string | undefined,
): boolean {
  // Generate Image v2.1 splits the legacy `cinematography` / `style` handle
  // into `look` and `elements`. Accept all four so pre-migration AND
  // post-migration workflows still inject hints — plus a prompt-clause
  // setting (Motion) in the Settings input, which joins the Look family.
  return (
    isSettingsHintEdge(edge, consumerType, edges, typeOf) ||
    edge.targetHandle === "cinematography" ||
    edge.targetHandle === "style" ||
    edge.targetHandle === "look" ||
    edge.targetHandle === "elements"
  )
}

/**
 * How a motion picker's own "will inject" previews (config panel, canvas card)
 * should read it: `{ surface: "video" }` when it is one of the pickers that read
 * differently on video (`VIDEO_TERM_WITH_HINT_PICKER_TYPES`) and everything it
 * is wired into is a VIDEO consumer's hint input — where the run folds a
 * compact pick as `term (hint)` — and `undefined` otherwise. A picker that also
 * feeds a text wire or a still consumer keeps the default preview, which is
 * what those consumers read; every other picker type keeps its preview as is.
 */
export function pickerInjectionOptions(
  pickerNode: Pick<WorkflowNode, "id" | "type">,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
): { readonly surface: "video" } | undefined {
  if (!VIDEO_TERM_WITH_HINT_PICKER_TYPES.has(pickerNode.type ?? "")) return undefined
  const outgoing = edges.filter((edge) => edge.source === pickerNode.id)
  if (outgoing.length === 0) return undefined
  const typeOf = (id: string) => nodes.find((n) => n.id === id)?.type
  const allVideo = outgoing.every((edge) => {
    const consumerType = typeOf(edge.target) ?? ""
    return VIDEO_PRODUCER_TYPES.has(consumerType) && isCinematographyHintEdge(edge, consumerType, edges, typeOf)
  })
  return allVideo ? { surface: "video" } : undefined
}

export function collectCinematographyHints(
  consumerNodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  options?: CinematographyHintOptions,
): string[] {
  return collectCinematographyHintEntries(consumerNodeId, nodes, edges, options).map((h) => h.text)
}

export interface CinematographyHintOptions {
  excludeTypes?: ReadonlySet<string>
  excludeCharacterElements?: boolean
  /**
   * `"video"` for a video consumer: a Style node injects its video wording,
   * and a compact motion picker its `term (hint)` fragment.
   */
  surface?: "image" | "video"
}

/**
 * {@link collectCinematographyHints} with what a video consumer's fold needs of
 * each wired picker over the model's limit — its shorter form, its drop group
 * and the pre/post text that stays when it is dropped — built by the shared
 * `wiredPickerHint` (`@nodaro/prompts`). Mirror of the orchestrator's
 * `collectCinematographyHintEntries` (payload-builder.ts).
 */
export function collectCinematographyHintEntries(
  consumerNodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
  options?: CinematographyHintOptions,
): VideoPromptHint[] {
  // Prompt Injection off switches (config-panel section), gated BY HANDLE:
  //  - injectLook === false     → drop the Look family (look / cinematography / style)
  //  - injectElements === false → drop the `elements` handle + character-borne elements
  // Default ON for both (undefined/true).
  const consumerNode = nodes.find((n) => n.id === consumerNodeId)
  const consumerData = consumerNode?.data as
    | { injectLook?: boolean; injectElements?: boolean; prompt?: string; negativePrompt?: string }
    | undefined
  const consumerType = consumerNode?.type ?? ""
  const typeOf = (id: string) => nodes.find((n) => n.id === id)?.type
  const lookOff = consumerData?.injectLook === false
  const elementsOff = consumerData?.injectElements === false
  // Used-as-variable suppression: a source the author placed explicitly via
  // `{label}` in the prompt/negative must NOT also auto-inject (no double).
  const referenced = extractReferencedLabels(consumerData?.prompt, consumerData?.negativePrompt)
  const hints: VideoPromptHint[] = []
  const exclude = options?.excludeTypes
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue
    if (!isCinematographyHintEdge(edge, consumerType, edges, typeOf)) continue
    // Handle-scoped injection gate: `elements` follows Inject Elements; every
    // other accepted handle is the Look family (Inject Look).
    if (edge.targetHandle === "elements" ? elementsOff : lookOff) continue
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (!srcNode) continue
    if (exclude?.has(srcNode.type ?? "")) continue
    // Placed explicitly via `{label}` → skip auto-inject (no double).
    const srcLabel = canonicalVarName(((srcNode.data as { label?: string } | undefined)?.label) || savedNodeType(srcNode) || srcNode.id)
    if (referenced.has(srcLabel)) continue

    if (EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES.has(srcNode.type ?? "")) {
      // Build via the shared getParameterPromptHint WITH graph context: camera
      // motion and transition walk their start/end states, character motion
      // reads its target and partner names, character FX substitutes its
      // target's name — and preText/postText (withCustomText) is applied.
      // (composeCameraMotionHintForNode bypassed custom text, so it was dropped
      // at execution while the injection preview promised it.)
      const composed = wiredPickerHint(srcNode, { nodes, edges }, options?.surface)
      if (composed) hints.push(composed)
      continue
    }

    const hint = wiredPickerHint(srcNode, undefined, options?.surface)
    if (hint) hints.push(hint)
  }

  // Character-borne elements: a Character wired into this consumer carries its
  // OWN Assets/Prompt elements (held-prop, styling, text, …) downstream. For
  // consumers that build a "Use these characters:" bullet (generate-image,
  // image-to-image, modify-image, video gen), the element is woven INTO the
  // character's identity bullet via `ConnectedReference.elementInjection`
  // (stampElementInjections) — those callers pass `excludeCharacterElements:
  // true` so it isn't ALSO appended here (that double-injection at the prompt
  // tail was the reported bug). Consumers WITHOUT a character bullet
  // (edit-image, location, avatar / extend / retake video) have no bullet to
  // weave into, so by DEFAULT the element is appended here — single source
  // (`collectCharacterElementInjections`), preserving their behavior.
  // Character-borne elements follow Inject Elements (same family as the
  // `elements` handle) — skip them when elements injection is disabled.
  if (!options?.excludeCharacterElements && !elementsOff) {
    // Lazy: only resolve when a Character actually feeds this consumer (the
    // common case has none). Mirrors the old fold's laziness and avoids the
    // resolveCharacterAssets walk + Map allocation otherwise.
    const hasWiredCharacter = edges.some((edge) => {
      if (edge.target !== consumerNodeId) return false
      return nodes.find((nd) => nd.id === edge.source)?.type === "character"
    })
    if (hasWiredCharacter) {
      for (const frag of collectCharacterElementInjections(consumerNodeId, nodes, edges).values()) {
        if (frag.trim()) hints.push({ text: frag.trim() })
      }
    }
  }

  return hints
}

/**
 * True when the consumer node has a connected Style parameter node on its
 * `cinematography` handle. Used to bypass the inline Style dropdown in image
 * config panels — when the user wires a Style node, the node's richer
 * promptHint takes over and the inline field is disabled.
 */
export function hasConnectedStyleNode(
  consumerNodeId: string | undefined,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
): boolean {
  if (!consumerNodeId) return false
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue
    if (
      edge.targetHandle !== "cinematography" &&
      edge.targetHandle !== "style" &&
      edge.targetHandle !== "look" &&
      edge.targetHandle !== "elements"
    ) continue
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (srcNode?.type === "style") return true
  }
  return false
}
