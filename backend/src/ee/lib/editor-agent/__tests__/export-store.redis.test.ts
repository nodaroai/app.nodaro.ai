// The export store against a REAL Redis and the real Lua. The twin in
// export-store.test.ts runs every script atomically by construction, so the
// race ("two starts at once: one wins") and a Lua mistake are proven only here.
// Skipped (not failed) when no Redis is reachable; CI's "FFmpeg Ledger (real
// Redis)" job sets FFMPEG_LEDGER_REQUIRE_REDIS=1, where it FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under a namespace of its own, deleted afterwards.
import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"
import { createExportStore } from "../export-store.js"
import { createRunStore } from "../run-store.js"
import { keysFor } from "../keys.js"
import { createSessionStore, type EditorAgentRedis } from "../sessions.js"
import { exportStoreContract, type ExportEnv } from "./export-store-contract.js"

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

afterAll(async () => {
  if (!redis) return
  const keys = await redis.keys(`${NAMESPACE}*`)
  if (keys.length > 0) await redis.del(...keys)
  redis.disconnect()
})

describe.runIf(process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1")("the real-Redis export store suite is required here", () => {
  it("a Redis is reachable, so the suite below runs instead of skipping", () => {
    expect(redis, `no Redis reachable at ${URL} (FFMPEG_LEDGER_REQUIRE_REDIS=1)`).toBeDefined()
  })
})

function realEnv(): ExportEnv {
  const clock = { now: Date.now() }
  // A namespace per case, so one case's hourly count never reaches another's.
  const namespace = `${NAMESPACE}${randomUUID()}:`
  return {
    clock,
    makeStores() {
      const client = redis! as unknown as EditorAgentRedis
      const now = () => clock.now
      return {
        sessions: createSessionStore({ redis: async () => client, namespace, now }),
        exports: createExportStore({ redis: async () => client, namespace, now }),
        runs: createRunStore({ redis: async () => client, namespace, now }),
      }
    },
    async hset(key, field, value) {
      await redis!.hset(key, field, value)
    },
    runsKey: (sid) => keysFor(namespace).runs(sid),
    exportsKey: (sid) => keysFor(namespace).exports(sid),
  }
}

describe.skipIf(!redis)("the editor agent export store on a real Redis", () => {
  exportStoreContract(realEnv)
})
