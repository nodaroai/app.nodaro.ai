/**
 * Speech to Video: the run is sent the clip it was priced on. The price is
 * read from the resolution, the frames and the frame rate
 * (`speechToVideoRun`, @nodaro/shared), so all three are always sent, under
 * the names the model reads, and the recorded cost is that clip's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { speechToVideoRun } from "@nodaro/shared/credits"

const state = vi.hoisted(() => ({
  inputs: [] as Array<Record<string, unknown>>,
  record: undefined as Record<string, unknown> | undefined,
}))

vi.mock("../client.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runKieTask: async (_model: string, input: Record<string, unknown>) => {
    state.inputs.push(input)
    return { resultJson: { resultUrls: ["https://kie.test/out.mp4"] }, taskId: "t1", providerMs: 1, rawRecordInfo: state.record }
  },
}))

import { KieVideoProvider } from "../video.js"

type Options = NonNullable<Parameters<KieVideoProvider["speechToVideo"]>[4]>

/** What one run sends, and the cost it reports. */
async function run(resolution?: string, options?: Options) {
  const result = await new KieVideoProvider().speechToVideo("https://cdn.test/face.png", "https://cdn.test/voice.mp3", "talks", resolution, options)
  return { sent: state.inputs.at(-1)!, result }
}

beforeEach(() => {
  state.inputs = []
  state.record = undefined
})

describe("KieVideoProvider — Speech to Video sends the clip it is priced on", () => {
  it("levers left out are sent as the default run: 80 frames at 16 a second, 480p", async () => {
    const { sent, result } = await run()
    expect(sent).toMatchObject({
      image_url: "https://cdn.test/face.png", audio_url: "https://cdn.test/voice.mp3", prompt: "talks",
      resolution: "480p", num_frames: 80, frames_per_second: 16,
    })
    expect(sent).not.toHaveProperty("num_inference_steps")
    expect(result.cost).toBeCloseTo(0.3, 6)
  })

  it("the clip sent is never longer than the credit id's seconds, its frames counted at no more than 16 a second", async () => {
    for (const resolution of ["480p", "580p", "720p"]) {
      for (const numFrames of [40, 44, 64, 80]) {
        for (const fps of [8, 15, 16, 24]) {
          const { sent } = await run(resolution, { numFrames, fps })
          const seconds = Math.ceil((sent.num_frames as number) / Math.min(sent.frames_per_second as number, 16))
          expect(speechToVideoRun({ resolution, numFrames, fps }).creditId).toBe(`speech-to-video:${sent.resolution}:${seconds}s`)
        }
      }
    }
  })

  it("a lever off the list is sent as the nearest the model takes, the one it is priced at", async () => {
    const { sent } = await run("1080p", { numFrames: 200, fps: 60 })
    expect(sent).toMatchObject({ resolution: "480p", num_frames: 80, frames_per_second: 24 })
  })

  it("the steps go under the model's own name, kept between 2 and 40", async () => {
    for (const [asked, steps] of [[1, 2], [27, 27], [60, 40]] as const) {
      const { sent } = await run("480p", { inferenceSteps: asked })
      expect(sent.num_inference_steps).toBe(steps)
      expect(sent).not.toHaveProperty("inference_steps")
      expect(sent).not.toHaveProperty("fps")
    }
  })

  it("the other settings are sent as given; a random seed is not sent", async () => {
    const { sent } = await run("480p", { negativePrompt: "blur", seed: 7, guidanceScale: 3.5, shift: 5 })
    expect(sent).toMatchObject({ negative_prompt: "blur", seed: 7, guidance_scale: 3.5, shift: 5 })
    expect((await run("480p", { seed: -1 })).sent).not.toHaveProperty("seed")
  })
})

describe("KieVideoProvider — Speech to Video's recorded cost", () => {
  it("is the resolution's rate for the seconds it is priced on when the task states no bill", async () => {
    expect((await run("580p")).result.cost).toBeCloseTo(0.45, 6)
    expect((await run("720p")).result.cost).toBeCloseTo(0.6, 6)
    // 40 frames: 2.5 s at 16 a second or above, 5 s at 8.
    expect((await run("720p", { numFrames: 40, fps: 24 })).result).toMatchObject({ cost: expect.closeTo(0.3, 6), costBasis: "formula" })
    expect((await run("720p", { numFrames: 40, fps: 8 })).result.cost).toBeCloseTo(0.6, 6)
  })

  it("is the task's own bill when its record states one", async () => {
    state.record = { data: { creditsConsumed: 50 } }
    expect((await run()).result).toMatchObject({ cost: 0.25, costBasis: "provider_bill" })
  })
})
