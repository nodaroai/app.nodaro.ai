/**
 * A price-list id read as the pricing page states it (pricing-page/setting.ts):
 * the request it prices, what one price buys, and what the model makes. The
 * full table lists only ids read whole, so a part this reader does not know
 * must leave `clean` false rather than be guessed.
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { isOwnPriceId, kindOf, readRequest, sameRequest } from "../setting.js"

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
