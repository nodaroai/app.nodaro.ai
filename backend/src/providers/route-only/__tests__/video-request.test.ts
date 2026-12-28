/**
 * The request a run of a video model served only by a route is sent with
 * (providers/route-only/video-request.ts): built straight from the call, with
 * unset settings filled by the model's own request defaults, and seated as
 * admission asked the route about it (ee/billing/video-route-request.ts
 * `admissionRouteRequest` then `seatedLikeTheProvider`) — what was decided and
 * priced is what is sent, at every length (an unset one, Auto, a stated one)
 * and on the voiced lane. A setting the model does not offer (another model's,
 * left on the node) is dropped; one it offers that the request cannot carry
 * fails the call. Against the test-only fixture.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

// The frame fit reads a frame's pixels only to aim it at a measured canvas; the fixture has none
// (held below), so the fit sends every frame as it came.
vi.mock("@/lib/video-frame-fit.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/video-frame-fit.js")>()),
  prepareVideoFrames: async (a: { imageUrl?: string; endFrameUrl?: string }) => ({ ...(a.imageUrl ? { imageUrl: a.imageUrl } : {}), ...(a.endFrameUrl ? { endFrameUrl: a.endFrameUrl } : {}), applied: [] }),
}))

await vi.hoisted(async () => (await import("../../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { ROUTE_ONLY_VIDEO_ROUTES } from "@nodaro/render-rules"
import { applyVideoNegativePrompt, pricedOutputDurationSec } from "@nodaro/shared/models"
import { ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_ROUTE } from "../../../__tests__/helpers/route-only-fixture.js"
import { routeOnlyVideoBody, type RouteOnlyVideoCall } from "../video-request.js"
import { routeOnlyVideoOptions } from "../../../lib/route-only-levers.js"
import { alternateRouteRequestOf } from "../../../lib/alternate-route-request.js"
import { admissionRouteRequest, seatedLikeTheProvider } from "../../../ee/billing/video-route-request.js"
import { applyFrameFitAndDelivery } from "../../../lib/video-frame-dispatch.js"
import { hasMeasuredCanvas } from "../../../lib/video-frame-fit.js"
import type { AlternateRouteJobType } from "../../../lib/alternate-route-request.js"

const MODEL = ROUTE_ONLY_FIXTURE_VIDEO
const FRAME = "https://media.example/jobs/j-1/start.png"
const END = "https://media.example/jobs/j-1/end.png"
const REF = "https://media.example/jobs/j-1/ref.jpg"
const CLIP = "https://media.example/jobs/j-1/clip.mp4"
const VOICE = "https://media.example/jobs/j-1/voice.mp3"
const TRACK = "https://media.example/jobs/j-1/dialogue.mp3"

function bodyOf(call: RouteOnlyVideoCall): Record<string, unknown> {
  const built = routeOnlyVideoBody(call)
  if (!("body" in built)) throw new Error(`uncarried: ${built.uncarried.join(", ")}`)
  return built.body
}

describe("the body of a call", () => {
  it("fills every unset setting from the model's own request defaults", () => {
    const defaults = ROUTE_ONLY_FIXTURE_VIDEO_ROUTE.requestDefaults
    expect(bodyOf({ model: MODEL, prompt: "a cat" })).toEqual({
      prompt: "a cat",
      resolution: defaults.resolution,
      duration: defaults.durationSec,
      aspect_ratio: defaults.aspectRatio,
      generate_audio: defaults.sound,
    })
  })

  it("keeps what the call states", () => {
    const body = bodyOf({ model: MODEL, prompt: "a cat", duration: 8, aspectRatio: "9:16", options: { resolution: "1080p", generateAudio: false } })
    expect(body).toMatchObject({ resolution: "1080p", duration: 8, aspect_ratio: "9:16", generate_audio: false })
  })

  it("seats a frame with references as a reference image, named in the prompt", () => {
    const body = bodyOf({ model: MODEL, prompt: "a cat", imageUrl: FRAME, options: { referenceImageUrls: [REF] } })
    expect(body.first_frame_url).toBeUndefined()
    expect(body.reference_image_urls).toEqual(expect.arrayContaining([FRAME, REF]))
    expect(String(body.prompt)).not.toBe("a cat")
  })

  it("is read by the route request table with nothing left over", () => {
    const body = bodyOf({ model: MODEL, prompt: "a cat", imageUrl: FRAME, endFrameUrl: END, duration: 10, options: { outputFormat: "mov", referenceTaskType: "reference" } })
    expect(alternateRouteRequestOf(body, { jobId: "j-1", jobType: "image-to-video", model: MODEL, parent: null })).not.toBeNull()
  })
})

describe("another model's settings left on the node", () => {
  it.each([
    ["a content filter", { nsfwChecker: true }],
    ["a Kling mode", { mode: "pro" }],
    ["a CFG scale", { cfgScale: 0.5 }],
    ["a fixed camera", { cameraFixed: true }],
    ["a Grok mode", { grokMode: "spicy" }],
    ["a trim", { videoTrimStart: 0, videoTrimEnd: 3 }],
    ["web search on a model that offers none", { webSearch: true }],
    ["an output format on a model that offers none", { outputFormat: "webm" }],
    ["a seed on a model that takes none", { seed: 0 }],
    ["a frame rate on a model that offers none", { fps: 30 }],
    ["HDR on a model that offers none", { dynamicRange: "hdr" }],
  ])("are dropped, and the run goes ahead: %s", (_name, options) => {
    expect(bodyOf({ model: MODEL, prompt: "a cat", options: options as never })).toEqual(bodyOf({ model: MODEL, prompt: "a cat" }))
  })

  it("a negative prompt is folded into the prompt, as the default request folds it", () => {
    const body = bodyOf({ model: MODEL, prompt: "a cat", options: { negativePrompt: "blur" } })
    expect(body.prompt).toBe(applyVideoNegativePrompt("a cat", "blur", MODEL).prompt)
    expect(body.prompt).not.toBe("a cat")
  })
})

describe("a setting the model offers that the request cannot carry", () => {
  // A model that offers web search, HDR and an output format the route request has no field for.
  const offering: ModelCatalogEntry = {
    ...MODEL_CATALOG[MODEL]!,
    features: [...(MODEL_CATALOG[MODEL]!.features ?? []), "google-search", "hdr"],
    outputFormats: ["mp4", "mov", "webm"],
  }

  it.each([
    ["web search on", { webSearch: true }, "Web search"],
    ["HDR", { dynamicRange: "hdr" }, "HDR"],
    ["an output format the route has no field for", { outputFormat: "webm" }, "Output format"],
  ])("is refused, named: %s", (_name, options, label) => {
    expect(routeOnlyVideoOptions(offering, options as never).refused).toEqual([label])
  })

  it("its values the request carries go through: web search off, SDR, MOV", () => {
    const judged = routeOnlyVideoOptions(offering, { webSearch: false, dynamicRange: "sdr", outputFormat: "mov", onProgress: () => {}, frameFit: "cover" } as never)
    expect(judged.refused).toEqual([])
    expect(judged.options).toMatchObject({ webSearch: false, dynamicRange: "sdr", outputFormat: "mov", frameFit: "cover" })
  })

  it("a key no rule knows fails closed, never sent unjudged", () => {
    expect(routeOnlyVideoOptions(offering, { brandNewLever: 1 } as never).refused).toEqual(["brandNewLever"])
  })
})

describe("what is sent is what admission asked the route about", () => {
  // A job's input, and the call the worker makes from it (the start frame positional, the rest as options).
  const cases: Array<[string, Record<string, unknown>, RouteOnlyVideoCall]> = [
    ["text only, every setting unset", { prompt: "a cat" }, { model: MODEL, prompt: "a cat" }],
    ["an Auto length", { prompt: "a cat", duration: -1 }, { model: MODEL, prompt: "a cat", duration: -1 }],
    ["a start and an end frame", { prompt: "a cat", imageUrl: FRAME, endFrameUrl: END, duration: 8, resolution: "1080p" },
      { model: MODEL, prompt: "a cat", imageUrl: FRAME, endFrameUrl: END, duration: 8, options: { resolution: "1080p" } }],
    ["a frame with reference images, a clip and a voice", { prompt: "a cat", imageUrl: FRAME, referenceImageUrls: [REF], referenceVideoUrls: [CLIP], referenceAudioUrls: [VOICE], aspectRatio: "9:16" },
      { model: MODEL, prompt: "a cat", imageUrl: FRAME, options: { referenceImageUrls: [REF], referenceVideoUrls: [CLIP], referenceAudioUrls: [VOICE], aspectRatio: "9:16" } }],
    ["no sound", { prompt: "a cat", generateAudio: false, duration: 10 }, { model: MODEL, prompt: "a cat", duration: 10, options: { generateAudio: false } }],
    ["a negative prompt", { prompt: "a cat", negativePrompt: "blur" }, { model: MODEL, prompt: "a cat", options: { negativePrompt: "blur" } }],
    ["another model's settings", { prompt: "a cat", cfgScale: 0.5, mode: "pro", cameraFixed: true, seed: 3 },
      { model: MODEL, prompt: "a cat", options: { cfgScale: 0.5, mode: "pro", cameraFixed: true, seed: 3 } as never }],
    // Dialogue on a lane that sends no dialogue track: not voiced on either side.
    ["dialogue on an image-to-video run", { prompt: "a cat", imageUrl: FRAME, dialogue: [{ character: "cat", text: "Hello" }], characterVoices: { cat: "voice-1" } },
      { model: MODEL, prompt: "a cat", imageUrl: FRAME }],
  ]

  const pick = (r: Record<string, unknown>) => ({
    prompt: r.prompt, resolution: r.resolution, durationSec: r.durationSec, aspectRatio: r.aspectRatio, generateAudio: r.generateAudio,
    firstFrameUrl: r.firstFrameUrl, lastFrameUrl: r.lastFrameUrl,
    referenceImageUrls: r.referenceImageUrls, referenceVideoUrls: r.referenceVideoUrls, referenceAudioUrls: r.referenceAudioUrls,
  })

  /** What admission asks for a job: the seconds its price id names handed in, as the hold reads them. */
  function askedOf(jobType: AlternateRouteJobType, input: Record<string, unknown>) {
    return seatedLikeTheProvider(admissionRouteRequest({
      jobId: "j-1", jobType, model: MODEL, parent: null, service: jobType, input: { provider: MODEL, ...input },
      pricedSec: pricedOutputDurationSec(MODEL, input.duration as number | undefined),
    }))
  }

  it.each(cases)("%s, after the router's frame step", async (_name, _input, call) => {
    // The router shapes frames before it dispatches (providers/router.ts `imageToVideo`): for a model
    // with no measured canvas and no delivery of its own, the call reaches the provider as it was.
    expect(hasMeasuredCanvas({ provider: MODEL, resolution: "720p", aspectRatio: "16:9", sourceWidth: 1280, sourceHeight: 720 })).toBe(false)
    const shaped = await applyFrameFitAndDelivery({ model: MODEL, imageUrl: call.imageUrl, endFrameUrl: call.endFrameUrl, prompt: call.prompt, options: call.options })
    expect(shaped.delivery).toBe("frame")
    expect(bodyOf({ ...call, imageUrl: shaped.imageUrl, endFrameUrl: shaped.endFrameUrl, prompt: shaped.prompt, options: shaped.options })).toEqual(bodyOf(call))
  })

  it.each(cases)("%s", (_name, input, call) => {
    const jobType = input.imageUrl ? "image-to-video" as const : "text-to-video" as const
    const asked = askedOf(jobType, input)
    const sent = alternateRouteRequestOf(bodyOf(call), { jobId: "j-1", jobType, model: MODEL, parent: null })
    expect(sent).not.toBeNull()
    expect(pick(sent as unknown as Record<string, unknown>)).toEqual(pick(asked as unknown as Record<string, unknown>))
  })

  it("an unset length is asked at the length it is priced at, on both sides", () => {
    const sent = alternateRouteRequestOf(bodyOf({ model: MODEL, prompt: "a cat" }), { jobId: "j-1", jobType: "text-to-video", model: MODEL, parent: null })
    expect(sent?.durationSec).toBe(pricedOutputDurationSec(MODEL, undefined))
    expect(askedOf("text-to-video", { prompt: "a cat" }).durationSec).toBe(pricedOutputDurationSec(MODEL, undefined))
  })

  describe("with no row of request defaults for the model (the catalog check fails such a model; both sides still agree)", () => {
    const routes = ROUTE_ONLY_VIDEO_ROUTES as Record<string, unknown>
    const row = routes[MODEL]
    afterEach(() => { routes[MODEL] = row })

    it.each(cases.slice(0, 2))("%s", (_name, input, call) => {
      delete routes[MODEL]
      const asked = askedOf("text-to-video", input)
      const sent = alternateRouteRequestOf(bodyOf(call), { jobId: "j-1", jobType: "text-to-video", model: MODEL, parent: null })
      expect(sent).not.toBeNull()
      expect(pick(sent as unknown as Record<string, unknown>)).toEqual(pick(asked as unknown as Record<string, unknown>))
      // An unset length falls back to the length the price names, on both sides.
      if (input.duration === undefined) expect(sent?.durationSec).toBe(pricedOutputDurationSec(MODEL, undefined))
    })
  })

  it.each([
    ["its start frame", { imageUrl: FRAME }, 1],
    ["its start and its end frame", { imageUrl: FRAME, endFrameUrl: END }, 2],
    ["its end frame alone", { endFrameUrl: END }, 1],
    ["both frames after a reference picture", { imageUrl: FRAME, endFrameUrl: END, referenceImageUrls: [REF] }, 3],
  ])("a voiced run's voice send, with %s: sound off and one reference voice, as admission read the voiced job", (_name, pictures, count) => {
    const input = { prompt: "a cat says hello", ...pictures, dialogue: [{ character: "cat", text: "Hello" }], characterVoices: { cat: "voice-1" } }
    const asked = askedOf("voiced-video", input)
    // The voiced-video lane's first send carries the dialogue track as reference audio, sound off, beside the run's own pictures.
    const { imageUrl, endFrameUrl, referenceImageUrls }: { imageUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[] } = pictures
    const call: RouteOnlyVideoCall = { model: MODEL, prompt: input.prompt, imageUrl, endFrameUrl, voiced: true, options: { referenceAudioUrls: [TRACK], generateAudio: false, referenceImageUrls } }
    const sent = alternateRouteRequestOf(bodyOf(call), { jobId: "j-1", jobType: "voiced-video", model: MODEL, parent: null })
    expect(sent).not.toBeNull()
    const both = [pick(sent as unknown as Record<string, unknown>), pick(asked as unknown as Record<string, unknown>)]
      .map((r) => ({ ...r, referenceAudioUrls: (r.referenceAudioUrls as unknown[] | undefined)?.length }))
    expect(both[0]).toEqual(both[1])
    expect(both[0]).toMatchObject({ generateAudio: false, referenceAudioUrls: 1 })
    // The track is a reference, so the frames travel with it as reference pictures.
    expect(both[0]!.referenceImageUrls).toHaveLength(count)
  })
})
