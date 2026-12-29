import type { WorkflowNode } from "@/types/nodes"
import { EDIT_VIDEO_PRO_SPAN_DEFAULTS, EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC } from "@/types/nodes"
import { migrateToItems, canonicalExposedFieldKey, mergeNodeInputOverrides } from "@nodaro/shared/apps"
import { deriveLottieSlotFields, LOTTIE_SLOT_FIELD_PREFIX, type Model3dResult } from "@nodaro/shared/media"
import type { ExposableField, PresentationItem } from "@nodaro/shared/types"
import type { VideoLinkGraphEdge, VideoLinkGraphNode } from "@nodaro/shared/video"
import { getExposableFields, type ResolvedExposableField } from "./exposable-fields"
import type { PresentationSettings } from "@/hooks/use-workflow-store"
import { getNodeLabel, getNodeResult } from "@/lib/presentation-utils"
import { isMultiColumnList } from "@/lib/list-loop-migration"
import { isVideoLinkInputReady, videoLinkInputNeed, videoLinkInputValues } from "@/lib/video-link-input"
import { isVideoLinkRightsTicked } from "@/lib/video-link-rights"
import { RETIRED_CHOICES_KEY } from "@/lib/retired-choices"

/** Resolve input items from settings — prefer inputItems, fallback to migrated inputOrder */
export function resolveInputItems(settings: PresentationSettings): PresentationItem[] | null {
  if (settings.inputItems) return settings.inputItems
  if (settings.inputOrder) return migrateToItems(settings.inputOrder) ?? null
  return null
}

/** Resolve output items from settings — prefer outputItems, fallback to migrated outputOrder */
export function resolveOutputItems(settings: PresentationSettings): PresentationItem[] | null {
  if (settings.outputItems) return settings.outputItems
  if (settings.outputOrder) return migrateToItems(settings.outputOrder) ?? null
  return null
}

/**
 * Resolve the `ExposableField` descriptor for a node + field key — the single
 * source of truth shared by the publish picker, the presentation runtime, and
 * the app-runner runtime.
 *
 * Static fields come from `getExposableFields` (exposable-fields.ts: the node's hand-declared fields plus one
 * per quick-strip control). `slot:<sid>` fields on a
 * motion-graphics node carrying a lottie-graphic plan are derived dynamically
 * from the plan's slot manifest via `deriveLottieSlotFields` (the same shared
 * helper the editor's live slot controls and the backend MCP schema extractor
 * use), so the exposed-slot set can never drift between surfaces. The derived
 * descriptors are ExposableField-shaped (their `color`/`text`/`slider` types are
 * all members of `ExposableField["type"]`).
 */
export function findExposableField(
  node: WorkflowNode | undefined,
  fieldKey: string,
): ResolvedExposableField | undefined {
  if (!node?.type) return undefined
  // An app published before a field was renamed still stores the old spelling (LEGACY_EXPOSED_FIELD_KEYS).
  const key = canonicalExposedFieldKey(node.type, fieldKey)
  const staticField = getExposableFields(node.type).find((f) => f.key === key)
  if (staticField) return staticField
  if (fieldKey.startsWith(LOTTIE_SLOT_FIELD_PREFIX)) {
    const motionPlan = (node.data as Record<string, unknown> | undefined)?.motionPlan as
      | Record<string, unknown>
      | undefined
    const slot = deriveLottieSlotFields(motionPlan).find((f) => f.key === fieldKey)
    if (slot) return slot as ExposableField
  }
  return undefined
}

/** The node-data key a card reads and writes: the stored key, a renamed field's old spelling mapped to its current one. */
export function exposedFieldDataKey(node: WorkflowNode | undefined, fieldKey: string): string {
  return canonicalExposedFieldKey(node?.type, fieldKey)
}

/**
 * A field whose default depends on the node's OTHER fields, which no static descriptor `defaultValue` can say.
 * Reads the node's saved data with this run's values on top. Edit Video Pro's panel shows a missing span end as
 * EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC seconds after the span start (clamped to 0), so its card does too. Its run matches
 * for a non-negative span start; for a negative one the run adds the seconds to the raw start before pricing clamps it.
 */
const DERIVED_FIELD_DEFAULTS: Readonly<
  Record<string, Readonly<Record<string, (data: Record<string, unknown>) => unknown>>>
> = {
  "edit-video-pro": {
    spanEnd: (data) => {
      const start = Number(data.spanStart ?? EDIT_VIDEO_PRO_SPAN_DEFAULTS.spanStart)
      return (Number.isFinite(start) ? Math.max(0, start) : 0) + EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC
    },
  },
}

/**
 * What a card shows: this run's own value, else the node's saved value, else the field's default (derived from
 * the node's other fields where it depends on them, else the descriptor's). Display only: nothing here is written
 * into a run's inputs, which hold only what the viewer changed.
 * `fieldKey` is the STORED key; a value typed under an old spelling (a run slot saved before a rename) still
 * counts, and the current key wins when both exist.
 */
export function exposedFieldValue(
  node: WorkflowNode,
  fieldKey: string,
  runValues: Record<string, unknown> | undefined,
  fieldDef: ExposableField,
): unknown {
  const key = canonicalExposedFieldKey(node.type, fieldKey)
  const data = (node.data ?? {}) as Record<string, unknown>
  const derive = node.type ? DERIVED_FIELD_DEFAULTS[node.type]?.[key] : undefined
  // A null run value is a clear: the run has no value there, so the card shows the field's default.
  if (runValues && Object.hasOwn(runValues, key) && runValues[key] === null) {
    return derive?.({ ...data, ...runValues }) ?? fieldDef.defaultValue
  }
  return (
    runValues?.[key] ??
    runValues?.[fieldKey] ??
    data[key] ??
    derive?.({ ...data, ...runValues }) ??
    fieldDef.defaultValue
  )
}

/** Get display title for a presentation card — custom title from cardMeta, or fallback to node label */
export function getCardTitle(
  node: WorkflowNode,
  cardMeta: Record<string, { title?: string; description?: string }> | undefined,
): string {
  return cardMeta?.[node.id]?.title || getNodeLabel(node)
}

/** Reorder nodes by an ID array, appending any new nodes at the end */
export function orderNodesByIds(nodes: WorkflowNode[], order: string[] | undefined): WorkflowNode[] {
  if (!order || order.length === 0) return nodes
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const ordered: WorkflowNode[] = []
  for (const id of order) {
    const node = nodeMap.get(id)
    if (node) {
      ordered.push(node)
      nodeMap.delete(id)
    }
  }
  for (const node of nodeMap.values()) ordered.push(node)
  return ordered
}

/** What an output card shows of a node: a medium's link, a text, or a 3D model file (never on `url`). */
export interface CardResult { url?: string; text?: string; model?: Model3dResult }

/** getNodeResult that also checks input node data fields (url, text) */
export function getNodeResultWithInputFallback(node: WorkflowNode): CardResult {
  const data = node.data as Record<string, unknown>
  const result = getNodeResult(data)
  if (result.url || result.text || result.model) return result

  // List/table node (loop→list-unified): extract first media URL from rows
  if (node.type === "list") {
    const loopResult = getLoopFirstMedia(data)
    if (loopResult.url || loopResult.text) return loopResult
  }

  const url = data.url as string | undefined
  const text = data.text as string | undefined
  return { url: url || undefined, text: text || undefined }
}

/** Extract the first media URL (or text) from a loop node's table data */
export function getLoopFirstMedia(
  data: Record<string, unknown>,
  overrideRows?: string[][],
): { url?: string; text?: string } {
  const columns = (data.columns as Array<{ type?: string }>) ?? []
  const rows = overrideRows ?? (data.rows as string[][]) ?? []
  if (rows.length === 0 || columns.length === 0) return {}
  // Prefer first media column
  for (let ci = 0; ci < columns.length; ci++) {
    const colType = columns[ci]?.type ?? "text"
    if (colType !== "text") {
      const url = rows[0]?.[ci]
      if (url) return { url }
    }
  }
  // Fall back to first text column
  for (let ci = 0; ci < columns.length; ci++) {
    if ((columns[ci]?.type ?? "text") === "text") {
      const text = rows[0]?.[ci]
      if (text) return { text }
    }
  }
  return {}
}

/** Check if all required inputs are filled (text-prompt needs text, upload nodes need URL) */
/**
 * Resolve a single-column list node's items: modern `inputValues.items` wins,
 * then `columns`+`rows` (first column), then the legacy newline-delimited
 * `data.items` string. Single source for both the run-enable gate
 * (`areAllInputsFilled`) and the chat composer's "N items" chip count.
 */
export function deriveSingleColumnListItems(
  data: Record<string, unknown>,
  inputVals: Record<string, unknown> | undefined,
): string[] {
  if (inputVals?.items) return inputVals.items as string[]
  if (data.columns) {
    const rows = (data.rows as string[][] | undefined) ?? []
    return rows.map((r) => r[0]?.trim() ?? "").filter(Boolean)
  }
  return ((data.items as string) || "").split("\n").map((s: string) => s.trim()).filter(Boolean)
}

export function areAllInputsFilled(
  inputNodes: WorkflowNode[],
  inputValues: Record<string, Record<string, unknown>>,
  /** The app's graph, to read what each Video URL input must have fetched; absent = its file. */
  graph?: { readonly nodes: readonly VideoLinkGraphNode[]; readonly edges: readonly VideoLinkGraphEdge[] },
): boolean {
  for (const node of inputNodes) {
    const data = node.data as Record<string, unknown>
    const nodeType = node.type ?? ""
    const inputVals = inputValues[node.id] as Record<string, unknown> | undefined
    if (nodeType === "text-prompt") {
      const text = (inputVals?.text as string) ?? (data.text as string) ?? ""
      if (!text.trim()) return false
    } else if (nodeType === "upload-image" || nodeType === "upload-video" || nodeType === "upload-audio") {
      const url = (inputVals?.url as string) ?? (data.url as string) ?? ""
      if (!url) return false
    } else if (nodeType === "youtube-video") {
      // A usable link — and for a post link, the file the runner's card fetched from IT,
      // or (a link the run fetches the sound of) the content rights box ticked for it.
      const values = videoLinkInputValues(data, inputVals)
      const link = typeof values.youtubeUrl === "string" ? values.youtubeUrl : ""
      if (!isVideoLinkInputReady(values, videoLinkInputNeed(node.id, graph), { confirmed: isVideoLinkRightsTicked(node.id, link) })) return false
    } else if (nodeType === "list") {
      // "Filled" check by column count (see isMultiColumnList): multi-column
      // validates the `rows` grid, single-column validates `items`.
      if (isMultiColumnList(data)) {
        const columns = (data.columns as Array<{ type?: string }>) ?? []
        const rows = (inputVals?.rows as string[][] | undefined) ?? (data.rows as string[][]) ?? []
        const minRows = (data.minRows as number) ?? 0
        if (rows.length < minRows) return false
        if (rows.length === 0) continue
        for (const row of rows) {
          for (let i = 0; i < columns.length; i++) {
            if (!(row[i]?.trim())) return false
          }
        }
      } else {
        // Modern format (columns+rows) wins, legacy items string is fallback —
        // otherwise modern lists with populated rows were reported as "empty"
        // and the run button stayed disabled.
        const items = deriveSingleColumnListItems(data, inputVals)
        if (!Array.isArray(items) || items.length === 0 || items.every((s: string) => !String(s).trim())) return false
      }
    }
  }
  return true
}

/**
 * A node-data patch as a RUN's input values: `undefined` (a lever cleared — a resolution the chosen model has no
 * such lever for, Draft turned off) becomes `null`, which JSON carries and the server's merge reads as "clear the
 * field" (`mergeNodeInputOverrides` drops the key). Left `undefined`, the value vanished from the request and the
 * run kept the publisher's saved value.
 *
 * The node's memory of a retired model it was saved on (`RETIRED_CHOICES_KEY`, lib/retired-choices.ts) is left
 * out: a card's pick forgets it, which is the editor's display memory and nothing a run reads, so it never becomes
 * a run's input (stored with the run as noise). The editor's own Present tab writes the patch to the saved node
 * without this, so a pick there still forgets it.
 */
export function patchAsRunValues(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (key === RETIRED_CHOICES_KEY) continue
    out[key] = value === undefined ? null : value
  }
  return out
}

/**
 * What a choice on a card of the editor's Present tab writes into its node, which is the saved one there: the
 * choice, and without the settings its run would read in its place, which a run given that choice leaves out
 * (`mergeNodeInputOverrides`): the several models an image node was saved with, when one is picked.
 */
export function choiceOnSavedNode(node: Pick<WorkflowNode, "type" | "data">, chosen: Record<string, unknown>): Record<string, unknown> {
  const saved = node.data as Record<string, unknown>
  const asRun = mergeNodeInputOverrides(node.type, saved, chosen)
  const written = { ...chosen }
  for (const key of [...Object.keys(saved), ...Object.keys(asRun)]) {
    if (!(key in chosen) && asRun[key] !== saved[key]) written[key] = asRun[key]
  }
  return written
}
