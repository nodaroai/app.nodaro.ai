/**
 * The picture inputs of a published component: the nodes that whoever uses the
 * component brings an image to, a Sub-workflow Input with a picture port or an
 * Upload Image it exposes. Its saved graph does not say that they are filled (a
 * port holds nothing, an upload nothing or its creator's sample), so a price is
 * told (`pictureInputNodeIds`, ee/billing/credits.ts): some video models charge
 * less from a picture than from text.
 *
 * `empty` names the inputs a run leaves out (`ComponentHandle.id`). An Upload
 * Image left empty keeps the sample its creator saved in it, so the run still
 * starts from that. A Sub-workflow Input still brings a picture while another of
 * its picture ports is given: a run reads an empty port as the first one that
 * holds something.
 */
import { parseHandleId, type ComponentMetadata } from "@nodaro/shared/apps"

export function componentPictureInputIds(metadata: Pick<ComponentMetadata, "inputs"> | null | undefined, empty: ReadonlyArray<string> = []): ReadonlySet<string> {
  const inputs = Array.isArray(metadata?.inputs) ? metadata.inputs : []
  return new Set(inputs.filter((input) => input.type === "image" && !empty.includes(input.id)).map((input) => parseHandleId(input.id).nodeId))
}

/** The nodes that whoever uses the component brings words to: a Sub-workflow Input with a text port, or a Text Prompt it exposes. */
export function componentTextInputIds(metadata: Pick<ComponentMetadata, "inputs"> | null | undefined): ReadonlySet<string> {
  return new Set((Array.isArray(metadata?.inputs) ? metadata.inputs : []).filter((input) => input.type === "text").map((input) => parseHandleId(input.id).nodeId))
}

/**
 * The Lists among a component's own inputs, whose rows the workflow around it
 * writes: none while no component input is a List. It reaches no other List in
 * the component, whatever its creator's settings say of one.
 */
export function componentListInputIds(metadata: Pick<ComponentMetadata, "inputs"> | null | undefined, nodes: ReadonlyArray<{ readonly id?: string; readonly type?: string }>): ReadonlySet<string> {
  const inputs = new Set((Array.isArray(metadata?.inputs) ? metadata.inputs : []).map((input) => parseHandleId(input.id).nodeId))
  return new Set(nodes.flatMap((n) => (n.id && n.type === "list" && inputs.has(n.id) ? [n.id] : [])))
}
