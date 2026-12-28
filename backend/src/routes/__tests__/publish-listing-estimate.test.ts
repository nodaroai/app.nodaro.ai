import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * The price stored at publish is never the run estimate (decided 2026-10-05).
 *
 * With the preview stop rule on, a run stops at an Apply EDL render set to
 * Proxy and its estimate leaves out the tail. An app's, component's or
 * template's listed price comes from ONE listing estimator (decided
 * 2026-10-06): its preview part (the whole graph at Preview) WITH the
 * creator's fee, plus its final part (each Render final) WITHOUT it. A
 * component's final part is 0 (it never stops at a Preview), a template has
 * no fee. The monetization recalculation reads the stored figures back. Here
 * the estimators answer different numbers, so a publish that reached for the
 * wrong one would store the wrong price.
 */

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-123" } }, error: null }) },
  },
}))

const metered = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  llmMeteredPricing: () => metered.on,
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  hasOrganizations: () => false,
}))

const flag = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/preview-stop-rule-flag.js", () => ({ previewStopRuleEnabled: () => flag.on }))

vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))

/** What a run of the workflow is quoted (the tail left out) vs its whole graph. */
const RUN_ESTIMATE = 40
const WHOLE_GRAPH = 130
/** The listing's two parts: the whole graph at Preview, and the Render final (the render at Final, then the tail). */
const PREVIEW = WHOLE_GRAPH
const FINAL = 150
const estimates = vi.hoisted(() => ({
  run: vi.fn(),
  listing: vi.fn(),
}))
vi.mock("@/ee/billing/credits.js", () => ({
  estimateWorkflowCredits: estimates.run,
  estimateWorkflowListingCredits: estimates.listing,
}))

vi.mock("@/lib/node-registry.js", () => ({
  NODE_REGISTRY: [
    { type: "llm-chat", category: "ai-text" },
    { type: "apply-edl", category: "processing-video" },
    { type: "generate-image", category: "ai-image" },
  ],
}))

import { publishedAppsRoutes } from "../published-apps.js"
import { ListingPriceTooLargeError } from "../../lib/listing-price-limit.js"
import { ListingTooManyChoicesError } from "../../lib/listing-too-many-choices.js"
import { workflowTemplatesRoutes } from "../workflow-templates.js"
import { supabase } from "../../lib/supabase.js"
import {
  __resetAvailabilityOverridesForTests,
  __availabilityUniverseReadyForTests,
} from "../../lib/availability-override.js"

const OWNER = "00000000-0000-4000-8000-0000000000ad"
const WORKFLOW_ID = "00000000-0000-4000-8000-000000000020"
const APP_ID = "00000000-0000-4000-8000-000000000030"

const NODES = [
  { id: "plan", type: "llm-chat", data: {} },
  { id: "cut", type: "apply-edl", data: { quality: "proxy" } },
  { id: "tail", type: "generate-image", data: { provider: "nano-banana" } },
]
const EDGES = [
  { id: "a", source: "plan", target: "cut" },
  { id: "b", source: "cut", target: "tail" },
]
const WORKFLOW = {
  id: WORKFLOW_ID,
  user_id: OWNER,
  workspace_id: null,
  visibility: "private",
  nodes: NODES,
  edges: EDGES,
  settings: {},
}

/** Every insert/update payload, by table. */
let writes: Array<{ table: string; op: "insert" | "update"; payload: Record<string, unknown> }>

function serve(rows: Record<string, unknown>): void {
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const result = { data: rows[table] ?? null, error: null }
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "eq", "is", "in", "order", "limit", "upsert", "delete", "neq", "or", "contains", "overlaps", "lt", "textSearch"]) {
      chain[m] = vi.fn(() => chain)
    }
    for (const op of ["insert", "update"] as const) {
      chain[op] = vi.fn((payload: Record<string, unknown>) => {
        writes.push({ table, op, payload })
        return chain
      })
    }
    chain.single = vi.fn().mockResolvedValue(result)
    chain.maybeSingle = vi.fn().mockResolvedValue(result)
    // A list read (`await from(t).select()…`) answers the table's row as a list.
    chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows[table] ? [rows[table]] : null, error: null })
    return chain
  }) as never)
}

let app: FastifyInstance
beforeAll(() => __availabilityUniverseReadyForTests())
beforeEach(async () => {
  vi.clearAllMocks()
  writes = []
  flag.on = true
  estimates.run.mockResolvedValue(RUN_ESTIMATE)
  estimates.listing.mockImplementation(async (_n: unknown, _e: unknown, options: { publishType: string }) =>
    ({ preview: PREVIEW, final: options.publishType === "component" ? 0 : FINAL }),
  )
  __resetAvailabilityOverridesForTests({ nodes: new Set(["llm-chat", "apply-edl", "generate-image"]) })
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-user-id"]
    if (typeof header === "string") (req as { userId?: string }).userId = header
  })
  await app.register(publishedAppsRoutes)
  await app.register(workflowTemplatesRoutes)
  await app.ready()
})
afterEach(async () => {
  await app.close()
  __resetAvailabilityOverridesForTests()
})

function insertInto(table: string): Record<string, unknown> {
  const write = writes.find((w) => w.table === table && w.op === "insert")
  expect(write, `no insert into ${table}`).toBeDefined()
  return write!.payload
}

describe.each([true, false])("PREVIEW_STOP_RULE_ENABLED=%s: the price stored at publish", (on) => {
  it("an app: the preview run is the fee's base; the listed price adds the final", async () => {
    flag.on = on
    serve({ workflows: WORKFLOW })
    await app.inject({
      method: "POST",
      url: "/v1/apps/publish",
      headers: { "x-user-id": OWNER },
      payload: { workflowId: WORKFLOW_ID, name: "Cut app" },
    })
    const row = insertInto("published_apps")
    expect(row.base_estimated_credits).toBe(PREVIEW)
    expect(row.estimated_credits).toBe(PREVIEW + FINAL)
    // The listing carries the app's exposed text inputs (speechTextCaps); this
    // fixture exposes none, so the map is empty.
    expect(estimates.listing).toHaveBeenCalledWith(NODES, EDGES, { publishType: "app", speechTextCaps: {}, replaceableMediaNodeIds: new Set(), exposedListNodeIds: new Set(), snapshotSettings: expect.anything(), leaveOutRefusedChoices: true })
    expect(estimates.run).not.toHaveBeenCalled()
  })

  // With the flag on a component holding a Preview render is refused at
  // publish; with it off it publishes, and must still list no final part.
  it.runIf(!on)("a component: the listing asks for the component's split, whose final part is 0", async () => {
    flag.on = on
    serve({ workflows: WORKFLOW })
    const res = await app.inject({
      method: "POST",
      url: "/v1/apps/publish",
      headers: { "x-user-id": OWNER },
      payload: {
        workflowId: WORKFLOW_ID,
        name: "Cut component",
        publishType: "component",
        componentMetadata: {
          inputs: [],
          outputs: [{ id: "tail", name: "Out", type: "image", required: true, mediaPreview: true, fieldKey: "imageUrl" }],
          exposedSettings: [],
        },
      },
    })
    expect(res.statusCode).not.toBe(400)
    const row = insertInto("published_apps")
    expect(estimates.listing).toHaveBeenCalledWith(NODES, EDGES, { publishType: "component", speechTextCaps: {}, replaceableMediaNodeIds: new Set(), exposedListNodeIds: new Set(), pictureInputNodeIds: new Set(), textInputNodeIds: new Set(), snapshotSettings: expect.anything(), leaveOutRefusedChoices: false })
    expect(row.base_estimated_credits).toBe(PREVIEW)
    expect(row.estimated_credits).toBe(PREVIEW)
  })

  it.runIf(!on)("a component's picture inputs, a port and an exposed upload alike, and its text ones reach the listing: they are filled by the workflow that uses it", async () => {
    flag.on = on
    const nodes = [
      { id: "in", type: "sub-workflow-input", data: { ports: [{ id: "a", name: "Picture", mediaType: "image" }, { id: "b", name: "Words", mediaType: "text" }] } },
      { id: "photo", type: "upload-image", data: {} },
      { id: "tail", type: "generate-image", data: { provider: "nano-banana" } },
    ]
    __resetAvailabilityOverridesForTests({ nodes: new Set(["sub-workflow-input", "upload-image", "generate-image"]) })
    serve({ workflows: { ...WORKFLOW, nodes, edges: [] } })
    const input = (id: string, type: string) => ({ id, name: id, type, required: true, fieldKey: type === "text" ? "text" : "url" })
    const res = await app.inject({
      method: "POST",
      url: "/v1/apps/publish",
      headers: { "x-user-id": OWNER },
      payload: {
        workflowId: WORKFLOW_ID,
        name: "Animate",
        publishType: "component",
        componentMetadata: {
          inputs: [input("in::a", "image"), input("in::b", "text"), input("photo", "image")],
          outputs: [{ id: "tail", name: "Out", type: "image", required: true, mediaPreview: true, fieldKey: "imageUrl" }],
          exposedSettings: [],
        },
      },
    })
    expect(res.statusCode, res.body).not.toBe(400)
    expect(insertInto("published_apps").estimated_credits).toBe(PREVIEW)
    expect(estimates.listing.mock.calls[0]![2]).toMatchObject({ publishType: "component", pictureInputNodeIds: new Set(["in", "photo"]), textInputNodeIds: new Set(["in"]) })
  })

  it("republishing (a new version over an earlier one, monetized): the fee marks up the preview alone", async () => {
    flag.on = on
    serve({
      workflows: WORKFLOW,
      published_apps: {
        id: APP_ID,
        version: 1,
        slug: "cut-app-abc123",
        is_listed: false,
        monetization_enabled: true,
        monetization_flat_fee: 10,
        monetization_percent: 50,
      },
    })
    await app.inject({
      method: "POST",
      url: "/v1/apps/publish",
      headers: { "x-user-id": OWNER },
      payload: { workflowId: WORKFLOW_ID, name: "Cut app" },
    })
    const row = insertInto("published_apps")
    expect(row.base_estimated_credits).toBe(PREVIEW)
    // 130 + 10 + ceil(130 × 50%) = 205 for the preview part; the final's 150 unmarked.
    expect(row.estimated_credits).toBe(205 + FINAL)
    expect(estimates.run).not.toHaveBeenCalled()
  })

  it("publishing a template stores the app listing's figure: the preview part plus the final (no fee)", async () => {
    flag.on = on
    serve({ workflows: WORKFLOW })
    await app.inject({
      method: "POST",
      url: "/v1/templates/publish",
      headers: { "x-user-id": OWNER },
      payload: { workflowId: WORKFLOW_ID, name: "Cut template" },
    })
    expect(insertInto("workflow_templates").estimated_credits).toBe(PREVIEW + FINAL)
    expect(estimates.listing).toHaveBeenCalledWith(NODES, EDGES, { publishType: "template", speechTextCaps: {}, replaceableMediaNodeIds: new Set(), snapshotSettings: expect.anything() })
    expect(estimates.run).not.toHaveBeenCalled()
  })

  it("the monetization recalculation reads the stored parts back, never re-estimating", async () => {
    flag.on = on
    serve({
      published_apps: {
        id: APP_ID,
        creator_id: OWNER,
        base_estimated_credits: PREVIEW,
        estimated_credits: PREVIEW + FINAL,
        monetization_enabled: false,
        monetization_flat_fee: 0,
        monetization_percent: 0,
        slug: "cut-app-abc123",
        workflow_id: WORKFLOW_ID,
      },
    })
    await app.inject({
      method: "PATCH",
      url: `/v1/apps/${APP_ID}`,
      headers: { "x-user-id": OWNER },
      payload: { monetizationEnabled: true, monetizationFlatFee: 10 },
    })
    const update = writes.find((w) => w.table === "published_apps" && w.op === "update")
    expect(update?.payload.estimated_credits).toBe(PREVIEW + 10 + FINAL)
    expect(estimates.run).not.toHaveBeenCalled()
    expect(estimates.listing).not.toHaveBeenCalled()
  })

  it("a listing stored before the split has no final part: the fee marks up its base, as before, until its next publish", async () => {
    flag.on = on
    serve({
      published_apps: {
        id: APP_ID,
        creator_id: OWNER,
        base_estimated_credits: WHOLE_GRAPH,
        estimated_credits: WHOLE_GRAPH,
        monetization_enabled: false,
        monetization_flat_fee: 0,
        monetization_percent: 0,
        slug: "cut-app-abc123",
        workflow_id: WORKFLOW_ID,
      },
    })
    await app.inject({
      method: "PATCH",
      url: `/v1/apps/${APP_ID}`,
      headers: { "x-user-id": OWNER },
      payload: { monetizationEnabled: true, monetizationFlatFee: 10 },
    })
    const update = writes.find((w) => w.table === "published_apps" && w.op === "update")
    expect(update?.payload.estimated_credits).toBe(WHOLE_GRAPH + 10)
  })
})

// The listed price is a range (decided 2026-10-14): the listing's ceiling — the
// most a run can cost over the choices the app's user has — is stored beside the
// "from" figures, priced the same way (the fee on its preview part).
describe("the 'up to' stored at publish", () => {
  it("an app stores its ceiling's columns; a template its ceiling's total", async () => {
    flag.on = false
    estimates.listing.mockResolvedValue({ preview: PREVIEW, final: FINAL, previewPerMinute: 0, finalPerMinute: 0, ceiling: { preview: 500, final: FINAL, previewPerMinute: 3, finalPerMinute: 0 } })
    serve({ workflows: WORKFLOW })
    await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut app" } })
    const row = insertInto("published_apps")
    expect(row.estimated_credits).toBe(PREVIEW + FINAL)
    expect(row.base_max_estimated_credits).toBe(500)
    expect(row.max_estimated_credits).toBe(500 + FINAL)
    expect(row.max_per_minute_credits).toBe(3)

    serve({ workflows: WORKFLOW })
    await app.inject({ method: "POST", url: "/v1/templates/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut template" } })
    const tpl = insertInto("workflow_templates")
    expect(tpl.max_estimated_credits).toBe(500 + FINAL)
    expect(tpl.max_estimated_per_minute_credits).toBe(3)
  })
})

// R49: a metered LLM model with no price is never listed — the publish answers the run's own refusal.
describe("a publish whose graph holds an unpriced metered LLM model", () => {
  const unpriced = () => Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "claude-opus-5.5" })

  it.each([
    ["/v1/apps/publish", "published_apps"],
    ["/v1/templates/publish", "workflow_templates"],
  ])("%s answers 400 llm_model_unpriced and stores nothing", async (url, table) => {
    serve({ workflows: WORKFLOW })
    estimates.listing.mockRejectedValue(unpriced())
    const res = await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", reason: "llm_model_unpriced", modelId: "claude-opus-5.5" })
    expect(writes.find((w) => w.table === table && w.op === "insert")).toBeUndefined()
  })

  it("B1: a REPUBLISH refused for it writes nothing — the live version is not retired, its slug not renamed", async () => {
    serve({
      workflows: WORKFLOW,
      published_apps: { id: APP_ID, version: 3, slug: "cut-app-abc123", is_listed: true, monetization_enabled: false, monetization_flat_fee: 0, monetization_percent: 0 },
    })
    estimates.listing.mockRejectedValue(unpriced())
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ reason: "llm_model_unpriced" })
    expect(writes.filter((w) => w.table === "published_apps")).toEqual([])
  })
})

// A listing past what a listed price can be stored at (the integer columns) is refused before anything is
// written, worded as the unpriced model's refusal (decided 2026-12-24) — never a database error and a 500.
describe("a publish whose listed price is more than a price can be", () => {
  const tooLarge = () => new ListingPriceTooLargeError()
  const componentBody = {
    workflowId: WORKFLOW_ID,
    name: "Cut part",
    publishType: "component",
    componentMetadata: { inputs: [], outputs: [{ id: "tail", name: "Picture", type: "image", required: true, mediaPreview: true, fieldKey: "imageUrl" }], exposedSettings: [] },
  }

  // A component never holds a Preview render (that refusal comes first): its render is at Final.
  const finalRender = { ...WORKFLOW, nodes: NODES.map((n) => (n.id === "cut" ? { ...n, data: { quality: "final" } } : n)) }

  it.each([
    ["an app", "/v1/apps/publish", "published_apps", { workflowId: WORKFLOW_ID, name: "Cut" }, WORKFLOW],
    ["a component", "/v1/apps/publish", "published_apps", componentBody, finalRender],
    ["a template", "/v1/templates/publish", "workflow_templates", { workflowId: WORKFLOW_ID, name: "Cut" }, WORKFLOW],
  ])("%s answers 400 listing_price_too_large and stores nothing", async (_what, url, table, payload, workflow) => {
    serve({ workflows: workflow })
    estimates.listing.mockRejectedValue(tooLarge())
    const res = await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({
      code: "validation_error",
      reason: "listing_price_too_large",
      maxCredits: 2_147_483_647,
      message: tooLarge().message,
    })
    expect(res.json().error.message).toMatch(/more than 2,147,483,647 credits/)
    expect(writes.find((w) => w.table === table && w.op === "insert")).toBeUndefined()
  })

  it("a REPUBLISH refused for it writes nothing: the live version is not retired", async () => {
    serve({
      workflows: WORKFLOW,
      published_apps: { id: APP_ID, version: 3, slug: "cut-app-abc123", is_listed: true, monetization_enabled: false, monetization_flat_fee: 0, monetization_percent: 0 },
    })
    estimates.listing.mockRejectedValue(tooLarge())
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(400)
    expect(writes).toEqual([])
  })

  // The estimate fits; the creator's fee (up to 500 % on top) lifts the stored price past the limit.
  const HALF_BILLION = 500_000_000
  const monetizedLive = { id: APP_ID, version: 3, slug: "cut-app-abc123", is_listed: true, monetization_enabled: true, monetization_flat_fee: 0, monetization_percent: 500 }

  it("a monetized REPUBLISH whose fee lifts the price past the limit answers 400 and writes nothing: the live version is not retired", async () => {
    serve({ workflows: WORKFLOW, published_apps: monetizedLive })
    estimates.listing.mockResolvedValue({ preview: HALF_BILLION, final: 0, previewPerMinute: 0, finalPerMinute: 0 })
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", reason: "listing_price_too_large", maxCredits: 2_147_483_647 })
    expect(writes).toEqual([])
  })

  it("the same republish under the fee that fits is stored as before", async () => {
    serve({ workflows: WORKFLOW, published_apps: { ...monetizedLive, monetization_percent: 300 } })
    estimates.listing.mockResolvedValue({ preview: HALF_BILLION, final: 0, previewPerMinute: 0, finalPerMinute: 0 })
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBeLessThan(300)
    expect(insertInto("published_apps").estimated_credits).toBe(4 * HALF_BILLION)
  })

  it("a fee change that lifts the stored price past the limit answers 400 and writes nothing", async () => {
    serve({
      published_apps: {
        id: APP_ID,
        creator_id: OWNER,
        base_estimated_credits: HALF_BILLION,
        estimated_credits: HALF_BILLION,
        monetization_enabled: false,
        monetization_flat_fee: 0,
        monetization_percent: 0,
        slug: "cut-app-abc123",
        workflow_id: WORKFLOW_ID,
      },
    })
    const res = await app.inject({ method: "PATCH", url: `/v1/apps/${APP_ID}`, headers: { "x-user-id": OWNER }, payload: { monetizationEnabled: true, monetizationPercent: 500 } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ reason: "listing_price_too_large" })
    expect(writes).toEqual([])
  })

  // On the limit itself, with a fee. The fee: base + flat + ceil(base × percent / 100). At 100 % a base of
  // 1,073,741,823 doubles to 2,147,483,646; a flat fee of 1 lands on 2,147,483,647 (the most a price can
  // be: stored), a flat fee of 2 on 2,147,483,648 (one past it: refused, nothing written).
  const BOUNDARY_BASE = 1_073_741_823
  const AT_LIMIT = 2_147_483_647
  const FEE_WORDING = /creator's fee lifts .* past 2,147,483,647 credits.*Lower the fee/

  it.each([
    ["exactly 2,147,483,647 is stored", 1, true],
    ["exactly 2,147,483,648 is refused and nothing is written", 2, false],
  ])("a monetized REPUBLISH whose price with the fee is %s", async (_what, flatFee, stored) => {
    serve({ workflows: WORKFLOW, published_apps: { ...monetizedLive, monetization_flat_fee: flatFee, monetization_percent: 100 } })
    estimates.listing.mockResolvedValue({ preview: BOUNDARY_BASE, final: 0, previewPerMinute: 0, finalPerMinute: 0 })
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    if (stored) {
      expect(res.statusCode).toBeLessThan(300)
      expect(insertInto("published_apps")).toMatchObject({ base_estimated_credits: BOUNDARY_BASE, estimated_credits: AT_LIMIT })
    } else {
      expect(res.statusCode).toBe(400)
      expect(res.json().error).toMatchObject({ code: "validation_error", reason: "listing_price_too_large", maxCredits: AT_LIMIT, message: expect.stringMatching(FEE_WORDING) })
      expect(writes).toEqual([])
    }
  })

  it.each([
    ["exactly 2,147,483,647 is stored", 1, true],
    ["exactly 2,147,483,648 is refused and nothing is written", 2, false],
  ])("a fee change whose price with the fee is %s", async (_what, flatFee, stored) => {
    serve({
      published_apps: {
        id: APP_ID,
        creator_id: OWNER,
        base_estimated_credits: BOUNDARY_BASE,
        estimated_credits: BOUNDARY_BASE,
        monetization_enabled: false,
        monetization_flat_fee: 0,
        monetization_percent: 0,
        slug: "cut-app-abc123",
        workflow_id: WORKFLOW_ID,
      },
    })
    const res = await app.inject({ method: "PATCH", url: `/v1/apps/${APP_ID}`, headers: { "x-user-id": OWNER }, payload: { monetizationEnabled: true, monetizationFlatFee: flatFee, monetizationPercent: 100 } })
    if (stored) {
      expect(res.statusCode).toBeLessThan(300)
      const update = writes.find((w) => w.table === "published_apps" && w.op === "update")
      expect(update?.payload).toMatchObject({ estimated_credits: AT_LIMIT, monetization_flat_fee: 1, monetization_percent: 100 })
    } else {
      expect(res.statusCode).toBe(400)
      expect(res.json().error).toMatchObject({ code: "validation_error", reason: "listing_price_too_large", maxCredits: AT_LIMIT, message: expect.stringMatching(FEE_WORDING) })
      expect(writes).toEqual([])
    }
  })

  it("a flat fee past what its column holds is refused by the schema", async () => {
    serve({ published_apps: { id: APP_ID, creator_id: OWNER, base_estimated_credits: 10, estimated_credits: 10, monetization_enabled: true, monetization_flat_fee: 0, monetization_percent: 0, slug: "cut-app-abc123", workflow_id: WORKFLOW_ID } })
    const res = await app.inject({ method: "PATCH", url: `/v1/apps/${APP_ID}`, headers: { "x-user-id": OWNER }, payload: { monetizationFlatFee: 2_147_483_648 } })
    expect(res.statusCode).toBe(400)
    expect(writes).toEqual([])
  })
})

// A video node whose model's route cannot take its request — at the saved settings or for any choice the
// app's user can make (an exposed length that offers Auto on a routed model) — is never listed: a listed
// "up to" that leaves a choice out could be charged above it if that choice runs later (fail closed). The
// publish answers the run's own refusal and writes nothing.
// A freely typed model with more combinations than a listing prices exactly is refused before anything is
// priced or written (decided 2026-12-25): never an "up to" that could be below a run.
describe("a publish that offers more choices than can be priced", () => {
  const tooMany = () => new ListingTooManyChoicesError("all", 512)

  it.each([
    ["an app", "/v1/apps/publish", "published_apps"],
    ["a template", "/v1/templates/publish", "workflow_templates"],
  ])("%s answers 400 listing_too_many_choices and stores nothing", async (_what, url, table) => {
    serve({ workflows: WORKFLOW })
    estimates.listing.mockRejectedValue(tooMany())
    const res = await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({ code: "validation_error", reason: "listing_too_many_choices", counted: "all", maxCombinations: 512, message: tooMany().message })
    expect(res.json().error.message).toMatch(/too many choices to price.*more than 512 combinations in all.*Expose fewer settings.*fixed list/)
    expect(writes.find((w) => w.table === table && w.op === "insert")).toBeUndefined()
  })

  it("a REPUBLISH refused for it writes nothing: the live version is not retired", async () => {
    serve({
      workflows: WORKFLOW,
      published_apps: { id: APP_ID, version: 3, slug: "cut-app-abc123", is_listed: true, monetization_enabled: false, monetization_flat_fee: 0, monetization_percent: 0 },
    })
    estimates.listing.mockRejectedValue(tooMany())
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(400)
    expect(writes).toEqual([])
  })
})

describe("a publish whose graph holds a video node its route cannot take", () => {
  it.each([
    ["/v1/apps/publish", "published_apps", "size_or_length", 422],
    ["/v1/templates/publish", "workflow_templates", "size_or_length", 422],
    ["/v1/apps/publish", "published_apps", "unavailable", 503],
  ] as const)("%s answers the refusal's own status and reason (%s), and stores nothing", async (url, table, reason, status) => {
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../lib/video-route-refusal.js")
    serve({ workflows: WORKFLOW })
    estimates.listing.mockRejectedValue(new RouteCannotTakeRequestError("seedance-2-5:auto:720p", reason, "not-accepted:duration-out-of-range"))
    const res = await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(status)
    expect(res.json()).toEqual({
      error: { code: "route_cannot_take_request", reason, message: ROUTE_REFUSAL_MESSAGES[reason], identifier: "seedance-2-5:auto:720p" },
    })
    expect(writes.find((w) => w.table === table && w.op === "insert")).toBeUndefined()
  })
})

// An app whose exposed choice the route refuses (Auto length on a routed model) publishes: the listing leaves
// the choice out of its "up to" and the version stores it, for every run of it to refuse
// (lib/app-left-out-choice-refusal.ts). A choice left out is the app's alone: a component's or a template's
// publish asks for none, and a refusal of the saved settings still refuses (the block above).
describe("an app publish with a choice its route refuses", () => {
  const LEFT_OUT = {
    fields: [{ nodeId: "tail", field: "duration", values: [-1, 8], model: false }],
    choices: [{ values: [-1], reason: "size_or_length", identifier: "seedance-2-5:auto:720p" }],
  }

  it("stores the left-out choices with the version's settings, and lists the range without them", async () => {
    serve({ workflows: { ...WORKFLOW, settings: { presentationSettings: { inputItems: [] } } } })
    estimates.listing.mockResolvedValue({ preview: PREVIEW, final: FINAL, ceiling: { preview: PREVIEW + 10, final: FINAL }, leftOutChoices: LEFT_OUT })
    await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    const row = insertInto("published_apps")
    expect(row.snapshot_settings).toEqual({ presentationSettings: { inputItems: [] }, leftOutChoices: LEFT_OUT })
    expect(row.max_estimated_credits).toBe(PREVIEW + 10 + FINAL)
  })

  it("a set a remix carried over is dropped when the listing leaves nothing out", async () => {
    serve({ workflows: { ...WORKFLOW, settings: { presentationSettings: { inputItems: [] }, leftOutChoices: LEFT_OUT } } })
    estimates.listing.mockResolvedValue({ preview: PREVIEW, final: FINAL, leftOutChoices: null })
    await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(insertInto("published_apps").snapshot_settings).toEqual({ presentationSettings: { inputItems: [] } })
  })
})

// A UGC video the listing could not price (its estimate failed, for the saved settings or for a choice
// the app's user can make) is never listed as free: the publish is refused, naming the choice.
describe("a publish whose UGC video could not be priced", () => {
  const failed = () =>
    Object.assign(new Error("failed"), {
      name: "UgcListingUnpricedError",
      code: "ugc_listing_unpriced",
      choice: "a choice its users can make (Hebrew, 60 s)",
      message: "Couldn't price this workflow's UGC video for a choice its users can make (Hebrew, 60 s). Try publishing again.",
    })

  it.each([
    ["/v1/apps/publish", "published_apps"],
    ["/v1/templates/publish", "workflow_templates"],
  ])("%s answers 503 ugc_listing_unpriced naming the choice, and stores nothing", async (url, table) => {
    serve({ workflows: WORKFLOW })
    estimates.listing.mockRejectedValue(failed())
    const res = await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(503)
    // `reason` names it as the unpriced-model refusal names its own: a client keyed on it sees both.
    expect(res.json().error).toEqual({
      code: "ugc_listing_unpriced",
      reason: "ugc_listing_unpriced",
      choice: "a choice its users can make (Hebrew, 60 s)",
      message: "Couldn't price this workflow's UGC video for a choice its users can make (Hebrew, 60 s). Try publishing again.",
    })
    expect(writes.find((w) => w.table === table && w.op === "insert")).toBeUndefined()
  })

  it("a REPUBLISH refused for it writes nothing: the live version is not retired, the workflow not touched", async () => {
    serve({
      workflows: WORKFLOW,
      published_apps: { id: APP_ID, version: 3, slug: "cut-app-abc123", is_listed: true, monetization_enabled: false, monetization_flat_fee: 0, monetization_percent: 0 },
    })
    estimates.listing.mockRejectedValue(failed())
    const res = await app.inject({ method: "POST", url: "/v1/apps/publish", headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(res.statusCode).toBe(503)
    expect(writes.filter((w) => w.table === "published_apps")).toEqual([])
    expect(writes.filter((w) => w.table === "workflows")).toEqual([])
    expect(writes).toEqual([])
  })
})

// R47: the listing's own estimate flag is stored beside its price (migration 553).
describe("the listing's estimate flag stored at publish", () => {
  it.each([
    ["/v1/apps/publish", "published_apps"],
    ["/v1/templates/publish", "workflow_templates"],
  ])("%s stores estimated_credits_is_estimate from the listing (true for a metered LLM estimate, false otherwise)", async (url, table) => {
    serve({ workflows: WORKFLOW })
    estimates.listing.mockImplementation(async () => ({ preview: PREVIEW, final: FINAL, estimate: true }))
    await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(insertInto(table).estimated_credits_is_estimate).toBe(true)
    writes = []
    estimates.listing.mockImplementation(async () => ({ preview: PREVIEW, final: FINAL }))
    await app.inject({ method: "POST", url, headers: { "x-user-id": OWNER }, payload: { workflowId: WORKFLOW_ID, name: "Cut" } })
    expect(insertInto(table).estimated_credits_is_estimate).toBe(false)
  })
})

// R47: the readers serve the stored flag — the marketplace card and the template gallery show `≈N` —
// only while metered pricing is on; under the rollback the answer is as before.
describe("the listing's estimate flag served to the cards", () => {
  const APP_ROW = { id: APP_ID, slug: "cut-app", name: "Cut", estimated_credits: 280, estimated_credits_is_estimate: true }
  const TEMPLATE_ROW = { id: "t1", slug: "cut-template", name: "Cut", estimated_credits: 280, estimated_credits_is_estimate: true }

  it.each([
    ["/v1/apps/browse", { published_apps: APP_ROW }],
    ["/v1/templates/browse", { workflow_templates: TEMPLATE_ROW }],
  ] as const)("%s: estimatedCreditsIsEstimate while metered; absent under the rollback", async (url, rows) => {
    serve(rows)
    metered.on = true
    const onRes = await app.inject({ method: "GET", url })
    expect(onRes.statusCode, onRes.body).toBe(200)
    const on = onRes.json() as { data: Array<Record<string, unknown>> }
    expect(on.data[0]).toMatchObject({ estimatedCredits: 280, estimatedCreditsIsEstimate: true })
    metered.on = false
    try {
      const off = (await app.inject({ method: "GET", url })).json() as { data: Array<Record<string, unknown>> }
      expect(off.data[0]!.estimatedCredits).toBe(280)
      expect(off.data[0]).not.toHaveProperty("estimatedCreditsIsEstimate")
    } finally {
      metered.on = true
    }
  })

  it("/v1/apps/mine (the creator's own list): estimatedCreditsIsEstimate while metered; absent under the rollback", async () => {
    serve({ published_apps: APP_ROW })
    const mine = async () => {
      const res = await app.inject({ method: "GET", url: "/v1/apps/mine", headers: { "x-user-id": OWNER } })
      expect(res.statusCode, res.body).toBe(200)
      return (res.json() as Array<Record<string, unknown>>)[0]!
    }
    metered.on = true
    expect(await mine()).toMatchObject({ estimatedCredits: 280, estimatedCreditsIsEstimate: true })
    metered.on = false
    try {
      const off = await mine()
      expect(off.estimatedCredits).toBe(280)
      expect(off).not.toHaveProperty("estimatedCreditsIsEstimate")
    } finally {
      metered.on = true
    }
  })
})
