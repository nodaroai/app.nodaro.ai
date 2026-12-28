// @test-reads-none reads back only the report file the backfill writes to a temp dir in this test
import { describe, it, expect, vi } from "vitest"

const db = vi.hoisted(() => ({ from: vi.fn() }))
const avail = vi.hoisted(() => ({ loaded: true, calls: 0 }))
vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: db.from } }))
vi.mock("@/lib/availability-override.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/availability-override.js")>()),
  loadAvailabilityOverridesForScript: async () => {
    avail.calls++
    return avail.loaded
  },
}))
// The private plugins the server loads at boot (the UGC estimate, the plugin-priced ids): one loads by default.
const plugins = vi.hoisted(() => ({ loaded: ["@nodaroai/cloud-plugins"] as string[], calls: 0 }))
vi.mock("@/lib/private-plugins/load.js", () => ({
  loadPrivatePlugins: async () => {
    plugins.calls++
    return { handlers: {}, loaded: plugins.loaded, engines: {}, prompts: {}, services: {}, recipes: {}, supports: {} }
  },
}))

// R49 rows: the estimate refuses a graph naming "unpriced-model" (the real estimator is unit-tested in
// workflow-estimate-metered.test.ts); every other row is priced at a fixed split.
const LEFT_OUT = vi.hoisted(() => ({
  fields: [{ nodeId: "gv", field: "duration", values: [-1, 5], model: false }],
  choices: [{ values: [-1], reason: "size_or_length", identifier: "m:auto" }],
}))
const est = vi.hoisted(() => ({ split: { preview: 40, final: 0, previewPerMinute: 0, finalPerMinute: 0 }, asked: [] as Array<Record<string, unknown>> }))
vi.mock("@/ee/billing/credits.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/billing/credits.js")>()),
  estimateWorkflowListingCredits: async (nodes: Array<{ data?: { llmModel?: unknown } }>, _edges: unknown, options?: { leaveOutRefusedChoices?: boolean }) => {
    est.asked.push({ ...options })
    // A choice the route refuses: an app's listing leaves it out and returns it; any other listing is refused.
    if (nodes.some((n) => (n.data as { routeRefusesChoice?: unknown } | undefined)?.routeRefusesChoice === true)) {
      if (!options?.leaveOutRefusedChoices) {
        throw Object.assign(new Error("refused"), { name: "RouteCannotTakeRequestError", code: "route_cannot_take_request", reason: "size_or_length", priceId: "m:auto" })
      }
      return { ...est.split, ceiling: est.split, leftOutChoices: LEFT_OUT }
    }
    if (nodes.some((n) => n.data?.llmModel === "unpriced-model")) {
      throw Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "unpriced-model" })
    }
    // A UGC video whose estimate failed for a choice: the listing refuses it (UgcListingUnpricedError).
    // …or failed before any estimate was asked (the video reading): the saved settings, no detail.
    if (nodes.some((n) => (n.data as { ugcReadingFails?: unknown } | undefined)?.ugcReadingFails === true)) {
      throw Object.assign(new Error("Couldn't price this workflow's UGC video at its saved settings. Try publishing again."), {
        name: "UgcListingUnpricedError", code: "ugc_listing_unpriced", choice: "its saved settings",
      })
    }
    if (nodes.some((n) => (n.data as { ugcFails?: unknown } | undefined)?.ugcFails === true)) {
      throw Object.assign(new Error("Couldn't price this workflow's UGC video for a choice its users can make (Hebrew, 60 s). Try publishing again."), {
        name: "UgcListingUnpricedError", code: "ugc_listing_unpriced", choice: "a choice its users can make (Hebrew, 60 s)",
      })
    }
    return est.split
  },
}))
vi.mock("@/lib/canvas-result-ids.js", () => ({ resolveCanvasResultIds: async (nodes: unknown) => nodes }))

import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ListingPriceTooLargeError } from "../../../lib/listing-price-limit.js"
import { appMaxColumns, parseRangeArgs, planAppRangeWrite, planRangeWrite, runRangeBackfill, templateMaxColumns } from "../backfill-listing-range.js"

/**
 * The "up to" backfill (migration 517): each published app / component version
 * and template gets the columns a republish would store, from its own
 * snapshot — written only where they differ (a second run writes nothing).
 */
const ceiling = { preview: 300, final: 30, previewPerMinute: 6, finalPerMinute: 1, previewPerItem: 9, finalPerItem: 2 }

describe("backfill-listing-range — pure parts", () => {
  it("an app's columns are its ceiling priced with its own fee", () => {
    const cols = appMaxColumns({ monetization_enabled: true, monetization_flat_fee: 5, monetization_percent: 20 }, ceiling)
    expect(cols.base_max_estimated_credits).toBe(300)
    expect(cols.max_estimated_credits).toBeGreaterThan(330)
    expect(cols.max_per_item_credits).toBeGreaterThan(9)
  })

  it("a template's are the ceiling's two parts, unmarked", () => {
    expect(templateMaxColumns(ceiling)).toEqual({ max_estimated_credits: 330, max_estimated_per_minute_credits: 7 })
  })

  it("writes only what differs", () => {
    const next = { max_estimated_credits: 330, max_estimated_per_minute_credits: 7 }
    expect(planRangeWrite({ max_estimated_credits: null, max_estimated_per_minute_credits: null }, next)).toEqual(next)
    expect(planRangeWrite({ ...next }, next)).toBeNull()
  })

  it("an app row also writes its left-out choices into its settings, only when the set differs", () => {
    const next = { max_estimated_credits: 330 }
    const stored = { max_estimated_credits: 330, snapshot_settings: { presentationSettings: {} } }
    expect(planAppRangeWrite(stored, next, null)).toBeNull()
    const write = planAppRangeWrite(stored, next, LEFT_OUT)
    expect(write).toEqual({ snapshot_settings: { presentationSettings: {}, leftOutChoices: LEFT_OUT } })
    expect(planAppRangeWrite({ ...stored, snapshot_settings: write!.snapshot_settings }, next, LEFT_OUT)).toBeNull()
  })

  it("is a dry run unless --apply", () => {
    expect(parseRangeArgs([]).apply).toBe(false)
    expect(parseRangeArgs(["--apply", "--include-templates"])).toMatchObject({ apply: true, includeTemplates: true })
  })
})

describe("backfill-listing-range — prices as a general user's run", () => {
  it("refuses when the deployment's availability cannot be read, before any listing is read: a cold cache reads a hidden Speaker Map as released", async () => {
    avail.loaded = false
    avail.calls = 0
    db.from.mockClear()
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(await runRangeBackfill({ apply: false, includeTemplates: false } as never)).toEqual({ ok: false, written: 0, rows: 0 })
    expect(avail.calls).toBe(1)
    expect(db.from).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(" ")).toContain("Admin → Availability")
    error.mockRestore()
    avail.loaded = true
  })

  it("refuses when no private plugin loads, before anything is read: the ids only a plugin prices would price as 0", async () => {
    plugins.loaded = []
    plugins.calls = 0
    avail.calls = 0
    db.from.mockClear()
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(await runRangeBackfill({ apply: true, includeTemplates: true } as never)).toEqual({ ok: false, written: 0, rows: 0 })
    expect(plugins.calls).toBe(1)
    expect(avail.calls).toBe(0)
    expect(db.from).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(" ")).toContain("no private plugin loaded")
    error.mockRestore()
    plugins.loaded = ["@nodaroai/cloud-plugins"]
  })
})

/** Each table's rows (one page), and every update written. */
function serveRows(tables: Record<string, Array<Record<string, unknown>>>): Array<{ table: string; payload: unknown }> {
  const updates: Array<{ table: string; payload: unknown }> = []
  db.from.mockImplementation((table: string) => {
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "order", "range", "is", "eq"]) chain[m] = () => chain
    chain.update = (payload: unknown) => {
      updates.push({ table, payload })
      return { eq: async () => ({ error: null }) }
    }
    chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null })
    return chain
  })
  return updates
}

describe("backfill-listing-range — a row with an unpriced metered LLM model (R49)", () => {
  it("is reported and skipped, never written; the rows after it are priced and written", async () => {
    const report = join(tmpdir(), `range-unpriced-${process.pid}.json`)
    const updates = serveRows({
      published_apps: [
        { id: "a1", slug: "unpriced-app", creator_id: "u", publish_type: "app", snapshot_nodes: [{ id: "c", type: "llm-chat", data: { llmModel: "unpriced-model" } }], snapshot_edges: [], snapshot_settings: {} },
        { id: "a2", slug: "priced-app", creator_id: "u", publish_type: "app", snapshot_nodes: [{ id: "g", type: "generate-image", data: {} }], snapshot_edges: [], snapshot_settings: {} },
      ],
      workflow_templates: [
        { id: "t1", slug: "unpriced-tpl", creator_id: "u", snapshot_nodes: [{ id: "c", type: "llm-chat", data: { llmModel: "unpriced-model" } }], snapshot_edges: [], snapshot_settings: {} },
      ],
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const result = await runRangeBackfill({ apply: true, includeTemplates: true, report })
    expect(result).toMatchObject({ ok: true, written: 1 })
    expect(updates.map((u) => u.table)).toEqual(["published_apps"])
    const rows = (JSON.parse(readFileSync(report, "utf8")) as { rows: Array<{ slug: string; skipped?: string; changed: boolean }> }).rows
    expect(rows.find((r) => r.slug === "unpriced-app")).toMatchObject({ skipped: "llm_model_unpriced: unpriced-model", changed: false })
    expect(rows.find((r) => r.slug === "unpriced-tpl")).toMatchObject({ skipped: "llm_model_unpriced: unpriced-model", changed: false })
    expect(rows.find((r) => r.slug === "priced-app")).toMatchObject({ changed: true })
    expect(rows.find((r) => r.slug === "priced-app")).not.toHaveProperty("skipped")
    expect(warn.mock.calls.flat().join(" ")).toContain("unpriced-app · app · SKIPPED (llm_model_unpriced: unpriced-model)")
    warn.mockRestore()
    log.mockRestore()
  })
})

describe("backfill-listing-range — a row whose UGC video could not be priced", () => {
  it("is reported and skipped, never written; the rows after it are priced and written", async () => {
    const report = join(tmpdir(), `range-ugc-unpriced-${process.pid}.json`)
    const updates = serveRows({
      published_apps: [
        { id: "a1", slug: "ugc-app", creator_id: "u", publish_type: "app", snapshot_nodes: [{ id: "s", type: "ugc-script", data: { ugcFails: true } }], snapshot_edges: [], snapshot_settings: {} },
        { id: "a0", slug: "ugc-reading-app", creator_id: "u", publish_type: "app", snapshot_nodes: [{ id: "s", type: "ugc-script", data: { ugcReadingFails: true } }], snapshot_edges: [], snapshot_settings: {} },
        { id: "a2", slug: "priced-app", creator_id: "u", publish_type: "app", snapshot_nodes: [{ id: "g", type: "generate-image", data: {} }], snapshot_edges: [], snapshot_settings: {} },
      ],
      workflow_templates: [],
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const result = await runRangeBackfill({ apply: true, includeTemplates: true, report })
    expect(result).toMatchObject({ ok: true, written: 1 })
    expect(updates.map((u) => u.table)).toEqual(["published_apps"])
    const rows = (JSON.parse(readFileSync(report, "utf8")) as { rows: Array<{ slug: string; skipped?: string; changed: boolean }> }).rows
    expect(rows.find((r) => r.slug === "ugc-app")).toMatchObject({ skipped: "ugc_listing_unpriced: a choice its users can make (Hebrew, 60 s)", changed: false })
    expect(rows.find((r) => r.slug === "ugc-reading-app")).toMatchObject({ skipped: "ugc_listing_unpriced: its saved settings", changed: false })
    expect(warn.mock.calls.flat().join(" ")).toContain("ugc-app · app · SKIPPED (ugc_listing_unpriced")
    warn.mockRestore()
    log.mockRestore()
  })
})

// The estimate fits; the row's own fee (500 % on top) lifts the "up to" past what a listed price can be
// stored at. The write would fail on the integer column: the row is skipped as a publish would refuse it.
describe("backfill-listing-range — a monetized row whose fee lifts the price past the limit", () => {
  const HALF_BILLION = 500_000_000
  const app = (id: string, slug: string, percent: number) => ({
    id, slug, creator_id: "u", publish_type: "app", snapshot_nodes: [{ id: "g", type: "generate-image", data: {} }], snapshot_edges: [], snapshot_settings: {},
    monetization_enabled: true, monetization_flat_fee: 0, monetization_percent: percent,
  })

  it("the columns themselves refuse it, with the listing's own error naming the fee", () => {
    const split = { preview: HALF_BILLION, final: 0 }
    expect(() => appMaxColumns({ monetization_enabled: true, monetization_flat_fee: 0, monetization_percent: 500 }, split)).toThrow(ListingPriceTooLargeError)
    expect(() => appMaxColumns({ monetization_enabled: true, monetization_flat_fee: 0, monetization_percent: 500 }, split)).toThrow(/creator's fee/)
    expect(appMaxColumns({ monetization_enabled: true, monetization_flat_fee: 0, monetization_percent: 300 }, split).max_estimated_credits).toBe(4 * HALF_BILLION)
  })

  it.each([
    ["--apply", true],
    ["a dry run", false],
  ])("%s: it is reported and skipped, never written; the row after it is still priced", async (_mode, apply) => {
    const report = join(tmpdir(), `range-fee-too-large-${apply ? "apply" : "dry"}-${process.pid}.json`)
    const before = est.split
    est.split = { preview: HALF_BILLION, final: 0, previewPerMinute: 0, finalPerMinute: 0 }
    // 500 %: 500,000,000 + 2,500,000,000 = 3,000,000,000 (past the limit). 300 %: 2,000,000,000 (fits).
    const updates = serveRows({ published_apps: [app("a1", "fee-too-large", 500), app("a2", "fee-fits", 300)] })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    try {
      const result = await runRangeBackfill({ apply, includeTemplates: false, report })
      expect(result).toMatchObject({ ok: true, written: apply ? 1 : 0, rows: 2 })
      expect(updates).toEqual(apply ? [{ table: "published_apps", payload: expect.objectContaining({ max_estimated_credits: 4 * HALF_BILLION }) }] : [])
      const rows = (JSON.parse(readFileSync(report, "utf8")) as { rows: Array<{ slug: string; skipped?: string; changed: boolean; after: unknown }> }).rows
      expect(rows.find((r) => r.slug === "fee-too-large")).toMatchObject({ skipped: "listing_price_too_large: more than 2147483647 credits", changed: false, after: null })
      expect(rows.find((r) => r.slug === "fee-fits")).toMatchObject({ changed: true })
      expect(rows.find((r) => r.slug === "fee-fits")).not.toHaveProperty("skipped")
      expect(warn.mock.calls.flat().join(" ")).toContain("fee-too-large · app · SKIPPED (listing_price_too_large: more than 2147483647 credits) — left as stored")
    } finally {
      est.split = before
      warn.mockRestore()
      log.mockRestore()
    }
  })
})

describe("backfill-listing-range — a choice the route refuses", () => {
  it("an app stores it as left out, as its publish would; a component is still skipped", async () => {
    const report = join(tmpdir(), `range-left-out-${process.pid}.json`)
    const refusing = [{ id: "gv", type: "generate-video", data: { routeRefusesChoice: true } }]
    const updates = serveRows({
      published_apps: [
        { id: "a1", slug: "auto-app", creator_id: "u", publish_type: "app", snapshot_nodes: refusing, snapshot_edges: [], snapshot_settings: { presentationSettings: {} } },
        { id: "c1", slug: "auto-component", creator_id: "u", publish_type: "component", snapshot_nodes: refusing, snapshot_edges: [], snapshot_settings: {} },
      ],
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    const result = await runRangeBackfill({ apply: true, includeTemplates: false, report })
    expect(result).toMatchObject({ ok: true, written: 1 })
    expect(updates).toHaveLength(1)
    expect(updates[0]!.payload).toMatchObject({ snapshot_settings: { presentationSettings: {}, leftOutChoices: LEFT_OUT } })
    const rows = (JSON.parse(readFileSync(report, "utf8")) as { rows: Array<{ slug: string; skipped?: string; leftOutChoices?: number }> }).rows
    expect(rows.find((r) => r.slug === "auto-app")).toMatchObject({ leftOutChoices: 1 })
    expect(rows.find((r) => r.slug === "auto-component")).toMatchObject({ skipped: "route_cannot_take_request: size_or_length (m:auto)" })
    warn.mockRestore()
    log.mockRestore()
  })
})

describe("backfill-listing-range — a component's picture and text inputs", () => {
  it("are read with the row and named to the listing, as its publish names them; an app has none", async () => {
    serveRows({
      published_apps: [
        {
          id: "c1", slug: "animate", creator_id: "u", publish_type: "component", snapshot_nodes: [{ id: "in", type: "sub-workflow-input", data: {} }], snapshot_edges: [], snapshot_settings: {},
          component_metadata: { inputs: [{ id: "in::a", name: "Picture", type: "image", required: true, fieldKey: "url" }, { id: "in::b", name: "Words", type: "text", required: true, fieldKey: "text" }], outputs: [], exposedSettings: [] },
        },
        { id: "a1", slug: "app", creator_id: "u", publish_type: "app", component_metadata: null, snapshot_nodes: [{ id: "g", type: "generate-image", data: {} }], snapshot_edges: [], snapshot_settings: {} },
      ],
    })
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    est.asked.length = 0
    expect(await runRangeBackfill({ apply: false, includeTemplates: false, report: join(tmpdir(), `range-pictures-${process.pid}.json`) })).toMatchObject({ ok: true })
    expect(est.asked.map((o) => [o.publishType, o.pictureInputNodeIds, o.textInputNodeIds])).toEqual([["component", new Set(["in"]), new Set(["in"])], ["app", undefined, undefined]])
    log.mockRestore()
  })
})
