/**
 * A WIRED picker's fragment, as the video fold takes it — one builder for both
 * engines' collectors (the orchestrator's `payload-builder.ts` and the editor's
 * `cinematography-hints.ts`), so the canvas run, the single-node run and the
 * preview hand `foldVideoPrompt` the same hints.
 *
 * A hint carries, besides its text:
 *  - `group` — the registry drop group of the picker's catalog, so a video
 *    prompt over its model's limit shortens and drops a wired pick in the same
 *    turn as the same pick stored on the node (decided 2026-12-13: one priority
 *    whatever way the pick was made). A picker type has a group only when
 *    EVERY value field of its catalog (`PICKER_CATALOGS`) is a direction
 *    registry row — Style → `style` → look, Setting → `setting` → scene,
 *    Framing → `shotSize`… → framing, Action FX → `actionFx` → effect, Camera
 *    Motion → `cameraMotion` → camera. A catalog whose rows span groups
 *    (Lighting: `timeOfDay` is scene, the other four are looks) takes, per
 *    node, the most important group among the fields that carry a value, so a
 *    pick is never dropped before the part of it that matters most. Anything
 *    else has no group and is never dropped: the user's own text (Text Prompt,
 *    Tone, Style Guide), the Motion setting, the subject pickers (Person,
 *    Styling, the object catalogs), Character Motion / Character FX, and a
 *    picker whose fields only share a name with a row (Music Genre's `era`).
 *  - `shorter` — its shorter forms, longest first, each tried before it is
 *    dropped (decided 2026-12-13): a `full` picker first takes its `compact`
 *    form (a motion picker's `term (hint)`, what the same pick stored on the
 *    node reads), then a motion picker its bare term. A picker in `compact`
 *    mode starts one step down. Absent when there is none.
 *  - `remains` — what stays when it is dropped: the user's own words in it, in
 *    the order the hint reads them — the picker's pre/post text and, for a
 *    composer (Camera Motion, Transition), whatever is wired into its start
 *    and end state that is not a grouped picker's catalog fragment: a Text
 *    Prompt's or a Tone's text and a picker with no group whole, a grouped
 *    picker's own pre/post text. That text also reads the same in every
 *    shorter form. Absent when empty.
 *
 * On any surface but video the hint is its text alone (no limit to fold under).
 */
import type { HintGraphContext, HintNodeLike } from "@nodaro/shared/types"
import { PICKER_CATALOGS } from "./picker-catalogs.js"
import { directionDropGroup, directionDropImportance, type DirectionDropGroup } from "./direction-registry.js"
import {
  getParameterKeptText,
  getParameterPromptHint,
  getParameterPromptHintKeepingNested,
  VIDEO_TERM_WITH_HINT_PICKER_TYPES,
} from "./parameter-prompt-hint.js"
import type { VideoPromptHint } from "./assemble-video-input.js"

/** The value fields a catalog's pick is written to (secondary parameters such as a transition's timing excluded). */
function valueFieldsOf(catalog: (typeof PICKER_CATALOGS)[number]): readonly string[] {
  if (catalog.kind === "single") return catalog.valueField !== undefined ? [catalog.valueField] : []
  return catalog.fields ?? []
}

/**
 * Picker node type → its value fields' drop groups, for every catalog whose
 * value fields are all direction registry rows — derived from the two
 * registries, so a new picker or row needs no entry here.
 */
const PICKER_FIELD_GROUPS: ReadonlyMap<string, ReadonlyMap<string, DirectionDropGroup>> = (() => {
  const out = new Map<string, ReadonlyMap<string, DirectionDropGroup>>()
  for (const catalog of PICKER_CATALOGS) {
    const fields = valueFieldsOf(catalog)
    if (fields.length === 0) continue
    const groups = new Map<string, DirectionDropGroup>()
    for (const field of fields) {
      const group = directionDropGroup(field)
      if (group !== undefined) groups.set(field, group)
    }
    if (groups.size === fields.length) out.set(catalog.nodeType, groups)
  }
  return out
})()

/** Whether a node-data value is a pick (a non-empty id, or a list holding one). */
function carriesValue(value: unknown): boolean {
  if (typeof value === "string") return value.length > 0
  return Array.isArray(value) && value.some((v) => typeof v === "string" && v.length > 0)
}

/** The most important of these groups ({@link directionDropImportance}). */
function mostImportant(groups: Iterable<DirectionDropGroup>): DirectionDropGroup | undefined {
  let best: DirectionDropGroup | undefined
  for (const group of groups) {
    if (best === undefined || directionDropImportance(group) > directionDropImportance(best)) best = group
  }
  return best
}

/**
 * The drop group a wired picker of this node type takes in a video prompt over
 * its model's limit; `undefined` = never dropped. With `data`, a catalog whose
 * rows span groups (Lighting) takes the most important group among the fields
 * that carry a value; without it, or with none set, among all its fields.
 */
export function videoDropGroupForPicker(
  nodeType: string | undefined,
  data?: Readonly<Record<string, unknown>>,
): DirectionDropGroup | undefined {
  const fields = nodeType === undefined ? undefined : PICKER_FIELD_GROUPS.get(nodeType)
  if (fields === undefined) return undefined
  const set = data === undefined ? [] : [...fields].filter(([field]) => carriesValue(data[field])).map(([, group]) => group)
  return mostImportant(set.length > 0 ? set : fields.values())
}

/**
 * A wired source node's hint for a consumer's prompt, or `undefined` when it
 * contributes nothing. `graph` is passed for the composed pickers (Camera
 * Motion, Transition, Character Motion, Character FX), exactly as the
 * collectors pass it to `getParameterPromptHint`.
 */
export function wiredPickerHint(
  node: HintNodeLike,
  graph: HintGraphContext | undefined,
  surface: "image" | "video" | undefined,
): VideoPromptHint | undefined {
  const opts = surface ? { surface } : undefined
  const text = getParameterPromptHint(node, graph, opts)
  if (!text) return undefined
  if (surface !== "video") return { text }

  const type = node.type ?? ""
  const data = (node.data ?? {}) as Record<string, unknown>
  const group = videoDropGroupForPicker(type, data)
  if (group === undefined) return { text }

  // A node wired into a composer's start or end state that is not a grouped
  // picker is the user's own text: it keeps its form in every shorter form.
  const keeps = (src: HintNodeLike): boolean => videoDropGroupForPicker(src.type) === undefined
  const keepNested = { mode: data.hintMode === "compact" ? ("compact" as const) : ("full" as const), keeps }
  const compactNode = { ...node, data: { ...data, hintMode: "compact" } }
  const forms: string[] = []
  if (keepNested.mode === "full") {
    forms.push(getParameterPromptHintKeepingNested(compactNode, graph, { surface: "video" }, keepNested))
  }
  if (VIDEO_TERM_WITH_HINT_PICKER_TYPES.has(type)) {
    forms.push(getParameterPromptHintKeepingNested(compactNode, graph, { surface: "video", bareMotionTerms: true }, keepNested))
  }
  // Each form strictly shorter than the one before it.
  const shorter: string[] = []
  for (const form of forms) {
    const previous = shorter.length > 0 ? shorter[shorter.length - 1] : text
    if (form.length > 0 && form.length < previous.length) shorter.push(form)
  }
  const remains = getParameterKeptText(node, graph, { surface: "video" }, keeps)
  return {
    text,
    ...(shorter.length > 0 ? { shorter } : {}),
    group,
    ...(remains.length > 0 ? { remains } : {}),
  }
}
