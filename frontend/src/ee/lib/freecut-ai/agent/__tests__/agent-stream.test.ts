import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SseHttpError } from "@/lib/sse-client"
import { createHeartbeat, runAgentStream, type AgentCommand } from "../agent-stream"

/**
 * The tab's stream and its heartbeats. A browser slows a hidden tab's timers
 * (to once a minute after a while) but keeps reading a stream it holds, so the
 * heartbeat answers the server's pings from the stream's own read, one in
 * flight and at most one every 8 s, with a 10 s timer only as a backstop; a
 * stream that goes 45 s without a ping is opened again (a hidden tab's reads
 * were measured arriving up to 30 s late, so 25 s would reopen healthy streams).
 */
const clock = { now: () => Date.now(), setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) }

/** A stream the test feeds event by event. */
function feed() {
  const queue: unknown[] = []
  let wake: (() => void) | null = null
  let closed: Error | "end" | null = null
  const push = (event: unknown) => {
    queue.push(event)
    wake?.()
  }
  const finish = (how: Error | "end" = "end") => {
    closed = how
    wake?.()
  }
  const open = (signal: AbortSignal): AsyncIterable<unknown> => ({
    async *[Symbol.asyncIterator]() {
      signal.addEventListener("abort", () => finish(new DOMException("aborted", "AbortError")))
      while (true) {
        if (queue.length) {
          yield queue.shift()
          continue
        }
        if (closed === "end") return
        if (closed) throw closed
        await new Promise<void>((resolve) => (wake = resolve))
        wake = null
      }
    },
  })
  return { push, finish, open }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
const ping = (streamId = "s1", seq = 1) => ({ type: "editor_ping", data: { streamId, seq } })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** A stream that fails as soon as it is read. */
const failing = (error: unknown): AsyncIterable<never> => ({
  [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }),
})

describe("heartbeat", () => {
  it("answers each ping with a heartbeat naming the stream, at most one every 8 s and one at a time", async () => {
    let release: () => void = () => undefined
    const send = vi.fn((_: string | null) => new Promise<void>((resolve) => (release = resolve)))
    const beat = createHeartbeat({ send, clock })
    beat.ping("s1")
    beat.ping("s1")
    expect(send.mock.calls).toEqual([["s1"]])
    vi.advanceTimersByTime(9_000)
    beat.ping("s1")
    // The first is still in flight: no second one beside it.
    expect(send).toHaveBeenCalledTimes(1)
    release()
    await flush()
    beat.ping("s2")
    expect(send.mock.calls.at(-1)).toEqual(["s2"])
    beat.stop()
  })

  it("keeps a 10 s backstop timer when no ping comes", async () => {
    const send = vi.fn(async () => undefined)
    const beat = createHeartbeat({ send, clock })
    beat.ping("s1")
    await flush()
    vi.advanceTimersByTime(10_000)
    await flush()
    expect(send).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(10_000)
    await flush()
    expect(send).toHaveBeenCalledTimes(3)
    beat.stop()
    vi.advanceTimersByTime(60_000)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it("a beat asked for soon goes at the earliest moment the gap allows, and only one waits", async () => {
    const send = vi.fn(async (_: string | null) => undefined)
    const beat = createHeartbeat({ send, clock })
    beat.ping("s1")
    await flush()
    vi.advanceTimersByTime(1_000)
    for (let i = 0; i < 5; i += 1) beat.soonest()
    vi.advanceTimersByTime(6_999)
    await flush()
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    await flush()
    expect(send).toHaveBeenCalledTimes(2)
    // Nothing more was waiting: the next is the backstop's, 10 s on.
    vi.advanceTimersByTime(9_999)
    await flush()
    expect(send).toHaveBeenCalledTimes(2)
    // Once the gap has passed, at once.
    vi.advanceTimersByTime(1)
    await flush()
    vi.advanceTimersByTime(8_000)
    beat.soonest()
    await flush()
    expect(send).toHaveBeenCalledTimes(4)
    beat.stop()
  })

  it("a beat asked for while one is in flight waits for it, and stop drops it", async () => {
    let release: () => void = () => undefined
    const send = vi.fn((_: string | null) => new Promise<void>((resolve) => (release = resolve)))
    const beat = createHeartbeat({ send, clock })
    beat.ping("s1")
    vi.advanceTimersByTime(8_000)
    beat.soonest()
    vi.advanceTimersByTime(5_000)
    expect(send).toHaveBeenCalledTimes(1)
    release()
    await flush()
    vi.advanceTimersByTime(1_000)
    await flush()
    expect(send).toHaveBeenCalledTimes(2)
    release()
    await flush()
    vi.advanceTimersByTime(1_000)
    beat.soonest()
    beat.stop()
    vi.advanceTimersByTime(60_000)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("a command counts as a reason to beat as well", () => {
    const send = vi.fn(async () => undefined)
    const beat = createHeartbeat({ send, clock })
    beat.activity()
    expect(send.mock.calls).toEqual([[null]])
    beat.stop()
  })
})

describe("agent stream", () => {
  const callbacks = () => ({ onPing: vi.fn(), onCommand: vi.fn(), onEnded: vi.fn(), onRefused: vi.fn() })

  it("passes pings and commands on, and stops at the session's end", async () => {
    const s = feed()
    const cb = callbacks()
    runAgentStream({ open: s.open, callbacks: cb, clock })
    s.push(ping("s1", 1))
    s.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "timeline", args: { withOperations: false }, budgetMs: 15_000, streamId: "s1" } })
    s.push({ type: "editor_session_ended", data: { reason: "closed_by_agent", by: "agent" } })
    await flush()
    expect(cb.onPing).toHaveBeenCalledWith("s1", 1)
    const command = cb.onCommand.mock.calls[0]![0] as AgentCommand
    expect(command).toMatchObject({ commandId: "cmd_1", kind: "timeline", budgetMs: 15_000, streamId: "s1" })
    expect(command.receivedAt).toBe(Date.now())
    expect(cb.onEnded).toHaveBeenCalledWith("closed_by_agent", "agent")
  })

  it("passes the session's crew on, read again, and lets an event it does not know pass", async () => {
    const s = feed()
    const cb = { ...callbacks(), onCrew: vi.fn() }
    runAgentStream({ open: s.open, callbacks: cb, clock })
    s.push({ type: "editor_crew", data: { crew: [{ agent: "researcher", name: "Researcher", color: "#2DD4BF", role: null, home: "lane.audio" }, { agent: "cutter", name: "Cutter" }] } })
    s.push({ type: "editor_something_new", data: { anything: true } })
    s.push(ping("s1", 1))
    await flush()
    expect(cb.onCrew).toHaveBeenCalledWith([{ agent: "researcher", name: "Researcher", color: "#2dd4bf", role: null, home: "lane.audio" }])
    expect(cb.onPing).toHaveBeenCalledWith("s1", 1)
    expect(cb.onRefused).not.toHaveBeenCalled()
  })

  it("reconnects after a drop, waiting 1, 2, 5 then 10 s", async () => {
    const opened: number[] = []
    const cb = callbacks()
    runAgentStream({
      open: () => {
        opened.push(Date.now())
        return failing(new TypeError("network"))
      },
      callbacks: cb,
      clock,
    })
    await flush()
    for (const wait of [1_000, 2_000, 5_000, 10_000, 10_000]) {
      vi.advanceTimersByTime(wait)
      await flush()
    }
    const gaps = opened.slice(1).map((t, i) => t - opened[i]!)
    expect(gaps).toEqual([1_000, 2_000, 5_000, 10_000, 10_000])
    expect(cb.onRefused).not.toHaveBeenCalled()
  })

  it("aborts and reopens a stream that went 45 s without a ping, and not before", async () => {
    let opens = 0
    const streams: ReturnType<typeof feed>[] = []
    const cb = callbacks()
    runAgentStream({
      open: (signal) => {
        opens += 1
        const s = feed()
        streams.push(s)
        return s.open(signal)
      },
      callbacks: cb,
      clock,
    })
    await flush()
    streams[0]!.push(ping())
    await flush()
    // A hidden tab's reads were measured up to 30 s apart: such a stream is healthy.
    await vi.advanceTimersByTimeAsync(44_000)
    expect(opens).toBe(1)
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(opens).toBe(2)
  })

  it("a refusal of the stream (another tab holds the session) is final", async () => {
    const cb = callbacks()
    let opens = 0
    runAgentStream({
      open: () => {
        opens += 1
        return failing(new SseHttpError(403, JSON.stringify({ error: { code: "not_this_panel", message: "m" } })))
      },
      callbacks: cb,
      clock,
    })
    await flush()
    vi.advanceTimersByTime(60_000)
    await flush()
    expect(opens).toBe(1)
    expect(cb.onRefused).toHaveBeenCalledWith(expect.objectContaining({ status: 403, code: "not_this_panel", transient: false }))
  })

  it("a server that is not answering is tried again", async () => {
    const cb = callbacks()
    let opens = 0
    runAgentStream({
      open: () => {
        opens += 1
        return failing(new SseHttpError(503, JSON.stringify({ error: { code: "store_unavailable" } })))
      },
      callbacks: cb,
      clock,
    })
    await flush()
    vi.advanceTimersByTime(1_000)
    await flush()
    expect(opens).toBe(2)
    expect(cb.onRefused).not.toHaveBeenCalled()
  })

  it("stop ends the stream and every reconnect", async () => {
    const s = feed()
    let opens = 0
    const run = runAgentStream({
      open: (signal) => {
        opens += 1
        return s.open(signal)
      },
      callbacks: callbacks(),
      clock,
    })
    await flush()
    run.stop()
    await flush()
    vi.advanceTimersByTime(60_000)
    await flush()
    expect(opens).toBe(1)
  })
})
