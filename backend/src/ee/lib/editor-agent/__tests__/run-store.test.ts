// The run store on the in-memory twin: every promise of the contract. The same
// contract runs on a real Redis in run-store.redis.test.ts, which is what
// proves the Lua.
import { describe } from "vitest"
import { namespaceFor } from "../keys.js"
import { createRunStore } from "../run-store.js"
import { createSessionStore } from "../sessions.js"
import { FakeRedisServer } from "./fake-editor-agent-redis.js"
import { runStoreContract, type RunEnv } from "./run-store-contract.js"
import { runStoreEndContract } from "./run-store-end-contract.js"
import { runStoreSettleContract } from "./run-store-settle-contract.js"

const NAMESPACE = namespaceFor("https://app.test.example")

function fakeEnv(): RunEnv {
  const clock = { now: 1_800_000_000_000 }
  const server = new FakeRedisServer(() => clock.now)
  return {
    clock,
    makeStores(opts: { broken?: boolean } = {}) {
      const broken = new FakeRedisServer(() => clock.now)
      broken.broken = true
      const client = opts.broken ? broken.client() : server.client()
      const now = () => clock.now
      return {
        sessions: createSessionStore({ redis: async () => client, namespace: NAMESPACE, now }),
        runs: createRunStore({ redis: async () => client, namespace: NAMESPACE, now }),
      }
    },
    async dump() {
      return server.dump()
    },
    async ttl(key: string) {
      return server.ttlSeconds(key)
    },
    async hset(key: string, field: string, value: string) {
      server.run("hset", [key, field, value])
    },
    async hgetall(key: string) {
      return server.run("hgetall", [key]) as Record<string, string>
    },
  }
}

describe("the editor agent run store (in-memory twin)", () => {
  runStoreContract(fakeEnv)
  runStoreEndContract(fakeEnv, { clockMovesKeys: true })
  runStoreSettleContract(fakeEnv)
})
