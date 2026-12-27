/**
 * The runs of a video and the prompt of each, as far as a graph says them before
 * the runs start: a price counts the pictures of the characters a prompt mentions.
 *
 * A prompt is composed by the run's own code: the names in it stand for what the
 * run has them stand for (`buildNodeRefMap`), and the texts are put together as
 * the run does (`computeNodePrompt`). One that waits for words is not known:
 * those the run makes, and those filled in before it starts. What such a prompt
 * may mention at most is `knownPromptMentions` in `@nodaro/render-rules`.
 */
import { computeNodePrompt } from "@nodaro/prompts/prompt-fields"
import { bringsWords, promptWiresLeftOut, type VideoRuns } from "@nodaro/render-rules"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { readPromptAffixes } from "@nodaro/shared/nodes"
import { canonicalVarName, extractReferencedLabels, isFanOutUrlItem, resolveListFanOut, resolveNodeRefs, selectListItems, type SelectorFields } from "@nodaro/shared/workflow"
import { buildNodeRefMap } from "../../services/workflow-engine/node-ref-map.js"
import { extractSourceNodeOutputAsList, heldOutputOf } from "../../services/workflow-engine/output-extractor.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, ResolvedInputs, SimpleNode } from "../../services/workflow-engine/types.js"
import { overrideInputWithListItem } from "../../workers/list-item-override.js"
import { hasText, isToCome, namesNoPlace, valueIn, type RunGraph, type VideoWire } from "./known-video-wires.js"

/** Whether lists run a video more than once. */
export const makesRuns = (runs: VideoRuns): boolean => runs.count > 1 || runs.open

/** What stands for words that are still to come: a character no text is written with. */
const TO_COME = "\uE000"
/** What stands for a picture that is still to come. */
const UNMADE = "https://to.come/picture.png"
/** The most rows read of a list the run makes: lists made of lists multiply to millions. */
const MADE_ROWS_READ_AT_MOST = 1_000
/** The most characters composed for a video, its runs together: past them its prompts are not known. */
const COMPOSED_AT_MOST = 500_000

/** One run of a video. */
export interface VideoRun {
  /** Its prompt as far as it is known. */
  readonly prompt: string
  /** Whether that is all of it: no words that are still to come stand in it. */
  readonly isWhole: boolean
  /** The row it reads of the lists. None of a video that runs once. */
  readonly row?: number
  /** Whether it starts from the item of the list that runs the video: a picture. */
  readonly fromItem: boolean
}

const labelOf = ({ type, data }: SimpleNode): string => (typeof data.label === "string" && data.label) || type
const longestOf = (texts: Iterable<string>): number => [...texts].reduce((most, { length }) => Math.max(most, length), 0)
/** The most characters a text has once each name in it stands for one of at most `longest`. */
const filledLength = (text: string, longest: number): number => text.length + (text.split("{").length - 1) * longest

/** What a node that is still to run, or to be filled in, hands on by its name. */
const outputToCome = (node: SimpleNode): NodeExecutionState => ({
  status: "completed",
  output: bringsWords(node, undefined) || PARAMETER_NODE_TYPES.has(node.type) ? { text: TO_COME, splitResults: [TO_COME] } : { imageUrl: UNMADE },
})

/**
 * What the names in `texts`, which belong to `node`, stand for. Words to come
 * stand for a node that holds nothing, whose name is left out of some texts and
 * stays in others, and for a value that names a node in its turn.
 */
function valuesByName(node: SimpleNode, texts: readonly string[], graph: RunGraph): Map<string, string> {
  const used = extractReferencedLabels(...texts)
  if (used.size === 0) return new Map()
  const isUsed = (label: string) => used.has(canonicalVarName(label))
  const nodeStates: Record<string, NodeExecutionState> = {}
  const nodes = graph.nodes.map((source) => {
    if (!isUsed(labelOf(source))) return source
    const comes = isToCome(source, graph)
    nodeStates[source.id] = comes ? outputToCome(source) : seededFromSavedData(heldOutputOf(source))
    // A List is read by its rows, whatever its state.
    return comes && source.type === "list" ? { ...source, data: { ...source.data, rows: [[TO_COME]] } } : source
  })
  /** The names of all that leads to the node: a value may name another of them than `texts` do. */
  const ofNodes = new Set<string>()
  const values = buildNodeRefMap(node.id, { nodes, edges: graph.edges, nodeStates }, (label: unknown) => {
    // A saved name of another kind is one that no text can hold.
    if (typeof label !== "string") return false
    ofNodes.add(canonicalVarName(label))
    return isUsed(label)
  })
  for (const name of used) {
    const value = values.get(name)
    if (ofNodes.has(name) && (value === undefined || [...extractReferencedLabels(value)].some((other) => ofNodes.has(other)))) values.set(name, TO_COME)
  }
  return values
}

/** `text` once for each item of the List that fills it in, as `getListFanOutForNode` does. None where they are not known. */
function filledIn(text: SimpleNode, list: SimpleNode, items: readonly string[], graph: RunGraph): readonly string[] {
  const template = String(text.data.text ?? "")
  const label = labelOf(list)
  // An item that names its own List is not followed.
  const known = items.map((item) => (extractReferencedLabels(item).has(canonicalVarName(label)) ? TO_COME : item))
  const values = valuesByName(text, [template, ...known], graph)
  const longest = longestOf(values.values())
  if (items.length * filledLength(template, Math.max(longest, ...known.map((item) => filledLength(item, longest)))) > COMPOSED_AT_MOST) return []
  return known.map((item) => resolveNodeRefs(template, new Map([...values, [label, item]])))
}

/** The texts that a list makes of a Text it fills in: by the first wire into the Text that brings more than one item. */
function textsMadeOf(text: SimpleNode, behindTexts: readonly VideoWire[], graph: RunGraph): readonly string[] {
  for (const { edge, source } of behindTexts) {
    if (edge.target !== text.id || !(source.type === "list" || source.type === "split-text") || (edge.data?.outputMode ?? "each") !== "each") continue
    if (isToCome(source, graph)) return []
    const held = source.type === "list" ? extractSourceNodeOutputAsList(source) : heldOutputOf(source)?.splitResults
    const items = selectListItems([...(held ?? [])], edge.data as SelectorFields | undefined)
    if (items.length > 1) return filledIn(text, source, items, graph)
  }
  return []
}

/** What a run makes its prompt from: the item of a list in place of all else, or the text wired to it. */
interface PromptParts {
  readonly item: string | undefined
  readonly wired: string | undefined
}

type KnownPrompt = Pick<VideoRun, "prompt" | "isWhole">

/** The prompts that `video` makes of `parts`, each composed once. */
function promptsOf(video: SimpleNode, wires: readonly VideoWire[], parts: readonly PromptParts[], graph: RunGraph): (part: PromptParts) => KnownPrompt {
  const { prompt: typed, motionPrompt, fieldMappings } = video.data
  // A prompt that another node fills in is the words of that node.
  const isFilledIn = Boolean((fieldMappings as { readonly prompt?: { readonly sourceNodeId?: unknown } } | undefined)?.prompt?.sourceNodeId)
    || wires.some(({ edge }) => edge.targetHandle === "field-prompt") || (typeof typed === "string" && typed.includes("{}"))
  const data = isFilledIn ? { ...video.data, prompt: TO_COME } : video.data
  const { prefix, suffix } = readPromptAffixes(data)
  const own = [data.prompt, motionPrompt, prefix, suffix].filter((text) => typeof text === "string")
  const texts = [...new Set(parts.flatMap(({ item, wired }) => item ?? wired ?? []))]
  const areTooLong = (longest: number): boolean => {
    const lengthOf = (all: readonly string[]) => all.reduce((sum, text) => sum + filledLength(text, longest), 0)
    return Math.max(texts.length, 1) * lengthOf(own) + lengthOf(texts) > COMPOSED_AT_MOST
  }
  const unread = () => ({ prompt: "", isWhole: false })
  if (areTooLong(0)) return unread
  const refMap = valuesByName(video, [...own, ...texts], graph)
  if (areTooLong(longestOf(refMap.values()))) return unread

  const composed = { item: new Map<string, string>(), wired: new Map<string, string>() }
  return ({ item, wired = "" }) => {
    const known = item === undefined ? composed.wired : composed.item
    const prompt = known.get(item ?? wired) ?? computeNodePrompt(video.type, data, { override: item, wired, refMap, appendWired: video.type === "generate-video" })
    known.set(item ?? wired, prompt)
    return { prompt, isWhole: !prompt.includes(TO_COME) }
  }
}

/** The nodes that hand on what is in them or wired to them: their words are not read here. */
const GATHERS: ReadonlySet<string> = new Set(["group", "collect", "router"])

/** The words that a wire on the prompt brings a run. */
function wordsOn(wire: VideoWire, row: number | undefined): string | undefined {
  const { edge, source, toCome } = wire
  const words = toCome || GATHERS.has(source.type) ? (bringsWords(source, edge.sourceHandle) ? TO_COME : undefined) : valueIn(wire, row)
  return hasText(words) && !isFanOutUrlItem(words) ? words : undefined
}

/**
 * The runs that the lists on `wires` make of a video, by the rule both engines
 * share (`resolveListFanOut`). `behindTexts` are the wires into the Texts wired
 * to it; `runsOf` says how often a wire would run the video by itself. With no
 * `graph` the prompts are not asked for, and are empty.
 */
export function knownRunsOf(
  video: SimpleNode,
  wires: readonly VideoWire[],
  behindTexts: readonly VideoWire[],
  runsOf: (wire: VideoWire) => VideoRuns | undefined,
  graph: RunGraph | undefined,
): readonly VideoRun[] {
  const leavesOut = promptWiresLeftOut(video)
  const onPrompt = wires.filter(({ edge, source }) => namesNoPlace(edge) && !leavesOut(edge.targetHandle, source))
  // Of several texts the last counts.
  const wiredOn = (row?: number) => onPrompt.flatMap((wire) => wordsOn(wire, row) ?? []).at(-1)
  const mostRows = Math.max(2, ...wires.map(({ rows }) => rows.length))
  const lists = wires.flatMap((wire) => {
    const runs = runsOf(wire)
    if (!runs || !makesRuns(runs)) return []
    const { edge: { targetHandle }, source } = wire
    const known = source.type === "text-prompt" ? (graph ? textsMadeOf(source, behindTexts, graph) : []) : wire.rows
    const length = Math.min(runs.open ? Math.max(runs.count, mostRows) : runs.count, MADE_ROWS_READ_AT_MOST)
    const unknown = runs.start === "text" || wire.comesAsWords ? TO_COME : UNMADE
    return [{ source, targetHandle, isMeasured: !runs.open, aligned: known.length > 1 ? known : Array.from({ length }, () => unknown) }]
  })
  // A Text that a List fills in makes the runs only where no list is wired itself.
  const itself = lists.filter(({ source }) => source.type !== "text-prompt")
  const running = itself.length > 0 ? itself : lists.slice(0, 1)
  // A list still to come runs the video, or, where it turns out the shorter one, a list beside it does.
  const measured = running.filter(({ isMeasured }) => isMeasured)
  const planned = (measured.length < running.length ? [running, measured] : [running]).flatMap((these) => {
    const made = resolveListFanOut(these, video.type)
    return (made?.items ?? []).map((item, run) => {
      const row = made?.rowIndices[run]
      const given: ResolvedInputs = {}
      overrideInputWithListItem(given, item, { nodeType: video.type, targetHandle: made?.targetHandle })
      return { row, fromItem: given.imageUrl !== undefined, item: given.overridePrompt, wired: wiredOn(row) }
    })
  })
  const runs = planned.length > 0 ? planned : [{ row: undefined, fromItem: false, item: undefined, wired: wiredOn() }]
  const promptOf = graph ? promptsOf(video, wires, runs, graph) : () => ({ prompt: "", isWhole: true })
  return runs.map((run) => ({ ...promptOf(run), row: run.row, fromItem: run.fromItem }))
}
