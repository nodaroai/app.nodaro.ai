// The site-step store against a REAL Redis — the fake in step-store.test.ts
// replays what the store sends, which cannot catch Redis answering differently
// (SET's NX/EX argument form, an HGETALL reply shape). Skipped (not failed)
// when no Redis is reachable; CI's "FFmpeg Ledger (real Redis)" job sets
// FFMPEG_LEDGER_REQUIRE_REDIS=1, where an unreachable Redis FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under an environment name of its own (every key starts
// `step:<env>:`), deleted afterwards, so it never touches live counts.
import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"
import { dayKeyOf } from "../day-key.js"
import { admitVisitor, NEW_VISITORS_PER_NETWORK_PER_DAY } from "../network-cap.js"
import { TTL_SECONDS, firstTodayFor, joinNoteOf, noteForJoin, rowsFor, type StepDims, type StepRedis } from "../step-store.js"

const URL = process.env.FFMPEG_LEDGER_TEST_REDIS_URL ?? "redis://localhost:6379"
const ENV = `test-${randomUUID()}`
const DAY = "2026-12-01"

async function connect(): Promise<IORedis | undefined> {
  const client = new IORedis(URL, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 500, enableOfflineQueue: false })
  client.on("error", () => undefined)
  try {
    await client.connect()
    await client.ping()
    return client
  } catch {
    client.disconnect()
    return undefined
  }
}

const redis = await connect()
afterAll(async () => {
  if (!redis) return
  const keys = await redis.keys(`step:${ENV}:*`)
  if (keys.length > 0) await redis.del(...keys)
  redis.disconnect()
})

describe.runIf(process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1")("the real-Redis suite is required here", () => {
  it("a Redis is reachable, so the suite below runs instead of skipping", () => {
    expect(redis, `no Redis reachable at ${URL} (FFMPEG_LEDGER_REQUIRE_REDIS=1)`).toBeDefined()
  })
})

describe.skipIf(!redis)("the site-step store on a real Redis", () => {
  const dims: StepDims = { env: ENV, day: DAY, site: "tools.nodaro.ai", audience: "out", mark: "signin_shown", service: "", reason: "gift" }

  it("one key a day per visitor, each row counted once, a note to join, and every key gone within 48 hours", async () => {
    const key = await dayKeyOf(redis!, ENV, DAY, "203.0.113.7", "Mozilla/5.0 X")
    expect(await dayKeyOf(redis!, ENV, DAY, "203.0.113.7", "Mozilla/5.0 X")).toBe(key)

    const rows = rowsFor(dims)
    expect(await Promise.all(rows.map((row) => firstTodayFor(redis!, row, key)))).toEqual([true, true, true])
    expect(await Promise.all(rows.map((row) => firstTodayFor(redis!, row, key)))).toEqual([false, false, false])

    await noteForJoin(redis!, ENV, DAY, key, "signin_shown", "", "gift")
    await noteForJoin(redis!, ENV, DAY, key, "generate_blocked", "create-video", "")
    expect(await joinNoteOf(redis!, ENV, DAY, key)).toEqual({ visited: true, signin: "gift", blocked: "create-video" })
    const noteTtl = await redis!.ttl(`step:${ENV}:${DAY}:k:${key}`)
    expect(noteTtl).toBeGreaterThan(0)
    expect(noteTtl).toBeLessThanOrEqual(TTL_SECONDS)

    const keys = await redis!.keys(`step:${ENV}:*`)
    // The salt, three rows and the join note.
    expect(keys).toHaveLength(5)
    for (const k of keys) {
      const ttl = await redis!.ttl(k)
      expect(ttl, k).toBeGreaterThan(0)
      expect(ttl, k).toBeLessThanOrEqual(TTL_SECONDS)
    }
  })

  it("DEL hands a claim back, so the next SET NX wins again", async () => {
    // Through the store's own interface: ioredis' client must answer it as typed.
    const client: StepRedis = redis!
    const claim = `step:${ENV}:joined:${randomUUID()}`
    expect(await client.set(claim, "1", "EX", TTL_SECONDS, "NX")).toBe("OK")
    expect(await client.set(claim, "1", "EX", TTL_SECONDS, "NX")).toBeNull()
    expect(await client.del(claim)).toBe(1)
    expect(await client.set(claim, "1", "EX", TTL_SECONDS, "NX")).toBe("OK")
  })

  it("the per-network cap: INCR and its expiry in one transaction, 50 admitted, the next held back once", async () => {
    const DAY2 = "2026-12-02"
    const admit = (key: string) => admitVisitor(redis!, ENV, DAY2, key, "net-tag")
    // The network has brought 49 new visitor-days today already.
    await redis!.set(`step:${ENV}:${DAY2}:n:net-tag`, String(NEW_VISITORS_PER_NETWORK_PER_DAY - 1), "EX", TTL_SECONDS)
    expect(await admit("k0")).toBe("counted")
    expect(await admit("k-over")).toBe("held-now")
    expect(await admit("k-over")).toBe("held")
    expect(await admit("k0")).toBe("counted")
    expect(await redis!.get(`step:${ENV}:${DAY2}:n:net-tag`)).toBe(String(NEW_VISITORS_PER_NETWORK_PER_DAY + 1))
    for (const k of await redis!.keys(`step:${ENV}:${DAY2}:*`)) {
      const ttl = await redis!.ttl(k)
      expect(ttl, k).toBeGreaterThan(0)
      expect(ttl, k).toBeLessThanOrEqual(TTL_SECONDS)
    }
  })

  it("the per-network cap holds when each new key is sent twice at once: none slips, each is held back once", async () => {
    const DAY3 = "2026-12-03"
    const N = 40
    // 50 already admitted on the network today.
    await redis!.set(`step:${ENV}:${DAY3}:n:pairs`, String(NEW_VISITORS_PER_NETWORK_PER_DAY), "EX", TTL_SECONDS)
    const answers = await Promise.all(
      Array.from({ length: N }, (_, i) => Promise.all([0, 1].map(() => admitVisitor(redis!, ENV, DAY3, `pair-${i}`, "pairs")))),
    )
    const all = answers.flat()
    expect(all.filter((a) => a === "counted")).toHaveLength(0)
    expect(all.filter((a) => a === "held-now")).toHaveLength(N)
    // One of each pair decided it; the other counted nothing.
    for (const pair of answers) expect(pair.sort()).toEqual(["held", "held-now"])
  })

  it("a page's two first steps of the day, arriving together under the cap, both count", async () => {
    const DAY4 = "2026-12-04"
    const keys = Array.from({ length: 10 }, (_, i) => `first-${i}`)
    // The header's visit and the page's service_open, for each new visitor, at once.
    const answers = await Promise.all(keys.map((key) => Promise.all([0, 1].map(() => admitVisitor(redis!, ENV, DAY4, key, "honest")))))
    for (const pair of answers) expect(pair).toEqual(["counted", "counted"])
    expect(await redis!.get(`step:${ENV}:${DAY4}:n:honest`)).toBe(String(keys.length))
  })
})
