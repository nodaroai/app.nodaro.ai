// @test-reads-none talks to an in-process stand-in Redis server; reads no file
/**
 * The upload link's single-use mark on the bounded connection (lib/upload-link-mark.ts), run with a real ioredis
 * client against a small Redis stand-in on a local socket, so a store that never answers, one that answers late, and
 * a connection that drops behave as ioredis makes them behave (its command timeout, no offline queue, and no command
 * sent again after a drop).
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { createServer, type Server, type Socket, type AddressInfo } from "node:net"
import IORedis from "ioredis"
import { RELEASE_CLAIM_LUA } from "../large-upload-claim.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

// The shared queueing connection is not opened here: each test passes the stand-in's own as the last delete's.
vi.mock("../queue.js", () => ({ redis: {} }))
import { RECONNECT_AFTER_TIMEOUTS, boundedUploadLinkRedis, claimLinkMark, dropOwnMark, type LinkMarkOptions, type UploadLinkRedis } from "../upload-link-mark.js"

/** The bounded connection's command timeout here: short, and scaled on a slow host like every other limit. */
const TIMEOUT_MS = scaledTimeout(150)
/** Room for timers and sockets after a timeout. */
const MARGIN_MS = TIMEOUT_MS * 8
const KEY = "upload:jti:link-1"

/** What the stand-in does with one command: answer it, never answer, answer after a delay, or apply it and drop the connection. */
type Behaviour = "answer" | "silent" | { lateMs: number } | "applyThenDrop"

interface StandIn {
  readonly store: Map<string, string>
  /** Decides per command (name upper case, args, the connection's number from 1); the default answers. */
  behave: (name: string, args: string[], connection: number) => Behaviour
  readonly commands: string[]
  /** How many connections were opened so far. */
  connectionCount(): number
  readonly port: number
  close(): Promise<void>
}

function parse(buffer: Buffer): { args: string[]; rest: Buffer } | null {
  const text = buffer.toString("latin1")
  if (!text.startsWith("*")) return null
  let at = text.indexOf("\r\n")
  if (at < 0) return null
  const count = Number(text.slice(1, at))
  let pos = at + 2
  const args: string[] = []
  for (let i = 0; i < count; i++) {
    at = text.indexOf("\r\n", pos)
    if (at < 0) return null
    const len = Number(text.slice(pos + 1, at))
    const start = at + 2
    if (text.length < start + len + 2) return null
    args.push(text.slice(start, start + len))
    pos = start + len + 2
  }
  return { args, rest: buffer.subarray(pos) }
}

const bulk = (v: string | null) => (v === null ? "$-1\r\n" : `$${Buffer.byteLength(v)}\r\n${v}\r\n`)

function apply(store: Map<string, string>, name: string, args: string[]): string {
  switch (name) {
    case "SET": {
      const [key, value, ...opts] = args as [string, string, ...string[]]
      if (opts.map((o) => o.toUpperCase()).includes("NX") && store.has(key)) return bulk(null)
      store.set(key, value)
      return "+OK\r\n"
    }
    case "GET":
      return bulk(store.get(args[0]!) ?? null)
    case "EXISTS":
      return `:${store.has(args[0]!) ? 1 : 0}\r\n`
    case "EVAL": {
      if (args[0] !== RELEASE_CLAIM_LUA) return "-ERR unknown script\r\n"
      const [key, value] = [args[2]!, args[3]!]
      if (store.get(key) !== value) return ":0\r\n"
      store.delete(key)
      return ":1\r\n"
    }
    default:
      return "+OK\r\n"
  }
}

async function standIn(): Promise<StandIn> {
  const store = new Map<string, string>()
  const commands: string[] = []
  const sockets = new Set<Socket>()
  const self = { store, commands, behave: (() => "answer") as StandIn["behave"] }
  let connections = 0
  const server: Server = createServer((socket) => {
    const connection = ++connections
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    socket.on("error", () => undefined)
    let pending: Buffer = Buffer.alloc(0)
    // Replies go out in the order the commands came, as Redis sends them.
    let chain = Promise.resolve()
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk])
      for (let next = parse(pending); next; next = parse(pending)) {
        pending = next.rest
        const name = next.args[0]!.toUpperCase()
        const args = next.args.slice(1)
        commands.push(name)
        const how = self.behave(name, args, connection)
        if (how === "silent") {
          chain = new Promise(() => undefined)
          continue
        }
        if (how === "applyThenDrop") {
          apply(store, name, args)
          socket.destroy()
          return
        }
        // Applied when its turn comes (after `lateMs` for a late one), and answered then: a command behind it waits.
        const wait = typeof how === "object" ? how.lateMs : 0
        chain = chain.then(
          () =>
            new Promise<void>((r) =>
              setTimeout(() => {
                const reply = apply(store, name, args)
                if (!socket.destroyed) socket.write(reply)
                r()
              }, wait),
            ),
        )
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return Object.assign(self, {
    connectionCount: () => connections,
    port: (server.address() as AddressInfo).port,
    close: async () => {
      for (const s of sockets) s.destroy()
      await new Promise<void>((r) => server.close(() => r()))
    },
  })
}

const opened: Array<{ quit(): Promise<unknown>; disconnect(): void }> = []
const servers: StandIn[] = []

let fallback: LinkMarkOptions["fallback"]

async function connect(port: number): Promise<UploadLinkRedis> {
  const base = new IORedis({ host: "127.0.0.1", port, maxRetriesPerRequest: null, enableReadyCheck: false, retryStrategy: () => 20, lazyConnect: false })
  base.on("error", () => undefined)
  opened.push(base)
  // The queueing connection the last delete goes on: the stand-in's own, as the shared one is the app's.
  fallback = base
  const client = await boundedUploadLinkRedis(base, TIMEOUT_MS)
  opened.push((client as unknown as { connection: IORedis }).connection)
  return client
}

const opts = (): LinkMarkOptions => ({ retryDelayMs: TIMEOUT_MS, fallback })

afterEach(async () => {
  for (const c of opened.splice(0)) c.disconnect()
  for (const s of servers.splice(0)) await s.close()
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function setup() {
  const s = await standIn()
  servers.push(s)
  return { s, client: await connect(s.port) }
}

describe("the upload link's mark on the bounded connection", () => {
  it("a free link is claimed with the attempt's own value; another attempt's value is taken", async () => {
    const { s, client } = await setup()
    expect(await claimLinkMark(client, KEY, "1:a", 60, opts())).toBe("claimed")
    expect(s.store.get(KEY)).toBe("1:a")
    expect(await claimLinkMark(client, KEY, "1:b", 60, opts())).toBe("taken")
    expect(s.store.get(KEY)).toBe("1:a")
    // A mark written before attempts had values (or a recorded large upload's) is taken too.
    s.store.set(KEY, "1")
    expect(await claimLinkMark(client, KEY, "1:c", 60, opts())).toBe("taken")
  })

  it("a store that never answers: unavailable within the timeout, and nothing written", async () => {
    const { s, client } = await setup()
    s.behave = (name) => (name === "SET" ? "silent" : "answer")
    const started = Date.now()
    expect(await claimLinkMark(client, KEY, "1:a", 60, opts())).toBe("unavailable")
    expect(Date.now() - started).toBeLessThan(MARGIN_MS)
    expect(s.store.has(KEY)).toBe(false)
  })

  it("a store that cannot be reached at all: unavailable at once (no command is queued to write later)", async () => {
    const s = await standIn()
    const port = s.port
    await s.close()
    const client = await connect(port)
    const started = Date.now()
    expect(await claimLinkMark(client, KEY, "1:a", 60, opts())).toBe("unavailable")
    expect(Date.now() - started).toBeLessThan(MARGIN_MS)
  })

  it("a store that answers late: the write applied after the timeout is removed by its own value, and the link takes the next attempt", async () => {
    const { s, client } = await setup()
    s.behave = (name) => (name === "SET" ? { lateMs: TIMEOUT_MS * 3 } : "answer")
    expect(await claimLinkMark(client, KEY, "1:a", 60, opts())).toBe("unavailable")
    // The compare-and-delete follows the write on the same connection (now, or once more in the background).
    await sleep(MARGIN_MS)
    expect(s.store.has(KEY)).toBe(false)
    s.behave = () => "answer"
    expect(await claimLinkMark(client, KEY, "1:b", 60, opts())).toBe("claimed")
  })

  it("the own-value delete never removes another attempt's mark", async () => {
    const { s, client } = await setup()
    s.store.set(KEY, "1:other")
    expect(await dropOwnMark(client, KEY, "1:mine", opts())).toBe(true)
    expect(s.store.get(KEY)).toBe("1:other")
  })

  it("a write applied and then its connection dropped: unavailable, never sent again, its own value removed, and the next attempt claims the link", async () => {
    const { s, client } = await setup()
    let first = true
    s.behave = (name) => {
      if (name === "SET" && first) {
        first = false
        return "applyThenDrop"
      }
      return "answer"
    }
    expect(await claimLinkMark(client, KEY, "1:a", 60, opts())).toBe("unavailable")
    await sleep(MARGIN_MS)
    expect(s.commands.filter((c) => c === "SET")).toHaveLength(1)
    expect(s.store.has(KEY)).toBe(false)
    expect(await claimLinkMark(client, KEY, "1:b", 60, opts())).toBe("claimed")
  })

  it("a mark that already holds any value is taken, this attempt's own included (no claim is sent twice)", async () => {
    const { s, client } = await setup()
    s.store.set(KEY, "1:a")
    expect(await claimLinkMark(client, KEY, "1:a", 60, opts())).toBe("taken")
  })

  it("a connection that keeps timing out (dropped silently) is opened again after a few timeouts in a row, and answers then", async () => {
    const { s, client } = await setup()
    // The connections open now go silent; a new one answers.
    const silentUpTo = s.connectionCount()
    s.behave = (_name, _args, connection) => (connection <= silentUpTo ? "silent" : "answer")
    for (let i = 0; i < RECONNECT_AFTER_TIMEOUTS; i++) {
      await expect(client.get(KEY)).rejects.toThrow(/timed out/i)
    }
    const deadline = Date.now() + MARGIN_MS
    let answered = false
    while (!answered && Date.now() < deadline) {
      answered = await client.get(KEY).then(() => true, () => false)
      if (!answered) await sleep(TIMEOUT_MS / 3)
    }
    expect(answered).toBe(true)
  })

  it("a delete the bounded connection gets no answer to goes on the queueing connection too, and once more later", async () => {
    const { s, client } = await setup()
    s.store.set(KEY, "1:a")
    let evals = 0
    s.behave = (name) => (name === "EVAL" && ++evals === 1 ? { lateMs: TIMEOUT_MS * 3 } : "answer")
    const queued: unknown[][] = []
    const recorder = { eval: vi.fn(async (...args: unknown[]) => { queued.push(args) ; return 0 }) }
    expect(await dropOwnMark(client, KEY, "1:a", { retryDelayMs: TIMEOUT_MS, fallback: recorder as never })).toBe(false)
    expect(queued).toEqual([[RELEASE_CLAIM_LUA, 1, KEY, "1:a"]])
    await sleep(MARGIN_MS)
    expect(evals).toBe(2)
    expect(s.store.has(KEY)).toBe(false)
  })
})

describe("the forced reconnect counts only commands sent on the current connection", () => {
  /** A connection whose commands wait until the test settles them: each `get` is answered or timed out by hand. */
  function heldConnection() {
    const pending: Array<{ resolve: (v: unknown) => void; reject: (e: Error) => void }> = []
    let disconnects = 0
    const c = {
      status: "ready",
      on: () => c,
      off: () => c,
      once: () => c,
      get: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
      set: async () => "OK",
      exists: async () => 0,
      eval: async () => 0,
      pttl: async () => -2,
      disconnect: () => {
        disconnects++
      },
      quit: async () => "OK",
    }
    const base = { duplicate: () => c } as never
    return { base, pending, disconnects: () => disconnects }
  }
  const timedOut = () => new Error("Command timed out")

  it("timeouts of commands sent before a forced disconnect never drop the new connection; three of its own do", async () => {
    const held = heldConnection()
    const client = await boundedUploadLinkRedis(held.base, TIMEOUT_MS)
    // Six commands go out together on the first connection.
    const sent = Array.from({ length: RECONNECT_AFTER_TIMEOUTS * 2 }, () => client.get(KEY).catch(() => "failed"))
    await sleep(0)
    const first = held.pending.splice(0)
    expect(first).toHaveLength(RECONNECT_AFTER_TIMEOUTS * 2)
    // The first three time out: the connection is dropped once.
    for (const p of first.slice(0, RECONNECT_AFTER_TIMEOUTS)) p.reject(timedOut())
    await sleep(0)
    expect(held.disconnects()).toBe(1)
    // The other three, sent before that disconnect, time out after it: no second disconnect.
    for (const p of first.slice(RECONNECT_AFTER_TIMEOUTS)) p.reject(timedOut())
    await Promise.all(sent)
    expect(held.disconnects()).toBe(1)
    // On the new connection, fewer than three timeouts in a row drop nothing; the third does.
    for (let i = 0; i < RECONNECT_AFTER_TIMEOUTS; i++) {
      const next = client.get(KEY).catch(() => "failed")
      await sleep(0)
      held.pending.shift()!.reject(timedOut())
      await next
      expect(held.disconnects()).toBe(i === RECONNECT_AFTER_TIMEOUTS - 1 ? 2 : 1)
    }
  })

  it("an answer to a command sent before the disconnect does not reset the new connection's count", async () => {
    const held = heldConnection()
    const client = await boundedUploadLinkRedis(held.base, TIMEOUT_MS)
    const sent = Array.from({ length: RECONNECT_AFTER_TIMEOUTS + 1 }, () => client.get(KEY).catch(() => "failed"))
    await sleep(0)
    const first = held.pending.splice(0)
    for (const p of first.slice(0, RECONNECT_AFTER_TIMEOUTS)) p.reject(timedOut())
    await sleep(0)
    expect(held.disconnects()).toBe(1)
    // Two timeouts on the new connection, then the old command's late answer, then one more timeout: dropped.
    for (let i = 0; i < RECONNECT_AFTER_TIMEOUTS - 1; i++) {
      const next = client.get(KEY).catch(() => "failed")
      await sleep(0)
      held.pending.shift()!.reject(timedOut())
      await next
    }
    first[RECONNECT_AFTER_TIMEOUTS]!.resolve("late")
    await Promise.all(sent)
    const last = client.get(KEY).catch(() => "failed")
    await sleep(0)
    held.pending.shift()!.reject(timedOut())
    await last
    expect(held.disconnects()).toBe(2)
  })
})
