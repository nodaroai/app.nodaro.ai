/**
 * What a price id prices, as the admin price sheet names it
 * (ee/billing/price-sheet-what.ts): the model of the catalog the id belongs
 * to, and the request read from the id's own parts. A part that is not known
 * leaves `clean` false; an id of no model says nothing.
 */
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import { priceSheetWhatOf, priceWhatReader } from "../price-sheet-what.js"

const entry = (over: Partial<ModelCatalogEntry> & Pick<ModelCatalogEntry, "id" | "kind" | "modes" | "label">) => over as ModelCatalogEntry

const CATALOG = [
  entry({ id: "vid", kind: "video", modes: ["t2v", "i2v"], label: "Vid One", defaultDuration: 5, defaultResolution: "720p" }),
  entry({ id: "pic", kind: "image", modes: ["t2i"], label: "Pic" }),
  // A model whose id goes on from another's.
  entry({ id: "pic:edit", kind: "image", modes: ["edit"], label: "Pic Edit" }),
  entry({ id: "say", kind: "audio", modes: ["tts"], label: "Say" }),
  entry({ id: "song", kind: "audio", modes: ["music"], label: "Song" }),
  entry({ id: "upscale", kind: "video", modes: ["video-upscale"], label: "Upscale" }),
]

const what = priceWhatReader(CATALOG)

describe("what a price id prices", () => {
  it("a video id: the model, its seconds and its size, for one result", () => {
    expect(what("vid:10s:1080p")).toEqual({
      modelId: "vid",
      modelName: "Vid One",
      kind: "video",
      seconds: 10,
      resolution: "1080p",
      quality: null,
      withReference: false,
      withAudio: false,
      unit: { kind: "result" },
      clean: true,
    })
    expect(what("vid:8s:720p-ref:audio")).toMatchObject({ seconds: 8, resolution: "720p", withReference: true, withAudio: true, clean: true })
  })

  it("an image id: its size or its level", () => {
    expect(what("pic:2K")).toMatchObject({ modelId: "pic", modelName: "Pic", kind: "image", seconds: null, resolution: "2K", unit: { kind: "result" }, clean: true })
    expect(what("pic:high")).toMatchObject({ quality: "high", resolution: null, clean: true })
  })

  it("a rate: what one price is for", () => {
    expect(what("say:per-1k-chars")).toMatchObject({ modelId: "say", kind: "voice", unit: { kind: "characters", per: 1000 }, clean: true })
    expect(what("vid:720p:per-sec")).toMatchObject({ kind: "video", seconds: null, resolution: "720p", unit: { kind: "seconds", per: 1 }, clean: true })
  })

  it("the bare id: the request that names no setting, with the defaults the model declares", () => {
    expect(what("vid")).toMatchObject({ modelId: "vid", seconds: 5, resolution: "720p", clean: true })
    expect(what("song")).toMatchObject({ modelId: "song", kind: "music", seconds: null, resolution: null, clean: true })
  })

  it("a part it does not know leaves clean false, and what it did read stays", () => {
    expect(what("vid:10s:surprise")).toMatchObject({ modelId: "vid", modelName: "Vid One", seconds: 10, clean: false })
  })

  it("what the model makes is read from its modes, never from the id", () => {
    expect(what("upscale:4k")).toMatchObject({ modelId: "upscale", kind: "other", resolution: "4K" })
  })

  it("an id of no model in the catalog says nothing", () => {
    expect(what("free-tool")).toBeNull()
    expect(what("")).toBeNull()
    // A model's id is a whole part of the price id, never a run of its letters.
    expect(what("video:10s")).toBeNull()
    expect(what("vid-pro:10s")).toBeNull()
  })

  it("of two models where one id goes on from the other's, the longer one that fits is the model", () => {
    expect(what("pic:edit:2K")).toMatchObject({ modelId: "pic:edit", modelName: "Pic Edit", resolution: "2K", clean: true })
    expect(what("pic:edit")).toMatchObject({ modelId: "pic:edit", clean: true })
    expect(what("pic:edits")).toMatchObject({ modelId: "pic", clean: false })
  })
})

describe("the platform's own catalog", () => {
  it("names every model by its bare id, and a request of it by the same model", () => {
    for (const model of Object.values(MODEL_CATALOG)) {
      const read = priceSheetWhatOf(model.id)
      expect(read, model.id).toMatchObject({ modelId: model.id, modelName: model.label, clean: true })
    }
  })

  it("says nothing for an id of no model", () => {
    expect(priceSheetWhatOf("no-such-model-anywhere:10s")).toBeNull()
  })
})
