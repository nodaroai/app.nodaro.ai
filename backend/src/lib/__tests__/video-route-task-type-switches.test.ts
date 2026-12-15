/**
 * The switches of the route's switchable task types, as the readers of the
 * route's task types take them (lib/video-route-task-type-switches.ts): each
 * switchable pair of the models asked is read once through the setting's one
 * reader, `videoRouteTakesTaskTypeHere`; a model with no switchable pair (every
 * model but HappyWan and HappyWan Prime) reads nothing, so its answers cannot
 * move whatever the row says.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ on: new Set<string>(), throws: false }))
const reader = vi.hoisted(() => vi.fn(async (model: string, taskType: string | undefined) => {
  if (h.throws) throw new Error("unexpected")
  return h.on.has(`${model}|${taskType}`)
}))
vi.mock("../video-route-task-types.js", () => ({ videoRouteTakesTaskTypeHere: reader }))

const { routeTaskTypeSwitchesHere, routeTakesTaskTypeHere } = await import("../video-route-task-type-switches.js")
const { ROUTABLE_VIDEO_MODELS } = await import("@nodaro/render-rules")

beforeEach(() => {
  h.on = new Set()
  h.throws = false
  reader.mockClear()
})

describe("routeTaskTypeSwitchesHere", () => {
  it("reads nothing for models with no switchable pair, and answers off", async () => {
    const others = ROUTABLE_VIDEO_MODELS.filter((m) => !m.startsWith("happywan"))
    const switches = await routeTaskTypeSwitchesHere(others)
    expect(reader).not.toHaveBeenCalled()
    for (const model of others) expect(switches(model, "edit")).toBe(false)
  })

  it("reads each switchable pair of the models asked once, through videoRouteTakesTaskTypeHere", async () => {
    await routeTaskTypeSwitchesHere(["happywan", "happywan-prime", "seedance-2-5"])
    expect(reader.mock.calls).toEqual([["happywan", "edit"], ["happywan-prime", "edit"]])
  })

  it("with nothing switched on, every pair is off", async () => {
    const switches = await routeTaskTypeSwitchesHere(["happywan", "happywan-prime"])
    expect(switches("happywan", "edit")).toBe(false)
    expect(switches("happywan-prime", "edit")).toBe(false)
  })

  it("answers on for the pair switched on here, and for no other", async () => {
    h.on = new Set(["happywan|edit"])
    const switches = await routeTaskTypeSwitchesHere(["happywan", "happywan-prime"])
    expect(switches("happywan", "edit")).toBe(true)
    expect(switches("happywan-prime", "edit")).toBe(false)
    // A model it was not asked for is off, whatever the row says.
    expect((await routeTaskTypeSwitchesHere(["happywan-prime"]))("happywan", "edit")).toBe(false)
  })
})

describe("routeTakesTaskTypeHere", () => {
  it("answers every request that is not a switchable pair as before, without a read", async () => {
    h.on = new Set(["happywan|edit", "happywan-prime|edit"])
    for (const [model, taskType, takes] of [
      ["seedance-2-5", "edit", true],
      ["seedance-2-5", "reference", true],
      ["happywan", "reference", true],
      ["happywan", "extend", true],
      ["happywan", undefined, true],
      ["happywan", "auto", true],
      ["happywan", "something-else", false],
    ] as const) expect(await routeTakesTaskTypeHere(model, taskType), `${model} ${String(taskType)}`).toBe(takes)
    expect(reader).not.toHaveBeenCalled()
  })

  it("an edit of HappyWan or Prime is taken only where its own switch is on here", async () => {
    expect(await routeTakesTaskTypeHere("happywan", "edit")).toBe(false)
    expect(await routeTakesTaskTypeHere("happywan-prime", "edit")).toBe(false)
    h.on = new Set(["happywan|edit"])
    expect(await routeTakesTaskTypeHere("happywan", "edit")).toBe(true)
    expect(await routeTakesTaskTypeHere("happywan-prime", "edit")).toBe(false)
  })

  it("a reader that throws reads as off, never a throw", async () => {
    h.throws = true
    expect(await routeTakesTaskTypeHere("happywan", "edit")).toBe(false)
    expect((await routeTaskTypeSwitchesHere(["happywan"]))("happywan", "edit")).toBe(false)
  })
})
