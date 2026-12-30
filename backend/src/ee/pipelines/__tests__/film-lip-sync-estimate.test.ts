/**
 * The lip syncs a film is estimated with are the ones its scenes run: the same
 * scene through the estimate and through the scene step, on models that speak,
 * that are given the voice and that do neither.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SceneNodeData, ShotSpec } from "@nodaro/shared/pipeline"

vi.mock("../services/pipeline-animate-shot.js", () => ({
  pipelineAnimateShot: vi.fn(async ({ shot }: { shot: { shot_id: string } }) => ({
    jobId: "j", assetId: "a", assetUrl: `https://r2/${shot.shot_id}.mp4`, creditsSpent: 0, videoModel: "m",
  })),
}))
vi.mock("../services/pipeline-generate-speech.js", () => ({
  pipelineGenerateSpeech: vi.fn(async () => ({ jobId: "j", assetId: "a", assetUrl: "https://r2/line.mp3", creditsSpent: 0, audioDurationSec: 2 })),
}))
vi.mock("../services/pipeline-lip-sync.js", () => ({
  pipelineLipSync: vi.fn(async () => ({ jobId: "j", assetId: "a", assetUrl: "https://r2/lips.mp4", creditsSpent: 0 })),
}))
vi.mock("../services/pipeline-voice-change.js", () => ({
  pipelineVoiceChange: vi.fn(async () => ({ jobId: "j", assetId: "a", assetUrl: "https://r2/revoiced.mp4", creditsSpent: 0 })),
}))
vi.mock("../services/pipeline-combine-videos.js", () => ({
  pipelineCombineVideos: vi.fn(async () => ({ jobId: "j", assetId: "a", assetUrl: "https://r2/scene.mp4", creditsSpent: 0 })),
}))
vi.mock("../continuity.js", () => ({
  extractLastFrame: vi.fn(),
  extractFramesForCritic: vi.fn(),
  allocateReferenceSlots: vi.fn(async () => []),
  prepareSceneRefContext: vi.fn(async () => ({ entitiesByTypeKey: new Map() })),
}))
vi.mock("../llms/image-critic.js", () => ({ runImageCritic: vi.fn() }))
vi.mock("../llms/video-critic.js", () => ({ runVideoCritic: vi.fn() }))
// Every price is one credit, so the estimate's lip sync line counts the runs.
vi.mock("../../billing/credits.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../billing/credits.js")>()),
  getModelCreditCostFromDB: vi.fn(async () => ({ creditCost: 1, isEnabled: true, tierRestriction: null })),
}))

import { estimateSeededPipelineCredits } from "../credits.js"
import { runSceneInternalPipeline } from "../scene-internal-pipeline.js"
import { pipelineLipSync } from "../services/pipeline-lip-sync.js"

const LINES = [{ cast_key: "father", line: "Where were you?" }, { cast_key: "daughter", line: "I was at school, Dad." }]

const SCENE = {
  scene_index: 1,
  description: "x",
  emotional_beat: "setup" as const,
  duration_seconds: 10,
  location_key: "x",
  object_keys: [],
  continuity_from_prev: "hard_cut" as const,
}

/** A film of three such scenes, in which the plan marks `speaking` as the characters who speak. */
const plan = (speaking: readonly string[], castKeys: readonly string[]) => ({
  title: "x", logline: "x", target_duration_seconds: 30, format: "short_film", output_resolution: "720p", language: "en", genre: "drama", tone: [],
  cast: ["father", "daughter"].map((key) => ({
    key, name: key, role: "supporting", visual_description: "x", voice_profile: "x", has_dialogue: speaking.includes(key), angle_count_hint: 1,
  })),
  locations: [], objects: [],
  scenes: [1, 2, 3].map((scene_index) => ({ ...SCENE, scene_index, cast_keys: [...castKeys], dialogue: LINES, narration: null, shot_count_hint: 2 })),
  beats: [], has_narrator: false, narrator_profile: null,
  music_plan: { mood: "x", bpm_target: 120, genre_hints: [] },
  global_style: { visual_style: "x", color_palette: "x", lighting: "x", camera_language: "x" },
  total_duration_seconds: 30, estimated_scene_count: 3, warnings: [],
})

/** One of the film's scenes with its shot list: each line in a shot of its own. */
const scene = (videoModel: string, castKeys: readonly string[]) => ({
  ...SCENE,
  cast_keys: [...castKeys],
  shot_input_mode: "first_frame",
  image_model: "gpt-image-2",
  video_model: videoModel,
  shots: LINES.map(({ line }, i) => ({
    shot_id: `s${i}`,
    camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
    shot_intensity_kind: "dialogue_beat",
    action: "x", dialogue_line: line, duration_seconds: 5, motion_prompt: "x", start_state: "x", end_state: "x",
    continuity_with_previous: null, shot_intent: {}, visual_keyframe_prompt: "x", keyframe_url: "https://r2/k.png",
  } as unknown as ShotSpec)),
}) as unknown as SceneNodeData

/** The voices of the characters the plan marks as speaking: nobody else is given one. */
const voicesOf = (speaking: readonly string[]) => {
  const query = {
    select: () => query,
    eq: () => query,
    in: async (_column: string, keys: string[]) => ({
      data: keys.map((key) => ({ entity_key: key, metadata: speaking.includes(key) ? { voice_match: { voice_id: `voice-${key}` } } : {} })),
      error: null,
    }),
  }
  return { from: () => query } as never
}

beforeEach(() => vi.clearAllMocks())

describe("the lip syncs of a film: estimated and run", () => {
  const models = ["kling-turbo", "seedance-2", "veo3_lite", "seedance", "veo3"]
  const casts: [string, string[], string[]][] = [
    ["both speak", ["father", "daughter"], ["father", "daughter"]],
    ["the one listed first is not marked as speaking", ["daughter"], ["father", "daughter"]],
    ["nobody is marked as speaking", [], ["father", "daughter"]],
    ["the scene lists nobody", ["father", "daughter"], []],
  ]

  it.each(models.flatMap((model) => casts.map(([name, speaking, castKeys]) => ({ model, name, speaking, castKeys }))))(
    "$model: $name",
    async ({ model, speaking, castKeys }) => {
      const made = await runSceneInternalPipeline(
        { supabase: voicesOf(speaking), pipelineId: "p1", userId: "u1" },
        { id: "scene-1", metadata: { scene_node_data: scene(model, castKeys) } },
        { mode: "parallel", lipSyncEnabled: true, runImageCritic: false, plannedLines: LINES },
      )
      expect(made.ok).toBe(true)
      const { breakdown } = await estimateSeededPipelineCredits({} as never, { plan: plan(speaking, castKeys), config: { video_model: model, lipsync_enabled: true } })

      expect(breakdown.lipSync).toBe(3 * vi.mocked(pipelineLipSync).mock.calls.length)
    },
  )
})
