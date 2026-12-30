/**
 * `POST /v1/component/estimate-credits` — the price a Component node quotes.
 *
 * It used to keep its own sum of base prices, so a component quoted below what
 * its run is charged. It now applies the exposed-setting overrides to the
 * author's snapshot and asks the shared workflow estimate — the one a
 * published app quotes, at the prices a run is charged.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const { mockEstimate, mockEstimateFlag, appRow } = vi.hoisted(() => ({
  mockEstimate: vi.fn(),
  mockEstimateFlag: { value: false },
  appRow: {
    component_metadata: { inputs: [] as unknown[], outputs: [], exposedSettings: [] },
    snapshot_nodes: [
      { id: "img-1", type: "generate-image", data: { provider: "nano-banana-2", resolution: "1K" } },
      { id: "text-1", type: "text-prompt", data: { text: "hello" } },
      { id: "vid-1", type: "generate-video", data: { provider: "kling-3.0", resolution: "1080P", mode: "pro" } },
    ],
    snapshot_edges: [{ source: "text-1", target: "img-1", targetHandle: "prompt" }],
    creator_id: "maya",
    monetization_enabled: false,
    monetization_flat_fee: 0,
    monetization_percent: 0,
    per_minute_credits: 0,
  },
}))

vi.mock("@/ee/billing/credits.js", () => ({ estimateWorkflowCreditsDetailed: async (...a: unknown[]) => ({ credits: await mockEstimate(...a), estimate: mockEstimateFlag.value, perNode: {} }) }))
vi.mock("@/services/app-execution.js", () => ({ executeAppRun: vi.fn() }))
vi.mock("@/middleware/credit-guard.js", () => ({ resolveWebSurfaceFlag: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/supabase.js", () => {
  function chain(result: unknown) {
    const c: Record<string, unknown> = {}
    for (const m of ["select", "eq", "is", "order", "limit"]) c[m] = vi.fn().mockReturnValue(c)
    c.single = vi.fn().mockResolvedValue({ data: result, error: null })
    return c
  }
  return { supabase: { from: vi.fn().mockImplementation(() => chain(appRow)) } }
})

import { componentExecuteRoutes } from "../component-execute.js"

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  mockEstimate.mockResolvedValue(33)
  mockEstimateFlag.value = false
  app = Fastify()
  app.addHook("preHandler", async (req) => {
    req.userId = "user-1"
  })
  await app.register(componentExecuteRoutes)
  await app.ready()
})

/** Of each price asked, the inputs that count as given. */
const askedWith = () => mockEstimate.mock.calls.map(([, , options]) => (options as { givenInputIds?: ReadonlySet<string> }).givenInputIds)

describe("POST /v1/component/estimate-credits — a component that asks for pictures and words", () => {
  const picture = (id: string) => ({ id, name: id, type: "image", required: true, fieldKey: "url" })
  const ask = (more: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload: { appSlug: "deliver", exposedSettings: {}, ...more } })
  beforeEach(() => {
    appRow.component_metadata.inputs = [picture("in::a"), picture("in::b"), picture("photo"), { ...picture("in::c"), type: "text", fieldKey: "text" }]
    mockEstimate.mockResolvedValueOnce(66).mockResolvedValueOnce(143)
  })
  afterEach(() => {
    appRow.component_metadata = { inputs: [], outputs: [], exposedSettings: [] }
    mockEstimate.mockReset()
  })

  it("a port and an exposed upload are priced as given, as its listing prices them, and its price with none of them comes with it when that is higher", async () => {
    expect((await ask()).json()).toEqual({ estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    expect(askedWith()).toEqual([new Set(["in::a", "in::b", "photo", "in::c"]), new Set()])
  })

  it("a run that says which it leaves empty is priced without those alone", async () => {
    expect((await ask({ emptyInputs: ["photo"] })).json()).toEqual({ estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    expect(askedWith()).toEqual([new Set(["in::a", "in::b", "photo", "in::c"]), new Set(["in::a", "in::b", "in::c"])])
  })

  it("so are its words, which it need not have", async () => {
    expect((await ask({ emptyInputs: ["in::c"] })).json()).toEqual({ estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
    expect(askedWith()).toEqual([new Set(["in::a", "in::b", "photo", "in::c"]), new Set(["in::a", "in::b", "photo"])])
  })

  it.each([
    ["none", []],
    ["one port of a node whose other picture port is given", ["in::b"]],
    ["an input it does not have", ["another"]],
  ])("a run that leaves empty %s has the one price", async (_name, emptyInputs) => {
    expect((await ask({ emptyInputs })).body).toBe('{"estimatedCredits":66}')
    expect(askedWith()).toEqual([new Set(["in::a", "in::b", "photo", "in::c"])])
  })

  it("words that are typed in, or known, are priced as what they are, where the run writes them", async () => {
    appRow.component_metadata.inputs = [{ ...picture("in::c"), type: "text", fieldKey: "c" }, { ...picture("text-1"), type: "text", fieldKey: "text" }]
    appRow.snapshot_nodes.push({ id: "in", type: "sub-workflow-input", data: {} } as never)
    try {
      expect((await ask({ exposedSettings: { "in::c:c": "a fox", "text-1:text": "a hen", "vid-1:resolution": "720P" } })).body).toBe('{"estimatedCredits":66}')
    } finally {
      appRow.snapshot_nodes.pop()
    }
    expect(askedWith()).toEqual([new Set()])
    const [nodes] = mockEstimate.mock.calls[0]! as [Array<{ id: string; data: Record<string, unknown> }>]
    expect(Object.fromEntries(nodes.map((n) => [n.id, n.data]))).toMatchObject({
      in: { __injectedPortValues: { c: "a fox" } }, "text-1": { text: "a hen" }, "vid-1": { resolution: "720P" },
    })
  })

  it("nothing more is said where a run without them costs the same", async () => {
    mockEstimate.mockReset().mockResolvedValue(33)
    expect((await ask()).body).toBe('{"estimatedCredits":33}')
    expect(mockEstimate).toHaveBeenCalledTimes(2)
  })

  it("a run refused only without them has no such price; the one with them stands", async () => {
    mockEstimate.mockReset().mockResolvedValueOnce(66).mockRejectedValueOnce(Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "claude-opus-5.5" }))
    const res = await ask()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ estimatedCredits: 66 })
  })

  it("any other failure of the second price is a failure, never a price left unsaid", async () => {
    mockEstimate.mockReset().mockResolvedValueOnce(66).mockRejectedValueOnce(new Error("the price table did not load"))
    expect((await ask()).statusCode).toBe(500)
  })

  it("a component that asks for nothing is priced once", async () => {
    appRow.component_metadata.inputs = []
    expect((await ask()).body).toBe('{"estimatedCredits":66}')
    expect(askedWith()).toEqual([new Set()])
  })
})

describe("POST /v1/component/estimate-credits", () => {
  it("quotes the shared workflow estimate over the snapshot, with the exposed overrides applied", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/component/estimate-credits",
      payload: { appSlug: "deliver", exposedSettings: { "img-1:resolution": "4K", "ghost:resolution": "2K", noSeparator: 1 } },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ estimatedCredits: 33 })

    const [nodes, edges] = mockEstimate.mock.calls[0]!
    expect(nodes).toEqual([
      { id: "img-1", type: "generate-image", data: { provider: "nano-banana-2", resolution: "4K" } },
      { id: "text-1", type: "text-prompt", data: { text: "hello" } },
      { id: "vid-1", type: "generate-video", data: { provider: "kling-3.0", resolution: "1080P", mode: "pro" } },
    ])
    expect(edges).toEqual(appRow.snapshot_edges)
    // The author's snapshot is read, never written.
    expect(appRow.snapshot_nodes[0]!.data.resolution).toBe("1K")
  })

  it("merges the settings as the component's run does: a Kling 3.0 size set alone is the size quoted", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/component/estimate-credits",
      payload: { appSlug: "deliver", exposedSettings: { "vid-1:resolution": "720P", "img-1:resolution": null } },
    })
    expect(res.statusCode).toBe(200)
    const [nodes] = mockEstimate.mock.calls[0]!
    // Its saved quality would have kept the run at 1080P: the one that renders the size takes its place.
    expect(nodes[2]).toEqual({ id: "vid-1", type: "generate-video", data: { provider: "kling-3.0", resolution: "720P", mode: "std" } })
    // A cleared setting is no value, as in the run.
    expect(nodes[0]).toEqual({ id: "img-1", type: "generate-image", data: { provider: "nano-banana-2" } })
  })

  describe("the creator's fee", () => {
    const ask = async () => (await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload: { appSlug: "deliver" } })).json()
    const fee = (flat: number | null, percent: number | null, creator = "maya") =>
      Object.assign(appRow, { monetization_enabled: true, monetization_flat_fee: flat, monetization_percent: percent, creator_id: creator })
    afterEach(() => { Object.assign(appRow, { monetization_enabled: false, monetization_flat_fee: 0, monetization_percent: 0, creator_id: "maya" }) })

    it("comes beside the price, which it is not in", async () => {
      fee(10, 20)
      expect(await ask()).toEqual({ estimatedCredits: 33, creatorFee: { flatFee: 10, percent: 20 } })
      fee(null, 50)
      expect(await ask()).toEqual({ estimatedCredits: 33, creatorFee: { flatFee: 0, percent: 50 } })
    })

    it("is not said where the run pays none: switched off, not set, or the creator's own run", async () => {
      fee(0, 0)
      expect(await ask()).toEqual({ estimatedCredits: 33 })
      fee(10, 20, "user-1")
      expect(await ask()).toEqual({ estimatedCredits: 33 })
      fee(10, 20)
      appRow.monetization_enabled = false
      expect(await ask()).toEqual({ estimatedCredits: 33 })
    })
  })

  it("says that the price grows with a recording's length, which it does not know, where the component is listed per minute", async () => {
    appRow.per_minute_credits = 14
    try {
      const res = await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload: { appSlug: "deliver" } })
      expect(res.json()).toEqual({ estimatedCredits: 33, estimatedCreditsGrowWithLength: true })
    } finally {
      appRow.per_minute_credits = 0
    }
  })

  it("R49: a metered LLM model with no price is refused 400 llm_model_unpriced", async () => {
    mockEstimate.mockRejectedValueOnce(Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "claude-opus-5.5" }))
    const res = await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload: { appSlug: "deliver", exposedSettings: {} } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ reason: "llm_model_unpriced", modelId: "claude-opus-5.5" })
  })

  it.each(["size_or_length", "unavailable"] as const)("a routed video node its route cannot take (%s) is refused as estimate-workflow refuses it: the refusal's own status and body", async (reason) => {
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../lib/video-route-refusal.js")
    mockEstimate.mockRejectedValueOnce(new RouteCannotTakeRequestError("seedance-2-5:auto:720p", reason, "not-accepted:duration-out-of-range"))
    const res = await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload: { appSlug: "deliver", exposedSettings: { "img-1:duration": -1 } } })
    expect(res.statusCode).toBe(reason === "unavailable" ? 503 : 422)
    expect(res.json()).toEqual({
      error: { code: "route_cannot_take_request", reason, message: ROUTE_REFUSAL_MESSAGES[reason], identifier: "seedance-2-5:auto:720p" },
    })
  })

  it("a metered LLM line makes it an estimate (`estimatedCreditsIsEstimate`); a fixed figure is byte-identical", async () => {
    const payload = { appSlug: "deliver", exposedSettings: {} }
    mockEstimateFlag.value = true
    const metered = await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload })
    expect(metered.json()).toEqual({ estimatedCredits: 33, estimatedCreditsIsEstimate: true })
    mockEstimateFlag.value = false
    const fixed = await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload })
    expect(fixed.body).toBe('{"estimatedCredits":33}')
  })
})
