// The agent jobs an instance runs at once: never more than its slots (one fewer than the heavy-work threads, so a
// save never waits behind more than one agent job today), handed out fairly between accounts, never held for ever.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MAX_WAITING, createAgentReadQueue } from "../agent-read-queue.js"
import { HEAVY_WORKERS } from "../../editor-projects/heavy.js"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const WAIT = 5_000

describe("the agent-read queue", () => {
  it("runs at most its slots at once: with the threads the pool has today, one, so a save waits behind at most one agent read", async () => {
    expect(HEAVY_WORKERS - 1).toBe(1)
    const queue = createAgentReadQueue({ slots: HEAVY_WORKERS - 1, holdMaxMs: 60_000 })
    const first = await queue.take("a", WAIT)
    const others = ["b", "c", "d"].map((account) => queue.take(account, WAIT))
    expect(queue.running()).toBe(1)
    first()
    const second = await others[0]!
    expect(queue.running()).toBe(1)
    second()
    ;(await others[1]!)()
    ;(await others[2]!)()
    expect(queue.running()).toBe(0)
  })

  it("an account sending reads back to back cannot starve another: the other runs after at most one of its reads", async () => {
    const queue = createAgentReadQueue({ slots: 1, holdMaxMs: 60_000 })
    const order: string[] = []
    let release = await queue.take("a", WAIT)
    order.push("a")
    // Account a lines up again before b does; b arrives behind it.
    const aAgain = queue.take("a", WAIT).then((done) => (order.push("a"), done))
    const b = queue.take("b", WAIT).then((done) => (order.push("b"), done))
    release()
    release = await b
    release()
    release = await aAgain
    release()
    expect(order).toEqual(["a", "b", "a"])
  })

  it("arrival order otherwise, between accounts", async () => {
    const queue = createAgentReadQueue({ slots: 1, holdMaxMs: 60_000 })
    const order: string[] = []
    let release = await queue.take("a", WAIT)
    const waiting = ["b", "c", "d"].map((account) => queue.take(account, WAIT).then((done) => (order.push(account), done)))
    for (const next of waiting) {
      release()
      release = await next
    }
    release()
    expect(order).toEqual(["b", "c", "d"])
  })

  it("a read waits at most its wait for a slot, then is busy; past the most that may wait, at once", async () => {
    const queue = createAgentReadQueue({ slots: 1, holdMaxMs: 60_000 })
    const held = await queue.take("a", WAIT)
    const late = queue.take("b", 100)
    const settled = expect(late).rejects.toMatchObject({ status: 429, code: "busy" })
    await vi.advanceTimersByTimeAsync(101)
    await settled
    const line = Array.from({ length: MAX_WAITING }, (_, n) => queue.take(`w${n}`, WAIT))
    await expect(queue.take("one-too-many", WAIT)).rejects.toMatchObject({ status: 429, code: "busy" })
    held()
    for (const waiter of line) (await waiter)()
  })

  it("a slot is given back when its read ends, once, and at the latest after the jobs' time limits", async () => {
    const queue = createAgentReadQueue({ slots: 1, holdMaxMs: 1_000 })
    const hung = await queue.take("a", WAIT)
    const next = queue.take("b", WAIT)
    await vi.advanceTimersByTimeAsync(1_001)
    const done = await next
    expect(queue.running()).toBe(1)
    // The hung read ending later gives back nothing more.
    hung()
    expect(queue.running()).toBe(1)
    done()
    done()
    expect(queue.running()).toBe(0)
  })

  it("a hold limit given as a function is read each time a slot is taken (the pool's limits in force)", async () => {
    let limit = 1_000
    const queue = createAgentReadQueue({ slots: 1, holdMaxMs: () => limit })
    await queue.take("a", WAIT)
    await vi.advanceTimersByTimeAsync(999)
    expect(queue.running()).toBe(1)
    await vi.advanceTimersByTimeAsync(2)
    expect(queue.running()).toBe(0)
    limit = 5_000
    await queue.take("a", WAIT)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(queue.running()).toBe(1)
    await vi.advanceTimersByTimeAsync(2)
    expect(queue.running()).toBe(0)
  })
})
