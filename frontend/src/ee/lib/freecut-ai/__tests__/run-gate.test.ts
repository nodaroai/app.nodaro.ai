import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEditGate } from "../run/gate"
import { browserClock } from "../agent/agent-stream"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("an agent's edits held to a run's safe points", () => {
  it("lets an edit through at once while no agent's run is going", async () => {
    const gate = createEditGate(browserClock)
    const slot = await gate.whenSafe(10_000)
    expect(slot).not.toBeNull()
    expect(await gate.pass()).toBe(false)
  })

  it("holds an edit until the run's next safe point, and the run waits for it to finish", async () => {
    const gate = createEditGate(browserClock)
    gate.begin()
    const order: string[] = []
    const held = gate.whenSafe(10_000).then((slot) => {
      order.push("edit")
      return slot
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(order).toEqual([])
    const passing = gate.pass().then((any) => order.push(`safe point ${String(any)}`))
    const slot = await held
    await vi.advanceTimersByTimeAsync(0)
    // The run does not go on before the edit is done.
    expect(order).toEqual(["edit"])
    slot!.release()
    await passing
    expect(order).toEqual(["edit", "safe point true"])
  })

  it("refuses an edit no safe point came for in its time, and the run never waits for it", async () => {
    const gate = createEditGate(browserClock)
    gate.begin()
    const held = gate.whenSafe(2_000)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await held).toBeNull()
    expect(await gate.pass()).toBe(false)
  })

  it("lets every waiting edit through when the run ends", async () => {
    const gate = createEditGate(browserClock)
    gate.begin()
    const held = gate.whenSafe(10_000)
    gate.end()
    expect(await held).not.toBeNull()
    expect(gate.holding()).toBe(false)
  })

  it("tells a watcher when an edit starts waiting (a run waiting on a job lets it through)", async () => {
    const gate = createEditGate(browserClock)
    gate.begin()
    const seen = vi.fn()
    const stop = gate.watch(seen)
    void gate.whenSafe(10_000)
    expect(seen).toHaveBeenCalledTimes(1)
    stop()
    void gate.whenSafe(10_000)
    expect(seen).toHaveBeenCalledTimes(1)
  })
})
