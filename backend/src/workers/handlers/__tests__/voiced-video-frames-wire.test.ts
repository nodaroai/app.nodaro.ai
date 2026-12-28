/**
 * Which pictures of its request a voiced run sends, read off the supplier's own
 * request for every model of the lane. The real voiced handler, frame step and
 * request builders run; the suppliers' clients record the request and stop.
 *
 * The end frame goes wherever the catalog lists one: beside the start frame on
 * a model that speaks the line itself, seated after the caller's references on
 * one that lip-syncs to the voice track (the track is a reference, and frames
 * travel with references there). It is left out only where the route says so
 * (`voicedEndFrameLeftOut`).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({ sent: [] as Array<Record<string, unknown>>, stopped: "the supplier's request is all this test reads" }))
const stopAt = (request: Record<string, unknown>): never => {
  h.sent.push(request)
  throw new Error(h.stopped)
}

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "update", "eq", "in"]) chain[m] = () => chain
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
// The suppliers' clients: the request each is handed, and no further.
vi.mock("@/providers/kie/client.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runKieTask: async (_model: string, input: Record<string, unknown>) => stopAt(input),
  runVeoTask: async (_model: string, prompt: string, imageUrls: string[], options: Record<string, unknown>) => stopAt({ prompt, imageUrls, ...options }),
}))
vi.mock("@/providers/kie/kling3-client.js", () => ({ kling3Generate: async (params: Record<string, unknown>) => stopAt(params) }))
vi.mock("@/providers/replicate/client.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runReplicatePrediction: async (call: { input: Record<string, unknown> }) => stopAt(call.input),
}))
// The router's send (providers/router.ts `imageToVideo`): the frame step, then the model's own request builder.
vi.mock("@/providers/index.js", () => ({
  imageToVideo: async (imageUrl: string | undefined, model: string, prompt?: string, duration?: number, endFrameUrl?: string, options?: Record<string, unknown>) => {
    const { applyFrameFitAndDelivery } = await import("../../../lib/video-frame-dispatch.js")
    const shaped = await applyFrameFitAndDelivery({ model, imageUrl, endFrameUrl, prompt, options: options as never })
    if (getModel(model)?.routeOnly === true) {
      const built = routeOnlyVideoBody({ model, prompt: shaped.prompt, imageUrl: shaped.imageUrl, endFrameUrl: shaped.endFrameUrl, duration, options: shaped.options, voiced: true })
      if (!("body" in built)) throw new Error(`uncarried: ${built.uncarried.join(", ")}`)
      return stopAt(built.body)
    }
    const provider = model === "kling-3-omni" ? new ReplicateVideoProvider() : new KieVideoProvider()
    return provider.imageToVideo(shaped.imageUrl, shaped.prompt, model, duration, shaped.endFrameUrl, shaped.options)
  },
  textToVideo: vi.fn(), videoToVideo: vi.fn(), lipSync: vi.fn(), lipSyncVideo: vi.fn(), motionTransfer: vi.fn(), videoUpscale: vi.fn(), speechToVideo: vi.fn(),
}))
// Every picture, and the voice track, is one its model takes as it is: its link is sent unchanged.
vi.mock("@/lib/video-frame-fit.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareVideoFrames: async (a: { imageUrl?: string; endFrameUrl?: string }) => ({ ...(a.imageUrl ? { imageUrl: a.imageUrl } : {}), ...(a.endFrameUrl ? { endFrameUrl: a.endFrameUrl } : {}), applied: [] }),
}))
vi.mock("@/lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(100) })),
}))
vi.mock("@/lib/image-metadata.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  imageHasMetadata: () => false,
}))
vi.mock("@/providers/kie/reference-audio-convert.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareReferenceAudioUrls: async (_provider: string, urls: string[]) => urls,
}))
vi.mock("sharp", () => ({ default: () => ({ metadata: async () => ({ format: "jpeg", width: 1024, height: 1024 }) }) }))
vi.mock("@/lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  uploadBufferToR2: vi.fn(async () => "https://media.example/track.mp3"),
}))
vi.mock("@/providers/elevenlabs/direct-tts.js", () => ({ directElevenLabsTTS: vi.fn(async () => Buffer.from("speech")), stripAudioTags: (text: string) => text }))
vi.mock("../../shared.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shared.js")>()),
  setJobProgress: vi.fn(async () => undefined),
  withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
}))

import { getVideoAudioCapability, isVeoProvider, videoModelCanSpeakDialogue, videoProviderReferenceSyntax, VIDEO_GEN_PROVIDERS, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import { getModel, hasFeature } from "@nodaro/shared/model-catalog"
import { imageBindingFor } from "@nodaro/prompts/assembly"
import { KieVideoProvider } from "../../../providers/kie/video.js"
import { ReplicateVideoProvider } from "../../../providers/replicate/video.js"
import { routeOnlyVideoBody } from "../../../providers/route-only/video-request.js"
import { admissionRouteRequest, seatedLikeTheProvider } from "../../../ee/billing/video-route-request.js"
import { voicedEndFrameLeftOut } from "../../../lib/voiced-dialogue-lines.js"
import { videoAIHandlers } from "../video-ai.js"

const START = "https://media.example/start.jpg"
const END = "https://media.example/end.jpg"
const REF = "https://media.example/ref.jpg"

/** Every model a voiced run can be sent to. */
const LANE = VIDEO_GEN_PROVIDERS.filter((id) => videoModelCanSpeakDialogue(id))
const drivenByTrack = (provider: string) => getVideoAudioCapability(provider).mode === "audio_driven"
const takesReferences = (provider: string) => (VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 0) > 0

/** A voiced run as its route queues and records it. */
const jobInput = (provider: string, media: Record<string, unknown>) => ({
  provider, prompt: "she greets the room", duration: 8, voicedAudioAddon: 25,
  characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }], dialogue: [{ speaker: "Anna", line: "good morning" }], ...media,
})

/** The request of a voiced run's voice send. */
async function sendOf(provider: string, media: Record<string, unknown>): Promise<Record<string, unknown>> {
  h.sent.length = 0
  await expect(videoAIHandlers["voiced-video"]!(
    { name: "voiced-video", id: "bull-1", data: { jobId: "job-1", ...jobInput(provider, media) }, updateProgress: vi.fn() } as never,
    { jobId: "job-1", jobUserId: "user-1", usageLogId: "log-1", shouldWatermark: false },
  )).rejects.toThrow(h.stopped)
  return h.sent[0]!
}

/** The pictures a request carries, whichever fields hold them. */
const picturesOf = (request: Record<string, unknown>) =>
  [...new Set([...JSON.stringify(request).matchAll(/media\.example\/(\w+)\.jpg/g)].map((m) => m[1]!))].sort()

beforeEach(() => { vi.clearAllMocks() })

describe("the pictures a voiced run sends", () => {
  it.each(LANE)("%s: the start and the end frame, and the voice it lip-syncs to", async (provider) => {
    const sent = await sendOf(provider, { imageUrl: START, endFrameUrl: END })
    expect(picturesOf(sent)).toEqual(hasFeature(provider, "end-frame") ? ["end", "start"] : ["start"])
    expect(JSON.stringify(sent).includes("media.example/track.mp3")).toBe(drivenByTrack(provider))
  })

  it.each(LANE.filter(takesReferences))("%s: the reference picture beside both frames, none dropped", async (provider) => {
    const sent = await sendOf(provider, { imageUrl: START, endFrameUrl: END, referenceImageUrls: [REF] })
    expect(picturesOf(sent)).toEqual(["end", "ref", "start"])
  })

  it.each(LANE.filter(drivenByTrack))("%s: the frames sit after the references, named as the first and the last picture", async (provider) => {
    const sent = await sendOf(provider, { imageUrl: START, endFrameUrl: END, referenceImageUrls: [REF] })
    expect(sent.reference_image_urls).toEqual([REF, START, END])
    const { ordinal } = imageBindingFor(videoProviderReferenceSyntax(provider))
    expect(sent.prompt).toContain(`${ordinal(2)} as the opening (first) frame`)
    expect(sent.prompt).toContain(`${ordinal(3)} as the closing (last) frame`)
  })

  it.each(LANE.filter(takesReferences))("%s: an end frame with no start frame goes, or stays out as the caller is told", async (provider) => {
    const media = { endFrameUrl: END, referenceImageUrls: [REF] }
    // VEO's references-only mode is named by the route, which queues it with the job.
    const sent = await sendOf(provider, { ...media, ...(isVeoProvider(provider) && { generationType: "REFERENCE_2_VIDEO" }) })
    expect(picturesOf(sent)).toEqual(voicedEndFrameLeftOut(media, provider) ? ["ref"] : ["end", "ref"])
    expect(voicedEndFrameLeftOut(media, provider) === undefined, "only a model driven by the track takes it alone").toBe(drivenByTrack(provider))
  })

  it.each(LANE.filter(drivenByTrack))("%s: the alternate route is asked about the very pictures that are sent", async (provider) => {
    for (const media of [{ imageUrl: START, endFrameUrl: END }, { endFrameUrl: END }, { imageUrl: START, endFrameUrl: END, referenceImageUrls: [REF] }]) {
      const sent = await sendOf(provider, media)
      const asked = seatedLikeTheProvider(admissionRouteRequest({
        jobId: "job-1", jobType: "voiced-video", model: provider, parent: null, service: "voiced-video", input: jobInput(provider, media), pricedSec: 8,
      }))
      expect(asked.referenceImageUrls).toEqual(sent.reference_image_urls)
      expect([asked.firstFrameUrl, asked.lastFrameUrl, sent.first_frame_url, sent.last_frame_url]).toEqual([undefined, undefined, undefined, undefined])
      expect([asked.referenceAudioUrls.length, (sent.reference_audio_urls as string[]).length]).toEqual([1, 1])
    }
  })

  // VEO reads its pictures by the mode a request names, and its references-only mode reads the references alone.
  describe.each(LANE.filter(isVeoProvider))("%s, whatever mode the request names beside its start frame", (provider) => {
    const REFS = [REF, "https://media.example/ref2.jpg", "https://media.example/ref3.jpg"]

    it.each([
      ["a reference", { referenceImageUrls: [REF] }, [REF, START], "REFERENCE_2_VIDEO"],
      ["an end frame and a reference", { endFrameUrl: END, referenceImageUrls: [REF] }, [REF, START, END], "REFERENCE_2_VIDEO"],
      ["the three references it takes: the start frame keeps its seat", { referenceImageUrls: REFS }, [REFS[0], REFS[1], START], "REFERENCE_2_VIDEO"],
      ["an end frame", { endFrameUrl: END }, [START, END], undefined],
      ["nothing else", {}, [START], undefined],
    ])("%s: the pictures sent are the same", async (_name, media, pictures, mode) => {
      const request = { imageUrl: START, duration: 4, ...media }
      const sent = await sendOf(provider, request)
      expect(sent.imageUrls).toEqual(pictures)
      expect(sent.generationType).toBe(mode)
      // References make an 8 s clip whatever was asked; without them the asked length stands.
      expect(sent.duration).toBe(mode ? 8 : 4)
      if (mode) expect(sent.prompt).toContain(`${imageBindingFor(videoProviderReferenceSyntax(provider)).ordinal(pictures.indexOf(START) + 1)} as the opening (first) frame`)
      for (const generationType of ["TEXT_2_VIDEO", "FIRST_AND_LAST_FRAMES_2_VIDEO", "REFERENCE_2_VIDEO"]) {
        expect(await sendOf(provider, { ...request, generationType }), generationType).toEqual(sent)
      }
    })
  })

  it("MiniMax Hailuo 3 with both frames and five references is sent the seven pictures it is priced on", async () => {
    const references = Array.from({ length: 5 }, (_, i) => `https://media.example/ref${i + 1}.jpg`)
    const sent = await sendOf("minimax-h3", { imageUrl: START, endFrameUrl: END, referenceImageUrls: references })
    expect(sent.reference_image_urls).toEqual([...references, START, END])
  })
})
