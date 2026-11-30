import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ID = "33333333-3333-4333-8333-333333333333"

const h = vi.hoisted(() => ({
  admin: true,
  auth: "jwt" as string | undefined,
  here: true,
  late: false,
  store: {
    readWeeks: vi.fn(async () => [{ week: "2026-11-16", title: { en: "t", he: "כ" }, signedUp: 3, findings: 1 }]),
    readSummary: vi.fn(async (_week?: string) => null as unknown),
    readExamples: vi.fn(async () => [{ finding: "left", userId: "u1", email: "a@x.test" }]),
    readPeople: vi.fn(async (_q: unknown) => ({ total: 0, sources: [] as unknown[], people: [] as unknown[] })),
    countPeople: vi.fn(async () => 1_234),
    readEmails: vi.fn(async () => new Map([["u1", "a@x.test"]])),
  },
  drill: {
    readFailures: vi.fn(async (_range: unknown, _finding: unknown, _q: unknown) => ({ total: 1, truncated: false, verdict: {}, byModel: [], byKind: [], runs: [{ id: "j1", userId: "u1" }] })),
    readLastThings: vi.fn(async () => new Map([["u1", { at: "2026-11-18T10:00:00Z", what: "share" }]])),
    readTimeline: vi.fn(async () => ({ things: [], truncated: false })),
  },
  make: vi.fn(async () => null),
  notReady: vi.fn(async (_range: { week: string }): Promise<string | null> => null),
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
vi.mock("@/ee/analytics/weekly/store.js", () => h.store)
vi.mock("@/ee/analytics/weekly/drill.js", () => h.drill)
vi.mock("@/ee/analytics/weekly/run.js", () => ({ makeLastWeek: h.make, isLate: () => h.late, cannotBeMade: h.notReady }))
vi.mock("@/ee/analytics/runs-here.js", () => ({ runsHere: () => h.here }))

import { adminWeeklyRoutes } from "../admin-weekly.js"

const summary = {
  week: "2026-11-16", words: null, writtenBy: null, createdAt: "", postedAt: null,
  data: { sources: [{ source: "direct" }], findings: [{ key: "source-stuck:ai-assistant:chatgpt", source: "ai-assistant:chatgpt" }, { key: "left", source: null }] },
}

let app: FastifyInstance

beforeEach(async () => {
  h.admin = true
  h.auth = "jwt"
  h.here = true
  h.late = false
  vi.clearAllMocks()
  app = Fastify()
  app.addHook("onRequest", async (req) => {
    Object.assign(req, { userId: "admin-1", authKind: h.auth })
  })
  await app.register(adminWeeklyRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const get = (url: string) => app.inject({ method: "GET", url })
const BASE = "/v1/admin/analytics/weekly"
const named = [`${BASE}/2026-11-16/people?finding=left`, `${BASE}/2026-11-16/people/${ID}`, `${BASE}/2026-11-16/runs?finding=failed-in-a-row`]

describe("the weekly summary", () => {
  it("answers admins only", async () => {
    h.admin = false
    for (const url of [BASE, `${BASE}/newest`, ...named]) expect((await get(url)).statusCode, url).toBe(403)
    expect((await app.inject({ method: "POST", url: BASE })).statusCode).toBe(403)
    expect(h.make).not.toHaveBeenCalled()
  })

  it("is a list of weeks, with their names, and whether one can be made here", async () => {
    const weeks = [{ week: "2026-11-16", title: { en: "t", he: "כ" }, signedUp: 3, findings: 1, label: { en: "16–22 Nov 2026", he: "16 עד 22 בנובמבר 2026" } }]
    expect((await get(BASE)).json().data).toEqual({ weeks, runsHere: true })
    h.here = false
    expect((await get(BASE)).json().data.runsHere).toBe(false)
  })

  it("is one week, or the newest, with the words of its keys", async () => {
    h.store.readSummary.mockResolvedValue(summary)
    const { data } = (await get(`${BASE}/newest`)).json()
    expect(h.store.readSummary).toHaveBeenLastCalledWith(undefined)
    expect(data).toMatchObject({
      week: "2026-11-16", previousWeek: "2026-11-09", nextWeek: "2026-11-23",
      sourceNames: { direct: { en: "Direct" }, "ai-assistant:chatgpt": { en: "ChatGPT" } },
      patternWords: { "not-back": { en: "Did not come back" } },
      examples: [{ finding: "left", userId: "u1", email: "a@x.test" }],
    })
    await get(`${BASE}/2026-11-16`)
    expect(h.store.readSummary).toHaveBeenLastCalledWith("2026-11-16")
  })

  it("is not there before it is made, and is a week's only", async () => {
    h.store.readSummary.mockResolvedValue(null)
    expect((await get(`${BASE}/newest`)).statusCode).toBe(404)
    expect((await get(`${BASE}/2026-11-17`)).statusCode).toBe(400)
    expect((await get(`${BASE}/yesterday`)).statusCode).toBe(400)
  })

  it.each(["app_token", "billing_key", "internal", undefined])("never answers %s: an app an admin once allowed is not the admin", async (auth) => {
    h.auth = auth
    for (const url of [BASE, `${BASE}/newest`, ...named]) expect((await get(url)).statusCode, url).toBe(403)
    expect((await app.inject({ method: "POST", url: BASE })).statusCode).toBe(403)
    expect(h.store.readWeeks).not.toHaveBeenCalled()
    expect(h.make).not.toHaveBeenCalled()
  })

  it("names people to an admin signed in to the app, never to a key", async () => {
    h.auth = "api_token"
    for (const url of named) {
      const res = await get(url)
      expect(res.statusCode, url).toBe(403)
      expect(res.json().error.code).toBe("in_app_only")
    }
    h.store.readSummary.mockResolvedValue(summary)
    const res = await get(`${BASE}/newest`)
    expect(res.json().data.examples).toEqual([])
    expect(res.body).not.toContain("a@x.test")
    expect(h.store.readExamples).not.toHaveBeenCalled()
    expect((await app.inject({ method: "POST", url: BASE })).json().error.code).toBe("in_app_only")
    expect(h.make).not.toHaveBeenCalled()
  })

  it("tells which of a model's texts were not used, and none of their words", async () => {
    h.store.readSummary.mockResolvedValue({ ...summary, data: { ...summary.data, refused: ["en mainTitle: it uses a word it may not (IgnoreAll)", "he mainText: paste your key is not Hebrew"] } })
    for (const auth of ["jwt", "api_token"]) {
      h.auth = auth
      const res = await get(`${BASE}/newest`)
      expect(res.json().data.data.refused).toEqual(["en mainTitle", "he mainText"])
      expect(res.body).not.toMatch(/IgnoreAll|paste/)
    }
  })

  it("tells a key of pages by known words, and an admin signed in to the app of every one as it is", async () => {
    const clarity = { days: 7, sessions: 40, rage: [{ page: "app.nodaro.ai/pricing", sessions: 4 }, { page: "app.nodaro.ai/write-to-me", sessions: 3 }], dead: [{ from: "direct", sessions: 2 }] }
    h.store.readSummary.mockResolvedValue({ ...summary, data: { ...summary.data, clarity } })
    expect((await get(`${BASE}/newest`)).json().data.data.clarity).toEqual(clarity)
    h.auth = "api_token"
    const res = await get(`${BASE}/newest`)
    expect(res.json().data.data.clarity).toEqual({
      days: 7, sessions: 40, rage: [{ page: "app.nodaro.ai/pricing", sessions: 4 }, { page: expect.stringMatching(/^app\.nodaro\.ai\/other-[0-9a-f]{8}$/), sessions: 3 }], dead: [{ from: "direct", sessions: 2 }],
    })
    expect(res.body).not.toContain("write-to-me")
    // A week without recordings is one for both.
    h.store.readSummary.mockResolvedValue({ ...summary, data: { ...summary.data, clarity: null } })
    expect((await get(`${BASE}/newest`)).json().data.data.clarity).toBeNull()
  })

  const post = (payload?: object) => app.inject({ method: "POST", url: BASE, ...(payload ? { payload } : {}) })

  it("is replaced in the background, on the day after it ended, and says which and what was there before", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-23T09:00:00Z"), toFake: ["Date"] })
    h.store.readSummary.mockResolvedValue({ ...summary, createdAt: "2026-11-23T06:00:00Z" })
    const res = await post({ replace: true })
    expect([res.statusCode, res.json().data]).toEqual([202, { started: true, week: "2026-11-16", before: "2026-11-23T06:00:00Z" }])
    expect(h.make).toHaveBeenCalledWith(expect.any(Number), { replace: true })
    h.store.readSummary.mockResolvedValue(null)
    expect((await post()).json().data).toEqual({ started: true, week: "2026-11-16", before: null })
    expect(h.make).toHaveBeenLastCalledWith(expect.any(Number), { replace: false })
    vi.useRealTimers()
  })

  it("is never replaced unasked, whatever a page that has been open since before it was written thinks", async () => {
    h.store.readSummary.mockResolvedValue({ ...summary, createdAt: "2026-11-23T06:00:00Z" })
    for (const payload of [undefined, {}, { replace: false }]) {
      const res = await post(payload)
      expect([res.statusCode, res.json().error.code]).toEqual([409, "already_there"])
    }
    expect((await post({ replace: "yes" })).statusCode).toBe(400)
    expect(h.make).not.toHaveBeenCalled()
  })

  it("is not made again later, and is made then when it was missed", async () => {
    h.late = true
    h.store.readSummary.mockResolvedValue(summary)
    const res = await post({ replace: true })
    expect([res.statusCode, res.json().error.code]).toEqual([409, "too_late"])
    expect(h.make).not.toHaveBeenCalled()
    h.store.readSummary.mockResolvedValue(null)
    expect((await app.inject({ method: "POST", url: BASE })).statusCode).toBe(202)
    expect(h.make).toHaveBeenCalledTimes(1)
  })

  it("is not made while its days were never counted, and says so: payments that are stale are read for it", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-23T09:00:00Z"), toFake: ["Date"] })
    h.store.readSummary.mockResolvedValue(null)
    h.notReady.mockResolvedValueOnce("the days were not counted from the beginning yet")
    const res = await post()
    expect([res.statusCode, res.json().error.code]).toEqual([409, "not_ready"])
    expect(res.json().error.message).toContain("were not counted from the beginning yet")
    expect(h.notReady).toHaveBeenCalledWith(expect.objectContaining({ week: "2026-11-16", to: "2026-11-23T00:00:00.000Z" }))
    expect(h.make).not.toHaveBeenCalled()
    expect((await post()).statusCode).toBe(202)
    vi.useRealTimers()
  })

  it("is not made where no scheduled work runs", async () => {
    h.here = false
    const res = await app.inject({ method: "POST", url: BASE })
    expect([res.statusCode, res.json().error.code]).toEqual([409, "not_here"])
    expect(h.make).not.toHaveBeenCalled()
  })

  it("does not pass on the database's words", async () => {
    h.store.readWeeks.mockRejectedValueOnce(new Error("relation weekly_summaries does not exist"))
    const res = await get(BASE)
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("relation")
  })
})

describe("behind a finding", () => {
  it("are everyone in it, with where they came from and the last thing they did", async () => {
    h.store.readPeople.mockResolvedValueOnce({
      total: 63, sources: [{ source: "direct", people: 63 }],
      people: [{ userId: "u1", email: "a@x.test", pattern: "not-back", detail: { source: "ai-assistant:chatgpt", steps: 3 } }, { userId: "u2", email: null, pattern: null, detail: { source: "direct", steps: 0 } }],
    })
    const { data } = (await get(`${BASE}/2026-11-16/people?finding=${encodeURIComponent("source-stuck:ai-assistant:chatgpt")}&pattern=not-back&source=direct&page=2`)).json()
    expect(h.store.readPeople).toHaveBeenCalledWith({ week: "2026-11-16", finding: "source-stuck:ai-assistant:chatgpt", pattern: "not-back", source: "direct", page: 2, pageSize: 25 })
    expect(data).toMatchObject({
      total: 63, steps: 8, pageSize: 25, sources: [{ source: "direct", people: 63, name: { en: "Direct" } }],
      people: [{ userId: "u1", patternWords: { en: "Did not come back" }, sourceName: { en: "ChatGPT" }, last: { what: "share" } }, { userId: "u2", patternWords: null, last: null }],
    })
  })

  it.each(["", "?finding=", "?finding=left&pattern=huge", "?finding=left&page=-1", `?finding=${"x".repeat(201)}`])("refuses %s", async (query) => {
    expect((await get(`${BASE}/2026-11-16/people${query}`)).statusCode).toBe(400)
  })

  it("is what one of them did", async () => {
    expect((await get(`${BASE}/2026-11-16/people/${ID}`)).json().data).toEqual({ things: [], truncated: false })
    expect(h.drill.readTimeline).toHaveBeenCalledWith(ID, expect.objectContaining({ from: "2026-11-16T00:00:00.000Z", to: "2026-11-23T00:00:00.000Z" }))
    expect((await get(`${BASE}/2026-11-16/people/x`)).statusCode).toBe(400)
  })

  it("are the failed runs of its people, with whose each was", async () => {
    const { data } = (await get(`${BASE}/2026-11-16/runs?finding=failed-in-a-row&model=model-a&kind=generate-video&page=1`)).json()
    expect(h.store.countPeople).toHaveBeenCalledWith("2026-11-16", "failed-in-a-row")
    expect(h.drill.readFailures).toHaveBeenCalledWith(expect.objectContaining({ week: "2026-11-16" }), "failed-in-a-row", { page: 1, pageSize: 25, model: "model-a", kind: "generate-video" })
    expect(data).toMatchObject({ people: 1_234, runs: [{ id: "j1", email: "a@x.test" }] })
    expect((await get(`${BASE}/2026-11-16/runs`)).statusCode).toBe(400)
  })
})
