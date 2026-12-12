/**
 * The customer numbers as served where provider details are hidden
 * (ee/analytics/provider-details-view.ts): unchanged (the same object) when
 * the variable is unset, and the export's hidden columns held to the warehouse
 * map, so a new column that names a provider or a cost cannot reach a person's
 * export unseen. Where details are hidden, the nightly checks step serves no
 * count that may hold a check of what runs cost, and no status such a check
 * set; a run's model never says who served it; and the warehouse is given no
 * table, column or row the screens leave out.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))

const view = await import("../provider-details-view.js")
const { WAREHOUSE_TABLES } = await import("../warehouse/data-map.js")
const { dataMapProblems } = await import("../warehouse/guard.js")

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

afterEach(() => {
  vi.unstubAllEnvs()
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

/** A column that names who served a run, or says what it cost the platform or what is left after that cost. */
const REVEALING = /^(lane|provider|asked_provider)$|cost_usd$|^value_usd$|margin/

describe("the export's hidden columns", () => {
  it("cover every column of a person's table that names a provider or a cost", () => {
    for (const table of WAREHOUSE_TABLES) {
      if (table.personColumn === null && (table.through ?? []).length === 0) continue
      const revealing = table.fields.map((f) => f.name).filter((name) => REVEALING.test(name))
      const hidden = view.EXPORT_COLUMNS_HIDDEN[table.name] ?? []
      for (const name of revealing) expect(hidden, `${table.name}.${name}`).toContain(name)
    }
  })

  it("name only columns the map has (or the deleted runs kept beside it)", () => {
    for (const [table, columns] of Object.entries(view.EXPORT_COLUMNS_HIDDEN)) {
      if (table === "deleted_runs") continue
      const fields = WAREHOUSE_TABLES.find((t) => t.name === table)?.fields.map((f) => f.name)
      expect(fields, table).toBeDefined()
      for (const column of columns) expect(fields, `${table}.${column}`).toContain(column)
    }
  })
})

describe("the price id columns", () => {
  /** The source column a run's price id is kept in: `usage_logs.action`, which can name the lane that served it. */
  const PRICE_ID_SOURCE = { table: "usage_logs", column: "action" }

  it("are every column the map copies from a run's price id, and only those", () => {
    const copied = WAREHOUSE_TABLES.flatMap((table) =>
      table.source !== PRICE_ID_SOURCE.table ? [] : table.fields.filter((f) => !("derive" in f) && f.select === PRICE_ID_SOURCE.column).map((f) => `${table.name}.${f.name}`),
    )
    expect(copied.length).toBeGreaterThan(0)
    const listed = Object.entries(view.PRICE_ID_COLUMNS).flatMap(([table, columns]) => columns.map((column) => `${table}.${column}`))
    expect(listed.sort()).toEqual(copied.sort())
  })
})

/** A person's export: a run that names its provider and cost, and its charge priced on a lane. */
const EXPORTED = {
  personId: "p",
  madeAt: "t",
  tables: [
    { table: "jobs", description: "d", readFrom: "app" as const, truncated: false, rows: [{ id: "j1", provider: "kie", asked_provider: "kie", provider_cost_usd: "0.2", status: "completed" }] },
    { table: "usage", description: "d", readFrom: "app and warehouse" as const, truncated: false, rows: [{ id: "u1", job_id: "j1", price_id: "llm-chat:premium-direct", credits_held: 80 }, { id: "u2", job_id: "j2", price_id: "flux", credits_held: 10 }] },
    { table: "payments", description: "d", readFrom: "app" as const, truncated: false, rows: [{ id: "x1", price_id: "price_123", amount_usd: "10" }] },
  ],
}

describe("unset", () => {
  it("answers every input as it came", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const sources = { sources: [], totals: { customers: 0, payers: 0, net: 0, cost: 0, value: 0, spend: 0 } }
    const checks = [{ name: "model-cost" as const }]
    const runs = [{ steps: [{ step: "checks", problem: "model-cost: the kie invoice could not be read" }] }]
    const exported = { personId: "p", madeAt: "t", tables: [] }
    expect(view.sourcesAsServed(sources)).toBe(sources)
    expect(view.checksAsServed(checks)).toBe(checks)
    expect(view.runsAsServed(runs)).toBe(runs)
    expect(view.exportAsServed(exported)).toBe(exported)
    expect(view.exportAsServed(EXPORTED)).toBe(EXPORTED)
  })
})

describe("a person's export, hidden", () => {
  it("names no provider, no cost and no lane: a charge's price id reads as its model's rung; the rest as read", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const before = JSON.stringify(EXPORTED)
    const served = view.exportAsServed(EXPORTED)
    expect(served.tables.map((t) => t.rows)).toEqual([
      [{ id: "j1", status: "completed" }],
      [{ id: "u1", job_id: "j1", price_id: "llm-chat:premium", credits_held: 80 }, EXPORTED.tables[1]!.rows[1]],
      EXPORTED.tables[2]!.rows,
    ])
    // A table with nothing to leave out is the same table; a row with nothing to change the same row.
    expect(served.tables[2]).toBe(EXPORTED.tables[2])
    expect(served.tables[1]!.rows[1]).toBe(EXPORTED.tables[1]!.rows[1])
    expect(JSON.stringify(EXPORTED)).toBe(before)
  })
})

/** A night whose checks step counted checks of what runs cost among those that passed, were not yet decided and failed. */
const night = (detail: Record<string, string | number | null>) => [{
  id: "r",
  steps: [
    { step: "money", status: "ok", ms: 3, detail: { rows: 2, passed: 7 } },
    { step: "checks", status: "failed", ms: 5, problem: "revenue: the totals differ", detail },
    { step: "segments", status: "ok", ms: 4, detail: { sent: 3, failed: 1 } },
  ],
}]

describe("the checks step's counts", () => {
  it.each([undefined, "", "false", "0"])("HIDE_PROVIDER_DETAILS=%s: served exactly as the run kept them", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    const runs = night({ passed: 3, notYet: 1, failed: 2, which: "model-cost 2026-11, revenue 2026-11" })
    const before = JSON.stringify(runs)
    const served = view.runsAsServed(runs)
    expect(served).toBe(runs)
    expect(JSON.stringify(served)).toBe(before)
  })

  it("hidden: no count that may hold a check of what runs cost, and the failed ones counted again", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const runs = night({ passed: 3, notYet: 1, failed: 2, which: "model-cost 2026-11, revenue 2026-11" })
    const before = JSON.stringify(runs)
    const [run] = view.runsAsServed(runs)
    expect(run!.steps[1]).toStrictEqual({ step: "checks", status: "failed", ms: 5, problem: "revenue: the totals differ", detail: { failed: 1, which: "revenue 2026-11" } })
    // Other steps keep their own counts, whatever they are called.
    expect(run!.steps[0]).toStrictEqual(runs[0]!.steps[0])
    expect(run!.steps[2]).toStrictEqual(runs[0]!.steps[2])
    // What was read is left as it was.
    expect(JSON.stringify(runs)).toBe(before)
  })

  it("hidden: a night where nothing failed, or only a check of what runs cost, serves no count but the failed one", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const nothingFailed = view.runsAsServed(night({ passed: 5, notYet: 2, failed: 0, which: null }))
    expect(nothingFailed[0]!.steps[1]!.detail).toStrictEqual({ failed: 0, which: null })
    const onlyCost = view.runsAsServed(night({ passed: 4, notYet: 0, failed: 2, which: "model-cost 2026-10, cost-agrees 28 days" }))
    expect(onlyCost[0]!.steps[1]!.detail).toStrictEqual({ failed: 0, which: null })
  })

  it("hidden: a checks step with no counts stays without them", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const runs = [{ id: "r", steps: [{ step: "checks", status: "failed", ms: 5, problem: "there are no numbers to check" }] }]
    expect(view.runsAsServed(runs)[0]!.steps[0]).toStrictEqual({ step: "checks", status: "failed", ms: 5, problem: "there are no numbers to check" })
  })
})

/** A night as the run log keeps it: its status told by its steps (nightly.ts `statusOf`), its checks step failed only by checks of what runs cost. */
const costOnlyNight = (status: string, warehouse: "ok" | "failed" = "ok") => [{
  id: "r",
  status,
  steps: [
    { step: "money", status: "ok", ms: 3 },
    {
      step: "checks",
      status: "failed",
      ms: 5,
      problem: "model-cost: the kie lane could not be read; cost-agrees: by a cent",
      detail: { passed: 4, notYet: 0, failed: 2, which: "model-cost 2026-11, cost-agrees 28 days" },
    },
    { step: "warehouse", status: warehouse, ms: 7, ...(warehouse === "failed" ? { problem: "the table could not be written" } : {}) },
  ],
}]

describe("the status of a night and of its checks step", () => {
  it.each([undefined, "", "false", "0"])("HIDE_PROVIDER_DETAILS=%s: as the run kept them", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    const runs = costOnlyNight("partial")
    const before = JSON.stringify(runs)
    expect(view.runsAsServed(runs)).toBe(runs)
    expect(JSON.stringify(runs)).toBe(before)
  })

  it("hidden: a checks step that failed only by checks of what runs cost went well, and so did a night nothing else failed in", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const runs = costOnlyNight("partial")
    const before = JSON.stringify(runs)
    const [run] = view.runsAsServed(runs)
    expect(run!.status).toBe("ok")
    expect(run!.steps[1]).toStrictEqual({ step: "checks", status: "ok", ms: 5, detail: { failed: 0, which: null } })
    expect(run!.steps.map((s) => s.status)).toEqual(["ok", "ok", "ok"])
    expect(JSON.stringify(run)).not.toMatch(/kie|model-cost|cost-agrees/)
    // What was read is left as it was.
    expect(JSON.stringify(runs)).toBe(before)
  })

  it("hidden: a night another step failed in is told by what is served", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const [run] = view.runsAsServed(costOnlyNight("partial", "failed"))
    expect(run!.status).toBe("partial")
    expect(run!.steps.map((s) => s.status)).toEqual(["ok", "ok", "failed"])
  })

  it("hidden: a checks step that also failed for a check that is served stays failed", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const runs = [{ id: "r", status: "partial", steps: [{ step: "money", status: "ok", ms: 3 }, { step: "checks", status: "failed", ms: 5, problem: "model-cost: by a cent; revenue: the totals differ" }] }]
    const [run] = view.runsAsServed(runs)
    expect(run!.status).toBe("partial")
    expect(run!.steps[1]).toStrictEqual({ step: "checks", status: "failed", ms: 5, problem: "revenue: the totals differ" })
  })

  it("hidden: a night still going, or one that died and was closed as failed, keeps its own status", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(view.runsAsServed(costOnlyNight("running"))[0]!.status).toBe("running")
    expect(view.runsAsServed(costOnlyNight("failed"))[0]!.status).toBe("failed")
    // Its checks step is served as any other.
    expect(view.runsAsServed(costOnlyNight("failed"))[0]!.steps[1]!.status).toBe("ok")
  })
})

describe("a run's model", () => {
  const SERVED_AS_THEY_ARE = ["veo3", "kling-3.0", "gpt-image", "unknown", "other", "eleven_v3"]
  const WHO_SERVED = ["kie", "replicate", "fal", "direct-anthropic", "direct-gemini", "elevenlabs-direct", "alternate", "text-models", "KIE.ai", "runway-kie"]

  it.each([undefined, "", "false"])("HIDE_PROVIDER_DETAILS=%s: as it came", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    for (const model of [...SERVED_AS_THEY_ARE, ...WHO_SERVED]) expect(view.modelAsServed(model)).toBe(model)
  })

  it("hidden: one that says who served the run (a lane, a provider's name, an id named after one) reads as other; a model as it is", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    for (const model of WHO_SERVED) expect(view.modelAsServed(model), model).toBe("other")
    for (const model of SERVED_AS_THEY_ARE) expect(view.modelAsServed(model), model).toBe(model)
  })
})

describe("the warehouse copy", () => {
  const COST_CHECK_ROWS = [
    { check_id: "model-cost", period: "2026-11", ok: false, ours: 10, theirs: 11, checked_at: "t" },
    { check_id: "cost-agrees", period: "now", ok: true, ours: 3, theirs: 3, checked_at: "t" },
  ]
  const SERVED_CHECK_ROWS = [{ check_id: "revenue", period: "2026-11", ok: true, ours: 100, theirs: 100, checked_at: "t" }]

  /** A run's charges as copied: one priced on a lane (a premium model on its maker's own API), one not, one with no price id. */
  const USAGE_ROWS = [
    { id: "u1", user_id: "p", price_id: "llm-chat:premium-direct", credits_held: 80, credits_charged: 60, state: "committed" },
    { id: "u2", user_id: "p", price_id: "flux", credits_held: 10, credits_charged: 10, state: "committed" },
    { id: "u3", user_id: "p", price_id: null, credits_held: 1, credits_charged: 0, state: "refunded" },
  ]

  it.each([undefined, "", "false"])("HIDE_PROVIDER_DETAILS=%s: every table, column and row as the map has them", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    expect(view.warehouseTablesAsCopied(WAREHOUSE_TABLES)).toBe(WAREHOUSE_TABLES)
    const rows = [...COST_CHECK_ROWS, ...SERVED_CHECK_ROWS]
    expect(view.warehouseRowsAsCopied("checks", rows)).toBe(rows)
    expect(view.warehouseRowsAsCopied("usage", USAGE_ROWS)).toBe(USAGE_ROWS)
  })

  it("hidden: a run's price id names no lane, read as its model's rung; every other column and row as read", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const before = JSON.stringify(USAGE_ROWS)
    const copied = view.warehouseRowsAsCopied("usage", USAGE_ROWS)
    expect(copied).toEqual([{ ...USAGE_ROWS[0], price_id: "llm-chat:premium" }, USAGE_ROWS[1], USAGE_ROWS[2]])
    expect(Object.keys(copied[0]!)).toEqual(Object.keys(USAGE_ROWS[0]!))
    expect(copied[1]).toBe(USAGE_ROWS[1])
    expect(copied[2]).toBe(USAGE_ROWS[2])
    // What was read is left as it was.
    expect(JSON.stringify(USAGE_ROWS)).toBe(before)
  })

  it("hidden: no table of the providers' invoices or of the model days, and no column that names a provider or a cost", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const copied = view.warehouseTablesAsCopied(WAREHOUSE_TABLES)
    expect(copied.map((t) => t.name)).toEqual(WAREHOUSE_TABLES.map((t) => t.name).filter((name) => !["model_days", "provider_invoices"].includes(name)))
    for (const table of copied) {
      const revealing = table.fields.map((f) => f.name).filter((name) => REVEALING.test(name))
      expect(revealing, table.name).toEqual([])
    }
    // Every other column is copied as it was, and the map stays one the copy takes.
    const jobs = copied.find((t) => t.name === "jobs")!
    const mapJobs = WAREHOUSE_TABLES.find((t) => t.name === "jobs")!
    expect(jobs.fields).toEqual(mapJobs.fields.filter((f) => !["provider", "asked_provider", "provider_cost_usd"].includes(f.name)))
    expect(jobs.key).toEqual(mapJobs.key)
    expect(dataMapProblems(copied)).toEqual([])
    // The map itself is left as it was.
    expect(WAREHOUSE_TABLES.find((t) => t.name === "jobs")!.fields.map((f) => f.name)).toContain("provider_cost_usd")
  })

  it("hidden: the checks without those of what runs cost; every other table's rows as read", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(view.warehouseRowsAsCopied("checks", [...COST_CHECK_ROWS, ...SERVED_CHECK_ROWS])).toEqual(SERVED_CHECK_ROWS)
    const other = [{ check_id: "model-cost", period: "2026-11" }]
    expect(view.warehouseRowsAsCopied("ad_spend", other)).toBe(other)
  })
})
