import { describe, expect, it } from "vitest"
import { leftOutChoicePatterns, leftOutChoicesWrite, withLeftOutChoices, type LeftOutChoices } from "@nodaro/render-rules"
import { appLeftOutInputs } from "../app-left-out-inputs.js"

/** Model, length (Auto is -1) and size. The route refused Auto on one model at every size, and 4k on the other at 10 s. */
const LEFT_OUT: LeftOutChoices = {
  fields: [
    { nodeId: "gv", field: "provider", values: ["magi-2", "kling-3"], model: true },
    { nodeId: "gv", field: "duration", values: [-1, 5, 10], model: false },
    { nodeId: "gv", field: "resolution", values: ["720p", "4k"], model: false },
  ],
  choices: [
    { values: ["magi-2", -1, "720p"], reason: "size_or_length", identifier: "magi-2:auto" },
    { values: ["magi-2", -1, "4k"], reason: "size_or_length", identifier: "magi-2:auto" },
    { values: ["kling-3", 10, "4k"], reason: "size_or_length", identifier: "kling-3:4k" },
  ],
}

describe("the left-out choices, said as briefly as they read", () => {
  it("a field that makes no difference is dropped; one that does is kept", () => {
    const patterns = leftOutChoicePatterns(LEFT_OUT).map((p) => ({ values: p.entries.map((e) => [e.field.field, e.value]), reason: p.reason }))
    expect(patterns).toEqual([
      { values: [["provider", "magi-2"], ["duration", -1]], reason: "size_or_length" },
      { values: [["provider", "kling-3"], ["duration", 10], ["resolution", "4k"]], reason: "size_or_length" },
    ])
  })

  it("never merges combinations whose refusals differ", () => {
    const mixed: LeftOutChoices = {
      ...LEFT_OUT,
      choices: [
        { values: ["magi-2", -1, "720p"], reason: "size_or_length", identifier: "magi-2:auto" },
        { values: ["magi-2", -1, "4k"], reason: "other", identifier: "magi-2:auto" },
      ],
    }
    expect(leftOutChoicePatterns(mixed)).toHaveLength(2)
  })

  it("none stored reads as none", () => {
    expect(leftOutChoicePatterns(null)).toEqual([])
  })
})

describe("a backfill's write of the stored set", () => {
  const settings = withLeftOutChoices({ presentationSettings: {} }, LEFT_OUT)

  it("is null when the stored set is the same, whatever order its keys come back in", () => {
    const reordered = JSON.parse(JSON.stringify({ ...settings, leftOutChoices: { choices: LEFT_OUT.choices, fields: LEFT_OUT.fields } }))
    expect(leftOutChoicesWrite(reordered, LEFT_OUT)).toBeNull()
    expect(leftOutChoicesWrite({ presentationSettings: {} }, null)).toBeNull()
  })

  it("stores a new set, replaces a changed one and removes one no longer left out", () => {
    expect(leftOutChoicesWrite({ presentationSettings: {} }, LEFT_OUT)).toEqual(settings)
    const fewer = { ...LEFT_OUT, choices: LEFT_OUT.choices.slice(0, 1) }
    expect(leftOutChoicesWrite(settings, fewer)).toEqual(withLeftOutChoices({ presentationSettings: {} }, fewer))
    expect(leftOutChoicesWrite(settings, null)).toEqual({ presentationSettings: {} })
  })

  it("removes a malformed stored set", () => {
    expect(leftOutChoicesWrite({ leftOutChoices: { fields: "x" } }, null)).toEqual({})
  })
})

describe("get_app_inputs' left-out combinations", () => {
  const nodes = [{ id: "gv", type: "generate-video" }]
  const keyMap = {
    video_model: { nodeId: "gv", fieldKey: "provider" },
    video_length: { nodeId: "gv", fieldKey: "duration", type: "number" as const },
    video_size: { nodeId: "gv", fieldKey: "resolution" },
  }

  it("names each combination by the app's input keys", () => {
    expect(appLeftOutInputs(withLeftOutChoices({}, LEFT_OUT), nodes, keyMap)).toEqual([
      { inputs: { video_model: "magi-2", video_length: -1 }, reason: "size_or_length" },
      { inputs: { video_model: "kling-3", video_length: 10, video_size: "4k" }, reason: "size_or_length" },
    ])
  })

  it("is empty for a version that left nothing out", () => {
    expect(appLeftOutInputs({}, nodes, keyMap)).toEqual([])
  })
})
