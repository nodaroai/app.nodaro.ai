import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// SPEECH_LENGTH_PRICING_ENABLED, read at call time by the estimator: off (today's
// arithmetic) for every test but the flag-on describe at the end.
const flag = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/config.js")>()
  return { ...orig, speechLengthPricingEnabled: () => flag.on }
})
// The REAL price table (getChargedPriceTable / chargedCredits) over no
// model_pricing rows and no markup, so every price is STATIC_CREDIT_COSTS.
vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) }) },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: vi.fn().mockResolvedValue({ cost_markup_percent: 0 }) }))
// Mock path matches what `../credits.js` (the SUT) imports, NOT relative to
// this test file's own location — same convention as the sibling
// `services/__tests__/pipeline-generate-*.test.ts` suites. Only the single
// lookups are stubbed (the pre-markup one with the code's own rows); the table
// is the real one.
vi.mock("../../billing/credits.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../billing/credits.js")>()
  return {
    ...orig,
    getModelCreditCostFromDB: vi.fn(),
    getModelCreditBaseCost: async (id: string) => ({ creditCost: orig.STATIC_CREDIT_COSTS[id]!, isEnabled: true, tierRestriction: null }),
  }
})

import { buildLipSyncCreditId, buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { getModelCreditCostFromDB, STATIC_CREDIT_COSTS } from "../../billing/credits.js"
import { estimateSeededPipelineCredits, estimateSceneAnimationCredits } from "../credits.js"
import { PIPELINE_LIP_SYNC_PROVIDER } from "../shot-lip-sync-price.js"

// Mirrors the real STATIC_CREDIT_COSTS entries (ee/billing/credits.ts) for
// the identifiers this estimator is expected to resolve. Values are copied
// as fixed test constants (not imported) so this test doesn't silently drift
// if the real pricing table changes — a real repricing SHOULD change what
// the real resolver returns, not this mock.
const MOCK_CREDIT_COSTS: Record<string, number> = {
  "gpt-image-2": 1, // default keyframe image model (IMAGE_MODEL_ROLE_DEFAULTS.general)
  "kling-turbo:5s": 11, // default video model, snapped to the 5s tier
  "kling-turbo:10s": 21, // same model, snapped to the 10s tier
  "elevenlabs-turbo": 2, // fixed TTS identifier (no config override exists)
  "suno-v6": 3, // pipeline-level Suno identifier runMusicTimeline reserves (DEFAULT_SUNO_MODEL)
  "kling-3-omni:frame-refs:5s:720p:audio": 61, // a shot sent as a frame with reference images
  [buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, 5)]: 7, // the lip sync of a 5 s shot
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getModelCreditCostFromDB).mockImplementation(async (modelIdentifier: string) => {
    const creditCost = MOCK_CREDIT_COSTS[modelIdentifier]
    if (creditCost === undefined) {
      throw new Error(`estimateSeededPipelineCredits queried an unmocked identifier: "${modelIdentifier}"`)
    }
    return { creditCost, isEnabled: true, tierRestriction: null }
  })
})

// ─── Fixture builders ───────────────────────────────────────────────────────

function makeScene(overrides: {
  sceneIndex: number
  shotCountHint?: number
  durationSeconds?: number
  dialogueLines?: number
  /** Characters per dialogue line (default: a short label). */
  lineLength?: number
}) {
  const { sceneIndex, shotCountHint = 1, durationSeconds = 5, dialogueLines = 0, lineLength } = overrides
  return {
    scene_index: sceneIndex,
    description: `Scene ${sceneIndex}`,
    emotional_beat: "setup" as const,
    duration_seconds: durationSeconds,
    cast_keys: [],
    location_key: "loc_main",
    object_keys: [],
    dialogue: Array.from({ length: dialogueLines }, (_, i) => ({
      cast_key: "hero",
      line: lineLength === undefined ? `Scene ${sceneIndex} line ${i + 1}` : "a".repeat(lineLength),
    })),
    narration: null,
    continuity_from_prev: "hard_cut" as const,
    shot_count_hint: shotCountHint,
  }
}

/** A character of the plan; one marked as speaking gets a voice before the shots are made. */
function castMember(key: string, speaks: boolean) {
  return {
    key,
    name: key,
    role: "supporting" as const,
    visual_description: "x",
    voice_profile: "x",
    has_dialogue: speaks,
    angle_count_hint: 1,
    expression_set_hint: [],
  }
}

type Shot = { sec: number; from?: number }
const shotId = (n: number) => `shot_0${n}`
/** A scene as a caller seeds it; `from`: the number of the shot each goes on from. */
const readyScene = (shots: Shot[], over: Record<string, unknown> = {}) => ({
  scene_index: 1,
  description: "x",
  emotional_beat: "setup",
  duration_seconds: shots.reduce((sum, s) => sum + s.sec, 0),
  shot_input_mode: "video_continuation",
  cast_keys: [],
  location_key: "loc_main",
  object_keys: [],
  continuity_from_prev: "hard_cut",
  image_model: "gpt-image-2",
  video_model: "seedance-2",
  shots: shots.map(({ sec, from }, i) => ({
    shot_id: shotId(i + 1),
    camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
    shot_intensity_kind: "establishing_shot",
    action: "x",
    dialogue_line: null,
    duration_seconds: sec,
    motion_prompt: "x",
    start_state: "x",
    end_state: "x",
    continuity_with_previous: null,
    shot_intent: {},
    visual_keyframe_prompt: "x",
    ...(from ? { extends_shot_id: shotId(from) } : {}),
  })),
  ...over,
})

/** 6 scenes / 1 shot each / 4 dialogue lines (scenes 1-4), 30s total. */
function makeSixScenePlan() {
  return {
    title: "Test Film",
    logline: "A test film for the seeded-run estimator.",
    target_duration_seconds: 30,
    format: "short_film" as const,
    output_resolution: "720p" as const,
    language: "en",
    genre: "drama" as const,
    tone: ["hopeful" as const],
    cast: [castMember("hero", true)],
    locations: [],
    objects: [],
    scenes: [
      makeScene({ sceneIndex: 1, dialogueLines: 1 }),
      makeScene({ sceneIndex: 2, dialogueLines: 1 }),
      makeScene({ sceneIndex: 3, dialogueLines: 1 }),
      makeScene({ sceneIndex: 4, dialogueLines: 1 }),
      makeScene({ sceneIndex: 5 }),
      makeScene({ sceneIndex: 6 }),
    ],
    beats: [],
    has_narrator: false,
    narrator_profile: null,
    music_plan: { mood: "hopeful", bpm_target: 120, genre_hints: ["orchestral"] },
    global_style: {
      visual_style: "cinematic",
      color_palette: "warm",
      lighting: "natural",
      camera_language: "handheld",
    },
    total_duration_seconds: 30,
    estimated_scene_count: 6,
    warnings: [],
  }
}

describe("estimateSeededPipelineCredits", () => {
  it("computes a full breakdown for a 6-scene / 1-shot / 4-dialogue-line / music-on plan", async () => {
    const result = await estimateSeededPipelineCredits({} as never, {
      plan: makeSixScenePlan(),
      config: { music_enabled: true, lipsync_enabled: true, video_model: "kling-turbo" },
    })

    expect(Object.keys(result.breakdown).sort()).toEqual(
      ["animation", "keyframes", "lipSync", "music", "pipelineUpfront", "speech"].sort(),
    )

    // 6 shots (shot_count_hint summed) × gpt-image-2 (1cr default image model)
    expect(result.breakdown.keyframes).toBe(6 * 1)
    // 6 shots × kling-turbo:5s (11cr) — each scene's 5s duration / 1 shot = 5s/shot
    expect(result.breakdown.animation).toBe(6 * 11)
    // 4 dialogue lines × elevenlabs-turbo (2cr)
    expect(result.breakdown.speech).toBe(4 * 2)
    // The same 4 lines, each lip-synced to its 5 s shot (kling-turbo makes no speech)
    expect(result.breakdown.lipSync).toBe(4 * 7)
    // pipeline-level Suno track
    expect(result.breakdown.music).toBe(3)
    // estimateUpfrontCredits(auto, 30s, music on, first_last default):
    // 300 (baseline) + 40 (music) + 30 (editor) + 30 (final merge) + 50 (cohesion)
    //   + 20cr × max(5, ceil(30/4)=8) shots (video critic) = 610
    expect(result.breakdown.pipelineUpfront).toBe(610)

    const expectedTotal = Object.values(result.breakdown).reduce((sum, credits) => sum + credits, 0)
    expect(result.totalCredits).toBe(expectedTotal)
    // The other lines come from MOCK_CREDIT_COSTS, which is deliberately frozen
    // at its own fixed values — only the pipelineUpfront line tracks real code.
    expect(result.totalCredits).toBe(610 + 6 + 66 + 8 + 28 + 3)
  })

  it("zeroes the music line (and skips the Suno lookup) when config.music_enabled is false", async () => {
    const result = await estimateSeededPipelineCredits({} as never, {
      plan: makeSixScenePlan(),
      config: { music_enabled: false, lipsync_enabled: true, video_model: "kling-turbo" },
    })

    expect(result.breakdown.music).toBe(0)
    expect(getModelCreditCostFromDB).not.toHaveBeenCalledWith("suno-v6")
    // Same as above minus the 40cr music allocation: 610 - 40 = 570
    expect(result.breakdown.pipelineUpfront).toBe(570)
    expect(result.totalCredits).toBe(570 + 6 + 66 + 8 + 28 + 0)
  })

  it("sums shot_count_hint (not scene count) for keyframes and animation", async () => {
    const plan = {
      ...makeSixScenePlan(),
      scenes: [
        makeScene({ sceneIndex: 1, shotCountHint: 2, durationSeconds: 10 }), // 5s/shot
        makeScene({ sceneIndex: 2, shotCountHint: 3, durationSeconds: 15 }), // 5s/shot
        makeScene({ sceneIndex: 3, shotCountHint: 1, durationSeconds: 5 }), // 5s/shot
      ],
    }

    const result = await estimateSeededPipelineCredits({} as never, {
      plan,
      config: { video_model: "kling-turbo" },
    })

    // 3 scenes but 6 total shots (2 + 3 + 1) — must NOT be read as "3 keyframes".
    expect(result.breakdown.keyframes).toBe(6 * 1)
    expect(result.breakdown.animation).toBe(6 * 11)
  })

  it("defaults image_model/video_model when config omits them entirely", async () => {
    const result = await estimateSeededPipelineCredits({} as never, {
      plan: makeSixScenePlan(),
      config: {},
    })

    expect(getModelCreditCostFromDB).toHaveBeenCalledWith("gpt-image-2")
    expect(getModelCreditCostFromDB).toHaveBeenCalledWith("kling-turbo:5s")
  })
})

// Seam 3 (decided 2026-10-06): scene-internal-pipeline runs ONE text-to-speech
// job per dialogue line (ShowrunnerPlanSchema caps a line at 200 characters), so
// every line is its own job at the floor. The estimate is therefore the SUM of
// per-line prices through the one estimator — never the price of the joined text.
describe("estimateSeededPipelineCredits — speech by length while the flag is on", () => {
  beforeEach(() => {
    flag.on = true
  })
  afterEach(() => {
    flag.on = false
  })

  it("sums one floor-priced job per line on turbo's unit row — not the joined text's started hundreds", async () => {
    // Three scenes (the schema's minimum), 10 lines of 150 characters in all.
    const plan = {
      ...makeSixScenePlan(),
      scenes: [
        makeScene({ sceneIndex: 1, dialogueLines: 4, lineLength: 150 }),
        makeScene({ sceneIndex: 2, dialogueLines: 3, lineLength: 150 }),
        makeScene({ sceneIndex: 3, dialogueLines: 3, lineLength: 150 }),
      ],
    }
    const result = await estimateSeededPipelineCredits({} as never, { plan, config: { music_enabled: false, lipsync_enabled: false, video_model: "kling-turbo" } })
    const unit = STATIC_CREDIT_COSTS["elevenlabs-turbo:per-100-chars"]!
    // 10 lines × 8 units × 2 = 160; the joined 1,500 characters would be 15 × 2 = 30.
    expect(result.breakdown.speech).toBe(10 * 8 * unit)
    expect(result.breakdown.speech).toBe(160)
    // The flat row is not consulted on this branch.
    expect(getModelCreditCostFromDB).not.toHaveBeenCalledWith("elevenlabs-turbo")
    // The other lines are untouched by the flag.
    expect(result.breakdown.keyframes).toBe(3)
    expect(result.breakdown.animation).toBe(3 * 11)
  })

  it("a plan with no dialogue has a zero speech line and reads no speech price", async () => {
    const plan = { ...makeSixScenePlan(), scenes: [makeScene({ sceneIndex: 1 }), makeScene({ sceneIndex: 2 }), makeScene({ sceneIndex: 3 })] }
    const result = await estimateSeededPipelineCredits({} as never, { plan, config: { music_enabled: false, video_model: "kling-turbo" } })
    expect(result.breakdown.speech).toBe(0)
  })
})

// A shot made from an earlier shot's clip holds that clip's seconds beside its
// own (`continuedShotCredits`), so a scene set to continue its shots is
// estimated from its shots, at the prices the animate step holds them at.
describe("estimateSeededPipelineCredits — a scene that continues its shots", () => {
  beforeEach(() => {
    vi.mocked(getModelCreditCostFromDB).mockImplementation(async (id: string) => ({ creditCost: STATIC_CREDIT_COSTS[id]!, isEnabled: true, tierRestriction: null }))
  })

  /** What a shot of `sec` seconds made from its own keyframe costs, before markup. */
  const fresh = (model: string, sec: number) => STATIC_CREDIT_COSTS[buildVideoCreditModelIdentifier(model, sec, undefined, "image-to-video")]!

  /** The animation line of a plan of three scenes of two 5 s shots on seedance-2, `first` seeded for scene 1. */
  const animationOf = async (first: unknown, config: Record<string, unknown> = { video_model: "seedance-2" }) => {
    const plan = { ...makeSixScenePlan(), scenes: [1, 2, 3].map((sceneIndex) => makeScene({ sceneIndex, shotCountHint: 2, durationSeconds: 10 })) }
    const others = [2, 3].map((sceneIndex) => ({ sceneIndex, sceneNodeData: readyScene([{ sec: 5 }, { sec: 5 }], { shot_input_mode: "first_frame", scene_index: sceneIndex }) }))
    const result = await estimateSeededPipelineCredits({} as never, { plan, scenes: [{ sceneIndex: 1, sceneNodeData: first }, ...others], config })
    return result.breakdown.animation
  }

  it("counts the seconds of the clip each continued shot is made from; the first shot is a normal one", async () => {
    const normal = fresh("seedance-2", 5)
    expect(await animationOf(readyScene([{ sec: 5 }, { sec: 5 }], { shot_input_mode: "first_frame" }))).toBe(6 * normal)
    // The second shot: 62.5 × (the first one's 5 s + its own 5 s).
    expect(await animationOf(readyScene([{ sec: 5 }, { sec: 5, from: 1 }]))).toBe(5 * normal + 625)
  })

  it("goes by each shot's own length, and by the seconds a short shot really renders", async () => {
    const rest = 4 * fresh("seedance-2", 5)
    // 8 s on from a clip of 5 s: 62.5 × 13 (812.5, rounded up). Then 5 s on from that clip of 8 s,
    // held as any run with a reference longer than itself: at the clip's length, 62.5 × (8 + 8).
    expect(await animationOf(readyScene([{ sec: 5 }, { sec: 8, from: 1 }, { sec: 5, from: 2 }]))).toBe(rest + fresh("seedance-2", 5) + 813 + 1000)
    // A planned 2 s renders 4: 62.5 × (4 + 4).
    expect(await animationOf(readyScene([{ sec: 2 }, { sec: 2, from: 1 }]))).toBe(rest + fresh("seedance-2", 2) + 500)
  })

  it("prices the scene on its own model, a retired one as the model it became", async () => {
    // 12.5 × (5 + 5) on Mini, whatever the film's own pick is.
    expect(await animationOf(readyScene([{ sec: 5 }, { sec: 5, from: 1 }], { video_model: "seedance" }))).toBe(4 * fresh("seedance-2", 5) + fresh("seedance-2-mini", 5) + 125)
  })

  it("such a scene's lines are not lip-synced: its own model takes the voice, whatever the film's model does", async () => {
    const spoken = (sceneIndex: number) => makeScene({ sceneIndex, shotCountHint: 2, durationSeconds: 10, dialogueLines: 1 })
    const plan = { ...makeSixScenePlan(), scenes: [spoken(1), spoken(2), spoken(3)] }
    const first = { sceneIndex: 1, sceneNodeData: readyScene([{ sec: 5 }, { sec: 5, from: 1 }]) }
    const lipSync = async (scenes: unknown) => (await estimateSeededPipelineCredits({} as never, { plan, scenes: scenes as never, config: { video_model: "kling-turbo", lipsync_enabled: true } })).breakdown.lipSync!
    const each = STATIC_CREDIT_COSTS[buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, 5)]!
    expect(await lipSync([])).toBe(3 * each)
    expect(await lipSync([first])).toBe(2 * each)
  })

  it("a ready scene that continues nothing is priced on its own model too", async () => {
    const own = readyScene([{ sec: 5 }, { sec: 5 }], { shot_input_mode: "first_frame", video_model: "kling-turbo" })
    expect(await animationOf(own)).toBe(4 * fresh("seedance-2", 5) + 2 * fresh("kling-turbo", 5))
  })

  it.each([
    ["the scene's model takes no clip, so the scene is not made", readyScene([{ sec: 5 }, { sec: 5, from: 1 }], { video_model: "kling-turbo" })],
    ["a shot names none that comes before it, so the scene is not made", readyScene([{ sec: 5, from: 2 }, { sec: 5 }])],
    ["no shot of the scene names another", readyScene([{ sec: 5 }, { sec: 5 }])],
    ["the scene is not one the film would take", { shots: "none" }],
  ])("stays with the plan when %s", async (_name, first) => {
    expect(await animationOf(first)).toBe(6 * fresh("seedance-2", 5))
  })
})

// A spoken line is lip-synced after its shot is made (services/pipeline-lip-sync.ts), unless the shot's model
// speaks it or takes the voice itself. The step sends the line with silence up to the end of the shot's clip, so it
// is held, and estimated, at the longer of the two.
describe("estimateSeededPipelineCredits — lip sync", () => {
  beforeEach(() => {
    vi.mocked(getModelCreditCostFromDB).mockImplementation(async (id: string) => ({ creditCost: STATIC_CREDIT_COSTS[id]!, isEnabled: true, tierRestriction: null }))
  })

  /** What the film's Lip Sync model costs for `sec` seconds of audio, by the rule every Lip Sync run is priced by. */
  const forAudioOf = (sec: number) => STATIC_CREDIT_COSTS[buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, sec)]!

  /** Three scenes of one `shotSec` shot, two of them with the line `line`, said by `speaker`; lip sync on. */
  const estimateOf = async (config: Record<string, unknown>, film?: Parameters<typeof estimateAsSent>[1]) => estimateAsSent({ lipsync_enabled: true, ...config }, film)
  /** The same film with its settings as they are given. */
  const estimateAsSent = async (
    config: Record<string, unknown>,
    { line = "Not today.", shotSec = 5, scenes, speaker = "hero", cast }: { line?: string; shotSec?: number; scenes?: unknown; speaker?: string; cast?: ReturnType<typeof castMember>[] } = {},
  ) => {
    const spoken = (sceneIndex: number) => ({ ...makeScene({ sceneIndex, durationSeconds: shotSec }), dialogue: [{ cast_key: speaker, line }] })
    const plan = { ...makeSixScenePlan(), ...(cast ? { cast } : {}), scenes: [spoken(1), spoken(2), makeScene({ sceneIndex: 3, durationSeconds: shotSec })] }
    return (await estimateSeededPipelineCredits({} as never, { plan, config, ...(scenes ? { scenes: scenes as never } : {}) })).breakdown
  }

  it("each line at the length of its shot, as the model renders it", async () => {
    expect((await estimateOf({ video_model: "kling-turbo" })).lipSync).toBe(2 * forAudioOf(5))
    // Kling Turbo renders 5 or 10 seconds: a planned 8 s is a clip of 10.
    expect((await estimateOf({ video_model: "kling-turbo" }, { shotSec: 8 })).lipSync).toBe(2 * forAudioOf(10))
  })

  it("a line that outlasts its shot at the time it takes to say, slower in Japanese", async () => {
    // 200 characters, the most a line holds: 17 seconds at 12 a second, 50 at 4.
    expect((await estimateOf({ video_model: "kling-turbo" }, { line: "a".repeat(200) })).lipSync).toBe(2 * forAudioOf(17))
    expect((await estimateOf({ video_model: "kling-turbo" }, { line: "あ".repeat(200) })).lipSync).toBe(2 * forAudioOf(50))
    expect(forAudioOf(50)).toBeGreaterThan(forAudioOf(5))
  })

  it("a film that names no model is estimated on the one its shots are", async () => {
    expect((await estimateOf({})).lipSync).toBe(2 * forAudioOf(5))
  })

  it.each([
    ["speaks the line itself", "veo3_lite"],
    ["speaks the line itself", "kling-3.0"],
    ["moves the lips to the voice it is given", "seedance-2"],
  ])("nothing for a shot whose model %s (%s)", async (_why, video_model) => {
    expect((await estimateOf({ video_model })).lipSync).toBe(0)
  })

  // A model that is given the voice moves the lips to it. A character the script does not mark as speaking
  // has none to give, so such a line is lip-synced once its shot is made.
  it.each([
    ["is not marked as speaking", [castMember("hero", false)]],
    ["is not in the cast", [castMember("someone_else", true)]],
  ])("a line of a character who %s, also on a model that takes a voice", async (_why, cast) => {
    expect((await estimateOf({ video_model: "seedance-2" }, { cast })).lipSync).toBe(2 * forAudioOf(5))
    expect((await estimateOf({ video_model: "veo3_lite" }, { cast })).lipSync).toBe(0)
  })

  it("nothing on such a model for the one who speaks, whoever is listed first", async () => {
    expect((await estimateOf({ video_model: "seedance-2" }, { speaker: "mother", cast: [castMember("boy", false), castMember("mother", true)] })).lipSync).toBe(0)
  })

  it("a film started from ready scenes goes by each scene's own model", async () => {
    const ready = (sceneIndex: number, video_model: string) => ({
      sceneIndex,
      sceneNodeData: readyScene([{ sec: 5 }], { scene_index: sceneIndex, shot_input_mode: "first_frame", video_model }),
    })
    expect((await estimateOf({}, { scenes: [ready(1, "veo3_lite"), ready(2, "veo3_lite")] })).lipSync).toBe(0)
    expect((await estimateOf({ video_model: "seedance-2" }, { scenes: [ready(1, "kling-turbo"), ready(2, "seedance-2")] })).lipSync).toBe(forAudioOf(5))
    // Saved with a tier that is made as VEO 3.1 Lite now, which speaks the line itself.
    expect((await estimateOf({ video_model: "kling-turbo" }, { scenes: [ready(1, "veo3"), ready(2, "kling-turbo")] })).lipSync).toBe(forAudioOf(5))
  })

  it.each([
    ["off", { lipsync_enabled: false }],
    ["not named", {}],
    ["null", { lipsync_enabled: null }],
  ])("nothing with lip sync %s, and no price is asked for", async (_choice, choice) => {
    const breakdown = await estimateAsSent({ video_model: "kling-turbo", ...choice })
    expect(breakdown.lipSync).toBe(0)
    expect(breakdown.speech).toBeGreaterThan(0)
    expect(vi.mocked(getModelCreditCostFromDB).mock.calls.map(([id]) => id).filter((id) => id.startsWith(PIPELINE_LIP_SYNC_PROVIDER))).toEqual([])
  })
})

describe("estimateSceneAnimationCredits", () => {
  // Regression for a reviewer-caught divide-by-zero: `duration_seconds /
  // shot_count_hint` is `Infinity` when shot_count_hint is 0, which would
  // otherwise be handed to `buildVideoCreditModelIdentifier` and throw.
  // `ShowrunnerPlanSchema` currently enforces shot_count_hint >= 1 (so this
  // can't happen via the validated `estimateSeededPipelineCredits(plan, ...)`
  // path today), but the guard is unconditional defense-in-depth — exercised
  // directly here, bypassing plan validation entirely, exactly because a
  // real `ShowrunnerPlanSchema.parse` call would reject a 0 before this
  // function's own code ever ran.
  it("contributes 0 credits and does not throw for a scene with shot_count_hint: 0", async () => {
    const credits = await estimateSceneAnimationCredits(
      { duration_seconds: 5, shot_count_hint: 0 },
      "kling-turbo",
    )

    expect(credits).toBe(0)
    expect(getModelCreditCostFromDB).not.toHaveBeenCalled()
  })

  it("still prices a normal scene (sanity check around the guard)", async () => {
    const credits = await estimateSceneAnimationCredits(
      { duration_seconds: 5, shot_count_hint: 1 },
      "kling-turbo",
    )

    expect(credits).toBe(11)
    expect(getModelCreditCostFromDB).toHaveBeenCalledWith("kling-turbo:5s")
  })

  it("prices a Kling 3 Omni shot for a frame with reference images beside it, as most of its shots are sent", async () => {
    expect(await estimateSceneAnimationCredits({ duration_seconds: 10, shot_count_hint: 2 }, "kling-3-omni")).toBe(2 * 61)
  })
})
