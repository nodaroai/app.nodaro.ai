/**
 * Seedance 2.6, Seedance 2.6 Flash and Muse Image 2, the first catalog models
 * served only by a route (decided 2026-12-21): what each run is held on, what
 * it is refused before its hold, and the request its send carries, per mode.
 * Against the shipped catalog (no fixture): the generic rules are held by
 * route-only-gate.test.ts, video-request.test.ts and route-only-catalog.test.ts.
 *
 *  - Seedance 2.6: text, a start frame, first and last frames, references.
 *    No edit, no extend, no draft, no MOV, no seed, no Auto length.
 *  - Seedance 2.6 Flash: the same, plus an edit of one clip (its length the
 *    clip's, at its ratio: Auto, its one Auto, which records the clip's real
 *    length like every Seedance edit) and Extend Video (its own price id, at
 *    the clip's own frame). No generation at Auto length.
 *  - Muse Image 2: text to image with references, and an edit (Modify Image)
 *    that always arrives with a ratio.
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { normalizeModelInput } from "@nodaro/shared/model-catalog"
import { FRAME_MODE_ADAPTIVE_ONLY_ASPECT, NATIVE_ADAPTIVE_ASPECT, pricedOutputDurationSec, refVideoMinBilledSec } from "@nodaro/shared/models"
import { lengthFollowingBoundSec, nodeRouteRequestSettings, offersAutoLengthGeneration, routeOnlyRunsOnJobType, routeOnlyVideoModelOfExtend, routedPriceHeadOf, routeRequestSettings } from "@nodaro/render-rules"
import { routeOnlyHoldRefusal, routeOnlyModelOfPriceId } from "../route-only-gate.js"
import { routeOnlyEntryOf, routeOnlyImageSendSettings, routeOnlyVideoOptions } from "../route-only-levers.js"
import { imageRouteRequestOfInput, imageRouteRequestOfSend } from "../image-route-request.js"
import { imageToImageAspectRatio } from "../image-auto-aspect.js"
import { routeOnlyVideoBody, type RouteOnlyVideoCall } from "../../providers/route-only/video-request.js"
import { alternateRouteRequestOf, type AlternateRouteJobType } from "../alternate-route-request.js"
import { admissionRouteRequest, seatedLikeTheProvider } from "../../ee/billing/video-route-request.js"
import { billedRefVideoSeconds } from "../../ee/billing/seedance2-ref-video-credits.js"
import { resolveVideoRequestNorm, videoRequestReferenceMedia } from "../video-request-norm.js"

const JOB = "44444444-4444-4444-8444-444444444444"
const FRAME = "https://media.example/jobs/j-1/start.png"
const END = "https://media.example/jobs/j-1/end.png"
const REF = "https://media.example/jobs/j-1/ref.png"
const CLIP = "https://media.example/jobs/j-1/clip.mp4"

function bodyOf(call: RouteOnlyVideoCall): Record<string, unknown> {
  const built = routeOnlyVideoBody(call)
  if (!("body" in built)) throw new Error(`uncarried: ${built.uncarried.join(", ")}`)
  return built.body
}

describe("the catalog marks the three models, and the extend, as served only by a route", () => {
  it("each one, of its kind", () => {
    for (const id of ["seedance-2-6", "seedance-2-6-flash", "seedance-2-6-flash-extend", "muse-image-2", "muse-image-2-i2i"]) {
      expect(MODEL_CATALOG[id]?.routeOnly, id).toBe(true)
      expect(routeOnlyEntryOf(id)?.id, id).toBe(id)
    }
    // The extend is Seedance 2.6 Flash's: its runs are that model's extends, priced on its own rows.
    expect(routeOnlyVideoModelOfExtend("seedance-2-6-flash-extend")).toBe("seedance-2-6-flash")
    expect(routedPriceHeadOf("seedance-2-6-flash-extend:1080p:per-2000s:0.009u")).toEqual({ model: "seedance-2-6-flash", kind: "extend" })
    expect(routeOnlyModelOfPriceId("seedance-2-6-flash-extend:720p:per-2000s:0.0035u")).toBe("seedance-2-6-flash-extend")
  })

  it("both Seedance 2.6 models render a frame-led run at the frame's own shape", () => {
    for (const id of ["seedance-2-6", "seedance-2-6-flash"]) {
      expect(FRAME_MODE_ADAPTIVE_ONLY_ASPECT.has(id), id).toBe(true)
      expect(NATIVE_ADAPTIVE_ASPECT[id], id).toBe("adaptive")
    }
  })
})

describe("what each run is held on", () => {
  it.each([
    ["seedance-2-6:8s:720p", "text-to-video"],
    ["seedance-2-6:8s:4k", "image-to-video"],
    ["seedance-2-6-flash:8s:1080p", "text-to-video"],
    ["seedance-2-6-flash:8s:720p", "image-to-video"],
    ["seedance-2-6-flash-extend:720p:per-2000s:0.009u", "extend-video"],
    ["muse-image-2", "generate-image"],
    ["muse-image-2-i2i", "image-to-image"],
  ])("%s on %s", (priceId, jobType) => {
    expect(routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "a lighthouse" } })).toBeNull()
  })

  it("Seedance 2.6 Flash's edit, at its clip's length (Auto)", () => {
    const input = { prompt: "make it night", duration: -1, referenceTaskType: "edit", referenceVideoUrls: [CLIP] }
    expect(routeOnlyHoldRefusal({ priceId: "seedance-2-6-flash:6s:720p-ref", jobType: "text-to-video", input })).toBeNull()
  })

  it("Muse Image 2's edit lane, with its ratio", () => {
    expect(routeOnlyHoldRefusal({ priceId: "muse-image-2-i2i", jobType: "edit-image", input: { prompt: "a hat", imageUrl: FRAME, aspectRatio: "4:3" } })).toBeNull()
  })
})

describe("Auto length: Seedance 2.6 Flash's edit alone", () => {
  it("no menu offers either model an Auto generation; Seedance 2.5 Flash keeps its own", () => {
    expect(offersAutoLengthGeneration("seedance-2-6")).toBe(false)
    expect(offersAutoLengthGeneration("seedance-2-6-flash")).toBe(false)
    expect(offersAutoLengthGeneration("seedance-2-5-flash")).toBe(true)
  })

  it("Flash's Auto edit follows its clip's length like Seedance 2.5 Flash's, bounded at its longest clip", () => {
    for (const provider of ["seedance-2-5-flash", "seedance-2-6-flash"]) {
      expect(lengthFollowingBoundSec({ provider, duration: -1, referenceTaskType: "edit" }), provider).toBe(30)
    }
    expect(lengthFollowingBoundSec({ provider: "seedance-2-6", duration: -1, referenceTaskType: "edit" })).toBeUndefined()
  })
})

describe("what is refused before the hold", () => {
  it("an Auto length on a run that is not an edit (no route takes a generation at Auto length)", () => {
    for (const priceId of ["seedance-2-6:8s:720p", "seedance-2-6-flash:8s:720p"]) {
      expect(routeOnlyHoldRefusal({ priceId, jobType: "text-to-video", input: { prompt: "p", duration: -1 } }))
        .toMatchObject({ reason: "size_or_length", status: 422, priceId })
    }
  })

  it("an edit on Seedance 2.6 (it lists none): the declaration is dropped, so its Auto length is refused", () => {
    // The route normalizes an undeclared task type away before the job records it.
    expect(MODEL_CATALOG["seedance-2-6"]?.referenceTaskTypes).toBeUndefined()
    expect(routeOnlyHoldRefusal({ priceId: "seedance-2-6:8s:720p", jobType: "text-to-video", input: { prompt: "p", duration: -1, referenceVideoUrls: [CLIP] } }))
      .toMatchObject({ reason: "size_or_length" })
  })

  it("an extend on any lane but Extend Video, and Extend Video on a model with no extend of its own", () => {
    expect(routeOnlyRunsOnJobType("seedance-2-6-flash-extend", "extend-video")).toBe(true)
    expect(routeOnlyRunsOnJobType("seedance-2-6-flash-extend", "text-to-video")).toBe(false)
    expect(routeOnlyRunsOnJobType("seedance-2-6-flash", "extend-video")).toBe(false)
    expect(routeOnlyHoldRefusal({ priceId: "seedance-2-6-flash-extend:720p:per-2000s:0.009u", jobType: "text-to-video", input: {} })?.reason).toBe("step_not_offered")
    expect(routeOnlyHoldRefusal({ priceId: "seedance-2-6:8s:720p", jobType: "extend-video", input: {} })?.reason).toBe("step_not_offered")
  })

  it.each([
    ["a lip sync", "seedance-2-6-flash:8s:720p", "lip-sync"],
    ["a video edit lane of its own", "seedance-2-6-flash:8s:720p", "video-to-video"],
    ["a Generate Video Pro segment", "seedance-2-6:8s:720p", "generate-video-pro"],
    ["a character's picture", "muse-image-2", "generate-face"],
  ])("%s", (_name, priceId, jobType) => {
    expect(routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "p" } })?.reason).toBe("step_not_offered")
  })

  // Their route takes reference audio only beside a picture or a clip (decided 2026-12-21): a send
  // carrying audio and nothing to see can only fail, after its hold.
  const VOICED = { prompt: "p", dialogue: [{ speaker: "Anna", line: "Hello." }], characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }] }
  const VOICE = "https://media.example/jobs/j-1/voice.mp3"

  it("a voiced run with no picture: its dialogue track would be its only reference", () => {
    for (const priceId of ["seedance-2-6:8s:720p", "seedance-2-6-flash:8s:1080p"]) {
      expect(routeOnlyHoldRefusal({ priceId, jobType: "voiced-video", input: VOICED }), priceId)
        .toMatchObject({ reason: "setting_not_offered", status: 422, priceId, setting: "Dialogue with no picture" })
      // The voiced send carries no end frame (workers/handlers/video-ai.ts): one alone is still no picture.
      expect(routeOnlyHoldRefusal({ priceId, jobType: "voiced-video", input: { ...VOICED, endFrameUrl: END } })?.setting).toBe("Dialogue with no picture")
      // A start frame, a reference image or a clip goes with the track: held.
      for (const media of [{ imageUrl: FRAME }, { referenceImageUrls: [REF] }, { referenceVideoUrls: [CLIP] }]) {
        expect(routeOnlyHoldRefusal({ priceId, jobType: "voiced-video", input: { ...VOICED, ...media } }), JSON.stringify(media)).toBeNull()
      }
    }
  })

  it("reference audio alone, on either lane: refused naming it; beside a frame, a picture or a clip it is held", () => {
    for (const [priceId, jobType] of [["seedance-2-6:8s:720p", "text-to-video"], ["seedance-2-6-flash:8s:720p", "image-to-video"]] as const) {
      expect(routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "p", referenceAudioUrls: [VOICE] } }), priceId)
        .toMatchObject({ reason: "setting_not_offered", status: 422, setting: "Reference audio with no picture or video" })
      // A lone end frame joins the reference images once any reference is sent (`resolveSeedance2Inputs`).
      for (const media of [{ imageUrl: FRAME }, { endFrameUrl: END }, { referenceImageUrls: [REF] }, { referenceVideoUrls: [CLIP] }]) {
        expect(routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "p", referenceAudioUrls: [VOICE], ...media } }), JSON.stringify(media)).toBeNull()
      }
      // Blank entries are not sent: an audio list of blanks is no audio, and a picture list of blanks no picture.
      expect(routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "p", referenceAudioUrls: [""] } })).toBeNull()
      expect(routeOnlyHoldRefusal({ priceId, jobType, input: { prompt: "p", referenceAudioUrls: [VOICE], referenceImageUrls: [""] } })?.reason).toBe("setting_not_offered")
    }
  })

  it("an inpaint mask on Muse Image 2's edit, on Modify Image's lane and on Edit Image's", () => {
    expect(routeOnlyHoldRefusal({ priceId: "muse-image-2-i2i", jobType: "image-to-image", input: { prompt: "p", imageUrl: FRAME, maskUrl: REF } })?.reason).toBe("step_not_offered")
    expect(routeOnlyHoldRefusal({ priceId: "muse-image-2-i2i", jobType: "edit-image", input: { prompt: "p", imageUrl: FRAME, maskUrl: REF } })?.reason).toBe("step_not_offered")
  })
})

describe("the levers: only what the model lists is carried", () => {
  it("Seedance 2.6 Flash carries the edit and the extend it lists; Seedance 2.6 lists none, so none is sent", () => {
    const flash = routeOnlyEntryOf("seedance-2-6-flash")!
    const plain = routeOnlyEntryOf("seedance-2-6")!
    expect(routeOnlyVideoOptions(flash, { referenceTaskType: "edit" } as never)).toMatchObject({ refused: [], options: { referenceTaskType: "edit" } })
    expect(routeOnlyVideoOptions(flash, { referenceTaskType: "extend" } as never)).toMatchObject({ refused: [], options: { referenceTaskType: "extend" } })
    expect(routeOnlyVideoOptions(flash, { referenceTaskType: "made-up" } as never).refused).toEqual(["Reference mode"])
    expect(routeOnlyVideoOptions(plain, { referenceTaskType: "edit" } as never)).toMatchObject({ refused: [] })
    expect(routeOnlyVideoOptions(plain, { referenceTaskType: "edit" } as never).options.referenceTaskType).toBeUndefined()
  })

  it("the edit lane's size key is sent as the request's ratio", () => {
    const muse = routeOnlyEntryOf("muse-image-2-i2i")!
    expect(routeOnlyImageSendSettings(muse, { image_size: "16:9", resolution: "2K" })).toEqual({ refused: [], settings: { aspect_ratio: "16:9", resolution: "2K" } })
    // A ratio named both ways: the set one wins.
    expect(routeOnlyImageSendSettings(muse, { image_size: "4:3", aspect_ratio: undefined }).settings).toEqual({ aspect_ratio: "4:3" })
  })
})

describe("the request each mode sends", () => {
  it("text to video, unset: the model's own row (720p, 8 s, with sound), at 16:9 with no picture to take a shape from", () => {
    expect(bodyOf({ model: "seedance-2-6", prompt: "a lighthouse" })).toEqual({ prompt: "a lighthouse", resolution: "720p", duration: 8, aspect_ratio: "16:9", generate_audio: true })
    expect(bodyOf({ model: "seedance-2-6", prompt: "p", duration: 12, aspectRatio: "16:9", options: { resolution: "4k" } })).toEqual({ prompt: "p", resolution: "4k", duration: 12, aspect_ratio: "16:9", generate_audio: true })
  })

  it("a start frame, and first and last frames: at the frame's own shape, whatever ratio is named", () => {
    expect(bodyOf({ model: "seedance-2-6-flash", prompt: "p", imageUrl: FRAME, duration: 5 })).toEqual({ prompt: "p", resolution: "720p", duration: 5, aspect_ratio: "adaptive", generate_audio: true, first_frame_url: FRAME })
    expect(bodyOf({ model: "seedance-2-6", prompt: "p", imageUrl: FRAME, endFrameUrl: END, duration: 5, options: { aspectRatio: "16:9" } }))
      .toEqual({ prompt: "p", resolution: "720p", duration: 5, aspect_ratio: "adaptive", generate_audio: true, first_frame_url: FRAME, last_frame_url: END })
  })

  it("references: the ratio named is kept", () => {
    expect(bodyOf({ model: "seedance-2-6", prompt: "p", duration: 8, options: { referenceImageUrls: [REF], referenceVideoUrls: [CLIP], aspectRatio: "9:16" } }))
      .toEqual({ prompt: "p", resolution: "720p", duration: 8, aspect_ratio: "9:16", generate_audio: true, reference_image_urls: [REF], reference_video_urls: [CLIP] })
  })

  it("Seedance 2.6 Flash's edit: the clip, the edit declared, its length the clip's (Auto) and its ratio", () => {
    expect(bodyOf({ model: "seedance-2-6-flash", prompt: "make it night", duration: -1, options: { referenceVideoUrls: [CLIP], referenceTaskType: "edit", referenceImageUrls: [REF] } }))
      .toEqual({ prompt: "make it night", resolution: "720p", duration: -1, aspect_ratio: "adaptive", generate_audio: true, omni_reference_task_type: "edit", reference_image_urls: [REF], reference_video_urls: [CLIP] })
  })

  it("Seedance 2.6 Flash's extend: the tail, the extend declared, at the clip's own frame", () => {
    expect(bodyOf({ model: "seedance-2-6-flash", prompt: "go on", duration: 8, aspectRatio: "adaptive", options: { referenceVideoUrls: [CLIP], referenceTaskType: "extend", aspectRatio: "adaptive" } }))
      .toEqual({ prompt: "go on", resolution: "720p", duration: 8, aspect_ratio: "adaptive", generate_audio: true, omni_reference_task_type: "extend", reference_video_urls: [CLIP] })
  })

  it("never sends a draft, a MOV or a seed, which neither model offers", () => {
    for (const model of ["seedance-2-6", "seedance-2-6-flash"]) {
      const body = bodyOf({ model, prompt: "p", options: { draft: true, outputFormat: "mov", seed: 4 } as never })
      expect(body, model).toEqual({ prompt: "p", resolution: "720p", duration: 8, aspect_ratio: "16:9", generate_audio: true })
    }
  })

  it("Muse Image 2: text to image with references; its edit always arrives with a ratio", () => {
    expect(imageRouteRequestOfInput(JOB, "generate-image", { provider: "muse-image-2", prompt: "a cat", resolution: "2K", aspectRatio: "3:2", referenceImageUrls: [REF] }))
      .toEqual({ jobId: JOB, jobType: "generate-image", model: "muse-image-2", prompt: "a cat", resolution: "2K", aspectRatio: "3:2", inputImageUrls: [REF] })
    // Modify Image naming no ratio: "auto", resolved to the listed ratio nearest the photo.
    const asked = imageToImageAspectRatio("muse-image-2-i2i", undefined)
    const ratio = normalizeModelInput("muse-image-2-i2i", { aspectRatio: asked }, { sourceImage: { width: 1080, height: 1920 } }).aspectRatio
    expect(ratio).toBe("9:16")
    expect(imageRouteRequestOfInput(JOB, "image-to-image", { provider: "muse-image-2-i2i", prompt: "a hat", imageUrl: FRAME, aspectRatio: ratio, resolution: "1K" }))
      .toEqual({ jobId: JOB, jobType: "image-to-image", model: "muse-image-2-i2i", prompt: "a hat", resolution: "1K", aspectRatio: "9:16", inputImageUrls: [FRAME] })
    // The edit lane keeps its ratio (another model's edit sends it as a size of its own, not carried).
    expect(imageRouteRequestOfInput(JOB, "edit-image", { provider: "muse-image-2-i2i", prompt: "a hat", imageUrl: FRAME, aspectRatio: "4:3" }))
      .toEqual({ jobId: JOB, jobType: "edit-image", model: "muse-image-2-i2i", prompt: "a hat", aspectRatio: "4:3", inputImageUrls: [FRAME] })
    const sent = imageRouteRequestOfSend({ jobId: JOB, jobType: "edit-image" }, { model: "muse-image-2-i2i", prompt: "a hat", inputImageUrls: [FRAME], settings: { image_size: "4:3" } })
    expect(sent).toEqual({ request: { jobId: JOB, jobType: "edit-image", model: "muse-image-2-i2i", prompt: "a hat", inputImageUrls: [FRAME], aspectRatio: "4:3" } })
  })
})

describe("the shape of a run that sends no picture: 16:9, shown, asked and sent (decided 2026-12-21)", () => {
  const TRACK = "https://media.example/jobs/j-1/dialogue.mp3"
  const VOICE = "https://media.example/jobs/j-1/voice.mp3"

  it("the route request: \"adaptive\", asked or unset, is 16:9 with no picture; kept with one, while not known, and on an edit or an extend", () => {
    for (const model of ["seedance-2-6", "seedance-2-6-flash"]) {
      expect(routeRequestSettings({ model, pictured: false }).aspectRatio, model).toBe("16:9")
      expect(routeRequestSettings({ model, aspectRatio: "adaptive", pictured: false }).aspectRatio, model).toBe("16:9")
      expect(routeRequestSettings({ model, aspectRatio: "9:16", pictured: false }).aspectRatio, model).toBe("9:16")
      expect(routeRequestSettings({ model, aspectRatio: "adaptive", pictured: true }).aspectRatio, model).toBe("adaptive")
      expect(routeRequestSettings({ model, aspectRatio: "adaptive" }).aspectRatio, model).toBe("adaptive")
      // A node's own reading, with its wiring and without.
      expect(nodeRouteRequestSettings(model, {}, false).aspectRatio, model).toBe("16:9")
      expect(nodeRouteRequestSettings(model, {}, true).aspectRatio, model).toBe("adaptive")
      expect(nodeRouteRequestSettings(model, {}).aspectRatio, model).toBe("adaptive")
    }
    for (const referenceTaskType of ["edit", "extend"]) {
      expect(routeRequestSettings({ model: "seedance-2-6-flash", referenceTaskType, pictured: false }).aspectRatio, referenceTaskType).toBe("adaptive")
    }
    // Seedance 2.5 is unchanged.
    expect(routeRequestSettings({ model: "seedance-2-5", aspectRatio: "adaptive", pictured: false }).aspectRatio).toBe("adaptive")
  })

  // An edit or an extend keeps its clip's own shape, landscape or portrait: the
  // no-picture rule is a generation's, never theirs (decided 2026-12-22).
  it("the routes' normalization: a declared edit or extend with no picture keeps \"adaptive\" and discloses no move", () => {
    const run = (sec: number, referenceTaskType: string, duration: number) => resolveVideoRequestNorm({
      provider: "seedance-2-6-flash", aspectRatio: "adaptive", resolution: "720p", duration, referenceTaskType,
      referenceMedia: videoRequestReferenceMedia({ referenceVideoUrls: [CLIP] }, [sec]), pictured: false,
    })
    // A landscape clip and a portrait one alike: the shape is the clip's, so "adaptive" is sent.
    for (const sec of [4, 9.5, 30]) {
      const edit = run(sec, "edit", -1)
      expect(edit.referenceTaskType).toBe("edit")
      expect(edit.aspectRatio, `edit of ${sec} s`).toBe("adaptive")
      expect(edit.adjustments.filter((a) => a.field === "aspectRatio"), `edit of ${sec} s`).toEqual([])
    }
    const extend = run(6, "extend", 5)
    expect(extend.referenceTaskType).toBe("extend")
    expect(extend.aspectRatio).toBe("adaptive")
    expect(extend.adjustments.filter((a) => a.field === "aspectRatio")).toEqual([])
    // A generation that sends no picture is still made at 16:9, and says so: an undeclared run, and a declared reference.
    for (const referenceTaskType of ["auto", "reference"]) {
      const generation = run(6, referenceTaskType, 8)
      expect(generation.aspectRatio, referenceTaskType).toBe("16:9")
      expect(generation.adjustments.map((a) => a.field), referenceTaskType).toContain("aspectRatio")
    }
  })

  it("the body: a picture keeps \"adaptive\" (a frame, a lone end frame, a reference image, a frame beside a clip); none sends 16:9", () => {
    const sent = (call: RouteOnlyVideoCall) => bodyOf(call).aspect_ratio
    expect(sent({ model: "seedance-2-6", prompt: "p", aspectRatio: "adaptive" })).toBe("16:9")
    expect(sent({ model: "seedance-2-6", prompt: "p", options: { referenceVideoUrls: [CLIP] } })).toBe("16:9")
    expect(sent({ model: "seedance-2-6-flash", prompt: "p", endFrameUrl: END })).toBe("adaptive")
    expect(sent({ model: "seedance-2-6", prompt: "p", options: { referenceImageUrls: [REF] } })).toBe("adaptive")
    expect(sent({ model: "seedance-2-6", prompt: "p", imageUrl: FRAME, options: { referenceVideoUrls: [CLIP] } })).toBe("adaptive")
  })

  describe("what is sent is what admission asked the route about", () => {
    // A job's input, and the call the worker makes from it (the start frame positional, the rest as options).
    const cases: Array<[string, AlternateRouteJobType, Record<string, unknown>, RouteOnlyVideoCall]> = [
      ["text only, ratio unset", "text-to-video", { prompt: "p" }, { model: "seedance-2-6", prompt: "p" }],
      ["text only, \"adaptive\" named", "text-to-video", { prompt: "p", aspectRatio: "adaptive" }, { model: "seedance-2-6", prompt: "p", aspectRatio: "adaptive" }],
      ["a start frame", "image-to-video", { prompt: "p", imageUrl: FRAME }, { model: "seedance-2-6", prompt: "p", imageUrl: FRAME }],
      ["a lone end frame", "image-to-video", { prompt: "p", endFrameUrl: END }, { model: "seedance-2-6-flash", prompt: "p", endFrameUrl: END }],
      ["a reference image alone", "text-to-video", { prompt: "p", referenceImageUrls: [REF] }, { model: "seedance-2-6", prompt: "p", options: { referenceImageUrls: [REF] } }],
      ["a reference clip alone", "text-to-video", { prompt: "p", referenceVideoUrls: [CLIP] }, { model: "seedance-2-6", prompt: "p", options: { referenceVideoUrls: [CLIP] } }],
      ["a frame beside a reference clip and a voice", "image-to-video", { prompt: "p", imageUrl: FRAME, referenceVideoUrls: [CLIP], referenceAudioUrls: [VOICE] },
        { model: "seedance-2-6", prompt: "p", imageUrl: FRAME, options: { referenceVideoUrls: [CLIP], referenceAudioUrls: [VOICE] } }],
      ["Flash's edit", "text-to-video", { prompt: "p", referenceVideoUrls: [CLIP], referenceTaskType: "edit", duration: -1 },
        { model: "seedance-2-6-flash", prompt: "p", duration: -1, options: { referenceVideoUrls: [CLIP], referenceTaskType: "edit" } }],
    ]
    const pick = (r: Record<string, unknown>) => ({ aspectRatio: r.aspectRatio, firstFrameUrl: r.firstFrameUrl, referenceImageUrls: r.referenceImageUrls })
    const askedOf = (jobType: AlternateRouteJobType, model: string, input: Record<string, unknown>) => seatedLikeTheProvider(admissionRouteRequest({
      jobId: "j-1", jobType, model, parent: null, service: jobType, input: { provider: model, ...input },
      pricedSec: pricedOutputDurationSec(model, input.duration as number | undefined),
    }))

    it.each(cases)("%s", (_name, jobType, input, call) => {
      const asked = askedOf(jobType, call.model, input)
      const sent = alternateRouteRequestOf(bodyOf(call), { jobId: "j-1", jobType, model: call.model, parent: null })
      expect(sent).not.toBeNull()
      expect(pick(sent as unknown as Record<string, unknown>)).toEqual(pick(asked as unknown as Record<string, unknown>))
    })

    it("a voiced run with a picture keeps \"adaptive\" on both sides (its dialogue track is no picture)", () => {
      const input = { prompt: "a cat says hello", imageUrl: FRAME, dialogue: [{ character: "cat", text: "Hello" }], characterVoices: { cat: "voice-1" } }
      const asked = askedOf("voiced-video", "seedance-2-6", input)
      const call: RouteOnlyVideoCall = { model: "seedance-2-6", prompt: input.prompt, imageUrl: FRAME, voiced: true, options: { referenceAudioUrls: [TRACK], generateAudio: false } }
      const sent = alternateRouteRequestOf(bodyOf(call), { jobId: "j-1", jobType: "voiced-video", model: "seedance-2-6", parent: null })
      expect(sent?.aspectRatio).toBe("adaptive")
      expect(asked.aspectRatio).toBe("adaptive")
    })
  })
})

describe("a reference-video run is billed on its clips' seconds and its own, never under 5/3 of its own", () => {
  it("the floor, per model (Seedance 2.5 has none)", () => {
    expect(refVideoMinBilledSec("seedance-2-6", 8)).toBe(14)
    expect(refVideoMinBilledSec("seedance-2-6-flash", 4)).toBe(7)
    expect(refVideoMinBilledSec("seedance-2-6-flash-extend", 8)).toBe(14)
    expect(refVideoMinBilledSec("seedance-2-5", 8)).toBe(0)
  })

  it("8 s at 720p with a 2 s clip bills 14 s; with a 10 s clip, 18 s", () => {
    // (model, seconds out, seconds of reference video)
    expect(billedRefVideoSeconds("seedance-2-6", 8, 2)).toBe(14)
    expect(billedRefVideoSeconds("seedance-2-6", 8, 10)).toBe(18)
    expect(billedRefVideoSeconds("seedance-2-6-flash", 8, 2)).toBe(14)
    expect(billedRefVideoSeconds("seedance-2-5", 8, 2)).toBe(10)
  })
})
