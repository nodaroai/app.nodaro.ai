/**
 * A streamed LLM call's heartbeat (`lib/live-stream-heartbeat.ts`).
 *
 * A synchronous stream is stamped once, when its call starts
 * (`provider_call_started_at`, kind `anthropic-sync`), and the reconcile cron
 * reads a row whose stamp is older than that kind's threshold as one whose
 * handler died. What the sweep needs to know is whether a process of ours is
 * still serving the call — output is only a proxy for that (a model may reason
 * for a long time before it writes a word). So while the call is in flight the
 * stamp is refreshed on a timer, once a minute, whatever the stream produces;
 * the beats stop when the call ends or throws, and at a cap. A process that
 * died stops beating, and its row ages into the sweep exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const JOB = "11111111-1111-4111-8111-111111111111"

const h = vi.hoisted(() => {
  /** The one jobs row the fake applies updates to: an update lands only when every filter matches it. */
  const state = {
    row: {} as Record<string, unknown>,
    updates: [] as Array<Record<string, unknown>>,
    /** Answer every jobs update with this error. */
    error: null as { message: string } | null,
    /** Throw (not answer) on the next update. */
    throwOnce: false,
    /** Hold every update open until released. */
    hold: null as Promise<void> | null,
    /** The app setting `metered_sweep_return_unknown_cost` as the call's start reads it. */
    setting: "off" as "off" | "on" | "fails" | "hangs",
  }
  const from = vi.fn((table: string) => {
    if (table !== "jobs") throw new Error(`unexpected table ${table}`)
    const filters: Array<(row: Record<string, unknown>) => boolean> = []
    let patch: Record<string, unknown> = {}
    const c: Record<string, unknown> = {}
    c.update = vi.fn((v: Record<string, unknown>) => {
      patch = v
      state.updates.push(v)
      return c
    })
    c.eq = vi.fn((col: string, val: unknown) => {
      filters.push((row) => row[col] === val)
      return c
    })
    c.in = vi.fn((col: string, vals: unknown[]) => {
      filters.push((row) => vals.includes(row[col]))
      return c
    })
    let selecting = false
    c.select = vi.fn(() => {
      selecting = true
      return c
    })
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      if (state.throwOnce) {
        state.throwOnce = false
        return Promise.reject(new Error("socket hang up")).then(resolve, reject)
      }
      const apply = () => {
        if (state.error) return { data: null, error: state.error }
        const matched = filters.every((f) => f(state.row))
        if (matched) state.row = { ...state.row, ...patch }
        return { data: selecting ? (matched ? [{ id: state.row.id }] : []) : null, error: null }
      }
      return (state.hold ? state.hold.then(apply) : Promise.resolve(apply())).then(resolve, reject)
    }
    return c
  })
  return { state, from }
})

vi.mock("../supabase.js", () => ({ supabase: { from: h.from } }))
vi.mock("../app-settings.js", () => ({
  meteredSweepReturnsUnknownCost: vi.fn(async () => {
    if (h.state.setting === "fails") throw new Error("settings read failed")
    if (h.state.setting === "hangs") return new Promise<boolean>(() => {})
    return h.state.setting === "on"
  }),
}))

const { LIVE_STREAM_HEARTBEAT_MAX_MS, LIVE_STREAM_HEARTBEAT_MS, LIVE_STREAM_START_WAIT_MS, withLiveStreamHeartbeat } = await import("../live-stream-heartbeat.js")
const { refreshLiveSyncCallStamp } = await import("../reconcile/persistence.js")
const { STALE_THRESHOLD_MS, callStampIsStale } = await import("../reconcile/types.js")

const MIN = 60_000
const T0 = Date.parse("2026-12-14T10:00:00Z")
const THRESHOLD = STALE_THRESHOLD_MS["anthropic-sync"]

/** The row a metered stream route leaves once its call is stamped. */
function streamRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: JOB,
    status: "pending",
    provider_kind: "anthropic-sync",
    provider_call_started_at: new Date(T0).toISOString(),
    llm_billing: null,
    ...over,
  }
}

/** A call that stays in flight until it is settled from the test. */
function pendingCall<T = string>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { call: () => promise, resolve, reject }
}

/** What the cron reads of the row, at the fake clock's now. */
const staleNow = () =>
  callStampIsStale(h.state.row as { provider_kind: string | null; provider_call_started_at: string | null }, Date.now())

const lastBeat = () => Date.parse(h.state.row.provider_call_started_at as string)

/** The kind a watched call's row is switched to when the heartbeat starts. */
const WATCHED = "anthropic-sync-heartbeat"

/** The beats alone (the start write also names the kind). */
const beats = () => h.state.updates.filter((u) => !("provider_kind" in u))

/** Let the start (the setting read, and the switch when it is on) land: it is awaited before the call starts. */
const started = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  h.state.row = streamRow()
  h.state.updates = []
  h.state.error = null
  h.state.throwOnce = false
  h.state.hold = null
  h.state.setting = "off"
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("a call in flight and the reconcile cron's staleness check", () => {
  it("a call that produces NOTHING for longer than the stale threshold is never stale while it is in flight", async () => {
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    for (let t = 0; t <= 3 * THRESHOLD; t += 30_000) {
      await vi.advanceTimersByTimeAsync(30_000)
      expect(staleNow()).toBe(false)
    }
    c.resolve("done")
    await expect(run).resolves.toBe("done")
  })

  it("beats once a minute on a timer", async () => {
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS - 1)
    expect(beats()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(beats()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(5 * LIVE_STREAM_HEARTBEAT_MS)
    expect(beats()).toHaveLength(6)
    c.resolve("ok")
    await run
  })

  it("a dead process (its timer gone) goes stale exactly a threshold after its last beat", async () => {
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(10 * MIN)
    const beat = lastBeat()
    expect(beat).toBe(T0 + 10 * MIN)
    // The process dies: its timers go with it.
    vi.clearAllTimers()
    vi.setSystemTime(beat + THRESHOLD)
    expect(staleNow()).toBe(false)
    vi.setSystemTime(beat + THRESHOLD + 1)
    expect(staleNow()).toBe(true)
  })
})

describe("when the beats stop", () => {
  it("when the call ends — its answer handed back unchanged", async () => {
    const c = pendingCall<{ text: string }>()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(3 * MIN)
    c.resolve({ text: "answer" })
    await expect(run).resolves.toEqual({ text: "answer" })
    const writes = h.state.updates.length
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(h.state.updates).toHaveLength(writes)
  })

  it("when the call throws — its error rethrown unchanged", async () => {
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    const caught = run.catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(3 * MIN)
    const boom = new Error("stream failed")
    c.reject(boom)
    expect(await caught).toBe(boom)
    const writes = h.state.updates.length
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(h.state.updates).toHaveLength(writes)
  })

  it("at the cap — a call hung for ever stops looking live, and ages into the sweep a threshold later", async () => {
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MAX_MS + 10 * MIN)
    const beat = lastBeat()
    expect(beat).toBeLessThanOrEqual(T0 + LIVE_STREAM_HEARTBEAT_MAX_MS)
    expect(beat).toBeGreaterThan(T0 + LIVE_STREAM_HEARTBEAT_MAX_MS - 2 * LIVE_STREAM_HEARTBEAT_MS)
    const writes = h.state.updates.length
    await vi.advanceTimersByTimeAsync(THRESHOLD)
    expect(h.state.updates).toHaveLength(writes)
    expect(staleNow()).toBe(true)
  })

  it("the cap is far beyond any answer: alive past it plus the threshold means under 1.4 tokens a second at the 32,768-token maximum", () => {
    expect(LIVE_STREAM_HEARTBEAT_MAX_MS).toBe(6 * 60 * MIN)
    const tokensPerSecond = 32_768 / ((LIVE_STREAM_HEARTBEAT_MAX_MS + THRESHOLD) / 1000)
    expect(tokensPerSecond).toBeLessThan(1.4)
  })
})

describe("never while an earlier write is open", () => {
  it("a write that hangs blocks the next minute's, and the one after it writes again", async () => {
    let release!: () => void
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await started()
    h.state.hold = new Promise<void>((r) => { release = r })
    await vi.advanceTimersByTimeAsync(3 * LIVE_STREAM_HEARTBEAT_MS)
    expect(beats()).toHaveLength(1)
    h.state.hold = null
    release()
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
    expect(beats()).toHaveLength(2)
    c.resolve("ok")
  })
})

describe("what a beat may touch", () => {
  it("setting ON: the start switches the row to the watched kind with its stamp; a beat writes only the stamp — never the billing ledger column, the pre-call marker or the status", async () => {
    h.state.setting = "on"
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.updates).toEqual([
      { provider_kind: WATCHED, provider_call_started_at: new Date(T0).toISOString() },
      { provider_call_started_at: new Date(T0 + LIVE_STREAM_HEARTBEAT_MS).toISOString() },
    ])
    expect(h.state.row.provider_kind).toBe(WATCHED)
    c.resolve("ok")
  })

  it.each([
    ["cancelled before the call", { status: "cancelled" }, "on"],
    ["owned by another kind", { provider_kind: "pre-task" }, "on"],
    ["never stamped", { provider_kind: null, provider_call_started_at: null }, "on"],
    ["cancelled before the call", { status: "cancelled" }, "off"],
    ["owned by another kind", { provider_kind: "pre-task" }, "off"],
    ["never stamped", { provider_kind: null, provider_call_started_at: null }, "off"],
  ] as const)("a row %s is not switched, and no beat lands on it — the call still runs (setting %s)", async (_name, over, setting) => {
    h.state.setting = setting
    h.state.row = streamRow(over)
    const before = { ...h.state.row }
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(5 * LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.row).toEqual(before)
    c.resolve("ran")
    await expect(run).resolves.toBe("ran")
  })

  it("setting ON, its switch failed: the row keeps anthropic-sync (and today's cap rule) and is still beaten", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.setting = "on"
    h.state.error = { message: "timeout" }
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await started()
    h.state.error = null
    await vi.advanceTimersByTimeAsync(5 * LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.row.provider_kind).toBe("anthropic-sync")
    expect(lastBeat()).toBe(T0 + 5 * LIVE_STREAM_HEARTBEAT_MS)
    c.resolve("ok")
  })

  it("setting OFF: the row keeps anthropic-sync — no switch, no start write, no start wait — and is still beaten", async () => {
    // A database that holds every write open: the call must not wait for any.
    let release!: () => void
    h.state.hold = new Promise<void>((r) => { release = r })
    let calledAt: number | undefined
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, () => {
      calledAt = Date.now()
      return c.call()
    })
    await started()
    expect(calledAt).toBe(T0)
    expect(h.state.updates).toEqual([])
    h.state.hold = null
    release()
    await vi.advanceTimersByTimeAsync(2 * LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.updates.every((u) => !("provider_kind" in u))).toBe(true)
    expect(h.state.row.provider_kind).toBe("anthropic-sync")
    expect(lastBeat()).toBe(T0 + 2 * LIVE_STREAM_HEARTBEAT_MS)
    c.resolve("ok")
    await expect(run).resolves.toBe("ok")
  })

  it("a setting read that fails is OFF: no switch, and the row is still beaten", async () => {
    h.state.setting = "fails"
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.updates).toEqual([{ provider_call_started_at: new Date(T0 + LIVE_STREAM_HEARTBEAT_MS).toISOString() }])
    expect(h.state.row.provider_kind).toBe("anthropic-sync")
    c.resolve("ok")
  })

  it("a setting read that hangs holds the call back no longer than the start wait, and no switch follows", async () => {
    h.state.setting = "hangs"
    let calledAt: number | undefined
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, () => {
      calledAt = Date.now()
      return c.call()
    })
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_START_WAIT_MS)
    expect(calledAt).toBe(T0 + LIVE_STREAM_START_WAIT_MS)
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.row.provider_kind).toBe("anthropic-sync")
    expect(h.state.updates.every((u) => !("provider_kind" in u))).toBe(true)
    c.resolve("ok")
  })

  it("setting ON: a start write that hangs holds the call back no longer than the start wait", async () => {
    h.state.setting = "on"
    let release!: () => void
    h.state.hold = new Promise<void>((r) => { release = r })
    let calledAt: number | undefined
    const run = withLiveStreamHeartbeat(JOB, async () => {
      calledAt = Date.now()
      return "ok"
    })
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_START_WAIT_MS)
    await expect(run).resolves.toBe("ok")
    expect(calledAt).toBe(T0 + LIVE_STREAM_START_WAIT_MS)
    release()
  })

  it.each([
    ["cancelled", WATCHED], ["failed", WATCHED], ["completed", WATCHED], ["pending_review", WATCHED],
    ["cancelled", "anthropic-sync"], ["failed", "anthropic-sync"], ["completed", "anthropic-sync"], ["pending_review", "anthropic-sync"],
  ])("never refreshes a %s row of kind %s (no revival), even with the call still in flight", async (status, kind) => {
    h.state.row = streamRow({ status, provider_kind: kind })
    const c = pendingCall()
    void withLiveStreamHeartbeat(JOB, c.call)
    await vi.advanceTimersByTimeAsync(5 * LIVE_STREAM_HEARTBEAT_MS)
    expect(h.state.row.provider_call_started_at).toBe(new Date(T0).toISOString())
    expect(h.state.row.status).toBe(status)
    c.resolve("ok")
  })

  it.each([
    ["pending", WATCHED], ["queued", WATCHED], ["processing", WATCHED],
    ["pending", "anthropic-sync"], ["queued", "anthropic-sync"], ["processing", "anthropic-sync"],
  ])("refreshes a live (%s) row of kind %s", async (status, kind) => {
    h.state.row = streamRow({ status, provider_kind: kind })
    vi.setSystemTime(T0 + 5 * MIN)
    await refreshLiveSyncCallStamp(JOB)
    expect(h.state.row.provider_call_started_at).toBe(new Date(T0 + 5 * MIN).toISOString())
  })

  it.each(["pre-task", "kie-llm", "copilot-turn"])("never refreshes a row of another kind (%s): its own threshold and recovery stay its own", async (kind) => {
    h.state.row = streamRow({ provider_kind: kind })
    vi.setSystemTime(T0 + 5 * MIN)
    await refreshLiveSyncCallStamp(JOB)
    expect(h.state.row.provider_call_started_at).toBe(new Date(T0).toISOString())
  })

  it("never stamps a row that has none (a call that never started stays not started)", async () => {
    h.state.row = streamRow({ provider_kind: null, provider_call_started_at: null })
    vi.setSystemTime(T0 + 5 * MIN)
    await refreshLiveSyncCallStamp(JOB)
    expect(h.state.row.provider_call_started_at).toBeNull()
  })
})

describe("a failed beat changes nothing for the stream", () => {
  it("an answered error is logged; the call goes on and hands back its answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    await started()
    h.state.error = { message: "timeout" }
    await vi.advanceTimersByTimeAsync(2 * LIVE_STREAM_HEARTBEAT_MS)
    c.resolve("answer")
    await expect(run).resolves.toBe("answer")
    expect(warn.mock.calls.some((args) => String(args[0]).includes(JOB) && String(args[0]).includes("timeout"))).toBe(true)
  })

  it("a thrown write is logged too, never an unhandled rejection, and the next minute tries again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const c = pendingCall()
    const run = withLiveStreamHeartbeat(JOB, c.call)
    await started()
    h.state.throwOnce = true
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
    expect(warn).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(LIVE_STREAM_HEARTBEAT_MS)
    expect(lastBeat()).toBe(T0 + 2 * LIVE_STREAM_HEARTBEAT_MS)
    c.resolve("answer")
    await expect(run).resolves.toBe("answer")
  })
})
