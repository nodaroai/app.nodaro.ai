// The editor agent relay against a REAL Redis, each "process" on its own
// pub/sub connection: what the twin in relay.test.ts cannot prove — PUBLISH's
// receiver counts, a subscription that really comes back after its connection
// drops, the pending command taken exactly once. Skipped (not failed) when no
// Redis is reachable; CI's "FFmpeg Ledger (real Redis)" job sets
// FFMPEG_LEDGER_REQUIRE_REDIS=1, where an unreachable Redis FAILS instead.
//
// It talks to FFMPEG_LEDGER_TEST_REDIS_URL, else localhost:6379 — deliberately
// NOT REDIS_URL — under a namespace of its own, deleted afterwards.
import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import IORedis from "ioredis"
import type { EditorAgentRedis } from "../sessions.js"
import { streamRoutesApp, streamRoutesContract } from "../../../routes/__tests__/editor-agent-stream-contract.js"
import { relayContract } from "./relay-contract.js"
import { relayEnvOn } from "./relay-env.js"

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

describe.runIf(process.env.FFMPEG_LEDGER_REQUIRE_REDIS === "1")("the real-Redis suite is required here", () => {
  it("a Redis is reachable, so the suite below runs instead of skipping", () => {
    expect(redis, `no Redis reachable at ${URL} (FFMPEG_LEDGER_REQUIRE_REDIS=1)`).toBeDefined()
  })
})

describe.skipIf(!redis)("the editor agent relay on a real Redis", () => {
  relayContract(async () => {
    const opened: IORedis[] = []
    const open = (options: { autoResubscribe?: boolean } = {}) => {
      const c = new IORedis(URL, options)
      c.on("error", () => undefined)
      opened.push(c)
      return c
    }
    const namespace = `${NAMESPACE}${randomUUID()}:`
    return relayEnvOn({
      namespace,
      command: () => open() as unknown as EditorAgentRedis,
      // As in production: ioredis does not subscribe again by itself, so the reconnect case
      // proves the subscriber's own "ready" handler does.
      subscriber: () => open({ autoResubscribe: false }),
      async reconnect(connection) {
        const c = connection as unknown as IORedis
        const back = new Promise((resolve) => c.once("ready", resolve))
        // Drops the socket; ioredis reconnects on its own, as after a network blip.
        c.disconnect(true)
        await back
        await new Promise((resolve) => setTimeout(resolve, 50))
      },
      async receivers(channel) {
        const reply = (await redis!.call("PUBSUB", "NUMSUB", channel)) as [string, number]
        return Number(reply[1])
      },
      async close() {
        for (const c of opened) c.disconnect()
      },
    })
  })
})

// The tab's stream and heartbeat routes, served by Fastify over real sockets with the store and
// relays on this Redis: two streams attaching at once, and heartbeats racing a stream's leaving.
describe.skipIf(!redis)("the editor tab's stream and heartbeat routes on a real Redis", () => {
  const opened: IORedis[] = []
  afterAll(() => {
    for (const c of opened) c.disconnect()
  })
  streamRoutesContract(() => {
    const open = (options: { autoResubscribe?: boolean } = {}) => {
      const c = new IORedis(URL, options)
      c.on("error", () => undefined)
      opened.push(c)
      return c
    }
    return streamRoutesApp({
      namespace: `${NAMESPACE}${randomUUID()}:`,
      command: () => open() as unknown as EditorAgentRedis,
      subscriber: () => open({ autoResubscribe: false }),
    })
  })
})
