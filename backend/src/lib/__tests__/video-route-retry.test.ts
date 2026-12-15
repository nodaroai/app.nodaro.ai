/**
 * The retry on the default supplier, per environment (`video_route_retry`):
 * `{ environments: string[] }`. No row: it runs nowhere. A row lists the
 * environments, by the name this environment calls itself (`getRuntimeEnv()`,
 * the name every routed run's stamp carries), where it runs. Read through the
 * kept settings; never throws; a malformed row is off with one warning.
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
const { VIDEO_ROUTE_RETRY_KEY, parseVideoRouteRetry, videoRouteRetryHere } = await import("../video-route-retry.js")

/** This process calls itself `name` (an empty `RUNTIME_ENV`, so a value set in the shell cannot win). */
function environmentIs(name: string): void {
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", name)
}

function row(value: unknown): Array<{ key: string; value: unknown }> {
  return [{ key: VIDEO_ROUTE_RETRY_KEY, value }]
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

describe("video_route_retry", () => {
  it("is the row the admin route writes", () => {
    expect(VIDEO_ROUTE_RETRY_KEY).toBe("video_route_retry")
  })

  it("no row: the retry runs nowhere", async () => {
    expect(await videoRouteRetryHere()).toBe(false)
    environmentIs("production")
    expect(await videoRouteRetryHere()).toBe(false)
  })

  it("a row listing this environment: true", async () => {
    h.rows = row({ environments: ["staging"] })
    expect(await videoRouteRetryHere()).toBe(true)
  })

  it("another environment listed: false here", async () => {
    h.rows = row({ environments: ["production"] })
    expect(await videoRouteRetryHere()).toBe(false)
  })

  it("an empty list: false everywhere", async () => {
    h.rows = row({ environments: [] })
    expect(await videoRouteRetryHere()).toBe(false)
  })

  it("RUNTIME_ENV names this environment ahead of the Railway name, as every routed run's stamp does", async () => {
    h.rows = row({ environments: ["staging"] })
    vi.stubEnv("RUNTIME_ENV", "production")
    expect(await videoRouteRetryHere()).toBe(false)
  })

  it("no environment name: false, even for a row that lists the name an unnamed process calls itself", async () => {
    vi.stubEnv("RUNTIME_ENV", "")
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
    h.rows = row({ environments: ["local", "staging", "production"] })
    await expect(videoRouteRetryHere()).resolves.toBe(false)
  })

  it.each([
    ["not an object", "staging"],
    ["a bare list", ["staging"]],
    ["environments not a list", { environments: "staging" }],
    ["an environment that is not a name", { environments: ["staging", null] }],
    ["environments missing", {}],
  ])("a malformed row (%s): false and one warning, never a throw", async (_label, value) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    h.rows = row(value)
    await expect(videoRouteRetryHere()).resolves.toBe(false)
    await expect(videoRouteRetryHere()).resolves.toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain(VIDEO_ROUTE_RETRY_KEY)
  })

  it("a read that answers an error: false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.rows = row({ environments: ["staging"] })
    h.error = { message: "timeout" }
    expect(await videoRouteRetryHere()).toBe(false)
  })

  it("a read that throws: false, and never throws itself", async () => {
    h.rows = row({ environments: ["staging"] })
    h.throws = true
    await expect(videoRouteRetryHere()).resolves.toBe(false)
  })

  it("goes through the kept settings: one read of the rows for many answers", async () => {
    h.rows = row({ environments: ["staging"] })
    for (let i = 0; i < 5; i += 1) expect(await videoRouteRetryHere()).toBe(true)
    expect(h.reads).toBe(1)
  })

  it("the two switches are separate rows: one never turns the other on", async () => {
    h.rows = [{ key: "video_route_task_types", value: { happywan: { edit: { environments: ["staging"] } } } }]
    expect(await videoRouteRetryHere()).toBe(false)
  })

  it("a save is seen at once by the process that made it", async () => {
    expect(await videoRouteRetryHere()).toBe(false)
    h.rows = row({ environments: ["staging"] })
    invalidateSettingsCache()
    expect(await videoRouteRetryHere()).toBe(true)
  })
})

describe("parseVideoRouteRetry", () => {
  it("keeps a well-formed row, extra fields left out", () => {
    const warn = vi.fn()
    expect(parseVideoRouteRetry({ environments: ["staging", "production"], note: "x" }, warn)).toEqual({ environments: ["staging", "production"] })
    expect(warn).not.toHaveBeenCalled()
  })

  it("no row (undefined or null): never saved, no warning", () => {
    const warn = vi.fn()
    expect(parseVideoRouteRetry(undefined, warn)).toBeNull()
    expect(parseVideoRouteRetry(null, warn)).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  it("a malformed row: null and one warning", () => {
    const warn = vi.fn()
    expect(parseVideoRouteRetry({ environments: [1] }, warn)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
