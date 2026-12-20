import { afterEach, describe, expect, it, vi } from "vitest"
import type { ApiResult } from "../agent-api"
import { NODARO_AGENT_EXPORT_CANCEL, NODARO_AGENT_EXPORT_NONE, NODARO_AGENT_EXPORT_QUERY } from "../agent-protocol"
import { EXPORT_RESUME_WAIT_MS } from "../export-flow"
import { ASSET, EXP, EXP2, exportFlowHarness, ORIGIN, PARENT, runPortWith } from "./export-harness"

/**
 * An export's life beyond its start: the person's time to answer runs out, the
 * person's own run takes the panel as they press Allow, exports are turned off,
 * the server ends the export, and a reloaded panel takes over the export the
 * page still runs.
 */
const START = { exportId: EXP, expectRevision: 4, size: "project" as const, quality: "high" as const }

afterEach(() => vi.useRealTimers())

describe("an export waiting for the person", () => {
  it("closes its question when the person's time is up, and reports nothing (the server ended it expired)", async () => {
    vi.useFakeTimers()
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true, waitMs: 600_000 }, 8_000)
    await vi.advanceTimersByTimeAsync(599_999)
    expect(s.flow.waiting()).not.toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(s.flow.waiting()).toBeNull()
    expect(s.flow.held()).toBeNull()
    expect(s.reports).toEqual([])
    expect(s.posted).toEqual([])
  })

  it("is declined for the person's own run when it took the panel as they press Allow, without asking the server", async () => {
    let busy = false
    const s = exportFlowHarness({ runs: runPortWith(() => null, () => busy).port })
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    busy = true
    expect(await s.flow.allow(EXP)).toBe("gone")
    expect(s.server.allow).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "declined", by: "person", reason: "person_busy" }]))
    expect(s.posted).toEqual([])
  })

  it("is declined for the person's own run when it took the panel while the Allow was sent, and the page hears nothing", async () => {
    let busy = false
    const s = exportFlowHarness(
      { runs: runPortWith(() => null, () => busy).port },
      {
        allow: vi.fn(async (): Promise<ApiResult<{ readonly state: string }>> => {
          busy = true
          return { ok: true, value: { state: "starting" } }
        }),
      },
    )
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(await s.flow.allow(EXP)).toBe("gone")
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "declined", by: "person", reason: "person_busy" }]))
    expect(s.posted).toEqual([])
  })
})

describe("an export going", () => {
  async function going() {
    const s = exportFlowHarness()
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(await s.flow.allow(EXP)).toBe("taken")
    s.page({ exportId: EXP, state: "rendering", progress: 0.2 })
    await vi.waitFor(() => expect(s.reports).toHaveLength(1))
    return s
  }

  it("is cancelled on the page when exports are turned off, and nothing more is reported", async () => {
    const s = await going()
    s.flow.switchedOff()
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
    expect(s.flow.held()).toBeNull()
    s.page({ exportId: EXP, state: "uploading", progress: 0.5 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(s.reports).toHaveLength(1)
  })

  it("is cancelled on the page once the server says it ended there", async () => {
    const s = exportFlowHarness(
      {},
      {
        report: vi.fn(async (): Promise<ApiResult<null>> => ({ ok: false, status: 409, code: "export_ended", transient: false, details: { state: "interrupted" } })),
      },
    )
    await s.flow.start({ ...START, awaitingPerson: true }, 8_000)
    expect(await s.flow.allow(EXP)).toBe("taken")
    s.page({ exportId: EXP, state: "rendering", progress: 0.2 })
    await vi.waitFor(() => expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } }))
    expect(s.flow.held()).toBeNull()
  })
})

describe("a panel that rejoined after a reload", () => {
  it("asks the page, takes over the export it still runs, and goes on reporting it", async () => {
    const s = exportFlowHarness()
    const resumed = s.flow.resume(true)
    expect(s.posted).toEqual([{ type: NODARO_AGENT_EXPORT_QUERY, payload: {} }])
    s.page({ exportId: EXP, state: "uploading", progress: 0.6 })
    expect(await resumed).toBe(EXP)
    expect(s.flow.held()).toBe(EXP)
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "uploading", progress: 0.6 }]))
  })

  it("reports an export that ended while it reloaded, then lets it go; the server is told it held it", async () => {
    const s = exportFlowHarness()
    const resumed = s.flow.resume(true)
    s.page({ exportId: EXP, state: "done", assetId: ASSET, version: 3 })
    expect(await resumed).toBe(EXP)
    expect(s.flow.held()).toBeNull()
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "done", assetId: ASSET, version: 3 }]))
  })

  it("reads a page's state as the export it holds, never as the answer to its question, once it holds one", async () => {
    const s = exportFlowHarness()
    const resumed = s.flow.resume(true)
    const started = s.flow.start({ ...START, exportId: EXP2, awaitingPerson: false }, 2_000)
    s.page({ exportId: EXP2, state: "rendering", progress: 0.1 })
    expect(await started).toEqual({ ok: true, value: { exportId: EXP2, state: "rendering" } })
    expect(await resumed).toBe(EXP2)
  })

  it("holds none when the page runs none, says none, or does not answer in time", async () => {
    vi.useFakeTimers()
    const none = exportFlowHarness()
    const said = none.flow.resume(true)
    none.win.send({ data: { type: NODARO_AGENT_EXPORT_NONE, payload: {} }, origin: ORIGIN, source: PARENT })
    expect(await said).toBeNull()
    const silent = exportFlowHarness()
    const waited = silent.flow.resume(true)
    await vi.advanceTimersByTimeAsync(EXPORT_RESUME_WAIT_MS)
    expect(await waited).toBeNull()
    const old = exportFlowHarness()
    expect(await old.flow.resume(false)).toBeNull()
    expect(old.posted).toEqual([])
  })

  it("ignores an answer from another window", async () => {
    vi.useFakeTimers()
    const s = exportFlowHarness()
    const resumed = s.flow.resume(true)
    s.page({ exportId: EXP, state: "uploading" }, { source: { name: "elsewhere" } })
    await vi.advanceTimersByTimeAsync(EXPORT_RESUME_WAIT_MS)
    expect(await resumed).toBeNull()
  })
})
