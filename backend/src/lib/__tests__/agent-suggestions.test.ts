import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../supabase.js", () => ({ supabase: { from: vi.fn() } }))

import { supabase } from "../supabase.js"
import { SUGGESTIONS_PER_DAY, saveAgentSuggestion, withoutSecrets, type AgentSuggestion } from "../agent-suggestions.js"

const RUN = "2f1c5c1e-8d1a-4b57-9a3e-0d3a5b8c7d11"
const suggestion: AgentSuggestion = {
  userId: "u1", clientName: "Claude", agent: "claude-ai", type: "missing", title: "Captions in two colors", details: "One color for each speaker.", runId: RUN,
}
let inserted: Array<Record<string, any>>

function store(recent: { data: unknown; error: unknown }, insertError: unknown = null) {
  const read: Record<string, any> = {}
  for (const m of ["select", "eq", "gte"]) read[m] = vi.fn(() => read)
  read.limit = vi.fn(async () => recent)
  read.insert = vi.fn(async (row: Record<string, any>) => (inserted.push(row), { error: insertError }))
  vi.mocked(supabase.from).mockReturnValue(read as never)
  return read
}

beforeEach(() => { inserted = [] })

describe("withoutSecrets", () => {
  it.each([
    ["password: hunter2!x", "hunter2"],
    ["my password is hunter2", "hunter2"],
    ["הסיסמה: abc12345", "abc12345"],
    ["Authorization: Bearer abcdef123456", "abcdef123456"],
    ["use sk-proj-abcdefgh12345678", "abcdefgh12345678"],
    ["ghp_abcdefghijklmnop1234", "abcdefghijklmnop"],
    ["https://me:topsecret@host.example/x", "topsecret"],
    ["https://host.example/x?access_token=abc123def&n=1", "abc123def"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0abc.sig", "eyJzdWIi"],
  ])("takes the secret out of %s", (text, secret) => {
    expect(withoutSecrets(text)).not.toContain(secret)
    expect(withoutSecrets(text)).toContain("[removed]")
  })

  it("keeps run ids, result links and ordinary words", () => {
    const text = `Run ${RUN} made https://cdn.example/videos/${RUN}.mp4 and the password field was empty; tokens ran out.`
    expect(withoutSecrets(text)).toBe(text)
  })
})

describe("saveAgentSuggestion", () => {
  it("stores the words, the run and the connection's own account", async () => {
    const read = store({ data: [], error: null })
    expect(await saveAgentSuggestion({ ...suggestion, details: "password: hunter2" })).toBe("saved")
    expect(read.eq).toHaveBeenCalledWith("user_id", "u1")
    expect(inserted).toEqual([expect.objectContaining({
      kind: "agent-suggestion", user_id: "u1", job_id: null, title: suggestion.title,
      payload: { type: "missing", details: "password: [removed]", client: "Claude", agent: "claude-ai", runId: RUN },
    })])
  })

  it("does not store the same one twice in a day", async () => {
    store({ data: [{ title: "captions in two COLORS" }], error: null })
    expect(await saveAgentSuggestion(suggestion)).toBe("already_sent")
    expect(inserted).toEqual([])
  })

  it("stops at the day's limit", async () => {
    store({ data: Array.from({ length: SUGGESTIONS_PER_DAY }, (_, i) => ({ title: `t${i}` })), error: null })
    expect(await saveAgentSuggestion(suggestion)).toBe("too_many")
    expect(inserted).toEqual([])
  })

  it("stores nothing when the limit cannot be checked, and says when a save failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    store({ data: null, error: { message: "down" } })
    expect(await saveAgentSuggestion(suggestion)).toBe("failed")
    expect(inserted).toEqual([])
    store({ data: [], error: null }, { code: "x", message: "down" })
    expect(await saveAgentSuggestion(suggestion)).toBe("failed")
  })
})
