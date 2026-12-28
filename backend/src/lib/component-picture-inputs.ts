/**
 * What whoever uses a published component brings to its inputs, for its price.
 * Its saved graph does not say what that is: a port of a Sub-workflow Input holds
 * nothing, an upload or a Text Prompt nothing or its creator's sample.
 */
import { applyHandleInputOverride, mergeNodeInputOverrides, parseHandleId, type ComponentMetadata } from "@nodaro/shared/apps"

/**
 * The picture inputs: the nodes an image is brought to, a Sub-workflow Input with
 * a picture port or an Upload Image it exposes. A listing is told of them
 * (`pictureInputNodeIds`, ee/billing/credits.ts): some video models charge less
 * from a picture than from text.
 */
export function componentPictureInputIds(metadata: Pick<ComponentMetadata, "inputs"> | null | undefined): ReadonlySet<string> {
  return new Set(inputsOf(metadata).filter((input) => input.type === "image").map((input) => parseHandleId(input.id).nodeId))
}

const inputsOf = (metadata: Pick<ComponentMetadata, "inputs"> | null | undefined): ComponentMetadata["inputs"] => (Array.isArray(metadata?.inputs) ? metadata.inputs : [])

/** The nodes that whoever uses the component brings words to: a Sub-workflow Input with a text port, or a Text Prompt it exposes. */
export function componentTextInputIds(metadata: Pick<ComponentMetadata, "inputs"> | null | undefined): ReadonlySet<string> {
  return new Set(inputsOf(metadata).filter((input) => input.type === "text").map((input) => parseHandleId(input.id).nodeId))
}

/**
 * The Lists among a component's own inputs, whose rows the workflow around it
 * writes: none while no component input is a List. It reaches no other List in
 * the component, whatever its creator's settings say of one.
 */
export function componentListInputIds(metadata: Pick<ComponentMetadata, "inputs"> | null | undefined, nodes: ReadonlyArray<{ readonly id?: string; readonly type?: string }>): ReadonlySet<string> {
  const inputs = new Set(inputsOf(metadata).map((input) => parseHandleId(input.id).nodeId))
  return new Set(nodes.flatMap((n) => (n.id && n.type === "list" && inputs.has(n.id) ? [n.id] : [])))
}

interface ComponentNode {
  readonly id?: string
  readonly type?: string
  readonly data?: Record<string, unknown>
  readonly parentId?: string | null
}

/** A run of a component before it starts, as its price is asked for. */
export interface ComponentRun {
  /** The component's graph with all that is known of the run, each value where the run writes it. */
  readonly nodes: Array<{ id: string; type: string; data: Record<string, unknown>; parentId?: string | null }>
  /** The inputs that are given besides, by `ComponentHandle.id` (`givenInputIds`, ee/billing/credits.ts). */
  readonly given: ReadonlySet<string>
}

/**
 * The run of a component that has `settings` on it: what its caller typed into
 * its inputs or knows of them ("<input id>:<field>"), and what is set on its nodes
 * ("<node id>:<field>"). Its other inputs are given too, with a value that is not
 * known yet, but for those `empty` names, which the run leaves out; absent, all.
 *
 * An Upload Image or a Text Prompt left empty keeps what its creator saved in it.
 * A port of a Sub-workflow Input left empty reads the first one that holds
 * something: a picture port reads another picture, so it counts as given while one
 * of its node's is. Words are no picture: a run with only those has none.
 */
export function componentRunOf(
  nodes: ReadonlyArray<ComponentNode>,
  metadata: Pick<ComponentMetadata, "inputs"> | null | undefined,
  settings: Readonly<Record<string, unknown>>,
  empty?: ReadonlyArray<string>,
): ComponentRun {
  const typeOf = new Map(nodes.map((n) => [n.id, n.type]))
  const inputs = inputsOf(metadata).map((input) => {
    const key = `${input.id}:${input.fieldKey}`
    // As a run is sent them: an input typed into and cleared again is not.
    const isSet = settings[key] !== undefined && settings[key] !== ""
    return { ...input, ...parseHandleId(input.id), key, isSet, isLeftOut: !isSet && (empty?.includes(input.id) ?? true) }
  })
  const pictures = inputs.filter((input) => input.type === "image")
  const nodesWith = (some: typeof inputs) => new Set(some.flatMap((input) => (input.isLeftOut ? [] : [input.nodeId])))
  const [withPicture, withAny] = [nodesWith(pictures), nodesWith(inputs)]

  const set: Record<string, Record<string, unknown>> = Object.create(null)
  for (const input of inputs) if (input.isSet) applyHandleInputOverride(set, input, settings[input.key])
  const inputKeys = new Set(inputs.map((input) => input.key))
  for (const [key, value] of Object.entries(settings)) {
    const sep = key.indexOf(":")
    if (sep >= 0 && !inputKeys.has(key)) set[key.slice(0, sep)] = { ...set[key.slice(0, sep)], [key.slice(sep + 1)]: value }
  }
  // Blank, so that it reads no other port.
  for (const input of pictures) if (input.portId && !withPicture.has(input.nodeId) && withAny.has(input.nodeId)) applyHandleInputOverride(set, input, " ")

  /** Whether an input counts as given: a picture, a port, or a Text Prompt whose words are not known. Of any other node its graph says nothing. */
  const isGiven = (input: (typeof inputs)[number]): boolean =>
    input.type === "image" ? withPicture.has(input.nodeId) : !input.isSet && !input.isLeftOut && (input.portId !== undefined || typeOf.get(input.nodeId) === "text-prompt")
  return {
    nodes: nodes.map(({ id = "", type = "", data = {}, parentId }) => ({ id, type, data: mergeNodeInputOverrides(type, data, set[id] ?? {}), parentId })),
    given: new Set(inputs.filter(isGiven).map((input) => input.id)),
  }
}
