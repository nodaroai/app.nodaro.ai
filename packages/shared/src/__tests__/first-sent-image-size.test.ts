import { describe, expect, it } from "vitest"
import { firstSentImageSize } from "../wired-image-size.js"

/**
 * The picture an estimate takes as the one a run sends first: the picture an
 * edit on "auto" is priced by on a model that renders it at its own size. The
 * estimate may only name a size when the graph makes that picture certain;
 * otherwise it answers nothing and the caller quotes the larger size.
 */
const upload = (id: string, width?: number, height?: number) => ({ id, type: "upload-image", data: { ...(width ? { width, height } : {}) } })
const made = (id: string, width: number, height: number) => ({ id, type: "generate-image", data: { generatedResults: [{ url: "x", width, height }], activeResultIndex: 0 } })
const wire = (source: string, targetHandle?: string) => ({ source, target: "n", targetHandle })

describe("the first picture a run sends, as an estimate knows it", () => {
  it("is the picture wired into the node's image or references input, at the size its node records", () => {
    expect(firstSentImageSize("n", {}, [upload("a", 1024, 768)], [wire("a", "references")])).toEqual({ width: 1024, height: 768 })
    expect(firstSentImageSize("n", {}, [upload("a", 1024, 768)], [wire("a", "image")])).toEqual({ width: 1024, height: 768 })
    expect(firstSentImageSize("n", {}, [upload("a", 1024, 768)], [wire("a")])).toEqual({ width: 1024, height: 768 })
    expect(firstSentImageSize("n", {}, [made("a", 3000, 4000)], [wire("a", "references")])).toEqual({ width: 3000, height: 4000 })
  })

  it("is the FIRST wired picture: one with no recorded size is not skipped for a later one", () => {
    const nodes = [upload("a"), upload("b", 800, 600)]
    expect(firstSentImageSize("n", {}, nodes, [wire("a", "references"), wire("b", "references")])).toBeUndefined()
    expect(firstSentImageSize("n", {}, nodes, [wire("b", "references"), wire("a", "references")])).toEqual({ width: 800, height: 600 })
  })

  it("is not known when the node has a base image, which is sent first and records no size", () => {
    expect(firstSentImageSize("n", { baseImageUrl: "https://cdn.example.com/base.png" }, [upload("a", 800, 600)], [wire("a", "references")])).toBeUndefined()
  })

  it("is not known when the node carries its own reference pictures or an order of its own beside the wires", () => {
    const nodes = [upload("a", 800, 600)]
    expect(firstSentImageSize("n", { referenceImageUrls: [{ id: "m", url: "https://cdn.example.com/m.png" }] }, nodes, [wire("a", "references")])).toBeUndefined()
    expect(firstSentImageSize("n", { referenceImageUrl: "https://cdn.example.com/m.png" }, nodes, [wire("a", "references")])).toBeUndefined()
    for (const key of ["connectedMediaOrder", "referenceImageOrder", "referenceOrder"]) {
      expect(firstSentImageSize("n", { [key]: ["a"] }, nodes, [wire("a", "references")]), key).toBeUndefined()
    }
  })

  it("is not known when the first wire brings something that is not one picture", () => {
    const nodes = [{ id: "c", type: "character", data: { width: 512, height: 512 } }, upload("a", 800, 600)]
    expect(firstSentImageSize("n", {}, nodes, [wire("c", "references"), wire("a", "references")])).toBeUndefined()
  })

  it("ignores wires into other inputs and other nodes, and answers nothing with no picture wired", () => {
    const nodes = [upload("a", 800, 600), upload("b", 640, 480)]
    expect(firstSentImageSize("n", {}, nodes, [wire("a", "mask"), wire("b", "references")])).toEqual({ width: 640, height: 480 })
    expect(firstSentImageSize("n", {}, nodes, [{ source: "a", target: "other", targetHandle: "references" }])).toBeUndefined()
    expect(firstSentImageSize("n", {}, nodes, [])).toBeUndefined()
    expect(firstSentImageSize("n", null, nodes, [wire("a", "references")])).toEqual({ width: 800, height: 600 })
  })

  it("is not known when the wired node makes its picture again in this run: its recorded size is the last run's", () => {
    const nodes = [made("a", 1024, 768)]
    const edges = [wire("a", "references")]
    expect(firstSentImageSize("n", {}, nodes, edges, new Set(["a", "n"]))).toBeUndefined()
    expect(firstSentImageSize("n", {}, nodes, edges, new Set(["n"]))).toEqual({ width: 1024, height: 768 })
    // An upload makes nothing: its picture is the same in every run.
    expect(firstSentImageSize("n", {}, [upload("a", 1024, 768)], edges, new Set(["a", "n"]))).toEqual({ width: 1024, height: 768 })
  })
})
