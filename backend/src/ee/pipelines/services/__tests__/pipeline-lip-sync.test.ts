import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// The content check's mark (lib/content-check-mark.ts): unset, so a failed job's stage error is its
// own and nothing reads the settings or the check's record here (once set: poll-job-failure-text.test.ts).
vi.mock("../../../../lib/content-check-mark.js", () => ({ replacementsMark: async () => "unset" }))

vi.mock("../../../../lib/queue.js", () => ({
  videoQueue: { add: vi.fn().mockResolvedValue(undefined) },
}))
// P14: the worker-lane payer read — personal in these hermetic worlds.
vi.mock("../../pipeline-payer.js", () => ({
  getPipelineBillingContext: vi.fn(async (_sb: unknown, _pid: string, userId: string) => ({ payer: "user", userId })),
}))

vi.mock("../../../billing/credits.js", () => ({
  CreditsService: {
    checkCredits: vi.fn().mockResolvedValue({ allowed: true }),
    reserveCredits: vi.fn().mockResolvedValue({
      usageLogId: "log-lipsync-1",
      creditsReserved: 8,
      watermark: false,
    }),
  },
}))

/** What the server measures: the decoded length of the line, and the length of the clip's picture. */
const measured = vi.hoisted(() => ({ speech: vi.fn(), clip: vi.fn() }))
vi.mock("../../../../lib/lip-sync-inputs.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/lip-sync-inputs.js")>()),
  checkLipSyncInputs: measured.speech,
}))
vi.mock("../../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../providers/video/ffmpeg-utils.js")>()),
  probeVideoStreamDurationSource: measured.clip,
}))

import { buildLipSyncCreditId } from "@nodaro/shared/credits"
import { LIP_SYNC_PROVIDERS, VIDEO_INPUT_LIP_SYNC_PROVIDERS } from "@nodaro/shared/models"
import { videoQueue } from "../../../../lib/queue.js"
import { CreditsService } from "../../../billing/credits.js"
import { PIPELINE_LIP_SYNC_PROVIDER, pipelineLipSyncPricing } from "../../shot-lip-sync-price.js"
import { pipelineLipSync, type PipelineLipSyncArgs } from "../pipeline-lip-sync.js"

const CLIP = "https://r2/shot.mp4"
const LINE = "https://r2/voice.mp3"
const DONE = { status: "completed", output_data: { videoUrl: "https://r2/lip-sync.mp4" }, credits_actual: 8 }
/** The models offered that give a clip a new voice. */
const DUBBING_MODELS = LIP_SYNC_PROVIDERS.filter((provider) => VIDEO_INPUT_LIP_SYNC_PROVIDERS.has(provider as never))

/** The line plays `speech` seconds and the clip `clip` seconds. */
function measures(lengths: { speech: number; clip: number }): void {
  measured.speech.mockResolvedValue({ ok: true, audioSec: lengths.speech, billedSeconds: Math.ceil(lengths.speech) })
  measured.clip.mockResolvedValue(lengths.clip)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  measures({ speech: 2.3, clip: 5.04 })
})

afterEach(() => {
  vi.useRealTimers()
})

function makeSupabaseMock(opts: {
  jobStates: Array<Record<string, unknown>>
  assetRow?: { id: string } | null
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
                single: async () => ({ data: { id: "ls-job-1" }, error: null }),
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

/** Lip-syncs the shot's clip to its line, and says what was held, stored and sent. */
async function run(args: Partial<PipelineLipSyncArgs> = {}) {
  const inserted: Array<Record<string, unknown>> = []
  const promise = pipelineLipSync({
    supabase: makeSupabaseMock({ jobStates: [DONE], assetRow: { id: "asset-ls-1" }, inserted }),
    pipelineId: "p1",
    pipelineEntityId: "scene-1",
    userId: "u1",
    videoUrl: CLIP,
    audioUrl: LINE,
    ...args,
  })
  promise.catch(() => undefined)
  const result = await runUntilSettled(promise)
  const [, , heldId] = vi.mocked(CreditsService.reserveCredits).mock.calls.at(-1)!
  const [jobName, payload] = vi.mocked(videoQueue.add).mock.calls.at(-1)! as [string, Record<string, unknown>]
  return { result, heldId, jobName, payload, row: inserted.at(-1)!.input_data as Record<string, unknown> }
}

/** The step refuses: with these words, and before any job or hold exists. */
async function expectRefused(args: Partial<PipelineLipSyncArgs>, words: RegExp): Promise<void> {
  const inserted: Array<Record<string, unknown>> = []
  const promise = pipelineLipSync({
    supabase: makeSupabaseMock({ jobStates: [DONE], inserted }),
    pipelineId: "p1",
    userId: "u1",
    videoUrl: CLIP,
    audioUrl: LINE,
    ...args,
  })
  promise.catch(() => undefined)
  await runUntilSettled(promise.then(() => undefined, () => undefined))
  await expect(promise).rejects.toThrow(words)
  expect(inserted).toEqual([])
  expect(CreditsService.reserveCredits).not.toHaveBeenCalled()
  expect(videoQueue.add).not.toHaveBeenCalled()
}

describe("pipelineLipSync", () => {
  it("gives the shot's clip and its line to a model that takes a clip and a new voice", async () => {
    const { result, jobName, payload } = await run()

    expect(result).toMatchObject({ jobId: "ls-job-1", assetUrl: "https://r2/lip-sync.mp4", assetId: "asset-ls-1" })
    expect(jobName).toBe("lip-sync")
    expect(payload).toMatchObject({ jobId: "ls-job-1", usageLogId: "log-lipsync-1", videoUrl: CLIP, audioUrl: LINE, provider: PIPELINE_LIP_SYNC_PROVIDER })
    expect(payload.imageUrl).toBeUndefined()
    expect(DUBBING_MODELS).toContain(PIPELINE_LIP_SYNC_PROVIDER)
  })

  it("a line shorter than its clip is heard out in silence, so the shot keeps its length, and is held at the clip's", async () => {
    measures({ speech: 2.3, clip: 5.04 })
    const { heldId, payload, row } = await run()

    // Held at the price a 5 s line has: the clip's few hundredths past it cost nothing more.
    expect(heldId).toBe(buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, 5))
    const sent = { padAudioToSec: 5.04, repeatClipToLine: true, audioDurationSec: 5.04, lipSyncBilledSeconds: expect.any(Number) }
    expect(payload).toMatchObject(sent)
    // A job rebuilt from its row is held to the same seconds.
    expect(row).toMatchObject(sent)
    expect(row.lipSyncBilledSeconds).toBe(payload.lipSyncBilledSeconds)
    // The seconds held are those the price row is for: what the worker prepares the audio against.
    expect(buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, payload.lipSyncBilledSeconds as number)).toBe(heldId)
  })

  it("a line longer than its clip is held at the line's own length, and asks for the clip to be repeated to its end", async () => {
    measures({ speech: 16.4, clip: 5.04 })
    const { heldId, payload, row } = await run()

    expect(heldId).toBe(buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, 16.4))
    expect(heldId).not.toBe(buildLipSyncCreditId(PIPELINE_LIP_SYNC_PROVIDER, 5))
    const sent = { videoUrl: CLIP, audioDurationSec: 16.4, padAudioToSec: 5.04, repeatClipToLine: true }
    expect(payload).toMatchObject(sent)
    expect(row).toMatchObject(sent)
  })

  // A length no caller states: the 5-minute row is what a model priced by length is held at with none.
  it.each(DUBBING_MODELS)("%s is held at the price of the length it is sent, never at its longest", async (provider) => {
    const { heldId, payload } = await run({ provider })

    expect(heldId).toBe(buildLipSyncCreditId(provider, 5))
    expect(heldId).not.toBe(provider)
    expect(payload).toMatchObject({ provider, padAudioToSec: 5.04 })
  })

  it("measures the line as this user's run", async () => {
    await run()
    expect(measured.speech).toHaveBeenCalledWith(expect.objectContaining({ provider: PIPELINE_LIP_SYNC_PROVIDER, audioUrl: LINE, userId: "u1" }))
    expect(measured.clip).toHaveBeenCalledWith(CLIP)
  })

  it.each(["kling-avatar", "kling-avatar-pro", "omnihuman-1-5", "omnihuman-2-0", "infinitalk", "seedance-2", "minimax-h3"])("%s, which animates a portrait, is refused a clip before anything is measured or held", async (provider) => {
    await expectRefused({ provider }, /animates a portrait image/)
    expect(measured.speech).not.toHaveBeenCalled()
    expect(measured.clip).not.toHaveBeenCalled()
  })

  it.each(["omnihuman-2-0", "longcat-avatar-1-6", "ltx-2.5-fast"])("%s, priced by a rule this step does not run, is refused even with a portrait", async (provider) => {
    await expectRefused({ provider, videoUrl: undefined, imageUrl: "https://r2/face.png" }, /not available for the pipeline's lip sync step/)
  })

  it("a line that cannot be measured is refused with the measurement's own words, nothing held", async () => {
    measured.speech.mockResolvedValue({ ok: false, code: "audio_unreadable", message: "the audio could not be decoded" })
    await expectRefused({}, /the audio could not be decoded/)
  })

  it("a clip that cannot be measured is not sent: nothing says how long the shot must last", async () => {
    measured.clip.mockRejectedValue(new Error("Could not determine duration"))
    await expectRefused({}, /Could not determine duration/)
  })

  it("throws when lip-sync job fails", async () => {
    const promise = pipelineLipSync({
      supabase: makeSupabaseMock({ jobStates: [{ status: "failed", error_message: "audio too short" }] }),
      pipelineId: "p1",
      userId: "u1",
      videoUrl: CLIP,
      audioUrl: LINE,
    })
    promise.catch(() => undefined)
    await runUntilSettled(promise.then(() => undefined, () => undefined))
    await expect(promise).rejects.toThrow(/Job failed: audio too short/)
  })
})

describe("the row a step's Lip Sync reserves", () => {
  it.each([
    ["kling-avatar", undefined, 7.5, "kling-avatar:8s", 8],
    ["volcengine-lipsync", undefined, 7.5, "volcengine-lipsync:8s", 8],
    // A hair past a whole second is forgiven, as on every Lip Sync run; more is the next second.
    ["volcengine-lipsync", undefined, 5.04, "volcengine-lipsync:5s", 5],
    ["volcengine-lipsync", undefined, 5.08, "volcengine-lipsync:6s", 6],
    // The film's own model, priced in length tiers: inside one, on its edge (a hair past it is forgiven), past it.
    ["latentsync", undefined, 5.04, "latentsync:15s", 15],
    ["latentsync", undefined, 15, "latentsync:15s", 15],
    ["latentsync", undefined, 15.04, "latentsync:15s", 15],
    ["latentsync", undefined, 15.1, "latentsync:30s", 30],
    ["latentsync", undefined, 30.5, "latentsync:60s", 60],
    ["infinitalk", "480p", 7.5, "infinitalk:480p:8s", 8],
    ["infinitalk", undefined, 7.5, "infinitalk:720p:8s", 8],
    // The longest audio the model takes, for a longer speech.
    ["infinitalk", "720p", 40, "infinitalk:720p:15s", 15],
    // A model priced in length tiers: the tier of its audio, never its longest.
    ["heygen-lipsync-precision", undefined, 5.04, "heygen-lipsync-precision:15s", 15],
    ["heygen-lipsync-precision", undefined, 15.04, "heygen-lipsync-precision:15s", 15],
    ["heygen-lipsync-precision", undefined, 16, "heygen-lipsync-precision:30s", 30],
  ] as const)("%s at %s, %s s of audio: %s", (provider, resolution, seconds, row, billedSeconds) => {
    expect(pipelineLipSyncPricing(provider, resolution, seconds)).toEqual({ modelIdentifier: row, resolution, billedSeconds })
  })

  it.each(["latentsync", "volcengine-lipsync", "infinitalk", "heygen-lipsync-precision"])("%s without a measured length is refused, never held at its longest", (provider) => {
    expect(() => pipelineLipSyncPricing(provider, undefined, undefined)).toThrow(/was not measured/)
  })
})
