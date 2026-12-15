import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `/v1/admin/video-routes/switches`: the alternate route's switches per
 * environment, `video_route_task_types` (which switchable task types it takes)
 * and `video_route_retry` (a run it accepted and failed goes to the default
 * provider). What must hold: admin-only; GET answers both rows as the readers
 * read them (nothing saved: every switch off), the switchable pairs and the
 * recorded environments; a PUT is validated whole before anything is written
 * (a malformed entry would read as "every switch off"), refuses a pair the
 * route cannot be switched to take, writes both rows, is audit-logged and
 * answers the same view; what it saves is what the readers then answer.
 */
const h = vi.hoisted(() => ({
  rows: new Map<string, { value: unknown; updated_at: string }>(),
  audits: [] as Record<string, unknown>[],
  admin: true,
  clock: 0,
  environments: [{ env: "production" }, { env: "staging" }] as Array<{ env: string }>,
  /** A row whose writes the database refuses. */
  failKey: null as string | null,
}))

vi.mock("@/lib/supabase.js", () => ({
  RUNTIME_ENV_NAMEABLE: true,
  supabase: {
    from: (table: string) => {
      if (table === "admin_actions") return { insert: async (row: Record<string, unknown>) => (h.audits.push(row), { error: null }) }
      if (table === "engine_environments") {
        const q: Record<string, unknown> = {}
        q.select = () => q
        q.order = async () => ({ data: h.environments.map((e) => ({ env: e.env, plugin_build_id: null, supports: {}, updated_at: "2026-12-14T00:00:00Z" })), error: null })
        return q
      }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      let key = ""
      let stamp: string | null | undefined
      let patch: { value: unknown } | null = null
      const stampOf = () => `2026-12-14T00:00:${String(++h.clock).padStart(2, "0")}.000Z`
      const chain = {
        select: () => (patch ? chain.apply() : chain),
        eq: (c: string, v: string) => (c === "key" ? (key = v) : (stamp = v), chain),
        is: (_c: string, _v: null) => ((stamp = null), chain),
        maybeSingle: async () => ({ data: h.rows.has(key) ? { key, ...h.rows.get(key) } : null, error: null }),
        insert: async (row: { key: string; value: unknown }) => {
          if (row.key === h.failKey) return { error: { code: "08006", message: "connection failure" } }
          if (h.rows.has(row.key)) return { error: { code: "23505", message: "duplicate" } }
          h.rows.set(row.key, { value: row.value, updated_at: stampOf() })
          return { error: null }
        },
        update: (row: { value: unknown }) => ((patch = row), chain),
        apply: async () => {
          if (key === h.failKey) return { data: null, error: { code: "08006", message: "connection failure" } }
          const current = h.rows.get(key)
          if (!current || (stamp !== undefined && current.updated_at !== stamp)) return { data: [], error: null }
          h.rows.set(key, { value: patch!.value, updated_at: stampOf() })
          return { data: [{ key }], error: null }
        },
      }
      return chain
    },
  },
}))
// The readers' kept settings: the rows as this mock stores them, read again after every save.
vi.mock("@/lib/app-settings.js", async (orig) => {
  const real = await orig<typeof import("@/lib/app-settings.js")>()
  return {
    ...real,
    invalidateSettingsCache: () => {},
    settingsReadFailed: () => false,
    getAppSettings: async () => ({
      [real.VIDEO_ROUTE_TASK_TYPES_KEY]: h.rows.get(real.VIDEO_ROUTE_TASK_TYPES_KEY)?.value,
      [real.VIDEO_ROUTE_RETRY_KEY]: h.rows.get(real.VIDEO_ROUTE_RETRY_KEY)?.value,
    }),
  }
})
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: async () => h.admin }))

const { registerVideoRouteSwitchesRoutes, VIDEO_ROUTE_SWITCHES_AUDIT_TARGET } = await import("../admin-video-route-switches.js")
const { VIDEO_ROUTE_TASK_TYPES_KEY, videoRouteTakesTaskTypeHere } = await import("../../../lib/video-route-task-types.js")
const { VIDEO_ROUTE_RETRY_KEY, videoRouteRetryHere } = await import("../../../lib/video-route-retry.js")

const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const as = { "x-user": ADMIN }
const URL = "/v1/admin/video-routes/switches"
const SWITCHABLE = [{ model: "happywan", taskType: "edit" }, { model: "happywan-prime", taskType: "edit" }]
let app: FastifyInstance

beforeEach(async () => {
  h.rows.clear()
  h.audits = []
  h.admin = true
  h.failKey = null
  h.environments = [{ env: "production" }, { env: "staging" }]
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  registerVideoRouteSwitchesRoutes(app)
  await app.ready()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await app.close()
})

const put = (payload: unknown) => app.inject({ method: "PUT", url: URL, headers: as, payload: payload as Record<string, unknown> })

describe("/v1/admin/video-routes/switches", () => {
  it("is admin-only, both ways", async () => {
    expect((await app.inject({ method: "GET", url: URL })).statusCode).toBe(401)
    expect((await app.inject({ method: "PUT", url: URL, payload: { taskTypes: {}, retry: { environments: [] } } })).statusCode).toBe(401)
    h.admin = false
    expect((await app.inject({ method: "GET", url: URL, headers: as })).statusCode).toBe(403)
    expect((await put({ taskTypes: {}, retry: { environments: [] } })).statusCode).toBe(403)
    expect(h.rows.size).toBe(0)
  })

  it("GET with nothing saved: every switch off, the switchable pairs and the recorded environments", async () => {
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { taskTypes: {}, retry: { environments: [] }, switchable: SWITCHABLE, environments: ["production", "staging"] } })
  })

  it("GET reads a malformed row as never saved, as the readers do", async () => {
    h.rows.set(VIDEO_ROUTE_TASK_TYPES_KEY, { value: { happywan: { edit: { environments: "staging" } } }, updated_at: "t" })
    h.rows.set(VIDEO_ROUTE_RETRY_KEY, { value: ["staging"], updated_at: "t" })
    const { data } = (await app.inject({ method: "GET", url: URL, headers: as })).json()
    expect(data.taskTypes).toEqual({})
    expect(data.retry).toEqual({ environments: [] })
  })

  it("GET also lists an environment a saved row names that is not recorded, so it can be switched off", async () => {
    h.rows.set(VIDEO_ROUTE_RETRY_KEY, { value: { environments: ["preview"] }, updated_at: "t" })
    h.rows.set(VIDEO_ROUTE_TASK_TYPES_KEY, { value: { happywan: { edit: { environments: ["staging", "old-staging"] } } }, updated_at: "t" })
    const { data } = (await app.inject({ method: "GET", url: URL, headers: as })).json()
    expect(data.environments).toEqual(["production", "staging", "old-staging", "preview"])
  })

  it("PUT stores both rows, audit-logs the change, and answers the view", async () => {
    const res = await put({ taskTypes: { happywan: { edit: { environments: ["staging"] } } }, retry: { environments: ["staging", "production"] } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      data: {
        taskTypes: { happywan: { edit: { environments: ["staging"] } } },
        retry: { environments: ["production", "staging"] },
        switchable: SWITCHABLE,
        environments: ["production", "staging"],
      },
    })
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual({ happywan: { edit: { environments: ["staging"] } } })
    // Each environment once, in order.
    expect(h.rows.get(VIDEO_ROUTE_RETRY_KEY)?.value).toEqual({ environments: ["production", "staging"] })
    // Each row is audited as it lands.
    expect(h.audits).toHaveLength(2)
    for (const a of h.audits) {
      expect(a).toMatchObject({ admin_user_id: ADMIN, action: "update_video_route_switches", target_type: "app_setting", target_id: VIDEO_ROUTE_SWITCHES_AUDIT_TARGET })
    }
    expect(h.audits[0]!.payload).toEqual({ key: VIDEO_ROUTE_TASK_TYPES_KEY, before: null, after: { happywan: { edit: { environments: ["staging"] } } } })
    expect(h.audits[1]!.payload).toEqual({ key: VIDEO_ROUTE_RETRY_KEY, before: null, after: { environments: ["production", "staging"] } })
  })

  it("a round trip: what a PUT saves is what GET answers and what this environment's readers read", async () => {
    expect(await videoRouteTakesTaskTypeHere("happywan-prime", "edit")).toBe(false)
    expect(await videoRouteRetryHere()).toBe(false)
    await put({ taskTypes: { "happywan-prime": { edit: { environments: ["staging", "staging"] } } }, retry: { environments: ["staging"] } })
    const { data } = (await app.inject({ method: "GET", url: URL, headers: as })).json()
    expect(data.taskTypes).toEqual({ "happywan-prime": { edit: { environments: ["staging"] } } })
    expect(data.retry).toEqual({ environments: ["staging"] })
    expect(await videoRouteTakesTaskTypeHere("happywan-prime", "edit")).toBe(true)
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
    expect(await videoRouteRetryHere()).toBe(true)
    // Switched off again: both rows saved empty, both readers off.
    await put({ taskTypes: {}, retry: { environments: [] } })
    expect(await videoRouteTakesTaskTypeHere("happywan-prime", "edit")).toBe(false)
    expect(await videoRouteRetryHere()).toBe(false)
    expect(h.audits).toHaveLength(4)
  })

  it.each([
    ["no body", undefined],
    ["taskTypes missing", { retry: { environments: [] } }],
    ["retry missing", { taskTypes: {} }],
    ["an unknown field", { taskTypes: {}, retry: { environments: [] }, extra: true }],
    ["environments not a list", { taskTypes: { happywan: { edit: { environments: "staging" } } }, retry: { environments: [] } }],
    ["an environment that is not a name", { taskTypes: { happywan: { edit: { environments: [3] } } }, retry: { environments: [] } }],
    ["an empty environment name", { taskTypes: {}, retry: { environments: [""] } }],
    ["a padded environment name", { taskTypes: {}, retry: { environments: [" staging"] } }],
    ["retry not an object", { taskTypes: {}, retry: ["staging"] }],
  ])("refuses %s before writing anything", async (_label, payload) => {
    const res = await put(payload)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(h.rows.size).toBe(0)
    expect(h.audits).toEqual([])
  })

  it.each([
    ["a model the route cannot be switched for", { "seedance-2-5": { edit: { environments: ["staging"] } } }],
    ["a task type that is not switchable", { happywan: { reference: { environments: ["staging"] } } }],
    ["a model that does not exist", { "not-a-model": { edit: { environments: [] } } }],
  ])("refuses %s, with the pairs it takes, before writing either row", async (_label, taskTypes) => {
    const res = await put({ taskTypes: { happywan: { edit: { environments: ["staging"] } }, ...taskTypes }, retry: { environments: ["staging"] } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("not_switchable")
    expect(res.json().error.message).toContain("happywan: edit")
    expect(h.rows.size).toBe(0)
    expect(h.audits).toEqual([])
  })

  it("a save over saved rows keeps each row's last value in the audit", async () => {
    await put({ taskTypes: { happywan: { edit: { environments: ["staging"] } } }, retry: { environments: [] } })
    await put({ taskTypes: { happywan: { edit: { environments: ["production", "staging"] } } }, retry: { environments: ["production"] } })
    expect(h.audits[2]!.payload).toEqual({
      key: VIDEO_ROUTE_TASK_TYPES_KEY,
      before: { happywan: { edit: { environments: ["staging"] } } },
      after: { happywan: { edit: { environments: ["production", "staging"] } } },
    })
    expect(h.audits[3]!.payload).toEqual({ key: VIDEO_ROUTE_RETRY_KEY, before: { environments: [] }, after: { environments: ["production"] } })
  })

  it("the second row failing: the first stays saved and audited, and the answer names which row was saved and which was not", async () => {
    h.failKey = VIDEO_ROUTE_RETRY_KEY
    const res = await put({ taskTypes: { happywan: { edit: { environments: ["staging"] } } }, retry: { environments: ["staging"] } })
    expect(res.statusCode).toBe(500)
    const { error } = res.json()
    expect(error).toMatchObject({ saved: [VIDEO_ROUTE_TASK_TYPES_KEY], notSaved: [VIDEO_ROUTE_RETRY_KEY] })
    expect(error.message).toMatch(/saved which runs the alternate route takes/i)
    expect(error.message).toMatch(/not the retry/i)
    // What landed is stored and audited; what did not is neither.
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual({ happywan: { edit: { environments: ["staging"] } } })
    expect(h.rows.has(VIDEO_ROUTE_RETRY_KEY)).toBe(false)
    expect(h.audits.map((a) => (a.payload as { key: string }).key)).toEqual([VIDEO_ROUTE_TASK_TYPES_KEY])
    // And GET shows exactly that.
    const { data } = (await app.inject({ method: "GET", url: URL, headers: as })).json()
    expect(data.taskTypes).toEqual({ happywan: { edit: { environments: ["staging"] } } })
    expect(data.retry).toEqual({ environments: [] })
  })

  it("a row holding a pair this build does not know: GET leaves it out, a save that changes only the retry succeeds, and the pair is kept", async () => {
    const stored = { happywan: { edit: { environments: ["staging"] } }, "wan-9": { edit: { environments: ["production"] } } }
    h.rows.set(VIDEO_ROUTE_TASK_TYPES_KEY, { value: stored, updated_at: "t" })
    const { data } = (await app.inject({ method: "GET", url: URL, headers: as })).json()
    expect(data.taskTypes).toEqual({ happywan: { edit: { environments: ["staging"] } } })
    const res = await put({ taskTypes: data.taskTypes, retry: { environments: ["staging"] } })
    expect(res.statusCode).toBe(200)
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual(stored)
    expect(h.rows.get(VIDEO_ROUTE_RETRY_KEY)?.value).toEqual({ environments: ["staging"] })
    expect(h.audits[0]!.payload).toEqual({ key: VIDEO_ROUTE_TASK_TYPES_KEY, before: stored, after: stored })
    // A pair the page does change is written, the unknown one still kept beside it.
    expect((await put({ taskTypes: { happywan: { edit: { environments: [] } } }, retry: { environments: ["staging"] } })).statusCode).toBe(200)
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual({ happywan: { edit: { environments: [] } }, "wan-9": { edit: { environments: ["production"] } } })
  })

  it("a page that still sends such a pair back as it was saved: accepted and kept; one that changes it: refused, nothing written", async () => {
    const stored = { "wan-9": { edit: { environments: ["production"] } } }
    h.rows.set(VIDEO_ROUTE_TASK_TYPES_KEY, { value: stored, updated_at: "t" })
    expect((await put({ taskTypes: stored, retry: { environments: ["staging"] } })).statusCode).toBe(200)
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual(stored)
    h.audits = []
    const changed = await put({ taskTypes: { "wan-9": { edit: { environments: ["production", "staging"] } } }, retry: { environments: [] } })
    expect(changed.statusCode).toBe(400)
    expect(changed.json().error.code).toBe("not_switchable")
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual(stored)
    expect(h.rows.get(VIDEO_ROUTE_RETRY_KEY)?.value).toEqual({ environments: ["staging"] })
    expect(h.audits).toEqual([])
  })

  it.each([
    ["a switch", { taskTypes: { happywan: { edit: { environments: ["staging", "preview"] } } }, retry: { environments: [] } }],
    ["the retry", { taskTypes: {}, retry: { environments: ["preview"] } }],
  ])("refuses an environment no engine recorded on %s, naming it, before writing either row", async (_label, payload) => {
    const res = await put(payload)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(res.json().error.message).toContain('"preview"')
    expect(h.rows.size).toBe(0)
    expect(h.audits).toEqual([])
  })

  it("keeps an environment no engine recorded where its entry already lists it, so it can be kept or unticked", async () => {
    h.rows.set(VIDEO_ROUTE_TASK_TYPES_KEY, { value: { happywan: { edit: { environments: ["old-staging", "staging"] } } }, updated_at: "t" })
    h.rows.set(VIDEO_ROUTE_RETRY_KEY, { value: { environments: ["preview"] }, updated_at: "t" })
    const kept = await put({ taskTypes: { happywan: { edit: { environments: ["old-staging", "staging"] } } }, retry: { environments: ["preview"] } })
    expect(kept.statusCode).toBe(200)
    // Listed on one entry is not listed on another.
    const elsewhere = await put({ taskTypes: { happywan: { edit: { environments: ["old-staging"] } }, "happywan-prime": { edit: { environments: ["old-staging"] } } }, retry: { environments: [] } })
    expect(elsewhere.statusCode).toBe(400)
    expect(elsewhere.json().error.message).toContain('"old-staging"')
    const unticked = await put({ taskTypes: { happywan: { edit: { environments: ["staging"] } } }, retry: { environments: [] } })
    expect(unticked.statusCode).toBe(200)
    expect(h.rows.get(VIDEO_ROUTE_TASK_TYPES_KEY)?.value).toEqual({ happywan: { edit: { environments: ["staging"] } } })
    expect(h.rows.get(VIDEO_ROUTE_RETRY_KEY)?.value).toEqual({ environments: [] })
  })

  it("refuses \"local\" (what a process with no environment name calls itself), even where it is recorded", async () => {
    h.environments = [...h.environments, { env: "local" }]
    for (const payload of [
      { taskTypes: { happywan: { edit: { environments: ["local"] } } }, retry: { environments: [] } },
      { taskTypes: {}, retry: { environments: ["local"] } },
    ]) {
      const res = await put(payload)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
      expect(res.json().error.message).toContain('"local"')
    }
    expect(h.rows.size).toBe(0)
    // A row that already lists it (saved before this rule) never locks the page: kept, or unticked.
    h.rows.set(VIDEO_ROUTE_RETRY_KEY, { value: { environments: ["local", "staging"] }, updated_at: "t" })
    expect((await put({ taskTypes: {}, retry: { environments: ["local", "staging"] } })).statusCode).toBe(200)
    expect((await put({ taskTypes: {}, retry: { environments: ["staging"] } })).statusCode).toBe(200)
    expect(h.rows.get(VIDEO_ROUTE_RETRY_KEY)?.value).toEqual({ environments: ["staging"] })
  })

  it("the first row failing: nothing is saved or audited, and the answer says so", async () => {
    h.failKey = VIDEO_ROUTE_TASK_TYPES_KEY
    const res = await put({ taskTypes: { happywan: { edit: { environments: ["staging"] } } }, retry: { environments: ["staging"] } })
    expect(res.statusCode).toBe(500)
    expect(res.json().error).toMatchObject({ saved: [], notSaved: [VIDEO_ROUTE_TASK_TYPES_KEY, VIDEO_ROUTE_RETRY_KEY] })
    expect(res.json().error.message).toMatch(/nothing was saved/i)
    expect(h.rows.size).toBe(0)
    expect(h.audits).toEqual([])
  })
})
