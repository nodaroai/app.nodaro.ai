import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"

const fake = vi.hoisted(() => {
  /** An in-memory Redis with the store's few commands; `fail` makes every command reject. */
  class FakeRedis {
    strings = new Map<string, string>()
    hashes = new Map<string, Record<string, string>>()
    fail = false
    calls = 0
    private check() {
      this.calls += 1
      if (this.fail) throw new Error("redis down")
    }
    async set(key: string, value: string, _ex: "EX", _seconds: number, mode: "NX" | "XX") {
      this.check()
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
  return {
    FakeRedis,
    redis: null as InstanceType<typeof FakeRedis> | null,
    profile: null as Record<string, unknown> | null,
    profileError: null as { message: string } | null,
  }
})

vi.mock("@/lib/supabase.js", () => {
  const maybeSingle = vi.fn(async () => ({ data: fake.profileError ? null : fake.profile, error: fake.profileError }))
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  return { supabase: { rpc: vi.fn(), from: vi.fn(() => ({ select })) } }
})
vi.mock("@/ee/funnel/redis.js", () => ({ stepRedis: vi.fn(async () => fake.redis) }))
vi.mock("@/ee/lib/site-step-config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/site-step-config.js")>()),
  getSiteStepConfig: vi.fn(async () => ({ offCountries: [] })),
}))

import { maybeJoinNewAccount, registerNewAccountJoin, type JoinRequest } from "../join.js"
import { dayKeyOf } from "../day-key.js"
import { noteForJoin, type StepRedis } from "../step-store.js"
import { supabase } from "../../../lib/supabase.js"
import { getSiteStepConfig } from "../../lib/site-step-config.js"

const rpc = vi.mocked(supabase.rpc)

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
const ADDRESS = "81.2.69.160"
const USER = "00000000-0000-4000-8000-0000000000aa"
const NOW = new Date("2026-12-01T15:00:00Z")
const DAY = "2026-12-01"

const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString()

let throttle: Map<string, number>

function request(over: Partial<JoinRequest> = {}, headers: Record<string, string> = {}): JoinRequest {
  return {
    authKind: "jwt",
    userId: USER,
    headers: { origin: "https://tools.nodaro.ai", "user-agent": CHROME, "x-forwarded-for": ADDRESS, "cf-ipcountry": "de", ...headers },
    log: { warn: vi.fn() } as unknown as JoinRequest["log"],
    ...over,
  }
}

const join = (req: JoinRequest = request(), status = 200) => maybeJoinNewAccount(req, status, { throttle, now: () => NOW })

const bumps = () => rpc.mock.calls.filter(([fn]) => fn === "bump_site_step").map(([, args]) => args as Record<string, unknown>)

/** Notes the visitor's anonymous steps of today, as the route would. */
async function visitorDid(...steps: Array<{ mark: string; service?: string; reason?: string }>) {
  const redis = fake.redis!
  const key = await dayKeyOf(redis, "production", DAY, ADDRESS, CHROME)
  for (const s of steps) await noteForJoin(redis, "production", DAY, key, s.mark, s.service ?? "", s.reason ?? "")
}

beforeEach(() => {
  vi.clearAllMocks()
  fake.redis = new fake.FakeRedis()
  fake.profile = { created_at: hoursAgo(2), role: "user", email: "someone@example.com" }
  fake.profileError = null
  rpc.mockResolvedValue({ data: null, error: null } as never)
  vi.stubEnv("RUNTIME_ENV", "")
  vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production")
  throttle = new Map()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("maybeJoinNewAccount", () => {
  it("joins a 2-hour-old account to its visitor's day: counted visitor and the service it was blocked on", async () => {
    await visitorDid({ mark: "visit" }, { mark: "generate_blocked", service: "create-video" })
    await join()
    const base = { p_day: DAY, p_env: "production", p_audience: "in", p_mark: "signup", p_country: "DE", p_device: "desktop" }
    expect(bumps()).toEqual([
      { ...base, p_site: "tools.nodaro.ai", p_service: "", p_reason: "counted-visitor" },
      { ...base, p_site: "tools.nodaro.ai", p_service: "", p_reason: "*" },
      { ...base, p_site: "*", p_service: "", p_reason: "counted-visitor" },
      { ...base, p_site: "*", p_service: "", p_reason: "*" },
      { ...base, p_site: "tools.nodaro.ai", p_service: "create-video", p_reason: "after-blocked" },
      { ...base, p_site: "*", p_service: "create-video", p_reason: "after-blocked" },
    ])
  })

  it("says the sign-in reason, and files a request with no site under every site only", async () => {
    await visitorDid({ mark: "signin_shown", reason: "app-login-page" })
    await join(request({}, { origin: "" }))
    expect(bumps().map((b) => [b.p_site, b.p_service, b.p_reason])).toEqual([
      ["*", "", "counted-visitor"],
      ["*", "", "*"],
      ["*", "", "after-signin-app-login-page"],
    ])
  })

  it("a new account nobody counted as a visitor is 'not-counted'", async () => {
    await join()
    expect(bumps().map((b) => [b.p_site, b.p_reason])).toEqual([
      ["tools.nodaro.ai", "not-counted"],
      ["tools.nodaro.ai", "*"],
      ["*", "not-counted"],
      ["*", "*"],
    ])
  })

  it("a 3-day-old account bumps nothing", async () => {
    fake.profile = { created_at: hoursAgo(72), role: "user", email: "someone@example.com" }
    await visitorDid({ mark: "visit" })
    await join()
    expect(bumps()).toEqual([])
  })

  it("a second request bumps nothing, even past the in-process throttle", async () => {
    await join()
    const first = bumps().length
    expect(first).toBeGreaterThan(0)
    await join()
    throttle.clear()
    await join()
    expect(bumps()).toHaveLength(first)
  })

  it("an internal account bumps nothing", async () => {
    fake.profile = { created_at: hoursAgo(1), role: "user", email: "staff@nodaro.ai" }
    await join()
    fake.redis = new fake.FakeRedis()
    throttle.clear()
    fake.profile = { created_at: hoursAgo(1), role: "admin", email: "someone@example.com" }
    await join()
    expect(bumps()).toEqual([])
  })

  it("swallows a Redis error", async () => {
    fake.redis!.fail = true
    await expect(join()).resolves.toBeUndefined()
    expect(bumps()).toEqual([])
  })

  it("swallows a profile read that throws, and a bump that throws", async () => {
    vi.mocked(supabase.from).mockImplementationOnce(() => {
      throw new Error("db down")
    })
    await expect(join()).resolves.toBeUndefined()
    fake.redis = new fake.FakeRedis()
    throttle.clear()
    rpc.mockRejectedValue(new Error("rpc down"))
    await expect(join()).resolves.toBeUndefined()
  })

  it("hands the account back when its profile cannot be read, so a later request joins it", async () => {
    const claim = `step:production:joined:${USER}`
    for (const fail of [
      () => {
        fake.profileError = { message: "db down" }
      },
      () => {
        fake.profile = null
      },
      () => {
        vi.mocked(supabase.from).mockImplementationOnce(() => {
          throw new Error("db down")
        })
      },
    ]) {
      fail()
      await join()
      expect(fake.redis!.strings.has(claim)).toBe(false)
      expect(bumps()).toEqual([])
      fake.profileError = null
      fake.profile = { created_at: hoursAgo(2), role: "user", email: "someone@example.com" }
      throttle.clear()
    }
    await join()
    expect(fake.redis!.strings.has(claim)).toBe(true)
    expect(bumps().length).toBeGreaterThan(0)
  })

  it("keeps the account claimed once an answer is final or a count was tried", async () => {
    const claim = `step:production:joined:${USER}`
    fake.profile = { created_at: hoursAgo(72), role: "user", email: "someone@example.com" }
    await join()
    expect(fake.redis!.strings.has(claim)).toBe(true)
    fake.redis = new fake.FakeRedis()
    throttle.clear()
    fake.profile = { created_at: hoursAgo(1), role: "user", email: "staff@nodaro.ai" }
    await join()
    expect(fake.redis!.strings.has(claim)).toBe(true)
    fake.redis = new fake.FakeRedis()
    throttle.clear()
    fake.profile = { created_at: hoursAgo(1), role: "user", email: "someone@example.com" }
    rpc.mockRejectedValue(new Error("rpc down"))
    await join()
    expect(fake.redis!.strings.has(claim)).toBe(true)
  })

  it("its fake answers the store's whole interface", () => {
    const client: StepRedis = new fake.FakeRedis()
    expect(typeof client.del).toBe("function")
  })

  it("skips without touching Redis: not a session, no account, not 2xx, a bot, no address, another environment", async () => {
    await join(request({ authKind: "api_token" }))
    await join(request({ userId: undefined }))
    await join(request(), 401)
    await join(request(), 302)
    await join(request({}, { "user-agent": GOOGLEBOT }))
    await join(request({ headers: { "user-agent": CHROME } }))
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "development")
    await join()
    expect(fake.redis!.calls).toBe(0)
    expect(bumps()).toEqual([])
  })

  it("joins nothing from a staging page on production, and leaves the account unclaimed for its real request", async () => {
    await join(request({}, { origin: "https://next.tools.nodaro.ai" }))
    expect(fake.redis!.calls).toBe(0)
    expect(bumps()).toEqual([])
    // Its first request from a production page still joins it.
    await join()
    expect(bumps().length).toBeGreaterThan(0)
  })

  it("files a staging page's sign-up under staging on the staging backend", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging")
    await join(request({}, { origin: "https://next.tools.nodaro.ai" }))
    expect(bumps()[0]).toMatchObject({ p_env: "staging", p_site: "tools.nodaro.ai" })
  })

  it("counts no sign-up in a country the region switch turns off, or anywhere under '*'", async () => {
    vi.mocked(getSiteStepConfig).mockResolvedValueOnce({ offCountries: ["DE"] })
    await join()
    expect(bumps()).toEqual([])
    fake.redis = new fake.FakeRedis()
    throttle.clear()
    vi.mocked(getSiteStepConfig).mockResolvedValueOnce({ offCountries: ["*"] })
    await join(request({}, { "cf-ipcountry": "FR" }))
    expect(bumps()).toEqual([])
    fake.redis = new fake.FakeRedis()
    throttle.clear()
    vi.mocked(getSiteStepConfig).mockResolvedValueOnce({ offCountries: ["DE"] })
    await join(request({}, { "cf-ipcountry": "FR" }))
    expect(bumps()[0]).toMatchObject({ p_country: "FR" })
  })

  it("asks Redis at most once an hour per account in this process", async () => {
    fake.profile = { created_at: hoursAgo(72), role: "user", email: "someone@example.com" }
    await join()
    const calls = fake.redis!.calls
    expect(calls).toBe(1)
    await join()
    await join()
    expect(fake.redis!.calls).toBe(calls)
  })

  it("keeps the throttle under 10 000 accounts", async () => {
    for (let i = 0; i < 10_000; i += 1) throttle.set(`u${i}`, NOW.getTime())
    await join()
    expect(throttle.size).toBeLessThanOrEqual(10_000)
    expect(throttle.has(USER)).toBe(true)
  })
})

describe("registerNewAccountJoin", () => {
  it("does not hold the answer while the join is pending", async () => {
    let release: () => void = () => undefined
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const join = vi.fn((_req: unknown, _status: number) => pending)
    const app = Fastify()
    app.addHook("onRequest", async (req) => {
      req.userId = USER
      req.authKind = "jwt"
    })
    registerNewAccountJoin(app, join)
    // A hook after it runs only once the join's hook has returned: it must not wait for the join.
    let next = false
    app.addHook("onResponse", async () => {
      next = true
    })
    app.get("/x", async () => ({ ok: true }))
    await app.ready()
    const res = await app.inject({ method: "GET", url: "/x" })
    expect(res.statusCode).toBe(200)
    expect(join).toHaveBeenCalledTimes(1)
    expect(join.mock.calls[0]?.[1]).toBe(200)
    await vi.waitFor(() => expect(next).toBe(true))
    release()
    await app.close()
  })
})
