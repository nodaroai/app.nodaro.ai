// The run store against a REAL Redis and the real Lua. The twin in
// run-store.test.ts runs every script atomically by construction, so the races
// ("two starts at once: one starts") and a Lua mistake are proven only here.
// Skipped (not failed) when no Redis is reachable; CI's "FFmpeg Ledger (real
// Redis)" job sets FFMPEG_LEDGER_REQUIRE_REDIS=1, where it FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under a namespace of its own, deleted afterwards.
import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"
import { createRunStore } from "../run-store.js"
import { createSessionStore, type EditorAgentRedis } from "../sessions.js"
import { runStoreContract, type RunEnv } from "./run-store-contract.js"
import { runStoreEndContract } from "./run-store-end-contract.js"
import { runStoreSettleContract } from "./run-store-settle-contract.js"

const URL = process.env.FFMPEG_LEDGER_TEST_REDIS_URL ?? "redis://localhost:6379"
const NAMESPACE = `editor-agent:test-${randomUUID()}:`

async function connect(url: string): Promise<IORedis | undefined> {
  const client = new IORedis(url, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 500, enableOfflineQueue: false })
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

const redis = await connect(URL)
/** A client whose every command fails at once: nothing listens on this port. */
const unreachable = new IORedis("redis://127.0.0.1:1", { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 200, enableOfflineQueue: false })
unreachable.on("error", () => undefined)

afterAll(async () => {
  unreachable.disconnect()
  if (!redis) return
  const keys = await redis.keys(`${NAMESPACE}*`)
  if (keys.length > 0) await redis.del(...keys)
  redis.disconnect()
})

describe.runIf(process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1")("the real-Redis run store suite is required here", () => {
  it("a Redis is reachable, so the suite below runs instead of skipping", () => {
    expect(redis, `no Redis reachable at ${URL} (FFMPEG_LEDGER_REQUIRE_REDIS=1)`).toBeDefined()
  })
})

function realEnv(): RunEnv {
  const clock = { now: Date.now() }
  // A namespace per case, so one case's sessions never count toward another's cap.
  const namespace = `${NAMESPACE}${randomUUID()}:`
  return {
    clock,
    makeStores(opts: { broken?: boolean } = {}) {
      const client = (opts.broken ? unreachable : redis!) as unknown as EditorAgentRedis
      const now = () => clock.now
      return {
        sessions: createSessionStore({ redis: async () => client, namespace, now }),
        runs: createRunStore({ redis: async () => client, namespace, now }),
      }
    },
    async dump() {
      const keys = await redis!.keys(`${namespace}*`)
      const out: string[] = []
      for (const key of keys) {
        out.push(key)
        const type = await redis!.type(key)
        if (type === "string") out.push((await redis!.get(key)) ?? "")
        if (type === "hash") out.push(...Object.entries(await redis!.hgetall(key)).flat())
        if (type === "set") out.push(...(await redis!.smembers(key)))
      }
      return out
    },
    ttl: (key: string) => redis!.ttl(key),
    async hset(key: string, field: string, value: string) {
      await redis!.hset(key, field, value)
    },
    hgetall: (key: string) => redis!.hgetall(key),
  }
}

describe.skipIf(!redis)("the editor agent run store on a real Redis", () => {
  // Fewer random orders than on the twin: each step is a round trip here, and two at once race for real.
  runStoreContract(realEnv, { randomRounds: 4 })
  // The clock here moves only what the scripts are told is now: Redis expires keys on its own time.
  runStoreEndContract(realEnv, { clockMovesKeys: false })
  runStoreSettleContract(realEnv)
})
