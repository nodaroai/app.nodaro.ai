// @test-units-by-name gives the units whose job writes more than one picture, clip or sound a row of their own
/**
 * What one run of each node type leaves on the server: a small finished job of
 * it, read as a run reads it (`buildNodeOutputFromJobData`), or the output
 * itself for a node that runs without a job. For the tests that run a node
 * several times and count what its outputs run after it.
 */
import { COMPOSER_PLAN_MAP } from "@nodaro/shared/models"

import { NODE_REGISTRY } from "../../../lib/node-registry.js"
import { buildNodeOutputFromJobData } from "../output-extractor.js"
import type { NodeOutput } from "../types.js"
import jsonProducers from "./fixtures/json-producer-run-outputs.json"

type Data = Record<string, unknown>

export interface OneRun {
  readonly output: NodeOutput
  /** The settings that make a run of the node leave this. */
  readonly data: Data
}

export const picture = (name: string | number = 1) => `https://cdn.example.com/${name}.png`
const clip = (name: string | number = 1) => `https://cdn.example.com/${name}.mp4`
const sound = "https://cdn.example.com/1.mp3"
/** Two lines, so a List's column that takes it has two rows. */
const words = "one line\nand another"

const JOB_OF: Readonly<Record<string, Data>> = {
  image: { imageUrl: picture() },
  video: { videoUrl: clip() },
  audio: { audioUrl: sound },
  text: { text: words },
}
/** The nodes whose job writes something else than one value of the medium they are listed under. */
const JOBS: Readonly<Record<string, Data>> = {
  "camera-switch": { json: { segments: [] }, transcript: { words: [] } },
  "clip-pack": { videoUrl: clip(1), clips: [{ url: clip(1) }, { url: clip(2) }], json: [{ segments: [] }, { segments: [] }] },
  "content-recipe": { json: { beats: [] }, text: words },
  "episode-chapters": { text: words, json: [{ title: "Hello" }, { title: "Goodbye" }] },
  "episode-trailer": { videoUrl: clip(1), formats: [{ format: "9:16", url: clip(1) }, { format: "1:1", url: clip(2) }], json: { segments: [] } },
  "forced-alignment": { alignment: [{ word: "one", start: 0, end: 1 }], text: words },
  "generate-script": { script: { scenes: [{ imagePrompt: "a fox" }, { imagePrompt: "a bear" }] } },
  "llm-chat": { generatedText: "a fox\n===NEXT===\na bear" },
  "pro-3d-render": { videoUrl: clip(), scenePlan: { layers: [] } },
  "save-to-storage": { url: clip(), type: "video" },
  "segment-objects": { imageUrl: picture(), objects: [picture(1), picture(2)] },
  "speaker-layout": { videoUrl: clip(), json: { segments: [] } },
  "tighten-episode": { videoUrl: clip(), json: { segments: [] } },
  "site-capture": { url: "https://example.com", stills: [{ url: picture(1) }, { url: picture(2) }] },
  "split-into-layers": { imageUrl: picture(), layers: [picture(1), picture(2)], layerData: [{ name: "fox" }, { name: "snow" }] },
}
/** The nodes that run without a job of their own, or whose job is put together elsewhere. */
const OUTPUTS: Readonly<Record<string, NodeOutput>> = {
  "combine-text": { text: words },
  component: { text: words },
  composite: { plan: { planType: "composite", layers: [] } },
  "image-critic": { approved: true, score: 9, feedback: "well lit" },
  "qa-check": { approved: true, reason: "well lit" },
  router: { text: "routed", activeRoutes: ["a"], routeOutputs: { a: words } },
  "split-text": { text: "a fox", splitResults: ["a fox", "a bear"], listResults: ["a fox", "a bear"] },
  "sub-workflow": { text: words },
  "ugc-clips": { listResults: ["ticket 1", "ticket 2", "ticket 3"], ugcOutputs: { clips: "ticket 1", "plan-out": "{}", transcript: "a fox" } },
  "ugc-script": { json: { clips: [] }, ugcOutputs: { plan: { clips: [] } } } as unknown as NodeOutput,
  "webhook-output": { text: "sent", webhookSuccess: true },
}
/** The settings that ask one run for the two items its job has here. */
const SETTINGS: Readonly<Record<string, Data>> = {
  "clip-pack": { count: 2 },
  "collection-read": { limit: 2 },
  "competitor-read": { limit: 2 },
  "episode-trailer": { formats: ["9:16", "1:1"] },
  "inspiration-read": { limit: 2 },
  router: { routes: [{ id: "a", name: "a", active: true }] },
  "segment-objects": { objects: ["fox", "snow"] },
  "shot-cuts": { frames: true },
  "social-search": { pickTop: 2 },
  "split-into-layers": { maxLayers: 2 },
  "telegram-channel-feed": { limit: 2 },
}
/** The scrapers of posts write the first one's own text and picture beside the list. */
const FEATURED: Readonly<Record<string, NodeOutput>> = {
  "instagram-scrape": { text: "First", imageUrl: picture() },
  "meta-ads-scrape": { text: "Ad one", imageUrl: picture() },
}
const POSTS = ["facebook-post", "instagram-post", "linkedin-post", "publish-social", "telegram-post", "tiktok-post", "x-post", "youtube-upload"]
const ENTITIES = ["character", "creature", "face", "location", "object"]

function* oneRuns(): Generator<readonly [string, OneRun]> {
  const ofJob = (type: string, row: Data): readonly [string, OneRun] => [type, { output: buildNodeOutputFromJobData(row, type), data: SETTINGS[type] ?? {} }]
  for (const { type, outputType } of NODE_REGISTRY) if (Object.hasOwn(JOB_OF, outputType)) yield ofJob(type, JOB_OF[outputType]!)
  for (const [type, { planField }] of Object.entries(COMPOSER_PLAN_MAP)) yield ofJob(type, { [planField]: { layers: [] } })
  for (const type of POSTS) yield ofJob(type, { platformPostId: "1", platformPostUrl: "https://example.com/post/1" })
  for (const type of ENTITIES) yield ofJob(type, JOB_OF.image!)
  for (const [type, row] of Object.entries(JOBS)) yield ofJob(type, row)
  for (const [type, output] of Object.entries(OUTPUTS)) yield [type, { output, data: SETTINGS[type] ?? {} }]
  for (const [key, output] of Object.entries(jsonProducers as unknown as Record<string, NodeOutput>)) {
    const [type, kind] = key.split(":") as [string, string | undefined]
    const data = kind ? { outputType: kind === "url-list" ? "list" : kind } : SETTINGS[type] ?? {}
    yield [key, { output: { ...output, ...FEATURED[type] }, data }]
  }
}

/** By node type, or `type:kind` for a node whose settings say what kind of value a run leaves. */
export const ONE_RUN: ReadonlyMap<string, OneRun> = new Map(oneRuns())
export const typeOfRun = (key: string): string => key.split(":")[0]!
