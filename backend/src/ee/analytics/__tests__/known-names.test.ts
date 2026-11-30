import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  names: { kinds: [], models: [] } as { kinds: string[]; models: string[] } | null,
  error: null as { message: string } | null,
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { rpc: async () => (h.error ? { data: null, error: h.error } : { data: h.names, error: null }) } }))
vi.mock("../paged-read.js", () => ({ readAll: async () => h.rows }))

const { listedNames, named, namesToCount, readAllNames, readNames } = await import("../known-names.js")

beforeEach(() => {
  h.rows = []
  h.names = { kinds: [], models: [] }
  h.error = null
})

describe("a name a run may be told by", () => {
  it("is one the app's own lists have: kinds of run, models, what has a price", () => {
    const listed = new Set(listedNames())
    for (const name of ["generate-image", "image-to-video", "llm-chat", "llm-chat-stream", "copilot-turn", "pipeline-call", "voice-changer-pro-analyze", "component", "prompt-wizard:enhance", "kling", "sam-3.1", "kie"]) {
      expect(listed.has(name), name).toBe(true)
    }
    // A price of one size is a price of the model.
    expect([...listed].filter((name) => name.includes(":") && !name.startsWith("prompt-wizard:"))).toEqual([])
  })

  it("is never what somebody wrote", () => {
    const listed = new Set(listedNames())
    for (const name of ["write to everybody", "dana@example.com", "constructor", "__proto__", ""]) expect(listed.has(name), name).toBe(false)
    expect(named(listed, "write to everybody")).toBe("other")
    expect(named(listed, "generate-image")).toBe("generate-image")
    expect(named(listed, "unknown")).toBe("unknown")
  })

  it("is counted by also when only the prices know it", async () => {
    h.rows = [{ model_identifier: "a-new-model:4K" }, { model_identifier: "another-model" }, { model_identifier: null }]
    const names = await namesToCount()
    expect(names).toEqual(expect.arrayContaining(["generate-image", "a-new-model", "another-model"]))
    expect(new Set(names).size).toBe(names.length)
  })

  it("is also one the days already name, and the app's own where they cannot be read", async () => {
    h.names = { kinds: ["counted-once"], models: ["a_new.model"] }
    const names = await readNames()
    expect([names.kinds.has("counted-once"), names.kinds.has("generate-image"), names.models.has("a_new.model"), names.models.has("counted-once")]).toEqual([true, true, true, false])
    h.error = { message: "no such function" }
    const own = await readNames()
    expect([own.kinds.has("generate-image"), own.kinds.has("counted-once")]).toEqual([true, false])
    // What is kept is not told by half of the names: it would stay another's for good.
    await expect(readAllNames()).rejects.toThrow(/could not be read: no such function/)
    h.error = null
    expect((await readAllNames()).kinds.has("counted-once")).toBe(true)
  })
})
