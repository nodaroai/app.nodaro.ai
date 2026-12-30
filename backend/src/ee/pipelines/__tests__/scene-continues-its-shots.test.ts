// @test-units-by-name names no node type: it prices the video models' reference-video rows by id
/**
 * A scene that continues its shots (`shot_input_mode: "video_continuation"`),
 * from the scene runner down to the job each shot holds and queues: the first
 * shot is made from its keyframe, each shot that names an earlier one from that
 * shot's clip, at the price of a run with that reference video. A scene that
 * cannot be finished is refused before anything of it is made.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import type { SceneNodeData, ShotSpec } from "@nodaro/shared/pipeline"

vi.mock("../services/_run-worker-job.js", () => ({ runPipelineWorkerJob: vi.fn() }))
vi.mock("../services/pipeline-generate-speech.js", () => ({ pipelineGenerateSpeech: vi.fn() }))
vi.mock("../services/pipeline-lip-sync.js", () => ({ pipelineLipSync: vi.fn() }))
vi.mock("../services/pipeline-voice-change.js", () => ({ pipelineVoiceChange: vi.fn() }))
vi.mock("../services/pipeline-combine-videos.js", () => ({ pipelineCombineVideos: vi.fn() }))
vi.mock("../continuity.js", () => ({
  extractLastFrame: vi.fn(),
  extractFramesForCritic: vi.fn(),
  allocateReferenceSlots: vi.fn(),
  prepareSceneRefContext: vi.fn(async () => ({ entitiesByTypeKey: new Map() })),
}))
vi.mock("../llms/image-critic.js", () => ({ runImageCritic: vi.fn() }))
vi.mock("../llms/video-critic.js", () => ({ runVideoCritic: vi.fn() }))
// The price rows of the code, and every clip 5 s long.
vi.mock("../../billing/credits.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../billing/credits.js")>()
  return {
    ...orig,
    getModelCreditBaseCost: async (id: string) => ({ creditCost: orig.STATIC_CREDIT_COSTS[id]!, isEnabled: true, tierRestriction: null }),
  }
})
vi.mock("../../../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/app-settings.js")>()),
  getAppSettings: vi.fn(async () => ({ cost_markup_percent: 10, service_margin_percent: {} })),
}))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: vi.fn(async () => 5),
  probeVideoSource: vi.fn(async () => ({ width: 1280, height: 720 })),
}))

import { allocateReferenceSlots, extractFramesForCritic, extractLastFrame } from "../continuity.js"
import { runImageCritic } from "../llms/image-critic.js"
import { runVideoCritic } from "../llms/video-critic.js"
import { runSceneInternalPipeline } from "../scene-internal-pipeline.js"
import { runPipelineWorkerJob, type RunPipelineWorkerJobArgs } from "../services/_run-worker-job.js"
import { pipelineCombineVideos } from "../services/pipeline-combine-videos.js"
import { pipelineGenerateSpeech } from "../services/pipeline-generate-speech.js"
import { pipelineLipSync } from "../services/pipeline-lip-sync.js"

/** One clip job as it was held and queued. */
interface Made {
  jobName: string
  priceId: string
  held: number | undefined
  payload: Record<string, unknown>
}
const made: Made[] = []

beforeEach(() => {
  vi.clearAllMocks()
  made.length = 0
  vi.mocked(allocateReferenceSlots).mockResolvedValue([])
  vi.mocked(runPipelineWorkerJob).mockImplementation(async (args: RunPipelineWorkerJobArgs) => {
    made.push({
      jobName: args.jobName,
      priceId: args.modelIdentifier,
      held: args.creditOverride,
      payload: args.buildPayload(`job-${made.length + 1}`, "log"),
    })
    const n = made.length
    return { jobId: `job-${n}`, assetId: `asset-${n}`, assetUrl: `https://r2/clip-${n}.mp4`, creditsSpent: 0 }
  })
  vi.mocked(extractLastFrame).mockImplementation(async ({ videoUrl }) => ({
    assetId: "frame-asset",
    url: videoUrl.replace("clip-", "last-frame-").replace(".mp4", ".png"),
  }))
  vi.mocked(pipelineCombineVideos).mockResolvedValue({ jobId: "c", assetId: "composite", assetUrl: "https://r2/composite.mp4", creditsSpent: 0 })
  vi.mocked(pipelineGenerateSpeech).mockImplementation(async ({ text }) => ({
    jobId: "s", assetId: "speech", assetUrl: `https://r2/${text.replaceAll(" ", "-")}.mp3`, creditsSpent: 0, audioDurationSec: 2,
  }))
})

function shot(id: string, over: Partial<ShotSpec> = {}): ShotSpec {
  return {
    shot_id: id,
    camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
    shot_intensity_kind: "establishing_shot",
    action: `action of ${id}`,
    dialogue_line: null,
    duration_seconds: 5,
    motion_prompt: `motion of ${id}`,
    start_state: "a",
    end_state: "b",
    continuity_with_previous: null,
    shot_intent: { needs_multishot_reference: false, is_loopable: false, needs_music_suppression: true, is_match_cut: false },
    visual_keyframe_prompt: `picture of ${id}`,
    keyframe_url: `https://r2/keyframe-${id}.png`,
    keyframe_asset_id: `keyframe-asset-${id}`,
    ...over,
  } as ShotSpec
}

function scene(shots: ShotSpec[], over: Partial<SceneNodeData> = {}): SceneNodeData {
  return {
    scene_index: 1,
    description: "x",
    emotional_beat: "setup",
    duration_seconds: 10,
    shot_input_mode: "video_continuation",
    cast_keys: [],
    location_key: "x",
    object_keys: [],
    continuity_from_prev: "hard_cut",
    image_model: "nano-banana-2",
    video_model: "seedance-2",
    shots,
    scene_anchor_keyframe: null,
    generated_keyframes: [],
    generated_clips: [],
    composite_video: null,
    last_frame: null,
    scene_audio_track: null,
    ...over,
  } as SceneNodeData
}

type Options = Parameters<typeof runSceneInternalPipeline>[2]
const parallel: Options = { mode: "parallel", lipSyncEnabled: true, runImageCritic: false }
const sequential: Options = { mode: "sequential", lipSyncEnabled: true, runImageCritic: true }

const run = (data: SceneNodeData, options: Options = parallel, ctx: Record<string, unknown> = {}) =>
  runSceneInternalPipeline({ supabase: {} as never, pipelineId: "p1", userId: "u1", ...ctx }, { id: "scene-1", metadata: { scene_node_data: data } }, options)

describe("a scene that continues its shots", () => {
  it.each([["parallel", parallel], ["sequential", sequential]] as const)(
    "set to %s: the first shot is made from its keyframe, the next from the first one's clip",
    async (_name, options) => {
      const result = await run(scene([shot("s1"), shot("s2", { extends_shot_id: "s1", duration_seconds: 8 })]), options)

      expect(result).toMatchObject({ ok: true, composite_video_url: "https://r2/composite.mp4" })
      expect(made).toHaveLength(2)
      expect(made[0]!.payload).toMatchObject({ provider: "seedance-2", imageUrl: "https://r2/keyframe-s1.png", duration: 5 })
      expect(made[0]!.payload).not.toHaveProperty("referenceVideoUrls")
      expect(made[0]!.priceId).toBe(buildVideoCreditModelIdentifier("seedance-2", 5, undefined, "image-to-video"))
      expect(made[0]!.held).toBeUndefined()

      expect(made[1]!.payload).toMatchObject({
        provider: "seedance-2",
        imageUrl: "https://r2/last-frame-1.png",
        referenceVideoUrls: ["https://r2/clip-1.mp4"],
        refVideoDurationsSec: [5],
        duration: 8,
      })
      expect(made[1]!.payload.prompt).toMatch(/^action of s2 Continue seamlessly/)
      // 62.5 × (5 s of clip 1 + its own 8) = 812.5 → 813, plus 10%.
      expect(made[1]!.held).toBe(895)
      expect(vi.mocked(pipelineCombineVideos).mock.calls[0]![0].videoUrls).toEqual(["https://r2/clip-1.mp4", "https://r2/clip-2.mp4"])
    },
  )

  it("makes a later shot that names none fresh, from its own keyframe, and goes on from the shot named, wherever it is", async () => {
    const result = await run(scene([
      shot("s1"),
      shot("s2", { extends_shot_id: "s1" }),
      shot("s3", { continuity_with_previous: "same coat" }),
      shot("s4", { extends_shot_id: "s2" }),
    ]), sequential)

    expect(result.ok).toBe(true)
    expect(made.map((m) => m.payload.imageUrl)).toEqual([
      "https://r2/keyframe-s1.png",
      "https://r2/last-frame-1.png",
      "https://r2/keyframe-s3.png",
      "https://r2/last-frame-2.png",
    ])
    expect(made.map((m) => m.payload.referenceVideoUrls)).toEqual([undefined, ["https://r2/clip-1.mp4"], undefined, ["https://r2/clip-2.mp4"]])
    // The fresh shot goes on from nothing, so it has no frame of the shot before it to match.
    expect(vi.mocked(allocateReferenceSlots).mock.calls[2]![0].priorLastFrame).toBeNull()
    expect(runImageCritic).not.toHaveBeenCalled()
  })

  it("does not judge the keyframe of a shot that is not made from it", async () => {
    const result = await run(scene([shot("s1"), shot("s2", { extends_shot_id: "s1", continuity_with_previous: "same coat" })]), sequential)
    expect(result.ok).toBe(true)
    expect(runImageCritic).not.toHaveBeenCalled()
  })

  it("speaks each line in its own shot: the voice is made first, once, and goes with both kinds of shot", async () => {
    const voices = { select: () => voices, eq: () => voices, in: async () => ({ data: [{ entity_key: "hero", metadata: { voice_match: { voice_id: "Adam" } } }], error: null }) }
    const result = await run(
      scene([shot("s1", { dialogue_line: "line one" }), shot("s2", { extends_shot_id: "s1", dialogue_line: "line two" })], { cast_keys: ["hero"] }),
      parallel,
      { supabase: { from: () => voices } },
    )
    expect(result.ok).toBe(true)
    expect(made.map((m) => m.payload.referenceAudioUrls)).toEqual([["https://r2/line-one.mp3"], ["https://r2/line-two.mp3"]])
    expect(pipelineGenerateSpeech).toHaveBeenCalledTimes(2)
    expect(pipelineLipSync).not.toHaveBeenCalled()
  })

  it("runs a scene saved on a retired Seedance model as the model it became", async () => {
    const result = await run(scene([shot("s1"), shot("s2", { extends_shot_id: "s1" })], { video_model: "seedance" }))
    expect(result.ok).toBe(true)
    expect(made[1]!.payload).toMatchObject({ provider: "seedance-2-mini", referenceVideoUrls: ["https://r2/clip-1.mp4"] })
    // 12.5 × (5 + 5) = 125, plus 10%.
    expect(made[1]!.held).toBe(138)
  })

  it("sends the critic's advice with the second try of a continued shot, beside what the shot does", async () => {
    vi.mocked(extractFramesForCritic).mockImplementation(async ({ videoUrl }) => ({
      frameUrls: ["https://r2/first.png", videoUrl.replace("clip-", "last-frame-").replace(".mp4", ".png")],
      lastFrameAssetId: "critic-frame",
    }) as never)
    const verdict = (ok: boolean) => ({
      verdict: { verdict: ok ? "pass" : "fail", prompt_adherence_score: ok ? 9 : 2, continuity_score: 9, identified_action: "walks", issues: ok ? [] : [{ severity: "blocking", category: "wrong_action", description: "walks", suggested_fix: "Make her run." }] },
      llmCallId: "llm",
    }) as never
    vi.mocked(runVideoCritic).mockResolvedValueOnce(verdict(true)).mockResolvedValueOnce(verdict(false)).mockResolvedValueOnce(verdict(true))

    const result = await run(scene([shot("s1"), shot("s2", { extends_shot_id: "s1" })]), parallel, { stageId: "stage-7" })
    expect(result.ok).toBe(true)
    expect(made).toHaveLength(3)
    expect(made[2]!.payload).toMatchObject({ imageUrl: "https://r2/last-frame-1.png", referenceVideoUrls: ["https://r2/clip-1.mp4"] })
    expect(made[2]!.payload.prompt).toMatch(/^action of s2/)
    expect(made[2]!.payload.prompt).toContain("Make her run.")
    expect(made[2]!.held).toBe(688)
  })
})

describe("a scene whose shots cannot go on from the clip they name", () => {
  const talks = { dialogue_line: "a line" }
  it.each([
    ["the model takes no clip", scene([shot("s1", talks), shot("s2", { ...talks, extends_shot_id: "s1" })], { video_model: "kling-turbo" }), "s2:video_model_cannot_continue_a_clip"],
    ["the model's own extend is not offered to a film", scene([shot("s1", talks), shot("s2", { ...talks, extends_shot_id: "s1" })], { video_model: "veo3_lite" }), "s2:video_model_cannot_continue_a_clip"],
    ["a shot names a later one", scene([shot("s1", { ...talks, extends_shot_id: "s2" }), shot("s2", talks)]), "s1:continues_no_earlier_shot"],
    ["a shot names itself", scene([shot("s1", talks), shot("s2", { ...talks, extends_shot_id: "s2" })]), "s2:continues_no_earlier_shot"],
    ["a shot names one the scene does not have", scene([shot("s1", talks), shot("s2", { ...talks, extends_shot_id: "gone" })]), "s2:continues_no_earlier_shot"],
  ])("%s: refused before anything is made, naming the shot", async (_name, data, why) => {
    for (const options of [parallel, sequential]) {
      const result = await run(data, options)
      expect(result).toEqual({ ok: false, reason: `animate_failed:video_continuation:${why}` })
    }
    expect(runPipelineWorkerJob).not.toHaveBeenCalled()
    expect(pipelineGenerateSpeech).not.toHaveBeenCalled()
  })

  it.each(["kling-turbo", "seedance-2"])("on %s a scene set to continue whose shots name none is made side by side, each from its keyframe", async (videoModel) => {
    const result = await run(scene([shot("s1"), shot("s2")], { video_model: videoModel }))
    expect(result.ok).toBe(true)
    expect(made.map((m) => m.payload.imageUrl)).toEqual(["https://r2/keyframe-s1.png", "https://r2/keyframe-s2.png"])
    expect(extractLastFrame).not.toHaveBeenCalled()
  })
})
