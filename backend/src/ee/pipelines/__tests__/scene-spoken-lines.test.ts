/**
 * A scene whose shots speak: whose voice says each line, how its shots are
 * joined once a clip carries a line, and what the scene remembers of it. A voice
 * stays in step with the lips only while its own clip's sound is left as it is,
 * so such a scene is joined with every clip's own sound; a scene without a
 * spoken line keeps the join it always had.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SceneNodeData, ShotSpec } from "@nodaro/shared/pipeline"

vi.mock("../services/pipeline-animate-shot.js", () => ({ pipelineAnimateShot: vi.fn() }))
vi.mock("../services/pipeline-generate-speech.js", () => ({ pipelineGenerateSpeech: vi.fn() }))
vi.mock("../services/pipeline-lip-sync.js", () => ({ pipelineLipSync: vi.fn() }))
vi.mock("../services/pipeline-voice-change.js", () => ({ pipelineVoiceChange: vi.fn() }))
vi.mock("../services/pipeline-combine-videos.js", () => ({ pipelineCombineVideos: vi.fn() }))
vi.mock("../continuity.js", () => ({
  extractLastFrame: vi.fn(),
  extractFramesForCritic: vi.fn(),
  allocateReferenceSlots: vi.fn(async () => []),
  prepareSceneRefContext: vi.fn(async () => ({ entitiesByTypeKey: new Map() })),
}))
vi.mock("../llms/image-critic.js", () => ({ runImageCritic: vi.fn() }))
vi.mock("../llms/video-critic.js", () => ({ runVideoCritic: vi.fn() }))

import { runSceneInternalPipeline } from "../scene-internal-pipeline.js"
import type { PlannedLine } from "../shot-speech.js"
import { pipelineAnimateShot } from "../services/pipeline-animate-shot.js"
import { pipelineCombineVideos } from "../services/pipeline-combine-videos.js"
import { pipelineGenerateSpeech } from "../services/pipeline-generate-speech.js"
import { pipelineLipSync } from "../services/pipeline-lip-sync.js"
import { pipelineVoiceChange } from "../services/pipeline-voice-change.js"

/** The voice each character was matched with; a character missing here has none. */
const VOICES: Record<string, string> = { father: "voice-father", daughter: "voice-daughter" }

/** The voice rows of the characters asked for. */
const supabase = {
  from: () => {
    const query = {
      select: () => query,
      eq: () => query,
      in: async (_column: string, keys: string[]) => ({
        data: keys.map((key) => ({ entity_key: key, metadata: VOICES[key] ? { voice_match: { voice_id: VOICES[key] } } : {} })),
        error: null,
      }),
    }
    return query
  },
} as never

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pipelineAnimateShot).mockImplementation(async ({ shot, sceneNodeData }) => ({
    jobId: `job-${shot.shot_id}`,
    assetId: `clip-asset-${shot.shot_id}`,
    assetUrl: `https://r2/clip-${shot.shot_id}.mp4`,
    creditsSpent: 0,
    videoModel: sceneNodeData.video_model,
  }))
  vi.mocked(pipelineGenerateSpeech).mockImplementation(async ({ text }) => ({
    jobId: "speech", assetId: "speech-asset", assetUrl: `https://r2/${text}.mp3`, creditsSpent: 0, audioDurationSec: 2,
  }))
  vi.mocked(pipelineLipSync).mockImplementation(async ({ videoUrl }) => ({
    jobId: "lips", assetId: "lips-asset", assetUrl: videoUrl!.replace("clip-", "lips-"), creditsSpent: 0,
  }))
  vi.mocked(pipelineVoiceChange).mockImplementation(async ({ videoUrl }) => ({
    jobId: "revoice", assetId: "revoice-asset", assetUrl: videoUrl.replace("clip-", "revoiced-"), creditsSpent: 0,
  }))
  vi.mocked(pipelineCombineVideos).mockResolvedValue({ jobId: "c", assetId: "composite-asset", assetUrl: "https://r2/composite.mp4", creditsSpent: 0 })
})

function shot(id: string, line: string | null, over: Partial<ShotSpec> = {}): ShotSpec {
  return {
    shot_id: id,
    camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
    shot_intensity_kind: "dialogue_beat",
    action: "x",
    dialogue_line: line,
    duration_seconds: 5,
    motion_prompt: "x",
    start_state: "x",
    end_state: "x",
    continuity_with_previous: null,
    shot_intent: { needs_multishot_reference: false, is_loopable: false, needs_music_suppression: true, is_match_cut: false },
    visual_keyframe_prompt: `picture of ${id}`,
    keyframe_url: `https://r2/keyframe-${id}.png`,
    ...over,
  } as ShotSpec
}

function scene(videoModel: string, shots: ShotSpec[], over: Partial<SceneNodeData> = {}): SceneNodeData {
  return {
    scene_index: 1,
    description: "x",
    emotional_beat: "setup",
    duration_seconds: 10,
    shot_input_mode: "first_frame",
    cast_keys: ["father"],
    location_key: "x",
    object_keys: [],
    continuity_from_prev: "hard_cut",
    image_model: "nano-banana-2",
    video_model: videoModel,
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

async function run(data: SceneNodeData, options: { lipSyncEnabled?: boolean; plannedLines?: readonly PlannedLine[] } = {}) {
  const result = await runSceneInternalPipeline(
    { supabase, pipelineId: "p1", userId: "u1" },
    { id: "scene-1", metadata: { scene_node_data: data } },
    { mode: "parallel", lipSyncEnabled: options.lipSyncEnabled ?? true, runImageCritic: false, plannedLines: options.plannedLines },
  )
  expect(result.ok).toBe(true)
  const stored = (result.updated_metadata as { scene_node_data: SceneNodeData }).scene_node_data
  return { stored, join: vi.mocked(pipelineCombineVideos).mock.calls[0]?.[0] }
}

describe("the shots of a scene are joined with each clip's own sound once a clip speaks its line", () => {
  it("a clip whose lips were moved to the line; the scene keeps which clip that is", async () => {
    const { stored, join } = await run(scene("kling-turbo", [shot("s1", "Where were you?"), shot("s2", null)]))

    expect(join).toMatchObject({ videoUrls: ["https://r2/lips-s1.mp4", "https://r2/clip-s2.mp4"], audioMode: "keep" })
    expect(stored.shots[0]).toMatchObject({ lipsynced_url: "https://r2/lips-s1.mp4", lipsynced_asset_id: "lips-asset", has_dialogue: true })
    expect(stored.shots[1]).not.toHaveProperty("lipsynced_url")
  })

  it("a clip made to the line's own voice, by a model that moves the lips to it", async () => {
    const { stored, join } = await run(scene("seedance-2", [shot("s1", "Where were you?"), shot("s2", null)]))

    expect(pipelineLipSync).not.toHaveBeenCalled()
    expect(join).toMatchObject({ videoUrls: ["https://r2/clip-s1.mp4", "https://r2/clip-s2.mp4"], audioMode: "keep" })
    expect(stored.shots[0]).toMatchObject({ lipsynced_url: "https://r2/clip-s1.mp4", lipsynced_asset_id: "clip-asset-s1" })
    expect(stored.shots[1]).not.toHaveProperty("lipsynced_url")
  })

  it("a clip of a model that speaks the line itself", async () => {
    const { join } = await run(scene("veo3_lite", [shot("s1", "Where were you?"), shot("s2", null)]), { lipSyncEnabled: false })

    expect(join).toMatchObject({ videoUrls: ["https://r2/revoiced-s1.mp4", "https://r2/clip-s2.mp4"], audioMode: "keep" })
  })
})

describe("a scene no clip of which speaks is joined as it always was", () => {
  const join = { supabase, pipelineId: "p1", pipelineEntityId: "scene-1", userId: "u1", videoUrls: ["https://r2/clip-s1.mp4", "https://r2/clip-s2.mp4"] }

  it("no shot has a line", async () => {
    expect((await run(scene("kling-turbo", [shot("s1", null), shot("s2", null)]))).join).toEqual(join)
  })

  it("the lips are not moved to the line: lip sync is off", async () => {
    const made = await run(scene("kling-turbo", [shot("s1", "Where were you?"), shot("s2", null)]), { lipSyncEnabled: false })
    expect(made.join).toEqual(join)
    expect(made.stored.shots[0]).not.toHaveProperty("lipsynced_url")
  })

  it("the lips are not moved to the line: the lip sync failed, and an earlier run's clip is forgotten", async () => {
    vi.mocked(pipelineLipSync).mockRejectedValue(new Error("This model is currently disabled"))
    const earlier = { lipsynced_url: "https://r2/earlier.mp4", lipsynced_asset_id: "earlier-asset" }
    const made = await run(scene("kling-turbo", [shot("s1", "Where were you?", earlier), shot("s2", null)]))
    expect(made.join).toEqual(join)
    expect(made.stored.shots[0]).not.toHaveProperty("lipsynced_url")
    expect(made.stored.shots[0]).not.toHaveProperty("lipsynced_asset_id")
  })
})

describe("a scene saved with a retired model speaks as the model it is made with now", () => {
  it("a retired VEO tier says the line itself, so nothing is lip-synced", async () => {
    await run(scene("veo3", [shot("s1", "Where were you?")]))

    expect(vi.mocked(pipelineAnimateShot).mock.calls[0]?.[0]).toMatchObject({ spokenDialogue: "Where were you?" })
    expect(pipelineLipSync).not.toHaveBeenCalled()
    expect(pipelineGenerateSpeech).not.toHaveBeenCalled()
  })

  it("the first Seedance moves the lips to the voice it is given, so nothing is lip-synced", async () => {
    await run(scene("seedance", [shot("s1", "Where were you?")]))

    expect(vi.mocked(pipelineAnimateShot).mock.calls[0]?.[0]).toMatchObject({ referenceAudioUrls: ["https://r2/Where were you?.mp3"] })
    expect(pipelineLipSync).not.toHaveBeenCalled()
  })
})

describe("a line is said in the voice of the character the script gives it to", () => {
  const ASKED = "Where were you?"
  const ANSWERED = "I was at school, Dad."
  const plannedLines = [{ cast_key: "father", line: ASKED }, { cast_key: "daughter", line: ANSWERED }]
  const talk = (videoModel: string, over: Partial<SceneNodeData> = {}) =>
    scene(videoModel, [shot("s1", ASKED), shot("s2", ANSWERED)], { cast_keys: ["father", "daughter"], ...over })
  /** The voice each line was spoken in; undefined: the speech model's own. */
  const spoken = () => Object.fromEntries(vi.mocked(pipelineGenerateSpeech).mock.calls.map(([args]) => [args.text, args.voice]))

  it("where the lips are moved to the line afterwards", async () => {
    await run(talk("kling-turbo"), { plannedLines })
    expect(spoken()).toEqual({ [ASKED]: "voice-father", [ANSWERED]: "voice-daughter" })
  })

  it("where the model is given the voice", async () => {
    await run(talk("seedance-2"), { plannedLines })
    expect(spoken()).toEqual({ [ASKED]: "voice-father", [ANSWERED]: "voice-daughter" })
    expect(pipelineLipSync).not.toHaveBeenCalled()
  })

  it("where the model speaks and its clip is given the voice", async () => {
    await run(talk("veo3_lite"), { plannedLines })
    expect(vi.mocked(pipelineVoiceChange).mock.calls.map(([args]) => [args.videoUrl, args.voiceId])).toEqual([
      ["https://r2/clip-s1.mp4", "voice-father"],
      ["https://r2/clip-s2.mp4", "voice-daughter"],
    ])
  })

  it.each([
    ["listed after one who does not", ["boy", "daughter"]],
    ["not listed in the scene", []],
  ])("the one character who speaks is %s", async (_name, cast_keys) => {
    await run(scene("seedance-2", [shot("s1", ANSWERED)], { cast_keys }), { plannedLines: [plannedLines[1]!] })
    expect(spoken()).toEqual({ [ANSWERED]: "voice-daughter" })
    expect(pipelineLipSync).not.toHaveBeenCalled()
  })

  it("a character with no voice of their own is not given another's", async () => {
    const boys = [{ cast_key: "father", line: ASKED }, { cast_key: "boy", line: ANSWERED }]
    await run(talk("kling-turbo", { cast_keys: ["father", "boy"] }), { plannedLines: boys })
    expect(spoken()).toEqual({ [ASKED]: "voice-father", [ANSWERED]: undefined })

    await run(talk("veo3_lite", { cast_keys: ["father", "boy"] }), { plannedLines: boys })
    expect(vi.mocked(pipelineVoiceChange).mock.calls.map(([args]) => args.voiceId)).toEqual(["voice-father"])
  })

  it("a line the script does not have is said by the scene's first character", async () => {
    await run(talk("kling-turbo"))
    expect(spoken()).toEqual({ [ASKED]: "voice-father", [ANSWERED]: "voice-father" })
  })
})
