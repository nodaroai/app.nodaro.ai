/** What a step that works on a supplier's result is told of it, when the results are one per row of a list. */
import { describe, expect, it } from "vitest"

import { assembleFanOutResult, type FanOutIterationValue } from "../../../workers/fan-out-result.js"
import { resolveNodeInputs } from "../input-resolver.js"
import { seededFromSavedData } from "../saved-data.js"
import { outputListOf, wireGraph } from "../wire-lists.js"
import type { NodeExecutionState, NodeOutput, SimpleNode } from "../types.js"

const clip = (n: number) => `https://cdn.example.com/${n}.mp4`
const ran = (outputs: readonly NodeOutput[], rows?: readonly (number | undefined)[]) =>
  assembleFanOutResult(outputs.map((output, index): PromiseSettledResult<FanOutIterationValue> => ({ status: "fulfilled", value: { index, result: { output, creditsUsed: 0 }, resultValue: output.videoUrl ?? output.audioUrl ?? "" } })), outputs.length, "generate-video", undefined, rows).output

const maker: SimpleNode = { id: "made", type: "generate-video", data: { provider: "veo3.1", kieTaskId: "an-older-task" } }
const extend: SimpleNode = { id: "next", type: "extend-video", data: { provider: "veo-extend" } }
const wire = { id: "w", source: "made", target: "next", sourceHandle: "video", targetHandle: "video", data: { outputMode: "each" } }
const inputsOf = (state: NodeExecutionState | undefined, row: number, source = maker) => resolveNodeInputs(extend, [wire], state ? { made: state } : {}, [source, extend], undefined, row, ["w"])

describe("each run hands on the ids of its own result", () => {
  const live: NodeExecutionState = { status: "completed", output: ran([1, 2, 3].map((n) => ({ videoUrl: clip(n), ...(n < 3 ? { kieTaskId: `task-${n}` } : {}) }))) }

  it("a clip made in this run goes with its own task", () => {
    expect([0, 1].map((row) => inputsOf(live, row)).map(({ videoUrl, kieTaskId }) => [videoUrl, kieTaskId])).toEqual([[clip(1), "task-1"], [clip(2), "task-2"]])
  })
  it("a clip that has no task gets no other clip's, nor an older one of the node", () => {
    expect(inputsOf(live, 2)).toMatchObject({ videoUrl: clip(3) })
    expect(inputsOf(live, 2).kieTaskId).toBeUndefined()
  })
  it("so does a clip the node holds from before", () => {
    const source = { ...maker, data: { ...maker.data, __listResults: [clip(1), clip(2)], generatedVideoUrl: clip(1), generatedResults: [{ url: clip(1), kieTaskId: "task-1" }, { url: clip(2), kieTaskId: "task-2" }] } }
    expect(inputsOf(seededFromSavedData({ videoUrl: clip(1), listResults: [clip(1), clip(2)], kieTaskId: "task-1" }), 1, source)).toMatchObject({ videoUrl: clip(2), kieTaskId: "task-2" })
  })
})

describe("results stand by the row that made them", () => {
  it("a row the list skipped is an empty one", () => {
    const output = ran([{ videoUrl: clip(1) }, { videoUrl: clip(3) }], [0, 2])
    expect(output.listResults).toEqual([clip(1), clip(3)])
    expect(output.alignedListResults).toEqual([clip(1), "", clip(3)])
    expect(outputListOf(maker, "video", wireGraph([maker], [], { made: { status: "completed", output } }))?.rows).toEqual([clip(1), "", clip(3)])
  })
  it("nothing is added where every row ran, nor with Repeat, whose copies share a row", () => {
    const two = [{ videoUrl: clip(1) }, { videoUrl: clip(2) }]
    expect(ran(two, [0, 1])).not.toHaveProperty("alignedListResults")
    expect(ran(two, [2, 2])).not.toHaveProperty("alignedListResults")
    expect(ran(two, [undefined, undefined])).not.toHaveProperty("alignedListResults")
  })
})
