import { describe, it, expect } from "vitest"
import {
  MODEL_CATALOG,
  normalizeModelInput,
  normalizeVideoRequestParams,
  pictureOnlyAspectRatioAt,
  videoAspectRatioThatRenders,
  videoRunSendsPicture,
} from "../model-catalog.js"
import { normalizeNodeModelParams } from "../normalize-node-params.js"

/**
 * Seedance 2.6 and 2.6 Flash render "adaptive" in the shape of the picture a
 * run sends (its start frame, else its first reference image), and a run that
 * sends no picture at 16:9: such a run is shown, asked and sent 16:9 (decided
 * 2026-12-21). A run whose inputs are not known keeps "adaptive"; every other
 * model, Seedance 2.5 included, is unchanged.
 */
const SEEDANCE_2_6 = ["seedance-2-6", "seedance-2-6-flash"] as const
const UNCHANGED = ["seedance-2-5", "seedance-2-5-flash", "seedance-2", "seedance-2-fast", "minimax-h3", "happywan-prime"] as const

describe("a picture, as the ratio rules read it", () => {
  it("a start or end frame, or a reference image; reference clips and audio are none", () => {
    expect(videoRunSendsPicture({ frame: false, referenceImages: 0 })).toBe(false)
    expect(videoRunSendsPicture({ frame: true, referenceImages: 0 })).toBe(true)
    expect(videoRunSendsPicture({ frame: false, referenceImages: 1 })).toBe(true)
  })
})

describe("Seedance 2.6's \"adaptive\" with no picture", () => {
  it("is declared on both models, and only on them", () => {
    for (const id of SEEDANCE_2_6) expect(MODEL_CATALOG[id]?.pictureOnlyAspectRatios, id).toEqual({ adaptive: "16:9" })
    const others = Object.values(MODEL_CATALOG).filter((m) => m.pictureOnlyAspectRatios).map((m) => m.id)
    expect(others.sort()).toEqual([...SEEDANCE_2_6].sort())
  })

  it("renders 16:9 on a run that sends no picture; an Auto token reads as \"adaptive\"", () => {
    for (const id of SEEDANCE_2_6) {
      expect(pictureOnlyAspectRatioAt(id, "adaptive", false), id).toBe("16:9")
      expect(pictureOnlyAspectRatioAt(id, "auto", false), id).toBe("16:9")
      expect(videoAspectRatioThatRenders(id, "adaptive", { resolution: "720p", pictured: false }), id).toBe("16:9")
    }
  })

  it("is kept with a picture, and while the inputs are not known", () => {
    for (const id of SEEDANCE_2_6) {
      expect(pictureOnlyAspectRatioAt(id, "adaptive", true), id).toBe("adaptive")
      expect(pictureOnlyAspectRatioAt(id, "adaptive", undefined), id).toBe("adaptive")
      expect(videoAspectRatioThatRenders(id, "adaptive", { resolution: "1080p", framed: true }), id).toBe("adaptive")
      expect(videoAspectRatioThatRenders(id, "adaptive", { resolution: "1080p" }), id).toBe("adaptive")
    }
  })

  it("a named ratio is never moved", () => {
    for (const id of SEEDANCE_2_6) {
      for (const r of ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]) expect(pictureOnlyAspectRatioAt(id, r, false), `${id} ${r}`).toBe(r)
    }
  })

  it("every other model keeps \"adaptive\" with no picture", () => {
    for (const id of UNCHANGED) expect(pictureOnlyAspectRatioAt(id, "adaptive", false), id).toBe("adaptive")
  })
})

describe("the normalizers", () => {
  it("normalizeModelInput moves it, and says so, only when told the run sends no picture", () => {
    const moved = normalizeModelInput("seedance-2-6", { aspectRatio: "adaptive" }, { pictured: false })
    expect(moved.aspectRatio).toBe("16:9")
    expect(moved.adjustments).toEqual([expect.objectContaining({ field: "aspectRatio", from: "adaptive", to: "16:9" })])
    expect(normalizeModelInput("seedance-2-6", { aspectRatio: "adaptive" }, { pictured: true }).aspectRatio).toBe("adaptive")
    expect(normalizeModelInput("seedance-2-6", { aspectRatio: "adaptive" }).aspectRatio).toBe("adaptive")
    expect(normalizeModelInput("seedance-2-5", { aspectRatio: "adaptive" }, { pictured: false }).aspectRatio).toBe("adaptive")
  })

  it("normalizeVideoRequestParams, the routes' and the workflow run's normalizer, the same", () => {
    expect(normalizeVideoRequestParams("seedance-2-6-flash", { aspectRatio: "adaptive", pictured: false }).aspectRatio).toBe("16:9")
    expect(normalizeVideoRequestParams("seedance-2-6-flash", { aspectRatio: "adaptive", pictured: true }).aspectRatio).toBe("adaptive")
    expect(normalizeVideoRequestParams("seedance-2-6-flash", { aspectRatio: "adaptive" }).aspectRatio).toBe("adaptive")
    expect(normalizeVideoRequestParams("seedance-2-5-flash", { aspectRatio: "adaptive", pictured: false }).aspectRatio).toBe("adaptive")
  })

  it("a node written into a workflow keeps \"adaptive\": its wires are the run's to read", () => {
    const { nodes } = normalizeNodeModelParams([{ id: "n1", type: "generate-video", data: { provider: "seedance-2-6", aspectRatio: "adaptive" } }])
    expect((nodes[0]!.data as Record<string, unknown>).aspectRatio).toBe("adaptive")
  })
})
