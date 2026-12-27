/**
 * Random chains of nodes that end in one Generate Video node, for
 * video-run-start.test.ts on the server: each node is run by the list the one
 * before it hands on, so the number of clips is a product of what every node in
 * the chain makes, and a price has to count it before any of them has run. A
 * seed always builds the same chain, so a failure names its seed.
 *
 * The parts are those that make several items of one: a node a List runs, with
 * blank rows in it; several models, and Repeat; a split picture's layers; the
 * lists written into one text (Generate Text's items, a script's scenes, a split
 * text, a field of every record); and what hands a list on: a List's column, a
 * Collect, a Text Prompt, and the rows a wire picks.
 */
import { seeded, VIDEO_ID, type StartGraph, type StartGraphNode, type StartGraphWire } from "./video-start-graphs"

/** One output of a node: where a wire can leave from, and whether it is set to Each. */
interface Output {
  readonly id: string
  readonly pip: string | null
  readonly each?: boolean
}

type Medium = "picture" | "words"

const COLUMN = { picture: "c1", words: "c2" } as const
const COLUMNS = [{ id: "c1", handleId: "c1", name: "Picture", type: "image-url" }, { id: "c2", handleId: "c2", name: "Words", type: "text" }]
const MOST_ITEMS = 4
/** The most nodes one after the other before the video. */
const LONGEST = 3

export function randomChain(seed: number): StartGraph {
  const random = seeded(seed)
  const chance = (odds: number): boolean => random() < odds
  const upTo = (most: number): number => 1 + Math.floor(random() * most)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T

  const nodes: StartGraphNode[] = []
  const wires: StartGraphWire[] = []
  const made: Record<string, Record<string, unknown>> = {}
  let ids = 0
  let links = 0
  const link = (): string => `https://cdn.example.com/${++links}.png`
  const words = (blank = 0): string[] => Array.from({ length: upTo(MOST_ITEMS) }, (_, i) => (chance(blank) ? "" : `words ${i}`))

  /** Adds a node after the ones it reads: `reads` wires them into it. */
  const add = (type: string, data: Record<string, unknown>, reads: (id: string) => void = () => {}, result?: Record<string, unknown>): string => {
    const id = `n${++ids}`
    reads(id)
    nodes.push({ id, type, data: { label: id, ...data } })
    if (result) made[id] = result
    return id
  }
  const rowsPicked = (): Record<string, unknown> =>
    chance(0.88) ? {}
      : chance(0.5) ? { selectorMode: "range", rangeFrom: pick(["1", "2"]), rangeTo: pick(["2", "last"]) }
      : { selectorMode: "list", listExpression: pick(["1,2", "2,1", "1,1", "2", "last"]) }
  const connect = ({ id: source, pip, each }: Output, target: string, targetHandle: string): void => {
    const data = { ...(each && { outputMode: "each" }), ...rowsPicked() }
    wires.push({ id: `w${wires.length + 1}`, source, target, sourceHandle: pip, targetHandle, ...(Object.keys(data).length > 0 && { data }) })
  }

  const typedList = (medium: Medium): Output => {
    const rows = Array.from({ length: upTo(MOST_ITEMS) }, (_, i) => [chance(0.25) ? "" : link(), chance(0.25) ? "" : `words ${i}`])
    return { id: add("list", { columns: COLUMNS, rows }), pip: COLUMN[medium] }
  }
  /** What a node is run by: the output before it, and beside a typed List sometimes another. */
  const runBy = (medium: Medium, input: string, before: number) => (id: string): void => {
    if (chance(0.85)) connect(handsOn(medium, before), id, input)
    if (before === 0 && chance(0.2)) connect(typedList(medium), id, input)
  }
  const filledList = (medium: Medium, before: number): Output =>
    ({ id: add("list", { columns: COLUMNS, rows: [["", ""]] }, (id) => connect({ ...handsOn(medium, before), each: chance(0.3) }, id, `${COLUMN[medium]}_in`)), pip: COLUMN[medium] })
  const repeated = (): Record<string, unknown> => (chance(0.3) ? { repeatCount: 2 } : {})
  const picture = () => ({ generatedResults: [{ url: link() }], generatedImageUrl: link() })

  const PICTURES: ReadonlyArray<(before: number) => Output> = [
    (before) => ({ id: add("generate-image", { ...(chance(0.3) && { providers: ["nano-banana", "seedream"] }), ...repeated() }, runBy("words", "prompt", before), picture()), pip: null, each: chance(0.8) }),
    (before) => ({ id: add("modify-image", repeated(), runBy("picture", "image", before), picture()), pip: null, each: chance(0.8) }),
    (before) => {
      const maxLayers = upTo(MOST_ITEMS)
      const id = add("split-into-layers", { maxLayers }, runBy("picture", "image", before), { ...picture(), generatedLayerUrls: Array.from({ length: maxLayers }, link) })
      return chance(0.7) ? { id, pip: "layers" } : { id, pip: "base", each: true }
    },
    (before) => ({ id: add("collect", {}, (id) => { for (let i = upTo(3); i > 0; i--) connect({ ...handsOn("picture", before), each: false }, id, "in") }), pip: "out-image", each: chance(0.5) }),
    (before) => filledList("picture", before),
  ]
  const WORDS: ReadonlyArray<(before: number) => Output> = [
    (before) => ({ id: add("llm-chat", repeated(), runBy("words", "prompt", before), { generatedText: "one text" }), pip: "text", each: chance(0.8) }),
    (before) => ({ id: add("llm-chat", repeated(), runBy("words", "prompt", before), { generatedText: words().join("\n===NEXT===\n") }), pip: "items" }),
    (before) => {
      const parts = words()
      return { id: add("split-text", {}, runBy("words", "in", before), { splitResults: parts, __listResults: parts }), pip: null }
    },
    (before) => ({ id: add("generate-script", {}, runBy("words", "prompt", before), { generatedScript: { scenes: words().map((imagePrompt) => ({ imagePrompt })) } }), pip: "images" }),
    (before) => {
      const cells = words(0.3)
      const list = { extractedText: cells.filter(Boolean).join("\n"), __listResults: cells.filter(Boolean), __alignedListResults: cells }
      return chance(0.5)
        ? { id: add("extract-field", { outputType: "list" }, runBy("words", "in", before), list), pip: null, each: chance(0.8) }
        : { id: add("extract-field", {}, runBy("words", "in", before), { extractedText: "one value" }), pip: null, each: chance(0.8) }
    },
    (before) => ({ id: add("text-prompt", { text: "a fox" }, (id) => connect(handsOn("words", before), id, "variables")), pip: null }),
    (before) => filledList("words", before),
  ]
  /** The output of a chain with so many nodes before it. */
  const handsOn = (medium: Medium, before: number): Output =>
    before === 0 ? typedList(medium) : pick(medium === "picture" ? PICTURES : WORDS)(before - 1)

  const inputs = pick<ReadonlyArray<readonly [Medium, string]>>([
    [["picture", "startFrame"]],
    [["words", "prompt"]],
    [["picture", "startFrame"], ["words", "prompt"]],
    [["picture", "imageReferences"], ["words", "prompt"]],
  ])
  for (const [medium, input] of inputs) connect(handsOn(medium, upTo(LONGEST)), VIDEO_ID, input)
  nodes.push({ id: VIDEO_ID, type: "generate-video", data: { label: "Clip", prompt: "a fox" } })
  return { nodes, wires, made }
}
