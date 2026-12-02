import { canonicalExposedFieldKey } from "@nodaro/shared/apps"
import { leftOutChoicePatterns, readLeftOutChoices } from "@nodaro/render-rules"
import type { InputKeyMap } from "./extract-app-inputs.js"

/** One combination of an app's inputs the app refuses: every input named holds its value (any other input, any value). */
export interface LeftOutInputCombination {
  readonly inputs: Readonly<Record<string, unknown>>
  /** The route refusal's reason (`route_cannot_take_request`'s `reason`). */
  readonly reason: string
}

/**
 * The choices a published app left out at publish (`@nodaro/render-rules` `app-left-out-choices.ts`), said in
 * the app's input keys for `get_app_inputs`: a run that makes one is refused with `route_cannot_take_request`.
 * Combinations that differ only in an input that makes no difference read as one without it
 * (`leftOutChoicePatterns`). Empty when the version left nothing out.
 */
export function appLeftOutInputs(
  snapshotSettings: unknown,
  snapshotNodes: ReadonlyArray<{ readonly id: string; readonly type?: string }> | null | undefined,
  keyMap: InputKeyMap,
): LeftOutInputCombination[] {
  const leftOut = readLeftOutChoices(snapshotSettings)
  if (!leftOut) return []
  const typeById = new Map((snapshotNodes ?? []).map((n) => [n.id, n.type ?? ""]))
  // The listing stores a field by its node and canonical key, as it read them from this same key map.
  const keyOf = new Map<string, string>()
  for (const [key, target] of Object.entries(keyMap)) {
    const id = `${target.nodeId}\u0000${canonicalExposedFieldKey(typeById.get(target.nodeId) ?? "", target.fieldKey)}`
    if (!keyOf.has(id)) keyOf.set(id, key)
  }
  return leftOutChoicePatterns(leftOut).map((p) => ({
    // A field no input names any more is left unnamed: the combination then reads wider, never narrower.
    inputs: Object.fromEntries(p.entries.flatMap((e) => {
      const key = keyOf.get(`${e.field.nodeId}\u0000${e.field.field}`)
      return key ? [[key, e.value]] : []
    })),
    reason: p.reason,
  }))
}
