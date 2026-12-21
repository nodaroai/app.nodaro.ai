// The export store on the in-memory twin: every promise of the contract. The
// same contract runs on a real Redis in export-store.redis.test.ts, which is
// what proves the Lua.
import { describe } from "vitest"
import { createExportStore } from "../export-store.js"
import { createRunStore } from "../run-store.js"
import { keysFor, namespaceFor } from "../keys.js"
import { createSessionStore } from "../sessions.js"
import { FakeRedisServer } from "./fake-editor-agent-redis.js"
import { exportStoreContract, type ExportEnv } from "./export-store-contract.js"

const NAMESPACE = namespaceFor("https://app.test.example")

function fakeEnv(): ExportEnv {
  const clock = { now: 1_800_000_000_000 }
  const server = new FakeRedisServer(() => clock.now)
  return {
    clock,
    makeStores() {
      const client = server.client()
      const now = () => clock.now
      return {
        sessions: createSessionStore({ redis: async () => client, namespace: NAMESPACE, now }),
        exports: createExportStore({ redis: async () => client, namespace: NAMESPACE, now }),
        runs: createRunStore({ redis: async () => client, namespace: NAMESPACE, now }),
      }
    },
    async hset(key, field, value) {
      server.run("hset", [key, field, value])
    },
    runsKey: (sid) => keysFor(NAMESPACE).runs(sid),
    exportsKey: (sid) => keysFor(NAMESPACE).exports(sid),
  }
}

describe("the editor agent export store (in-memory twin)", () => {
  exportStoreContract(fakeEnv)
})
