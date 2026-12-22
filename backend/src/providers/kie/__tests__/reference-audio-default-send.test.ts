import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { getModel } from "@nodaro/shared/model-catalog"
import { VIDEO_REF_AUDIO_RULES, isSeedAudioId, SEED_AUDIO_V2A_ID } from "@nodaro/shared/models"
import type { ReconcileOpts } from "../../provider.interface.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * A model whose reference-audio rule says `convertsTo` has its gate admit a
 * clip in any other format (M4A, AAC, OGG, FLAC) on the promise that it is
 * converted before it is sent. So the DEFAULT send — not only the routed one,
 * which converts by its own rule (`routed-media.ts`) — must hand KIE the
 * converted copy. Every such model is driven through the KIE provider on each
 * lane it offers, read off the rules table, never a list of names: a new
 * `convertsTo` row whose runner skips the conversion fails here. A row that
 * is not a video model runs on its own runner: Seed Audio's (`runSeedAudio`),
 * driven the same way; a row on any other runner fails until it is driven here.
 */

const send = vi.hoisted(() => ({ runKieTask: vi.fn(), takeAlternateRoute: vi.fn() }))
vi.mock("../client.js", async (orig) => ({
  ...(await orig<typeof import("../client.js")>()),
  runKieTask: send.runKieTask,
}))
vi.mock("../../../lib/alternate-route.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/alternate-route.js")>()),
  takeAlternateRoute: send.takeAlternateRoute,
}))
// The real decision of WHETHER a clip is converted (the model's rule, or the
// caller's word), with the file work stubbed: a converted clip comes back as an
// MP3 copy of our own, named for the model that asked.
vi.mock("../reference-audio-convert.js", async (orig) => {
  const real = await orig<typeof import("../reference-audio-convert.js")>()
  return {
    ...real,
    prepareReferenceAudioUrls: vi.fn(async (provider: string, urls: readonly string[], convert?: (u: string) => boolean) =>
      urls.map((u, i) => ((convert ? convert(u) : real.convertsReferenceAudio(provider)) ? `https://scratch.example/${provider}-${i + 1}.mp3` : u))),
  }
})
vi.mock("../../../lib/storage.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async () => "https://cdn.example/converted.png"),
}))
vi.mock("../../../lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("../../../lib/video-send-start.js", () => ({ markVideoSendStarted: vi.fn(async () => {}), beginPlannedVideoSegment: vi.fn(async () => {}) }))
vi.mock("../../../lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: vi.fn(async () => ({ size: { width: 1280, height: 720 } })),
}))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1280, height: 720 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

const CONVERTING = Object.entries(VIDEO_REF_AUDIO_RULES).filter(([, rule]) => rule?.convertsTo).map(([model]) => model)
/**
 * The rows the KIE video provider runs (catalog kind `video`), the video rows
 * served only by a route (`routeOnly`: no default send, their one send the
 * routed one, driven here through their own provider), and the rest, each on
 * its own runner.
 */
const VIDEO_CONVERTING = CONVERTING.filter((m) => getModel(m)?.kind === "video" && getModel(m)?.routeOnly !== true)
const ROUTE_ONLY_CONVERTING = CONVERTING.filter((m) => getModel(m)?.kind === "video" && getModel(m)?.routeOnly === true)
const OTHER_CONVERTING = CONVERTING.filter((m) => getModel(m)?.kind !== "video")
const VOICE = "https://cdn.example/voice.m4a"
const job = (jobType: NonNullable<ReconcileOpts["routeJob"]>["jobType"]): ReconcileOpts => ({ routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType } })

/** The reference audio of the last request the default send handed KIE. */
function sentAudio(): unknown {
  const input = send.runKieTask.mock.calls.at(-1)![1] as Record<string, unknown>
  return input.reference_audio_urls
}

describe("reference audio a model's rule promises to convert is converted on the default send", () => {
  let KieVideoProvider: typeof import("../video.js").KieVideoProvider
  beforeAll(async () => {
    ;({ KieVideoProvider } = await import("../video.js"))
  }, scaledTimeout(60_000))

  beforeEach(() => {
    send.takeAlternateRoute.mockReset()
    send.takeAlternateRoute.mockResolvedValue(null)
    send.runKieTask.mockReset()
    send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.mp4"] }, taskId: "kie-task" })
  })

  it("reads the models off the rules table (the scan itself works)", () => {
    expect(CONVERTING.length).toBeGreaterThanOrEqual(2)
  })

  it("every converting row that is not a video model has a runner driven here (Seed Audio)", () => {
    expect(OTHER_CONVERTING.filter((m) => !isSeedAudioId(m))).toEqual([])
  })

  it.each(OTHER_CONVERTING.filter(isSeedAudioId).map((m) => [m]))("%s: an M4A voice reaches KIE as the MP3 copy on Seed Audio's runner", async (id) => {
    const { runSeedAudio } = await import("../seed-audio.js")
    send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.mp3"] }, taskId: "kie-task" })
    await runSeedAudio(id, {
      prompt: 'A narrator says "hello there"',
      referenceAudioUrls: [VOICE],
      ...(id === SEED_AUDIO_V2A_ID ? { videoUrl: "https://cdn.example/clip.mp4" } : {}),
    })
    expect(send.runKieTask, `${id} sent once`).toHaveBeenCalledTimes(1)
    expect(sentAudio(), id).toEqual([`https://scratch.example/${id}-1.mp3`])
  })

  it.each(VIDEO_CONVERTING.map((m) => [m]))("%s: an M4A voice reaches KIE as the MP3 copy, with a start frame and with text only", async (model) => {
    const provider = new KieVideoProvider()
    await provider.imageToVideo("https://cdn.example/frame.png", "sing along", model, 5, undefined, { referenceAudioUrls: [VOICE] }, job("image-to-video"))
    expect(send.runKieTask, `${model} image-to-video sent once`).toHaveBeenCalledTimes(1)
    expect(sentAudio(), `${model} image-to-video`).toEqual([`https://scratch.example/${model}-1.mp3`])
    if ((getModel(model)?.modes as readonly string[] | undefined)?.includes("t2v")) {
      // Cleared first, so the text-only check reads the text-only send and can
      // never pass on the image-to-video one.
      send.runKieTask.mockClear()
      await provider.textToVideo("sing along", model, 5, undefined, { referenceAudioUrls: [VOICE] }, job("text-to-video"))
      expect(send.runKieTask, `${model} text-to-video sent once`).toHaveBeenCalledTimes(1)
      expect(sentAudio(), `${model} text-to-video`).toEqual([`https://scratch.example/${model}-1.mp3`])
    }
  })

  // A model served only by a route has no default send: its one send is the
  // routed one (providers/route-only through the KIE module's `takeRoute`),
  // whose media go in the route's formats (`routed-media.ts`). Its rule's
  // promise is kept there: the route is handed the MP3 copy, and KIE nothing.
  it.each(ROUTE_ONLY_CONVERTING.map((m) => [m]))("%s (served only by a route): an M4A voice reaches the route as the MP3 copy, and nothing reaches KIE", async (model) => {
    const { RouteOnlyProvider } = await import("../../route-only/index.js")
    let routed: Record<string, unknown> | undefined
    send.takeAlternateRoute.mockImplementationOnce(async (args: { routedBody: () => Promise<Record<string, unknown>> }) => {
      routed = await args.routedBody()
      return { url: "https://route.example/out.mp4", cost: null }
    })
    await new RouteOnlyProvider().textToVideo("sing along", model, 5, undefined, { referenceAudioUrls: [VOICE] }, job("text-to-video"))
    expect(send.runKieTask, model).not.toHaveBeenCalled()
    expect(routed?.reference_audio_urls, model).toEqual([`https://scratch.example/${model}-1.mp3`])
  })

  it("Wan 3.0, on the same runner as HappyWan, declares no conversion: its clip goes as it came", async () => {
    expect(VIDEO_REF_AUDIO_RULES["wan-3"]?.convertsTo).toBeUndefined()
    await new KieVideoProvider().textToVideo("sing along", "wan-3", 5, undefined, { referenceAudioUrls: [VOICE] }, job("text-to-video"))
    expect(sentAudio()).toEqual([VOICE])
  })
})
