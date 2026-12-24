// The MCP upload lanes' in-flight scripts against a REAL Redis — the twin in
// routes/__tests__/mcp-uploads-become-media.test.ts replays what the scripts
// mean, which cannot catch Redis answering differently (an argument order, a
// string compared with a number, a prune that does not run). Skipped (not
// failed) when no Redis is reachable; CI's "FFmpeg Ledger (real Redis)" job sets
// FFMPEG_LEDGER_REQUIRE_REDIS=1, where an unreachable Redis FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under a random user id, its keys deleted afterwards.
import { afterAll, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"

// The module's default client is never used here: each call is handed the real one.
vi.mock("../queue.js", () => ({ redis: {} }))

import {
  INFLIGHT_UPLOAD_TTL_MS,
  MAX_INFLIGHT_TOKEN_UPLOADS,
  inflightLinkKey,
  inflightUploadsKey,
  takeInflightUpload,
  type InflightClient,
} from "../token-upload-inflight.js"

const URL = process.env.FFMPEG_LEDGER_TEST_REDIS_URL ?? "redis://localhost:6379"
const USER = `inflight-test-${randomUUID()}`
const links: string[] = []
const link = () => {
  const id = `${USER}-${links.length}`
  links.push(id)
  return id
}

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
const client = redis as unknown as InflightClient
afterAll(async () => {
  if (!redis) return
  await redis.del(inflightUploadsKey(USER), ...links.map(inflightLinkKey))
  redis.disconnect()
})

if (!redis && process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1") {
  throw new Error(`token-upload in-flight scripts: no Redis at ${URL}, and this job requires one`)
}

describe.skipIf(!redis)("token-upload in-flight scripts, on a real Redis", () => {
  it("takes a link once, refuses it while held, and gives it back only to its holder", async () => {
    const a = link()
    const held = await takeInflightUpload(USER, a, Date.now(), client, client)
    expect(held.taken).toBe(true)
    expect(await takeInflightUpload(USER, a, Date.now(), client, client)).toEqual({ taken: false, reason: "link_busy" })
    // Another request's release (a different holder) leaves the lock in place.
    await redis!.set(inflightLinkKey(a), "someone-else", "PX", 60_000)
    if (held.taken) await held.release()
    expect(await redis!.get(inflightLinkKey(a))).toBe("someone-else")
    await redis!.del(inflightLinkKey(a))
    expect((await takeInflightUpload(USER, a, Date.now(), client, client)).taken).toBe(true)
  })

  it("holds an account to its cap, and frees a place when one is given back", async () => {
    await redis!.del(inflightUploadsKey(USER))
    const held = []
    for (let i = 0; i < MAX_INFLIGHT_TOKEN_UPLOADS; i++) {
      const h = await takeInflightUpload(USER, link(), Date.now(), client, client)
      expect(h.taken).toBe(true)
      held.push(h)
    }
    expect(await takeInflightUpload(USER, link(), Date.now(), client, client)).toEqual({ taken: false, reason: "too_many" })
    const first = held[0]!
    if (first.taken) await first.release()
    expect((await takeInflightUpload(USER, link(), Date.now(), client, client)).taken).toBe(true)
    await redis!.del(inflightUploadsKey(USER))
  })

  it("prunes places past their expiry before counting (a process that died frees its places)", async () => {
    await redis!.del(inflightUploadsKey(USER))
    const past = Date.now() - 2 * INFLIGHT_UPLOAD_TTL_MS
    for (let i = 0; i < MAX_INFLIGHT_TOKEN_UPLOADS; i++) {
      await redis!.zadd(inflightUploadsKey(USER), past, `dead-${i}`)
    }
    expect((await takeInflightUpload(USER, link(), Date.now(), client, client)).taken).toBe(true)
    expect(await redis!.zcard(inflightUploadsKey(USER))).toBe(1)
    await redis!.del(inflightUploadsKey(USER))
  })

  it("sets both keys to expire after the hold's lifetime", async () => {
    const a = link()
    await takeInflightUpload(USER, a, Date.now(), client, client)
    const lockTtl = await redis!.pttl(inflightLinkKey(a))
    const setTtl = await redis!.pttl(inflightUploadsKey(USER))
    expect(lockTtl).toBeGreaterThan(INFLIGHT_UPLOAD_TTL_MS - 5_000)
    expect(lockTtl).toBeLessThanOrEqual(INFLIGHT_UPLOAD_TTL_MS)
    expect(setTtl).toBeGreaterThan(INFLIGHT_UPLOAD_TTL_MS - 5_000)
  })
})
