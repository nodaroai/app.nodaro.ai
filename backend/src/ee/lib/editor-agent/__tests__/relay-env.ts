/** Builds the relay contract's env on any Redis: the store, relays standing for processes, and a count of what they publish. */
import { createChannelSubscriber, type SubscriberConnection } from "../channel-subscriber.js"
import { createRelay, type Relay } from "../relay.js"
import { createSessionStore, type EditorAgentRedis } from "../sessions.js"
import type { RelayEnv } from "./relay-contract.js"

export interface RelayEnvParts {
  namespace: string
  /** A command connection. */
  command(): EditorAgentRedis
  /** A new subscriber connection, and how to make it drop and come back. */
  subscriber(): SubscriberConnection
  reconnect(connection: SubscriberConnection): Promise<void>
  receivers(channel: string): Promise<number>
  close(): Promise<void>
}

export function relayEnvOn(parts: RelayEnvParts): RelayEnv {
  const storeClient = parts.command()
  const store = createSessionStore({ redis: async () => storeClient, namespace: parts.namespace })
  const relays = new Map<string, Relay>()
  const connections = new Map<string, SubscriberConnection>()
  const published = new Map<string, number>()
  const failingPublish = new Set<string>()

  /** A command connection that counts what it publishes (and fails a command's PUBLISH when told to). */
  const counting = (processId: string): EditorAgentRedis => {
    const inner = parts.command()
    return new Proxy(inner, {
      get(target, prop, receiver) {
        if (prop === "publish") {
          return async (channel: string, message: string) => {
            published.set(channel, (published.get(channel) ?? 0) + 1)
            if (failingPublish.has(processId) && message.includes('"type":"command"')) {
              // Delivered, then the reply lost: what a command timeout can leave.
              await target.publish(channel, message)
              throw new Error("Command timed out")
            }
            return target.publish(channel, message)
          }
        }
        const value = Reflect.get(target, prop, receiver) as unknown
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value
      },
    })
  }

  return {
    store,
    relay(processId) {
      let relay = relays.get(processId)
      if (!relay) {
        const client = counting(processId)
        relay = createRelay({
          store,
          redis: async () => client,
          namespace: parts.namespace,
          processId,
          subscriber: createChannelSubscriber(() => {
            const connection = parts.subscriber()
            connections.set(processId, connection)
            return connection
          }),
        })
        relays.set(processId, relay)
      }
      return relay
    },
    receivers: parts.receivers,
    commandsPublished: (sessionId) => published.get(store.keys.commands(sessionId)) ?? 0,
    failCommandPublish(processId, fail) {
      if (fail) failingPublish.add(processId)
      else failingPublish.delete(processId)
    },
    peek: (key) => storeClient.get(key),
    async reconnect(processId) {
      const connection = connections.get(processId)
      if (!connection) throw new Error(`process ${processId} has no subscriber yet`)
      await parts.reconnect(connection)
    },
    async close() {
      for (const relay of relays.values()) await relay.close()
      await parts.close()
    },
  }
}
