/**
 * The wires a node leaves out of its prompt. A source the author placed in the
 * prompt by its name (`{Label}`) must not reach it a second time by its wire,
 * and with Inject Prompt off no wired source does. Generate Image and Generate
 * Video hold the same rule for their negative prompt (Inject Negative).
 *
 * One rule for both engines' input resolvers and for what a price reads off the
 * graph (`video-run-start.ts`): a wire left out brings the node nothing,
 * whatever it carries.
 */
import { canonicalVarName, extractReferencedLabels } from "@nodaro/shared/workflow"

interface WiredSource {
  readonly id: string
  readonly type?: string | null
  readonly data?: unknown
}

const NEGATIVE_PROMPT_NODES: ReadonlySet<string> = new Set(["generate-image", "generate-video"])

/** The name a prompt calls a node by: its label, else its type. */
function nameOf(source: WiredSource): string {
  const label = (source.data as { readonly label?: unknown } | null | undefined)?.label
  return (typeof label === "string" && label) || source.type || source.id
}

/**
 * Whether `consumer` leaves out a wire that lands on this input from this
 * source. `promptField` is the field its prompt is typed in: `prompt`, or a
 * node's own (`promptPlacementField`, which the caller knows).
 */
export function promptWiresLeftOut(
  consumer: { readonly type?: string | null; readonly data?: unknown },
  promptField = "prompt",
): (targetHandle: string | null | undefined, source: WiredSource) => boolean {
  const data = (consumer.data ?? {}) as Readonly<Record<string, unknown>>
  const placed = extractReferencedLabels(data[promptField] as string | undefined, data.negativePrompt as string | undefined)
  const leavesOut = (injects: unknown, source: WiredSource) => injects === false || placed.has(canonicalVarName(nameOf(source)))
  return (targetHandle, source) => {
    if (targetHandle === "prompt") return leavesOut(data.injectPrompt, source)
    return targetHandle === "negative" && NEGATIVE_PROMPT_NODES.has(consumer.type ?? "") && leavesOut(data.injectNegative, source)
  }
}
