import { describe, expect, it } from "vitest"
import { leftOutFieldValues, readLeftOutChoices, withLeftOutChoices, type LeftOutChoices } from "@nodaro/render-rules"
import { leftOutChoiceRefusal, leftOutChoiceRunRefusal, refuseIfLeftOutChoice } from "../app-left-out-choice-refusal.js"
import { ROUTE_REFUSAL_MESSAGES } from "../video-route-refusal.js"

/**
 * A run of a published app that makes a choice the version left out at publish is refused with the route's
 * refusal, whatever the route takes now; any other run passes. Two exposed fields: the model, and the length
 * (Auto is -1). The route refused Auto on the routed model and took everything else.
 */
const LEFT_OUT: LeftOutChoices = {
  fields: [
    { nodeId: "gv", field: "provider", values: ["magi-2", "kling-3"], model: true },
    { nodeId: "gv", field: "duration", values: [-1, 5, 10], model: false },
  ],
  choices: [{ values: ["magi-2", -1], reason: "size_or_length", identifier: "magi-2:auto" }],
}
const SETTINGS = withLeftOutChoices({ presentationSettings: { inputItems: [] } }, LEFT_OUT)
const NODES = [{ id: "gv", type: "generate-video", data: { provider: "kling-3", duration: 5, prompt: "go" } }]

describe("the stored left-out choices", () => {
  it("are kept under their key, and read back; a settings with none reads null", () => {
    expect(readLeftOutChoices(SETTINGS)).toEqual(LEFT_OUT)
    expect(readLeftOutChoices({ presentationSettings: {} })).toBeNull()
    expect(withLeftOutChoices(SETTINGS, null)).toEqual({ presentationSettings: { inputItems: [] } })
  })

  it("a malformed set reads as none (never a partial match)", () => {
    expect(readLeftOutChoices({ leftOutChoices: { fields: [{ nodeId: "gv", field: "duration" }], choices: [{ values: [] }] } })).toBeNull()
  })
})

describe("a run's left-out choice", () => {
  it("the saved settings, and every other combination, pass", () => {
    expect(leftOutChoiceRunRefusal(NODES, SETTINGS, undefined)).toBeNull()
    expect(leftOutChoiceRunRefusal(NODES, SETTINGS, { gv: { provider: "magi-2", duration: 5 } })).toBeNull()
    expect(leftOutChoiceRunRefusal(NODES, SETTINGS, { gv: { duration: -1 } })).toBeNull()
  })

  it("the left-out one is refused with the route's own reason, status and price id — a value sent as text too", () => {
    for (const overrides of [{ gv: { provider: "magi-2", duration: -1 } }, { gv: { provider: "magi-2", duration: "-1" } }]) {
      const refusal = leftOutChoiceRunRefusal(NODES, SETTINGS, overrides)
      expect(refusal).toMatchObject({ name: "RouteCannotTakeRequestError", reason: "size_or_length", status: 422, priceId: "magi-2:auto", message: ROUTE_REFUSAL_MESSAGES.size_or_length })
    }
  })

  it("over a graph that already carries the run's values (the orchestrator's)", () => {
    expect(leftOutChoiceRefusal([{ id: "gv", data: { provider: "magi-2", duration: -1 } }], SETTINGS)).not.toBeNull()
    expect(leftOutChoiceRefusal([{ id: "gv", data: { provider: "magi-2", duration: 10 } }], SETTINGS)).toBeNull()
  })

  it("a version that left nothing out refuses nothing", () => {
    expect(leftOutChoiceRunRefusal(NODES, {}, { gv: { provider: "magi-2", duration: -1 } })).toBeNull()
  })

  it("a lane answers it as the route refusal (422 route_cannot_take_request)", () => {
    const sent: { status?: number; body?: unknown } = {}
    const reply = { status: (s: number) => ((sent.status = s), reply), send: (b: unknown) => ((sent.body = b), reply) }
    expect(refuseIfLeftOutChoice(reply as never, { snapshot_nodes: NODES, snapshot_settings: SETTINGS }, { gv: { provider: "magi-2", duration: -1 } }, "test")).toBe(true)
    expect(sent).toEqual({ status: 422, body: { error: { code: "route_cannot_take_request", reason: "size_or_length", message: ROUTE_REFUSAL_MESSAGES.size_or_length, identifier: "magi-2:auto" } } })
    expect(refuseIfLeftOutChoice(reply as never, { snapshot_nodes: NODES, snapshot_settings: SETTINGS }, undefined, "test")).toBe(false)
  })
})

describe("what an app's field offers", () => {
  const valueOf = (values: Record<string, unknown>) => (_n: string, f: string) => values[f]

  it("the length leaves Auto out beside the routed model only", () => {
    expect([...leftOutFieldValues(LEFT_OUT, "gv", "duration", valueOf({ provider: "magi-2", duration: 5 }))]).toEqual(["-1"])
    expect([...leftOutFieldValues(LEFT_OUT, "gv", "duration", valueOf({ provider: "kling-3", duration: 5 }))]).toEqual([])
  })

  it("the model is never hidden by a length the user has yet to change; only a model no length can run", () => {
    expect([...leftOutFieldValues(LEFT_OUT, "gv", "provider", valueOf({ provider: "kling-3", duration: -1 }))]).toEqual([])
    const allRefused: LeftOutChoices = { ...LEFT_OUT, choices: [-1, 5, 10].map((d) => ({ values: ["magi-2", d], reason: "unavailable", identifier: "magi-2" })) }
    expect([...leftOutFieldValues(allRefused, "gv", "provider", valueOf({ provider: "kling-3", duration: 5 }))]).toEqual(["magi-2"])
  })
})
