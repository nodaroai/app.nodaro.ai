import { beforeEach, describe, expect, it, vi } from "vitest"

const rpc = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ error: null as { message: string } | null })))
vi.mock("@/lib/supabase.js", () => ({ supabase: { rpc } }))

import { countUniqueVisitor, periodsOf, visitorTextOf } from "../unique.js"
import type { StepRedis } from "../step-store.js"

/** An in-memory Redis with the two commands the count sends; it keeps each key's lifetime. */
function fakeRedis() {
  const strings = new Map<string, string>()
  const ttls = new Map<string, number>()
  const client = {
    async set(key: string, value: string, _ex: "EX", seconds: number, mode: "NX" | "XX") {
      if (strings.has(key) === (mode === "NX")) return null
      strings.set(key, value)
      ttls.set(key, seconds)
      return "OK"
    },
    async get(key: string) {
      return strings.get(key) ?? null
    },
  }
  return { client: client as unknown as StepRedis, strings, ttls }
}

const bumps = () => rpc.mock.calls.filter(([fn]) => fn === "bump_site_unique").map(([, args]) => args)

beforeEach(() => {
  rpc.mockClear()
  rpc.mockImplementation(async () => ({ error: null }))
})

describe("periodsOf", () => {
  it("is the UTC week from its Monday and the UTC month", () => {
    // 2 Dec 2026 is a Wednesday.
    expect(periodsOf("2026-12-02")).toEqual([
      { period: "week", start: "2026-11-30", endsAt: Date.parse("2026-12-07T00:00:00.000Z") },
      { period: "month", start: "2026-12-01", endsAt: Date.parse("2027-01-01T00:00:00.000Z") },
    ])
    // A Sunday belongs to the week of the Monday before it; a Monday starts its own.
    expect(periodsOf("2026-12-06")[0]?.start).toBe("2026-11-30")
    expect(periodsOf("2026-12-07")[0]?.start).toBe("2026-12-07")
    expect(periodsOf("not a day")).toEqual([])
  })
})

describe("visitorTextOf", () => {
  it("is the network and what the browser sends by default, each on its own line", () => {
    expect(visitorTextOf("2001:db8:1:2::/64", { userAgent: "UA", acceptLanguage: "he,en", platform: '"macOS"', mobile: "?0" })).toBe(
      '2001:db8:1:2::/64\nUA\nhe,en\n"macOS"\n?0',
    )
    expect(visitorTextOf("203.0.113.7", {})).toBe("203.0.113.7\n\n\n\n")
  })
})

describe("countUniqueVisitor", () => {
  const now = Date.parse("2026-12-02T10:00:00.000Z")

  it("counts a browser once in its week and once in its month, however often it comes", async () => {
    const { client } = fakeRedis()
    expect(await countUniqueVisitor(client, "production", "2026-12-02", "a", now)).toEqual([])
    await countUniqueVisitor(client, "production", "2026-12-02", "a", now)
    await countUniqueVisitor(client, "production", "2026-12-04", "a", now)
    expect(bumps()).toEqual([
      { p_period: "week", p_start_day: "2026-11-30", p_env: "production", p_day: "2026-12-02" },
      { p_period: "month", p_start_day: "2026-12-01", p_env: "production", p_day: "2026-12-02" },
    ])
  })

  it("counts another browser, and the same one again in the next week but not again in the same month", async () => {
    const { client } = fakeRedis()
    await countUniqueVisitor(client, "production", "2026-12-02", "a", now)
    await countUniqueVisitor(client, "production", "2026-12-02", "b", now)
    await countUniqueVisitor(client, "production", "2026-12-08", "a", now)
    expect(bumps().map((b) => `${(b as { p_period: string }).p_period}:${(b as { p_start_day: string }).p_start_day}`)).toEqual([
      "week:2026-11-30", "month:2026-12-01", "week:2026-11-30", "month:2026-12-01", "week:2026-12-07",
    ])
  })

  it("keeps staging apart from production", async () => {
    const { client } = fakeRedis()
    await countUniqueVisitor(client, "production", "2026-12-02", "a", now)
    await countUniqueVisitor(client, "staging", "2026-12-02", "a", now)
    expect(bumps()).toHaveLength(4)
  })

  it("makes one salt per period, kept in Redis only until a day after the period ends, and no key holds the visitor's text", async () => {
    const { client, strings, ttls } = fakeRedis()
    await countUniqueVisitor(client, "production", "2026-12-02", "203.0.113.7\nUA", now)
    const keys = [...strings.keys()]
    expect(keys.filter((k) => k.includes(":usalt:"))).toEqual(["step:production:usalt:week:2026-11-30", "step:production:usalt:month:2026-12-01"])
    expect(keys.some((k) => k.includes("203.0.113.7") || k.includes("UA"))).toBe(false)
    // The week ends on 7 Dec 00:00 UTC: 4 days and 14 hours away, plus a day.
    expect(ttls.get("step:production:usalt:week:2026-11-30")).toBe(4 * 86_400 + 14 * 3_600 + 86_400)
    expect(ttls.get("step:production:usalt:month:2026-12-01")).toBe(29 * 86_400 + 14 * 3_600 + 86_400)
    // A browser's key in the week is not its key in the month.
    const mark = (period: string) => keys.find((k) => k.startsWith(`step:production:u:${period}:`))!.split(":").at(-1)
    expect(mark("week")).not.toBe(mark("month"))
  })

  it("says so when a count cannot be stored, and still counts the other period", async () => {
    const { client } = fakeRedis()
    rpc.mockImplementationOnce(async () => ({ error: { message: "no table" } }))
    expect(await countUniqueVisitor(client, "production", "2026-12-02", "a", now)).toEqual(["no table"])
    expect(bumps()).toHaveLength(2)
  })

  it("rejects when Redis fails, so nothing is counted", async () => {
    const client = { set: async () => { throw new Error("redis down") }, get: async () => null } as unknown as StepRedis
    await expect(countUniqueVisitor(client, "production", "2026-12-02", "a", now)).rejects.toThrow()
    expect(bumps()).toEqual([])
  })
})
