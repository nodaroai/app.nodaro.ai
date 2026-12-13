// @test-watches backend/src/app.ts supabase/migrations/*.sql
/**
 * `/v1/admin/content-check/*` — Admin → Content Check.
 *
 * What must hold:
 *  - every read is admin-only; the settings save takes the platform operator gate;
 *  - the settings view names the installed checker and draws its settings from
 *    what it declares (none here: the page has nothing to draw without one);
 *  - a save is refused without a checker unless it turns both hooks off, with a
 *    checker setting it does not declare or a value its field does not take,
 *    and over a newer save (409); a save answers with what it wrote;
 *  - the audit row is written before the change, and a save that did not
 *    happen leaves a `_failed` row beside it;
 *  - every report is this environment's, range-capped, and answers 503 (never
 *    a 500) while the database lacks its function, 400 for an argument it refuses;
 *  - the arguments sent are the functions' own parameters, and the functions
 *    are the service role's alone.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ADMIN = "00000000-0000-4000-8000-000000000002"
const USER = "00000000-0000-4000-8000-000000000001"
const CHECK = "00000000-0000-4000-8000-0000000000c1"
const CHECK_2 = "00000000-0000-4000-8000-0000000000c2"
const JOB = "00000000-0000-4000-8000-0000000000a1"
const FROM = "2026-12-01T00:00:00.000Z"
const TO = "2026-12-08T00:00:00.000Z"

const h = vi.hoisted(() => ({
  admin: true,
  operator: true,
  row: null as { value: unknown; updated_at: string } | null,
  /** Set: the row's updated_at moves to this between the page's read and the compare-and-set. */
  raceTo: null as string | null,
  saveError: null as string | null,
  auditError: null as string | null,
  /** The database's mark that a hook was saved in a mode that sends answered texts: its writes, and an error. */
  marks: [] as Record<string, unknown>[],
  markError: null as string | null,
  /** Set: a read of the row fails once the row has been saved. */
  readFailsAfterSave: false,
  audits: [] as Record<string, unknown>[],
  order: [] as string[],
  invalidated: 0,
  rpc: vi.fn(),
  /** The texts rewritten requests sent (`content_check_sent_texts`): its rows, an error, and the filters each read used. */
  sentRows: [] as unknown[],
  sentError: null as { code?: string; message: string } | null,
  sentReads: [] as Array<Array<[string, string]>>,
  /** The deciding items read by check id (`content_checks`): its rows, the error of each read in turn, and what each read asked. */
  itemRows: [] as unknown[],
  itemErrors: [] as Array<{ code?: string; message: string } | null>,
  itemReads: [] as Array<{ columns: string; ids: string[]; env: string }>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: (...args: unknown[]) => h.rpc(...args),
    from: (table: string) => {
      if (table === "content_check_sent_texts") {
        const filters: Array<[string, string]> = []
        const chain = {
          select: () => chain,
          eq: (column: string, value: string) => (filters.push([column, value]), chain),
          order: () => chain,
          limit: async () => {
            h.sentReads.push(filters)
            return h.sentError ? { data: null, error: h.sentError } : { data: h.sentRows, error: null }
          },
        }
        return chain
      }
      if (table === "content_checks") {
        return {
          select: (columns: string) => ({
            in: (_column: string, ids: string[]) => ({
              eq: async (_env: string, env: string) => {
                h.itemReads.push({ columns, ids, env })
                const error = h.itemErrors.shift() ?? null
                return error ? { data: null, error } : { data: h.itemRows, error: null }
              },
            }),
          }),
        }
      }
      if (table === "admin_actions") {
        return {
          insert: async (row: Record<string, unknown>) => {
            if (h.auditError) return { error: { message: h.auditError } }
            h.audits.push(row)
            h.order.push(`audit:${String(row.action)}`)
            return { error: null }
          },
        }
      }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      const chain = {
        upsert: async (row: Record<string, unknown>, opts: Record<string, unknown>) => {
          if (h.markError) return { error: { message: h.markError } }
          h.marks.push({ row, opts })
          h.order.push("mark")
          return { error: null }
        },
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => (h.readFailsAfterSave && h.order.includes("save") ? { data: null, error: { message: "read failed" } } : { data: h.row, error: null }),
      }
      return chain
    },
  },
}))

const WRITTEN_AT = "2026-12-08T10:00:00.000Z"

vi.mock("@/lib/video-route-policy-store.js", () => ({
  updateSettingsRowAt: async (_key: string, change: (raw: unknown, updatedAt: string | null) => unknown) => {
    if (h.raceTo !== null && h.row) h.row = { ...h.row, updated_at: h.raceTo }
    const value = change(h.row?.value ?? null, h.row?.updated_at ?? null)
    if (value === undefined) return undefined
    if (h.saveError) throw new Error(h.saveError)
    h.row = { value, updated_at: "2026-12-08T10:00:00+00:00" }
    h.order.push("save")
    return { value, updatedAt: WRITTEN_AT }
  },
}))

vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => void h.invalidated++ }))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (code: number) => { send: (body: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))

vi.mock("@/ee/middleware/require-platform-operator.js", () => ({
  isPlatformOperator: async () => h.operator,
  requirePlatformOperator: async (_req: unknown, reply: { status: (code: number) => { send: (body: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
    if (!h.operator) return reply.status(403).send({ error: { code: "operator_required", message: "operator" } })
  },
}))

import { adoptPluginSupplierLabels, clearContentChecker, registerContentChecker, type ContentChecker } from "@/lib/content-check.js"
import { adminContentCheckRoutes } from "../admin-content-check.js"
import { CONTENT_CHECK_AUDIT_TARGET, KIE_SUPPLIER_PROBE_ARGS, KIE_SUPPLIER_PROBE_NEGATIVE_MS, _resetKieSupplierProbeForTests } from "../../lib/content-check-admin.js"

const FIELDS = [
  { key: "alpha", label: "Alpha", help: "A number the checker reads.", kind: "number", min: 1, max: 10, integer: true, default: 4 },
  { key: "beta", label: "Beta", kind: "select", options: [{ value: "one", label: "One" }, { value: "two", label: "Two" }], default: "one" },
  { key: "gamma", label: "Gamma", kind: "boolean", default: false },
] as const

function installChecker(over: Partial<Pick<ContentChecker, "onFailure" | "maxWaitMs" | "suppliers">> = {}): void {
  registerContentChecker({
    id: "test-checker",
    settingFields: FIELDS as unknown as ContentChecker["settingFields"],
    onFailure: "continue",
    maxWaitMs: 20_000,
    // Every supplier, the default provider included (a test of one that lists fewer says so).
    suppliers: ["alternate-route", "fal", "replicate", "kie"],
    check: async () => ({ outcome: "pass" }),
    ...over,
  })
}

const SAVED = { request: "record", result: "off", suppliers: { alternateRoute: true, fal: false, replicate: true, kie: "off" }, checker: { alpha: 7 } }

let app: FastifyInstance

beforeEach(async () => {
  vi.stubEnv("RUNTIME_ENV", "staging")
  h.admin = true
  h.operator = true
  h.row = null
  h.raceTo = null
  h.saveError = null
  h.auditError = null
  h.marks.length = 0
  h.markError = null
  h.readFailsAfterSave = false
  h.audits.length = 0
  h.order.length = 0
  h.invalidated = 0
  h.rpc.mockReset()
  h.rpc.mockResolvedValue({ data: null, error: null })
  h.sentRows = []
  h.sentError = null
  h.sentReads = []
  h.itemRows = []
  h.itemErrors = []
  h.itemReads = []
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
})

const getSettings = () => app.inject({ method: "GET", url: "/v1/admin/content-check/settings" })
const putSettings = (settings: unknown, expectedUpdatedAt: string | null) =>
  app.inject({ method: "PUT", url: "/v1/admin/content-check/settings", payload: { settings, expectedUpdatedAt } })
const get = (path: string, query: Record<string, string | number | boolean> = {}) =>
  app.inject({ method: "GET", url: `/v1/admin/content-check/${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString()}` })
const callOf = (fn: string) => h.rpc.mock.calls.find((c) => c[0] === fn)?.[1] as Record<string, unknown> | undefined

describe("GET /v1/admin/content-check/settings", () => {
  it("with no checker installed: the settings off, no checker, nothing to draw, and the modes with their words", async () => {
    const res = await getSettings()
    expect(res.statusCode).toBe(200)
    const { data } = res.json()
    expect(data).toMatchObject({
      settings: { request: "off", result: "off", suppliers: { alternateRoute: false, fal: false, replicate: false, kie: "off" }, checker: {} },
      updatedAt: null,
      environment: "staging",
      checker: null,
      checkerSettings: {},
      canSave: true,
    })
    expect(data.modes.map((m: { value: string }) => m.value)).toEqual(["off", "record", "enforce"])
    for (const mode of data.modes) {
      expect(mode.label.length).toBeGreaterThan(0)
      expect(mode.consequence.length).toBeGreaterThan(0)
    }
    // Record only still names the two cases that stop a run.
    const record = data.modes.find((m: { value: string }) => m.value === "record")
    expect(record.consequence).toContain("the checker marks severe")
    expect(record.consequence).toContain("a check that cannot answer")
    // Enforce says what it does to a request and to a result.
    const enforce = data.modes.find((m: { value: string }) => m.value === "enforce")
    expect(enforce.label).toBe("Enforce")
    expect(enforce.consequence).toContain("A failing request is refused before it is sent and not charged, or sent with its text adjusted")
    expect(enforce.consequence).toContain("a failing result is withheld, and on a deployment with credits its charge is kept")
  })

  it("with a checker: its declared settings, and each one's value as a run reads it", async () => {
    installChecker()
    h.row = { value: { ...SAVED, checker: { alpha: 7, beta: "nine", stray: 1 } }, updated_at: "2026-12-07T09:00:00.000Z" }
    const { data } = (await getSettings()).json()
    expect(data.checker.id).toBe("test-checker")
    expect(data.checker.settingFields.map((f: { key: string }) => f.key)).toEqual(["alpha", "beta", "gamma"])
    // A saved value that fits is kept; one that does not is the default; an undeclared key is not read.
    expect(data.checkerSettings).toEqual({ alpha: 7, beta: "one", gamma: false })
    expect(data.updatedAt).toBe("2026-12-07T09:00:00.000Z")
  })

  it("with a checker: what a check that cannot answer does, and the longest wait, as the checker registered them", async () => {
    installChecker({ onFailure: "block", maxWaitMs: 45_000 })
    const { data } = (await getSettings()).json()
    expect(data.checker).toMatchObject({ id: "test-checker", onFailure: "block", maxWaitMs: 45_000 })
    clearContentChecker()
    installChecker({ onFailure: "continue", maxWaitMs: 20_000 })
    expect((await getSettings()).json().data.checker).toMatchObject({ onFailure: "continue", maxWaitMs: 20_000 })
  })

  // The default provider (decided 2026-12-10): a fourth supplier, off by default, never result-checked.
  it("lists every supplier, and the ones whose results are checked: never the default provider", async () => {
    const { data } = (await getSettings()).json()
    expect(data.suppliers).toEqual(["alternate-route", "fal", "replicate", "kie"])
    expect(data.resultSuppliers).toEqual(["alternate-route", "fal", "replicate"])
  })

  it("a saved row from before the default provider's switch reads it as off", async () => {
    installChecker()
    const { kie: _kie, ...threeSwitches } = SAVED.suppliers
    h.row = { value: { ...SAVED, request: "enforce", suppliers: { ...threeSwitches, fal: true } }, updated_at: "2026-12-07T09:00:00.000Z" }
    const { data } = (await getSettings()).json()
    expect(data.settings.suppliers).toEqual({ alternateRoute: true, fal: true, replicate: true, kie: "off" })
  })

  // The suppliers' names come from the installed plugin, never from this repository.
  it("serves the names the installed plugin gives the suppliers, and none when it gives none", async () => {
    expect((await getSettings()).json().data.supplierLabels).toEqual({})
    adoptPluginSupplierLabels({ "alternate-route": "  Example Route  ", kie: "Example Default", elsewhere: "Nope", fal: "" })
    expect((await getSettings()).json().data.supplierLabels).toEqual({ "alternate-route": "Example Route", kie: "Example Default" })
    clearContentChecker()
    expect((await getSettings()).json().data.supplierLabels).toEqual({})
  })

  it("drops a name with a control character, a line separator, or a bidirectional override, embedding or isolate", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const marks = ["\u0007", "\u2028", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069"]
    for (const mark of marks) {
      adoptPluginSupplierLabels({ fal: `Exam${mark}ple`, kie: "Example Default" })
      expect((await getSettings()).json().data.supplierLabels, JSON.stringify(mark)).toEqual({ kie: "Example Default" })
    }
    // A right-to-left name in its own script is kept.
    adoptPluginSupplierLabels({ fal: "\u05e1\u05e4\u05e7" })
    expect((await getSettings()).json().data.supplierLabels).toEqual({ fal: "\u05e1\u05e4\u05e7" })
  })

  // The suppliers the installed checker judges (decided 2026-12-10): the page offers the default provider's mode only for one that lists it.
  it("serves the suppliers the installed checker judges (the default three when it lists none, or an empty list), and marks every one it leaves out", async () => {
    installChecker({ suppliers: undefined })
    expect((await getSettings()).json().data).toMatchObject({ checker: { suppliers: ["alternate-route", "fal", "replicate"] }, notJudged: ["kie"] })
    installChecker({ suppliers: [] })
    expect((await getSettings()).json().data).toMatchObject({ checker: { suppliers: ["alternate-route", "fal", "replicate"] }, notJudged: ["kie"] })
    installChecker({ suppliers: ["fal", "kie"] })
    expect((await getSettings()).json().data).toMatchObject({ checker: { suppliers: ["fal", "kie"] }, notJudged: ["alternate-route", "replicate"] })
    installChecker({ suppliers: ["kie"] })
    expect((await getSettings()).json().data.notJudged).toEqual(["alternate-route", "fal", "replicate"])
    clearContentChecker()
    expect((await getSettings()).json().data.notJudged).toEqual([])
  })

  it("tells a non-operator admin it may not save", async () => {
    h.operator = false
    expect((await getSettings()).json().data.canSave).toBe(false)
  })

  it("is admin only", async () => {
    h.admin = false
    expect((await getSettings()).statusCode).toBe(403)
  })
})

describe("PUT /v1/admin/content-check/settings", () => {
  it("saves: the audit row first, then the row, then answers the view", async () => {
    installChecker()
    const res = await putSettings(SAVED, null)
    expect(res.statusCode).toBe(200)
    expect(h.order).toEqual(["audit:update_content_check_settings", "save"])
    expect(h.row?.value).toEqual(SAVED)
    expect(h.invalidated).toBeGreaterThan(0)
    expect(h.audits[0]).toMatchObject({
      admin_user_id: ADMIN,
      target_type: "app_setting",
      target_id: CONTENT_CHECK_AUDIT_TARGET,
      payload: { key: "content_check_settings:staging", env: "staging", before: null, after: SAVED },
    })
    expect(res.json().data.settings).toEqual(SAVED)
    expect(res.json().data.updatedAt).toBe(WRITTEN_AT)
  })

  it("a page from before the default provider's mode saves without it: the stored mode is kept", async () => {
    installChecker()
    h.row = { value: { ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, updated_at: "2026-12-07T09:00:00.000Z" }
    const { kie: _kie, ...threeSwitches } = SAVED.suppliers
    const res = await putSettings({ ...SAVED, result: "record", suppliers: threeSwitches }, "2026-12-07T09:00:00.000Z")
    expect(res.statusCode).toBe(200)
    expect((h.row?.value as { suppliers: Record<string, unknown> }).suppliers).toEqual({ ...SAVED.suppliers, kie: "record" })
    // Named, it is saved as named.
    const off = await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "off" } }, WRITTEN_AT)
    expect(off.statusCode).toBe(200)
    expect((h.row?.value as { suppliers: Record<string, unknown> }).suppliers.kie).toBe("off")
  })

  it("refuses a default provider's mode that is not a mode", async () => {
    installChecker()
    for (const kie of [true, "on", "block"]) {
      const res = await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie } }, null)
      expect(res.statusCode, String(kie)).toBe(400)
    }
    expect(h.order).toEqual([])
  })

  it("answers with what it wrote: a read that fails after the save is not a failure of the save", async () => {
    installChecker()
    h.readFailsAfterSave = true
    const res = await putSettings(SAVED, null)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toMatchObject({ settings: SAVED, updatedAt: WRITTEN_AT, canSave: true, checker: { id: "test-checker" } })
    expect(h.audits.map((a) => a.action)).toEqual(["update_content_check_settings"])
  })

  it("reads the page's updatedAt as an instant (a read and a write spell it differently)", async () => {
    installChecker()
    h.row = { value: SAVED, updated_at: "2026-12-07T09:00:00+00:00" }
    expect((await putSettings({ ...SAVED, result: "record" }, "2026-12-07T09:00:00.000Z")).statusCode).toBe(200)
  })

  it("records what the save replaced", async () => {
    installChecker()
    h.row = { value: { ...SAVED, request: "off" }, updated_at: "2026-12-07T09:00:00.000Z" }
    const res = await putSettings(SAVED, "2026-12-07T09:00:00.000Z")
    expect(res.statusCode).toBe(200)
    expect((h.audits[0]!.payload as { before: { request: string } }).before.request).toBe("off")
  })

  it("is a platform operator's alone", async () => {
    installChecker()
    h.operator = false
    const res = await putSettings(SAVED, null)
    expect(res.statusCode).toBe(403)
    expect(h.order).toEqual([])
  })

  it("refuses a save with no checker installed that leaves a hook on", async () => {
    const res = await putSettings({ ...SAVED, checker: {} }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toEqual({ code: "no_checker", message: "No content checker is installed on this deployment." })
    expect(h.order).toEqual([])
  })

  it("with no checker installed, saves a change that turns both hooks off, keeping the checker's saved settings", async () => {
    h.row = { value: SAVED, updated_at: "2026-12-07T09:00:00+00:00" }
    const off = { ...SAVED, request: "off", result: "off", checker: {} }
    const res = await putSettings(off, "2026-12-07T09:00:00+00:00")
    expect(res.statusCode).toBe(200)
    expect(h.row?.value).toEqual({ ...off, checker: SAVED.checker })
    expect(res.json().data).toMatchObject({ checker: null, settings: { request: "off", result: "off" } })
  })

  it("with no checker installed, refuses a checker setting even when turning off", async () => {
    const res = await putSettings({ ...SAVED, request: "off", result: "off", checker: { alpha: 3 } }, null)
    expect(res.statusCode).toBe(400)
    expect(h.order).toEqual([])
  })

  it.each([
    ["a key the checker does not declare", { stray: 1 }],
    ["a number outside its field", { alpha: 11 }],
    ["a number that is not whole", { alpha: 2.5 }],
    ["an option the field does not offer", { beta: "three" }],
    ["a value of another kind", { gamma: "yes" }],
  ])("refuses %s, and writes nothing", async (_name, checker) => {
    installChecker()
    const res = await putSettings({ ...SAVED, checker }, null)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(h.order).toEqual([])
  })

  it("saves enforce for either hook, or both", async () => {
    installChecker()
    for (const settings of [{ ...SAVED, request: "enforce" }, { ...SAVED, result: "enforce" }, { ...SAVED, request: "enforce", result: "enforce" }]) {
      h.row = null
      const res = await putSettings(settings, null)
      expect(res.statusCode).toBe(200)
      // The save wrote the row (read through `h`, which the save changed under the test's feet).
      const written = (h as { row: { value: unknown } | null }).row
      expect(written?.value).toEqual(settings)
      expect(res.json().data.settings).toEqual(settings)
    }
  })

  it("a save that puts either hook in enforce writes the database's mark (true) before the settings; a save in record or off writes no mark", async () => {
    installChecker()
    const MARK = { row: { key: "content_check_replacements_applied", value: true }, opts: { onConflict: "key" } }
    expect((await putSettings({ ...SAVED, request: "enforce" }, null)).statusCode).toBe(200)
    expect(h.order).toEqual(["audit:update_content_check_settings", "mark", "save"])
    expect(h.marks).toEqual([MARK])
    h.order.length = 0
    h.marks.length = 0
    expect((await putSettings({ ...SAVED, request: "off", result: "enforce" }, h.row!.updated_at)).statusCode).toBe(200)
    expect(h.order).toEqual(["audit:update_content_check_settings", "mark", "save"])
    expect(h.marks).toEqual([MARK])
    h.order.length = 0
    h.marks.length = 0
    // The default provider's own mode in enforce, with both hooks off, writes it too; in record it does not.
    expect((await putSettings({ ...SAVED, request: "off", result: "off", suppliers: { ...SAVED.suppliers, kie: "enforce" } }, h.row!.updated_at)).statusCode).toBe(200)
    expect(h.order).toEqual(["audit:update_content_check_settings", "mark", "save"])
    expect(h.marks).toEqual([MARK])
    h.order.length = 0
    h.marks.length = 0
    expect((await putSettings({ ...SAVED, request: "off", result: "off", suppliers: { ...SAVED.suppliers, kie: "record" } }, h.row!.updated_at)).statusCode).toBe(200)
    expect(h.marks).toEqual([])
    h.order.length = 0
    // Back to record, then to off: no write of the mark at all (the save never sets it false).
    expect((await putSettings({ ...SAVED, request: "record", result: "record" }, h.row!.updated_at)).statusCode).toBe(200)
    expect((await putSettings({ ...SAVED, request: "off", result: "off" }, h.row!.updated_at)).statusCode).toBe(200)
    expect(h.marks).toEqual([])
    expect(h.order).toEqual(["audit:update_content_check_settings", "save", "audit:update_content_check_settings", "save"])
  })

  it("a mark that cannot be written: the save fails and the mode is not written", async () => {
    installChecker()
    h.markError = "database down"
    const res = await putSettings({ ...SAVED, result: "enforce" }, null)
    expect(res.statusCode).toBe(500)
    expect(h.order).not.toContain("save")
    expect(h.row).toBeNull()
  })

  it("refuses enforce with no checker installed, as any mode that leaves a hook on", async () => {
    const res = await putSettings({ ...SAVED, request: "enforce", result: "off", checker: {} }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("no_checker")
    expect(h.order).toEqual([])
  })

  // Migration 943 (decided 2026-12-10): a check of the default provider can be recorded only once the database takes it.
  describe("the default provider's mode before the database takes it", () => {
    const refuses = () => h.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
      fn === "admin_content_check_list" && args.p_supplier === "kie"
        ? { data: null, error: { code: "22023", message: "admin_content_check_list: unknown supplier kie" } }
        : { data: null, error: null })
    const probes = () => h.rpc.mock.calls.filter((c) => c[0] === "admin_content_check_list").length

    it("refuses record or enforce, before anything is written, and says to apply the update first; off saves with no probe", async () => {
      installChecker()
      refuses()
      for (const kie of ["record", "enforce"]) {
        const res = await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie } }, null)
        expect(res.statusCode, kie).toBe(409)
        expect(res.json().error).toEqual({ code: "database_update_pending", message: "The database does not take this supplier yet: apply the pending database update first." })
      }
      expect(h.order).toEqual([])
      expect(h.row).toBeNull()
      h.rpc.mockClear()
      expect((await putSettings(SAVED, null)).statusCode).toBe(200)
      expect(probes()).toBe(0)
    })

    it("asks once and keeps a yes for good; a no is asked again after its window", async () => {
      installChecker()
      const now = vi.spyOn(Date, "now")
      try {
        now.mockReturnValue(1_000_000)
        refuses()
        expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, null)).statusCode).toBe(409)
        expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, null)).statusCode).toBe(409)
        expect(probes()).toBe(1)
        // The update lands: within the window the no still stands; past it, asked again and saved.
        h.rpc.mockReset()
        h.rpc.mockResolvedValue({ data: { total: 0, rows: [] }, error: null })
        now.mockReturnValue(1_000_000 + KIE_SUPPLIER_PROBE_NEGATIVE_MS - 1)
        expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, null)).statusCode).toBe(409)
        now.mockReturnValue(1_000_000 + KIE_SUPPLIER_PROBE_NEGATIVE_MS)
        expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, null)).statusCode).toBe(200)
        expect(probes()).toBe(1)
        expect(callOf("admin_content_check_list")).toEqual(KIE_SUPPLIER_PROBE_ARGS)
        // A yes is never asked again.
        now.mockReturnValue(9_000_000_000)
        expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "enforce" } }, h.row!.updated_at)).statusCode).toBe(200)
        expect(probes()).toBe(1)
      } finally {
        now.mockRestore()
      }
    })

    it("a change to record or enforce for a provider the installed checker does not judge is refused, before the probe and before anything is written", async () => {
      installChecker({ suppliers: undefined })
      for (const kie of ["record", "enforce"]) {
        const res = await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie } }, null)
        expect(res.statusCode, kie).toBe(409)
        expect(res.json().error).toEqual({ code: "supplier_not_judged", message: "The installed content checker does not check the default provider: its mode can only be set to off." })
      }
      expect(probes()).toBe(0)
      expect(h.order).toEqual([])
      expect(h.marks).toEqual([])
      // Listed, the same change goes through.
      installChecker({ suppliers: ["alternate-route", "fal", "replicate", "kie"] })
      expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "enforce" } }, null)).statusCode).toBe(200)
    })

    it("a stored mode nobody touched never blocks an unrelated save, even when the checker no longer judges the provider", async () => {
      installChecker({ suppliers: undefined })
      h.row = { value: { ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, updated_at: "2026-12-07T09:00:00.000Z" }
      const res = await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, fal: true, kie: "record" } }, "2026-12-07T09:00:00.000Z")
      expect(res.statusCode).toBe(200)
      expect((h.row?.value as { suppliers: Record<string, unknown> }).suppliers).toMatchObject({ fal: true, kie: "record" })
    })

    it("off is always accepted: a checker that does not list the provider, a database without the update, no probe", async () => {
      installChecker({ suppliers: ["fal"] })
      refuses()
      h.row = { value: { ...SAVED, suppliers: { ...SAVED.suppliers, kie: "enforce" } }, updated_at: "2026-12-07T09:00:00.000Z" }
      const res = await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "off" } }, "2026-12-07T09:00:00.000Z")
      expect(res.statusCode).toBe(200)
      expect((h.row?.value as { suppliers: Record<string, unknown> }).suppliers.kie).toBe("off")
      expect(probes()).toBe(0)
      // And with no checker installed at all, when every check is set off.
      clearContentChecker()
      const none = await putSettings({ ...SAVED, request: "off", result: "off", suppliers: { ...SAVED.suppliers, kie: "off" }, checker: {} }, h.row!.updated_at)
      expect(none.statusCode).toBe(200)
      expect(probes()).toBe(0)
    })

    it("a probe that fails any other way is a failed save, never a yes or a no", async () => {
      installChecker()
      vi.spyOn(console, "error").mockImplementation(() => {})
      h.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } })
      expect((await putSettings({ ...SAVED, suppliers: { ...SAVED.suppliers, kie: "record" } }, null)).statusCode).toBe(500)
      expect(h.order).toEqual([])
    })
  })

  it("with no checker installed, refuses a save that puts the default provider's own mode on", async () => {
    const res = await putSettings({ ...SAVED, request: "off", result: "off", suppliers: { ...SAVED.suppliers, kie: "record" }, checker: {} }, null)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("no_checker")
    expect(h.order).toEqual([])
  })

  it.each([
    ["a mode the settings do not take", { ...SAVED, request: "block" }],
    ["a mode spelled another way", { ...SAVED, result: "Enforce" }],
    ["a key the settings do not have", { ...SAVED, extra: true }],
    ["a supplier switch that is not a boolean", { ...SAVED, suppliers: { ...SAVED.suppliers, fal: "on" } }],
  ])("refuses %s", async (_name, settings) => {
    installChecker()
    expect((await putSettings(settings, null)).statusCode).toBe(400)
    expect(h.order).toEqual([])
  })

  it("refuses a save over a newer one, before writing anything", async () => {
    installChecker()
    h.row = { value: SAVED, updated_at: "2026-12-07T09:00:00.000Z" }
    const res = await putSettings(SAVED, "2026-12-06T09:00:00.000Z")
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toEqual({ code: "stale_settings", message: "Someone else changed these settings. Reload." })
    expect(h.order).toEqual([])
  })

  it("a save that lands between the read and the write: refused, and the audit trail says it did not happen", async () => {
    installChecker()
    h.row = { value: SAVED, updated_at: "2026-12-07T09:00:00.000Z" }
    h.raceTo = "2026-12-07T09:00:05.000Z"
    const res = await putSettings({ ...SAVED, result: "record" }, "2026-12-07T09:00:00.000Z")
    expect(res.statusCode).toBe(409)
    expect(h.order).toEqual(["audit:update_content_check_settings", "audit:update_content_check_settings_failed"])
    expect((h.audits[1]!.payload as { reason: string }).reason).toBe("stale")
    expect((h.row?.value as { result: string }).result).toBe("off")
  })

  it("a write that fails: a 500, and a failed row beside the first", async () => {
    installChecker()
    h.saveError = "database down"
    const res = await putSettings(SAVED, null)
    expect(res.statusCode).toBe(500)
    expect(res.json().error.message).toBe("Failed to save the content check settings")
    expect(h.order).toEqual(["audit:update_content_check_settings", "audit:update_content_check_settings_failed"])
    expect((h.audits[1]!.payload as { reason: string }).reason).toBe("error")
  })

  it("an audit row that cannot be written: nothing is saved", async () => {
    installChecker()
    h.auditError = "no table"
    const res = await putSettings(SAVED, null)
    expect(res.statusCode).toBe(500)
    expect(h.row).toBeNull()
  })
})

describe("the reports", () => {
  it("summary: this environment and the range, in the wire's names", async () => {
    h.rpc.mockResolvedValue({
      data: {
        total: 10,
        counts: [
          { hook: "request", decision: "pass", count: 6 },
          { hook: "request", decision: "would_block", count: 2 },
          { hook: "result", decision: "skipped", count: 1 },
          { hook: "result", decision: "blocked", count: 1 },
          { hook: "elsewhere", decision: "pass", count: 99 },
        ],
        median_latency_ms: { request: 812.5, result: null },
        provider_credits: "1.5",
        reviewed_correct: 2,
        reviewed_wrong: 1,
        severe: 1,
        skipped_with_error: 1,
      },
      error: null,
    })
    const res = await get("summary", { from: FROM, to: TO })
    expect(res.statusCode).toBe(200)
    expect(callOf("admin_content_check_summary")).toEqual({ p_env: "staging", p_from: FROM, p_to: TO })
    const { data } = res.json()
    expect(data.total).toBe(10)
    expect(data.byDecision).toEqual({ pass: 6, would_block: 2, would_rewrite: 0, rewritten: 0, blocked: 1, skipped: 1 })
    expect(data.byHook.request).toMatchObject({ total: 8, medianLatencyMs: 813 })
    expect(data.byHook.result).toMatchObject({ total: 2, medianLatencyMs: null })
    expect(data).toMatchObject({ skipped: 1, skippedShare: 0.1, skippedWithError: 1, providerCredits: 1.5, reviewed: { correct: 2, wrong: 1 }, severe: 1 })
  })

  it.each([
    ["a range of more than 31 days", { from: FROM, to: "2027-01-02T02:00:00.000Z" }],
    ["a range that ends before it starts", { from: TO, to: FROM }],
    ["no range", {}],
  ])("refuses %s, and reads nothing", async (_name, query) => {
    expect((await get("summary", query)).statusCode).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("admits 31 local days across a daylight-saving change", async () => {
    expect((await get("summary", { from: "2026-10-01T22:00:00.000Z", to: "2026-11-01T23:00:00.000Z" })).statusCode).toBe(200)
  })

  it("daily: the days in the time zone asked (UTC by default), every decision counted", async () => {
    h.rpc.mockResolvedValue({ data: [{ day: "2026-12-01", pass: 3, blocked: 1 }, { day: "2026-12-02" }], error: null })
    const res = await get("daily", { from: FROM, to: TO })
    expect(callOf("admin_content_check_daily")).toEqual({ p_env: "staging", p_from: FROM, p_to: TO, p_tz: "UTC" })
    expect(res.json().data.days).toEqual([
      { day: "2026-12-01", counts: { pass: 3, would_block: 0, would_rewrite: 0, rewritten: 0, blocked: 1, skipped: 0 } },
      { day: "2026-12-02", counts: { pass: 0, would_block: 0, would_rewrite: 0, rewritten: 0, blocked: 0, skipped: 0 } },
    ])
    h.rpc.mockClear()
    await get("daily", { from: FROM, to: TO, tz: "Asia/Jerusalem" })
    expect(callOf("admin_content_check_daily")?.p_tz).toBe("Asia/Jerusalem")
  })

  it.each(["Mars/Olympus", "+02:00", "-05", "+0200"])("daily: refuses the time zone %s (an IANA name only)", async (tz) => {
    expect((await get("daily", { from: FROM, to: TO, tz })).statusCode).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("daily: admits an IANA name with an offset inside it", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null })
    expect((await get("daily", { from: FROM, to: TO, tz: "Etc/GMT+5" })).statusCode).toBe(200)
  })

  it("checks: the default call is the flagged decisions, no filter, the first page of 50", async () => {
    h.rpc.mockResolvedValue({ data: { total: 0, rows: [] }, error: null })
    await get("checks", { from: FROM, to: TO })
    expect(callOf("admin_content_check_list")).toEqual({
      p_env: "staging", p_from: FROM, p_to: TO, p_decisions: null, p_hook: null, p_supplier: null, p_model: null,
      p_user_id: null, p_severe: null, p_disagree: null, p_unreviewed: null, p_errored: null, p_offset: 0, p_limit: 50,
    })
  })

  it("checks: passes every filter and the page through", async () => {
    h.rpc.mockResolvedValue({ data: { total: 0, rows: [] }, error: null })
    await get("checks", {
      from: FROM, to: TO, decision: "pass,skipped,pass", hook: "result", supplier: "alternate-route", model: " some-model ",
      userId: USER, severe: true, disagree: true, unreviewed: true, errored: true, offset: 50, limit: 50,
    })
    expect(callOf("admin_content_check_list")).toEqual({
      p_env: "staging", p_from: FROM, p_to: TO, p_decisions: ["pass", "skipped"], p_hook: "result", p_supplier: "alternate-route",
      p_model: "some-model", p_user_id: USER, p_severe: true, p_disagree: true, p_unreviewed: true, p_errored: true, p_offset: 50, p_limit: 50,
    })
  })

  it.each([
    ["a decision it does not know", { decision: "maybe" }],
    ["a hook it does not know", { hook: "middle" }],
    ["a supplier it does not know", { supplier: "elsewhere" }],
    ["more than 200 a page", { limit: 201 }],
    ["a user that is not an id", { userId: "someone" }],
    ["a flag that is not true or false", { disagree: "yes" }],
  ])("checks: refuses %s", async (_name, extra) => {
    expect((await get("checks", { from: FROM, to: TO, ...extra })).statusCode).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("checks: the rows in the wire's names, with the account's address and nothing else", async () => {
    h.rpc.mockResolvedValue({
      data: {
        total: 1,
        rows: [{
          id: CHECK, created_at: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "fal", model: "model-a", job_type: "video",
          job_id: JOB, user_id: USER, email: "person@example.test", mode: "record", decision: "would_block", severe: false,
          check_error: null, text_replaced: null, level: "level-x", checker_verdict: "block", items_checked: 3, latency_ms: 900,
          skip_reason: null, charge_kept: null, review: "wrong", reviewed_at: "2026-12-03T10:00:00+00:00", something_else: "kept out",
          signals: { score: 0.4 },
        }, {
          id: CHECK_2, created_at: "2026-12-02T09:00:00+00:00", hook: "result", supplier: "fal", decision: "skipped", severe: false,
          check_error: "timed_out", checker_verdict: "something-else",
        }, { id: "no-hook" }],
      },
      error: null,
    })
    const { data } = (await get("checks", { from: FROM, to: TO })).json()
    expect(data.total).toBe(1)
    expect(data.models).toBeUndefined()
    expect(data.rows[0]).toEqual({
      id: CHECK, createdAt: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "fal", model: "model-a", jobType: "video",
      jobId: JOB, userId: USER, email: "person@example.test", mode: "record", decision: "would_block", severe: false,
      checkError: null, textReplaced: null, level: "level-x", checkerVerdict: "block", itemsChecked: 3, latencyMs: 900,
      skipReason: null, chargeKept: null, review: "wrong", reviewedAt: "2026-12-03T10:00:00+00:00",
    })
    // A skipped row keeps why its check could not answer; a verdict outside pass / block is none; no row carries the signals.
    expect(data.rows[1]).toMatchObject({ id: CHECK_2, decision: "skipped", checkError: "timed_out", checkerVerdict: null })
    expect(data.rows).toHaveLength(2)
    for (const row of data.rows) expect(row).not.toHaveProperty("signals")
  })

  it("checks: errored alone asks only for the checks that could not answer", async () => {
    h.rpc.mockResolvedValue({ data: { total: 0, rows: [] }, error: null })
    await get("checks", { from: FROM, to: TO, decision: "skipped", errored: true })
    expect(callOf("admin_content_check_list")).toMatchObject({ p_decisions: ["skipped"], p_errored: true })
  })

  it("models: the range's models, read once per range", async () => {
    h.rpc.mockResolvedValue({ data: ["model-a", 3, "model-b"], error: null })
    const res = await get("models", { from: FROM, to: TO })
    expect(callOf("admin_content_check_models")).toEqual({ p_env: "staging", p_from: FROM, p_to: TO })
    expect(res.json().data.models).toEqual(["model-a", "model-b"])
  })

  it("an argument the database function refuses (SQLSTATE 22023) is a 400 in its own words", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "admin_content_check_list: p_limit must be 1 to 200, not 0" } })
    const res = await get("checks", { from: FROM, to: TO })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({ code: "validation_error", message: "p_limit must be 1 to 200, not 0" })
  })

  it("accounts: the flagged accounts, 50 by default", async () => {
    h.rpc.mockResolvedValue({ data: [{ user_id: USER, email: "person@example.test", flagged: 4, flagged_runs: 3, runs: 9, last_at: "2026-12-05T10:00:00+00:00" }, { flagged: 2 }], error: null })
    const res = await get("accounts", { from: FROM, to: TO })
    expect(callOf("admin_content_check_accounts")).toEqual({ p_env: "staging", p_from: FROM, p_to: TO, p_limit: 50 })
    expect(res.json().data.accounts).toEqual([{ userId: USER, email: "person@example.test", flagged: 4, flaggedRuns: 3, runs: 9, lastAt: "2026-12-05T10:00:00+00:00" }])
  })

  it("a job's checks, each with the checker's signals", async () => {
    h.rpc.mockResolvedValue({
      data: [
        {
          id: CHECK, created_at: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "replicate", decision: "pass", severe: false, items_checked: 2,
          latency_ms: 300, signals: { score: 0.4, band: "low", nested: { a: 1 }, flag: true },
        },
        { id: CHECK_2, created_at: "2026-12-02T10:01:00+00:00", hook: "result", supplier: "replicate", decision: "skipped", check_error: "malformed", signals: null },
      ],
      error: null,
    })
    const res = await get(`jobs/${JOB}`)
    expect(callOf("admin_content_check_job")).toEqual({ p_env: "staging", p_job_id: JOB })
    expect(res.json().data.rows).toEqual([
      expect.objectContaining({ id: CHECK, hook: "request", decision: "pass", itemsChecked: 2, latencyMs: 300, signals: { score: 0.4, band: "low" } }),
      expect.objectContaining({ id: CHECK_2, hook: "result", decision: "skipped", checkError: "malformed", signals: null }),
    ])
    expect((await get("jobs/not-an-id")).statusCode).toBe(400)
    // No request of this job was sent rewritten: no texts as sent.
    expect(res.json().data.sentTexts).toEqual([])
  })

  it("a job's read carries the texts its rewritten requests sent, this environment's, read tolerantly", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null })
    h.sentRows = [
      { check_id: CHECK, created_at: "2026-12-08T10:00:00+00:00", texts: [{ role: "prompt", text: "a calm kite", replaced: true, cut: false }, { text: 1 }] },
    ]
    const res = await get(`jobs/${JOB}`)
    expect(res.statusCode).toBe(200)
    expect(res.json().data.sentTexts).toEqual([
      { checkId: CHECK, createdAt: "2026-12-08T10:00:00+00:00", texts: [{ role: "prompt", text: "a calm kite", replaced: true, cut: false }] },
    ])
    expect(h.sentReads).toEqual([[["job_id", JOB], ["runtime_env", "staging"]]])
  })

  it("a database without the texts' table yet: none; a read that fails: null beside the checks, never a failed page", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null })
    h.sentError = { code: "PGRST205", message: "no such table" }
    expect((await get(`jobs/${JOB}`)).json().data.sentTexts).toEqual([])
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    h.sentError = { code: "08006", message: "connection reset" }
    const res = await get(`jobs/${JOB}`)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual({ rows: [], sentTexts: null })
    expect(res.body).not.toContain("connection reset")
    error.mockRestore()
  })

  describe("what decided a check (migration 950)", () => {
    const listOf = (...ids: string[]) => ({
      data: { total: ids.length, rows: ids.map((id) => ({ id, created_at: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "fal", decision: "blocked", severe: false })) },
      error: null,
    })
    const jobOf = (...ids: string[]) => ({
      data: ids.map((id) => ({ id, created_at: "2026-12-02T10:00:00+00:00", hook: "request", supplier: "fal", decision: "blocked", severe: false })),
      error: null,
    })

    it("the list and the job's checks carry each check's deciding item, read once by id for this environment", async () => {
      h.itemRows = [
        { id: CHECK, worst_item: 2, worst_item_kind: "image", worst_item_role: "image_urls" },
        // A record that names no item is not in the answer's rows; one with a kind the page does not know reads by its place.
        { id: CHECK_2, worst_item: null, worst_item_kind: null, worst_item_role: null },
      ]
      h.rpc.mockResolvedValue(listOf(CHECK, CHECK_2))
      const list = (await get("checks", { from: FROM, to: TO })).json().data
      expect(list.rows[0].decidingItem).toEqual({ index: 2, kind: "image", role: "image_urls" })
      expect(list.rows[1]).not.toHaveProperty("decidingItem")
      expect(h.itemReads).toEqual([{ columns: "id, worst_item, worst_item_kind, worst_item_role", ids: [CHECK, CHECK_2], env: "staging" }])

      h.itemReads = []
      h.rpc.mockResolvedValue(jobOf(CHECK))
      const job = (await get(`jobs/${JOB}`)).json().data
      expect(job.rows[0].decidingItem).toEqual({ index: 2, kind: "image", role: "image_urls" })
      expect(h.itemReads).toHaveLength(1)
    })

    it("a record from before the kind was kept, or with a kind that is not one, shows its place alone", async () => {
      h.itemRows = [
        { id: CHECK, worst_item: 0, worst_item_kind: null, worst_item_role: null },
        { id: CHECK_2, worst_item: 4, worst_item_kind: "something-else", worst_item_role: "" },
      ]
      h.rpc.mockResolvedValue(jobOf(CHECK, CHECK_2))
      const rows = (await get(`jobs/${JOB}`)).json().data.rows
      expect(rows.map((r: { decidingItem?: unknown }) => r.decidingItem)).toEqual([{ index: 0, kind: null, role: null }, { index: 4, kind: null, role: null }])
    })

    it("a database without the columns yet: the place alone, from a second read that names only what it has", async () => {
      h.itemErrors = [{ code: "42703", message: "column content_checks.worst_item_kind does not exist" }]
      h.itemRows = [{ id: CHECK, worst_item: 1 }]
      h.rpc.mockResolvedValue(jobOf(CHECK))
      const res = await get(`jobs/${JOB}`)
      expect(res.statusCode).toBe(200)
      expect(res.json().data.rows[0].decidingItem).toEqual({ index: 1, kind: null, role: null })
      expect(h.itemReads.map((r) => r.columns)).toEqual(["id, worst_item, worst_item_kind, worst_item_role", "id, worst_item"])
    })

    it("a read that fails leaves the checks as they are, never a failed page, and says nothing of the database to the reader", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      h.itemErrors = [{ code: "08006", message: "connection reset by a quoted host" }, { code: "08006", message: "connection reset by a quoted host" }]
      h.rpc.mockResolvedValue(listOf(CHECK))
      const list = await get("checks", { from: FROM, to: TO })
      expect(list.statusCode).toBe(200)
      expect(list.json().data.rows[0]).not.toHaveProperty("decidingItem")
      h.rpc.mockResolvedValue(jobOf(CHECK))
      const job = await get(`jobs/${JOB}`)
      expect(job.statusCode).toBe(200)
      expect(job.json().data.rows).toHaveLength(1)
      expect(job.json().data.rows[0]).not.toHaveProperty("decidingItem")
      expect(`${list.body}${job.body}`).not.toContain("quoted host")
      error.mockRestore()
    })

    it("no check on the page: nothing is read", async () => {
      h.rpc.mockResolvedValue(listOf())
      await get("checks", { from: FROM, to: TO })
      h.rpc.mockResolvedValue(jobOf())
      await get(`jobs/${JOB}`)
      expect(h.itemReads).toEqual([])
    })

    it("is never read for a non-admin", async () => {
      h.admin = false
      h.rpc.mockResolvedValue(jobOf(CHECK))
      expect((await get(`jobs/${JOB}`)).statusCode).toBe(403)
      expect((await get("checks", { from: FROM, to: TO })).statusCode).toBe(403)
      expect(h.itemReads).toEqual([])
    })
  })

  it("the texts as sent are never read for a non-admin", async () => {
    h.admin = false
    expect((await get(`jobs/${JOB}`)).statusCode).toBe(403)
    expect(h.sentReads).toEqual([])
  })

  it.each(["summary", "daily", "checks", "models", "accounts"])("%s answers 503 with a sentence while the database lacks its function", async (path) => {
    h.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } })
    const res = await get(path, { from: FROM, to: TO })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("content_check_reports_unavailable")
  })

  it("a generic database error is a 500 that says only what failed", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "secret detail" } })
    const res = await get("summary", { from: FROM, to: TO })
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("secret detail")
  })

  it("every report is admin only", async () => {
    h.admin = false
    for (const path of ["summary", "daily", "checks", "models", "accounts"]) expect((await get(path, { from: FROM, to: TO })).statusCode).toBe(403)
    expect((await get(`jobs/${JOB}`)).statusCode).toBe(403)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe("POST /v1/admin/content-check/checks/:id/review", () => {
  const review = (id: string, body: unknown) => app.inject({ method: "POST", url: `/v1/admin/content-check/checks/${id}/review`, payload: body as object })

  it("sets an admin's call, naming the admin and this environment", async () => {
    h.rpc.mockResolvedValue({ data: { id: CHECK, review: "correct", reviewed_by: ADMIN, reviewed_at: "2026-12-08T10:00:00+00:00" }, error: null })
    const res = await review(CHECK, { review: "correct" })
    expect(res.statusCode).toBe(200)
    expect(callOf("admin_content_check_review")).toEqual({ p_env: "staging", p_id: CHECK, p_review: "correct", p_admin: ADMIN })
    expect(res.json().data).toEqual({ id: CHECK, review: "correct", reviewedBy: ADMIN, reviewedAt: "2026-12-08T10:00:00+00:00" })
  })

  it("clears one with null", async () => {
    h.rpc.mockResolvedValue({ data: { id: CHECK, review: null, reviewed_by: null, reviewed_at: null }, error: null })
    expect((await review(CHECK, { review: null })).json().data.review).toBeNull()
    expect(callOf("admin_content_check_review")?.p_review).toBeNull()
  })

  it("answers 404 for a check this environment does not have", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    expect((await review(CHECK, { review: "wrong" })).statusCode).toBe(404)
  })

  it("answers 400 when the database function refuses an argument (SQLSTATE 22023)", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "admin_content_check_review: p_admin is required with a review" } })
    const res = await review(CHECK, { review: "wrong" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toEqual({ code: "validation_error", message: "p_admin is required with a review" })
  })

  it("takes 120 reviews a minute (an admin works down a page), and 30 saves of the settings", async () => {
    const limits = new Map<string, unknown>()
    const probe = Fastify()
    probe.addHook("onRoute", (route) => {
      limits.set(`${String(route.method)} ${route.url}`, (route.config as { rateLimit?: unknown } | undefined)?.rateLimit)
    })
    await probe.register(adminContentCheckRoutes)
    await probe.ready()
    expect(limits.get("POST /v1/admin/content-check/checks/:id/review")).toEqual({ max: 120, timeWindow: "1 minute" })
    expect(limits.get("PUT /v1/admin/content-check/settings")).toEqual({ max: 30, timeWindow: "1 minute" })
    await probe.close()
  })

  it.each([[{ review: "maybe" }], [{}], [{ review: "wrong", extra: 1 }]])("refuses the body %j", async (body) => {
    expect((await review(CHECK, body)).statusCode).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("is admin only", async () => {
    h.admin = false
    expect((await review(CHECK, { review: "wrong" })).statusCode).toBe(403)
  })
})

describe("the arguments the routes send, against the functions' own signatures", () => {
  const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "supabase", "migrations")
  const migrations = readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d+_.*\.sql$/.test(file))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
    .map((file) => readFileSync(join(MIGRATIONS_DIR, file), "utf8"))
    .join("\n")

  function signatureOf(fn: string): { names: string[]; types: string[]; required: string[] } {
    const definitions = [...migrations.matchAll(new RegExp(String.raw`CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.${fn}\s*\(([^)]*)\)`, "gi"))]
    const parameters = (definitions.at(-1)?.[1] ?? "").split(",").map((p) => p.trim()).filter((p) => p !== "")
    const parts = (p: string) => p.split(/\s+/)
    return {
      names: parameters.map((p) => parts(p)[0]!),
      types: parameters.map((p) => parts(p)[1]!.toUpperCase()),
      required: parameters.filter((p) => !/\bDEFAULT\b/i.test(p)).map((p) => parts(p)[0]!),
    }
  }

  it("every argument is a parameter of the newest definition, and every parameter with no default is sent", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    await get("summary", { from: FROM, to: TO })
    await get("daily", { from: FROM, to: TO })
    await get("checks", { from: FROM, to: TO })
    await get("models", { from: FROM, to: TO })
    await get("accounts", { from: FROM, to: TO })
    await get(`jobs/${JOB}`)
    await app.inject({ method: "POST", url: `/v1/admin/content-check/checks/${CHECK}/review`, payload: { review: "wrong" } })
    const calls = [...(h.rpc.mock.calls as [string, Record<string, unknown>][]), ["admin_content_check_list", { ...KIE_SUPPLIER_PROBE_ARGS }] as [string, Record<string, unknown>]]
    expect(calls.map(([fn]) => fn)).toEqual([
      "admin_content_check_summary", "admin_content_check_daily", "admin_content_check_list", "admin_content_check_models",
      "admin_content_check_accounts", "admin_content_check_job", "admin_content_check_review",
      // The save's probe of whether the database takes the default provider (its own arguments).
      "admin_content_check_list",
    ])
    for (const [fn, args] of calls) {
      const { names, required } = signatureOf(fn)
      expect(names.length, `no definition of ${fn} in the migrations`).toBeGreaterThan(0)
      const sent = Object.keys(args)
      expect(sent.filter((name) => !names.includes(name)), `${fn}: sent, but no such parameter`).toEqual([])
      expect(required.filter((name) => !sent.includes(name)), `${fn}: a parameter with no default, not sent`).toEqual([])
    }
  })

  it.each([
    "content_check_disagrees", "content_check_range_check", "admin_content_check_summary", "admin_content_check_daily",
    "admin_content_check_list", "admin_content_check_models", "admin_content_check_accounts", "admin_content_check_review",
    "admin_content_check_job",
  ])("%s is the service role's alone, and runs as its caller", (fn) => {
    const sig = `public.${fn}(${signatureOf(fn).types.join(", ")})`
    for (const role of ["PUBLIC", "anon", "authenticated"]) expect(migrations).toContain(`REVOKE ALL ON FUNCTION ${sig} FROM ${role};`)
    expect(migrations).toContain(`GRANT EXECUTE ON FUNCTION ${sig} TO service_role;`)
    const body = migrations.slice(migrations.search(new RegExp(String.raw`CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.${fn}\s*\(`)))
    expect(body.slice(0, body.indexOf("AS $$"))).toMatch(/SECURITY INVOKER\s+SET search_path = ''/)
  })

  it("the texts as sent are the service role's alone: RLS on, no policy, no client privilege", () => {
    const table = "public.content_check_sent_texts"
    expect(migrations).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`)
    for (const role of ["PUBLIC", "anon", "authenticated"]) expect(migrations).toContain(`REVOKE ALL ON TABLE ${table} FROM ${role};`)
    expect(migrations).toContain(`GRANT ALL ON TABLE ${table} TO service_role;`)
    expect(migrations).not.toMatch(/CREATE\s+POLICY[^;]*ON\s+public\.content_check_sent_texts/i)
    expect(migrations).not.toMatch(/GRANT[^;]*ON\s+(?:TABLE\s+)?public\.content_check_sent_texts\s+TO\s+(?:anon|authenticated|PUBLIC)/i)
    // Never a column of jobs, which a job's owner reads.
    expect(migrations).not.toMatch(/ALTER\s+TABLE\s+(?:public\.)?jobs\b[^;]*sent_text/i)
  })

  it("every report caps its range at 31 days (and a daylight-saving hour)", () => {
    expect(migrations).toContain("IF p_to - p_from > INTERVAL '31 days 1 hour' THEN")
  })

  const bodyOf = (fn: string) => {
    const from = migrations.slice(migrations.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`))
    return from.slice(0, from.indexOf("\n$$;"))
  }

  it("the list and Accounts write out the flagged partial indexes' own predicate, and the list reads no whole row", () => {
    // The predicate of each flagged index, as the table's migration writes it.
    const predicates = ["content_checks_env_created_flagged", "content_checks_user_created_flagged"].map((index) => {
      const at = migrations.lastIndexOf(`CREATE INDEX IF NOT EXISTS ${index}`)
      expect(at, `no index ${index}`).toBeGreaterThan(-1)
      return /WHERE (decision IN \([^)]*\));/.exec(migrations.slice(at))?.[1]
    })
    expect(predicates[0]).toBe("decision IN ('would_block', 'would_rewrite', 'rewritten', 'blocked')")
    expect(predicates[1]).toBe(predicates[0])
    expect(bodyOf("admin_content_check_list")).toContain(`$w$c.${predicates[0]}$w$`)
    expect(bodyOf("admin_content_check_list")).not.toMatch(/MATERIALIZED|\bc\.\*/)
    expect(bodyOf("admin_content_check_accounts")).toContain(`AND c.${predicates[0]}`)
  })

  it("the list joins only fixed text into its statement: every value is bound with USING", () => {
    const body = bodyOf("admin_content_check_list")
    // No argument is ever joined into the text, quoted or not, and nothing is formatted into it.
    expect(body).not.toMatch(/\|\|\s*(?:quote_\w+\(|format\()?\s*p_/)
    expect(body).not.toMatch(/\bformat\s*\(|quote_(?:literal|nullable|ident)\s*\(/)
    // Each EXECUTE names its values in a USING list.
    const executes = body.split(/\bEXECUTE\b/).slice(1)
    expect(executes).toHaveLength(2)
    for (const statement of executes) expect(statement).toMatch(/\bUSING\s+p_env, p_from, p_to, p_decisions, p_hook, p_supplier, p_model, p_user_id\b/)
  })
})

describe("app.ts", () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "app.ts"), "utf8")

  it("registers the routes for admins, once", () => {
    expect(source).toContain('import { adminContentCheckRoutes } from "./ee/routes/admin-content-check.js"')
    expect(source).toContain("if (hasAdmin()) await app.register(adminContentCheckRoutes)")
    expect(source.match(/app\.register\(adminContentCheckRoutes\)/g) ?? []).toHaveLength(1)
  })
})
