import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// The content check's mark (lib/content-check-mark.ts): unset, so a failed job's stage error is its
// own and nothing reads the settings or the check's record here (once set: poll-job-failure-text.test.ts).
vi.mock("../../../../lib/content-check-mark.js", () => ({ replacementsMark: async () => "unset" }))
import type { SceneNodeData, ShotSpec } from "@nodaro/shared/pipeline"

vi.mock("../../../../lib/queue.js", () => ({
  videoQueue: { add: vi.fn().mockResolvedValue(undefined) },
}))
// P14: the worker-lane payer read — personal in these hermetic worlds.
vi.mock("../../pipeline-payer.js", () => ({
  getPipelineBillingContext: vi.fn(async (_sb: unknown, _pid: string, userId: string) => ({ payer: "user", userId })),
}))

// The real price rows, with the service that holds them stubbed.
vi.mock("../../../billing/credits.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../../billing/credits.js")>()
  return {
    ...orig,
    getModelCreditBaseCost: async (id: string) => ({ creditCost: orig.STATIC_CREDIT_COSTS[id]!, isEnabled: true, tierRestriction: null }),
    // As charged here: the row plus the deployment's 10%.
    getModelCreditCostFromDB: async (id: string) => ({ creditCost: Math.ceil(orig.STATIC_CREDIT_COSTS[id]! * 1.1), isEnabled: true, tierRestriction: null }),
    checkRunSetCredits: vi.fn(async (_userId: string, required: number) => ({ sufficient: true, required, available: null })),
    CreditsService: {
      checkCredits: vi.fn().mockResolvedValue({ allowed: true }),
      reserveCredits: vi.fn().mockResolvedValue({
        usageLogId: "log-animate-1",
        creditsReserved: 22,
        watermark: false,
      }),
    },
  }
})
// A continuation measures the clip it continues before it is priced: 5 s of a 16:9 clip here.
const probeMediaDuration = vi.hoisted(() => vi.fn(async (_url: string): Promise<number> => 5))
const probeVideoSource = vi.hoisted(() => vi.fn(async (_url: string) => ({ width: 1280, height: 720 })))
vi.mock("../../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration,
  probeVideoSource,
}))
vi.mock("../../../../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/app-settings.js")>()),
  getAppSettings: vi.fn(async () => ({ cost_markup_percent: 10, service_margin_percent: {} })),
}))

import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { videoDefaultResolution } from "@nodaro/shared/models"
import { videoQueue } from "../../../../lib/queue.js"
import { CreditsService, checkRunSetCredits } from "../../../billing/credits.js"
import { pipelineAnimateShot } from "../pipeline-animate-shot.js"

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

function makeShot(overrides: Partial<ShotSpec> = {}): ShotSpec {
  return {
    shot_id: "shot_01",
    camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
    shot_intensity_kind: "establishing_shot",
    action: "Hero walks down hallway",
    dialogue_line: null,
    duration_seconds: 5,
    motion_prompt: "slow dolly forward",
    start_state: "hero at hallway entrance",
    end_state: "hero mid-stride",
    continuity_with_previous: null,
    shot_intent: {
      needs_multishot_reference: false,
      is_loopable: false,
      needs_music_suppression: true,
      is_match_cut: false,
    },
    visual_keyframe_prompt: "Wide shot of dim hallway, hero in silhouette",
    ...overrides,
  } as ShotSpec
}

function makeSceneNodeData(overrides: Partial<SceneNodeData> = {}): SceneNodeData {
  return {
    scene_index: 1,
    description: "Opening scene",
    emotional_beat: "anticipation",
    duration_seconds: 8,
    shot_input_mode: "first_frame",
    cast_keys: ["hero"],
    location_key: "hallway",
    object_keys: [],
    continuity_from_prev: "hard_cut",
    image_model: "nano-banana-pro",
    video_model: "kling",
    shots: [makeShot()],
    scene_anchor_keyframe: null,
    generated_keyframes: [],
    generated_clips: [],
    composite_video: null,
    last_frame: null,
    scene_audio_track: null,
    ...overrides,
  } as SceneNodeData
}

function makeSupabaseMock(opts: {
  jobStates: Array<Record<string, unknown>>
  assetRow?: { id: string } | null
  /** Collects each inserted job row. */
  inserted?: Array<Record<string, unknown>>
}) {
  let pollIdx = 0
  const supabase = {
    from: vi.fn().mockImplementation((table: string) => {
      if (table === "jobs") {
        return {
          insert: (row: Record<string, unknown>) => {
            opts.inserted?.push(row)
            return {
              select: () => ({
                single: async () => ({ data: { id: "anim-job-1" }, error: null }),
              }),
            }
          },
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                const idx = Math.min(pollIdx, opts.jobStates.length - 1)
                pollIdx += 1
                return { data: opts.jobStates[idx], error: null }
              },
            }),
          }),
        }
      }
      if (table === "assets") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: opts.assetRow ?? null, error: null }),
              }),
            }),
          }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        }
      }
      throw new Error(`Unmocked table: ${table}`)
    }),
  }
  return supabase as never
}

async function runUntilSettled<T>(p: Promise<T>, stepMs = 3500, maxSteps = 30): Promise<T> {
  for (let i = 0; i < maxSteps; i++) {
    let settled = false
    p.then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(stepMs)
    await Promise.resolve()
    if (settled) break
  }
  return p
}

describe("pipelineAnimateShot", () => {
  it("a shot whose video model an admin switched off is refused before any row — the switch is on the base row, the shot is priced under a composite id", async () => {
    const { __resetModelSwitchForTests } = await import("../../../../lib/model-switch.js")
    __resetModelSwitchForTests(["kling"])
    try {
      const supabase = makeSupabaseMock({ jobStates: [{ status: "completed", output_data: { videoUrl: "https://r2/anim.mp4" } }] })
      await expect(
        runUntilSettled(pipelineAnimateShot({
          supabase, pipelineId: "p1", pipelineEntityId: "scene-1", userId: "u1", shot: makeShot(),
          sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_frame", video_model: "kling" }), startFrameUrl: "https://r2/kf.png",
        })),
      ).rejects.toThrow("This model is currently disabled")
      expect(CreditsService.checkCredits).not.toHaveBeenCalled()
      expect(CreditsService.reserveCredits).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
    } finally {
      __resetModelSwitchForTests()
    }
  })

  it("a video shot the credit check refuses as model_disabled is refused with the check's sentence, before any row", async () => {
    vi.mocked(CreditsService.checkCredits).mockResolvedValueOnce({ allowed: false, code: "model_disabled", error: "This model is currently disabled" } as never)
    const supabase = makeSupabaseMock({ jobStates: [{ status: "completed", output_data: { videoUrl: "https://r2/anim.mp4" } }] })
    await expect(
      runUntilSettled(pipelineAnimateShot({
        supabase, pipelineId: "p1", pipelineEntityId: "scene-1", userId: "u1", shot: makeShot(),
        sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_frame", video_model: "kling" }), startFrameUrl: "https://r2/kf.png",
      })),
    ).rejects.toThrow("This model is currently disabled")
    expect(CreditsService.reserveCredits).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("dispatches first_frame mode to image-to-video queue", async () => {
    const supabase = makeSupabaseMock({
      jobStates: [
        {
          status: "completed",
          output_data: { videoUrl: "https://r2/anim.mp4" },
          credits_actual: 22,
        },
      ],
      assetRow: { id: "asset-anim-1" },
    })

    const promise = pipelineAnimateShot({
      supabase,
      pipelineId: "p1",
      pipelineEntityId: "scene-1",
      userId: "u1",
      shot: makeShot(),
      sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_frame", video_model: "kling" }),
      startFrameUrl: "https://r2/kf.png",
    })
    const result = await runUntilSettled(promise)

    expect(result.assetUrl).toBe("https://r2/anim.mp4")
    expect(result.assetId).toBe("asset-anim-1")
    expect(videoQueue.add).toHaveBeenCalledWith(
      "image-to-video",
      expect.objectContaining({
        jobId: "anim-job-1",
        imageUrl: "https://r2/kf.png",
        provider: "kling",
        duration: 5,
      }),
    )
    expect(CreditsService.reserveCredits).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["its frame with reference images", "https://r2/kf.png", ["https://r2/mina.png"], "kling-3-omni:frame-refs:5s:720p:audio"],
    ["its frame alone", "https://r2/kf.png", undefined, "kling-3-omni:5s:720p:audio"],
    ["reference images alone", null, ["https://r2/mina.png"], "kling-3-omni:5s:720p:audio"],
  ])("reserves a Kling 3 Omni shot that sends %s at the price of that run", async (_name, startFrameUrl, referenceUrls, priceId) => {
    const supabase = makeSupabaseMock({
      jobStates: [{ status: "completed", output_data: { videoUrl: "https://r2/anim.mp4" }, credits_actual: 22 }],
      assetRow: { id: "asset-anim-1" },
    })
    await runUntilSettled(pipelineAnimateShot({
      supabase, pipelineId: "p1", pipelineEntityId: "scene-1", userId: "u1",
      shot: makeShot(),
      sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_frame", video_model: "kling-3-omni" }),
      startFrameUrl, referenceUrls,
    }))
    expect(vi.mocked(CreditsService.reserveCredits).mock.calls.at(-1)?.[2]).toBe(priceId)
  })

  it("a shot description over the model's limit gives room to the line its character speaks", async () => {
    const supabase = makeSupabaseMock({
      jobStates: [{ status: "completed", output_data: { videoUrl: "https://r2/anim.mp4" }, credits_actual: 22 }],
      assetRow: { id: "asset-anim-1" },
    })
    await runUntilSettled(pipelineAnimateShot({
      supabase, pipelineId: "p1", pipelineEntityId: "scene-1", userId: "u1",
      shot: makeShot({ visual_keyframe_prompt: "a".repeat(3072) }),
      sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_frame", video_model: "kling-3-omni" }),
      startFrameUrl: "https://r2/kf.png", spokenDialogue: "Good morning.",
    }))
    const { prompt } = vi.mocked(videoQueue.add).mock.calls.at(-1)![1] as { prompt: string }
    expect(prompt.length).toBeLessThanOrEqual(3072)
    expect(prompt.endsWith('in the scene\'s language: "Good morning."')).toBe(true)
  })

  it("dispatches text mode to text-to-video queue", async () => {
    const supabase = makeSupabaseMock({
      jobStates: [
        {
          status: "completed",
          output_data: { videoUrl: "https://r2/text-anim.mp4" },
          credits_actual: 18,
        },
      ],
      assetRow: { id: "asset-anim-2" },
    })

    const promise = pipelineAnimateShot({
      supabase,
      pipelineId: "p1",
      pipelineEntityId: "scene-1",
      userId: "u1",
      shot: makeShot(),
      sceneNodeData: makeSceneNodeData({
        shot_input_mode: "text",
        video_model: "veo3_lite",
      }),
      startFrameUrl: null,
    })
    const result = await runUntilSettled(promise)

    expect(result.assetUrl).toBe("https://r2/text-anim.mp4")
    expect(videoQueue.add).toHaveBeenCalledWith(
      "text-to-video",
      expect.objectContaining({
        jobId: "anim-job-1",
        provider: "veo3_lite",
      }),
    )
  })

  it("throws when mode is deferred-to-1c3 (first_last_frame)", async () => {
    const supabase = makeSupabaseMock({ jobStates: [] })
    await expect(
      pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot(),
        sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_last_frame" }),
        startFrameUrl: "https://r2/kf.png",
      }),
    ).rejects.toThrow(/mode_unsupported_until_1c3:first_last_frame/)
  })

  it("throws when animate job fails", async () => {
    const supabase = makeSupabaseMock({
      jobStates: [{ status: "failed", error_message: "provider unavailable" }],
    })

    const promise = pipelineAnimateShot({
      supabase,
      pipelineId: "p1",
      pipelineEntityId: "scene-1",
      userId: "u1",
      shot: makeShot(),
      sceneNodeData: makeSceneNodeData({ shot_input_mode: "first_frame" }),
      startFrameUrl: "https://r2/kf.png",
    })
    promise.catch(() => undefined)
    await runUntilSettled(promise.then(() => undefined, () => undefined))
    await expect(promise).rejects.toThrow(/Job failed: provider unavailable/)
  })

  // ─── Phase 1C.3 Method 3 — video_continuation ─────────────────────────
  describe("video_continuation (Method 3)", () => {
    it("dispatches to extend-video worker with kieTaskId for VEO", async () => {
      const supabase = makeSupabaseMock({
        jobStates: [
          {
            status: "completed",
            output_data: {
              videoUrl: "https://r2/ext.mp4",
              kieTaskId: "veo_ext_task_xyz",
            },
            credits_actual: 19,
          },
        ],
        assetRow: { id: "asset-ext-1" },
      })

      const promise = pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({ extends_shot_id: "shot_01" }),
        sceneNodeData: makeSceneNodeData({
          shot_input_mode: "video_continuation",
          video_model: "veo3_lite",
        }),
        startFrameUrl: null,
        priorClipKieTaskId: "prior_task_abc",
      })
      const result = await runUntilSettled(promise)
      expect(result.assetUrl).toBe("https://r2/ext.mp4")
      expect(videoQueue.add).toHaveBeenCalledWith(
        "extend-video",
        expect.objectContaining({
          kieTaskId: "prior_task_abc",
          provider: "veo-extend",
          model: "lite",
        }),
      )
    })

    it.each(["seedance-2", "veo3_lite", "kling-turbo"])("on %s a shot that continues none is made from its own keyframe, at its own price", async (videoModel) => {
      const supabase = makeSupabaseMock({
        jobStates: [{ status: "completed", output_data: { videoUrl: "https://r2/first.mp4" }, credits_actual: 1 }],
        assetRow: { id: "asset-first" },
      })
      const result = await runUntilSettled(pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({ extends_shot_id: undefined }),
        sceneNodeData: makeSceneNodeData({ shot_input_mode: "video_continuation", video_model: videoModel }),
        startFrameUrl: "https://r2/kf-1.png",
        referenceUrls: ["https://r2/hero.png"],
      }))
      expect(result.assetUrl).toBe("https://r2/first.mp4")
      const [jobName, payload] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
      expect(jobName).toBe("image-to-video")
      expect(payload).toMatchObject({ provider: videoModel, imageUrl: "https://r2/kf-1.png", referenceImageUrls: ["https://r2/hero.png"], duration: 5 })
      expect(payload).not.toHaveProperty("referenceVideoUrls")
      const [, , priceId, , , options] = vi.mocked(CreditsService.reserveCredits).mock.calls.at(-1)!
      expect(priceId).toBe(buildVideoCreditModelIdentifier(videoModel, 5, undefined, "image-to-video"))
      expect(options).not.toHaveProperty("creditOverride")
    })

    it("throws when priorClipKieTaskId is missing", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot({ extends_shot_id: "shot_01" }),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "video_continuation",
            video_model: "veo3_lite",
          }),
          startFrameUrl: null,
        }),
      ).rejects.toThrow(/video_continuation requires priorClipKieTaskId/)
    })

    it("seedance-2 dispatches to image-to-video with first_frame_url + reference_video_urls", async () => {
      const supabase = makeSupabaseMock({
        jobStates: [
          {
            status: "completed",
            output_data: { videoUrl: "https://r2/seedance-ext.mp4" },
            credits_actual: 23,
          },
        ],
        assetRow: { id: "asset-s2-ext-1" },
      })

      const promise = pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({
          extends_shot_id: "shot_01",
          action: "Hero turns toward the door",
          duration_seconds: 8,
        }),
        sceneNodeData: makeSceneNodeData({
          shot_input_mode: "video_continuation",
          video_model: "seedance-2",
        }),
        startFrameUrl: null,
        priorClipUrl: "https://r2/prior-clip.mp4",
        priorLastFrameUrl: "https://r2/prior-last-frame.png",
      })
      const result = await runUntilSettled(promise)
      expect(result.assetUrl).toBe("https://r2/seedance-ext.mp4")
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-video",
        expect.objectContaining({
          imageUrl: "https://r2/prior-last-frame.png",
          referenceVideoUrls: ["https://r2/prior-clip.mp4"],
          provider: "seedance-2",
          duration: 8,
          prompt: expect.stringMatching(
            /Hero turns toward the door Continue seamlessly from the previous clip, matching its motion, lighting, and style\./,
          ),
        }),
      )
    })

    it("seedance-2 throws when priorLastFrameUrl is missing", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot({ extends_shot_id: "shot_01" }),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "video_continuation",
            video_model: "seedance-2",
          }),
          startFrameUrl: null,
          priorClipUrl: "https://r2/prior-clip.mp4",
        }),
      ).rejects.toThrow(/requires priorClipUrl \+ priorLastFrameUrl/)
    })

    it("seedance-2 throws when priorClipUrl is missing", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot({ extends_shot_id: "shot_01" }),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "video_continuation",
            video_model: "seedance-2",
          }),
          startFrameUrl: null,
          priorLastFrameUrl: "https://r2/prior-last-frame.png",
        }),
      ).rejects.toThrow(/requires priorClipUrl \+ priorLastFrameUrl/)
    })

    it("seedance-2-fast routes the same as seedance-2", async () => {
      const supabase = makeSupabaseMock({
        jobStates: [
          {
            status: "completed",
            output_data: { videoUrl: "https://r2/seedance-fast-ext.mp4" },
            credits_actual: 16,
          },
        ],
        assetRow: { id: "asset-s2-fast-ext-1" },
      })

      const promise = pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({
          extends_shot_id: "shot_01",
          action: "Hero reaches the door",
          duration_seconds: 8,
        }),
        sceneNodeData: makeSceneNodeData({
          shot_input_mode: "video_continuation",
          video_model: "seedance-2-fast",
        }),
        startFrameUrl: null,
        priorClipUrl: "https://r2/prior-clip.mp4",
        priorLastFrameUrl: "https://r2/prior-last-frame.png",
      })
      const result = await runUntilSettled(promise)
      expect(result.assetUrl).toBe("https://r2/seedance-fast-ext.mp4")
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-video",
        expect.objectContaining({
          imageUrl: "https://r2/prior-last-frame.png",
          referenceVideoUrls: ["https://r2/prior-clip.mp4"],
          provider: "seedance-2-fast",
        }),
      )
    })

    /** Runs one continuation shot and answers what it held, inserted and queued. */
    async function continuation(videoModel: string, durationSeconds: number, extra: Partial<Parameters<typeof pipelineAnimateShot>[0]> = {}) {
      const inserted: Array<Record<string, unknown>> = []
      const supabase = makeSupabaseMock({
        jobStates: [{ status: "completed", output_data: { videoUrl: "https://r2/ext.mp4" }, credits_actual: 1 }],
        assetRow: { id: "asset-ext" },
        inserted,
      })
      await runUntilSettled(pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({ extends_shot_id: "shot_01", duration_seconds: durationSeconds }),
        sceneNodeData: makeSceneNodeData({ shot_input_mode: "video_continuation", video_model: videoModel }),
        startFrameUrl: null,
        priorClipUrl: "https://r2/prior-clip.mp4",
        priorLastFrameUrl: "https://r2/prior-last-frame.png",
        ...extra,
      }))
      const [, , priceId, , , options] = vi.mocked(CreditsService.reserveCredits).mock.calls.at(-1)!
      const checked = vi.mocked(CreditsService.checkCredits).mock.calls.at(-1)!
      return {
        priceId,
        held: (options as { creditOverride?: number }).creditOverride,
        checkedAt: checked[3],
        input: inserted.at(-1)!.input_data as Record<string, unknown>,
        payload: vi.mocked(videoQueue.add).mock.calls.at(-1)![1] as Record<string, unknown>,
      }
    }

    // The clip being continued is a reference video, so its seconds are charged
    // with the shot's own, as on any run with one: (5 s clip + the shot) at the
    // model's 720p reference price a second. Then the deployment's percentage,
    // each rounded up once.
    it.each([
      ["seedance-2", 5, 688], //         62.5 × 10 = 625
      ["seedance-2", 8, 895], //         62.5 × 13 = 812.5 → 813
      ["seedance-2-fast", 5, 413], //    37.5 × 10 = 375
      ["seedance-2-fast", 8, 537], //    37.5 × 13 = 487.5 → 488
      ["seedance-2-mini", 5, 138], //    12.5 × 10 = 125
      ["seedance-2-mini", 8, 180], //    12.5 × 13 = 162.5 → 163
      ["seedance-2-5", 5, 1045], //      95 × 10 = 950
      ["seedance-2-5", 8, 1359], //      95 × 13 = 1235
      ["seedance-2-5-flash", 5, 702], // 63.75 × 10 = 637.5 → 638
      ["seedance-2-5-flash", 8, 912], // 63.75 × 13 = 828.75 → 829
    ])("%s holds a %i s shot at the seconds it bills, the prior clip's included", async (videoModel, seconds, credits) => {
      const run = await continuation(videoModel, seconds)
      expect(run.priceId).toBe(`${videoModel}:${seconds}s:720p-ref`)
      expect(run.held).toBe(credits)
      expect(run.checkedAt).toBe(credits)
      expect(probeMediaDuration.mock.calls.map(([url]) => url)).toEqual(["https://r2/prior-clip.mp4"])
      // The settlement reads the hold's own measurement, off the job or its payload.
      expect(run.input.refVideoDurationsSec).toEqual([5])
      expect(run.payload.refVideoDurationsSec).toEqual([5])
    })

    it("is priced at 720p, what a request that names no resolution renders", async () => {
      for (const model of ["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5", "seedance-2-5-flash"]) {
        expect(videoDefaultResolution(model), model).toBe("720p")
        const run = await continuation(model, 5)
        expect(run.payload, model).not.toHaveProperty("resolution")
      }
    })

    it("costs more after a longer clip, on every length", async () => {
      const held: Array<number | undefined> = []
      for (const clipSec of [4, 6, 8]) {
        probeMediaDuration.mockResolvedValueOnce(clipSec)
        held.push((await continuation("seedance-2", 8)).held)
      }
      // 62.5 × (4 + 8), × (6 + 8) and × (8 + 8), plus 10%.
      expect(held).toEqual([825, 963, 1100])
    })

    it("holds a shot shorter than the clip before it at that clip's length: the model may render it", async () => {
      probeMediaDuration.mockResolvedValueOnce(8)
      // 12.5 × (8 + 8) = 200, plus 10%.
      expect((await continuation("seedance-2-mini", 5)).held).toBe(220)
    })

    it.each([
      ["seedance-2-mini", 413], //  12.5 × (15 + 15) = 375
      ["seedance-2-5", 6270], //    95 × (30 + 30) = 5700
    ])("%s holds a clip that cannot be measured at the longest the model takes, in and out", async (videoModel, credits) => {
      probeMediaDuration.mockRejectedValueOnce(new Error("no such file"))
      expect((await continuation(videoModel, 8)).held).toBe(credits)
    })

    it("refuses, before anything is held, a clip the model does not take", async () => {
      probeMediaDuration.mockResolvedValueOnce(1.2)
      await expect(continuation("seedance-2-5", 5)).rejects.toThrow(/Each reference video must be between 2 and 30 seconds/)
      expect(CreditsService.reserveCredits).not.toHaveBeenCalled()
      expect(videoQueue.add).not.toHaveBeenCalled()
    })

    it("hands the shot's spoken line on: the model speaks it in the clip it makes", async () => {
      const run = await continuation("seedance-2", 5, { referenceAudioUrls: ["https://r2/line.mp3"] })
      expect(run.input.referenceAudioUrls).toEqual(["https://r2/line.mp3"])
      expect(run.payload.referenceAudioUrls).toEqual(["https://r2/line.mp3"])
      // The voice is not billed: the hold is the same 625, plus 10%.
      expect(run.held).toBe(688)
      const silent = await continuation("seedance-2", 5)
      expect(silent.payload).not.toHaveProperty("referenceAudioUrls")
    })

    // The redo of one shot has no frame to start on yet: it is cut from the
    // clip, which is charged on its own.
    describe("whose start frame is still to be cut from the clip", () => {
      const cutFrame = vi.fn(async () => "https://r2/cut-from-the-clip.png")

      it("starts on it, cut once the balance covers the frame and the shot", async () => {
        const run = await continuation("seedance-2", 5, { priorLastFrameUrl: cutFrame })
        expect(cutFrame).toHaveBeenCalledTimes(1)
        expect(run.input.imageUrl).toBe("https://r2/cut-from-the-clip.png")
        expect(run.payload.imageUrl).toBe("https://r2/cut-from-the-clip.png")
        expect(run.held).toBe(688)
        // The shot's 688 and the frame's 10, plus 10%.
        expect(vi.mocked(checkRunSetCredits).mock.calls.map(([, required]) => required)).toEqual([688 + 11])
        expect(vi.mocked(checkRunSetCredits).mock.invocationCallOrder[0]!).toBeLessThan(cutFrame.mock.invocationCallOrder[0]!)
      })

      it.each<[string, string, () => void, RegExp]>([
        [
          "the model does not take the clip",
          "seedance-2-5",
          () => probeMediaDuration.mockResolvedValueOnce(1.2),
          /Each reference video must be between 2 and 30 seconds/,
        ],
        [
          "free credits do not make such a video",
          "seedance-2",
          () => vi.mocked(CreditsService.checkCredits).mockResolvedValueOnce({ allowed: false, code: "free_video_limit", error: "Not available on free credits" }),
          /Not available on free credits/,
        ],
        [
          "the balance does not cover the shot and the frame",
          "seedance-2",
          () => vi.mocked(checkRunSetCredits).mockResolvedValueOnce({ sufficient: false, required: 699, available: 690, message: "Not enough credits: 699 needed, 690 left" }),
          /699 needed, 690 left/,
        ],
      ])("costs nothing when it is refused: no frame is cut where %s", async (_why, videoModel, refuse, message) => {
        refuse()
        await expect(continuation(videoModel, 5, { priorLastFrameUrl: cutFrame })).rejects.toThrow(message)
        expect(cutFrame).not.toHaveBeenCalled()
        expect(CreditsService.reserveCredits).not.toHaveBeenCalled()
      })

      it("costs nothing where the model is switched off", async () => {
        const { __resetModelSwitchForTests } = await import("../../../../lib/model-switch.js")
        __resetModelSwitchForTests(["seedance-2"])
        try {
          await expect(continuation("seedance-2", 5, { priorLastFrameUrl: cutFrame })).rejects.toThrow("This model is currently disabled")
          expect(cutFrame).not.toHaveBeenCalled()
        } finally {
          __resetModelSwitchForTests()
        }
      })

      it("is not made, and holds nothing, when the frame cannot be cut", async () => {
        cutFrame.mockRejectedValueOnce(new Error("no frame"))
        await expect(continuation("seedance-2", 5, { priorLastFrameUrl: cutFrame })).rejects.toThrow("no frame")
        expect(CreditsService.reserveCredits).not.toHaveBeenCalled()
        expect(videoQueue.add).not.toHaveBeenCalled()
      })
    })
  })

  // ─── Phase 1C.3 Method 8 — frame_interpolation ────────────────────────
  describe("frame_interpolation (Method 8)", () => {
    it("throws provider_not_available in manual mode (stubbed provider)", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot({
            interpolation_keyframes: [
              { timestamp_sec: 0, prompt: "frame at start of scene" },
              { timestamp_sec: 4, prompt: "frame at end of scene" },
            ],
          }),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "frame_interpolation",
            video_model: "rife",
          }),
          startFrameUrl: null,
          interpolationKeyframeUrls: ["https://r2/kf1.png", "https://r2/kf2.png"],
          pipelineMode: "manual",
        }),
      ).rejects.toThrow(/provider_not_available:rife/)
    })

    it("auto mode falls back to first_frame", async () => {
      const supabase = makeSupabaseMock({
        jobStates: [
          {
            status: "completed",
            output_data: { videoUrl: "https://r2/fallback.mp4" },
            credits_actual: 22,
          },
        ],
        assetRow: { id: "asset-fallback-1" },
      })
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined)

      const promise = pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({
          interpolation_keyframes: [
            { timestamp_sec: 0, prompt: "frame at start of scene" },
            { timestamp_sec: 4, prompt: "frame at end of scene" },
          ],
        }),
        sceneNodeData: makeSceneNodeData({
          shot_input_mode: "frame_interpolation",
          video_model: "kling",
        }),
        startFrameUrl: null,
        interpolationKeyframeUrls: ["https://r2/kf1.png", "https://r2/kf2.png"],
        pipelineMode: "auto",
      })
      const result = await runUntilSettled(promise)

      expect(result.assetUrl).toBe("https://r2/fallback.mp4")
      // Recursed into first_frame using the first sub-keyframe.
      expect(videoQueue.add).toHaveBeenCalledWith(
        "image-to-video",
        expect.objectContaining({ imageUrl: "https://r2/kf1.png" }),
      )
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringMatching(/frame_interpolation skipped in auto mode/),
      )
      warnSpy.mockRestore()
    })

    it("throws when interpolation_keyframes is missing", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot(),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "frame_interpolation",
            video_model: "rife",
          }),
          startFrameUrl: null,
        }),
      ).rejects.toThrow(/frame_interpolation requires ≥2 interpolation_keyframes/)
    })
  })

  // ─── Phase 1C.3 Method 10 — camera_path ───────────────────────────────
  describe("camera_path (Method 10)", () => {
    it("falls back to first_frame with amended prompt for non-SV3D models", async () => {
      const supabase = makeSupabaseMock({
        jobStates: [
          {
            status: "completed",
            output_data: { videoUrl: "https://r2/cam.mp4" },
            credits_actual: 22,
          },
        ],
        assetRow: { id: "asset-cam-1" },
      })

      const promise = pipelineAnimateShot({
        supabase,
        pipelineId: "p1",
        pipelineEntityId: "scene-1",
        userId: "u1",
        shot: makeShot({
          action: "Hero stands still",
          motion_prompt: "subtle motion",
          camera_path_directive: { path_kind: "orbit", parameters: { degrees: 270 } },
        }),
        sceneNodeData: makeSceneNodeData({
          shot_input_mode: "camera_path",
          video_model: "veo3_lite",
        }),
        startFrameUrl: "https://r2/kf.png",
      })
      const result = await runUntilSettled(promise)

      expect(result.assetUrl).toBe("https://r2/cam.mp4")
      // The fallback amends motion_prompt with the orbit phrase.
      const addCall = (videoQueue.add as ReturnType<typeof vi.fn>).mock.calls.find(
        (c: unknown[]) => c[0] === "image-to-video",
      )
      expect(addCall).toBeDefined()
      const payload = (addCall as [string, Record<string, unknown>])[1]
      expect(payload.motionPrompt).toMatch(/orbits subject 270°/)
    })

    it("throws provider_not_available for SV3D (stubbed)", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot({
            camera_path_directive: { path_kind: "orbit" },
          }),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "camera_path",
            video_model: "stable-video-3d",
          }),
          startFrameUrl: "https://r2/kf.png",
        }),
      ).rejects.toThrow(/provider_not_available:stable-video-3d/)
    })

    it("throws when camera_path_directive is missing", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot(),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "camera_path",
            video_model: "veo3_lite",
          }),
          startFrameUrl: "https://r2/kf.png",
        }),
      ).rejects.toThrow(/camera_path requires shot\.camera_path_directive/)
    })
  })
})

// ─── cameraPathToPromptAmendment ────────────────────────────────────────────
import { cameraPathToPromptAmendment } from "../pipeline-animate-shot.js"

describe("cameraPathToPromptAmendment", () => {
  it("orbit emits degrees", () => {
    expect(
      cameraPathToPromptAmendment({ path_kind: "orbit", parameters: { degrees: 180 } }),
    ).toBe("Camera orbits subject 180°.")
  })
  it("orbit defaults to 360°", () => {
    expect(cameraPathToPromptAmendment({ path_kind: "orbit" })).toBe(
      "Camera orbits subject 360°.",
    )
  })
  it("dolly emits direction", () => {
    expect(
      cameraPathToPromptAmendment({ path_kind: "dolly", parameters: { direction: "backward" } }),
    ).toBe("Camera dollies backward smoothly.")
  })
  it("crane emits direction", () => {
    expect(
      cameraPathToPromptAmendment({ path_kind: "crane", parameters: { direction: "downward" } }),
    ).toBe("Camera cranes downward revealing the scene.")
  })
  it("arc emits the smooth-curve phrase", () => {
    expect(cameraPathToPromptAmendment({ path_kind: "arc" })).toBe(
      "Camera arcs around the subject in a smooth curve.",
    )
  })
  it("reveal emits target", () => {
    expect(
      cameraPathToPromptAmendment({ path_kind: "reveal", parameters: { target: "the throne" } }),
    ).toBe("Camera moves to reveal the throne.")
  })
})
