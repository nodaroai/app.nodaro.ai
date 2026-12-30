// @test-units-by-name it prices one Component node, which is no unit
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { estimate, run } = vi.hoisted(() => ({ estimate: vi.fn(), run: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), estimateComponentCredits: estimate, executeComponent: run }))

import type { ComponentHandle, ExposedSetting } from "@nodaro/shared/apps"
import { calculateMonetizationMarkup } from "@nodaro/shared/credits"
import { executeComponent } from "@/components/editor/workflow-editor/component-executor"
import { estimateNodeCredits } from "@/components/editor/workflow-editor/types"
import { componentEstimateQuery, componentPriceQueries, componentRunCredits, emptyPictureInputs, getCachedComponentCredits } from "@/lib/component-credits"
import { queryClient } from "@/lib/query-client"
import { RUN_WAITS_FOR_INPUT } from "@/lib/run-engine"
import { withNodeData } from "@/lib/workflow-node"
import { nodeOf, workflowEdge } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import type { ComponentNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"

const input = (id: string, type: ComponentHandle["type"], fieldKey = "url"): ComponentHandle => ({ id, name: id, type, required: true, fieldKey })
const setting = (nodeId: string, field: string, type: ExposedSetting["type"]): ExposedSetting => ({ nodeId, field, type, label: field, defaultValue: null }) as ExposedSetting

/** A component that asks for a picture (a port) and a photo (an exposed Upload Image). */
const component = (more: Partial<ComponentNodeData> = {}): ComponentNodeData => ({
  label: "Animate", appSlug: "animate", appVersionId: "v1", pinnedVersion: 3, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 66,
  exposedSettings: {},
  componentMetadata: { inputs: [input("in::a", "image"), input("photo", "image")], outputs: [], exposedSettings: [setting("gv", "duration", "select"), setting("gv", "prompt", "text")] },
  ...more,
})
/** One that asks for words too, on another port. */
const withWords = (more: Partial<ComponentNodeData> = {}): ComponentNodeData => {
  const { componentMetadata, ...rest } = component()
  return { ...rest, componentMetadata: { ...componentMetadata, inputs: [...componentMetadata.inputs, input("in::b", "text", "b")] }, ...more }
}
const wire = (targetHandle: string, target = "c", source = "photo") => workflowEdge(source, target, { targetHandle })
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
    expect(emptyPictureInputs("c", withWords(), BOTH)).toEqual([])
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
    const exposedSettings = { "gv:duration": 10, "gv:prompt": "in the snow", "in::b:b": "a fox" }
    await ask(withWords({ exposedSettings }), ["photo"])
    expect(estimate.mock.calls.map(([request]) => request)).toEqual([{ appSlug: "animate", pinnedVersion: 3, exposedSettings, emptyInputs: ["photo"] }])
  })

  it("an input typed into and cleared again is left out, as the run leaves it out; a setting cleared is sent", async () => {
    await ask(withWords({ exposedSettings: { "gv:prompt": "", "in::b:b": "", "photo:url": "" } }), ["photo"])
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
  const keys = (nodes: WorkflowNode[], edges: WorkflowEdge[] = []) => componentPriceQueries(nodes, nodes, edges).map((q) => q.queryKey)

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
    expect(componentRunCredits(component({ estimatedCredits: 200 }), { estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })).toBe(200)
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

describe("a component that asks for words", () => {
  const text = (words: string | undefined, id = "text"): WorkflowNode => nodeOf(id, "text-prompt", { label: "Text", text: words })
  const writer = nodeOf("writer", "llm-chat", { label: "Writer" })
  const waiting = text("a sample", "writer")
  const given = (source: string, more: WorkflowEdge[] = []) => [...BOTH, ...more, wire("in_in::b", "c", source)]
  /** What the server is asked for the node with these wires, and the figure the node shows once it is answered. */
  const asked = (nodes: WorkflowNode[], edges: WorkflowEdge[], data = withWords()) => {
    const queries = componentPriceQueries([nodeOf("c", "component", data)], [...nodes, nodeOf("c", "component", data)], edges)
    expect(queries).toHaveLength(1)
    return queries[0]!
  }
  const questionOf = (settings: Record<string, unknown>, empty: string[]) => componentEstimateQuery(withWords({ exposedSettings: settings }), empty).queryKey

  it("a text wired in: the words it is known to bring are asked for as the run brings them", () => {
    expect(asked([text("  a fox\na hen ")], given("text")).queryKey).toEqual(questionOf({ "in::b:b": "a fox\na hen" }, []))
    // What is typed there too is not read, and beside its other settings.
    const typed = withWords({ exposedSettings: { "in::b:b": "an owl", "gv:duration": 10 } })
    expect(asked([text("a fox")], given("text"), typed).queryKey).toEqual(questionOf({ "in::b:b": "a fox", "gv:duration": 10 }, []))
  })

  it("through a Teleport pair the words are the same", () => {
    const pair = [nodeOf("send", "teleport-send", { label: "Send" }), nodeOf("receive", "teleport-receive", { label: "Receive" })]
    const wires = [workflowEdge("text", "send"), workflowEdge("send", "receive"), ...given("receive")]
    expect(asked([text("a fox"), ...pair], wires).queryKey).toEqual(questionOf({ "in::b:b": "a fox" }, []))
  })

  it.each<[string, WorkflowNode]>([
    ["a step that writes them", writer],
    ["a text that names another node", text("a {Color} fox", "writer")],
    ["a text the user of an app has still to fill in", withNodeData(waiting, { ...waiting.data, [RUN_WAITS_FOR_INPUT]: true } as WorkflowNode["data"])],
  ])("words that are not known before the run count as given: %s", (_from, source) => {
    expect(asked([source], given("writer")).queryKey).toEqual(questionOf({}, []))
    // The run takes the wire's: what is typed there is not asked for.
    expect(asked([source], given("writer"), withWords({ exposedSettings: { "in::b:b": "an owl" } })).queryKey).toEqual(questionOf({}, []))
    expect(asked([source, text("a fox")], given("writer", [wire("in_in::b", "c", "text")])).queryKey).toEqual(questionOf({}, []))
  })

  it("a blank text brings nothing: the words typed into the node run then, or none do", () => {
    for (const blank of ["", "  \n ", undefined]) {
      expect(asked([text(blank)], given("text")).queryKey).toEqual(questionOf({}, ["in::b"]))
      expect(asked([text(blank)], given("text"), withWords({ exposedSettings: { "in::b:b": "an owl" } })).queryKey).toEqual(questionOf({ "in::b:b": "an owl" }, []))
      expect(asked([text("a fox", "first"), text(blank)], given("text", [wire("in_in::b", "c", "first")])).queryKey).toEqual(questionOf({ "in::b:b": "a fox" }, []))
    }
  })

  it("nothing wired: the words typed into the node, or an input left empty like a picture is", () => {
    expect(asked([], BOTH, withWords({ exposedSettings: { "in::b:b": "an owl" } })).queryKey).toEqual(questionOf({ "in::b:b": "an owl" }, []))
    expect(asked([], BOTH).queryKey).toEqual(questionOf({}, ["in::b"]))
    expect(asked([text("a fox")], [wire("in_in::b", "c", "text")]).queryKey).toEqual(questionOf({ "in::b:b": "a fox" }, ["in::a", "photo"]))
  })

  it("the figure is the server's for the words it is given, above the stored price or below it", () => {
    const nodes = [text("a fox\na hen"), nodeOf("c", "component", withWords())]
    const figure = (edges: WorkflowEdge[], data = withWords({ estimatedCredits: 429 })) => getCachedComponentCredits("c", data, edges, nodes)
    expect(figure(given("text"))).toBe(429)
    queryClient.setQueryData(asked(nodes.slice(0, 1), given("text")).queryKey, { estimatedCredits: 286 })
    expect(figure(given("text"))).toBe(286)
    expect(figure(given("text"), withWords({ estimatedCredits: 143 }))).toBe(286)
    // Left empty, its List runs the rows its creator saved.
    queryClient.setQueryData(asked([], BOTH).queryKey, { estimatedCredits: 143, estimatedCreditsWithoutPictures: 429 })
    expect(figure(BOTH, withWords({ estimatedCredits: 143 }))).toBe(429)
  })

  it("until the price of new words is there, the figure is the most of the last answer and the stored price", () => {
    const priced = (words: string, estimatedCredits: number) => queryClient.setQueryData(asked([text(words)], given("text")).queryKey, { estimatedCredits })
    const pasted = Array.from({ length: 20 }, (_, i) => `take ${i + 1}`).join("\n")
    const figure = (stored: number) => getCachedComponentCredits("c", withWords({ estimatedCredits: stored }), given("text"), [text(pasted), nodeOf("c", "component", withWords())])
    priced("a fox", 143)
    expect([figure(429), figure(66)]).toEqual([429, 143])
    priced(pasted, 2_860)
    expect([figure(429), figure(66)]).toEqual([2_860, 2_860])
    // Its own answer is the price, also below the stored one.
    priced(pasted, 77)
    expect(figure(429)).toBe(77)
  })

  it("one whose price grows with the length of a recording costs at least what its node stores, which counts the longest", () => {
    const data = withWords({ estimatedCredits: 900 })
    expect(componentRunCredits(data, { estimatedCredits: 143, estimatedCreditsGrowWithLength: true })).toBe(900)
    expect(componentRunCredits(data, { estimatedCredits: 1_100, estimatedCreditsGrowWithLength: true })).toBe(1_100)
    expect(componentRunCredits(data, { estimatedCredits: 143 })).toBe(143)
  })

  it("a recording left out is asked for as left out, and one that is wired is not", () => {
    const metadata = component().componentMetadata
    const data = component({ componentMetadata: { ...metadata, inputs: [input("clip", "video")] } })
    const asks = (edges: WorkflowEdge[]) => componentPriceQueries([nodeOf("c", "component", data)], [], edges).map((q) => q.queryKey)
    expect(asks([])).toEqual([componentEstimateQuery(data, ["clip"]).queryKey])
    expect(asks([wire("in_clip")])).toEqual([])
  })

  it("the run's own estimate of the node reads the same figure, from the graph it runs", () => {
    const nodes = [text("a fox\na hen"), nodeOf("c", "component", withWords())]
    queryClient.setQueryData(asked(nodes.slice(0, 1), given("text")).queryKey, { estimatedCredits: 286 })
    expect(estimateNodeCredits({ id: "c", type: "component", data: withWords() }, given("text"), nodes)).toBe(286)
  })
})
