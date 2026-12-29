import { describe, it, expect } from "vitest"
import type { UnitPayloadKit } from "../../kit.js"
import { payload } from "../payload.js"

const BASE = "https://media.test/base.png"
const A = "https://media.test/a.png"
const B = "https://media.test/b.png"
const NORM = { x1: 0, y1: 0, x2: 500, y2: 500 }

/** The workflow payload reads the wired base and the wired layer data by the rule the route reads a request with. */
function kitOf(data: Record<string, unknown>, resolvedInputs: Record<string, unknown> = {}): UnitPayloadKit {
  return {
    node: { id: "n1", type: "merge-layers", data },
    data,
    resolvedInputs,
    jobId: "job-1",
    usageLogId: "ul-1",
    ffmpegResult: (jobName: string, p: Record<string, unknown>, modelIdentifier = jobName) => ({ jobName, queueName: "video-generation", payload: p, modelIdentifier }),
  } as unknown as UnitPayloadKit
}
const wire = (entries: unknown) => ({ unitInputs: { layerData: JSON.stringify(entries) } })

describe("merge-layers payload", () => {
  it("the wired base and the layers the wired layer data names, in stacking order, at the unit's flat row", () => {
    const r = payload(kitOf({ imageUrl: "https://media.test/own.png" }, { imageUrl: BASE, ...wire([{ url: A, zIndex: 2 }, { url: B, zIndex: 1, boxNormalized: NORM }]) }))
    expect(r.jobName).toBe("merge-layers")
    expect(r.modelIdentifier).toBe("merge-layers")
    expect(r.payload).toEqual({
      jobId: "job-1",
      imageUrl: BASE,
      layers: [{ url: B, position: 2, zIndex: 1, boxNormalized: NORM }, { url: A, position: 1, zIndex: 2 }],
      format: "png",
      usageLogId: "ul-1",
    })
  })

  it("the node's own base when none is wired, and its settings", () => {
    const r = payload(kitOf({ imageUrl: BASE, layersToMerge: [2], format: "jpeg" }, wire([{ url: A }, { url: B }])))
    expect(r.payload).toMatchObject({ imageUrl: BASE, layers: [{ url: B, position: 2, zIndex: 2 }], format: "jpeg" })
  })

  it("layer data of a run over several pictures: only the layers cut from this base", () => {
    const data = [{ url: A, zIndex: 1, baseUrl: "https://media.test/other.png", row: 0 }, { url: B, zIndex: 1, baseUrl: BASE, row: 1 }]
    expect(payload(kitOf({}, { imageUrl: BASE, ...wire(data) })).payload).toMatchObject({ layers: [{ url: B, position: 1, zIndex: 1 }] })
  })

  it("a request the route would refuse fails the node with the route's sentence, before any hold", () => {
    expect(() => payload(kitOf({}, { imageUrl: BASE }))).toThrow(/There are no layers to merge/)
    expect(() => payload(kitOf({}, { imageUrl: BASE, unitInputs: { layerData: "" } }))).toThrow(/There are no layers to merge/)
    expect(() => payload(kitOf({}, { imageUrl: BASE, unitInputs: { layerData: "{oops" } }))).toThrow(/could not be read/)
    expect(() => payload(kitOf({ layersToMerge: [3] }, { imageUrl: BASE, ...wire([{ url: A }]) }))).toThrow(/names layer 3, but there is 1 layer/)
    expect(() => payload(kitOf({}, { imageUrl: BASE, ...wire([{ url: "ftp://media.test/a.png" }]) }))).toThrow(/Layer 1's file is not a link/)
  })
})
