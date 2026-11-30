// @registry-enumerates every node type, model and priced id is a name a run may be told by
import { LLM_MODELS } from "@nodaro/shared/llm-models"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { NODE_RUN_ROUTES } from "@nodaro/shared/nodes"
import { JOB_LANE_CLASSES } from "../../lib/concurrency-lanes/registry.js"
import { jobTypesOfKind } from "../../lib/job-media-kind.js"
import { RESOLVED_MODEL_OF_JOB } from "../../lib/job-resolved-model.js"
import { NODE_REGISTRY } from "../../lib/node-registry.js"
import { supabase } from "../../lib/supabase.js"
import { STATIC_CREDIT_COSTS } from "../billing/credits.js"
import { readAll } from "./paged-read.js"

/**
 * What a run may be told by. A run's kind and its model are kept as a request
 * said them, and a request is written by somebody: a name goes into the days
 * (migration 871), to the assistant and to the warehouse only when the app's
 * own lists have it. Anything else is "other": a new name of ours is put on a
 * list, never learned from what runs say.
 */

export const OTHER_NAME = "other"
const UNKNOWN_NAME = "unknown"

/** Kinds no list has: the messages and calls the days count, what is run as one, and what a route makes a run of by itself. */
const OWN_KINDS = [
  "copilot-turn", "pipeline-call", "component", "use-case",
  "ai-writer-stream", "cast-swap-face-mask", "character-llm-caption", "character-portrait-approval", "creature-llm-caption", "image-edit", "image-overlay-suggest", "llm-chat-stream", "location-llm-caption",
  "object-llm-caption", "prompt-wizard:analyze", "prompt-wizard:enhance", "prompt-wizard:generate", "recast", "recast-candidates", "recast-revise", "ugc-finish", "ugc-segments",
] as const
/** Models no list has: what a model is on its provider's side, one that was offered once, and how a run is told to choose one. */
const OWN_MODELS = [
  "beeble", "claude", "eleven_english_sts_v2", "eleven_multilingual_sts_v2", "eleven_multilingual_ttv_v2", "eleven_ttv_v3", "fast", "flux-pro", "gemini", "grok-upscale", "grounded-sam", "ideogram-reframe", "mixed",
  "mixed-fast", "pro", "roop", "sam-3", "sam-3.1", "seedance", "seedance-2-extend", "seedream-5-5-layer-decomposition", "smart", "topaz/video-upscale", "veo",
] as const
/** Who served a run, as the platform itself writes it. */
const LANES = [
  "kie", "fal", "replicate", "elevenlabs", "elevenlabs-direct", "heygen", "alternate", "anthropic", "google", "direct-anthropic", "direct-gemini", "ffmpeg", "text-models",
] as const

/** A price of one size or length is a price of its model: "kling:10s" is kling's. */
const baseOf = (price: string): string => price.split(":")[0] ?? price

/** A job's own name: "video-generation:trim-video" is trim-video. */
const jobOf = (lane: string): string => lane.slice(lane.indexOf(":") + 1)

function collect(): readonly string[] {
  const models = Object.values(MODEL_CATALOG).flatMap((m) => [m.id, ...(typeof m.dataValue === "string" ? [m.dataValue] : [])])
  const kinds = [
    ...NODE_REGISTRY.map((n) => n.type), ...Object.keys(NODE_RUN_ROUTES), ...Object.keys(RESOLVED_MODEL_OF_JOB), ...Object.keys(JOB_LANE_CLASSES).map(jobOf),
    ...jobTypesOfKind("image"), ...jobTypesOfKind("video"), ...jobTypesOfKind("audio"),
  ]
  const all = [...models, ...LLM_MODELS.map((m) => m.id), ...Object.keys(STATIC_CREDIT_COSTS).map(baseOf), ...kinds, ...OWN_KINDS, ...OWN_MODELS, ...LANES]
  return [...new Set(all.filter((name) => name !== ""))]
}

let listed: readonly string[] | null = null

/** Every name the app's own lists have. Worked out when it is first asked for: the prices are complete by then. */
export function listedNames(): readonly string[] {
  listed ??= collect()
  return listed
}

/** What the days are counted by: the lists, and what has a price in the database. */
export async function namesToCount(): Promise<readonly string[]> {
  const priced = await readAll({ source: "model_pricing", select: "model_identifier", order: ["model_identifier"] })
  return [...new Set([...listedNames(), ...priced.flatMap((r) => (typeof r.model_identifier === "string" ? [baseOf(r.model_identifier)] : []))])]
}

export interface Names {
  readonly kinds: ReadonlySet<string>
  readonly models: ReadonlySet<string>
}

/** A name as it may be told. */
export const named = (names: ReadonlySet<string>, name: string): string => (name === UNKNOWN_NAME || names.has(name) ? name : OTHER_NAME)

interface CountedNames {
  readonly kinds?: readonly string[]
  readonly models?: readonly string[]
}

const withLists = (counted: CountedNames | null): Names => ({
  kinds: new Set([...listedNames(), ...(counted?.kinds ?? [])]),
  models: new Set([...listedNames(), ...(counted?.models ?? [])]),
})

/** The names that may be told now: the lists, and what the days were counted by. Where those cannot be read, the lists alone: what a screen shows is asked for again. */
export async function readNames(): Promise<Names> {
  const { data, error } = await supabase.rpc("analytics_names")
  return withLists(error ? null : (data as CountedNames | null))
}

/** The same for what is kept: without all of them a name would be kept as another's for good. */
export async function readAllNames(): Promise<Names> {
  const { data, error } = await supabase.rpc("analytics_names")
  if (error) throw new Error(`[analytics] the names a run may be told by could not be read: ${error.message}`)
  return withLists(data as CountedNames | null)
}
