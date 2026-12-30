/**
 * The watch over every text call a request makes for its job
 * (`watchSyncLlmCall`, lib/sync-call-watch.ts; the rules:
 * lib/live-stream-heartbeat.ts), streamed or not.
 *
 * A route stamps its job (`provider_kind = "anthropic-sync"`) and calls a model
 * through helpers that take no job id: the stamp and the call meet in the
 * request they share (lib/sync-call-jobs.ts). While a call is under way its row
 * is beaten and, with `metered_sweep_return_unknown_cost` on, carries the
 * watched kind: what the reconcile sweep may return a hold for. What these
 * tests hold:
 *  - the row is switched when the job's first call starts, and keeps the kind:
 *    no answer and no failure writes anything on it. What is on record decides
 *    its credits when its process dies (those orders, through the real sweep:
 *    lib/reconcile/__tests__/sync-sweep-interrupted-calls.test.ts);
 *  - the beats run only while a call is under way, and stop on every way out;
 *  - several calls of one job, in turn or side by side, share one watch;
 *  - no job, no request (a worker), or a finished row: nothing is written.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const JOB = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"

const h = vi.hoisted(() => {
  type Row = Record<string, unknown>
  const state = {
    rows: new Map<string, Row>(),
    updates: [] as Array<{ id: unknown; patch: Row; landed: boolean }>,
    /** Answer the updates this matches with an error. */
    failWhen: null as ((patch: Row) => boolean) | null,
    /** Hold the updates this matches open until released. */
    holdWhen: null as { match: (patch: Row) => boolean; until: Promise<void> } | null,
    setting: "on" as "on" | "off",
  }
  const from = vi.fn((table: string) => {
    if (table !== "jobs") throw new Error(`unexpected table ${table}`)
    const filters: Array<(row: Row) => boolean> = []
    let patch: Row = {}
    let id: unknown
    let selecting = false
    const c: Record<string, unknown> = {}
    c.update = (v: Row) => { patch = v; return c }
    c.eq = (col: string, val: unknown) => {
      if (col === "id") id = val
      filters.push((row) => row[col] === val)
      return c
    }
    c.in = (col: string, vals: unknown[]) => { filters.push((row) => vals.includes(row[col])); return c }
    c.select = () => { selecting = true; return c }
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      const apply = () => {
        if (state.failWhen?.(patch)) {
          state.updates.push({ id, patch, landed: false })
          return { data: null, error: { message: "timeout" } }
        }
        const row = state.rows.get(id as string)
        const landed = row !== undefined && filters.every((f) => f(row))
        if (landed) state.rows.set(id as string, { ...row, ...patch })
        state.updates.push({ id, patch, landed })
        return { data: selecting ? (landed ? [{ id }] : []) : null, error: null }
      }
      const held = state.holdWhen?.match(patch) ? state.holdWhen.until : null
      return (held ? held.then(apply) : Promise.resolve().then(apply)).then(resolve, reject)
    }
    return c
  })
  return { state, from }
})

vi.mock("../supabase.js", () => ({ supabase: { from: h.from } }))
vi.mock("../app-settings.js", () => ({ meteredSweepReturnsUnknownCost: vi.fn(async () => h.state.setting === "on") }))

const { LIVE_STREAM_HEARTBEAT_MAX_MS, LIVE_STREAM_HEARTBEAT_MS, LIVE_STREAM_START_WAIT_MS, withLiveStreamHeartbeat } =
  await import("../live-stream-heartbeat.js")
const { watchSyncLlmCall } = await import("../sync-call-watch.js")
const { markProviderCallStart, markProviderCallStartIfLive } = await import("../reconcile/persistence.js")
const { registerRequestUserScope } = await import("../request-user-scope.js")
const { LlmLaneError, LlmOutputTruncatedError, LlmStreamAbortedError, LlmStreamResponseError } = await import("../llm-errors.js")
const { STALE_THRESHOLD_MS, callStampIsStale } = await import("../reconcile/types.js")

const MIN = 60_000
const T0 = Date.parse("2026-12-20T10:00:00Z")
const PLAIN = "anthropic-sync"
const WATCHED = "anthropic-sync-heartbeat"

// ── A request, as a route has one: a POST with a body, the scope opened by app.ts's hook ──

let app: FastifyInstance
const bodies = new Map<string, () => Promise<unknown>>()
const outcomes = new Map<string, { value: unknown } | { error: unknown }>()
let requestCount = 0

beforeAll(async () => {
  app = Fastify()
  registerRequestUserScope(app)
  app.post<{ Body: { id: string } }>("/run", async (req) => {
    const id = req.body.id
    try {
      outcomes.set(id, { value: await bodies.get(id)!() })
    } catch (error) {
      outcomes.set(id, { error })
    }
    return {}
  })
  await app.ready()
})
afterAll(async () => { await app.close() })

/** Run `body` inside a request of its own; its answer or its error, as thrown. */
async function inRequest<T>(body: () => Promise<T>): Promise<T> {
  const id = String(++requestCount)
  bodies.set(id, body)
  await app.inject({ method: "POST", url: "/run", payload: { id } })
  const outcome = outcomes.get(id)!
  if ("error" in outcome) throw outcome.error
  return outcome.value as T
}

const rowOf = (id = JOB) => h.state.rows.get(id)!
const kind = (id = JOB) => rowOf(id).provider_kind
const stampMs = (id = JOB) => Date.parse(rowOf(id).provider_call_started_at as string)
const kindWrites = (id = JOB) => h.state.updates.filter((u) => u.id === id && "provider_kind" in u.patch).map((u) => u.patch.provider_kind)
const beats = (id = JOB) => h.state.updates.filter((u) => u.id === id && !("provider_kind" in u.patch))
const stale = (id = JOB) => callStampIsStale(rowOf(id) as { provider_kind: string | null; provider_call_started_at: string | null }, Date.now())

/** A row as a route has reserved it: live, not stamped yet. */
function liveRow(id: string, over: Record<string, unknown> = {}): void {
  h.state.rows.set(id, { id, status: "pending", provider_kind: null, provider_call_started_at: null, llm_billing: null, ...over })
}

/** The stamp every sync text route makes right before its call. */
const stamp = (id = JOB) => markProviderCallStartIfLive(id, PLAIN)

/** A call that stays under way until the test settles it. */
function pendingCall<T = string>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  promise.catch(() => undefined)
  return { call: () => promise, resolve, reject }
}

/** Let everything already due run (the request's own steps included), without moving the clock. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r))
}

/** A supplier that failed before it answered (a 5xx, a dropped connection): no usage, nothing billed. */
const noAnswer = () => new LlmLaneError("upstream failed (503)", { lane: "kie", httpStatus: 503 })
const usage = { inputTokens: 900, outputTokens: 40, providerCost: 0.01, complete: true }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] })
  vi.setSystemTime(T0)
  h.state.rows.clear()
  h.state.updates = []
  h.state.failWhen = null
  h.state.holdWhen = null
  h.state.setting = "on"
  liveRow(JOB)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("one call of one job", () => {
  it("carries the watched kind and is beaten once a minute while the call is under way, however long it is silent", async () => {
    const c = pendingCall()
    const run = inRequest(async () => { await stamp(); return watchSyncLlmCall(c.call) })
    await settle()
    expect(kind()).toBe(WATCHED)
    for (let t = 0; t < 2 * STALE_THRESHOLD_MS[PLAIN]; t += LIVE_STREAM_HEARTBEAT_MS) {
      await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
      expect(stale()).toBe(false)
    }
    expect(beats()).toHaveLength((2 * STALE_THRESHOLD_MS[PLAIN]) / LIVE_STREAM_HEARTBEAT_MS)
    c.resolve("the answer")
    await settle()
    await expect(run).resolves.toBe("the answer")
  })

  it("its answer writes nothing: the row keeps the kind, and the stamp of the call's last sign of life", async () => {
    const c = pendingCall()
    const run = inRequest(async () => { await stamp(); return watchSyncLlmCall(c.call) })
    await settle()
    await vi.advanceTimersByTimeAsync(30_000)
    const writes = h.state.updates.length
    c.resolve("the answer")
    await settle()
    await expect(run).resolves.toBe("the answer")
    expect(kind()).toBe(WATCHED)
    // What the admin job page shows as the call's start: never the time of its answer.
    expect(stampMs()).toBe(T0)
    // No beat after the call either.
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(h.state.updates).toHaveLength(writes)
  })

  it.each([
    ["a supplier error", noAnswer()],
    ["a timeout", new Error("The operation was aborted due to timeout")],
    ["an abort before anything was sent", new DOMException("This operation was aborted", "AbortError")],
    ["an answer cut off at its limit", new LlmOutputTruncatedError("cut", usage, "kie")],
    ["a stream its caller stopped", new LlmStreamAbortedError("stopped", { ...usage, estimated: true }, "direct-anthropic")],
    ["an answer that could not be used", new LlmStreamResponseError("empty", usage, "direct-gemini")],
  ])("%s: rethrown unchanged, the beats stop, and nothing is written for it", async (_name, failure) => {
    const c = pendingCall()
    const run = inRequest(async () => { await stamp(); return watchSyncLlmCall(c.call) }).catch((e: unknown) => e)
    await settle()
    await vi.advanceTimersByTimeAsync(3 * MIN)
    const writes = h.state.updates.length
    c.reject(failure)
    await settle()
    expect(await run).toBe(failure)
    expect(kind()).toBe(WATCHED)
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(h.state.updates).toHaveLength(writes)
  })

  it("setting OFF: beaten, never switched, and nothing more is written when it answers", async () => {
    h.state.setting = "off"
    const c = pendingCall()
    const run = inRequest(async () => { await stamp(); return watchSyncLlmCall(c.call) })
    await settle()
    await vi.advanceTimersByTimeAsync(2 * MIN)
    c.resolve("ok")
    await settle()
    await expect(run).resolves.toBe("ok")
    expect(kindWrites()).toEqual([PLAIN])
    expect(beats()).toHaveLength(2)
  })

  it("a setting switched off while the call runs changes nothing on the row (the sweep asks it again before it returns anything)", async () => {
    const c = pendingCall()
    const run = inRequest(async () => {
      await stamp()
      await watchSyncLlmCall(c.call)
      return watchSyncLlmCall(async () => "a second answer")
    })
    await settle()
    h.state.setting = "off"
    c.resolve("ok")
    await settle()
    await run
    expect(kindWrites()).toEqual([PLAIN, WATCHED])
  })

  it("stops looking live at the cap, counted from the call's start", async () => {
    const c = pendingCall()
    void inRequest(async () => { await stamp(); return watchSyncLlmCall(c.call) })
    await settle()
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MAX_MS + STALE_THRESHOLD_MS[PLAIN] + MIN)
    expect(stampMs()).toBeLessThanOrEqual(T0 + LIVE_STREAM_HEARTBEAT_MAX_MS)
    expect(stale()).toBe(true)
    c.resolve("late")
    await settle()
  })

  it.each(["cancelled", "failed", "completed", "pending_review"])("a row that became %s while the call ran is never written again, answer or not", async (status) => {
    const c = pendingCall()
    const run = inRequest(async () => { await stamp(); return watchSyncLlmCall(c.call) })
    await settle()
    h.state.rows.set(JOB, { ...rowOf(), status })
    const before = { ...rowOf() }
    await vi.advanceTimersByTimeAsync(5 * MIN)
    c.resolve("late")
    await settle()
    await expect(run).resolves.toBe("late")
    expect(rowOf()).toEqual(before)
  })
})

describe("a database that is slow or refuses", () => {
  it("a switch that hangs holds the call back for the start wait at most, and still counts when it lands", async () => {
    let release!: () => void
    let handedOnAt: number | undefined
    h.state.holdWhen = { match: (p) => p.provider_kind === WATCHED, until: new Promise<void>((r) => { release = r }) }
    const run = inRequest(async () => {
      await stamp()
      const answer = await watchSyncLlmCall(async () => "ok")
      handedOnAt = Date.now()
      return answer
    })
    await settle()
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_START_WAIT_MS)
    await expect(run).resolves.toBe("ok")
    expect(handedOnAt).toBe(T0 + LIVE_STREAM_START_WAIT_MS)
    expect(kind()).toBe(PLAIN)
    release()
    await settle()
    expect(kindWrites()).toEqual([PLAIN, WATCHED])
    expect(kind()).toBe(WATCHED)
  })

  it.each([
    ["hangs", () => { h.state.holdWhen = { match: () => true, until: new Promise<void>(() => {}) } }],
    ["refuses every write", () => { h.state.failWhen = () => true }],
  ])("an answer waits for no write: a database that %s does not hold it back", async (_name, breakIt) => {
    const c = pendingCall()
    let handedOnAt: number | undefined
    const run = inRequest(async () => {
      await stamp()
      const answer = await watchSyncLlmCall(c.call)
      handedOnAt = Date.now()
      return answer
    })
    await settle()
    breakIt()
    await vi.advanceTimersByTimeAsync(90_000)
    c.resolve("ok")
    await settle()
    await expect(run).resolves.toBe("ok")
    expect(handedOnAt).toBe(T0 + 90_000)
  })

  it("a switch the database refused is asked again when the job's next call starts", async () => {
    const second = pendingCall()
    h.state.failWhen = (p) => p.provider_kind === WATCHED
    const run = inRequest(async () => {
      await stamp()
      await watchSyncLlmCall(async () => "a first answer")
      expect(kind()).toBe(PLAIN)
      h.state.failWhen = null
      return watchSyncLlmCall(second.call)
    })
    await settle()
    expect(kind()).toBe(WATCHED)
    second.resolve("ok")
    await settle()
    await expect(run).resolves.toBe("ok")
  })
})

describe("several calls of one job", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["failed without an answer", async () => { throw noAnswer() }],
    ["answered", async () => "a first answer"],
  ])("one after another, the first %s: the row is switched once, and every further call is beaten under the same kind", async (_name, first) => {
    const second = pendingCall()
    const run = inRequest(async () => {
      await stamp()
      await watchSyncLlmCall(first).catch(() => undefined)
      return watchSyncLlmCall(second.call)
    })
    await settle()
    expect(kind()).toBe(WATCHED)
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(stampMs()).toBe(T0 + 5 * MIN)
    second.resolve("ok")
    await settle()
    await expect(run).resolves.toBe("ok")
    expect(kindWrites()).toEqual([PLAIN, WATCHED])
    expect(kind()).toBe(WATCHED)
  })

  it("side by side: one switch, one timer, kept until the last ends, whatever the others came back with", async () => {
    const a = pendingCall()
    const b = pendingCall()
    const run = inRequest(async () => {
      await stamp()
      return Promise.allSettled([watchSyncLlmCall(a.call), watchSyncLlmCall(b.call)])
    })
    await settle()
    await vi.advanceTimersByTimeAsync(2 * MIN)
    expect(beats()).toHaveLength(2)
    a.resolve("a")
    await settle()
    await vi.advanceTimersByTimeAsync(2 * MIN)
    // b is still under way, so the row is still beaten: once a minute, not once per call.
    expect(beats()).toHaveLength(4)
    b.reject(noAnswer())
    await settle()
    await run
    const writes = h.state.updates.length
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(h.state.updates).toHaveLength(writes)
    expect(kindWrites()).toEqual([PLAIN, WATCHED])
    expect(kind()).toBe(WATCHED)
  })

  it("a call inside another (a retry on a second supplier, a stream under its route's own heartbeat) is watched once", async () => {
    const inner = pendingCall()
    const run = inRequest(async () => {
      await stamp()
      return withLiveStreamHeartbeat(JOB, () => watchSyncLlmCall(async () => {
        await watchSyncLlmCall(async () => { throw noAnswer() }).catch(() => undefined)
        return watchSyncLlmCall(inner.call)
      }))
    })
    await settle()
    await vi.advanceTimersByTimeAsync(3 * MIN)
    expect(kindWrites()).toEqual([PLAIN, WATCHED])
    expect(beats()).toHaveLength(3)
    inner.resolve("ok")
    await settle()
    await expect(run).resolves.toBe("ok")
    expect(kindWrites()).toEqual([PLAIN, WATCHED])
  })

  it("a job its route stamped again carries the plain kind until its next call starts, then the watched one", async () => {
    const second = pendingCall()
    const run = inRequest(async () => {
      await stamp()
      await watchSyncLlmCall(async () => "a first answer")
      await markProviderCallStart(JOB, PLAIN)
      expect(kind()).toBe(PLAIN)
      return watchSyncLlmCall(second.call)
    })
    await settle()
    expect(kind()).toBe(WATCHED)
    second.resolve("ok")
    await settle()
    await run
    expect(kindWrites()).toEqual([PLAIN, WATCHED, PLAIN, WATCHED])
  })
})

describe("which job a call serves", () => {
  it("a request with no stamped job: the call runs as it is, and nothing is written", async () => {
    await expect(inRequest(() => watchSyncLlmCall(async () => "ok"))).resolves.toBe("ok")
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(h.state.updates).toEqual([])
  })

  it("outside a request (a worker's job): the call runs as it is, even when that job was stamped there", async () => {
    await markProviderCallStart(JOB, PLAIN)
    const c = pendingCall()
    const run = watchSyncLlmCall(c.call)
    await vi.advanceTimersByTimeAsync(5 * MIN)
    c.resolve("ok")
    await expect(run).resolves.toBe("ok")
    expect(kindWrites()).toEqual([PLAIN])
    expect(beats()).toHaveLength(0)
  })

  it("a stamp that found the job cancelled notes nothing", async () => {
    liveRow(JOB, { status: "cancelled" })
    await inRequest(async () => {
      expect(await stamp()).toBe("not-live")
      return watchSyncLlmCall(async () => "ok")
    })
    expect(h.state.updates.filter((u) => u.landed)).toEqual([])
  })

  it("a job stamped with another kind (another supplier's own recovery) is left alone", async () => {
    await inRequest(async () => {
      await markProviderCallStart(JOB, "elevenlabs-sync")
      return watchSyncLlmCall(async () => "ok")
    })
    expect(kindWrites()).toEqual(["elevenlabs-sync"])
  })

  it("two requests at once each watch their own job", async () => {
    liveRow(OTHER)
    const a = pendingCall()
    const b = pendingCall()
    const runA = inRequest(async () => { await stamp(JOB); return watchSyncLlmCall(a.call) })
    const runB = inRequest(async () => { await stamp(OTHER); return watchSyncLlmCall(b.call) })
    await settle()
    expect([kindWrites(JOB), kindWrites(OTHER)]).toEqual([[PLAIN, WATCHED], [PLAIN, WATCHED]])
    a.resolve("a")
    await settle()
    await runA
    await vi.advanceTimersByTimeAsync(2 * MIN)
    // A's call is over; B's is still under way.
    expect([beats(JOB).length, beats(OTHER).length]).toEqual([0, 2])
    b.resolve("b")
    await settle()
    await runB
  })

  it("a request that stamped two jobs: nothing tells whose call it is, so both are watched and beaten while it runs", async () => {
    liveRow(OTHER)
    const c = pendingCall()
    const run = inRequest(async () => { await stamp(JOB); await stamp(OTHER); return watchSyncLlmCall(c.call) })
    await settle()
    expect([kind(JOB), kind(OTHER)]).toEqual([WATCHED, WATCHED])
    await vi.advanceTimersByTimeAsync(2 * MIN)
    expect([beats(JOB).length, beats(OTHER).length]).toEqual([2, 2])
    c.resolve("whose?")
    await settle()
    await run
  })
})
