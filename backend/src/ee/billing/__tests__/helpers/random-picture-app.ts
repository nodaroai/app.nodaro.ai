// @test-units-by-name it draws the node types that can stand between a picture and a video, and what can follow one
/**
 * Small apps drawn at random, the same one for the same seed: videos that start
 * from the pictures their user gives, by way of whatever can stand between the
 * two, run by lists of the user's and the creator's, and steps after them.
 */
import type { SimpleNode } from "../../../../services/workflow-engine/types.js"
import type { DrawnWire } from "./reserved-for-video.js"

export const PICTURE = "https://cdn.example/picture.png"

/** A sequence of numbers from 0 up to 1, the same for the same seed. */
export function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface RandomApp {
  readonly nodes: SimpleNode[]
  readonly wires: readonly DrawnWire[]
  /** The inputs it asks its user for: uploads, and Lists whose rows they write. */
  readonly uploads: readonly string[]
  readonly lists: readonly string[]
  /** The fields its user chooses, each with the values offered. */
  readonly fields: ReadonlyArray<{ readonly nodeId: string; readonly field: string; readonly allowedValues: readonly unknown[] }>
}

/**
 * `models`: the video models to draw from, each at settings where its price depends on what it starts from.
 * `blankRows`: how many of its creator's own rows hold no picture, from 0 to 1.
 */
export function randomApp(seed: number, models: ReadonlyArray<readonly [provider: string, settings: Record<string, unknown>]>, blankRows = 0.3): RandomApp {
  const next = randomFrom(seed)
  const upTo = (n: number) => Math.floor(next() * n)
  const chance = (p: number) => next() < p
  const pick = <T,>(all: readonly T[]): T => all[upTo(all.length)]!
  const shuffled = <T,>(all: readonly T[]): T[] => all.map((one) => [next(), one] as const).sort(([a], [b]) => a - b).map(([, one]) => one)
  const some = <T,>(all: readonly T[], n: number): T[] => shuffled(all).slice(0, n)

  const nodes: SimpleNode[] = []
  const wires: DrawnWire[] = []
  type Source = Pick<DrawnWire, "source" | "sourceHandle">
  const pictures: Source[] = []
  const prompts: Source[] = []
  const list = (id: string, rows: number, blank: number): SimpleNode => ({
    id, type: "list",
    data: {
      columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "r", handleId: "r", name: "Other picture", type: "image-url" }],
      rows: Array.from({ length: rows }, (_, i) => [`a fox, take ${i + 1}`, ...["q", "r"].map(() => (chance(blank) ? "" : PICTURE))]),
    },
  })

  const uploads = Array.from({ length: 1 + upTo(3) }, (_, i) => `pic${i}`)
  for (const id of uploads) {
    nodes.push({ id, type: "upload-image", data: chance(0.5) ? { url: PICTURE } : {} })
    pictures.push({ source: id, sourceHandle: "image" })
  }
  // In one app in three several lists run each video, the user's and the creator's.
  const manyLists = chance(0.33)
  const lists = Array.from({ length: manyLists ? 2 + upTo(2) : upTo(3) }, (_, i) => `rows${i}`)
  for (const id of lists) {
    const rows = list(id, 1 + upTo(5), 0.3)
    // Some pages stop at a few items, which another list may already hold.
    nodes.push(chance(0.4) ? { ...rows, data: { ...rows.data, maxItems: 2 + upTo(4) } } : rows)
    pictures.push({ source: id, sourceHandle: "q" })
    if (chance(0.4)) pictures.push({ source: id, sourceHandle: "r" })
    prompts.push({ source: id, sourceHandle: "p" })
  }
  // The creator's own.
  if (chance(0.3)) {
    nodes.push({ id: "own", type: "upload-image", data: { url: PICTURE } })
    pictures.push({ source: "own", sourceHandle: "image" })
  }
  if (manyLists || chance(0.4)) {
    nodes.push(list("shots", 2 + upTo(5), blankRows))
    pictures.push({ source: "shots", sourceHandle: "q" })
    prompts.push({ source: "shots", sourceHandle: "p" })
  }
  // What can stand between.
  if (chance(0.4)) {
    nodes.push({ id: "collect", type: "collect", data: {} })
    for (const from of some(pictures, 1 + upTo(3))) wires.push({ ...from, target: "collect", targetHandle: "in" })
    pictures.push({ source: "collect", sourceHandle: "out-image" })
  }
  // A column filled by one picture, or by another list's: with nothing in those, it is the pictures saved in it again.
  if (chance(0.3)) {
    nodes.push(list("filled", 2 + upTo(3), blankRows))
    wires.push({ ...pick(pictures), target: "filled", targetHandle: "q_in" })
    pictures.push({ source: "filled", sourceHandle: "q" })
    prompts.push({ source: "filled", sourceHandle: "p" })
  }
  if (chance(0.3)) {
    nodes.push({ id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} })
    wires.push({ ...pick(pictures), target: "send", targetHandle: "in" }, { source: "send", target: "receive", targetHandle: "in", data: { teleporter: true } })
    pictures.push({ source: "receive", sourceHandle: "out" })
  }
  // The far end of a pair with nothing behind it.
  if (chance(0.15)) {
    nodes.push({ id: "lost", type: "teleport-receive", data: {} })
    pictures.push({ source: "lost", sourceHandle: "out" })
  }
  if (chance(0.2)) {
    const member = nodes.find((n) => n.id === uploads[0])!
    nodes[nodes.indexOf(member)] = { ...member, parentId: "group" }
    nodes.push({ id: "group", type: "group", data: {} })
    pictures.push({ source: "group", sourceHandle: "out-image" })
  }

  // Prompts that come through a Text Prompt, the creator's or the user's.
  const texts: Source[] = []
  if (prompts.length > 0) for (const id of ["text", "words"].slice(0, upTo(3))) {
    nodes.push({ id, type: "text-prompt", data: { text: "{Prompt} in the snow" } })
    wires.push({ ...pick(prompts), target: id, targetHandle: "in" })
    texts.push({ source: id, sourceHandle: "text" })
  }

  const videos = Array.from({ length: 1 + upTo(manyLists ? 2 : 4) }, (_, i) => `v${i}`)
  for (const id of videos) {
    const [provider, settings] = pick(models)
    nodes.push({ id, type: "generate-video", data: { prompt: "a fox in the snow", provider, ...settings, ...(chance(0.1) && { repeatCount: 2 }), ...(chance(0.15) && { injectPrompt: false }) } })
    for (const from of some(pictures, manyLists ? 2 + upTo(4) : upTo(4))) {
      wires.push({ ...from, target: id, targetHandle: pick(["startFrame", "endFrame", "imageReferences", "prompt"]), ...(chance(0.15) && { data: { outputMode: pick(["each", "all", "last"]) } }) })
    }
    if (prompts.length > 0 && chance(0.4)) wires.push({ ...pick(prompts), target: id, targetHandle: "prompt" })
    for (const from of some(texts, upTo(3))) wires.push({ ...from, target: id, targetHandle: "prompt" })
  }
  // What follows them.
  if (chance(0.4)) {
    nodes.push({ id: "together", type: "combine-videos", data: { trimStartFrames: 0, trimEndFrames: 0 } })
    for (const id of videos) wires.push({ source: id, target: "together", sourceHandle: "video", targetHandle: "in", ...(chance(0.6) && { data: { outputMode: "all" } }) })
    if (chance(0.4)) {
      nodes.push({ id: "parts", type: "split-media", data: { chunkDuration: 5 } }, { id: "trims", type: "trim-video", data: {} })
      wires.push({ source: "together", target: "parts", sourceHandle: "video", targetHandle: "video" }, { source: "parts", target: "trims", sourceHandle: "video", targetHandle: "in", data: { outputMode: "each" } })
      if (prompts.length > 0 && chance(0.3)) wires.push({ ...pick(prompts), target: "trims", targetHandle: "in" })
    }
  }
  if (chance(0.3)) {
    nodes.push({ id: "longer", type: "loop-video", data: { repeatCount: 3 } })
    wires.push({ source: videos[0]!, target: "longer", sourceHandle: "video", targetHandle: "in" })
  }
  // A render made at Preview, whose Render final makes the first video again.
  if (chance(0.2)) {
    nodes.push(
      { id: "episode", type: "upload-video", data: { url: "https://cdn.example/episode.mp4", duration: 120 } },
      { id: "plan", type: "edit-plan", data: { mode: "tighten" } },
      { id: "render", type: "apply-edl", data: { quality: "preview" } },
      { id: "still", type: "extract-frame", data: { mode: "first" } },
    )
    wires.push(
      { source: "episode", target: "plan", sourceHandle: "video", targetHandle: "sources" },
      { source: "plan", target: "render", sourceHandle: "edl", targetHandle: "edl" },
      { source: "render", target: "still", sourceHandle: "media", targetHandle: "in" },
      { source: "still", target: videos[0]!, sourceHandle: "image", targetHandle: pick(["endFrame", "imageReferences"]) },
    )
  }

  const fields = some(videos, upTo(3)).map((nodeId) => pick([
    { nodeId, field: "resolution", allowedValues: ["480p", "720p", "1080p"] },
    { nodeId, field: "duration", allowedValues: [5, 10] },
    { nodeId, field: "provider", allowedValues: some(models, 2).map(([provider]) => provider) },
  ]))
  return { nodes: shuffled(nodes), wires: shuffled(wires), uploads, lists, fields }
}
