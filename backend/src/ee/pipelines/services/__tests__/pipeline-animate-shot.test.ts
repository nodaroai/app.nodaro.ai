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
vi.mock("../../../billing/credits.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../billing/credits.js")>()),
  CreditsService: {
    checkCredits: vi.fn().mockResolvedValue({ allowed: true }),
    reserveCredits: vi.fn().mockResolvedValue({
      usageLogId: "log-animate-1",
      creditsReserved: 22,
      watermark: false,
    }),
  },
}))
// A continuation measures the clip it continues before it is priced: 5 s here.
const probeRefVideoDurations = vi.hoisted(() => vi.fn(async (_args: { provider: string; referenceVideoUrls: unknown }): Promise<number[]> => [5]))
vi.mock("../../../../lib/ref-video-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/ref-video-probe.js")>()),
  probeRefVideoDurations,
}))
vi.mock("../../../../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/app-settings.js")>()),
  getAppSettings: vi.fn(async () => ({ cost_markup_percent: 10, service_margin_percent: {} })),
}))

import { videoDefaultResolution } from "@nodaro/shared/models"
import { videoQueue } from "../../../../lib/queue.js"
import { CreditsService, STATIC_CREDIT_COSTS } from "../../../billing/credits.js"
import { pipelineAnimateShot } from "../pipeline-animate-shot.js"
import { continuationBaseCredits } from "../pipeline-extend-video.js"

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

    it("throws when extends_shot_id is missing", async () => {
      const supabase = makeSupabaseMock({ jobStates: [] })
      await expect(
        pipelineAnimateShot({
          supabase,
          pipelineId: "p1",
          pipelineEntityId: "scene-1",
          userId: "u1",
          shot: makeShot({ extends_shot_id: undefined }),
          sceneNodeData: makeSceneNodeData({
            shot_input_mode: "video_continuation",
            video_model: "veo3_lite",
          }),
          startFrameUrl: null,
          priorClipKieTaskId: "prior_task_abc",
        }),
      ).rejects.toThrow(/video_continuation requires shot\.extends_shot_id/)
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
    async function continuation(videoModel: string, durationSeconds: number) {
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

    // The clip being continued is a reference video, so its seconds are priced
    // with the shot's own: (5 s clip + the shot) at the 720p reference price
    // (the 8 s row ÷ 8), up to what a shot of that length has always cost.
    // Then the deployment's percentage, each rounded up once.
    it.each([
      ["seedance-2", 5, 550], //       62.5 × 10 = 625, at most 500
      ["seedance-2", 8, 550], //       62.5 × 13 = 812.5, at most 500
      ["seedance-2-fast", 5, 413], //  37.5 × 10 = 375
      ["seedance-2-fast", 8, 440], //  37.5 × 13 = 487.5, at most 400
      ["seedance-2-mini", 5, 138], //  12.5 × 10 = 125
      ["seedance-2-mini", 8, 180], //  12.5 × 13 = 162.5 → 163
    ])("%s holds a %i s shot at the seconds it bills, the prior clip's included", async (videoModel, seconds, credits) => {
      const run = await continuation(videoModel, seconds)
      expect(run.priceId).toBe(`${videoModel}:${seconds}s:720p-ref`)
      expect(run.held).toBe(credits)
      expect(run.checkedAt).toBe(credits)
      expect(probeRefVideoDurations).toHaveBeenCalledWith({ provider: videoModel, referenceVideoUrls: ["https://r2/prior-clip.mp4"] })
      // The settlement reads the hold's own measurement, off the job or its payload.
      expect(run.input.refVideoDurationsSec).toEqual([5])
      expect(run.payload.refVideoDurationsSec).toEqual([5])
    })

    it("holds a shot shorter than the clip before it at that clip's length: the model may render it", async () => {
      probeRefVideoDurations.mockResolvedValueOnce([8])
      // 12.5 × (8 + 8) = 200, plus 10%.
      expect((await continuation("seedance-2-mini", 5)).held).toBe(220)
    })

    it("holds a clip that cannot be measured at the longest the model takes, 15 s in and out", async () => {
      probeRefVideoDurations.mockResolvedValueOnce([Number.NaN])
      // 12.5 × (15 + 15) = 375, plus 10%.
      expect((await continuation("seedance-2-mini", 12)).held).toBe(413)
    })

    // What a shot of up to 4, 8, 12 and 15 seconds has always cost, in base credits.
    const EARLIER_PRICE = {
      "seedance-2": [250, 500, 750, 940],
      "seedance-2-fast": [200, 400, 600, 750],
      "seedance-2-mini": [130, 250, 380, 470],
    } as const

    it("never costs more than a shot of that length did, whatever the clip before it, nor more than the seconds it bills", () => {
      for (const [model, earlier] of Object.entries(EARLIER_PRICE)) {
        const perSecond = STATIC_CREDIT_COSTS[`${model}:8s:720p-ref`]! / 8
        for (let shotSec = 1; shotSec <= 15; shotSec++) {
          const ceiling = earlier[[4, 8, 12, 15].findIndex((sec) => shotSec <= sec)]!
          for (let clipSec = 4; clipSec <= 15; clipSec++) {
            const billed = Math.ceil(perSecond * (Math.max(shotSec, 4, clipSec) + clipSec))
            expect(continuationBaseCredits(model, shotSec, [clipSec]), `${model} ${shotSec} s after ${clipSec} s`).toBe(Math.min(billed, ceiling))
          }
          expect(continuationBaseCredits(model, shotSec, [Number.NaN]), `${model} ${shotSec} s, unmeasured clip`).toBeLessThanOrEqual(ceiling)
        }
      }
    })

    it("costs on the full Seedance 2 what its own rows of 4, 8, 12 and 15 seconds charge", () => {
      expect([4, 8, 12, 15].map((sec) => STATIC_CREDIT_COSTS[`seedance-2:${sec}s:720p-ref`])).toEqual([...EARLIER_PRICE["seedance-2"]])
      expect([4, 5, 8, 9, 12, 13, 15].map((sec) => continuationBaseCredits("seedance-2", sec, [sec]))).toEqual([250, 500, 500, 750, 750, 940, 940])
    })

    it("is priced at 720p, what a request that names no resolution renders", () => {
      for (const model of Object.keys(EARLIER_PRICE)) expect(videoDefaultResolution(model), model).toBe("720p")
    })

    it("any other model still holds its price row, and measures nothing", async () => {
      const run = await continuation("seedance-2-5", 8)
      expect(run.priceId).toBe("seedance-2-5:8s:720p-ref")
      expect(run.held).toBeUndefined()
      expect(probeRefVideoDurations).not.toHaveBeenCalled()
      expect(run.input).not.toHaveProperty("refVideoDurationsSec")
      expect(run.payload).not.toHaveProperty("refVideoDurationsSec")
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
