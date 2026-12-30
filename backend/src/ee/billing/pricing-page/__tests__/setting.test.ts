// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * A price-list id read as the pricing page states it (pricing-page/setting.ts):
 * the request it prices, what one price buys, and what the model makes. The
 * full table lists only ids read whole, so a part this reader does not know
 * must leave `clean` false rather than be guessed.
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { modelToNodeTarget } from "@nodaro/shared/models"
import { findNode } from "@/lib/node-registry.js"
import { RESULT_KIND_OF_MODE, bareDefaults, isOwnPriceId, kindOf, readRequest, resultKindOf, sameRequest } from "../setting.js"

const entry = (over: Partial<ModelCatalogEntry> & Pick<ModelCatalogEntry, "id" | "kind" | "modes">) => over as ModelCatalogEntry

const VIDEO = entry({ id: "vid", kind: "video", modes: ["t2v", "i2v"], defaultDuration: 5 })
const IMAGE = entry({ id: "img", kind: "image", modes: ["t2i"], defaultResolution: "1K" })
const VOICE = entry({ id: "tts", kind: "audio", modes: ["tts"] })

describe("readRequest", () => {
  it("reads seconds, a size and a reference from a video id", () => {
    expect(readRequest(VIDEO, "vid:8s:720p")).toEqual({
      setting: { seconds: 8, resolution: "720p", quality: null, withReference: false, withAudio: false, isDefault: false },
      unit: { kind: "result" },
      clean: true,
    })
    expect(readRequest(VIDEO, "vid:8s:1080p-ref").setting).toMatchObject({ seconds: 8, resolution: "1080p", withReference: true })
    expect(readRequest(VIDEO, "vid:8s-ref").setting).toMatchObject({ seconds: 8, withReference: true })
    expect(readRequest(VIDEO, "vid:vref").setting.withReference).toBe(true)
  })

  it("reads a bare number on a video model as seconds, and a K size in upper case", () => {
    expect(readRequest(VIDEO, "vid:4k:4").setting).toMatchObject({ seconds: 4, resolution: "4K" })
    expect(readRequest(VIDEO, "vid:5s:audio").setting).toMatchObject({ seconds: 5, withAudio: true })
  })

  it("reads sizes and levels on an image id", () => {
    expect(readRequest(IMAGE, "img:2K").setting.resolution).toBe("2K")
    expect(readRequest(IMAGE, "img:high").setting.quality).toBe("high")
    expect(readRequest(IMAGE, "img:TURBO").setting.quality).toBe("turbo")
    expect(readRequest(IMAGE, "img:2MP").setting.resolution).toBe("2MP")
    expect(readRequest(IMAGE, "img:medium:4K")).toMatchObject({ setting: { quality: "medium", resolution: "4K" }, clean: true })
  })

  it("leaves clean false for a part it does not know, never guessing it", () => {
    expect(readRequest(IMAGE, "img:low:gif-2-8").clean).toBe(false)
    expect(readRequest(IMAGE, "img:1K:1ref").clean).toBe(false)
    expect(readRequest(IMAGE, "img:auto:1K").clean).toBe(false)
    // A bare number is a length on a video only.
    expect(readRequest(IMAGE, "img:4").clean).toBe(false)
  })

  it("reads a rate's unit", () => {
    expect(readRequest(VOICE, "tts:per-100-chars")).toMatchObject({ unit: { kind: "characters", per: 100 }, clean: true })
    expect(readRequest(VOICE, "tts:per-1k-chars").unit).toEqual({ kind: "characters", per: 1000 })
    expect(readRequest(VIDEO, "vid:720p:per-sec").unit).toEqual({ kind: "seconds", per: 1 })
    expect(readRequest(VIDEO, "vid:1080p:per-4s").unit).toEqual({ kind: "seconds", per: 4 })
    expect(readRequest(VOICE, "tts:per-4m").unit).toEqual({ kind: "minutes", per: 4 })
  })

  it("states the bare id's size and length only as the model declares them, never from its price's note, spelled as an id's own part", () => {
    const img = (over: Partial<ModelCatalogEntry> = {}) => entry({ id: "pic", kind: "image", modes: ["t2i"], resolutions: ["1K", "2K"], pricing: [{ identifier: "pic", credits: 1, note: "1K default" }], ...over })
    // A note says what it likes: nothing is read from it.
    expect(bareDefaults(img())).toEqual({ seconds: null, resolution: null })
    expect(readRequest(img({ defaultResolution: "1K" }), "pic").setting).toMatchObject({ resolution: "1K", isDefault: true })
    // A declared size is spelled as a named id's part of that size.
    expect(bareDefaults(img({ defaultResolution: "1080P" })).resolution).toBe("1080p")
    expect(bareDefaults(img({ defaultResolution: "2 MP" })).resolution).toBe("2MP")
    expect(bareDefaults(img({ defaultResolution: "4k" })).resolution).toBe("4K")
    // One no id part could spell is not stated.
    expect(bareDefaults(img({ defaultResolution: "auto" })).resolution).toBeNull()
    const vid = entry({ id: "mov", kind: "video", modes: ["t2v"], durations: [4, 6, 10], pricing: [{ identifier: "mov", credits: 1, note: "10s default" }], defaultDuration: 6 })
    expect(bareDefaults(vid)).toEqual({ seconds: 6, resolution: null })
  })

  it("reads the bare id as the default request, with the defaults the model declares", () => {
    expect(readRequest(VIDEO, "vid")).toEqual({
      setting: { seconds: 5, resolution: null, quality: null, withReference: false, withAudio: false, isDefault: true },
      unit: { kind: "result" },
      clean: true,
    })
    expect(readRequest(IMAGE, "img").setting).toMatchObject({ resolution: "1K", isDefault: true })
  })

  it("reads a real catalog id as the platform composes it", () => {
    const seedance = MODEL_CATALOG["seedance-2"]
    expect(seedance).toBeDefined()
    expect(readRequest(seedance!, "seedance-2:8s:720p").setting).toMatchObject({ seconds: 8, resolution: "720p" })
  })

  it("reads the price of a run that sends frames and reference images together as that, not as any run with a reference", () => {
    const omni = MODEL_CATALOG["kling-3-omni"]!
    expect(readRequest(omni, "kling-3-omni:frame-refs:5s:1080p:audio")).toEqual({
      setting: { seconds: 5, resolution: "1080p", quality: null, withReference: true, framesWithReferences: true, withAudio: true, isDefault: false },
      unit: { kind: "result" },
      clean: true,
    })
    expect(readRequest(omni, "kling-3-omni:5s:1080p:audio").setting.withReference).toBe(false)
    expect(readRequest(VIDEO, "vid:vref").setting).not.toHaveProperty("framesWithReferences")
  })

  it("reads every catalog price id of every model without throwing", () => {
    for (const model of Object.values(MODEL_CATALOG)) {
      for (const price of model.pricing) expect(() => readRequest(model, price.identifier)).not.toThrow()
    }
  })
})

describe("isOwnPriceId", () => {
  it("is the model's id or the id followed by its parts, never a longer model's", () => {
    expect(isOwnPriceId("seedance-2", "seedance-2")).toBe(true)
    expect(isOwnPriceId("seedance-2", "seedance-2:8s:720p")).toBe(true)
    expect(isOwnPriceId("seedance-2", "seedance-2-5:8s:720p")).toBe(false)
    expect(isOwnPriceId("veo3", "veo3.1")).toBe(false)
  })
})

describe("kindOf", () => {
  it("groups what a model makes", () => {
    expect(kindOf(VIDEO)).toBe("video")
    expect(kindOf(IMAGE)).toBe("image")
    expect(kindOf(VOICE)).toBe("voice")
    expect(kindOf({ kind: "audio", modes: ["music"] })).toBe("music")
    expect(kindOf({ kind: "image", modes: ["upscale"] })).toBe("other")
    expect(kindOf({ kind: "video", modes: ["lip-sync"] })).toBe("other")
    expect(kindOf({ kind: "audio", modes: ["stt"] })).toBe("other")
  })
})

describe("sameRequest", () => {
  it("compares what two requests state, not whether one is the default", () => {
    const bare = readRequest(IMAGE, "img")
    const named = readRequest(IMAGE, "img:1K")
    expect(sameRequest(bare, named)).toBe(true)
    expect(sameRequest(named, readRequest(IMAGE, "img:2K"))).toBe(false)
  })
})

describe("what a tool makes", () => {
  it("is the one its modes agree on, null for a transcript, timings or an analysis, or when they disagree", () => {
    expect(resultKindOf({ kind: "image", modes: ["upscale"] })).toBe("image")
    expect(resultKindOf({ kind: "video", modes: ["video-upscale"] })).toBe("video")
    expect(resultKindOf({ kind: "audio", modes: ["voice-changer"] })).toBe("audio")
    expect(resultKindOf({ kind: "audio", modes: ["stt"] })).toBeNull()
    expect(resultKindOf({ kind: "image", modes: ["upscale", "video-upscale"] })).toBeNull()
    // A model that lists no mode makes what its kind is.
    expect(resultKindOf({ kind: "video", modes: [] })).toBe("video")
  })

  it("agrees, for every tool in the catalog, with what the node it runs in outputs", () => {
    const asKind = (output: string | undefined) => (output === "image" || output === "video" || output === "audio" ? output : null)
    let checked = 0
    for (const model of Object.values(MODEL_CATALOG)) {
      if (kindOf(model) !== "other") continue
      const target = modelToNodeTarget(model.id)
      const node = target ? findNode(target.nodeType) : undefined
      if (!node) continue
      expect(resultKindOf(model), `${model.id} runs in ${target!.nodeType}`).toBe(asKind(node.outputType))
      checked += 1
    }
    expect(checked).toBeGreaterThan(20)
  })

  it("says what every mode makes", () => {
    for (const [mode, kind] of Object.entries(RESULT_KIND_OF_MODE)) expect([null, "image", "video", "audio"], mode).toContain(kind)
  })
})
