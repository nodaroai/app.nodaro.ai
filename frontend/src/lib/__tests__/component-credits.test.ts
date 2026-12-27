// @test-units-by-name it prices one Component node, which is no unit
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { estimate, run } = vi.hoisted(() => ({ estimate: vi.fn(), run: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), estimateComponentCredits: estimate, executeComponent: run }))

import type { ComponentHandle, ExposedSetting } from "@nodaro/shared/apps"
import { calculateMonetizationMarkup } from "@nodaro/shared/credits"
import { executeComponent } from "@/components/editor/workflow-editor/component-executor"
import { estimateNodeCredits } from "@/components/editor/workflow-editor/types"
import { componentEstimateQuery, componentPriceQueries, creditsWithoutPictures, emptyPictureInputs, getCachedComponentCredits } from "@/lib/component-credits"
import { queryClient } from "@/lib/query-client"
import { nodeOf } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import type { ComponentNodeData } from "@/types/nodes"

const input = (id: string, type: ComponentHandle["type"], fieldKey = "url"): ComponentHandle => ({ id, name: id, type, required: true, fieldKey })
const setting = (nodeId: string, field: string, type: ExposedSetting["type"]): ExposedSetting => ({ nodeId, field, type, label: field, defaultValue: null }) as ExposedSetting

/** A component that asks for a picture (a port), a photo (an exposed Upload Image) and some words. */
const component = (more: Partial<ComponentNodeData> = {}): ComponentNodeData => ({
  label: "Animate", appSlug: "animate", appVersionId: "v1", pinnedVersion: 3, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 66,
  exposedSettings: {},
  componentMetadata: { inputs: [input("in::a", "image"), input("photo", "image"), input("in::b", "text", "text")], outputs: [], exposedSettings: [setting("gv", "duration", "select"), setting("gv", "prompt", "text")] },
  ...more,
})
const wire = (targetHandle: string, target = "c") => ({ target, targetHandle })
const BOTH = [wire("in_in::a"), wire("in_photo")]

beforeEach(() => {
  vi.useFakeTimers()
  estimate.mockReset().mockResolvedValue({ estimatedCredits: 66 })
})
afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe("emptyPictureInputs: the pictures its component asks for that the node leaves empty", () => {
  it("each needs a wire of its own, or a picture set in the panel", () => {
    expect(emptyPictureInputs("c", component(), [])).toEqual(["in::a", "photo"])
    expect(emptyPictureInputs("c", component(), [BOTH[0]!])).toEqual(["photo"])
    expect(emptyPictureInputs("c", component(), BOTH)).toEqual([])
    expect(emptyPictureInputs("c", component({ exposedSettings: { "photo:url": "https://cdn.example/p.png" } }), [BOTH[0]!])).toEqual([])
    expect(emptyPictureInputs("c", component({ exposedSettings: { "photo:url": "" } }), [BOTH[0]!])).toEqual(["photo"])
  })

  it("another node's wires are not its own, and an empty text input is no picture", () => {
    expect(emptyPictureInputs("c", component(), BOTH.map((e) => ({ ...e, target: "other" })))).toEqual(["in::a", "photo"])
    const words = component({ componentMetadata: { inputs: [input("in::b", "text", "text"), input("clip", "video")], outputs: [], exposedSettings: [] } })
    expect(emptyPictureInputs("c", words, [])).toEqual([])
  })

  it("a node with no component behind it yet asks for nothing", () => {
    expect(emptyPictureInputs("c", component({ componentMetadata: undefined as never }), [])).toEqual([])
  })
})

describe("componentEstimateQuery: the price asked for", () => {
  /** Asks it, and lets it stand long enough to be sent. */
  const ask = async (data: ComponentNodeData, empty: string[]) => {
    const asked = queryClient.fetchQuery(componentEstimateQuery(data, empty))
    await vi.advanceTimersByTimeAsync(500)
    return asked
  }

  it("is the component's with everything set on the node, its texts too (a voice is priced by the length of its text), and without the pictures it leaves empty", async () => {
    const exposedSettings = { "gv:duration": 10, "gv:prompt": "in the snow", "in::b:text": "a fox" }
    await ask(component({ exposedSettings }), ["photo"])
    expect(estimate.mock.calls.map(([request]) => request)).toEqual([{ appSlug: "animate", pinnedVersion: 3, exposedSettings, emptyInputs: ["photo"] }])
  })

  it("an input typed into and cleared again is left out, as the run leaves it out; a setting cleared is sent", async () => {
    await ask(component({ exposedSettings: { "gv:prompt": "", "in::b:text": "", "photo:url": "" } }), ["photo"])
    expect(estimate.mock.calls[0]![0]).toMatchObject({ exposedSettings: { "gv:prompt": "" } })
    expect(Object.keys(estimate.mock.calls[0]![0].exposedSettings)).toEqual(["gv:prompt"])
  })

  it("carries exactly what a run of the node sends, whatever rule decides that", async () => {
    // A size left as published, a chosen length, a cleared text, an input typed into and one cleared again.
    const size: ExposedSetting = { nodeId: "gv", field: "resolution", type: "select", label: "Resolution", defaultValue: "1080P", quick: { nodeType: "generate-video", context: { provider: "kling-3.0" } } }
    const data = component({
      componentMetadata: { inputs: [input("photo", "image"), input("script", "text", "text"), input("title", "text", "text")], outputs: [], exposedSettings: [size, setting("gv", "duration", "select"), setting("gv", "prompt", "text")] },
      exposedSettings: { "gv:resolution": "1080P", "gv:duration": 10, "gv:prompt": "", "script:text": "a long speech", "title:text": "" },
    })
    run.mockRejectedValue(new Error("the run stops here"))
    await expect(executeComponent(nodeOf("c", "component", data), {}, executionContext())).rejects.toThrow()
    await ask(data, ["photo"])
    const asked: Record<string, Record<string, unknown>> = {}
    for (const [key, value] of Object.entries(estimate.mock.calls[0]![0].exposedSettings)) {
      const [nodeId, field] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)]
      asked[nodeId] = { ...asked[nodeId], [field]: value }
    }
    expect(asked).toEqual(run.mock.calls[0]![0].inputOverrides)
    expect(asked).toMatchObject({ gv: { duration: 10, prompt: "" }, script: { text: "a long speech" } })
  })

  it("another choice, another text and another picture left empty are each asked anew", () => {
    const key = (exposedSettings: Record<string, unknown>, empty = ["photo"]) => componentEstimateQuery(component({ exposedSettings }), empty).queryKey
    const chosen = { "gv:duration": 10 }
    expect(key({ ...chosen })).toEqual(key(chosen))
    expect(key({ "gv:duration": 5 })).not.toEqual(key(chosen))
    expect(key({ ...chosen, "gv:prompt": "in the snow" })).not.toEqual(key(chosen))
    expect(key(chosen, ["in::a", "photo"])).not.toEqual(key(chosen))
  })

  it("a node on the latest version pins none", async () => {
    await ask(component({ pinnedVersion: 0 }), [])
    expect(estimate.mock.calls[0]![0]).toMatchObject({ appSlug: "animate", pinnedVersion: undefined })
  })

  it("a question dropped before it stood a moment (the next letter typed) is never sent", async () => {
    const query = componentEstimateQuery(component({ exposedSettings: { "gv:prompt": "a" } }), ["photo"])
    const asked = queryClient.fetchQuery(query)
    await vi.advanceTimersByTimeAsync(100)
    await Promise.all([expect(asked).rejects.toThrow(), queryClient.cancelQueries({ queryKey: query.queryKey })])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(estimate).not.toHaveBeenCalled()
  })
})

describe("componentPriceQueries: what a run's components are asked for", () => {
  const keys = (nodes: Parameters<typeof componentPriceQueries>[0], edges: Parameters<typeof componentPriceQueries>[1] = []) => componentPriceQueries(nodes, edges).map((q) => q.queryKey)

  it("one question for each component left without a picture, asked once when two nodes ask the same", () => {
    const data = component()
    const longer = component({ exposedSettings: { "gv:duration": 10 } })
    const nodes = [nodeOf("c", "component", data), nodeOf("twin", "component", { ...data }), nodeOf("longer", "component", longer)]
    expect(keys(nodes)).toEqual([componentEstimateQuery(data, ["in::a", "photo"]).queryKey, componentEstimateQuery(longer, ["in::a", "photo"]).queryKey])
  })

  it("none for a component given its pictures, for one not chosen yet, nor for any other node", () => {
    expect(keys([nodeOf("c", "component", component())], BOTH)).toEqual([])
    expect(keys([nodeOf("c", "component", component({ appSlug: "" })), nodeOf("img", "generate-image", { label: "img" })])).toEqual([])
  })
})

describe("the credits a run of the node is checked against", () => {
  const [NONE, PHOTO] = [["in::a", "photo"], ["photo"]]
  const answer = (data: ComponentNodeData, empty: string[], priced: { estimatedCredits: number; estimatedCreditsWithoutPictures?: number }) =>
    queryClient.setQueryData(componentEstimateQuery(data, empty).queryKey, priced)

  it("every picture given: the stored price; some left empty: the price of a run without those", () => {
    const data = component()
    answer(data, NONE, { estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    answer(data, PHOTO, { estimatedCredits: 66 })
    expect(getCachedComponentCredits("c", data, BOTH)).toBe(66)
    // The video starts from the wired picture: the photo it is not given changes nothing.
    expect(getCachedComponentCredits("c", data, [BOTH[0]!])).toBe(66)
    expect(getCachedComponentCredits("c", data, [])).toBe(143)
  })

  it("the stored price until the server answers, and with no wires to read", () => {
    const data = component()
    expect(getCachedComponentCredits("c", data, [])).toBe(66)
    answer(data, NONE, { estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    expect(getCachedComponentCredits("c", data, undefined)).toBe(66)
  })

  it("a text typed into the node: the answer that counts its length, with or without a price of its own for the pictures", () => {
    const data = component({ exposedSettings: { "tts:directText": "a long speech" } })
    // Words priced by their length beside a video priced from text: both are in the answer.
    answer(data, NONE, { estimatedCredits: 198, estimatedCreditsWithoutPictures: 275 })
    expect(getCachedComponentCredits("c", data, [])).toBe(275)
    // The pictures change nothing in the price, the words do.
    answer(data, NONE, { estimatedCredits: 198 })
    expect(getCachedComponentCredits("c", data, [])).toBe(198)
  })

  it("while a changed setting is priced, the last answer for the same component and pictures holds", () => {
    const now = (ms: number) => vi.setSystemTime(Date.now() + ms)
    answer(component({ exposedSettings: { "gv:duration": 10 } }), NONE, { estimatedCredits: 132, estimatedCreditsWithoutPictures: 286 })
    now(1_000)
    answer(component(), NONE, { estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    const typing = component({ exposedSettings: { "gv:prompt": "in the" } })
    expect(getCachedComponentCredits("c", typing, [])).toBe(143)
    // Another version, another component or other pictures left empty: no answer of theirs.
    expect(getCachedComponentCredits("c", { ...typing, pinnedVersion: 4 }, [])).toBe(66)
    expect(getCachedComponentCredits("c", { ...typing, appSlug: "other" }, [])).toBe(66)
    expect(getCachedComponentCredits("c", typing, [BOTH[0]!])).toBe(66)
  })

  it.each([
    { picture: 44, text: 77, flatFee: 0, percent: 50, charged: 116 },
    { picture: 33, text: 66, flatFee: 10, percent: 20, charged: 90 },
    { picture: 44, text: 77, flatFee: 20, percent: 0, charged: 97 },
    { picture: 66, text: 77, flatFee: 0, percent: 20, charged: 93 },
    { picture: 44, text: 77, flatFee: 0, percent: 0, charged: 77 },
  ])("a run from text at $text and a creator's fee of $flatFee credits and $percent %: $charged, as it is charged", async ({ picture, text, flatFee, percent, charged }) => {
    const withFee = (credits: number) => credits + calculateMonetizationMarkup(credits, flatFee, percent)
    expect(withFee(text)).toBe(charged)
    estimate.mockResolvedValue({ estimatedCredits: picture, estimatedCreditsWithoutPictures: text, ...(flatFee || percent ? { creatorFee: { flatFee, percent } } : {}) })
    const data = component({ estimatedCredits: withFee(picture) })
    const asked = queryClient.fetchQuery(componentEstimateQuery(data, NONE))
    await vi.advanceTimersByTimeAsync(500)
    await asked
    expect(getCachedComponentCredits("c", data, [])).toBe(charged)
    // Its picture given: the price the node stores, with the same fee.
    expect(getCachedComponentCredits("c", data, BOTH)).toBe(withFee(picture))
  })

  it("never below the stored price, which holds its creator's fee", () => {
    expect(creditsWithoutPictures(component({ estimatedCredits: 200 }), { estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })).toBe(200)
  })

  it("the run's own estimate of the node reads the same figure", () => {
    const data = component()
    answer(data, NONE, { estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    const priced = (edges?: Array<ReturnType<typeof wire>>) =>
      estimateNodeCredits({ id: "c", type: "component", data }, edges as unknown as Parameters<typeof estimateNodeCredits>[1])
    expect(priced([])).toBe(143)
    expect(priced(BOTH)).toBe(66)
    expect(priced()).toBe(66)
  })
})
