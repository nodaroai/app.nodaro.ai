// The relay on the in-memory twin. The same contract runs on a real Redis, with
// real pub/sub connections, in relay.redis.test.ts.
import { describe } from "vitest"
import { namespaceFor } from "../keys.js"
import { FakeRedisServer, type FakeSubscriber } from "./fake-editor-agent-redis.js"
import { relayContract } from "./relay-contract.js"
import { relayEnvOn } from "./relay-env.js"

describe("the editor agent relay (in-memory twin)", () => {
  relayContract(async () => {
    const server = new FakeRedisServer()
    return relayEnvOn({
      namespace: namespaceFor("https://app.test.example"),
      command: () => server.client(),
      subscriber: () => server.subscriber(),
      async reconnect(connection) {
        ;(connection as FakeSubscriber).reconnect()
        await new Promise((resolve) => setTimeout(resolve, 10))
      },
      receivers: async (channel) => [...server.connections].filter((c) => c.channels.has(channel)).length,
      close: async () => undefined,
    })
  })
})
