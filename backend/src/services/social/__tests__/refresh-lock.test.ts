import { beforeEach, describe, expect, it, vi } from "vitest"

const store = new Map<string, string>()
let down = false
vi.mock("../../../lib/queue.js", () => ({
  redis: {
    set: async (key: string, value: string) => {
      if (down) throw new Error("redis is down")
      if (store.has(key)) return null
      store.set(key, value)
      return "OK"
    },
    eval: async (_lua: string, _n: number, key: string, token: string) =>
      store.get(key) === token && store.delete(key),
  },
}))

import { withRefreshLock } from "../refresh-lock.js"

beforeEach(() => {
  store.clear()
  down = false
})

describe("withRefreshLock", () => {
  it("runs two refreshes of one connection one after the other, and frees the lock", async () => {
    const order: string[] = []
    const refresh = (name: string) => async () => {
      order.push(`${name} in`)
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push(`${name} out`)
    }
    await Promise.all([withRefreshLock("c1", refresh("a")), withRefreshLock("c1", refresh("b"))])
    expect(order).toEqual(["a in", "a out", "b in", "b out"])
    expect(store.size).toBe(0)
  })

  it("frees the lock when the refresh fails", async () => {
    await expect(withRefreshLock("c1", async () => { throw new Error("no") })).rejects.toThrow("no")
    expect(store.size).toBe(0)
  })

  it("still refreshes when Redis is down", async () => {
    down = true
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await withRefreshLock("c1", async () => "token")).toBe("token")
  })
})
