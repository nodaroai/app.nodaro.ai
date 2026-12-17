import { afterEach, describe, expect, it, vi } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { longestCatalogVideoSec } from "@nodaro/render-rules"
import { adoptUgcClipModels, clearUgcClipCeiling, registeredUgcClipCeilingSec } from "../ugc-clip-ceiling-registry.js"

/**
 * The video models UGC Clip renders with, as the UGC plugin registers them at
 * load (`PluginUgcService.clipModels`, decided 2026-12-09): the deployment's
 * ceiling on one clip is the longest clip those models declare in the catalog.
 * An id that is not a catalog video model declaring a clip length is ignored
 * with one warning; nothing usable registers nothing (the length rule then
 * reads the catalog's longest clip). Never a load failure.
 */

const longestOf = (id: string) => Math.max(0, ...(MODEL_CATALOG[id]?.durations ?? []))
/** Catalog video models that declare a clip length, longest clip first: picked here, never named. */
const VIDEO = Object.keys(MODEL_CATALOG)
  .filter((id) => MODEL_CATALOG[id]!.kind === "video" && longestOf(id) > 0)
  .sort((a, b) => longestOf(b) - longestOf(a))
/** A video model whose longest clip is 30 s (the catalog's longest is 60 s, PixVerse V7's), and one shorter still. */
const SHORT_ID = VIDEO.find((id) => longestOf(id) === 30)!
const SHORTER_ID = VIDEO.find((id) => longestOf(id) < longestOf(SHORT_ID))!
const NOT_VIDEO_ID = Object.keys(MODEL_CATALOG).find((id) => MODEL_CATALOG[id]!.kind !== "video")!

afterEach(() => {
  clearUgcClipCeiling()
  vi.restoreAllMocks()
})

describe("adoptUgcClipModels", () => {
  it("the catalog has the models these cases need: a 30 s model, beside a 60 s one", () => {
    expect(SHORT_ID).toBeDefined()
    expect(longestCatalogVideoSec()).toBe(60)
    expect(SHORTER_ID).toBeDefined()
    expect(NOT_VIDEO_ID).toBeDefined()
  })

  it("registers the longest clip of the models named (30 s), not the catalog's longest (60 s)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(adoptUgcClipModels({ clipModels: () => [SHORTER_ID, SHORT_ID] })).toBe(30)
    expect(registeredUgcClipCeilingSec()).toBe(30)
    expect(warn).not.toHaveBeenCalled()
  })

  it("ignores an unknown id and a model that is not a video model, with one warning naming both", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    adoptUgcClipModels({ clipModels: () => ["no-such-model", SHORTER_ID, NOT_VIDEO_ID] })
    expect(registeredUgcClipCeilingSec()).toBe(longestOf(SHORTER_ID))
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toContain("no-such-model")
    expect(String(warn.mock.calls[0]![0])).toContain(NOT_VIDEO_ID)
  })

  it("a list with no usable id registers nothing (one warning)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(adoptUgcClipModels({ clipModels: () => ["no-such-model", NOT_VIDEO_ID] })).toBeUndefined()
    expect(registeredUgcClipCeilingSec()).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it("an empty list is not a registration", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(adoptUgcClipModels({ clipModels: () => [] })).toBeUndefined()
    expect(registeredUgcClipCeilingSec()).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })

  it("no UGC service, or one without the member, registers nothing", () => {
    expect(adoptUgcClipModels(undefined)).toBeUndefined()
    expect(adoptUgcClipModels({})).toBeUndefined()
    expect(registeredUgcClipCeilingSec()).toBeUndefined()
  })

  it("a member that throws or answers no list registers nothing, with a warning, and never throws", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(adoptUgcClipModels({ clipModels: () => { throw new Error("boom") } })).toBeUndefined()
    expect(adoptUgcClipModels({ clipModels: () => "one-model" as unknown as readonly string[] })).toBeUndefined()
    expect(registeredUgcClipCeilingSec()).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it("each adoption replaces the last: a later one with nothing clears it", () => {
    adoptUgcClipModels({ clipModels: () => [SHORT_ID] })
    expect(registeredUgcClipCeilingSec()).toBe(longestOf(SHORT_ID))
    adoptUgcClipModels(undefined)
    expect(registeredUgcClipCeilingSec()).toBeUndefined()
  })
})
