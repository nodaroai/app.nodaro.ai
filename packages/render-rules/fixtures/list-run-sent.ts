/**
 * What a run's request carries, read off the request itself, and where it
 * differs from what a case expects. The server's payloads and the editor's
 * request bodies name the parts alike, so one reading serves the tests of both.
 */
import type { CaseSent, ListRunCase } from "./list-run-cases"

type Body = Readonly<Record<string, unknown>>

/** One run as a test of either engine reports it: its request, or what a step without one makes, or why there is none. */
export interface RunReported {
  readonly body?: Body
  readonly makes?: unknown
  readonly refused?: string
}

/** The kinds of video whose `imageUrl` is the frame they start from. */
const STARTS_FROM_ITS_IMAGE = new Set(["generate-video", "image-to-video"])
/** Which part of `CaseSent` a request keeps under each of its names. */
const PART_OF: Readonly<Record<string, keyof CaseSent>> = {
  imageUrl: "image", startFrameUrl: "startFrame", endFrameUrl: "endFrame", maskUrl: "mask", maskVideoUrl: "mask",
  referenceImageUrl: "images", referenceImageUrls: "images", imageUrls: "images",
  videoUrl: "clip", foregroundUrl: "clip", referenceVideoUrls: "clips", videoUrls: "clips",
  audioUrl: "sound", referenceAudioUrls: "sounds", uploadUrlList: "sounds", audioTracks: "sounds", audioUrls: "sounds",
}
/** Values that repeat what stands elsewhere in the request, or that say who sends it. */
const LEFT_OUT = new Set(["resultCompositionKey", "userPrompt", "userId", "jobId", "nodeId", "usageLogId", "thumbnailUrl"])

/** Every value of a request with its path (`layers.0.imageUrl`). */
export function valuesOf(value: unknown, path = ""): Array<readonly [path: string, value: unknown]> {
  if (typeof value !== "object" || value === null) return value === undefined || value === null || value === "" ? [] : [[path, value]]
  return Object.entries(value).filter(([key]) => !LEFT_OUT.has(key)).flatMap(([key, held]) => valuesOf(held, path === "" ? key : `${path}.${key}`))
}
const isAddress = (value: unknown): value is string => typeof value === "string" && /^(?:https?:\/\/|data:|blob:)/.test(value)
/** An input that takes a file and got words. */
const TAKES_A_FILE = /(?:^|\.)(?:\w*Url|\w*Urls\.\d+|uploadUrlList\.\d+)$/

/** The files of a request by the part each is, and those it keeps under other names. */
function filesOf(type: string, body: Body): { parts: Partial<Record<keyof CaseSent, string[]>>; others: Record<string, unknown> } {
  const parts: Partial<Record<keyof CaseSent, string[]>> = {}
  const others: Record<string, unknown> = {}
  for (const [path, value] of valuesOf(body)) {
    const [name = ""] = path.split(".")
    const named = PART_OF[name]
    if (!isAddress(value) && !(typeof value === "string" && TAKES_A_FILE.test(path))) continue
    if (name === "prompt" || name === "text") continue
    if (!named) {
      others[path] = value
      continue
    }
    const part = named === "image" && STARTS_FROM_ITS_IMAGE.has(type) ? "startFrame" : named
    parts[part] = [...(parts[part] ?? []), String(value)]
  }
  return { parts, others }
}

const FILE_PARTS = ["startFrame", "endFrame", "image", "mask", "images", "clip", "clips", "sound", "sounds"] as const
const asList = (value: string | readonly string[] | undefined): readonly string[] => (value === undefined ? [] : typeof value === "string" ? [value] : value)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const at = (body: Body, path: string): unknown => path.split(".").reduce<unknown>((held, key) => (held as Record<string, unknown> | undefined)?.[key], body)

/** Names that only one of the engines uses for a part, with the other's. */
const SAID_AS: Readonly<Record<string, string>> = { video: "clip", "request.query": "query", "source.prompt": "prompt" }
/** A field of a request by its name in a case, under the one the engine uses for it. */
const fieldAt = (body: Body, name: string): unknown => at(body, name) ?? at(body, Object.keys(SAID_AS).find((path) => SAID_AS[path] === name) ?? name)

/** What a step that makes a list or a text of its own handed on. */
export function madeListOf(makes: unknown): readonly string[] {
  const made = (makes ?? {}) as Record<string, unknown>
  for (const key of ["combinedText", "splitResults", "pickedResults", "listResults", "__listResults"]) {
    const held = made[key]
    if (typeof held === "string") return held === "" ? [] : [held]
    if (Array.isArray(held)) return held as string[]
  }
  return []
}

/** Where one run differs from what it is to send, in words; empty when it does not. */
export function runDiffers(type: string, expected: CaseSent, run: RunReported): string[] {
  if (expected.list) return same(madeListOf(run.makes), expected.list) ? [] : [`hands on ${JSON.stringify(run.refused ?? madeListOf(run.makes))}, not ${JSON.stringify(expected.list)}`]
  if (!run.body) return [`sends nothing${run.refused ? `: ${run.refused}` : ""}`]
  const body = run.body
  const { parts, others } = filesOf(type, body)
  const named = expected.fields ?? {}
  return [
    ...(["prompt", "negative"] as const).flatMap((part) => {
      const says = body[part === "negative" ? "negativePrompt" : "prompt"]
      return expected[part] === undefined || says === expected[part] ? [] : [`${part}: ${JSON.stringify(says)}, not ${JSON.stringify(expected[part])}`]
    }),
    ...FILE_PARTS.flatMap((part) => (same(parts[part] ?? [], asList(expected[part])) ? [] : [`${part}: ${JSON.stringify(parts[part] ?? [])}, not ${JSON.stringify(asList(expected[part]))}`])),
    ...Object.entries(named).flatMap(([path, value]) => (same(fieldAt(body, path), value) ? [] : [`${path}: ${JSON.stringify(fieldAt(body, path))}, not ${JSON.stringify(value)}`])),
    ...Object.entries(others).filter(([path]) => !(path in named) && !((SAID_AS[path] ?? path) in named)).map(([path, value]) => `${path}: ${JSON.stringify(value)}, which it is not to have`),
  ]
}

/** Where the runs of a case differ from what they are to be. */
export function runsDiffer(expected: ListRunCase, runs: readonly RunReported[]): string[] {
  const type = expected.nodes.find(({ id }) => id === expected.node)!.type
  if (runs.length !== expected.runs.length) return [`${runs.length} runs, not ${expected.runs.length}`]
  return expected.runs.flatMap((sent, k) => {
    if (expected.refused?.includes(k)) return runs[k]!.body ? [`run ${k + 1} is sent`] : []
    return runDiffers(type, sent, runs[k]!).map((difference) => `run ${k + 1}, ${difference}`)
  })
}

/** The words the canvases of `list-run-generated.ts` hand out: a typed prompt, and an owl on a wire. */
const IS_OF_THE_CANVAS = /\bowls?\b|a typed fox|words of|cdn\.example\.com/
/** The part a value of a request is, by the name both engines' requests are read by; a value of its own keeps its path. */
const partOf = (type: string, path: string): string => {
  const [name = ""] = path.split(".")
  const part = PART_OF[name]
  return part === "image" && STARTS_FROM_ITS_IMAGE.has(type) ? "startFrame" : (part ?? SAID_AS[path] ?? path)
}
const shortly = (value: unknown): string => String(value).replaceAll("https://cdn.example.com/", "").replaceAll(/\s+/g, " ").replaceAll(/ (?=[,.])/g, "").trim()

/**
 * What one run carries of its canvas, as one line: every file and every word that
 * came over a wire or stood in the node, by the part of the request it is in. A
 * step without a request says what it hands on; a run that sends none of it, or
 * is refused, says "nothing".
 * The settings of a node are no part of it: each engine writes its own defaults.
 */
export function saysOf(type: string, run: RunReported): string {
  if (!run.body) {
    const made = run.refused === undefined ? madeListOf(run.makes) : []
    return made.some(Boolean) ? `makes ${made.map(shortly).join(" + ")}` : "nothing"
  }
  const parts = new Map<string, string[]>()
  for (const [path, value] of valuesOf(run.body)) {
    if (typeof value !== "string" || !(path === "prompt" || IS_OF_THE_CANVAS.test(value))) continue
    const part = partOf(type, path)
    parts.set(part, [...(parts.get(part) ?? []), shortly(value)])
  }
  const said = [...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([part, values]) => `${part}=${values.join("+")}`)
  return said.length > 0 ? said.join(" ") : "nothing"
}
