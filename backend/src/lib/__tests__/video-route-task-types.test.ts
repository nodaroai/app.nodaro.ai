/**
 * The alternate route's switch per model and task type, per environment
 * (`video_route_task_types`): `{ [model]: { [taskType]: { environments } } }`.
 * No row: the route takes no switchable task type anywhere. A row lists the
 * environments, by the name this environment calls itself (`getRuntimeEnv()`),
 * where the route takes that one pair. Read through the kept settings; never
 * throws; a malformed row is off with one warning.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  rows: [] as Array<{ key: string; value: unknown }>,
  error: null as { message: string } | null,
  throws: false,
  reads: 0,
}))

vi.mock("../supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const c: Record<string, unknown> = {}
      for (const m of ["select", "eq"]) c[m] = () => c
      // The settings version (app-settings-version.ts): unreadable here, so the kept copy's TTL decides.
      c.maybeSingle = async () => ({ data: null, error: null })
      c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        if (table !== "app_settings") return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        h.reads += 1
        if (h.throws) return Promise.reject(new Error("socket hang up")).then(resolve, reject)
        return Promise.resolve(h.error ? { data: null, error: h.error } : { data: h.rows, error: null }).then(resolve, reject)
      }
      return c
    },
  },
}))

const { invalidateSettingsCache } = await import("../app-settings.js")
const { VIDEO_ROUTE_TASK_TYPES_KEY, parseVideoRouteTaskTypes, videoRouteTakesTaskTypeHere } = await import("../video-route-task-types.js")

/** This process calls itself `name` (an empty `RUNTIME_ENV`, so a value set in the shell cannot win). */
function environmentIs(name: string): void {
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", name)
}

function row(value: unknown): Array<{ key: string; value: unknown }> {
  return [{ key: VIDEO_ROUTE_TASK_TYPES_KEY, value }]
}

beforeEach(() => {
  h.rows = []
  h.error = null
  h.throws = false
  h.reads = 0
  invalidateSettingsCache()
  environmentIs("staging")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("video_route_task_types", () => {
  it("is the row the admin route writes", () => {
    expect(VIDEO_ROUTE_TASK_TYPES_KEY).toBe("video_route_task_types")
  })

  it("no row: false for every pair", async () => {
    for (const [model, taskType] of [["happywan", "edit"], ["happywan-prime", "edit"], ["seedance-2-5", "reference"]] as const) {
      expect(await videoRouteTakesTaskTypeHere(model, taskType)).toBe(false)
    }
  })

  it("a row listing this environment: true for exactly that model and task type", async () => {
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(true)
    expect(await videoRouteTakesTaskTypeHere("happywan", "reference")).toBe(false)
    expect(await videoRouteTakesTaskTypeHere("happywan-prime", "edit")).toBe(false)
    expect(await videoRouteTakesTaskTypeHere("seedance-2-5", "edit")).toBe(false)
  })

  it("another environment listed: false here", async () => {
    h.rows = row({ happywan: { edit: { environments: ["production"] } } })
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production")
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(true)
  })

  it("each environment answers for itself from one row", async () => {
    h.rows = row({ "happywan-prime": { edit: { environments: ["staging", "production"] } }, happywan: { edit: { environments: ["staging"] } } })
    environmentIs("production")
    expect(await videoRouteTakesTaskTypeHere("happywan-prime", "edit")).toBe(true)
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
  })

  it("RUNTIME_ENV names this environment ahead of the Railway name, as every routed run's stamp does", async () => {
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    vi.stubEnv("RUNTIME_ENV", "production")
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
  })

  it("no environment name: false, even for a row that lists the name an unnamed process calls itself", async () => {
    vi.stubEnv("RUNTIME_ENV", "")
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
    h.rows = row({ happywan: { edit: { environments: ["local", "staging", "production"] } } })
    await expect(videoRouteTakesTaskTypeHere("happywan", "edit")).resolves.toBe(false)
  })

  it("taskType undefined: false, the row not even read", async () => {
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    expect(await videoRouteTakesTaskTypeHere("happywan", undefined)).toBe(false)
    expect(h.reads).toBe(0)
  })

  it("a name an object has of its own (constructor, __proto__) matches nothing", async () => {
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    expect(await videoRouteTakesTaskTypeHere("constructor", "edit")).toBe(false)
    expect(await videoRouteTakesTaskTypeHere("happywan", "constructor")).toBe(false)
    expect(await videoRouteTakesTaskTypeHere("__proto__", "edit")).toBe(false)
    expect(await videoRouteTakesTaskTypeHere("happywan", "toString")).toBe(false)
  })

  it.each([
    ["not an object", "on"],
    ["an array", [{ happywan: { edit: { environments: ["staging"] } } }]],
    ["a model that is not an object", { happywan: true }],
    ["a task type that is not an object", { happywan: { edit: ["staging"] } }],
    ["environments not a list", { happywan: { edit: { environments: "staging" } } }],
    ["an environment that is not a name", { happywan: { edit: { environments: ["staging", 7] } } }],
    ["environments missing", { happywan: { edit: {} } }],
  ])("a malformed row (%s): false for every pair and one warning, never a throw", async (_label, value) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    h.rows = row(value)
    await expect(videoRouteTakesTaskTypeHere("happywan", "edit")).resolves.toBe(false)
    await expect(videoRouteTakesTaskTypeHere("happywan-prime", "edit")).resolves.toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain(VIDEO_ROUTE_TASK_TYPES_KEY)
  })

  it("a malformed row does not turn a well-formed one off: the next read of the rows is judged again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.rows = row({ happywan: { edit: { environments: "staging" } } })
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    invalidateSettingsCache()
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(true)
  })

  it("a read that answers an error: false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    h.error = { message: "timeout" }
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
  })

  it("a read that throws: false, and never throws itself", async () => {
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    h.throws = true
    await expect(videoRouteTakesTaskTypeHere("happywan", "edit")).resolves.toBe(false)
  })

  it("goes through the kept settings: one read of the rows for many answers", async () => {
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    for (let i = 0; i < 5; i += 1) expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(true)
    expect(h.reads).toBe(1)
  })

  it("a save is seen at once by the process that made it", async () => {
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(false)
    h.rows = row({ happywan: { edit: { environments: ["staging"] } } })
    invalidateSettingsCache()
    expect(await videoRouteTakesTaskTypeHere("happywan", "edit")).toBe(true)
  })
})

describe("parseVideoRouteTaskTypes", () => {
  it("keeps a well-formed row as it is, extra fields of an entry left out", () => {
    const warn = vi.fn()
    expect(parseVideoRouteTaskTypes({ happywan: { edit: { environments: ["staging"], note: "x" } } }, warn)).toEqual({
      happywan: { edit: { environments: ["staging"] } },
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it("no row (undefined or null): never saved, no warning", () => {
    const warn = vi.fn()
    expect(parseVideoRouteTaskTypes(undefined, warn)).toBeNull()
    expect(parseVideoRouteTaskTypes(null, warn)).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  it("a malformed row: null and one warning", () => {
    const warn = vi.fn()
    expect(parseVideoRouteTaskTypes({ happywan: { edit: { environments: [1] } } }, warn)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
