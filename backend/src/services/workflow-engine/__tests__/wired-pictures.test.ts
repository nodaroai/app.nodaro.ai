/** The order in which one run sends the pictures its wires brought, and which of them a Modify Image run edits. */
import { describe, expect, it } from "vitest"
import { modifyImageSources, picturesInHandOrder, type WiredPicture } from "@nodaro/render-rules"

const on = (targetHandle: string | null, sourceId: string, url = sourceId): WiredPicture => ({ wireId: `${sourceId}>${targetHandle}`, sourceId, targetHandle, url })
const edits = (wired: readonly WiredPicture[], more: { order?: string[]; stored?: string; driving?: string[] } = {}) => {
  const { source, references } = modifyImageSources(wired, more.order, more.stored, more.driving)
  return [source, ...references].join(" ")
}

it("an order set by hand puts the pictures of the sources it names first", () => {
  const wired = [on("references", "a", "a1"), on("references", "b"), on("references", "a", "a2"), on("references", "c")]
  expect(picturesInHandOrder(wired, ["c", "a", "c"])).toEqual(["c", "a1", "a2", "b"])
  expect(picturesInHandOrder(wired, undefined)).toEqual(["a1", "b", "a2", "c"])
})

it("a whole set put in order by hand goes as the one picture its node shows, and as the set without an order", () => {
  const panel = (url: string): WiredPicture => ({ ...on("references", "sheet", url), shown: "whole" })
  const wired = [panel("p1"), panel("p2"), on("references", "a")]
  expect(picturesInHandOrder(wired, undefined)).toEqual(["p1", "p2", "a"])
  expect(picturesInHandOrder(wired, ["a", "sheet"])).toEqual(["a", "whole"])
  expect(picturesInHandOrder(wired, ["a"])).toEqual(["a", "whole"])
  expect(edits(wired)).toBe("p1 p2 a")
  expect(edits(wired, { order: ["a", "sheet"] })).toBe("a whole")
})

describe("the picture that is edited", () => {
  it("is the one on Image, before one on another input", () => {
    expect(edits([on("references", "r"), on("image", "i")])).toBe("i r")
    expect(edits([on("image", "i"), on("image", "j")])).toBe("i j")
  })

  it("is the row's own, whichever wire was drawn first, and the upload goes along", () => {
    const driving = ["row>image"]
    expect(edits([on("image", "row"), on("image", "up")], { driving })).toBe("row up")
    expect(edits([on("image", "up"), on("image", "row")], { driving })).toBe("row up")
  })

  it("is the one on Image in every run of a list on another input", () => {
    expect(edits([on("references", "row"), on("image", "up")], { driving: ["row>references"] })).toBe("up row")
  })

  it("is the stored one when nothing is on Image", () => {
    expect(edits([on("references", "r")], { stored: "own" })).toBe("own r")
    expect(edits([on("image", "i")], { stored: "own" })).toBe("i")
    expect(edits([], { stored: "own" })).toBe("own")
    expect(edits([on("references", "r"), on("references", "s")])).toBe("r s")
  })

  it("is the first of an order set by hand, but for a row on Image it does not name", () => {
    const wired = [on("image", "i"), on("references", "r"), on("image", "row")]
    expect(edits(wired, { order: ["r", "i"] })).toBe("r i row")
    expect(edits(wired, { order: ["r", "i"], driving: ["row>image"] })).toBe("row r i")
    expect(edits(wired, { order: ["r", "row"], driving: ["row>image"] })).toBe("r row i")
    expect(edits(wired, { order: ["gone"] })).toBe("i row r")
  })

  it("does not go along with itself", () => {
    expect(edits([on("image", "i"), on("references", "again", "i"), on("references", "r")])).toBe("i r")
    expect(modifyImageSources([], undefined, undefined)).toEqual({ source: undefined, references: [] })
  })
})
