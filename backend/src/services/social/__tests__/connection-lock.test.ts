import { afterEach, beforeEach, expect, it, vi } from "vitest"

const redis = vi.hoisted(() => ({ eval: vi.fn(async () => 1) }))
vi.mock("../../../lib/queue.js", () => ({ redis }))

import { keepConnectionLock } from "../connection-lock.js"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it("renews the lock for as long as a publish runs, and no longer", async () => {
  redis.eval.mockRejectedValueOnce(new Error("redis hiccup"))
  const stop = keepConnectionLock("c1", "tok")
  await vi.advanceTimersByTimeAsync(45 * 60_000)
  expect(redis.eval).toHaveBeenCalledTimes(15)
  expect(redis.eval).toHaveBeenLastCalledWith(expect.stringContaining("pexpire"), 1, "social:lock:conn:c1", "tok", 600_000)
  stop()
  await vi.advanceTimersByTimeAsync(60 * 60_000)
  expect(redis.eval).toHaveBeenCalledTimes(15)
})
