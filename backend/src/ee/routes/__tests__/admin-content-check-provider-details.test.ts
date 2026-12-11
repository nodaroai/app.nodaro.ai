/**
 * Admin -> Content Check where the deployment hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts).
 *
 * What must hold, hidden:
 *  - no answer names a supplier: not by id, label or switch (the settings, the
 *    checks, a job's checks), and none says what the checks cost upstream;
 *  - a stuck charge never says it waits on the alternate route;
 *  - the list takes no supplier filter (the key is dropped like any key the
 *    list does not have), and a save naming a supplier is refused as a key the
 *    settings do not have, while a save without one keeps the stored switches;
 *  - a refusal the database words names no provider.
 * And with the variable unset, the same fixtures answer exactly as before.
 */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ADMIN = "00000000-0000-4000-8000-000000000002"
const USER = "00000000-0000-4000-8000-000000000001"
const CHECK = "00000000-0000-4000-8000-0000000000c1"
const CHECK_2 = "00000000-0000-4000-8000-0000000000c2"
const JOB = "00000000-0000-4000-8000-0000000000a1"
const FROM = "2026-12-01T00:00:00.000Z"
const TO = "2026-12-08T00:00:00.000Z"
const STORED_AT = "2026-12-07T09:00:00.000Z"
const WRITTEN_AT = "2026-12-08T10:00:00.000Z"

const h = vi.hoisted(() => ({
  row: null as { value: unknown; updated_at: string } | null,
  audits: [] as Record<string, unknown>[],
  saves: 0,
  rpc: vi.fn(),
  stuck: [] as unknown[],
}))

vi.mock("@/lib/config.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), hasCredits: () => true }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: (...args: unknown[]) => h.rpc(...args),
    from: (table: string) => {
      if (table === "content_check_sent_texts") {
        const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: async () => ({ data: [], error: null }) }
        return chain
      }
      if (table === "admin_actions") {
        return { insert: async (row: Record<string, unknown>) => (h.audits.push(row), { error: null }) }
      }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      const chain = {
        upsert: async () => ({ error: null }),
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: h.row, error: null }),
      }
      return chain
    },
  },
}))
vi.mock("@/lib/video-route-policy-store.js", () => ({
  updateSettingsRowAt: async (_key: string, change: (raw: unknown, updatedAt: string | null) => unknown) => {
    const value = change(h.row?.value ?? null, h.row?.updated_at ?? null)
    if (value === undefined) return undefined
    h.row = { value, updated_at: WRITTEN_AT }
    h.saves++
    return { value, updatedAt: WRITTEN_AT }
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => {} }))
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({ isPlatformOperator: async () => true, requirePlatformOperator: async () => {} }))
vi.mock("@/ee/lib/content-check-stuck-charges.js", () => ({
  listStuckCharges: vi.fn(async () => h.stuck),
  readStuckCharge: vi.fn(async () => null),
  recordStuckChargeAction: vi.fn(async () => {}),
  recordStuckChargeOutcome: vi.fn(async () => {}),
}))

import { adoptPluginSupplierLabels, clearContentChecker, registerContentChecker, type ContentChecker } from "@/lib/content-check.js"
import { parseContentCheckSettings } from "@/lib/content-check-settings.js"
import { adminContentCheckRoutes } from "../admin-content-check.js"
import { _resetKieSupplierProbeForTests, contentCheckSettingsViewOf } from "../../lib/content-check-admin.js"
import { databaseUpdatePendingServed } from "../../lib/content-check-served.js"

const PRIOR = process.env.HIDE_PROVIDER_DETAILS
const hide = (): void => {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

const FIELDS = [{ key: "alpha", label: "Alpha", kind: "number", min: 1, max: 10, integer: true, default: 4 }] as const
const SAVED = { request: "record", result: "off", suppliers: { alternateRoute: true, fal: false, replicate: true, kie: "off" }, checker: { alpha: 7 } }
const LABEL = "Example Supplier"

function installChecker(suppliers: ContentChecker["suppliers"] = ["alternate-route", "fal", "replicate"]): void {
  registerContentChecker({
    id: "test-checker",
    settingFields: FIELDS as unknown as ContentChecker["settingFields"],
    onFailure: "continue",
    maxWaitMs: 20_000,
    suppliers,
    check: async () => ({ outcome: "pass" }),
  })
}

/** Every way the fixtures name a supplier, as it would appear in a JSON answer. */
const SUPPLIER_MARKS = [LABEL, '"alternate-route"', '"fal"', '"replicate"', '"kie"', "alternateRoute", "providerCredits", "routed_pending"]

let app: FastifyInstance

beforeEach(async () => {
  delete process.env.HIDE_PROVIDER_DETAILS
  vi.stubEnv("RUNTIME_ENV", "staging")
  h.row = null
  h.audits = []
  h.saves = 0
  h.stuck = []
  h.rpc.mockReset()
  h.rpc.mockResolvedValue({ data: null, error: null })
  _resetKieSupplierProbeForTests()
  clearContentChecker()
  app = Fastify()
  app.decorateRequest("userId", null as unknown as string)
  app.addHook("onRequest", async (req) => {
    req.userId = ADMIN
  })
  await app.register(adminContentCheckRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  clearContentChecker()
  vi.unstubAllEnvs()
  if (PRIOR === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = PRIOR
})

const getSettings = () => app.inject({ method: "GET", url: "/v1/admin/content-check/settings" })
const putSettings = (settings: unknown, expectedUpdatedAt: string | null) =>
  app.inject({ method: "PUT", url: "/v1/admin/content-check/settings", payload: { settings, expectedUpdatedAt } })
const get = (path: string, query: Record<string, string | number | boolean> = {}) =>
  app.inject({ method: "GET", url: `/v1/admin/content-check/${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString()}` })
const callOf = (fn: string) => h.rpc.mock.calls.find((c) => c[0] === fn)?.[1] as Record<string, unknown> | undefined

function expectNoSupplier(body: string): void {
  for (const mark of SUPPLIER_MARKS) expect(body, mark).not.toContain(mark)
}

/** The settings view as served before this setting existed: the module's own view, over the wire. */
function todaysView(): unknown {
  return JSON.parse(JSON.stringify(contentCheckSettingsViewOf(parseContentCheckSettings(SAVED), STORED_AT, true)))
}

describe("GET /v1/admin/content-check/settings", () => {
  beforeEach(() => {
    installChecker()
    adoptPluginSupplierLabels({ fal: LABEL })
    h.row = { value: SAVED, updated_at: STORED_AT }
  })

  it("unset: the view as today, every supplier key in its place", async () => {
    const res = await getSettings()
    expect(res.statusCode).toBe(200)
    const { data } = res.json()
    expect(data).toEqual(todaysView())
    expect(Object.keys(data)).toEqual(["settings", "updatedAt", "environment", "checker", "checkerSettings", "modes", "suppliers", "notJudged", "resultSuppliers", "supplierLabels", "canSave"])
    expect(data.supplierLabels).toEqual({ fal: LABEL })
    expect(data.checker.suppliers).toEqual(["alternate-route", "fal", "replicate"])
  })

  it("hidden: no supplier by id, label or switch; everything else as it was, in its order", async () => {
    hide()
    const res = await getSettings()
    expect(res.statusCode).toBe(200)
    expectNoSupplier(res.body)
    const { data } = res.json()
    expect(Object.keys(data)).toEqual(["settings", "updatedAt", "environment", "checker", "checkerSettings", "modes", "canSave"])
    expect(Object.keys(data.settings)).toEqual(["request", "result", "checker"])
    expect(Object.keys(data.checker)).toEqual(["id", "settingFields", "onFailure", "maxWaitMs"])
    const today = todaysView() as { checker: { settingFields: unknown }; modes: unknown }
    expect(data).toEqual({
      settings: { request: "record", result: "off", checker: { alpha: 7 } },
      updatedAt: STORED_AT,
      environment: "staging",
      checker: { id: "test-checker", settingFields: today.checker.settingFields, onFailure: "continue", maxWaitMs: 20_000 },
      checkerSettings: { alpha: 7 },
      modes: today.modes,
      canSave: true,
    })
  })

  it("hidden, with no checker installed: no checker, and still no supplier", async () => {
    clearContentChecker()
    hide()
    const res = await getSettings()
    expect(res.json().data.checker).toBeNull()
    expectNoSupplier(res.body)
  })
})

describe("PUT /v1/admin/content-check/settings", () => {
  const { suppliers: _suppliers, ...withoutSuppliers } = SAVED

  beforeEach(() => {
    installChecker()
    h.row = { value: { ...SAVED, request: "off" }, updated_at: STORED_AT }
  })

  it("hidden: a save naming a supplier is refused as a key the settings do not have, and nothing is written", async () => {
    hide()
    const res = await putSettings(SAVED, STORED_AT)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(h.audits).toEqual([])
    expect(h.saves).toBe(0)
    expect(h.row?.value).toEqual({ ...SAVED, request: "off" })
  })

  it("hidden: a save without suppliers keeps every stored switch, and answers with none", async () => {
    hide()
    const res = await putSettings(withoutSuppliers, STORED_AT)
    expect(res.statusCode).toBe(200)
    expect(h.saves).toBe(1)
    expect(h.row?.value).toEqual(SAVED)
    expectNoSupplier(res.body)
    expect(res.json().data.settings).toEqual({ request: "record", result: "off", checker: { alpha: 7 } })
    expect(res.json().data.updatedAt).toBe(WRITTEN_AT)
  })

  it("unset: a save must name the suppliers, as today, and its answer names them", async () => {
    expect((await putSettings(withoutSuppliers, STORED_AT)).statusCode).toBe(400)
    expect(h.saves).toBe(0)
    const res = await putSettings(SAVED, STORED_AT)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual(JSON.parse(JSON.stringify(contentCheckSettingsViewOf(parseContentCheckSettings(SAVED), WRITTEN_AT, true))))
  })

  // Migration 943: the database records the default provider's checks only once it takes that supplier.
  describe("the default provider's mode on, before the database takes it", () => {
    const STORED_ON = { ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }
    const DATABASE_UPDATE_PENDING = { code: "database_update_pending", message: "The database does not take this supplier yet: apply the pending database update first." }
    const refusesTheSupplier = () =>
      h.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
        fn === "admin_content_check_list" && args.p_supplier === "kie"
          ? { data: null, error: { code: "22023", message: "admin_content_check_list: unknown supplier kie" } }
          : { data: null, error: null })
    const probes = () => h.rpc.mock.calls.filter((c) => c[0] === "admin_content_check_list").length

    beforeEach(() => {
      h.row = { value: STORED_ON, updated_at: STORED_AT }
      refusesTheSupplier()
    })

    it("hidden: a save of the checker's own settings alone saves, asks the database nothing, and names no supplier", async () => {
      hide()
      const { suppliers: _suppliers, ...asked } = { ...STORED_ON, checker: { alpha: 9 } }
      const res = await putSettings(asked, STORED_AT)
      expect(res.statusCode).toBe(200)
      expect(h.saves).toBe(1)
      expect(h.row?.value).toEqual({ ...STORED_ON, checker: { alpha: 9 } })
      expect(probes()).toBe(0)
      expectNoSupplier(res.body)
    })

    it("unset: as before, a save with the mode on is refused until the database takes it, whether or not it changes the mode", async () => {
      installChecker(["alternate-route", "fal", "replicate", "kie"])
      const kept = await putSettings({ ...STORED_ON, checker: { alpha: 9 } }, STORED_AT)
      expect(kept.statusCode).toBe(409)
      expect(kept.json().error).toEqual(DATABASE_UPDATE_PENDING)
      const changed = await putSettings({ ...STORED_ON, suppliers: { ...STORED_ON.suppliers, kie: "enforce" } }, STORED_AT)
      expect(changed.statusCode).toBe(409)
      expect(changed.json().error).toEqual(DATABASE_UPDATE_PENDING)
      expect(h.saves).toBe(0)
    })
  })
})

describe("databaseUpdatePendingServed", () => {
  const REFUSAL = { code: "database_update_pending", message: "The database does not take this supplier yet: apply the pending database update first." } as const

  it("unset: the refusal as it was, the same object", () => {
    expect(databaseUpdatePendingServed(REFUSAL)).toBe(REFUSAL)
  })

  it("hidden: the same code, in words that name no supplier", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const served = databaseUpdatePendingServed(REFUSAL)
    expect(served.code).toBe("database_update_pending")
    expect(served.message).not.toMatch(/supplier|provider/i)
    expect(served.message).toMatch(/database update/)
  })
})

describe("the reports", () => {
  const SUMMARY = {
    total: 3,
    counts: [{ hook: "request", decision: "pass", count: 2 }, { hook: "result", decision: "blocked", count: 1 }],
    median_latency_ms: { request: 400, result: null },
    provider_credits: "1.5",
    reviewed_correct: 1,
    reviewed_wrong: 0,
    severe: 0,
    skipped_with_error: 0,
  }
  const LIST_ROW = {
    id: CHECK, created_at: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "fal", model: "model-a", job_type: "video",
    job_id: JOB, user_id: USER, email: "person@example.test", mode: "record", decision: "would_block", severe: false,
  }
  const JOB_ROWS = [
    { id: CHECK, created_at: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "replicate", decision: "pass", severe: false, signals: { score: 0.4 } },
    { id: CHECK_2, created_at: "2026-12-02T10:01:00+00:00", hook: "result", supplier: "alternate-route", decision: "skipped", check_error: "malformed" },
  ]

  it("summary: unset, what the checks cost upstream is there; hidden, it is not, and the rest is the same", async () => {
    h.rpc.mockResolvedValue({ data: SUMMARY, error: null })
    const shown = (await get("summary", { from: FROM, to: TO })).json().data
    expect(shown.providerCredits).toBe(1.5)
    expect(Object.keys(shown)).toEqual(["total", "byDecision", "byHook", "skipped", "skippedShare", "skippedWithError", "providerCredits", "reviewed", "severe"])
    hide()
    const res = await get("summary", { from: FROM, to: TO })
    expectNoSupplier(res.body)
    const { providerCredits: _credits, ...rest } = shown
    expect(res.json().data).toEqual(rest)
    expect(Object.keys(res.json().data)).toEqual(["total", "byDecision", "byHook", "skipped", "skippedShare", "skippedWithError", "reviewed", "severe"])
  })

  it("checks: unset, each row names its supplier and the filter applies; a supplier it does not know is a 400", async () => {
    h.rpc.mockResolvedValue({ data: { total: 1, rows: [LIST_ROW] }, error: null })
    const res = await get("checks", { from: FROM, to: TO, supplier: "fal" })
    expect(callOf("admin_content_check_list")?.p_supplier).toBe("fal")
    expect(res.json().data.rows[0].supplier).toBe("fal")
    expect(Object.keys(res.json().data.rows[0])).toContain("supplier")
    expect((await get("checks", { from: FROM, to: TO, supplier: "elsewhere" })).statusCode).toBe(400)
  })

  it("checks: hidden, no row names its supplier, and a supplier filter is dropped like any key the list does not have", async () => {
    h.rpc.mockResolvedValue({ data: { total: 1, rows: [LIST_ROW] }, error: null })
    const shown = (await get("checks", { from: FROM, to: TO })).json().data
    hide()
    h.rpc.mockClear()
    const res = await get("checks", { from: FROM, to: TO, supplier: "fal" })
    expect(res.statusCode).toBe(200)
    expect(callOf("admin_content_check_list")?.p_supplier).toBeNull()
    expectNoSupplier(res.body)
    const { supplier: _supplier, ...row } = shown.rows[0]
    expect(res.json().data).toEqual({ total: 1, rows: [row] })
    // Not a 400 either: the answer says nothing of which suppliers there are.
    expect((await get("checks", { from: FROM, to: TO, supplier: "elsewhere" })).statusCode).toBe(200)
  })

  it("a job's checks: unset, each names its supplier; hidden, none does, the rest the same", async () => {
    h.rpc.mockResolvedValue({ data: JOB_ROWS, error: null })
    const shown = (await get(`jobs/${JOB}`)).json().data
    expect(shown.rows.map((r: { supplier: string }) => r.supplier)).toEqual(["replicate", "alternate-route"])
    hide()
    const res = await get(`jobs/${JOB}`)
    expectNoSupplier(res.body)
    expect(res.json().data).toEqual({ rows: shown.rows.map(({ supplier: _s, ...row }: Record<string, unknown>) => row), sentTexts: [] })
  })

  it("stuck charges: unset, the reason as recorded; hidden, a wait on the alternate route reads as a settle not landed yet", async () => {
    const base = { jobId: JOB, blockedAt: "2026-12-10T08:00:00.000Z", ageMinutes: 125, holdCredits: 40, attempts: 3, nextRetryAt: "2026-12-10T10:35:00.000Z" }
    h.stuck = [{ ...base, checkId: CHECK, lastReason: "routed_pending" }, { ...base, checkId: CHECK_2, lastReason: "read_failed" }]
    const shown = await get("stuck-charges")
    expect(shown.json()).toEqual({ data: { rows: h.stuck, canAct: true } })
    hide()
    const res = await get("stuck-charges")
    expectNoSupplier(res.body)
    expect(res.json()).toEqual({
      data: { rows: [{ ...base, checkId: CHECK, lastReason: "settle_not_landed" }, { ...base, checkId: CHECK_2, lastReason: "read_failed" }], canAct: true },
    })
  })

  it("an argument the database refuses: in its own words unset, without a provider's name hidden", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "admin_content_check_list: p_supplier must be one of fal, replicate" } })
    expect((await get("checks", { from: FROM, to: TO })).json().error).toEqual({ code: "validation_error", message: "p_supplier must be one of fal, replicate" })
    hide()
    const res = await get("checks", { from: FROM, to: TO })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).not.toMatch(/\bfal\b|replicate/i)
  })
})
