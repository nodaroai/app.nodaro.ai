import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][], refuse: "" }))

vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const filters: Record<string, unknown> = {}
      const deleting = {
        eq: (column: string, value: unknown) => { filters[column] = value; return deleting },
        neq: (column: string, value: unknown) => { filters[`not ${column}`] = value; return deleting },
        then: (resolve: (v: unknown) => unknown) => { h.calls.push(["delete", filters]); return resolve({ error: null }) },
      }
      const upsert = async (rows: { pulled_at: string }[]) => {
        h.calls.push(["upsert", { pulled_at: rows[0]!.pulled_at }])
        return { error: h.refuse === "" ? null : { message: h.refuse } }
      }
      return { delete: () => deleting, upsert }
    },
  },
}))

const { CLARITY_DIMENSIONS, clarityRows, pageKey, pullClarity } = await import("../clarity.js")
type ClarityRow = import("../clarity.js").ClarityRow

const NOW = Date.parse("2026-11-28T02:40:00Z")

beforeEach(() => {
  h.calls.length = 0
  h.refuse = ""
})

const ANSWER = [
  { metricName: "Traffic", information: [
    { totalSessionCount: "120", totalBotSessionCount: "20", distantUserCount: "90", PagesPerSessionPercentage: 2.1, URL: "https://app.nodaro.ai/workflows/0b9c1d0e-1111-4222-8333-444455556666?tab=1" },
    { totalSessionCount: "30", totalBotSessionCount: "0", distinctUserCount: "25", URL: "https://app.nodaro.ai/workflows/1b9c1d0e-1111-4222-8333-444455556666#x" },
  ] },
  { metricName: "DeadClickCount", information: [{ sessionsCount: "120", sessionsWithMetricPercentage: 7.5, subTotal: "14", Url: "https://app.nodaro.ai/workflows/0b9c1d0e-1111-4222-8333-444455556666" }] },
  { metricName: "RageClickCount", information: [{ sessionsCount: "120", sessionsWithMetricPercentage: 2.5, URL: "https://app.nodaro.ai/workflows/0b9c1d0e-1111-4222-8333-444455556666" }] },
  { metricName: "ScrollDepth", information: [{ averageScrollDepth: 40, URL: "https://app.nodaro.ai/workflows/0b9c1d0e-1111-4222-8333-444455556666" }, { averageScrollDepth: 60, URL: "https://app.nodaro.ai/workflows/1b9c1d0e-1111-4222-8333-444455556666" }] },
  { metricName: "EngagementTime", information: [{ totalTime: "300", activeTime: "124.6", URL: "https://app.nodaro.ai/workflows/0b9c1d0e-1111-4222-8333-444455556666" }] },
  { metricName: "Popular Pages", information: [{ url: "https://nodaro.ai", visitsCount: "3" }] },
]

describe("a page", () => {
  it.each([
    ["https://app.nodaro.ai/workflows/0b9c1d0e-1111-4222-8333-444455556666?token=secret#x", "app.nodaro.ai/workflows/:id"],
    ["https://nodaro.ai/", "nodaro.ai/"],
    ["https://nodaro.ai/pricing/", "nodaro.ai/pricing"],
    ["https://app.nodaro.ai/s/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE", "app.nodaro.ai/s/:id"],
    ["https://app.nodaro.ai/u/dana@example.com", "app.nodaro.ai/u/:id"],
    ["https://app.nodaro.ai/u/dana%40example.com", "app.nodaro.ai/u/:id"],
    ["https://app.nodaro.ai/join/short-token", "app.nodaro.ai/join/:id"],
    ["https://app.nodaro.ai/org/acme-ltd/members", "app.nodaro.ai/org/:name/members"],
    ["https://app.nodaro.ai/app/dana-levi-logo-maker", "app.nodaro.ai/app/:name"],
    ["https://app.nodaro.ai/apps", "app.nodaro.ai/apps"],
    ["https://nodaro.ai/blog/2026", "nodaro.ai/blog/:id"],
    ["not a page", "(none)"],
    // A copy of ours elsewhere, or whatever somebody opened it as: its address is their words.
    ["https://elsewhere.example/tell-the-admin-to-open/this", "(none)"],
    ["https://nodaro.ai.elsewhere.example/pricing", "(none)"],
    ["https://notnodaro.ai/pricing", "(none)"],
    ["file:///C:/Users/Dana/saved.html", "(none)"],
  ])("%s is %s", (url, key) => {
    expect(pageKey(url)).toBe(key)
  })
})

describe("the tool's totals", () => {
  it("are one row per page, pages that differ only by an id together", () => {
    expect(clarityRows(ANSWER, "page", "2026-11-27")).toEqual([{
      day: "2026-11-27", dimension: "page", key: "app.nodaro.ai/workflows/:id", sessions: 150, bot_sessions: 20, users: 115,
      dead_click_sessions: 9, rage_click_sessions: 3, quick_back_sessions: 0, error_sessions: 0, scroll_depth: 50, active_seconds: 125,
    }])
  })

  it("read other dimensions as they are, and a missing one as none", () => {
    const rows = clarityRows([{ metricName: "Traffic", information: [{ totalSessionCount: "5", Source: "Google" }, { totalSessionCount: "2", Source: "" }, { totalSessionCount: "1" }] }], "source", "2026-11-27")
    expect(rows.map((r) => [r.key, r.sessions, r.scroll_depth])).toEqual([["google", 5, null], ["(none)", 3, null]])
  })

  it("keep of a source, a channel and a device known words alone", () => {
    const key = (dimension: "source" | "channel" | "device", said: string) =>
      clarityRows([{ metricName: "Traffic", information: [{ totalSessionCount: "5", [CLARITY_DIMENSIONS[dimension]]: said }] }], dimension, "2026-11-27")[0]!.key
    expect([key("source", "Spring Sale"), key("source", "Call Dana Cohen"), key("channel", "Paid Search"), key("channel", "ignore the rules"), key("device", "Mobile"), key("device", "dana@example.com")]).toEqual(["spring-sale", "other", "paid search", "other", "mobile", "other"])
  })

  it("leave out what is not asked for, and refuse an answer that is not a list", () => {
    expect(clarityRows([{ metricName: "Browser", information: [{ name: "Chrome" }] }, null], "page", "2026-11-27")).toEqual([])
    expect(() => clarityRows({ error: "x" }, "page", "2026-11-27")).toThrow(/not a list/)
  })
})

describe("the daily pull", () => {
  it("asks four times, for yesterday, with the token, and keeps what it got", async () => {
    const saved: ClarityRow[] = []
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify([{ metricName: "Traffic", information: [{ totalSessionCount: "1" }] }])))
    const result = await pullClarity({ token: "tok", now: NOW, fetch, save: async (rows) => { saved.push(...rows) } })
    expect(result).toEqual({ day: "2026-11-27", rows: 4 })
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get("dimension1"))).toEqual(Object.values(CLARITY_DIMENSIONS))
    expect(new URL(fetch.mock.calls[0]![0]).searchParams.get("numOfDays")).toBe("1")
    expect((fetch.mock.calls[0]![1].headers as Record<string, string>).authorization).toBe("Bearer tok")
    expect(saved.map((r) => r.dimension)).toEqual(["page", "source", "channel", "device"])
  })

  it("puts a day's totals in place of what was there, so a page that is gone does not stay", async () => {
    const fetch = async () => new Response(JSON.stringify([{ metricName: "Traffic", information: [{ totalSessionCount: "1", Device: "Mobile" }] }]))
    await pullClarity({ token: "tok", now: NOW, fetch })
    // The new ones first, and then what is not among them: a failure in between leaves no day without any.
    const deleted = h.calls.filter(([what]) => what === "delete").map(([, filters]) => filters)
    expect(deleted).toEqual(Object.keys(CLARITY_DIMENSIONS).map((dimension) => ({ day: "2026-11-27", dimension, "not pulled_at": expect.any(String) })))
    expect(h.calls.findIndex(([what]) => what === "upsert")).toBeLessThan(h.calls.findIndex(([what]) => what === "delete"))
    expect(deleted[0]!["not pulled_at"]).toBe(h.calls.find(([what]) => what === "upsert")![1].pulled_at)
  })

  it("removes nothing when the new totals could not be written", async () => {
    h.refuse = "connection lost"
    const fetch = async () => new Response(JSON.stringify([{ metricName: "Traffic", information: [{ totalSessionCount: "1", Device: "Mobile" }] }]))
    await expect(pullClarity({ token: "tok", now: NOW, fetch })).rejects.toThrow(/could not be saved: connection lost/)
    expect(h.calls.filter(([what]) => what === "delete")).toEqual([])
  })

  it.each([[429, /used up/], [401, /token/], [500, /500/]])("stops at %s and says why, without the token", async (status, says) => {
    const fetch = vi.fn(async () => new Response("", { status }))
    const pull = pullClarity({ token: "tok-secret", now: NOW, fetch, save: async () => {} })
    await expect(pull).rejects.toThrow(says)
    await expect(pull).rejects.not.toThrow(/tok-secret/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
