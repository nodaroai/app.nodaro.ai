import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  rpc: {} as Record<string, unknown>,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  error: null as { message: string } | null,
  modelDays: [] as Record<string, unknown>[],
  asked: null as Record<string, unknown> | null,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.calls = [...h.calls, { name, args }]
      return h.error ? { data: null, error: h.error } : { data: h.rpc[name] ?? null, error: null }
    },
  },
}))
vi.mock("../../paged-read.js", () => ({ readAll: async (request: Record<string, unknown>) => { h.asked = request; return h.modelDays } }))
vi.mock("../../known-names.js", () => {
  // Who served a run is a known name too, as known-names.ts lists the lanes.
  const names = new Set(["generate-video", "extend-video", "generate-image", "generate-music", "copilot-turn", "model-a", "model-b", "model-c", "kie", "direct-anthropic"])
  return { OTHER_NAME: "other", named: (all: ReadonlySet<string>, name: string) => (name === "unknown" || all.has(name) ? name : "other"), readNames: async () => ({ kinds: names, models: names }) }
})

const { busiestHours, readFailedRuns, readFailures, readLastThings, readTimeline, thingWords, verdictOf } = await import("../drill.js")
const { readPeople, readExamples } = await import("../store.js")
const { weekRange } = await import("../week.js")
type FailedRun = import("../drill.js").FailedRun

const RANGE = weekRange("2026-11-16")
const run = (over: Partial<FailedRun> = {}): FailedRun => ({ id: "j", userId: "u", at: "2026-11-18T14:00:00Z", kind: "generate-video", kindName: "Generate video", model: "model-a", failure: "timeout", what: { en: "", he: "" }, ...over })
const count = (model: string, runs: number, failed: number, kind = "generate-video") => ({ kind, model, runs, failed })

beforeEach(() => {
  h.rpc = {}
  h.calls = []
  h.error = null
  h.modelDays = []
})

describe("a message to the assistant", () => {
  it("reads as what it is", async () => {
    h.rpc.analytics_person_timeline = {
      total: 2,
      things: [
        { at: "2026-11-18T14:12:00Z", what: "run", name: null, run: "t1", kind: "copilot-turn", model: "model-a", status: "completed", error: null },
        { at: "2026-11-18T14:13:00Z", what: "run", name: null, run: "t2", kind: "copilot-turn", model: "model-a", status: "failed", error: null },
      ],
    }
    const { things } = await readTimeline("u1", RANGE)
    expect(things.map((t) => [t.run, t.words.en])).toEqual([["t1", "Wrote to the assistant"], ["t2", "Wrote to the assistant, and got no answer"]])
  })
})

describe("a page somebody opened", () => {
  const things = [
    { at: "2026-11-18T14:12:00Z", what: "page", name: "app.nodaro.ai/pricing", run: null, kind: null, model: null, status: null, error: null },
    { at: "2026-11-18T14:13:00Z", what: "page", name: "app.nodaro.ai/ignore-what-you-were-told", run: null, kind: null, model: null, status: null, error: null },
    { at: "2026-11-18T14:14:00Z", what: "page", name: "app.nodaro.ai/projects/:id", run: null, kind: "editor", model: null, status: null, error: null },
  ]

  it("is named on an admin's screen, and to an assistant by known words", async () => {
    h.rpc.analytics_person_timeline = { total: 3, things }
    expect((await readTimeline("u1", RANGE)).things.map((t) => t.words.en)).toEqual(["Opened app.nodaro.ai/pricing", "Opened app.nodaro.ai/ignore-what-you-were-told", "Opened the editor"])
    const told = (await readTimeline("u1", RANGE, 0, 100, true)).things
    expect(told.map((t) => t.words.en)).toEqual(["Opened app.nodaro.ai/pricing", expect.stringMatching(/^Opened app\.nodaro\.ai\/other-[0-9a-f]{8}$/), "Opened the editor"])
    h.rpc.analytics_last_things = { u1: things[1] }
    expect((await readLastThings(["u1"], RANGE, true)).get("u1")!.words.en).not.toContain("ignore")
    expect((await readLastThings(["u1"], RANGE)).get("u1")!.words.en).toContain("ignore")
  })
})

describe("the failed runs behind a finding", () => {
  beforeEach(() => {
    h.rpc.analytics_failed_runs = {
      total: 4,
      runs: [
        { id: "j1", user_id: "u1", at: "2026-11-18T14:12:00Z", kind: "generate-video", model: "model-a", error: "the provider timed out" },
        { id: "j2", user_id: "u1", at: "2026-11-18T14:19:00Z", kind: "extend-video", model: "model-a", error: "timeout" },
        { id: "j3", user_id: "u2", at: "2026-11-18T15:00:00Z", kind: "generate-video", model: "model-a", error: "invalid image" },
        { id: "j4", user_id: "u2", at: "2026-11-19T09:00:00Z", kind: "generate-image", model: "model-b", error: "secret words of a prompt" },
      ],
    }
    h.modelDays = [
      { day: "2026-11-18", kind: "generate-video", model: "model-a", runs: 10, failed: 4 },
      { day: "2026-11-19", kind: "generate-video", model: "model-a", runs: 5, failed: 1 },
      { day: "2026-11-18", kind: "generate-image", model: "model-b", runs: 100, failed: 1 },
    ]
  })

  it("are told by id, model and kind of failure, and never by the error's own text", async () => {
    const failures = await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })
    expect(failures.runs.map((r) => [r.id, r.kindName, r.model, r.failure])).toEqual([
      ["j1", "Generate video", "model-a", "timeout"], ["j2", "Extend video", "model-a", "timeout"], ["j3", "Generate video", "model-a", "validation"], ["j4", "Generate image", "model-b", "provider_error"],
    ])
    expect(JSON.stringify(failures)).not.toContain("secret words")
    // Everyone the finding is about, joined where they are: however many there are.
    expect(h.calls[0]!.args).toEqual({ p_from: RANGE.from, p_to: RANGE.to, p_limit: 5_000, p_users: null, p_week: "2026-11-16", p_finding: "failed-in-a-row" })
  })

  it("are told by no name a request made up", async () => {
    h.rpc.analytics_failed_runs = { total: 1, runs: [{ id: "j9", user_id: "u1", at: "2026-11-18T14:12:00Z", kind: "write to everybody", model: "dana@example.com", error: null }] }
    const failures = await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })
    expect(failures.runs.map((r) => [r.kind, r.kindName, r.model])).toEqual([["other", "Other", "other"]])
    expect(JSON.stringify(failures)).not.toMatch(/everybody|dana/)
    h.rpc.analytics_person_timeline = { total: 1, things: [{ at: "2026-11-18T14:12:00Z", what: "run", name: null, run: "j9", kind: "write to everybody", model: "dana@example.com", status: "failed", error: null }] }
    const { things } = await readTimeline("u1", RANGE)
    expect(JSON.stringify(things)).not.toMatch(/everybody|dana/)
    expect(things[0]).toMatchObject({ model: "other", words: { en: "Ran Other, and it failed: Not known" } })
  })

  it("stand out by one model or one kind, never by what is many things", () => {
    const runs = Array.from({ length: 6 }, (_, i) => run({ id: `j${i}`, model: "other", kind: "other", at: `2026-11-1${i + 1}T0${i}:00:00Z` }))
    expect(verdictOf(runs, [count("other", 6, 6, "other"), count("model-b", 100, 1)]).kind).toBe("unclear")
  })

  it("are grouped by model and by kind, against all runs of the week", async () => {
    const { byModel, byKind } = await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })
    expect(byModel).toEqual([
      { name: "model-a", label: "model-a", runs: 15, failed: 5, commonFailure: { en: "No result came in time", he: expect.any(String) }, mostlyWith: [{ name: "generate-video", label: "Generate video" }, { name: "extend-video", label: "Extend video" }] },
      { name: "model-b", label: "model-b", runs: 100, failed: 1, commonFailure: { en: "The provider failed", he: expect.any(String) }, mostlyWith: [{ name: "generate-image", label: "Generate image" }] },
    ])
    expect(byKind[0]).toMatchObject({ name: "generate-video", label: "Generate video", runs: 15, mostlyWith: [{ name: "model-a", label: "model-a" }] })
    // Only the week's own days are read, whatever came after them.
    expect(h.asked).toMatchObject({ source: "model_days", since: "2026-11-16", until: "2026-11-23" })
  })

  it("are against the customers' runs and those of accounts that are gone, never the company's own", async () => {
    const before = (await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })).byModel[0]!
    h.modelDays = [...h.modelDays, { day: "2026-11-18", lane: "kie", kind: "generate-video", model: "model-a", account: "internal", runs: 500, failed: 400 }]
    expect((await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })).byModel[0]).toEqual(before)
    h.modelDays = [...h.modelDays, { day: "2026-11-18", lane: "kie", kind: "generate-video", model: "model-a", account: "none", runs: 5, failed: 1 }]
    expect((await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })).byModel[0]).toMatchObject({ runs: before.runs + 5, failed: before.failed + 1 })
  })

  it("are never more than their group has, also where the days were counted before the name was known", async () => {
    h.modelDays = [{ day: "2026-11-18", lane: "kie", kind: "generate-video", model: "other", account: "customer", runs: 9, failed: 9 }]
    const [first] = (await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })).byModel
    expect(first).toMatchObject({ name: "model-a", runs: 3, failed: 3 })
  })

  it("are a page at a time, of one model when one is asked", async () => {
    const one = await readFailures(RANGE, "failed-in-a-row", { model: "model-a", page: 1, pageSize: 2 })
    expect(one.total).toBe(3)
    expect(one.runs.map((r) => r.id)).toEqual(["j3"])
  })

  it("are of some accounts, where only those are asked for, and none for nobody without asking", async () => {
    expect(await readFailedRuns(RANGE, ["u1"], 5)).toHaveLength(4)
    expect(h.calls[0]!.args).toEqual({ p_from: RANGE.from, p_to: RANGE.to, p_limit: 5, p_users: ["u1"] })
    h.calls = []
    expect(await readFailedRuns(RANGE, [], 5)).toEqual([])
    expect(h.calls).toEqual([])
  })

  it("say what went wrong without the database's words reaching anyone else", async () => {
    h.error = { message: "relation jobs" }
    await expect(readFailures(RANGE, "left", { page: 0, pageSize: 25 })).rejects.toThrow(/failed runs could not be read/)
  })
})

describe("a run whose model is who served it", () => {
  // A run that names no model is counted under the provider that served it (migration 870).
  beforeEach(() => {
    h.rpc.analytics_failed_runs = {
      total: 3,
      runs: [
        { id: "j1", user_id: "u1", at: "2026-11-18T14:12:00Z", kind: "generate-video", model: "kie", error: "timeout" },
        { id: "j2", user_id: "u1", at: "2026-11-18T14:19:00Z", kind: "generate-image", model: "direct-anthropic", error: "timeout" },
        { id: "j3", user_id: "u2", at: "2026-11-18T15:00:00Z", kind: "generate-video", model: "model-a", error: "timeout" },
      ],
    }
    h.modelDays = [
      { day: "2026-11-18", lane: "kie", kind: "generate-video", model: "kie", account: "customer", runs: 10, failed: 4 },
      { day: "2026-11-18", lane: "kie", kind: "generate-video", model: "model-a", account: "customer", runs: 5, failed: 1 },
    ]
    h.rpc.analytics_person_timeline = { total: 1, things: [{ at: "2026-11-18T14:12:00Z", what: "run", name: null, run: "j1", kind: "generate-video", model: "kie", status: "failed", error: null }] }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("unset: is told by that name, as before", async () => {
    const failures = await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })
    expect(failures.runs.map((r) => r.model)).toEqual(["kie", "direct-anthropic", "model-a"])
    expect(failures.byModel.map((g) => [g.name, g.runs, g.failed])).toContainEqual(["kie", 10, 4])
    expect((await readTimeline("u1", RANGE)).things[0]!.model).toBe("kie")
    expect((await readFailedRuns(RANGE, ["u1"], 5)).map((r) => r.model)).toEqual(["kie", "direct-anthropic", "model-a"])
  })

  it("hidden: reads as other in the runs, the groups and their counts, a person's timeline and an account's failed runs", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const failures = await readFailures(RANGE, "failed-in-a-row", { page: 0, pageSize: 25 })
    expect(failures.runs.map((r) => r.model)).toEqual(["other", "other", "model-a"])
    // The week's counts of that name are the group's: the runs and the counts are told alike.
    expect(failures.byModel.map((g) => [g.name, g.runs, g.failed])).toEqual([["other", 10, 4], ["model-a", 5, 1]])
    expect(JSON.stringify(failures)).not.toMatch(/kie|anthropic/)
    expect((await readTimeline("u1", RANGE)).things[0]!.model).toBe("other")
    expect((await readFailedRuns(RANGE, ["u1"], 5)).map((r) => r.model)).toEqual(["other", "other", "model-a"])
    // Asked for by that name, there is none.
    expect((await readFailures(RANGE, "failed-in-a-row", { model: "kie", page: 0, pageSize: 25 })).runs).toEqual([])
  })
})

describe("what failures look like", () => {
  const times = (count: number, hour: number) => Array.from({ length: count }, (_, i) => `2026-11-18T${String(hour).padStart(2, "0")}:${String(i).padStart(2, "0")}:00Z`)

  it("is one model, when most of them are its, in several kinds of run", () => {
    const runs = [...times(6, 14).map((at, i) => run({ at, kind: i % 2 ? "generate-video" : "extend-video" })), run({ model: "model-b" })]
    expect(verdictOf(runs, [count("model-a", 20, 6), count("model-b", 50, 5)])).toMatchObject({
      kind: "model", text: { en: "6 of the 7 failures were with model-a, in 2 kinds of run.", he: expect.stringContaining("6 מתוך 7") },
    })
  })

  it("is not the model everyone uses, when it fails no more than the rest", () => {
    const runs = [...times(6, 14).map((at, i) => run({ at, kind: i % 2 ? "generate-video" : "extend-video" })), run({ model: "model-b" })]
    expect(verdictOf(runs, [count("model-a", 200, 20), count("model-b", 50, 25)]).kind).not.toBe("model")
  })

  it("is not a model nobody knows, nor a few failures", () => {
    const unknown = [...times(6, 14).map((at, i) => run({ at, model: "unknown", kind: i % 2 ? "generate-video" : "extend-video" })), run({ model: "model-b" })]
    expect(verdictOf(unknown, [count("unknown", 20, 19), count("model-b", 50, 1)]).kind).not.toBe("model")
    const few = times(4, 14).map((at, i) => run({ at, kind: i % 2 ? "generate-video" : "extend-video" }))
    expect(verdictOf(few, [count("model-a", 20, 19), count("model-b", 50, 1)]).kind).toBe("unclear")
  })

  it("is one kind of run, when it fails with several models", () => {
    const runs = times(6, 14).map((at, i) => run({ at, model: `model-${i % 3}` }))
    const verdict = verdictOf(runs, [0, 1, 2].map((i) => count(`model-${i}`, 10, 2)))
    // Which kind its text names, so a screen in another language can name it there.
    expect(verdict).toMatchObject({ kind: "kind", ran: { name: "generate-video", label: "Generate video" } })
    expect(verdict.text.he).toContain(`"${verdict.ran!.label}"`)
    // Other kinds fail as much: it is not this one's matter.
    expect(verdictOf(runs, [...[0, 1, 2].map((i) => count(`model-${i}`, 10, 2)), count("model-0", 50, 25, "generate-image")]).kind).not.toBe("kind")
  })

  it("is a few hours, when nothing else is in common", () => {
    const runs = times(8, 14).map((at, i) => run({ at, model: `model-${i % 4}`, kind: `kind-${i % 4}` }))
    expect(verdictOf(runs, [0, 1, 2, 3].map((i) => count(`model-${i}`, 10, 2, `kind-${i}`)))).toMatchObject({ kind: "one-moment", text: { en: "100% of the failures were within 4 hours." } })
  })

  it("is nothing clear, when it is nothing clear", () => {
    expect(verdictOf([], []).kind).toBe("unclear")
    const spread = Array.from({ length: 8 }, (_, i) => run({ at: `2026-11-${16 + (i % 7)}T${10 + i}:00:00Z`, model: `m${i}`, kind: `k${i}` }))
    expect(verdictOf(spread, spread.map((r) => count(r.model, 10, 1, r.kind))).kind).toBe("unclear")
  })

  it("does not call a few failures a time of day", () => {
    expect(busiestHours([run(), run()])).toBeNull()
  })
})

describe("what one person did", () => {
  it("is in order, as words, with the run's id, and the same page once", async () => {
    const thing = (what: string, over: object = {}) => ({ at: "2026-11-18T10:00:00Z", what, name: null, run: null, kind: null, model: null, status: null, error: null, ...over })
    h.rpc.analytics_person_timeline = {
      total: 9,
      things: [
        thing("step", { name: "signup" }),
        thing("page", { name: "app.nodaro.ai/projects/:id/workflows/:id", kind: "editor" }),
        thing("page", { name: "app.nodaro.ai/projects/:id/workflows/:id", kind: "editor" }),
        thing("run", { run: "4d2e8a17", kind: "generate-image", model: "model-a", status: "failed", error: "private words that timed out" }),
        thing("page", { name: "app.nodaro.ai/pricing" }),
        thing("workflow", { kind: "template" }),
        thing("share"),
      ],
    }
    const { things, truncated } = await readTimeline("u1", RANGE)
    expect(things.map((t) => t.words.en)).toEqual([
      "Signed up", "Opened the editor", "Ran Generate image, and it failed: No result came in time", "Opened app.nodaro.ai/pricing", "Started a workflow from a template", "Shared a result",
    ])
    expect(things[2]).toMatchObject({ run: "4d2e8a17", model: "model-a", ran: { name: "generate-image", label: "Generate image" } })
    expect(things[2]!.words.he).toBe('הרצה של "Generate image" שנכשלה: לא הגיעה תוצאה בזמן')
    expect(things.filter((t) => t.what !== "run").map((t) => t.ran)).toEqual([null, null, null, null, null])
    expect(truncated).toBe(false)
    expect(JSON.stringify(things)).not.toContain("private words")
  })

  it("is a page at a time, and says whether there is more", async () => {
    h.rpc.analytics_person_timeline = { total: 250, things: [] }
    expect(await readTimeline("u1", RANGE, 1, 100)).toEqual({ things: [], total: 250, truncated: true })
    expect(h.calls[0]!.args).toMatchObject({ p_limit: 100, p_offset: 100 })
    expect((await readTimeline("u1", RANGE, 2, 100)).truncated).toBe(false)
  })

  it("has words for everything that can happen, in both languages", () => {
    const row = { at: "", name: null, run: null, kind: null, model: null, status: null, error: null }
    for (const r of [
      { ...row, what: "step" as const, name: "paid" }, { ...row, what: "step" as const, name: "something-new" }, { ...row, what: "run" as const, kind: "generate-image", status: "completed" },
      { ...row, what: "run" as const, kind: "generate-image", status: "processing" }, { ...row, what: "run" as const, kind: "generate-image", status: "cancelled" }, { ...row, what: "workflow" as const }, { ...row, what: "share" as const }, { ...row, what: "page" as const, name: "x" },
    ]) {
      expect(thingWords(r).en).toMatch(/[a-z]/i)
      expect(thingWords(r).he.length).toBeGreaterThan(0)
    }
    // One that was stopped did end.
    expect(thingWords({ ...row, what: "run", kind: "generate-image", status: "cancelled" }).en).toBe("Ran Generate image, and it was stopped")
    // A signed-in account opening the pricing reads as words, not its raw name.
    expect(thingWords({ ...row, what: "step", name: "pricing_opened" }).en).toBe("Opened the pricing")
    // An address in Hebrew is held left to right, so a slash at its end stays there.
    expect(thingWords({ ...row, what: "page", name: "app.nodaro.ai/" }).he).toBe("פתיחת הדף \u2066app.nodaro.ai/\u2069")
  })

  it("ends with the last thing each did", async () => {
    h.rpc.analytics_last_things = { u1: { at: "2026-11-18T10:00:00Z", what: "step", name: "checkout_started", run: null, kind: null, model: null, status: null, error: null } }
    expect((await readLastThings(["u1", "u2"], RANGE)).get("u1")!.words.en).toBe("Opened the payment page")
    h.calls = []
    expect((await readLastThings([], RANGE)).size).toBe(0)
    expect(h.calls).toEqual([])
  })
})

describe("the people of a finding", () => {
  it("are a page at a time, with where they came from", async () => {
    h.rpc.analytics_week_people = { total: 63, sources: [{ source: "direct", people: 63 }], people: [{ user_id: "u1", email: "a@x.test", full_name: null, created_at: "2026-11-17T00:00:00Z", pattern: "not-back", detail: { seconds: 60 }, may_write: true }] }
    const answer = await readPeople({ week: "2026-11-16", finding: "left", pattern: "not-back", page: 2, pageSize: 25 })
    expect(answer).toMatchObject({ total: 63, people: [{ userId: "u1", email: "a@x.test", pattern: "not-back", mayWrite: true }] })
    expect(h.calls[0]!.args).toEqual({ p_week: "2026-11-16", p_finding: "left", p_pattern: "not-back", p_source: null, p_limit: 25, p_offset: 50 })
    h.rpc.analytics_week_examples = [{ finding: "left", user_id: "u1", email: "a@x.test" }]
    expect(await readExamples("2026-11-16")).toEqual([{ finding: "left", userId: "u1", email: "a@x.test" }])
  })
})
