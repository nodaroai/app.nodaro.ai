import { describe, expect, it, vi } from "vitest"

vi.mock("../../../lib/supabase.js", () => ({ supabase: {} }))

const { clearSegments, segmentOf, syncSegments, SEGMENT_PROPERTIES } = await import("../segments.js")
type SegmentDeps = import("../segments.js").SegmentDeps
type CustomerHealth = import("../compute.js").CustomerHealth
type Member = import("../models/experiment.js").Member
type ActionKind = import("../models/next-action.js").ActionKind

const customer = (userId: string, over: Partial<CustomerHealth["health"]> = {}, kind: ActionKind = "win-back"): CustomerHealth => ({
  userId,
  health: { score: 20, stage: "active", risk: "high", reasons: [], nextAction: { kind, label: { en: "", he: "" } }, lastActiveOn: null, leftNow: false, ...over },
  reachedAha: false,
  valueUsd: 0,
  netUsd: 0,
  source: "direct",
})

const member = (userId: string, arm: Member["arm"]): Member => ({ userId, arm, enteredOn: "2026-11-01", action: "win-back", reachable: true })
const RUNNING = { key: "next-action-1", controlShare: 0.5, startedOn: "2026-11-01", endedOn: null }
const experimentOf = (members: readonly Member[], settings: typeof RUNNING | (Omit<typeof RUNNING, "endedOn"> & { endedOn: string }) = RUNNING) => ({ settings, members })
const inIt = (m: Member, stillIn = true) => ({ arm: m.arm, stillIn })

function setup(over: Partial<SegmentDeps> = {}) {
  const pushed: [string, unknown][] = []
  const announced: string[] = []
  const remembered: string[] = []
  const forgotten: string[] = []
  const deps: SegmentDeps = {
    ready: async () => true,
    sent: async () => new Map(),
    addresses: async (ids) => new Map(ids.map((id) => [id, `${id}@example.com`])),
    accounts: async (ids) => new Map(ids.map((id) => [id, { email: `${id}@example.com`, isCompanys: id.startsWith("ours") }])),
    gone: async () => [],
    find: async (email) => ({ ok: true, contact: { email, subscribed: true } }),
    push: async (email, segment) => { pushed.push([email, segment]); return { ok: true } },
    announce: async (id) => { announced.push(id); return true },
    remember: async (id) => { remembered.push(id) },
    forget: async (id) => { forgotten.push(id) },
    forgetAddress: async (email) => { forgotten.push(email) },
    sleep: async () => {},
    now: () => Date.UTC(2026, 10, 29, 2, 30),
    ...over,
  }
  return { deps, pushed, announced, remembered, forgotten }
}

describe("a customer's segment", () => {
  it("tells the next action only of the message half, and only while it still holds", () => {
    const message = inIt(member("u", "message"))
    expect(segmentOf(customer("u"), message).nextBestAction).toBe("win-back")
    expect(segmentOf(customer("u"), inIt(member("u", "control"))).nextBestAction).toBe("none")
    expect(segmentOf(customer("u"), undefined).nextBestAction).toBe("none")
    expect(segmentOf(customer("u", {}, "fix-payment"), message).nextBestAction).toBe("none")
    expect(segmentOf(customer("u", { stage: "left", risk: null }), message).nextBestAction).toBe("none")
    // The experiment is over for them.
    expect(segmentOf(customer("u"), inIt(member("u", "message"), false)).nextBestAction).toBe("none")
  })

  it("is the stage, the risk and whether the step was reached", () => {
    expect(segmentOf({ ...customer("u"), reachedAha: true }, undefined)).toEqual({ customerStage: "active", riskOfLeaving: "high", reachedAha: true, nextBestAction: "none" })
    expect(segmentOf({ ...customer("u", { stage: "left", risk: null }), reachedAha: null }, undefined)).toEqual({ customerStage: "left", riskOfLeaving: "none", reachedAha: false, nextBestAction: "none" })
  })
})

describe("telling the mailing tool", () => {
  it("only of people who said yes to marketing messages", async () => {
    const { deps, pushed } = setup()
    const report = await syncSegments([customer("yes"), customer("no")], experimentOf([]), new Set(["yes"]), deps)
    expect(pushed.map(([email]) => email)).toEqual(["yes@example.com"])
    expect(report).toMatchObject({ changed: 1, sent: 1, failed: 0 })
  })

  it("not of somebody who took it back since the night began", async () => {
    const { deps, pushed } = setup({ addresses: async () => new Map() })
    expect(await syncSegments([customer("u")], experimentOf([]), new Set(["u"]), deps)).toMatchObject({ changed: 1, sent: 0 })
    expect(pushed).toEqual([])
  })

  it("is written down before it is told, and what was told after: a night that dies in between leaves nothing nobody knows of", async () => {
    const order: string[] = []
    const { deps } = setup({
      announce: async (id) => { order.push(`announce ${id}`); return true },
      push: async (email) => { order.push(`push ${email}`); return email.startsWith("b") ? { ok: false, status: 500 } as never : { ok: true } },
      remember: async (id) => { order.push(`remember ${id}`) },
    })
    expect(await syncSegments([customer("a"), customer("b")], experimentOf([]), new Set(["a", "b"]), deps)).toMatchObject({ sent: 1, failed: 1 })
    expect(order).toEqual(["announce a", "push a@example.com", "remember a", "announce b", "push b@example.com"])
  })

  it("is told again the next night where it is not known what was", async () => {
    const { deps, pushed } = setup({ sent: async () => new Map<string, unknown>([["u", {}]]) })
    expect(await syncSegments([customer("u")], experimentOf([]), new Set(["u"]), deps)).toMatchObject({ changed: 1, sent: 1 })
    expect(pushed).toHaveLength(1)
  })

  it("is not told of an account that went meanwhile, nor where it cannot be written down", async () => {
    const gone = setup({ announce: async (id) => id !== "gone" })
    expect(await syncSegments([customer("gone"), customer("u")], experimentOf([]), new Set(["gone", "u"]), gone.deps)).toMatchObject({ sent: 1, notThere: 1, failed: 0 })
    expect(gone.pushed.map(([email]) => email)).toEqual(["u@example.com"])
    const down = setup({ announce: async () => { throw new Error("no database") } })
    const report = await syncSegments(Array.from({ length: 12 }, (_, i) => customer(`u${i}`)), experimentOf([]), new Set(Array.from({ length: 12 }, (_, i) => `u${i}`)), down.deps)
    expect(report).toMatchObject({ sent: 0, failed: 10, problem: "10 in a row could not be told to the mailing tool (no database)" })
    expect(down.pushed).toEqual([])
  })

  it("nothing of somebody who unsubscribed there, or whom it does not have", async () => {
    const there: Record<string, { email: string; subscribed: boolean } | null> = { "left@example.com": { email: "left@example.com", subscribed: false }, "removed@example.com": null }
    const { deps, pushed, announced, remembered } = setup({ find: async (email) => ({ ok: true, contact: there[email] ?? null }) })
    expect(await syncSegments([customer("left"), customer("removed")], experimentOf([]), new Set(["left", "removed"]), deps)).toMatchObject({ changed: 2, sent: 0, notThere: 2, failed: 0 })
    expect(pushed).toEqual([])
    expect(announced).toEqual([])
    expect(remembered).toEqual([])
  })

  it("that it may forget somebody who took the consent back, and a deleted account, unsubscribed or not", async () => {
    const { deps, pushed, forgotten } = setup({
      sent: async () => new Map<string, unknown>([["stopped", segmentOf(customer("stopped"), undefined)]]),
      gone: async () => ["deleted@example.com", "nowhere@example.com"],
      find: async (email) => ({ ok: true, contact: email.startsWith("nowhere") ? null : { email, subscribed: false } }),
    })
    expect(await syncSegments([customer("stopped")], experimentOf([]), new Set(), deps)).toMatchObject({ changed: 0, cleared: 3, sent: 0 })
    const nothing = { customerStage: "none", riskOfLeaving: "none", reachedAha: false, nextBestAction: "none" }
    expect(pushed).toEqual([["deleted@example.com", nothing], ["stopped@example.com", nothing]])
    expect(forgotten).toEqual(["deleted@example.com", "nowhere@example.com", "stopped"])
  })

  it("that it may forget an account that is no customer any more", async () => {
    const { deps, pushed, forgotten } = setup({ sent: async () => new Map<string, unknown>([["ours", segmentOf(customer("ours"), undefined)]]) })
    expect(await syncSegments([customer("u")], experimentOf([]), new Set(["u", "ours"]), deps)).toMatchObject({ cleared: 1, sent: 1 })
    expect(pushed[0]).toEqual(["ours@example.com", { customerStage: "none", riskOfLeaving: "none", reachedAha: false, nextBestAction: "none" }])
    expect(forgotten).toEqual(["ours"])
  })

  it("that it may forget many at once, when they are the company's own: each was looked up, and not judged by how many they are", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `${i < 40 ? "ours" : "u"}${i}`)
    const { deps, forgotten } = setup({ sent: async () => new Map<string, unknown>(ids.map((id) => [id, segmentOf(customer(id), undefined)])) })
    const report = await syncSegments(ids.slice(40).map((id) => customer(id)), experimentOf([]), new Set(ids), deps)
    expect(report).toMatchObject({ changed: 0, cleared: 40 })
    expect(report.problem).toBeUndefined()
    expect(forgotten).toEqual(ids.slice(0, 40))
  })

  it("nothing to forget of a customer who is not among the night's: the list came short, and the night says so", async () => {
    const ids = Array.from({ length: 5 }, (_, i) => `u${i}`)
    const { deps, pushed, forgotten } = setup({ sent: async () => new Map<string, unknown>(ids.map((id) => [id, segmentOf(customer(id), undefined)])) })
    // One of them took the consent back: that is owed, whatever the list is.
    const report = await syncSegments([customer("u1"), customer("u2")], experimentOf([]), new Set(ids.slice(1)), deps)
    expect(report).toMatchObject({ cleared: 1, problem: "2 customers who were told of are not among the night's; nothing of them was taken back" })
    expect(pushed.map(([email]) => email)).toEqual(["u0@example.com"])
    expect(forgotten).toEqual(["u0"])
  })

  it("that it may forget who took the consent back, also in a night without numbers", async () => {
    const { deps, pushed, forgotten } = setup({
      sent: async () => new Map<string, unknown>([["stopped", {}], ["still", {}], ["ours", {}]]),
      addresses: async (ids) => new Map(ids.filter((id) => id !== "stopped").map((id) => [id, `${id}@example.com`])),
      gone: async () => ["deleted@example.com"],
    })
    // And who is no customer any more, whatever they said.
    const report = await clearSegments(deps)
    expect(report).toMatchObject({ changed: 0, sent: 0, cleared: 3, failed: 0 })
    expect(report.problem).toBeUndefined()
    expect(pushed.map(([email]) => email)).toEqual(["deleted@example.com", "stopped@example.com", "ours@example.com"])
    expect(forgotten).toEqual(["deleted@example.com", "stopped", "ours"])
  })

  it("the next action while the experiment is open, then for each until their days are over", async () => {
    const told = async (endedOn: string | null, enteredOn: string) => {
      const { deps, pushed } = setup()
      const members = [{ ...member("u", "message"), enteredOn }]
      await syncSegments([customer("u")], experimentOf(members, { ...RUNNING, endedOn } as never), new Set(["u"]), deps)
      return (pushed[0]![1] as { nextBestAction: string }).nextBestAction
    }
    expect(await told(null, "2026-11-01")).toBe("win-back")
    expect(await told("2026-11-25", "2026-11-24")).toBe("win-back")
    expect(await told("2026-11-25", "2026-11-01")).toBe("none")
  })

  it("again what it could not be asked about", async () => {
    const { deps, pushed, forgotten } = setup({ gone: async () => ["deleted@example.com"], find: async () => ({ ok: false, status: 500, contact: null }) })
    expect(await syncSegments([customer("u")], experimentOf([]), new Set(["u"]), deps)).toMatchObject({ failed: 2, cleared: 0, sent: 0 })
    expect([pushed, forgotten]).toEqual([[], []])
  })

  it("never whether somebody is subscribed, and nothing but the segment", async () => {
    const { deps, pushed } = setup()
    await syncSegments([customer("u")], experimentOf([]), new Set(["u"]), deps)
    expect(Object.keys(pushed[0]![1] as object).sort()).toEqual(Object.keys(SEGMENT_PROPERTIES).sort())
  })

  it("only what changed since it was last told", async () => {
    const told = segmentOf(customer("same"), undefined)
    const { deps, pushed, remembered } = setup({ sent: async () => new Map<string, unknown>([["same", told], ["other", { ...told, riskOfLeaving: "low" }]]) })
    await syncSegments([customer("same"), customer("other")], experimentOf([]), new Set(["same", "other"]), deps)
    expect(pushed.map(([email]) => email)).toEqual(["other@example.com"])
    expect(remembered).toEqual(["other"])
  })

  it("does not remember what was refused, so it is told again", async () => {
    const { deps, remembered } = setup({ push: async () => ({ ok: false, status: 400 }) })
    expect(await syncSegments([customer("u")], experimentOf([]), new Set(["u"]), deps)).toMatchObject({ sent: 0, failed: 1 })
    expect(remembered).toEqual([])
  })

  it("stops after many refusals in a row: that is an outage", async () => {
    const push = vi.fn(async () => ({ ok: false, status: 503 }))
    const { deps } = setup({ push })
    const many = Array.from({ length: 40 }, (_, i) => customer(`u${i}`))
    const report = await syncSegments(many, experimentOf([]), new Set(many.map((c) => c.userId)), deps)
    expect(push).toHaveBeenCalledTimes(10)
    expect(report.problem).toContain("503")
  })

  it("sends nothing while the mailing tool does not have the properties", async () => {
    const { deps, pushed } = setup({ ready: async () => false })
    expect(await syncSegments([customer("u")], experimentOf([]), new Set(["u"]), deps)).toMatchObject({ sent: 0, waiting: 1, problem: expect.stringContaining("properties") })
    expect(pushed).toEqual([])
  })

  it("comes to everybody in turn, also when many are never told of", async () => {
    const many = Array.from({ length: 4_500 }, (_, i) => customer(`u${i}`))
    const asked = new Set<string>()
    for (let night = 0; night < 3; night++) {
      const { deps } = setup({
        now: () => Date.UTC(2026, 10, 29 + night, 2, 30),
        find: async (email) => { asked.add(email); return { ok: true, contact: null } },
      })
      expect(await syncSegments(many, experimentOf([]), new Set(many.map((c) => c.userId)), deps)).toMatchObject({ changed: 4_500, notThere: 2_000, waiting: 2_500 })
    }
    expect(asked.size).toBe(4_500)
  })

  it("leaves the rest of a very big change for the next night", async () => {
    const { deps } = setup()
    const many = Array.from({ length: 2_100 }, (_, i) => customer(`u${i}`))
    expect(await syncSegments(many, experimentOf([]), new Set(many.map((c) => c.userId)), deps)).toMatchObject({ changed: 2_100, sent: 2_000, waiting: 100 })
  })
})
