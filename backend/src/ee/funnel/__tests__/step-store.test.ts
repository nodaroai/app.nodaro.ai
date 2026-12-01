import { describe, expect, it, vi } from "vitest"
import {
  TTL_SECONDS,
  firstTodayFor,
  joinNoteOf,
  noteForJoin,
  rowsFor,
  type StepDims,
  type StepMulti,
  type StepRedis,
} from "../step-store.js"
import { dayKeyOf, daySaltOf, underSalt } from "../day-key.js"
import { admitVisitor, NEW_VISITORS_PER_NETWORK_PER_DAY } from "../network-cap.js"

/** Redis in a Map: SET with NX/EX, GET, HGETALL, and MULTI of HSET/INCR/EXPIRE — and every expiry asked for. */
class FakeRedis implements StepRedis {
  /** Set to make the next transaction fail as a whole, applying none of its commands. */
  failExec = false

  readonly strings = new Map<string, string>()
  readonly hashes = new Map<string, Map<string, string>>()
  readonly expiries = new Map<string, number>()

  async set(key: string, value: string, ...args: (string | number)[]): Promise<string | null> {
    const flags = args.map(String)
    if (flags.includes("NX") && this.strings.has(key)) return null
    if (flags.includes("XX") && !this.strings.has(key)) return null
    this.strings.set(key, value)
    const ex = flags.indexOf("EX")
    if (ex >= 0) this.expiries.set(key, Number(flags[ex + 1]))
    return "OK"
  }
  async get(key: string): Promise<string | null> {
    return this.strings.get(key) ?? null
  }
  async del(key: string): Promise<number> {
    const had = this.strings.delete(key) || this.hashes.delete(key)
    this.expiries.delete(key)
    return had ? 1 : 0
  }
  multi(): StepMulti {
    const queued: Array<() => unknown> = []
    const tx: StepMulti = {
      incr: (key) => {
        queued.push(() => {
          const n = Number(this.strings.get(key) ?? "0") + 1
          this.strings.set(key, String(n))
          return n
        })
        return tx
      },
      hset: (key, fields) => {
        queued.push(() => {
          const hash = this.hashes.get(key) ?? new Map<string, string>()
          for (const [field, value] of Object.entries(fields)) hash.set(field, value)
          this.hashes.set(key, hash)
        })
        return tx
      },
      expire: (key, seconds) => {
        queued.push(() => {
          if (this.strings.has(key) || this.hashes.has(key)) this.expiries.set(key, seconds)
        })
        return tx
      },
      exec: async () => {
        if (this.failExec) throw new Error("EXECABORT")
        return queued.map((run) => [null, run() ?? 1] as [Error | null, unknown])
      },
    }
    return tx
  }
  async hgetall(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.hashes.get(key) ?? [])
  }
}

const failing: StepRedis = {
  set: () => Promise.reject(new Error("down")),
  get: () => Promise.reject(new Error("down")),
  hgetall: () => Promise.reject(new Error("down")),
  del: () => Promise.reject(new Error("down")),
  multi: () => {
    const tx: StepMulti = { hset: () => tx, incr: () => tx, expire: () => tx, exec: () => Promise.reject(new Error("down")) }
    return tx
  },
}

const dims = (over: Partial<StepDims> = {}): StepDims => ({
  env: "production",
  day: "2026-12-01",
  site: "tools.nodaro.ai",
  audience: "out",
  mark: "visit",
  service: "",
  reason: "",
  ...over,
})

describe("dayKeyOf", () => {
  it("the same address and user agent on the same day give the same key", async () => {
    const client = new FakeRedis()
    const a = await dayKeyOf(client, "production", "2026-12-01", "203.0.113.7", "Mozilla/5.0 X")
    const b = await dayKeyOf(client, "production", "2026-12-01", "203.0.113.7", "Mozilla/5.0 X")
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{32}$/)
  })

  it("another day, another address or another user agent give another key", async () => {
    const client = new FakeRedis()
    const a = await dayKeyOf(client, "production", "2026-12-01", "203.0.113.7", "Mozilla/5.0 X")
    expect(await dayKeyOf(client, "production", "2026-12-02", "203.0.113.7", "Mozilla/5.0 X")).not.toBe(a)
    expect(await dayKeyOf(client, "production", "2026-12-01", "203.0.113.8", "Mozilla/5.0 X")).not.toBe(a)
    expect(await dayKeyOf(client, "production", "2026-12-01", "203.0.113.7", "Mozilla/5.0 Y")).not.toBe(a)
  })

  it("the day salt lives in Redis only, for 48 hours, and is never the key itself", async () => {
    const client = new FakeRedis()
    const key = await dayKeyOf(client, "production", "2026-12-01", "203.0.113.7", "Mozilla/5.0 X")
    const salt = client.strings.get("step:production:salt:2026-12-01")
    expect(salt).toBeDefined()
    expect(Buffer.from(salt!, "base64")).toHaveLength(32)
    expect(client.expiries.get("step:production:salt:2026-12-01")).toBe(TTL_SECONDS)
    expect(TTL_SECONDS).toBe(172800)
    expect(key).not.toContain("203.0.113.7")
  })

  it("a Redis that fails makes it reject, so the caller counts nothing", async () => {
    await expect(dayKeyOf(failing, "production", "2026-12-01", "203.0.113.7", "Mozilla/5.0 X")).rejects.toThrow()
  })
})

describe("firstTodayFor", () => {
  it("is true the first time a key is seen for a row today, then false", async () => {
    const client = new FakeRedis()
    expect(await firstTodayFor(client, dims(), "k1")).toBe(true)
    expect(await firstTodayFor(client, dims(), "k1")).toBe(false)
  })

  it("another key, another row or another day is a first again", async () => {
    const client = new FakeRedis()
    await firstTodayFor(client, dims(), "k1")
    expect(await firstTodayFor(client, dims(), "k2")).toBe(true)
    expect(await firstTodayFor(client, dims({ mark: "pricing_open" }), "k1")).toBe(true)
    expect(await firstTodayFor(client, dims({ day: "2026-12-02" }), "k1")).toBe(true)
  })

  it("writes one key that expires after 48 hours", async () => {
    const client = new FakeRedis()
    await firstTodayFor(client, dims(), "k1")
    const keys = [...client.strings.keys()]
    expect(keys).toHaveLength(1)
    expect(keys[0]).toMatch(/^step:production:2026-12-01:s:[0-9a-f]{40}:k1$/)
    expect(client.expiries.get(keys[0])).toBe(TTL_SECONDS)
  })

  it("a Redis that fails counts nothing, and says so to the caller once per row", async () => {
    expect(await firstTodayFor(failing, dims(), "k1")).toBe(false)
    const onFail = vi.fn()
    expect(await firstTodayFor(failing, dims(), "k1", onFail)).toBe(false)
    expect(onFail).toHaveBeenCalledTimes(1)
    const fine = vi.fn()
    await firstTodayFor(new FakeRedis(), dims(), "k1", fine)
    expect(fine).not.toHaveBeenCalled()
  })
})

describe("rowsFor", () => {
  it("a step with a reason is counted on its row, on every reason, and on every site", () => {
    const rows = rowsFor(dims({ mark: "signin_shown", reason: "gift" }))
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => [r.site, r.reason])).toEqual([
      ["tools.nodaro.ai", "gift"],
      ["tools.nodaro.ai", "*"],
      ["*", "*"],
    ])
  })

  it("a step without a reason is counted on its row and on every site", () => {
    const rows = rowsFor(dims())
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => [r.site, r.reason])).toEqual([
      ["tools.nodaro.ai", ""],
      ["*", "*"],
    ])
  })

  it("each row keeps the rest of the step as it is", () => {
    for (const row of rowsFor(dims({ mark: "generate_blocked", service: "create-video", audience: "in" }))) {
      expect(row).toMatchObject({ env: "production", day: "2026-12-01", mark: "generate_blocked", service: "create-video", audience: "in" })
    }
  })

  it("every row is a first once for one key, so none is counted twice", async () => {
    const client = new FakeRedis()
    const rows = rowsFor(dims({ mark: "signin_shown", reason: "gift" }))
    const first = await Promise.all(rows.map((row) => firstTodayFor(client, row, "k1")))
    expect(first).toEqual([true, true, true])
    const again = await Promise.all(rows.map((row) => firstTodayFor(client, row, "k1")))
    expect(again).toEqual([false, false, false])
  })
})

describe("noteForJoin and joinNoteOf", () => {
  it("nothing noted reads as no visit", async () => {
    expect(await joinNoteOf(new FakeRedis(), "production", "2026-12-01", "k1")).toEqual({ visited: false, signin: null, blocked: null })
  })

  it("a step notes the visit, a sign-in's reason and a blocked service, for 48 hours", async () => {
    const client = new FakeRedis()
    await noteForJoin(client, "production", "2026-12-01", "k1", "visit", "", "")
    await noteForJoin(client, "production", "2026-12-01", "k1", "signin_shown", "", "gift")
    await noteForJoin(client, "production", "2026-12-01", "k1", "generate_blocked", "create-video", "")
    expect(await joinNoteOf(client, "production", "2026-12-01", "k1")).toEqual({ visited: true, signin: "gift", blocked: "create-video" })
    expect(client.expiries.get("step:production:2026-12-01:k:k1")).toBe(TTL_SECONDS)
  })

  it("any step is a visit", async () => {
    const client = new FakeRedis()
    await noteForJoin(client, "production", "2026-12-01", "k1", "pricing_open", "", "")
    expect(await joinNoteOf(client, "production", "2026-12-01", "k1")).toEqual({ visited: true, signin: null, blocked: null })
  })

  it("a transaction that fails leaves no note at all, so none is left without an expiry", async () => {
    const client = new FakeRedis()
    client.failExec = true
    await expect(noteForJoin(client, "production", "2026-12-01", "k1", "signin_shown", "", "gift")).resolves.toBeUndefined()
    expect(client.hashes.size).toBe(0)
    for (const key of client.hashes.keys()) expect(client.expiries.get(key)).toBe(TTL_SECONDS)
  })

  it("every hash written has its expiry", async () => {
    const client = new FakeRedis()
    await noteForJoin(client, "production", "2026-12-01", "k1", "generate_blocked", "create-video", "")
    await noteForJoin(client, "production", "2026-12-01", "k2", "visit", "", "")
    expect(client.hashes.size).toBe(2)
    for (const key of client.hashes.keys()) expect(client.expiries.get(key), key).toBe(TTL_SECONDS)
  })

  it("a Redis that fails is said nothing about, and reads as no visit", async () => {
    await expect(noteForJoin(failing, "production", "2026-12-01", "k1", "visit", "", "")).resolves.toBeUndefined()
    expect(await joinNoteOf(failing, "production", "2026-12-01", "k1")).toEqual({ visited: false, signin: null, blocked: null })
  })
})

describe("admitVisitor (the per-network cap)", () => {
  const admit = (client: StepRedis, key: string, network = "net-a") => admitVisitor(client, "production", "2026-12-01", key, network)

  it("admits 50 new visitor-days a network a day, then holds back each new one once", async () => {
    const client = new FakeRedis()
    expect(NEW_VISITORS_PER_NETWORK_PER_DAY).toBe(50)
    for (let i = 0; i < 50; i += 1) expect(await admit(client, `k${i}`), `k${i}`).toBe("counted")
    expect(await admit(client, "k50")).toBe("held-now")
    expect(await admit(client, "k51")).toBe("held-now")
    // Held earlier today: nothing more, and never held back twice.
    expect(await admit(client, "k50")).toBe("held")
    // Admitted earlier today: its other steps still count past the cap.
    expect(await admit(client, "k0")).toBe("counted")
    // Another network, or another day, starts at nothing.
    expect(await admit(client, "k52", "net-b")).toBe("counted")
    expect(await admitVisitor(client, "production", "2026-12-02", "k53", "net-a")).toBe("counted")
  })

  it("counts each new key once on its network, and every key it writes expires after 48 hours", async () => {
    const client = new FakeRedis()
    await admit(client, "k1")
    await admit(client, "k1")
    await admit(client, "k2")
    expect(client.strings.get("step:production:2026-12-01:n:net-a")).toBe("2")
    expect(client.strings.get("step:production:2026-12-01:v:k1")).toBe("ok")
    for (const key of client.strings.keys()) expect(client.expiries.get(key), key).toBe(TTL_SECONDS)
  })

  it("counts nothing for a key that stays pending, and reads it again a few times first", async () => {
    const client = new FakeRedis()
    await client.set("step:production:2026-12-01:v:k1", "pending", "EX", TTL_SECONDS, "NX")
    const get = vi.spyOn(client, "get")
    expect(await admitVisitor(client, "production", "2026-12-01", "k1", "net-a", { waitMs: 1 })).toBe("held")
    expect(get).toHaveBeenCalledTimes(1 + 3)
  })

  it("counts a step that meets pending once the verdict turns ok, and not once it turns held", async () => {
    const client = new FakeRedis()
    const verdict = "step:production:2026-12-01:v:k1"
    await client.set(verdict, "pending", "EX", TTL_SECONDS, "NX")
    const waiting = admitVisitor(client, "production", "2026-12-01", "k1", "net-a", { waitMs: 5 })
    client.strings.set(verdict, "ok")
    expect(await waiting).toBe("counted")
    client.strings.set(verdict, "pending")
    const held = admitVisitor(client, "production", "2026-12-01", "k1", "net-a", { waitMs: 5 })
    client.strings.set(verdict, "held")
    expect(await held).toBe("held")
  })

  it("counts nothing when a re-read fails", async () => {
    const client = new FakeRedis()
    await client.set("step:production:2026-12-01:v:k1", "pending", "EX", TTL_SECONDS, "NX")
    vi.spyOn(client, "get").mockResolvedValueOnce("pending").mockRejectedValueOnce(new Error("down"))
    expect(await admitVisitor(client, "production", "2026-12-01", "k1", "net-a", { waitMs: 1 })).toBe("held")
  })

  it("a counter that cannot be increased leaves the key pending: it counts nothing then, and all day", async () => {
    const client = new FakeRedis()
    client.failExec = true
    await expect(admit(client, "k1")).rejects.toThrow()
    client.failExec = false
    expect(client.strings.get("step:production:2026-12-01:v:k1")).toBe("pending")
    expect(await admitVisitor(client, "production", "2026-12-01", "k1", "net-a", { waitMs: 1 })).toBe("held")
    expect(client.strings.has("step:production:2026-12-01:n:net-a")).toBe(false)
  })

  it("tags a network under the day salt, so the tag is gone with it and differs from day to day", async () => {
    const client = new FakeRedis()
    const today = underSalt(await daySaltOf(client, "production", "2026-12-01"), "198.51.100.0")
    const tomorrow = underSalt(await daySaltOf(client, "production", "2026-12-02"), "198.51.100.0")
    expect(today).toMatch(/^[0-9a-f]{32}$/)
    expect(today).not.toBe(tomorrow)
    expect(today).not.toContain("198.51.100")
  })

  it("rejects when Redis fails, so the caller counts nothing", async () => {
    await expect(admit(failing, "k1")).rejects.toThrow()
  })
})
