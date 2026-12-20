import { afterEach, describe, expect, it, vi } from "vitest"
import { NODARO_AGENT_EXPORT, NODARO_AGENT_EXPORT_CANCEL, readAgentFields } from "../agent-protocol"
import { readInitPayload } from "../../frame-host"
import { ASSET, EXP, EXP2, exportFlowHarness, ORIGIN, PARENT } from "./export-harness"

/**
 * The export flow between the person, the page and the server: the person's
 * Allow (taken by the server before the page hears anything), Not now, what
 * the page says (only the page that frames the panel, on its origin, for the
 * export held), and the session's end.
 */
const START = { exportId: EXP, expectRevision: 4, size: "project" as const, quality: "standard" as const }

afterEach(() => vi.useRealTimers())

describe("an export waiting for the person", () => {
  it("Allow posts the allow route, then tells the page, then reports the page's states", async () => {
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(s.posted).toEqual([])
    const allowed = s.flow.allow(EXP)
    // The server is asked first; the page hears nothing until it answered.
    expect(s.server.allow).toHaveBeenCalledWith(EXP)
    expect(s.posted).toEqual([])
    expect(await allowed).toBe("taken")
    expect(s.posted).toEqual([{ type: NODARO_AGENT_EXPORT, payload: { exportId: EXP, expectRevision: 4, size: "project", quality: "standard", clientName: "Example Desktop" } }])
    expect(s.flow.waiting()).toBeNull()
    s.page({ exportId: EXP, state: "rendering", progress: 0.1 })
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "rendering", progress: 0.1 }]))
    expect(s.flow.held()).toBe(EXP)
  })

  it("an Allow the server did not take (the network) keeps the question open; one it says ended closes it", async () => {
    const s = exportFlowHarness({}, { allow: vi.fn(async () => ({ ok: false as const, status: 0, code: "network", transient: true })) })
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(await s.flow.allow(EXP)).toBe("failed")
    expect(s.flow.waiting()).toEqual({ exportId: EXP, clientName: "Example Desktop" })
    expect(s.posted).toEqual([])
    vi.mocked(s.server.allow).mockResolvedValueOnce({ ok: false, status: 409, code: "export_not_waiting", transient: false })
    expect(await s.flow.allow(EXP)).toBe("gone")
    expect(s.flow.waiting()).toBeNull()
    expect(s.flow.held()).toBeNull()
    expect(s.posted).toEqual([])
  })

  it("takes nothing the page says of it before the person's Allow", async () => {
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    s.page({ exportId: EXP, state: "rendering" })
    s.page({ exportId: EXP, state: "done", assetId: ASSET })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(s.reports).toEqual([])
    expect(s.flow.waiting()).toEqual({ exportId: EXP, clientName: "Example Desktop" })
  })

  it("Not now reports it declined by the person and tells the page nothing", async () => {
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    s.flow.decline(EXP)
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "declined", by: "person" }]))
    expect(s.posted).toEqual([])
    expect(s.flow.held()).toBeNull()
  })

  it("an allowed export the page never starts is cancelled there and reported failed (export_not_started)", async () => {
    vi.useFakeTimers()
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(await s.flow.allow(EXP)).toBe("taken")
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
    // The end goes out at once (a 0 ms timer, which fake timers run a millisecond on).
    await vi.advanceTimersByTimeAsync(1)
    expect(s.reports).toEqual([{ seq: 1, state: "failed", reason: "export_not_started" }])
    expect(s.flow.held()).toBeNull()
  })

  it("the page's refusal of an allowed export is reported failed with its reason", async () => {
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    await s.flow.allow(EXP)
    s.page({ exportId: EXP, state: "failed", reason: "revision_changed" })
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "failed", reason: "revision_changed" }]))
    expect(s.flow.held()).toBeNull()
  })
})

describe("what the page says", () => {
  async function going() {
    const s = exportFlowHarness()
    const started = s.flow.start({ ...START, awaitingPerson: false }, 8_000)
    s.page({ exportId: EXP, state: "rendering" })
    expect(await started).toMatchObject({ ok: true, value: { state: "rendering" } })
    await vi.waitFor(() => expect(s.reports).toHaveLength(1))
    return s
  }

  it("is ignored from another window, another origin, for another export, or malformed", async () => {
    const s = await going()
    const done = { exportId: EXP, state: "done", assetId: ASSET }
    s.page(done, { source: { name: "other" } })
    s.page(done, { origin: "https://evil.example" })
    s.page({ ...done, exportId: EXP2 })
    s.page({ exportId: EXP, state: "done" })
    s.page({ exportId: EXP, state: "uploading", progress: 2 })
    s.page({ exportId: EXP, state: "uploading", assetId: "not-a-uuid" })
    s.page({ exportId: EXP, state: "finished" })
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(s.reports).toHaveLength(1)
    expect(s.flow.held()).toBe(EXP)
    s.page(done, { source: PARENT, origin: ORIGIN })
    await vi.waitFor(() => expect(s.reports.at(-1)).toMatchObject({ state: "done", assetId: ASSET }))
    expect(s.flow.held()).toBeNull()
  })

  it("a reason outside the closed list is reported render_failed", async () => {
    const s = await going()
    s.page({ exportId: EXP, state: "failed", reason: "disk_on_fire" })
    await vi.waitFor(() => expect(s.reports.at(-1)).toEqual({ seq: 2, state: "failed", reason: "render_failed" }))
  })
})

describe("the session's end and the run port", () => {
  it("cancels a going export on the page and reports nothing more", async () => {
    const s = exportFlowHarness()
    const started = s.flow.start({ ...START, awaitingPerson: false }, 8_000)
    s.page({ exportId: EXP, state: "rendering" })
    await started
    await vi.waitFor(() => expect(s.reports).toHaveLength(1))
    s.flow.stop()
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
    s.page({ exportId: EXP, state: "cancelled", by: "agent" })
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(s.reports).toHaveLength(1)
    expect(s.flow.held()).toBeNull()
  })

  it("forgets one waiting for the person without telling the page", async () => {
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    s.flow.stop()
    expect(s.posted).toEqual([])
    expect(s.flow.waiting()).toBeNull()
  })

  it("tells the run port which export is held, until it is let go or detached", async () => {
    const s = exportFlowHarness()
    expect(s.runs.exportHeld()).toBeNull()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(s.runs.exportHeld()).toBe(EXP)
    s.flow.decline(EXP)
    expect(s.runs.exportHeld()).toBeNull()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    s.detach()
    expect(s.runs.exportHeld()).toBeNull()
    expect(s.win.listening()).toBe(0)
  })
})

describe("INIT pageAbilities", () => {
  it("keeps short words only, each once, at most 16, through the real INIT read", () => {
    expect(readAgentFields({ pageAbilities: ["agent-export", "agent-export", "BAD WORD", 7, "x".repeat(60)] }).pageAbilities).toEqual(["agent-export"])
    expect(readAgentFields({ pageAbilities: Array.from({ length: 20 }, (_, i) => `a${i}`) }).pageAbilities).toHaveLength(16)
    expect(readAgentFields({ pageAbilities: "agent-export" }).pageAbilities).toBeUndefined()
    const init = readInitPayload({ version: 1, capabilities: ["agent-export"], videos: [], pageAbilities: ["agent-export"] })
    expect(init?.pageAbilities).toEqual(["agent-export"])
  })
})
