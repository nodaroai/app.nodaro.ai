// @test-units-by-name the lengths, sizes and shapes these node types take are what a run of the app is moved to
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * A run of a published app that no page starts (the API, the SDK, the CLI, MCP): a length, a size or a shape saved
 * in the app that its card does not offer moves to one it does, as the app's own page moves it, before the run is
 * checked, priced and made. What the caller sends is never moved.
 */

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn(), auth: { getUser: vi.fn() } } }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  llmMeteredPricing: () => false,
  isCloud: () => true,
  hasCredits: () => false,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
const mockQueueAdd = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({})))
vi.mock("@/lib/orchestration-queue.js", () => ({ orchestrationQueue: { add: mockQueueAdd } }))
const mockExecuteAppRun = vi.hoisted(() => vi.fn(async (_p: unknown) => ({ executionId: "exec-1", appRunId: "run-1", deduped: false })))
vi.mock("@/services/app-execution.js", async (importOriginal) => ({ ...(await importOriginal<object>()), executeAppRun: mockExecuteAppRun }))
/** What the video route of each model cannot serve right now, as the route service says it. */
const h = vi.hoisted(() => ({ hidden: {} as Record<string, Record<string, readonly string[]>> }))
vi.mock("@/lib/route-choices.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/route-choices.js")>()
  return { ...orig, routeChoicesNow: async () => orig.routeChoicesFrom(Object.fromEntries(Object.entries(h.hidden).map(([model, cannotServe]) => [model, { exclusive: true, cannotServe }]))) }
})

import { appRunnerRoutes, invalidateAppCache } from "../app-runner.js"
import { supabase } from "../../lib/supabase.js"

const USER = "00000000-0000-4000-8000-000000000001"
const RUN = "00000000-0000-4000-8000-000000000040"
const SLUG = "my-app"

type Node = { id: string; type: string; data: Record<string, unknown> }
type Item = Record<string, unknown>

const field = (nodeId: string, name: string, rest: Item = {}): Item => ({ type: "field", id: `${nodeId}-${name}`, nodeId, field: name, ...rest })

let app: FastifyInstance
/** Every value written to a table, by the table. */
let written: Array<{ table: string; values: unknown }>

function chain(table: string, answer: unknown): unknown {
  return new Proxy({}, {
    get(_t, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve(answer)
      return (...args: unknown[]) => {
        if (prop === "insert" || prop === "update" || prop === "upsert") written.push({ table, values: args[0] })
        return chain(table, answer)
      }
    },
  })
}

function publish(nodes: Node[], items: Item[], over: { edges?: unknown[]; settings?: Record<string, unknown>; publishType?: "component" } = {}) {
  let reads = 0
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table !== "published_apps") return chain(table, { data: { id: table === "app_runs" ? RUN : "exec-1" }, error: null })
    reads += 1
    if (reads === 1) return chain(table, { data: { workflow_id: "wf-1" }, error: null })
    // A run of a draft reads every version of the app.
    if (reads > 2) return chain(table, { data: [{ id: "app-1" }], error: null })
    return chain(table, {
      data: {
        id: "app-1", workflow_id: "wf-1", creator_id: "creator-1", max_runs_per_user_per_day: null, publish_type: over.publishType ?? "app",
        snapshot_nodes: nodes, snapshot_edges: over.edges ?? [],
        snapshot_settings: { presentationSettings: { inputItems: items }, ...over.settings },
      },
      error: null,
    })
  }) as never)
}

/** Runs the app and gives the values its run is made with. */
async function runWith(payload: Record<string, unknown> = {}): Promise<{ status: number; body: { error?: { code?: string; message?: string } }; values: unknown }> {
  const res = await app.inject({ method: "POST", url: `/v1/app/${SLUG}/run`, headers: { "x-user-id": USER }, payload })
  const call = mockExecuteAppRun.mock.calls[0]?.[0] as { inputOverrides?: unknown } | undefined
  return { status: res.statusCode, body: res.json(), values: call?.inputOverrides }
}

beforeEach(async () => {
  vi.clearAllMocks()
  h.hidden = {}
  written = []
  invalidateAppCache(SLUG)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = req.headers["x-user-id"] as string
  })
  await app.register(async (instance) => { await appRunnerRoutes(instance) })
  await app.ready()
})
afterEach(async () => { await app.close() })

const video = (data: Record<string, unknown>): Node => ({ id: "v", type: "generate-video", data: { prompt: "a cat", ...data } })
const VIDEO_FIELDS = [field("v", "resolution"), field("v", "duration"), field("v", "aspectRatio")]

describe("a saved length, size or shape the app does not offer", () => {
  it("moves to one it offers, as its page moves it", async () => {
    publish([video({ provider: "seedance-2", resolution: "999p", duration: 40, aspectRatio: "5:4" })], VIDEO_FIELDS)
    const run = await runWith()
    expect(run.status).toBe(202)
    // The size and the length go to the ones the model makes of them, the shape to the first listed.
    expect(run.values).toEqual({ v: { resolution: "1080p", duration: 15, aspectRatio: "16:9" } })
  })

  it("moves in a card with a list of its own, a number staying a number", async () => {
    publish(
      [{ id: "s", type: "speech-to-video", data: { resolution: "1080p" } }, { id: "c", type: "cinematic-avatar", data: { duration: 40 } }],
      [field("s", "resolution"), field("c", "duration")],
    )
    expect((await runWith()).values).toEqual({ s: { resolution: "480p" }, c: { duration: 4 } })
  })

  it("moves to a choice its publisher left, also when the field was saved empty", async () => {
    const only = { allowedValues: ["580p", "720p"] }
    publish([{ id: "s", type: "speech-to-video", data: { resolution: "480p" } }], [field("s", "resolution", only)])
    expect((await runWith()).values).toEqual({ s: { resolution: "580p" } })
    vi.clearAllMocks()
    publish([{ id: "s", type: "speech-to-video", data: {} }], [field("s", "resolution", only)])
    expect((await runWith()).values).toEqual({ s: { resolution: "580p" } })
  })

  it("is written with the run of a draft, so the run's page and its history show what ran", async () => {
    const nodes = [{ id: "s", type: "speech-to-video", data: { resolution: "1080p" } }]
    const writtenWith = () => written.find((w) => w.table === "app_runs")?.values as { input_values?: unknown }
    publish(nodes, [field("s", "resolution"), field("s", "prompt")])
    const run = await runWith({ runId: RUN, inputOverrides: { s: { prompt: "smiles" } } })
    expect(run.status).toBe(202)
    const made = { s: { prompt: "smiles", resolution: "480p" } }
    expect(writtenWith().input_values).toEqual(made)
    expect(mockQueueAdd.mock.calls[0]?.[1]).toMatchObject({ inputOverrides: made })

    // A request that sends no values leaves the ones the draft holds as they are.
    vi.clearAllMocks()
    written = []
    publish(nodes, [field("s", "resolution"), field("s", "prompt")])
    expect((await runWith({ runId: RUN })).status).toBe(202)
    expect(writtenWith()).not.toHaveProperty("input_values", expect.anything())
    expect(mockQueueAdd.mock.calls[0]?.[1]).toMatchObject({ inputOverrides: { s: { resolution: "480p" } } })
  })

  it("follows a model the caller picks", async () => {
    publish([video({ provider: "seedance-2-5", resolution: "4k", duration: 30, aspectRatio: "21:9" })], [field("v", "provider"), ...VIDEO_FIELDS])
    const { values } = await runWith({ inputOverrides: { v: { provider: "seedance-2-fast" } } })
    expect(values).toEqual({ v: { provider: "seedance-2-fast", resolution: "720p", duration: 15 } })
    vi.clearAllMocks()
    // The other model makes 4K too, so the size stays.
    publish([video({ provider: "seedance-2-5", resolution: "4k", duration: 30, aspectRatio: "21:9" })], [field("v", "provider"), ...VIDEO_FIELDS])
    const lite = await runWith({ inputOverrides: { v: { provider: "veo3_lite" } } })
    expect(lite.values).toEqual({ v: { provider: "veo3_lite", duration: 8, aspectRatio: "16:9" } })
  })

  it("follows a size that moved: a length the new size does not take moves after it", async () => {
    publish([video({ provider: "hailuo-2.3", resolution: "999p", duration: 10 })], VIDEO_FIELDS)
    const { values } = await runWith()
    expect(values).toEqual({ v: { resolution: "1080P", duration: 6 } })
  })

  it("follows the picture the run starts from: a size its model makes from a picture alone", async () => {
    const nodes = [{ id: "p", type: "upload-image", data: {} }, video({ provider: "hailuo-standard", resolution: "999p" })]
    const items = [{ type: "node", nodeId: "p" }, field("v", "resolution", { allowedValues: ["512P"] })]
    const drawn = { edges: [{ id: "e", source: "p", target: "v", sourceHandle: "image", targetHandle: "startFrame" }] }
    const picture = { p: { url: "https://cdn.example.com/p.png" } }
    publish(nodes, items, drawn)
    expect((await runWith({ inputOverrides: picture })).values).toEqual({ ...picture, v: { resolution: "512P" } })
    vi.clearAllMocks()
    // The page asks for the picture and waits for it, so one the caller leaves out counts as given.
    publish(nodes, items, drawn)
    expect((await runWith()).values).toEqual({ v: { resolution: "512P" } })
    vi.clearAllMocks()
    // From words alone the app offers no size the model makes: the run takes the model's own.
    publish(nodes, items)
    expect((await runWith()).values).toEqual({ v: { resolution: null } })
  })

  it("leaves a model the caller picks its own length where it takes none its publisher left", async () => {
    const nodes = [video({ provider: "seedance-2-fast", resolution: "720p", duration: 4, aspectRatio: "16:9" })]
    const items = [field("v", "provider"), field("v", "duration", { allowedValues: [4] })]
    publish(nodes, items)
    expect((await runWith({ inputOverrides: { v: { provider: "ltx-2.5-fast" } } })).values).toEqual({ v: { provider: "ltx-2.5-fast", duration: null } })
    vi.clearAllMocks()
    // One that takes it is given it.
    publish(nodes, items)
    expect((await runWith({ inputOverrides: { v: { provider: "seedance-2" } } })).values).toEqual({ v: { provider: "seedance-2" } })
  })

  it("holds a size its page opens with for a model the caller picks that takes none of them", async () => {
    // The page moves 8K to the 1.5K its publisher left before anyone picks a model, and the other model's card shows no choice.
    const nodes = [{ id: "i", type: "generate-image", data: { prompt: "a cat", provider: "seedream-5-5", resolution: "8K" } }]
    publish(nodes, [field("i", "provider"), field("i", "resolution", { allowedValues: ["1.5K"] })])
    expect((await runWith({ inputOverrides: { i: { provider: "kling-image-4" } } })).values).toEqual({ i: { provider: "kling-image-4", resolution: "1.5K" } })
  })
})

describe("what stays as it is", () => {
  it("a saved value the app offers, and a field the app does not show", async () => {
    publish([video({ provider: "seedance-2", resolution: "720p", duration: 5, aspectRatio: "9:16" })], VIDEO_FIELDS)
    expect((await runWith()).values).toBeUndefined()
    vi.clearAllMocks()
    publish([video({ provider: "seedance-2", resolution: "999p", duration: 40, aspectRatio: "5:4" })], [field("v", "prompt")])
    expect((await runWith({ inputOverrides: { v: { prompt: "a dog" } } })).values).toEqual({ v: { prompt: "a dog" } })
  })

  it("a component's, which has no page of its own", async () => {
    publish([{ id: "s", type: "speech-to-video", data: { resolution: "1080p" } }], [field("s", "resolution")], { publishType: "component" })
    expect((await runWith()).values).toBeUndefined()
  })

  it("a field saved empty, which runs at its model's own", async () => {
    publish([video({ provider: "seedance-2" })], VIDEO_FIELDS)
    expect((await runWith()).values).toBeUndefined()
  })

  it("a value the caller sends: refused where its publisher's choices leave it out, else sent on as it came", async () => {
    publish([{ id: "s", type: "speech-to-video", data: { resolution: "580p" } }], [field("s", "resolution", { allowedValues: ["580p", "720p"] })])
    const refused = await runWith({ inputOverrides: { s: { resolution: "480p" } } })
    expect(refused.status).toBe(400)
    expect(refused.body.error?.code).toBe("validation_error")
    expect(refused.body.error?.message).toContain("Invalid value for resolution: 480p")
    expect(mockExecuteAppRun).not.toHaveBeenCalled()

    publish([video({ provider: "seedance-2", resolution: "999p", duration: 5, aspectRatio: "16:9" })], VIDEO_FIELDS)
    expect((await runWith({ inputOverrides: { v: { resolution: "8k" } } })).values).toEqual({ v: { resolution: "8k" } })
    vi.clearAllMocks()
    // A field the caller clears runs at the model's own.
    publish([video({ provider: "seedance-2", resolution: "999p", duration: 5, aspectRatio: "16:9" })], VIDEO_FIELDS)
    expect((await runWith({ inputOverrides: { v: { resolution: null } } })).values).toEqual({ v: { resolution: null } })
  })

  it("a value its model is not offered right now: kept, and the run refused by its name", async () => {
    h.hidden = { "seedance-2-5": { resolution: ["1080p"] } }
    publish([video({ provider: "seedance-2-5", resolution: "1080p", duration: 5, aspectRatio: "16:9" })], VIDEO_FIELDS)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const run = await runWith()
    warn.mockRestore()
    expect(run.status).toBe(422)
    expect(run.body.error).toMatchObject({ code: "route_cannot_take_request", choice: { setting: "resolution", value: "1080p" } })
  })
})

describe("the choices the app leaves out", () => {
  const leftOut = {
    leftOutChoices: {
      fields: [{ nodeId: "v", field: "resolution", values: ["480p", "720p", "1080p"], model: false }],
      choices: [{ values: ["1080p"], reason: "size_or_length", identifier: "seedance-2-5:5s:1080p" }],
    },
  }

  it("a saved one moves to one the app offers; one the caller sends is refused", async () => {
    const nodes = [video({ provider: "seedance-2-5", resolution: "1080p", duration: 5, aspectRatio: "16:9" })]
    publish(nodes, VIDEO_FIELDS, { settings: leftOut })
    expect((await runWith()).values).toEqual({ v: { resolution: "480p" } })
    vi.clearAllMocks()
    publish(nodes, VIDEO_FIELDS, { settings: leftOut })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const run = await runWith({ inputOverrides: { v: { resolution: "1080p" } } })
    warn.mockRestore()
    expect(run.status).toBe(422)
    expect(mockExecuteAppRun).not.toHaveBeenCalled()
  })

  it("one its model is not offered right now is never what a saved value moves to", async () => {
    h.hidden = { "seedance-2-5": { resolution: ["480p"] } }
    publish([video({ provider: "seedance-2-5", resolution: "1080p", duration: 5, aspectRatio: "16:9" })], VIDEO_FIELDS, { settings: leftOut })
    expect((await runWith()).values).toEqual({ v: { resolution: "720p" } })
  })
})
