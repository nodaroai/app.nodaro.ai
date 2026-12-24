// @test-reads-none drives the in-flight hold with in-memory clients; reads no file
/**
 * The in-flight hold of the MCP upload lanes (lib/token-upload-inflight.ts): its take goes on the bounded connection
 * and its release on the shared queueing one; a take that throws (timed out, perhaps applied) gives this request's
 * own entries back on both.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("../queue.js", () => ({ redis: {} }))

import { RELEASE_INFLIGHT_UPLOAD_LUA, TAKE_INFLIGHT_UPLOAD_LUA, takeInflightUpload, type InflightClient } from "../token-upload-inflight.js"

function recorder(take: () => unknown): InflightClient & { calls: Array<{ script: string; member: string }> } {
  const calls: Array<{ script: string; member: string }> = []
  return {
    calls,
    eval: vi.fn(async (script: string, _n: number, ...args: Array<string | number>) => {
      const member = String(script === TAKE_INFLIGHT_UPLOAD_LUA ? args[4] : args[2])
      calls.push({ script, member })
      if (script === TAKE_INFLIGHT_UPLOAD_LUA) return take()
      return 0
    }),
  }
}

describe("the in-flight hold's connections", () => {
  it("takes on the bounded connection and releases on the queueing one, with the same request id", async () => {
    const bounded = recorder(() => 0)
    const queueing = recorder(() => 0)
    const held = await takeInflightUpload("u", "link", Date.now(), bounded, queueing)
    expect(held.taken).toBe(true)
    if (held.taken) await held.release()
    expect(bounded.calls.map((c) => c.script)).toEqual([TAKE_INFLIGHT_UPLOAD_LUA])
    expect(queueing.calls).toEqual([{ script: RELEASE_INFLIGHT_UPLOAD_LUA, member: bounded.calls[0]!.member }])
  })

  it("a take that throws (timed out, perhaps applied) gives this request's own entries back on both connections, and throws", async () => {
    const bounded = recorder(() => { throw new Error("Command timed out") })
    const queueing = recorder(() => 0)
    await expect(takeInflightUpload("u", "link", Date.now(), bounded, queueing)).rejects.toThrow("Command timed out")
    await new Promise((r) => setTimeout(r, 0))
    const member = bounded.calls[0]!.member
    expect(bounded.calls).toEqual([{ script: TAKE_INFLIGHT_UPLOAD_LUA, member }, { script: RELEASE_INFLIGHT_UPLOAD_LUA, member }])
    expect(queueing.calls).toEqual([{ script: RELEASE_INFLIGHT_UPLOAD_LUA, member }])
  })

  it("a give-back that cannot be sent neither throws nor hangs the release", async () => {
    const bounded = recorder(() => 0)
    const broken = { eval: () => { throw new Error("not writeable") } } as unknown as InflightClient
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const held = await takeInflightUpload("u", "link", Date.now(), bounded, broken)
    if (held.taken) await expect(held.release()).resolves.toBeUndefined()
    error.mockRestore()
  })
})
