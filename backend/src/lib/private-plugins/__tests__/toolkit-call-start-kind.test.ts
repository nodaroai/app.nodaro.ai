/**
 * `tk.markProviderCallStart` / `tk.markProviderCallStartIfLive` take the kind
 * as a plain string from a plugin. The stream heartbeat's own kind
 * (`anthropic-sync-heartbeat`) makes a job's hold returnable by the live sweep,
 * so it must mean "a heartbeat watched this call": no plugin may write it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { updates } = vi.hoisted(() => ({ updates: [] as Array<Record<string, unknown>> }))
vi.mock("../../supabase.js", () => {
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {}
    c.update = vi.fn((v: Record<string, unknown>) => (updates.push(v), c))
    for (const m of ["eq", "in", "is", "select"]) c[m] = vi.fn(() => c)
    c.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [{ id: "j" }], error: null }).then(resolve)
    return c
  }
  return { supabase: { from: vi.fn(() => chain()), rpc: vi.fn() } }
})
vi.mock("../../../providers/router.js", () => ({ videoUpscale: vi.fn(), editImage: vi.fn(), generateImage: vi.fn() }))

import { buildToolkit } from "../toolkit.js"

describe("a plugin cannot stamp the stream heartbeat's kind", () => {
  beforeEach(() => {
    updates.length = 0
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("markProviderCallStart writes nothing for it", async () => {
    await buildToolkit().jobs.markProviderCallStart("j", "anthropic-sync-heartbeat")
    expect(updates).toEqual([])
  })

  it("markProviderCallStartIfLive answers error (the call must not be sent) and writes nothing", async () => {
    await expect(buildToolkit().jobs.markProviderCallStartIfLive("j", "anthropic-sync-heartbeat")).resolves.toBe("error")
    expect(updates).toEqual([])
  })

  it("any other kind is stamped as before", async () => {
    await buildToolkit().jobs.markProviderCallStart("j", "pre-task")
    await expect(buildToolkit().jobs.markProviderCallStartIfLive("j", "anthropic-sync")).resolves.toBe("started")
    expect(updates.map((u) => u.provider_kind)).toEqual(["pre-task", "anthropic-sync"])
  })
})
