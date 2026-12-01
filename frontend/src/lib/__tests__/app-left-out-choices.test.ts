import { describe, expect, it } from "vitest"
import type { LeftOutChoices } from "@nodaro/render-rules"
import { appFieldValueOf, appOfferedValues } from "../app-left-out-choices"

// The route refused Auto length (-1) on the routed model when the app was published.
const LEFT_OUT: LeftOutChoices = {
  fields: [
    { nodeId: "gv", field: "provider", values: ["magi-2", "kling-3"], model: true },
    { nodeId: "gv", field: "duration", values: [-1, 5, 10], model: false },
  ],
  choices: [{ values: ["magi-2", -1], reason: "size_or_length", identifier: "magi-2:auto" }],
}
const NODES = [{ id: "gv", data: { provider: "kling-3", duration: 5 } }]

describe("the values an app's field offers", () => {
  it("the length does not offer Auto once the routed model is picked", () => {
    const valueOf = appFieldValueOf(NODES, { gv: { provider: "magi-2" } })
    expect(appOfferedValues(LEFT_OUT, "gv", "duration", undefined, valueOf)).toEqual([5, 10])
    // The publisher's own restriction narrows it further, never widens it.
    expect(appOfferedValues(LEFT_OUT, "gv", "duration", [-1, 10], valueOf)).toEqual([10])
  })

  it("beside a model that takes Auto, the field is as published", () => {
    const valueOf = appFieldValueOf(NODES, {})
    expect(appOfferedValues(LEFT_OUT, "gv", "duration", undefined, valueOf)).toBeUndefined()
    expect(appOfferedValues(LEFT_OUT, "gv", "duration", [5, 10], valueOf)).toEqual([5, 10])
  })

  it("the model field is not narrowed by a length the user can still change", () => {
    const valueOf = appFieldValueOf(NODES, { gv: { duration: -1 } })
    expect(appOfferedValues(LEFT_OUT, "gv", "provider", undefined, valueOf)).toBeUndefined()
  })

  it("an app that left nothing out keeps its fields as they are", () => {
    expect(appOfferedValues(null, "gv", "duration", undefined, appFieldValueOf(NODES, {}))).toBeUndefined()
  })
})
