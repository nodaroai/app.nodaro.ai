import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WeekSummary } from "../store.js"

const h = vi.hoisted(() => ({ production: true, off: null as string | null, moneyAt: null as number | null, daysWhole: true, pulls: 0 }))

vi.mock("@/lib/supabase.js", () => ({ supabase: {} }))
vi.mock("@/lib/llm-client.js", () => ({ llmCompleteStructured: vi.fn() }))
vi.mock("@/lib/redis-lease.js", () => ({ acquireLease: vi.fn(), releaseLease: vi.fn(), renewLease: vi.fn() }))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "production" }))
vi.mock("@/ee/analytics/runs-here.js", () => ({ runsHere: () => h.production }))
vi.mock("@/ee/analytics/stripe/source.js", () => ({ paymentsOff: () => h.off }))
vi.mock("@/ee/analytics/stripe/pull-payments.js", () => ({ pullPayments: async () => { h.pulls += 1; return [] } }))
vi.mock("@/ee/analytics/sync-state.js", () => ({ moneyReadAt: async () => h.moneyAt, daysState: () => ({ read: async () => ({ full: h.daysWhole, countedTo: null, countedOn: null }) }) }))

const { cannotBeMade, isLate, makeLastWeek, makeWeek, notReadyYet, readMoneyAgain, weeklyTick } = await import("../run.js")
const { unsettledFrom } = await import("../../facts/refresh.js")
const { weekRange } = await import("../week.js")
const { changeLine, postWeek, weekMessage } = await import("../post.js")
const { customer, facts, week, weekEarlier } = await import("./fixtures.js")

/** Monday 23 November, 09:00 in Israel. */
const MONDAY = Date.parse("2026-11-23T07:00:00Z")

const words = {
  en: { mainTitle: "More people signed up, but 22 people kept failing.", mainText: "t", findings: [{ key: "a", title: "Check what kept <failing> & why", why: "w" }, ...[1, 2, 3].map((i) => ({ key: `k${i}`, title: `Task ${i}`, why: "w" }))] },
  he: { mainTitle: "יותר אנשים נרשמו.", mainText: "ט", findings: [{ key: "a", title: "לבדוק מה נכשל", why: "ל" }] },
}
const numbers = { signedUp: 312, firstResult: 1, aha: 1, paid: 7, active: 1, runs: 1, failedRuns: 1, netUsd: 1 }
const summary = (over: Partial<WeekSummary> = {}): WeekSummary => ({
  week: "2026-11-16",
  data: { week: "2026-11-16", numbers: { now: numbers, before: { ...numbers, signedUp: 289, paid: 5 } }, findings: [] } as unknown as WeekSummary["data"],
  words, writtenBy: null, createdAt: "2026-11-23T06:00:00Z", postedAt: null, ...over,
})
const config = (over: object = {}) => async () => ({ weeklySummaryEnabled: true, weeklySummaryLanguage: "he", slackWebhookUrl: "https://hooks.slack.com/services/x", ...over }) as never

beforeEach(() => {
  h.production = true
  h.off = null
  h.moneyAt = null
  h.daysWhole = true
  h.pulls = 0
})

describe("a week that cannot be told yet", () => {
  const range = weekRange("2026-11-16")

  it("is one whose payments were not read whole, or not since it ended", async () => {
    expect(await notReadyYet(range)).toBe("the payment account was not read whole yet")
    h.moneyAt = Date.parse("2026-11-22T02:30:00Z")
    expect(await notReadyYet(range)).toBe("the payment account was not read since the week ended")
    h.moneyAt = Date.parse("2026-11-23T02:30:00Z")
    expect(await notReadyYet(range)).toBeNull()
  })

  it("is one whose days were not counted from the beginning; where there are no payments, that alone", async () => {
    h.off = "there are no payments here"
    expect(await notReadyYet(range)).toBeNull()
    // There were, and they can no longer be read: half of the week's would be told as all of it.
    h.moneyAt = Date.parse("2026-11-20T02:30:00Z")
    expect(await notReadyYet(range)).toBe("the payment account was not read since the week ended")
    h.moneyAt = null
    h.daysWhole = false
    expect(await notReadyYet(range)).toBe("the days were not counted from the beginning yet")
  })

  it("but payments that are stale are read again for it: only what is not stands in its way", async () => {
    const range = weekRange("2026-11-16")
    h.moneyAt = Date.parse("2026-11-20T02:30:00Z")
    expect(await notReadyYet(range)).not.toBeNull()
    expect(await cannotBeMade(range)).toBeNull()
    h.daysWhole = false
    expect(await cannotBeMade(range)).toBe("the days were not counted from the beginning yet")
    h.daysWhole = true
    h.off = "there are no payments here"
    expect(await cannotBeMade(range)).toBe("the payment account was not read since the week ended")
  })
})

describe("making a week", () => {
  const deps = () => ({
    notReady: async (): Promise<string | null> => null,
    moneyAt: async () => MONDAY - 1_000,
    countedOn: async (): Promise<string | null> => "2026-11-23",
    refresh: vi.fn(async () => ({ customerDays: 0, modelDays: 0 })),
    facts: vi.fn(async (_now: number, _deps: { moneyAt: number | null }) => facts({ customers: [customer("a")] })),
    week: vi.fn(async (range: { week: string }) => (range.week === "2026-11-16" ? week() : weekEarlier())),
    aha: async () => "second-day" as const,
    freeCredits: async () => ({ amounts: new Map<string, number>(), firstAt: new Map<string, string>() }),
    write: vi.fn(async () => ({ words, writtenBy: "a-model", refused: ["en mainTitle: no"] })),
    save: vi.fn(async (_s: { data: { week: string; refused: readonly string[]; findings: readonly { kind: string }[]; checks: readonly { name: string }[] } }) => 0),
    there: vi.fn(async (_ids: readonly string[]) => new Set<string>()),
  })

  it("counts the days again, reads the week and the one before it, words it and keeps it", async () => {
    const d = deps()
    expect(await makeWeek("2026-11-16", MONDAY, d as never)).toMatchObject({ week: "2026-11-16", writtenBy: "a-model" })
    expect(d.refresh).toHaveBeenCalledWith("2026-11-23", unsettledFrom("2026-11-23", "2026-11-23"))
    expect(d.facts).toHaveBeenCalledWith(MONDAY, { moneyAt: MONDAY - 1_000 })
    expect(d.week.mock.calls.map(([range]) => range.week)).toEqual(["2026-11-16", "2026-11-09"])
    // Somebody who paid by now did not leave a checkout unpaid; of the week before, as long after its own end.
    expect(d.week.mock.calls.map((c) => (c as unknown[])[1])).toEqual([new Date(MONDAY).toISOString(), "2026-11-16T07:00:00.000Z"])
    expect(d.save.mock.calls[0]![0]).toMatchObject({ data: { week: "2026-11-16", refused: ["en mainTitle: no"] }, words, writtenBy: "a-model", people: [] })
  })

  it("counts also the days of nights that were missed, so no week has days nobody counted", async () => {
    const missed = { ...deps(), countedOn: async () => "2026-10-01" }
    await makeWeek("2026-11-16", MONDAY, missed as never)
    expect(missed.refresh).toHaveBeenCalledWith("2026-11-23", unsettledFrom("2026-10-01", "2026-11-23"))
    const never = { ...deps(), countedOn: async () => null }
    await makeWeek("2026-11-16", MONDAY, never as never)
    expect(never.refresh).toHaveBeenCalledWith("2026-11-23", null)
  })

  it("waits while half of the money or of the days is there: it would be told as all of it", async () => {
    const d = { ...deps(), notReady: async () => "the payment account was not read whole yet" }
    await expect(makeWeek("2026-11-16", MONDAY, d as never)).rejects.toThrow(/not read whole yet/)
    expect(d.refresh).not.toHaveBeenCalled()
    expect(d.save).not.toHaveBeenCalled()
  })

  it("reads the payments again where the night could not, and waits only when they still cannot be read", async () => {
    let ready = false
    const readMoney = vi.fn(async () => { ready = true })
    const d = { ...deps(), notReady: async () => (ready ? null : "the payment account was not read since the week ended"), readMoney }
    expect(await makeWeek("2026-11-16", MONDAY, d as never)).toMatchObject({ week: "2026-11-16" })
    expect(readMoney).toHaveBeenCalledWith(weekRange("2026-11-16"))
    expect(d.save).toHaveBeenCalledTimes(1)
    const still = { ...deps(), notReady: async () => "the payment account was not read since the week ended", readMoney: vi.fn(async () => undefined) }
    await expect(makeWeek("2026-11-16", MONDAY, still as never)).rejects.toThrow(/not read since the week ended/)
    expect(still.readMoney).toHaveBeenCalledTimes(1)
    // It was read: nobody asks again.
    const fine = { ...deps(), readMoney: vi.fn(async () => undefined) }
    await makeWeek("2026-11-16", MONDAY, fine as never)
    expect(fine.readMoney).not.toHaveBeenCalled()
  })

  it("reads what is stale alone, and only where there are payments to read", async () => {
    const range = weekRange("2026-11-16")
    await readMoneyAgain(range)
    expect(h.pulls).toBe(1)
    h.moneyAt = Date.parse("2026-11-23T02:30:00Z")
    await readMoneyAgain(range)
    expect(h.pulls).toBe(1)
    h.moneyAt = Date.parse("2026-11-22T02:30:00Z")
    await readMoneyAgain(range)
    expect(h.pulls).toBe(2)
    h.off = "there are no payments here"
    await readMoneyAgain(range)
    expect(h.pulls).toBe(2)
  })

  it("reads the examples again right before the week is kept, so a link to nobody shows", async () => {
    const streak = (userId: string) => ({ userId, failures: 3, from: "2026-11-18T10:00:00Z", to: "2026-11-18T10:05:00Z", ranAgain: false, cameBack: false })
    const ids = ["a", "b", "c"]
    const d = { ...deps(), facts: vi.fn(async () => facts({ customers: ids.map((id) => customer(id)) })), week: vi.fn(async () => week({ streaks: ids.map(streak) })), there: vi.fn(async () => new Set(["a", "b"])) }
    await makeWeek("2026-11-16", MONDAY, d as never)
    expect(d.there).toHaveBeenCalledWith(ids)
    expect(d.save.mock.calls[0]![0].data.checks).toContainEqual({ name: "links", ok: false, ours: 2, theirs: 3 })
  })

  it("does not say how things stand now of a week that ended long ago", async () => {
    const plan = { paid: false, renewsOn: null, creditsRenewOn: null, endsOn: null, paymentFailed: true, usedShare: null }
    const d = { ...deps(), facts: vi.fn(async () => facts({ customers: [customer("a")], plans: new Map([["a", plan]]) })) }
    const kinds = async (now: number) => {
      d.save.mockClear()
      await makeWeek("2026-11-16", now, d as never)
      return d.save.mock.calls[0]![0].data.findings.map((f) => f.kind)
    }
    expect(await kinds(MONDAY)).toEqual(["payment-failed"])
    expect(await kinds(MONDAY + 2 * 86_400_000)).toEqual([])
    expect(isLate("2026-11-16", Date.parse("2026-11-24T00:00:00Z"))).toBe(false)
    expect(isLate("2026-11-16", Date.parse("2026-11-24T00:00:01Z"))).toBe(true)
  })

  it("does not make a week that is not over", async () => {
    await expect(makeWeek("2026-11-23", MONDAY, deps() as never)).rejects.toThrow(/not over/)
  })

  it("is made by one process at a time, and the lease is given back when it fails", async () => {
    const every = () => () => {}
    expect(await makeLastWeek(MONDAY, { acquire: async () => null, every } as never)).toBeNull()
    const release = vi.fn(async () => {})
    await expect(makeLastWeek(MONDAY, { acquire: async () => "t", release, every, make: async () => { throw new Error("no") } } as never)).rejects.toThrow("no")
    expect(release).toHaveBeenCalledWith("analytics:production:weekly", "t")
  })

  it("is replaced on the day after it ended when that is asked for, made later only when there is none, and never where no scheduled work runs", async () => {
    const WEDNESDAY = MONDAY + 2 * 86_400_000
    const made = { week: "2026-11-16", findings: 0, people: 0, writtenBy: null }
    const d = (there: boolean, replace?: boolean) => ({ acquire: async () => "t", release: async () => true, every: () => () => {}, make: vi.fn(async () => made), summary: async () => (there ? summary() : null), replace })
    expect(await makeLastWeek(MONDAY, d(true, true) as never)).toEqual(made)
    expect(await makeLastWeek(WEDNESDAY, d(true, true) as never)).toBeNull()
    expect(await makeLastWeek(WEDNESDAY, d(false) as never)).toEqual(made)
    // Not asked for: one that was made while this waited its turn stays.
    const meanwhile = d(true)
    expect(await makeLastWeek(MONDAY, meanwhile as never)).toBeNull()
    expect(meanwhile.make).not.toHaveBeenCalled()
    h.production = false
    const staging = d(false)
    expect(await makeLastWeek(MONDAY, staging as never)).toBeNull()
    expect(staging.make).not.toHaveBeenCalled()
  })
})

describe("a Monday", () => {
  const deps = (over: object = {}) => ({
    acquire: async () => "t", release: async () => {}, every: () => () => {}, make: vi.fn(async () => ({ week: "2026-11-16", findings: 0, people: 0, writtenBy: null })),
    // None when it looks, and none when its turn comes.
    summary: vi.fn<(week: string) => Promise<WeekSummary | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(summary()), post: vi.fn(async () => true), ...over,
  })

  it("makes the summary of the week that ended and posts it", async () => {
    const d = deps()
    expect(await weeklyTick(MONDAY, d as never)).toBe("posted")
    expect(d.make).toHaveBeenCalledWith("2026-11-16", MONDAY, d)
    expect(d.post).toHaveBeenCalledTimes(1)
  })

  it("does not make or post again what is done", async () => {
    const d = deps({ summary: vi.fn(async () => summary({ postedAt: "2026-11-23T06:15:00Z" })) })
    expect(await weeklyTick(MONDAY, d as never)).toBe("nothing")
    expect(d.make).not.toHaveBeenCalled()
    expect(d.post).not.toHaveBeenCalled()
  })

  it("posts one an admin made before", async () => {
    const d = deps({ summary: vi.fn(async () => summary()) })
    expect(await weeklyTick(MONDAY, d as never)).toBe("posted")
    expect(d.make).not.toHaveBeenCalled()
  })

  it("waits for eight in the morning in Israel, for a Monday, and for production", async () => {
    expect(await weeklyTick(Date.parse("2026-11-23T05:59:00Z"), deps() as never)).toBe("not-now")
    expect(await weeklyTick(Date.parse("2026-11-23T06:00:00Z"), deps() as never)).toBe("posted")
    // Summer: Israel is three hours ahead.
    expect(await weeklyTick(Date.parse("2026-07-20T05:00:00Z"), deps() as never)).toBe("posted")
    expect(await weeklyTick(Date.parse("2026-11-24T08:00:00Z"), deps() as never)).toBe("not-now")
    h.production = false
    expect(await weeklyTick(MONDAY, deps() as never)).toBe("not-now")
  })
})

describe("the post in the team's channel", () => {
  it("is the main thing, three tasks, what changed and a link, in the language of the settings", () => {
    const he = weekMessage(summary(), "he", "https://app.test")!
    const said = JSON.stringify(he.blocks)
    expect(he.text).toBe("סיכום שבועי · 16 עד 22 בנובמבר 2026: יותר אנשים נרשמו.")
    expect(said).toContain("https://app.test/admin/weekly/2026-11-16|לסיכום המלא")
    expect(said).toContain("נרשמו 312, עלייה של 8 אחוז. שילמו בפעם הראשונה 7, 2 יותר מהשבוע שעבר.")
    const en = weekMessage(summary(), "en", "https://app.test")!
    expect(JSON.stringify(en.blocks)).toContain("1. Check what kept &lt;failing&gt; &amp; why\\n2. Task 1\\n3. Task 2\"")
    expect(JSON.stringify(en.blocks)).not.toContain("Task 3")
  })

  it("is plain text: nothing in it is read as markup or as a link but the one we wrote", () => {
    const odd = { ...words.en, mainTitle: "See <https://evil.test|this> & <!channel>" }
    const message = weekMessage(summary({ words: { ...words, en: odd } }), "en", "https://app.test")!
    expect(message.text).toContain("See &lt;https://evil.test|this&gt; &amp; &lt;!channel&gt;")
    expect(JSON.stringify(message)).not.toContain("<https://evil")
    const sections = ((message.blocks ?? []) as readonly { readonly type: string; readonly text: { readonly verbatim?: boolean } }[]).filter((b) => b.type === "section")
    expect(sections.length).toBeGreaterThan(2)
    expect(sections.every((s) => s.text.verbatim === true)).toBe(true)
  })

  it("says a change as a share when there is enough of it, else as a number", () => {
    const line = (now: number, before: number, lang: "en" | "he") => changeLine({ now: { ...numbers, signedUp: now, paid: 0 }, before: { ...numbers, signedUp: before, paid: 0 } }, lang)
    expect(line(50, 100, "en")).toBe("50 signed up, down 50%. 0 paid for the first time, as last week.")
    expect(line(4, 5, "en")).toBe("4 signed up, 1 fewer than last week. 0 paid for the first time, as last week.")
    expect(line(5, 4, "he")).toBe("נרשמו 5, אחד יותר מהשבוע שעבר. שילמו בפעם הראשונה 0, כמו בשבוע שעבר.")
  })

  it("is not there for a week without words", () => {
    expect(weekMessage(summary({ words: null }), "he", "https://app.test")).toBeNull()
  })

  it("goes out once", async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const claim = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(true).mockResolvedValue(false)
    expect(await postWeek(summary(), MONDAY, { config: config(), send, claim })).toBe(true)
    expect(await postWeek(summary(), MONDAY, { config: config(), send, claim })).toBe(false)
    expect(await postWeek(summary({ postedAt: "2026-11-23T06:15:00Z" }), MONDAY, { config: config(), send, claim })).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("is tried again when the channel did not take it", async () => {
    const release = vi.fn(async () => {})
    expect(await postWeek(summary(), MONDAY, { config: config(), send: async () => ({ ok: false, status: 500 }), claim: async () => true, release })).toBe(false)
    expect(release).toHaveBeenCalledWith("2026-11-16")
    release.mockClear()
    expect(await postWeek(summary(), MONDAY, { config: config(), send: async () => ({ ok: false, error: "slack_webhook_not_configured" }), claim: async () => true, release })).toBe(false)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it("is not tried again when no answer came: it may have arrived", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const release = vi.fn(async () => {})
    expect(await postWeek(summary(), MONDAY, { config: config(), send: async () => ({ ok: false, error: "This operation was aborted" }), claim: async () => true, release })).toBe(false)
    expect(release).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it("stays home when it is switched off or there is no channel", async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const claim = vi.fn(async () => true)
    expect(await postWeek(summary(), MONDAY, { config: config({ weeklySummaryEnabled: false }), send, claim })).toBe(false)
    expect(await postWeek(summary(), MONDAY, { config: config({ slackWebhookUrl: "" }), send, claim })).toBe(false)
    expect(claim).not.toHaveBeenCalled()
  })
})
