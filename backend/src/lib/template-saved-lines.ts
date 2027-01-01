/**
 * A template's voices as its listing reads them: what an AI text node wrote for
 * one is saved in the template, so the voice is listed at that line, not at the
 * most the node could ever write.
 *
 * For a template only. An app's user brings words of their own, so an app keeps
 * the bound (`llmScriptChars`). A line written again can be longer: a graph with
 * an AI text node is listed as an estimate already (`estimated_credits_is_estimate`).
 */
import type { ExposedTextCaps } from "./speech-estimate.js"
import { LLM_TEXT_NODE_TYPES } from "./llm-node-output-cap.js"

/** The setting of Text to Speech that holds a text of its own. */
const OWN_TEXT = "directText"

type GraphNode = { readonly id?: string; readonly type?: string; readonly data?: Record<string, unknown> }
type GraphEdge = { readonly source?: string; readonly target?: string; readonly sourceHandle?: string | null; readonly targetHandle?: string | null }

/** Whether a wire writes the voice's own text when it runs. */
function isMapped(data: Record<string, unknown>): boolean {
  const mappings = data.fieldMappings
  return !!mappings && typeof mappings === "object" && OWN_TEXT in mappings
}

/** The longest line an AI text node holds from its last run: its text, or each of them where it ran once a row. */
function savedLineOf(data: Record<string, unknown>): string | undefined {
  const lines = [data.generatedText, ...(Array.isArray(data.__listResults) ? data.__listResults : [])]
    .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
  return lines.reduce<string | undefined>((longest, line) => (longest === undefined || line.length > longest.length ? line : longest), undefined)
}

/**
 * The graph with every such voice holding its saved line as its own text. Left
 * as it is: a voice that speaks a text of its own, one whose text is an input or
 * is mapped, one with several wires into its text (the run keeps one of them),
 * and one whose AI text node holds no line yet. The wires stay, so a step still
 * runs as often as they say.
 */
export function withSavedLines<N extends GraphNode>(nodes: ReadonlyArray<N>, edges: ReadonlyArray<GraphEdge> | undefined, caps: ExposedTextCaps = {}): N[] {
  if (!edges || !nodes.some((n) => n.type === "text-to-speech")) return [...nodes]
  const byId = new Map(nodes.map((n) => [n.id, n] as const))
  const wiresInto = new Map<string, GraphEdge[]>()
  for (const e of edges) {
    if (!e.target || (e.targetHandle != null && e.targetHandle !== "prompt")) continue
    const into = wiresInto.get(e.target)
    if (into) into.push(e)
    else wiresInto.set(e.target, [e])
  }
  return nodes.map((n) => {
    if (n.type !== "text-to-speech" || !n.id) return n
    const data = n.data ?? {}
    const speaksItsOwn = data.textSource === "direct" && typeof data[OWN_TEXT] === "string" && data[OWN_TEXT].trim().length > 0
    if (speaksItsOwn || isMapped(data) || Object.hasOwn(caps, `${n.id}:${OWN_TEXT}`)) return n
    const into = wiresInto.get(n.id) ?? []
    const writer = into.length === 1 ? byId.get(into[0]!.source) : undefined
    if (!writer || !LLM_TEXT_NODE_TYPES.has(writer.type ?? "")) return n
    const line = savedLineOf(writer.data ?? {})
    return line === undefined ? n : { ...n, data: { ...data, textSource: "direct", [OWN_TEXT]: line } }
  })
}
