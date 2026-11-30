import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ enabled: true, env: "production", schedules: [] as [string, unknown][] }))

vi.mock("../../../lib/supabase.js", () => ({ supabase: {} }))
vi.mock("../../../lib/redis-lease.js", () => ({ acquireLease: async () => null, releaseLease: async () => true, renewLease: async () => true }))
vi.mock("node-cron", () => ({ default: { schedule: (at: string, _fn: unknown, options: unknown) => h.schedules.push([at, options]) } }))
vi.mock("../../../lib/config.js", async (original) => ({ ...(await original<Record<string, unknown>>()), scheduleTriggersEnabled: () => h.enabled }))
vi.mock("../../../lib/runtime-env.js", async (original) => ({ ...(await original<Record<string, unknown>>()), getRuntimeEnv: () => h.env }))

const { beginCounting, runAnalytics, runTonight, startAnalyticsCron } = await import("../cron.js")
const { leased } = await import("../lease.js")
const { nightlySteps } = await import("../nightly-steps.js")

const REPORT = { id: "run-1", status: "ok" as const, steps: [] }
const NOW = Date.parse("2026-11-28T02:30:00Z")

const HOUR = 3_600_000

function deps(taken: Record<string, boolean> = {}) {
  const acquired: string[] = []
  const released: string[] = []
  const kept: [string, number][] = []
  return {
    acquired, released, kept,
    run: vi.fn(async (_steps: unknown, _log: unknown, _startedBy: unknown) => REPORT),
    steps: () => [],
    acquire: vi.fn(async (key: string) => { acquired.push(key); return Object.entries(taken).some(([part, is]) => is && key.includes(part)) ? null : "token" }),
    release: vi.fn(async (key: string) => { released.push(key); return true }),
    renew: vi.fn(async (key: string, _token: string, ms: number) => { kept.push([key, ms]); return true }),
    every: () => () => {},
  }
}

beforeEach(() => {
  h.enabled = true
  h.env = "production"
  h.schedules.length = 0
})

describe("tonight's run", () => {
  it("runs once a night on one process", async () => {
    const d = deps()
    expect(await runTonight(NOW, d)).toBe(REPORT)
    expect(d.acquired[0]).toContain("night:2026-11-28")
    expect(d.run.mock.calls[0]![2]).toBe("schedule")
    expect(await runTonight(NOW, deps({ "night:": true }))).toBeNull()
  })

  it("keeps the night once it was made, so no process makes it again", async () => {
    const d = deps()
    await runTonight(NOW, d)
    expect(d.kept).toEqual([[expect.stringContaining("night:2026-11-28"), 20 * HOUR]])
    expect(d.released).toEqual([expect.stringContaining("running")])
  })

  it("leaves the night to a later look when it could not start, or failed to", async () => {
    const busy = deps({ running: true })
    expect(await runTonight(NOW, busy)).toBeNull()
    expect(busy.kept).toEqual([])
    expect(busy.released).toEqual([expect.stringContaining("night:")])
    const down = { ...deps(), run: vi.fn(async () => { throw new Error("no database") }) }
    await expect(runTonight(NOW, down)).rejects.toThrow("no database")
    expect(down.kept).toEqual([])
    expect(down.released).toHaveLength(2)
  })

  it.each([
    ["a staging that shares the database", false, "staging"],
    ["somebody's own machine, where schedules fire", true, "local"],
    ["a production whose schedules are off", false, "production"],
  ])("does not run on %s, by hand neither", async (_where, enabled, env) => {
    h.enabled = enabled
    h.env = env
    const d = deps()
    expect(await runTonight(NOW, d)).toBeNull()
    expect(await runAnalytics("admin", d)).toBeNull()
    expect(d.run).not.toHaveBeenCalled()
    expect(d.acquired).toEqual([])
  })

  it("does not run beside one that is running", async () => {
    const taken = vi.fn()
    const d = { ...deps({ running: true }), taken }
    expect(await runAnalytics("admin", d)).toBeNull()
    expect(d.run).not.toHaveBeenCalled()
    expect(taken).not.toHaveBeenCalled()
  })

  it("says once that its place is taken, before it begins", async () => {
    const order: string[] = []
    const d = { ...deps(), taken: () => void order.push("taken"), run: vi.fn(async () => { order.push("ran"); return REPORT }) }
    await runAnalytics("admin", d)
    expect(order).toEqual(["taken", "ran"])
    order.length = 0
    await runTonight(NOW, d)
    expect(order).toEqual(["taken", "ran"])
  })

  it("gives its place back when it ends, also when it fails", async () => {
    const d = { ...deps(), run: vi.fn(async () => { throw new Error("boom") }) }
    await expect(runAnalytics("admin", d)).rejects.toThrow("boom")
    expect(d.released).toHaveLength(1)
  })

  it("is set for the night, by UTC, and looked for again until the morning", () => {
    // Nothing is said to the database from here.
    h.env = "staging"
    startAnalyticsCron()
    expect(h.schedules).toEqual([["30 2 * * *", { timezone: "UTC" }], ["*/30 3-7 * * *", { timezone: "UTC" }]])
  })
})

describe("that days are counted here", () => {
  it("is said as the server starts, so what is deleted before the first night is kept for it, and only where they are", async () => {
    const begin = vi.fn(async () => {})
    await beginCounting(begin)
    expect(begin).toHaveBeenCalledTimes(1)
    h.env = "staging"
    await beginCounting(begin)
    expect(begin).toHaveBeenCalledTimes(1)
  })

  it("does not stop the server when it cannot be said", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(beginCounting(async () => { throw new Error("no table yet") })).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith("[analytics] no table yet")
    warn.mockRestore()
  })
})

describe("work one process does at a time", () => {
  it("keeps its place while it goes on, for minutes at a time, so a process that died gives it up", async () => {
    const d = deps()
    let renew: () => void = () => {}
    const stopped = vi.fn()
    const every = (_ms: number, call: () => void) => { renew = call; return stopped }
    const done = await leased("k", async () => { renew(); return 7 }, () => null, { ...d, every })
    expect(done).toEqual({ value: 7 })
    expect(d.acquire).toHaveBeenCalledWith("k", 10 * 60_000)
    expect(d.kept).toEqual([["k", 10 * 60_000]])
    expect(stopped).toHaveBeenCalledTimes(1)
    expect(d.released).toEqual(["k"])
  })

  it("goes on when a renewal does not get through", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const d = { ...deps(), renew: vi.fn(async () => { throw new Error("redis is down") }) }
    const every = (_ms: number, call: () => void) => { call(); return () => {} }
    expect(await leased("k", async () => 1, () => null, { ...d, every })).toEqual({ value: 1 })
    await Promise.resolve()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("redis is down"))
    warn.mockRestore()
  })

  it("stops renewing and gives its place back when it fails", async () => {
    const d = deps()
    const stopped = vi.fn()
    await expect(leased("k", async () => { throw new Error("boom") }, () => HOUR, { ...d, every: () => stopped })).rejects.toThrow("boom")
    expect(stopped).toHaveBeenCalledTimes(1)
    expect(d.kept).toEqual([])
    expect(d.released).toEqual(["k"])
  })
})

describe("the steps of a night", () => {
  const steps = nightlySteps(() => NOW)
  const at = (name: string) => steps.findIndex((s) => s.name === name)

  it("come in an order each can rely on", () => {
    expect(steps.map((s) => s.name)).toEqual(["money", "days", "numbers", "checks", "recordings", "segments", "accounts", "forget", "warehouse", "old"])
    // Nobody is forgotten by a list that was not made tonight.
    expect(steps.find((s) => s.name === "forget")!.needs).toEqual(["accounts"])
    for (const step of steps) for (const need of step.needs ?? []) expect(at(need), `${step.name} needs ${need}`).toBeLessThan(at(step.name))
  })

  it("read the recording tool on the night's own run only: it answers for the hours before it is asked", async () => {
    const { config } = await import("../../../lib/config.js")
    const was = config.CLARITY_EXPORT_TOKEN
    Object.assign(config, { CLARITY_EXPORT_TOKEN: "token" })
    const off = (startedBy: "schedule" | "admin") => nightlySteps(() => NOW, startedBy).find((s) => s.name === "recordings")!.off!()
    expect(off("schedule")).toBeNull()
    expect(off("admin")).toContain("night's own run")
    Object.assign(config, { CLARITY_EXPORT_TOKEN: was })
  })

  it("are off, with the reason, where there is nothing to work with", () => {
    const reasons = Object.fromEntries(steps.map((s) => [s.name, s.off?.() ?? null]))
    expect(reasons.money).toContain("payment")
    expect(reasons.recordings).toContain("token")
    for (const name of ["accounts", "forget", "warehouse"]) expect(reasons[name], name).toContain("warehouse")
    expect(reasons.days).toBeNull()
    expect(reasons.numbers).toBeNull()
  })
})
