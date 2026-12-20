/**
 * Redis in memory for the editor agent store and relay: the commands they send,
 * expiry on a clock the test moves, pub/sub with honest receiver counts, and JS
 * twins of the Lua scripts (`scripts.ts`). A twin runs atomically by
 * construction, so the atomicity the scripts promise is proven only by the same
 * contract on a real Redis (`sessions.redis.test.ts`, `relay.redis.test.ts`).
 */
import {
  ATTACH_SCRIPT,
  CREATE_SCRIPT,
  CREW_SET_SCRIPT,
  DETACH_SCRIPT,
  END_SCRIPT,
  FRAME_BUDGET_SCRIPT,
  FRAME_RELEASE_SCRIPT,
  HEARTBEAT_SCRIPT,
  PAIR_SCRIPT,
  REJOIN_SCRIPT,
} from "../scripts.js"
import type { EditorAgentRedis } from "../sessions.js"
import { endExportsTwin, exportScriptTwin } from "./fake-export-scripts.js"
import { endRunsTwin, runScriptTwin } from "./fake-run-scripts.js"

/** `VERSION_OUTCOME_LUA`: the outcome (and reason) a pairing said, written only when the version it asked about is the session's and none is held. */
function versionOutcomeTwin(session: Map<string, string>, said: string | undefined, reason: string | undefined, asked: string | undefined): void {
  if (!said || asked === undefined || (session.get("version") ?? "") !== asked || (session.get("versionOutcome") ?? "") !== "") return
  session.set("versionOutcome", said)
  if (reason) session.set("versionReason", reason)
}

type Stored = { kind: "string"; value: string } | { kind: "hash"; value: Map<string, string> } | { kind: "set"; value: Set<string> }

export class FakeRedisServer {
  private readonly data = new Map<string, Stored>()
  private readonly expiries = new Map<string, number>()
  readonly connections = new Set<FakeSubscriber>()
  /** Every command of every client fails while set: a Redis that went away. */
  broken = false

  constructor(readonly clock: () => number = () => Date.now()) {}

  private live(key: string): Stored | undefined {
    const at = this.expiries.get(key)
    if (at !== undefined && at <= this.clock()) {
      this.data.delete(key)
      this.expiries.delete(key)
    }
    return this.data.get(key)
  }

  keys(): string[] {
    return [...this.data.keys()].filter((key) => this.live(key) !== undefined)
  }

  /** Every stored string, hash field and value and set member, for "is this secret anywhere". */
  dump(): string[] {
    return this.keys().flatMap((key) => {
      const stored = this.live(key)!
      if (stored.kind === "string") return [key, stored.value]
      if (stored.kind === "set") return [key, ...stored.value]
      return [key, ...[...stored.value].flat()]
    })
  }

  ttlSeconds(key: string): number {
    if (!this.live(key)) return -2
    const at = this.expiries.get(key)
    return at === undefined ? -1 : Math.ceil((at - this.clock()) / 1000)
  }

  private string(key: string): string | null {
    const stored = this.live(key)
    if (!stored) return null
    if (stored.kind !== "string") throw new Error("WRONGTYPE")
    return stored.value
  }

  private hash(key: string, create: boolean): Map<string, string> | undefined {
    const stored = this.live(key)
    if (stored && stored.kind !== "hash") throw new Error("WRONGTYPE")
    if (stored) return stored.value
    if (!create) return undefined
    const value = new Map<string, string>()
    this.data.set(key, { kind: "hash", value })
    return value
  }

  private set(key: string, create: boolean): Set<string> | undefined {
    const stored = this.live(key)
    if (stored && stored.kind !== "set") throw new Error("WRONGTYPE")
    if (stored) return stored.value
    if (!create) return undefined
    const value = new Set<string>()
    this.data.set(key, { kind: "set", value })
    return value
  }

  private del(...keys: string[]): number {
    let n = 0
    for (const key of keys) {
      if (this.live(key)) n++
      this.data.delete(key)
      this.expiries.delete(key)
    }
    return n
  }

  private expireMs(key: string, ms: number): number {
    if (!this.live(key)) return 0
    this.expiries.set(key, this.clock() + ms)
    return 1
  }

  private hset(key: string, fields: Record<string, string>): number {
    const hash = this.hash(key, true)!
    let added = 0
    for (const [field, value] of Object.entries(fields)) {
      if (!hash.has(field)) added++
      hash.set(field, String(value))
    }
    return added
  }

  publish(channel: string, message: string): number {
    const receivers = [...this.connections].filter((c) => c.channels.has(channel))
    for (const receiver of receivers) queueMicrotask(() => receiver.deliver(channel, message))
    return receivers.length
  }

  /** The scripts, run as JS on the same data: the same answers the Lua gives. */
  private evalScript(script: string, keys: string[], argv: string[]): unknown {
    if (script === CREATE_SCRIPT) {
      const [userKey, sessionKey, pairKey] = keys
      const [max, prefix, nowArg, graceMs, sid, sessionTtl, linkTtl, ...fieldPairs] = argv
      const now = Number(nowArg)
      let open = 0
      for (const member of [...(this.set(userKey, false) ?? [])]) {
        const h = this.hash(prefix + member, false)
        const expires = Number(h?.get("expiresAt") || NaN) || 0
        let live = false
        if (h?.get("state") === "waiting") live = now < (Number(h.get("linkExpiresAt") || NaN) || 0) && now < expires
        else if (h?.get("state") === "paired") {
          const seen = Number(h.get("lastSeenAt") || NaN) || Number(h.get("pairedAt") || NaN) || 0
          live = now < expires && now - seen < Number(graceMs)
        }
        if (live) open += 1
        else this.set(userKey, false)?.delete(member)
      }
      if (open >= Number(max)) return 0
      const fields: Record<string, string> = {}
      for (let i = 0; i + 1 < fieldPairs.length; i += 2) fields[fieldPairs[i]] = fieldPairs[i + 1]
      this.hset(sessionKey, fields)
      this.expireMs(sessionKey, Number(sessionTtl) * 1000)
      this.del(pairKey)
      this.data.set(pairKey, { kind: "string", value: sid })
      this.expireMs(pairKey, Number(linkTtl) * 1000)
      this.set(userKey, true)!.add(sid)
      this.expireMs(userKey, Number(sessionTtl) * 1000)
      return 1
    }
    if (script === ATTACH_SCRIPT) {
      const [sessionKey, liveKey] = keys
      const [streamId, now, ttl] = argv
      const s = this.hash(sessionKey, false)
      if (s?.get("state") !== "paired") return 0
      const seq = (Number(s.get("attachSeq") || 0) || 0) + 1
      this.hset(sessionKey, { attachSeq: String(seq), streamId, lastSeenAt: now })
      this.del(liveKey)
      this.data.set(liveKey, { kind: "string", value: streamId })
      this.expireMs(liveKey, Number(ttl) * 1000)
      return seq
    }
    if (script === HEARTBEAT_SCRIPT) {
      const [sessionKey, liveKey] = keys
      const [projectId, streamId, nowArg, ttl, graceMs, panelKinds, drawsCrew] = argv
      const s = this.hash(sessionKey, false)
      if (s?.get("state") === "ended") return ["ended", s.get("endedReason") ?? "", s.get("endedBy") ?? ""]
      if (!s || s.get("state") !== "paired") return ["missing"]
      const now = Number(nowArg)
      if (now >= (Number(s.get("expiresAt") || NaN) || 0)) return ["lapsed", "session_expired"]
      const seen = Number(s.get("lastSeenAt") || NaN) || Number(s.get("pairedAt") || NaN) || 0
      if (now - seen >= Number(graceMs)) return ["lapsed", "tab_closed"]
      const held = s.get("heldProjectId") ?? ""
      if (held !== "" && held !== projectId) return ["project_changed"]
      const tab = { panelKinds, drawsCrew }
      this.hset(sessionKey, held === "" && projectId !== "" ? { lastSeenAt: nowArg, heldProjectId: projectId, ...tab } : { lastSeenAt: nowArg, ...tab })
      if (streamId !== "" && (s.get("streamId") ?? "") === streamId) {
        this.del(liveKey)
        this.data.set(liveKey, { kind: "string", value: streamId })
        this.expireMs(liveKey, Number(ttl) * 1000)
        return ["connected"]
      }
      return this.live(liveKey) ? ["connected"] : ["tab_away"]
    }
    if (script === FRAME_BUDGET_SCRIPT) {
      const [key] = keys
      const [count, budget, ttl] = argv
      const used = Number(this.string(key) ?? 0) || 0
      if (used + Number(count) > Number(budget)) return 0
      const expiry = this.expiries.get(key)
      this.data.set(key, { kind: "string", value: String(used + Number(count)) })
      if (expiry !== undefined) this.expiries.set(key, expiry)
      this.expireMs(key, Number(ttl) * 1000)
      return 1
    }
    if (script === FRAME_RELEASE_SCRIPT) {
      const [key] = keys
      const used = Number(this.string(key) ?? 0) || 0
      const back = Math.min(used, Number(argv[0]))
      if (back > 0) {
        const expiry = this.expiries.get(key)
        this.data.set(key, { kind: "string", value: String(used - back) })
        if (expiry !== undefined) this.expiries.set(key, expiry)
      }
      return back
    }
    if (script === PAIR_SCRIPT) {
      const [pairKey, sessionKey, crewKey] = keys
      const [sid, userId, projectId, editorReady, secretHash, now, rejoinHash, panelKinds, drawsCrew, versionOutcome, versionReason, versionAsked] = argv
      if (this.string(pairKey) !== sid) return ["gone"]
      const s = this.hash(sessionKey, false)
      if (!s || s.get("state") !== "waiting") return ["gone"]
      if (s.get("userId") !== userId) return ["wrong_account"]
      const asked = s.get("projectId") ?? ""
      if (asked !== "" && asked !== projectId) return ["project_mismatch"]
      const crew = this.string(crewKey) ?? ""
      this.del(pairKey)
      this.hset(sessionKey, {
        state: "paired",
        pairedAt: now,
        lastSeenAt: now,
        panelSecretHash: secretHash,
        rejoinHash,
        heldProjectId: asked === "" ? projectId : asked,
        editorReady,
        panelKinds,
        drawsCrew,
      })
      versionOutcomeTwin(s, versionOutcome, versionReason, versionAsked)
      return ["paired", s.get("clientName") ?? "", s.get("agentName") ?? "", s.get("grant") ?? "", s.get("expiresAt") ?? "", crew]
    }
    if (script === END_SCRIPT) {
      const [sessionKey, liveKey, addsKey, crewKey, runsKey, exportsKey] = keys
      const [reason, by, now, keep] = argv
      const s = this.hash(sessionKey, false)
      if (!s || !s.get("state")) return ["missing"]
      if (s.get("state") === "ended") return ["already", s.get("endedReason") ?? "", s.get("endedBy") ?? ""]
      this.hset(sessionKey, { state: "ended", endedReason: reason, endedBy: by, endedAt: now, streamId: "" })
      this.expireMs(sessionKey, Number(keep) * 1000)
      this.expireMs(addsKey, Number(keep) * 1000)
      this.del(liveKey, crewKey)
      // The runs' records stay, read-only, as long as the ended session; nothing spendable does.
      const runs = runsKey ? this.hash(runsKey, false) : undefined
      if (runs && runsKey) {
        endRunsTwin(runs, now)
        if (runs.size === 0) this.del(runsKey)
        else this.expireMs(runsKey, Number(keep) * 1000)
      }
      // The exports' records too: going ones interrupted, the allowance and the tab let go.
      const exports = exportsKey ? this.hash(exportsKey, false) : undefined
      if (exports && exportsKey) {
        endExportsTwin(exports, now)
        if (exports.size === 0) this.del(exportsKey)
        else this.expireMs(exportsKey, Number(keep) * 1000)
      }
      return ["ended", s.get("userId") ?? "", s.get("pairHash") ?? ""]
    }
    if (script === REJOIN_SCRIPT) {
      const [sessionKey, liveKey, crewKey] = keys
      const [tokenHash, userId, projectId, editorReady, secretHash, rejoinHash, nowArg, graceMs, panelKinds, drawsCrew] = argv
      const s = this.hash(sessionKey, false)
      if (!s || !s.get("state")) return ["missing"]
      if (s.get("userId") !== userId) return ["missing"]
      const stored = s.get("rejoinHash") ?? ""
      if (stored === "" || stored !== tokenHash) return ["refused"]
      if (s.get("state") === "ended") return ["ended", s.get("endedReason") ?? "", s.get("endedBy") ?? ""]
      if (s.get("state") !== "paired") return ["refused"]
      const now = Number(nowArg)
      if (now >= (Number(s.get("expiresAt") || NaN) || 0)) return ["lapsed", "session_expired"]
      const seen = Number(s.get("lastSeenAt") || NaN) || Number(s.get("pairedAt") || NaN) || 0
      if (now - seen >= Number(graceMs)) return ["lapsed", "tab_closed"]
      let held = s.get("heldProjectId") ?? ""
      if (held !== "" && projectId === "") return ["project_mismatch"]
      if (held !== "" && projectId !== held) return ["project_changed"]
      if (held === "") held = projectId
      const crew = this.string(crewKey) ?? ""
      this.hset(sessionKey, { panelSecretHash: secretHash, rejoinHash, lastSeenAt: nowArg, editorReady, heldProjectId: held, streamId: "", panelKinds, drawsCrew })
      this.del(liveKey)
      return ["rejoined", s.get("clientName") ?? "", s.get("agentName") ?? "", s.get("grant") ?? "", s.get("expiresAt") ?? "", crew]
    }
    if (script === CREW_SET_SCRIPT) {
      const [sessionKey, crewKey] = keys
      const [crew, nowArg] = argv
      const s = this.hash(sessionKey, false)
      if (!s || !s.get("state")) return "missing"
      if (s.get("state") !== "waiting" && s.get("state") !== "paired") return "ended"
      const left = (Number(s.get("expiresAt") || NaN) || 0) - Number(nowArg)
      if (left <= 0) return "ended"
      this.del(crewKey)
      if (crew !== "") {
        this.data.set(crewKey, { kind: "string", value: crew })
        this.expireMs(crewKey, left)
      }
      return "set"
    }
    if (script === DETACH_SCRIPT) {
      const [liveKey, sessionKey] = keys
      const [streamId] = argv
      let removed = 0
      if (this.string(liveKey) === streamId) {
        this.del(liveKey)
        removed = 1
      }
      const s = this.hash(sessionKey, false)
      if (s && s.get("streamId") === streamId) s.set("streamId", "")
      return removed
    }
    const run = runScriptTwin(
      {
        hash: (key, create) => this.hash(key, create),
        pexpire: (key, ms) => this.expireMs(key, ms),
      },
      script,
      keys,
      argv,
    )
    if (run !== undefined) return run
    const exported = exportScriptTwin(
      {
        hash: (key, create) => this.hash(key, create),
        pexpire: (key, ms) => this.expireMs(key, ms),
        expire: (key, seconds) => this.expireMs(key, seconds * 1000),
        get: (key) => this.string(key),
        put: (key, value) => {
          this.live(key)
          this.data.set(key, { kind: "string", value })
        },
        putFor: (key, value, ms) => {
          this.data.set(key, { kind: "string", value })
          this.expiries.set(key, this.clock() + ms)
        },
      },
      script,
      keys,
      argv,
    )
    if (exported !== undefined) return exported
    throw new Error("fake redis: unknown script")
  }

  /** One command, as a client sends it. */
  run(command: string, args: unknown[]): unknown {
    const a = args.map((x) => (typeof x === "object" && x !== null ? x : String(x)))
    const s = a as string[]
    switch (command) {
      case "get":
        return this.string(s[0])
      case "set": {
        this.del(s[0])
        this.data.set(s[0], { kind: "string", value: s[1] })
        if (String(s[2]).toUpperCase() === "EX") this.expireMs(s[0], Number(s[3]) * 1000)
        if (String(s[2]).toUpperCase() === "PX") this.expireMs(s[0], Number(s[3]))
        return "OK"
      }
      case "incr": {
        const expiry = this.expiries.get(s[0])
        const value = (Number(this.string(s[0]) ?? 0) || 0) + 1
        this.data.set(s[0], { kind: "string", value: String(value) })
        if (expiry !== undefined) this.expiries.set(s[0], expiry)
        return value
      }
      case "del":
        return this.del(...s)
      case "exists":
        return this.live(s[0]) ? 1 : 0
      case "hgetall":
        return Object.fromEntries(this.hash(s[0], false) ?? [])
      case "hget":
        return this.hash(s[0], false)?.get(s[1]) ?? null
      case "hset": {
        if (typeof a[1] === "object") return this.hset(s[0], a[1] as unknown as Record<string, string>)
        const fields: Record<string, string> = {}
        for (let i = 1; i + 1 < s.length; i += 2) fields[s[i]] = s[i + 1]
        return this.hset(s[0], fields)
      }
      case "hdel": {
        const hash = this.hash(s[0], false)
        return s.slice(1).filter((field) => hash?.delete(field)).length
      }
      case "hlen":
        return this.hash(s[0], false)?.size ?? 0
      case "expire":
        return this.expireMs(s[0], Number(s[1]) * 1000)
      case "pexpire":
        return this.expireMs(s[0], Number(s[1]))
      case "pttl": {
        if (!this.live(s[0])) return -2
        const at = this.expiries.get(s[0])
        return at === undefined ? -1 : at - this.clock()
      }
      case "ttl":
        return this.ttlSeconds(s[0])
      case "sadd": {
        const set = this.set(s[0], true)!
        return s.slice(1).filter((m) => (set.has(m) ? false : (set.add(m), true))).length
      }
      case "srem": {
        const set = this.set(s[0], false)
        return s.slice(1).filter((m) => set?.delete(m)).length
      }
      case "smembers":
        return [...(this.set(s[0], false) ?? [])]
      case "publish":
        return this.publish(s[0], s[1])
      case "eval": {
        const n = Number(s[1])
        return this.evalScript(s[0], s.slice(2, 2 + n), s.slice(2 + n))
      }
      default:
        throw new Error(`fake redis: unsupported command ${command}`)
    }
  }

  client(): EditorAgentRedis {
    const call = (command: string) => async (...args: unknown[]) => {
      if (this.broken) throw new Error("Connection is closed.")
      return this.run(command, args)
    }
    const commands = ["get", "set", "del", "incr", "exists", "hgetall", "hget", "hset", "hdel", "hlen", "expire", "pexpire", "pttl", "ttl", "sadd", "srem", "smembers", "publish", "eval"]
    const client = Object.fromEntries(commands.map((c) => [c, call(c)])) as Record<string, unknown>
    client.multi = () => {
      const queued: Array<[string, unknown[]]> = []
      const chain: Record<string, unknown> = {}
      for (const c of commands) chain[c] = (...args: unknown[]) => (queued.push([c, args]), chain)
      chain.exec = async () => {
        if (this.broken) throw new Error("Connection is closed.")
        return queued.map(([c, args]) => [null, this.run(c, args)])
      }
      return chain
    }
    return client as unknown as EditorAgentRedis
  }

  subscriber(): FakeSubscriber {
    const connection = new FakeSubscriber(this)
    this.connections.add(connection)
    return connection
  }
}

/** One subscribed connection. `reconnect()` drops its subscriptions, as a new connection has none, then says it is ready. */
export class FakeSubscriber {
  readonly channels = new Set<string>()
  private readonly listeners = new Map<string, Array<(...args: never[]) => void>>()
  subscribeCalls = 0
  closed = false

  constructor(private readonly server: FakeRedisServer) {}

  on(event: string, fn: (...args: never[]) => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
    return this
  }

  private emit(event: string, ...args: unknown[]): void {
    for (const fn of this.listeners.get(event) ?? []) (fn as (...a: unknown[]) => void)(...args)
  }

  deliver(channel: string, message: string): void {
    if (this.channels.has(channel)) this.emit("message", channel, message)
  }

  async subscribe(...channels: string[]): Promise<unknown> {
    this.subscribeCalls += 1
    for (const channel of channels) this.channels.add(channel)
    return channels.length
  }

  async unsubscribe(...channels: string[]): Promise<unknown> {
    for (const channel of channels) this.channels.delete(channel)
    return channels.length
  }

  async quit(): Promise<unknown> {
    this.closed = true
    this.server.connections.delete(this)
    return "OK"
  }

  disconnect(): void {
    this.closed = true
    this.server.connections.delete(this)
  }

  reconnect(): void {
    this.channels.clear()
    this.emit("ready")
  }
}
