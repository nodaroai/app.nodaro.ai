import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { Writable } from "node:stream"

const fake = vi.hoisted(() => {
  /** An in-memory Redis with the store's few commands; `fail` makes every command reject. */
  class FakeRedis {
    strings = new Map<string, string>()
    hashes = new Map<string, Record<string, string>>()
    fail = false
    /** Fails only the per-row once-a-day SETs (keys with ":s:"), after the day key was made. */
    failRows = false
    private check() {
      if (this.fail) throw new Error("redis down")
    }
    async set(key: string, value: string, _ex: "EX", _seconds: number, mode: "NX" | "XX") {
      this.check()
      if (this.failRows && key.includes(":s:")) throw new Error(`redis down on ${key}`)
      if (this.strings.has(key) === (mode === "NX")) return null
      this.strings.set(key, value)
      return "OK"
    }
    async get(key: string) {
      this.check()
      return this.strings.get(key) ?? null
    }
    async hgetall(key: string) {
      this.check()
      return this.hashes.get(key) ?? {}
    }
    async del(key: string) {
      this.check()
      return this.strings.delete(key) ? 1 : 0
    }
    /** A transaction: the hash fields and the expiry land together, or (Redis down) none of them. */
    multi() {
      const queued: Array<() => unknown> = []
      const tx = {
        hset: (key: string, fields: Record<string, string>) => {
          queued.push(() => this.hashes.set(key, { ...(this.hashes.get(key) ?? {}), ...fields }))
          return tx
        },
        incr: (key: string) => {
          queued.push(() => {
            const n = Number(this.strings.get(key) ?? "0") + 1
            this.strings.set(key, String(n))
            return n
          })
          return tx
        },
        expire: (_key: string, _seconds: number) => tx,
        exec: async () => {
          this.check()
          return queued.map((run) => [null, run()] as [Error | null, unknown])
        },
      }
      return tx
    }
  }
  return { FakeRedis, redis: null as InstanceType<typeof FakeRedis> | null }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }))
vi.mock("@/ee/funnel/redis.js", () => ({ stepRedis: vi.fn(async () => fake.redis) }))
vi.mock("@/ee/lib/site-step-config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/site-step-config.js")>()),
  getSiteStepConfig: vi.fn(async () => ({ offCountries: [] })),
}))
vi.mock("@/ee/journey/track.js", () => ({ trackJourneyStep: vi.fn() }))

import { siteStepRoutes, __siteStepsSettledForTest } from "../site-step.js"
import { supabase } from "../../../lib/supabase.js"
import { getSiteStepConfig } from "../../lib/site-step-config.js"
import { trackJourneyStep } from "../../journey/track.js"
import { stepRedis } from "../../funnel/redis.js"
import { __isPublicRouteForTest, isAnonymousRoute } from "../../../middleware/auth.js"
import { countedReason, SIGNIN_REASONS } from "../../funnel/vocabulary.js"

const rpc = vi.mocked(supabase.rpc)

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
const ADDRESS = "81.2.69.160"
const USER = "00000000-0000-4000-8000-0000000000aa"

let app: FastifyInstance
let logLines: string[]

beforeEach(async () => {
  vi.clearAllMocks()
  fake.redis = new fake.FakeRedis()
  rpc.mockResolvedValue({ data: null, error: null } as never)
  vi.mocked(getSiteStepConfig).mockResolvedValue({ offCountries: [] })
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T23:30:00Z") })
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production")
  logLines = []
  const stream = new Writable({
    write(chunk, _enc, done) {
      logLines.push(String(chunk))
      done()
    },
  })
  app = Fastify({ logger: { level: "warn", stream } })
  // What the auth hook does on a public route: a valid session sets the account, nothing else does.
  app.addHook("onRequest", async (req) => {
    if (req.headers.authorization === "Bearer good") {
      req.userId = USER
      req.authKind = "jwt"
    }
  })
  await app.register(siteStepRoutes)
  await app.ready()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  await app.close()
})

async function step(payload: unknown, headers: Record<string, string> = {}, raw = false) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/site/step",
    payload: (raw ? payload : JSON.stringify(payload)) as string,
    headers: {
      "content-type": "text/plain;charset=UTF-8",
      origin: "https://tools.nodaro.ai",
      "user-agent": CHROME,
      "x-forwarded-for": ADDRESS,
      "cf-ipcountry": "de",
      ...headers,
    },
  })
  await __siteStepsSettledForTest()
  return res
}

const bumps = () => rpc.mock.calls.filter(([fn]) => fn === "bump_site_step").map(([, args]) => args as Record<string, unknown>)

describe("POST /v1/site/step", () => {
  it("counts a plain-text sign-in offer on its own row, every reason, and every site", async () => {
    const res = await step({ mark: "signin_shown", reason: "gift" })
    expect(res.statusCode).toBe(204)
    expect(res.headers["cache-control"]).toBe("no-store")
    const base = { p_day: "2026-12-01", p_env: "production", p_audience: "out", p_mark: "signin_shown", p_service: "", p_country: "DE", p_device: "desktop" }
    expect(bumps()).toEqual([
      { ...base, p_site: "tools.nodaro.ai", p_reason: "gift" },
      { ...base, p_site: "tools.nodaro.ai", p_reason: "*" },
      { ...base, p_site: "*", p_reason: "*" },
    ])
    // Counts only: nothing else is written to the database.
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("counts a browser once a day per row", async () => {
    await step({ mark: "signin_shown", reason: "gift" })
    await step({ mark: "signin_shown", reason: "gift" })
    expect(bumps()).toHaveLength(3)
    // Another reason is a new row of its own; its all-reason and all-site rows were counted already.
    await step({ mark: "signin_shown", reason: "header" })
    expect(bumps()).toHaveLength(4)
    expect(bumps()[3]).toMatchObject({ p_reason: "header", p_site: "tools.nodaro.ai" })
  })

  it("a step with no reason has two rows, and keeps its service", async () => {
    await step({ mark: "service_open", service: "create-image" }, { "user-agent": IPHONE })
    expect(bumps()).toEqual([
      expect.objectContaining({ p_site: "tools.nodaro.ai", p_service: "create-image", p_reason: "", p_device: "mobile" }),
      expect.objectContaining({ p_site: "*", p_service: "create-image", p_reason: "*" }),
    ])
  })

  it("takes a JSON body too", async () => {
    const res = await step(JSON.stringify({ mark: "visit" }), { "content-type": "application/json" }, true)
    expect(res.statusCode).toBe(204)
    expect(bumps()).toHaveLength(2)
  })

  it("refuses a body that is not the contract's", async () => {
    const bodies: unknown[] = [
      { mark: "evil" },
      {},
      { mark: "visit", site: "tools.nodaro.ai" },
      { mark: "visit", service: "Create-Image" },
      { mark: "visit", service: "-x" },
      { mark: "visit", reason: "a".repeat(41) },
      { mark: "visit", signedIn: "yes" },
      { mark: "signin_shown", reason: "somewhere-else" },
      [{ mark: "visit" }],
      "visit",
    ]
    for (const body of bodies) {
      const res = await step(body)
      expect(res.statusCode, JSON.stringify(body)).toBe(400)
      expect(res.json(), JSON.stringify(body)).toMatchObject({ error: { code: "validation_error" } })
    }
    expect((await step("mark=visit", {}, true)).statusCode).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("counts what followed a sign-in offer: a try, an error, and the window closed with no try", async () => {
    const base = { p_day: "2026-12-01", p_env: "production", p_audience: "out", p_service: "", p_country: "DE", p_device: "desktop" }
    // Never with a service, whatever the page names: the funnel reads their totals from the service-less rows.
    expect((await step({ mark: "signin_tried", reason: "google", service: "create-video" })).statusCode).toBe(204)
    expect((await step({ mark: "signin_error", reason: "wrong-password" })).statusCode).toBe(204)
    expect((await step({ mark: "signin_closed", reason: "product-action" })).statusCode).toBe(204)
    expect(bumps()).toEqual(
      [
        ["signin_tried", "google"],
        ["signin_error", "wrong-password"],
        ["signin_closed", "product-action"],
      ].flatMap(([p_mark, reason]) => [
        { ...base, p_mark, p_site: "tools.nodaro.ai", p_reason: reason },
        { ...base, p_mark, p_site: "tools.nodaro.ai", p_reason: "*" },
        { ...base, p_mark, p_site: "*", p_reason: "*" },
      ]),
    )
  })

  it("counts a browser's tries once a day, however often it tries", async () => {
    await step({ mark: "signin_tried", reason: "google" })
    await step({ mark: "signin_tried", reason: "google" })
    expect(bumps()).toHaveLength(3)
    // Another way is a row of its own; the every-way and every-site rows were counted already.
    await step({ mark: "signin_tried", reason: "password" })
    expect(bumps()).toHaveLength(4)
  })

  it("counts a sign-in outcome's unlisted reason as other, never refusing it", async () => {
    for (const [mark, reason] of [["signin_tried", "passkey"], ["signin_error", "something-new"], ["signin_closed", "somewhere-else"]] as const) {
      expect((await step({ mark, reason })).statusCode, mark).toBe(204)
      expect(bumps().find((b) => b.p_mark === mark), mark).toMatchObject({ p_reason: "other" })
    }
    for (const reason of ["google", "password", "sso"]) expect(countedReason("signin_tried", reason)).toBe(reason)
    for (const reason of ["wrong-password", "provider-refused", "network", "blocked", "in-app-browser"]) expect(countedReason("signin_error", reason)).toBe(reason)
    for (const reason of SIGNIN_REASONS) expect(countedReason("signin_closed", reason)).toBe(reason)
  })

  it("takes every contract reason of a sign-in offer, and any slug as another mark's reason", async () => {
    for (const reason of ["gift", "login-button", "signup-button", "product-action", "header", "app-login-page"]) {
      expect((await step({ mark: "signin_shown", reason })).statusCode, reason).toBe(204)
    }
    for (const reason of ["generate", "keep", "cast-swap", "sign-in", "unknown"]) {
      expect((await step({ mark: "generate_blocked", service: "trends", reason })).statusCode, reason).toBe(204)
    }
  })

  it("refuses a body over 1024 bytes", async () => {
    const res = await step(`{"mark":"visit","reason":"${"a".repeat(1100)}"}`, {}, true)
    expect(res.statusCode).toBe(413)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("counts nothing from a page that is not one of ours, or with no Origin", async () => {
    expect((await step({ mark: "visit" }, { origin: "https://example.com" })).statusCode).toBe(204)
    expect((await step({ mark: "visit" }, { origin: "https://nodaro.ai.example.com" })).statusCode).toBe(204)
    expect((await step({ mark: "visit" }, { origin: "null" })).statusCode).toBe(204)
    const res = await app.inject({
      method: "POST",
      url: "/v1/site/step",
      payload: JSON.stringify({ mark: "visit" }),
      headers: { "content-type": "text/plain", "user-agent": CHROME, "x-forwarded-for": ADDRESS },
    })
    await __siteStepsSettledForTest()
    expect(res.statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("counts nothing from a crawler, a script or an unknown address", async () => {
    await step({ mark: "visit" }, { "user-agent": GOOGLEBOT })
    await step({ mark: "visit" }, { "user-agent": "curl/8.0" })
    // A Cloudflare server as the hop: the client's address cannot be known.
    await step({ mark: "visit" }, { "x-forwarded-for": "104.16.0.1" })
    expect(rpc).not.toHaveBeenCalled()
  })

  it("counts a signed-out visit once in its week and month only where the admin turned that on", async () => {
    const uniques = () => rpc.mock.calls.filter(([fn]) => fn === "bump_site_unique").map(([, args]) => (args as { p_period: string }).p_period)
    await step({ mark: "visit" })
    expect(uniques()).toEqual([])
    vi.mocked(getSiteStepConfig).mockResolvedValue({ offCountries: [], uniquePeriods: true })
    // Another browser on the network, then the same one again, then on another site: one of each period.
    await step({ mark: "visit" }, { "user-agent": IPHONE })
    await step({ mark: "visit" }, { "user-agent": IPHONE })
    await step({ mark: "visit" }, { "user-agent": IPHONE, origin: "https://nodaro.ai" })
    expect(uniques()).toEqual(["week", "month"])
    // The same browser in another language is another key; a step that is not a visit, or a signed-in one, is not counted.
    await step({ mark: "visit" }, { "user-agent": IPHONE, "accept-language": "he-IL,he;q=0.9" })
    expect(uniques()).toEqual(["week", "month", "week", "month"])
    await step({ mark: "pricing_open" }, { "user-agent": GOOGLEBOT })
    await step({ mark: "visit" }, { authorization: "Bearer good", "x-forwarded-for": "81.2.69.161" })
    expect(uniques()).toHaveLength(4)
    // No key in Redis holds the address or the browser's name.
    expect([...fake.redis!.strings.keys()].some((k) => k.includes(ADDRESS) || k.includes("iPhone"))).toBe(false)
  })

  it("counts nothing in a country the switch turns off, or anywhere under '*'", async () => {
    vi.mocked(getSiteStepConfig).mockResolvedValue({ offCountries: ["DE"] })
    await step({ mark: "visit" })
    expect(rpc).not.toHaveBeenCalled()
    await step({ mark: "visit" }, { "cf-ipcountry": "FR" })
    expect(bumps()).toHaveLength(2)
    vi.mocked(getSiteStepConfig).mockResolvedValue({ offCountries: ["*"] })
    rpc.mockClear()
    await step({ mark: "pricing_open" }, { "cf-ipcountry": "US", authorization: "Bearer good" })
    expect(rpc).not.toHaveBeenCalled()
    expect(trackJourneyStep).not.toHaveBeenCalled()
  })

  it("files an unknown country under '??'", async () => {
    await step({ mark: "visit" }, { "cf-ipcountry": "XX" })
    expect(bumps()[0]).toMatchObject({ p_country: "??" })
  })

  it("counts nothing on a backend that is neither production nor staging", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "")
    vi.stubEnv("RUNTIME_ENV", "local")
    expect((await step({ mark: "visit" })).statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
    expect(stepRedis).not.toHaveBeenCalled()
  })

  it("counts nothing on production from a staging page, and writes no pricing step", async () => {
    for (const origin of ["https://next.tools.nodaro.ai", "https://next.www.nodaro.ai", "https://next.nodaro.ai"]) {
      expect((await step({ mark: "visit" }, { origin })).statusCode).toBe(204)
      await step({ mark: "pricing_open" }, { origin, authorization: "Bearer good" })
    }
    expect(rpc).not.toHaveBeenCalled()
    expect(trackJourneyStep).not.toHaveBeenCalled()
    expect(stepRedis).not.toHaveBeenCalled()
  })

  it("files staging's counts under staging", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
    await step({ mark: "visit" }, { origin: "https://next.tools.nodaro.ai" })
    expect(bumps()[0]).toMatchObject({ p_env: "staging", p_site: "tools.nodaro.ai" })
  })

  it("is signed in for a session, or for a page that says so", async () => {
    await step({ mark: "visit", signedIn: true })
    expect(bumps()[0]).toMatchObject({ p_audience: "in" })
    rpc.mockClear()
    await step({ mark: "pricing_open" }, { authorization: "Bearer good", "user-agent": IPHONE })
    expect(bumps()[0]).toMatchObject({ p_audience: "in", p_mark: "pricing_open" })
  })

  it("notes a signed-out browser's step for a sign-up the same day, and not a signed-in one's", async () => {
    await step({ mark: "signin_shown", reason: "gift" })
    const notes = [...fake.redis!.hashes.entries()]
    expect(notes).toHaveLength(1)
    expect(notes[0]![0]).toMatch(/^step:production:2026-12-01:k:[0-9a-f]{32}$/)
    expect(notes[0]![1]).toEqual({ visit: "1", signin: "gift" })
    await step({ mark: "visit", signedIn: true }, { "x-forwarded-for": "81.2.69.161" })
    expect(fake.redis!.hashes.size).toBe(1)
  })

  it("never keeps the address or the browser in Redis", async () => {
    await step({ mark: "generate_blocked", service: "create-video", reason: "generate" })
    const everything = JSON.stringify([...fake.redis!.strings.entries(), ...fake.redis!.hashes.entries()])
    expect(everything).not.toContain(ADDRESS)
    expect(everything).not.toContain("Chrome")
  })

  it("writes the account's pricing step once a day for a signed-in pricing open", async () => {
    await step({ mark: "pricing_open" }, { authorization: "Bearer good", origin: "https://www.nodaro.ai" })
    expect(trackJourneyStep).toHaveBeenCalledTimes(1)
    expect(trackJourneyStep).toHaveBeenCalledWith(
      USER,
      "pricing_opened",
      { site: "nodaro.ai" },
      expect.objectContaining({ onceKey: `pricing_opened:${USER}:2026-12-01` }),
    )
  })

  it("writes no account step for a signed-out pricing open, a page's own signed-in flag, or another mark", async () => {
    await step({ mark: "pricing_open" })
    await step({ mark: "pricing_open", signedIn: true })
    await step({ mark: "visit" }, { authorization: "Bearer good" })
    // A token that did not verify leaves the request signed out.
    await step({ mark: "pricing_open" }, { authorization: "Bearer bad" })
    expect(trackJourneyStep).not.toHaveBeenCalled()
  })

  it("answers 204 and counts nothing when Redis fails or cannot be reached, and says so once", async () => {
    fake.redis!.fail = true
    expect((await step({ mark: "visit" })).statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
    expect(logLines.filter((l) => l.includes("[site-step]"))).toHaveLength(1)
    fake.redis = null
    expect((await step({ mark: "visit" })).statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
    expect(logLines.join("")).not.toContain(ADDRESS)
  })

  it("says once, without the key or the address, when Redis fails on the rows after the day key was made", async () => {
    fake.redis!.failRows = true
    expect((await step({ mark: "signin_shown", reason: "gift" })).statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
    const warned = logLines.filter((l) => l.includes("[site-step]"))
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain("the step store failed")
    expect(warned[0]).not.toContain(ADDRESS)
    expect(warned[0]).not.toContain(":s:")
  })

  it("counts a visit and a sign-in offer with no service, whatever the page names", async () => {
    await step({ mark: "visit", service: "create-video" })
    await step({ mark: "signin_shown", reason: "gift", service: "create-video" })
    expect(bumps().every((b) => b.p_service === "")).toBe(true)
    expect(bumps()).toHaveLength(5)
    rpc.mockClear()
    await step({ mark: "service_open", service: "create-video" })
    expect(bumps().map((b) => b.p_service)).toEqual(["create-video", "create-video"])
  })

  it("answers 204 when a count fails, and logs it once without the address", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "x" } } as never)
    expect((await step({ mark: "signin_shown", reason: "gift" })).statusCode).toBe(204)
    expect(bumps()).toHaveLength(3)
    const warned = logLines.filter((l) => l.includes("[site-step]"))
    expect(warned).toHaveLength(1)
    expect(warned[0]).not.toContain(ADDRESS)
    rpc.mockRejectedValue(new Error("network"))
    expect((await step({ mark: "visit" }, { "x-forwarded-for": "81.2.69.162" })).statusCode).toBe(204)
  })

  it("never answers 500, whatever fails behind it", async () => {
    vi.mocked(getSiteStepConfig).mockRejectedValueOnce(new Error("settings down"))
    expect((await step({ mark: "visit" })).statusCode).toBe(204)
    vi.mocked(stepRedis).mockRejectedValueOnce(new Error("never"))
    expect((await step({ mark: "visit" })).statusCode).toBe(204)
    vi.mocked(trackJourneyStep).mockImplementationOnce(() => {
      throw new Error("journey")
    })
    expect((await step({ mark: "pricing_open" }, { authorization: "Bearer good" })).statusCode).toBe(204)
    expect(rpc).not.toHaveBeenCalled()
  })

  it("counts a service off the list as other, and a blocked run's reason off its list as other", async () => {
    await step({ mark: "service_open", service: "create-video" })
    await step({ mark: "service_open", service: "speech-dialogue" })
    await step({ mark: "service_open", service: "made-up-service" })
    await step({ mark: "generate_blocked", service: "create-video", reason: "cast-swap" })
    await step({ mark: "generate_blocked", service: "create-video", reason: "made-up-reason" })
    const own = bumps().filter((b) => b.p_site === "tools.nodaro.ai")
    expect(own.map((b) => [b.p_mark, b.p_service, b.p_reason])).toEqual([
      ["service_open", "create-video", ""],
      ["service_open", "speech-dialogue", ""],
      ["service_open", "other", ""],
      ["generate_blocked", "create-video", "cast-swap"],
      ["generate_blocked", "create-video", "*"],
      ["generate_blocked", "create-video", "other"],
    ])
    // The join note names the counted service, never the sent one.
    rpc.mockClear()
    await step({ mark: "generate_blocked", service: "made-up-service", reason: "generate" }, { "x-forwarded-for": "81.2.69.170" })
    expect([...fake.redis!.hashes.values()].some((note) => note.blocked === "other")).toBe(true)
  })

  it("drops a reason on a mark that carries none: it is counted on the no-reason rows", async () => {
    await step({ mark: "service_touch", service: "create-video", reason: "anything-at-all" })
    await step({ mark: "visit", reason: "made-up" })
    expect(bumps().map((b) => [b.p_mark, b.p_site, b.p_reason])).toEqual([
      ["service_touch", "tools.nodaro.ai", ""],
      ["service_touch", "*", "*"],
      ["visit", "tools.nodaro.ai", ""],
      ["visit", "*", "*"],
    ])
  })

  it("counts a pricing open with no service, whatever the page names", async () => {
    await step({ mark: "pricing_open", service: "create-video" })
    expect(bumps().map((b) => b.p_service)).toEqual(["", ""])
  })

  describe("the per-network cap", () => {
    /** One more browser on the same network: the same address, another user agent. */
    const browser = (i: number) => ({ "user-agent": `${CHROME} b${i}` })

    it("counts 50 new visitor-days a network a day; the 51st is held back, counted once as such", async () => {
      for (let i = 0; i < 50; i += 1) await step({ mark: "visit" }, browser(i))
      expect(bumps().filter((b) => b.p_mark === "visit" && b.p_site === "*")).toHaveLength(50)
      rpc.mockClear()
      await step({ mark: "visit" }, browser(50))
      expect(bumps()).toEqual([
        { p_day: "2026-12-01", p_env: "production", p_site: "*", p_audience: "out", p_mark: "held_back", p_service: "", p_reason: "*", p_country: "DE", p_device: "desktop" },
      ])
      // A held browser's later steps count nothing, and are never held back twice.
      rpc.mockClear()
      await step({ mark: "signin_shown", reason: "gift" }, browser(50))
      await step({ mark: "visit" }, browser(50))
      expect(bumps()).toEqual([])
      // A browser counted before the cap goes on counting its other steps.
      await step({ mark: "signin_shown", reason: "gift" }, browser(0))
      expect(bumps()).toHaveLength(3)
      // Another network is not held back.
      rpc.mockClear()
      await step({ mark: "visit" }, { ...browser(51), "x-forwarded-for": "81.2.69.200" })
      expect(bumps().map((b) => b.p_mark)).toEqual(["visit", "visit"])
    })

    it("a held browser leaves no note for the join", async () => {
      for (let i = 0; i < 50; i += 1) await step({ mark: "visit" }, browser(i))
      const notes = fake.redis!.hashes.size
      await step({ mark: "generate_blocked", service: "create-video", reason: "generate" }, browser(50))
      expect(fake.redis!.hashes.size).toBe(notes)
    })

    it("holds back a page's signed-in claim without a session, under the audience it claimed", async () => {
      for (let i = 0; i < 50; i += 1) await step({ mark: "visit" }, browser(i))
      rpc.mockClear()
      await step({ mark: "visit", signedIn: true }, browser(70))
      expect(bumps().map((b) => [b.p_mark, b.p_audience])).toEqual([["held_back", "in"]])
    })

    it("never holds back a verified signed-in session", async () => {
      for (let i = 0; i < 50; i += 1) await step({ mark: "visit" }, browser(i))
      rpc.mockClear()
      await step({ mark: "visit" }, { ...browser(60), authorization: "Bearer good" })
      expect(bumps().map((b) => [b.p_mark, b.p_audience])).toEqual([
        ["visit", "in"],
        ["visit", "in"],
      ])
    })

    it("keeps no address in Redis: the network is a tag under the day's salt", async () => {
      await step({ mark: "visit" })
      const keys = [...fake.redis!.strings.keys()]
      expect(keys.some((k) => /^step:production:2026-12-01:n:[0-9a-f]{32}$/.test(k))).toBe(true)
      expect(JSON.stringify(keys)).not.toContain(ADDRESS)
    })

    it("counts nothing when the cap's counter cannot be written", async () => {
      const real = fake.redis!.multi.bind(fake.redis!)
      fake.redis!.multi = () => {
        const tx = real()
        return { ...tx, incr: () => tx, exec: async () => { throw new Error("redis down") } } as unknown as ReturnType<typeof real>
      }
      await step({ mark: "visit" })
      expect(rpc).not.toHaveBeenCalled()
      expect(logLines.filter((l) => l.includes("[site-step]"))).toHaveLength(1)
    })
  })

  it("writes no per-request info line, which would carry the client's address", async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk))
        done()
      },
    })
    const loud = Fastify({ logger: { level: "info", stream } })
    await loud.register(siteStepRoutes)
    loud.get("/other", async () => ({ ok: true }))
    await loud.ready()
    await loud.inject({ method: "POST", url: "/v1/site/step", payload: JSON.stringify({ mark: "visit" }), headers: { "content-type": "text/plain", origin: "https://tools.nodaro.ai", "user-agent": CHROME, "x-forwarded-for": ADDRESS } })
    await __siteStepsSettledForTest()
    expect(lines.filter((l) => l.includes("/v1/site/step"))).toEqual([])
    // Another route still writes its lines: the quiet is this route's own.
    await loud.inject({ method: "GET", url: "/other" })
    expect(lines.some((l) => l.includes("/other"))).toBe(true)
    await loud.close()
  })

  it("needs no credential, and takes one", () => {
    expect(__isPublicRouteForTest("POST", "/v1/site/step")).toBe(true)
    expect(__isPublicRouteForTest("GET", "/v1/site/step")).toBe(false)
    expect(isAnonymousRoute("POST", "/v1/site/step")).toBe(true)
  })
})
