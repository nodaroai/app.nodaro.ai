import { describe, it, expect } from "vitest"
import { segmentObjectsNamesOfJobInput, segmentObjectsReturnedOfJobOutput, shownObjects } from "../node"

/**
 * A take's cutouts are labelled with the names THAT take was made with — read
 * from its own job's input — never the names the node holds now (which the
 * person may have changed since). While the take's job is not known (loading,
 * a view-only canvas), every cutout is numbered.
 */
const take = (urls: string[], jobId = "job-1") => ({ url: urls[0], jobId, generatedObjectUrls: urls })

describe("Segment Objects cutout labels follow the take", () => {
  it("a take made with two names, on a node that now holds three, shows the take's two names", () => {
    const data = { objects: ["x", "y", "z"], generatedResults: [take(["u1", "u2"])], activeResultIndex: 0 }
    expect(shownObjects(data, ["the mug", "the laptop"])).toEqual([
      { url: "u1", name: "the mug" },
      { url: "u2", name: "the laptop" },
    ])
  })

  it("the active take is the one labelled: an older take keeps its own names", () => {
    const data = {
      objects: ["the lamp"],
      generatedResults: [take(["a1", "a2"], "job-a"), take(["b1"], "job-b")],
      activeResultIndex: 0,
    }
    expect(shownObjects(data, ["the mug", "the laptop"]).map((o) => o.url)).toEqual(["a1", "a2"])
  })

  it("names are shown only when the take shows one cutout per name; otherwise every cutout is numbered", () => {
    const data = { generatedResults: [take(["u1", "u2", "u3"])], activeResultIndex: 0 }
    expect(shownObjects(data, ["the mug", "the laptop"]).every((o) => o.name === undefined)).toBe(true)
  })

  it("a take whose job is not known yet (or a view-only canvas) is numbered, never labelled with the node's current names", () => {
    const data = { objects: ["the mug", "the laptop"], generatedResults: [take(["u1", "u2"])], activeResultIndex: 0 }
    expect(shownObjects(data, undefined)).toEqual([
      { url: "u1", name: undefined },
      { url: "u2", name: undefined },
    ])
  })

  it("the model returned more cutouts than names and the take kept the first ones: numbered, as the Library files them", () => {
    // Two names, four cutouts returned, two kept: nothing says which two are the named ones.
    const data = { generatedResults: [take(["u1", "u2"])], activeResultIndex: 0 }
    expect(shownObjects(data, ["the mug", "the laptop"], 4).every((o) => o.name === undefined)).toBe(true)
    // One cutout per name returned: labelled.
    expect(shownObjects(data, ["the mug", "the laptop"], 2).map((o) => o.name)).toEqual(["the mug", "the laptop"])
    // A job from before the count was recorded: labelled when it shows one cutout per name, as before.
    expect(shownObjects(data, ["the mug", "the laptop"], undefined).map((o) => o.name)).toEqual(["the mug", "the laptop"])
  })

  it("one cutout per name returned but one not saved: numbered (which one was lost is not known)", () => {
    const data = { generatedResults: [take(["u1", "u2"])], activeResultIndex: 0 }
    expect(shownObjects(data, ["the mug", "the laptop", "the lamp"], 3).every((o) => o.name === undefined)).toBe(true)
  })

  it("the returned count comes from the job's recorded output; absent on an older job", () => {
    expect(segmentObjectsReturnedOfJobOutput({ objectsReturned: 4 })).toBe(4)
    expect(segmentObjectsReturnedOfJobOutput({ objectsReturned: 0 })).toBe(0)
    expect(segmentObjectsReturnedOfJobOutput({})).toBeUndefined()
    expect(segmentObjectsReturnedOfJobOutput({ objectsReturned: "4" })).toBeUndefined()
    expect(segmentObjectsReturnedOfJobOutput({ objectsReturned: 2.5 })).toBeUndefined()
  })

  it("the names come from the job's recorded input, as the run normalized them; a marked picture alone has none", () => {
    expect(segmentObjectsNamesOfJobInput({ objects: ["the mug", "the laptop"] })).toEqual(["the mug", "the laptop"])
    expect(segmentObjectsNamesOfJobInput({})).toBeUndefined()
    expect(segmentObjectsNamesOfJobInput({ objects: [] })).toBeUndefined()
  })
})
