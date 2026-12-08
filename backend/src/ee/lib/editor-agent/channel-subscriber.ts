/**
 * The process's one subscribed connection for editor agent sessions, opened on
 * first use (a worker process never opens it). It carries `cmd:<sid>` for each
 * tab stream this process holds and this process's `reply:<processId>`.
 *
 * Copied from the concurrency lanes' wake subscriber: a subscribed connection
 * can issue no other command, so it is a dedicated duplicate, and every
 * (re)connection subscribes again to every channel still listened to, so a
 * reconnect never leaves a stream deaf to its commands or a call deaf to its
 * answer. A channel is unsubscribed as soon as its last listener leaves, so
 * PUBLISH's receiver count stays honest: a session whose stream closed counts
 * no receiver here, and the call is refused at once (`tab_not_connected`)
 * instead of waiting out its budget.
 */
import { EditorAgentStoreError } from "./errors.js"

/** What the subscriber needs of a Redis connection (an ioredis duplicate in production). */
export interface SubscriberConnection {
  on(event: "message", listener: (channel: string, message: string) => void): unknown
  on(event: "ready", listener: () => void): unknown
  on(event: "error", listener: (err: Error) => void): unknown
  subscribe(...channels: string[]): Promise<unknown>
  unsubscribe(...channels: string[]): Promise<unknown>
  quit(): Promise<unknown>
  disconnect(): void
}

export interface ChannelSubscriber {
  /** Hands every message on `channel` to `handler`; resolves once subscribed. The returned function stops listening. */
  listen(channel: string, handler: (message: string) => void): Promise<() => Promise<void>>
  close(): Promise<void>
}

/** A subscription Redis has not confirmed in this long is given up on: the caller refuses rather than waits on a dead Redis. */
export const SUBSCRIBE_TIMEOUT_MS = 4_000

type Log = { warn: (message: string) => void }
const defaultLog: Log = { warn: (message) => console.warn(message) }

export function createChannelSubscriber(connect: () => SubscriberConnection, log: Log = defaultLog): ChannelSubscriber {
  let connection: SubscriberConnection | null = null
  let closed = false
  const handlers = new Map<string, Set<(message: string) => void>>()
  const subscribing = new Map<string, Promise<void>>()

  const open = (): SubscriberConnection => {
    if (connection) return connection
    const c = connect()
    c.on("error", (err: Error) => log.warn(`[editor-agent] subscriber: ${err.message}`))
    c.on("message", (channel: string, message: string) => {
      for (const handler of [...(handlers.get(channel) ?? [])]) {
        try {
          handler(message)
        } catch (err) {
          log.warn(`[editor-agent] a ${channel.split(":").at(-2) ?? "channel"} message handler threw: ${(err as Error).message}`)
        }
      }
    })
    // Every (re)connection subscribes again, so a reconnect never leaves a listener deaf.
    c.on("ready", () => {
      const channels = [...handlers.keys()]
      if (closed || channels.length === 0) return
      c.subscribe(...channels).catch((err: unknown) => log.warn(`[editor-agent] subscriber could not subscribe again: ${(err as Error).message}`))
    })
    connection = c
    return c
  }

  const subscribe = (c: SubscriberConnection, channel: string): Promise<void> => {
    let timer: NodeJS.Timeout | undefined
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer to SUBSCRIBE in ${SUBSCRIBE_TIMEOUT_MS} ms`)), SUBSCRIBE_TIMEOUT_MS)
      timer.unref?.()
    })
    return Promise.race([c.subscribe(channel), timedOut]).then(
      () => clearTimeout(timer),
      (err: unknown) => {
        clearTimeout(timer)
        throw new EditorAgentStoreError(err)
      },
    )
  }

  const unsubscribeIfUnused = async (c: SubscriberConnection, channel: string) => {
    if (handlers.has(channel)) return
    await c.unsubscribe(channel).catch(() => undefined)
  }

  return {
    async listen(channel, handler) {
      if (closed) throw new EditorAgentStoreError(new Error("subscriber closed"))
      const c = open()
      let set = handlers.get(channel)
      if (!set) {
        set = new Set()
        handlers.set(channel, set)
      }
      set.add(handler)
      let pending = subscribing.get(channel)
      if (!pending) {
        pending = subscribe(c, channel).finally(() => subscribing.delete(channel))
        subscribing.set(channel, pending)
      }
      const leave = async () => {
        const current = handlers.get(channel)
        if (!current?.delete(handler)) return
        if (current.size === 0) handlers.delete(channel)
        await unsubscribeIfUnused(c, channel)
      }
      try {
        await pending
      } catch (err) {
        await leave()
        throw err
      }
      return leave
    },

    async close() {
      closed = true
      handlers.clear()
      const c = connection
      connection = null
      if (!c) return
      await c.quit().catch(() => c.disconnect())
    },
  }
}
