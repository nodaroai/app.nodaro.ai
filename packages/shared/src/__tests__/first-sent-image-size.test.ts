import { describe, expect, it } from "vitest"
import { firstSentImageSize } from "../wired-image-size.js"

/**
 * The size of the first picture a run sends, as an estimate may know it: what
 * an edit on "auto" is priced by on a model that renders its source at the
 * source's own size. An estimate may name a size only when it is the stored
 * file's own and that file is the one sent; otherwise it answers nothing and
 * the caller quotes the larger size the run holds. No node states such a size
 * today (decided 2026-12-29), so every shape below answers nothing: each is a
 * shape that once read as a small picture while the run held the large size.
 */
const FILE = "https://cdn.example.com/file.png"
const OTHER = "https://cdn.example.com/other.png"
const SMALL = { width: 1024, height: 768 }

/** An upload as the editor writes it: the file's url, the size its upload measured, and its result row. */
const uploaded = (id: string, size = SMALL, more: Record<string, unknown> = {}) => ({
  id,
  type: "upload-image",
  data: { url: FILE, r2Url: FILE, externalUrl: "", metadata: { ...size, format: "png" }, generatedResults: [{ url: FILE, jobId: "upload-1", ...size }], activeResultIndex: 0, ...more },
})
const made = (id: string, width: number, height: number) => ({ id, type: "generate-image", data: { generatedResults: [{ url: "x", width, height }], activeResultIndex: 0 } })
const wire = (source: string, targetHandle?: string) => ({ source, target: "n", targetHandle })
const sizeOf = (nodes: Parameters<typeof firstSentImageSize>[2], edges = [wire("a", "references")], data: Record<string, unknown> | null = {}) => firstSentImageSize("n", data, nodes, edges)

describe("the first picture a run sends, as an estimate knows it", () => {
  // The editor fills a result's size from the copy it draws, resized for the screen (320 wide, then
  // at most 2048): a 3840x2160 file reads as 320x180 or 2048x1152 there.
  it("never takes the size on a result for the file's", () => {
    for (const [width, height] of [[320, 180], [2048, 1152], [3000, 4000]] as const) {
      expect(sizeOf([made("a", width, height)]), `${width}x${height}`).toBeUndefined()
    }
  })

  it("never takes an upload's measured size: it is not tied to the picture the upload sends", () => {
    // The upload as written, wired on each input.
    for (const handle of ["references", "image", undefined]) expect(sizeOf([uploaded("a")], [wire("a", handle)]), String(handle)).toBeUndefined()
    // A picture wired into the upload replaces the url it sends and leaves the rest as it was.
    expect(sizeOf([uploaded("a", SMALL, { url: OTHER, externalUrl: OTHER }), made("big", 2048, 1152)], [wire("a", "references"), { source: "big", target: "a", targetHandle: "in" }])).toBeUndefined()
    // The url sent is not the uploaded file's (an app input, a stale node).
    expect(sizeOf([uploaded("a", SMALL, { url: OTHER })])).toBeUndefined()
    // A link pasted in as it is: no stored file, the size on its result is the drawn copy's.
    expect(sizeOf([{ id: "a", type: "upload-image", data: { url: OTHER, externalUrl: OTHER, r2Url: "", metadata: {}, generatedResults: [{ url: OTHER, jobId: "upload-url-1", ...SMALL }], activeResultIndex: 0 } }])).toBeUndefined()
    // A picture placed from the Library carries whatever metadata it was saved with, and no result row.
    expect(sizeOf([{ id: "a", type: "upload-image", data: { url: FILE, r2Url: FILE, metadata: SMALL, assetId: "asset-1" } }])).toBeUndefined()
    // An older picture is shown.
    expect(sizeOf([uploaded("a", SMALL, { generatedResults: [{ url: OTHER, width: 320, height: 180 }, { url: FILE, ...SMALL }], activeResultIndex: 0 })])).toBeUndefined()
  })

  it("never takes a width and height written on the node itself: no editor step writes them", () => {
    expect(sizeOf([{ id: "a", type: "upload-image", data: { url: FILE, ...SMALL } }])).toBeUndefined()
  })

  it("is not known beside a Character, a Location or any other node wired into the node", () => {
    for (const [type, handle] of [["character", "assets"], ["location", "assets"], ["character", "elements"], ["character", "references"], ["llm-chat", "prompt"], ["text-prompt", "prompt"]] as const) {
      expect(sizeOf([uploaded("a"), { id: "c", type, data: {} }], [wire("a", "references"), wire("c", handle)]), `${type} on ${handle}`).toBeUndefined()
    }
  })

  it("is not known when the node carries a base image, a mask, pictures of its own, pictures added from the prompt, a look or an order", () => {
    const nodes = [uploaded("a")]
    for (const data of [
      { baseImageUrl: OTHER },
      { maskUrl: OTHER },
      { referenceImageUrls: [{ id: "m", url: OTHER }] },
      { referenceImageUrl: OTHER },
      { extraRefs: [{ id: "x" }] },
      { direction: { style: "a-look" } },
      { connectedMediaOrder: ["a"] },
      { referenceImageOrder: ["a"] },
      { referenceOrder: ["a"] },
    ]) expect(sizeOf(nodes, undefined, data), Object.keys(data)[0]).toBeUndefined()
  })

  it("answers nothing with no picture wired, with no node data, and for a picture made again in the run", () => {
    expect(sizeOf([uploaded("a")], [])).toBeUndefined()
    expect(sizeOf([uploaded("a")], [{ source: "a", target: "other", targetHandle: "references" }])).toBeUndefined()
    expect(sizeOf([uploaded("a")], undefined, null)).toBeUndefined()
    expect(firstSentImageSize("n", {}, [made("a", 1024, 768)], [wire("a", "references")], new Set(["a", "n"]))).toBeUndefined()
  })
})
