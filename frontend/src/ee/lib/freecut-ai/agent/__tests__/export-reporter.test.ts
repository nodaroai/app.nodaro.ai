import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ApiResult } from "../agent-api"
import { createExportReporter, EXPORT_STALE_ROUNDS_MAX, readPageState, type ExportReport } from "../export-reporter"

/**
 * An export's reports: at most one a second, the end at once, tried again
 * when the network or the server did not take one, and never again once the
 * server says the export is over or unknown. A `done` the server cannot match
 * to the person's video is reported failed (`upload_failed`).
 */
const ASSET = "11111111-2222-4333-8444-555555555555"

function setup(answers: Array<ApiResult<null>> = []) {
  const sent: ExportReport[] = []
  const post = vi.fn(async (body: ExportReport): Promise<ApiResult<null>> => {
    sent.push(body)
    return answers.shift() ?? { ok: true, value: null }
  })
  const reporter = createExportReporter({
    post,
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  })
  return { reporter, sent, post }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("the export reporter", () => {
  it("posts at most once a second, the newest state each time, with a newer seq", async () => {
    const s = setup()
    s.reporter.update({ state: "rendering", progress: 0 })
    await vi.advanceTimersByTimeAsync(1)
    for (const progress of [0.1, 0.2, 0.3]) s.reporter.update({ state: "rendering", progress })
    await vi.advanceTimersByTimeAsync(500)
    expect(s.sent).toEqual([{ seq: 1, state: "rendering", progress: 0 }])
    await vi.advanceTimersByTimeAsync(600)
    expect(s.sent).toEqual([
      { seq: 1, state: "rendering", progress: 0 },
      { seq: 2, state: "rendering", progress: 0.3 },
    ])
  })

  it("posts the end as soon as the one in flight is answered, not a second later", async () => {
    const s = setup()
    s.reporter.update({ state: "uploading", progress: 0.5 })
    await vi.advanceTimersByTimeAsync(1)
    s.reporter.update({ state: "done", assetId: ASSET, version: 2 })
    await vi.advanceTimersByTimeAsync(2)
    expect(s.sent.at(-1)).toEqual({ seq: 2, state: "done", assetId: ASSET, version: 2 })
    // Nothing after the end.
    s.reporter.update({ state: "rendering" })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(s.sent).toHaveLength(2)
  })

  it("stops for good once the server says the export ended (409)", async () => {
    const s = setup([{ ok: false, status: 409, code: "export_ended", transient: false }])
    s.reporter.update({ state: "rendering", progress: 0.1 })
    await vi.advanceTimersByTimeAsync(1)
    s.reporter.update({ state: "rendering", progress: 0.9 })
    s.reporter.update({ state: "done", assetId: ASSET })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.sent).toHaveLength(1)
  })

  it("tries a report the network did not take again, waiting longer each time", async () => {
    const network = { ok: false as const, status: 0, code: "network", transient: true }
    const s = setup([network, network])
    s.reporter.update({ state: "failed", reason: "storage_full" })
    await vi.advanceTimersByTimeAsync(1)
    expect(s.sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(s.sent).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(s.sent).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(s.sent).toHaveLength(3)
    expect(s.sent.map((r) => r.seq)).toEqual([1, 2, 3])
  })

  it("reports a done the server could not match to the person's video as failed (upload_failed)", async () => {
    const s = setup([{ ok: false, status: 422, code: "export_asset_not_found", transient: false }])
    s.reporter.update({ state: "done", assetId: ASSET, version: 1 })
    await vi.advanceTimersByTimeAsync(2)
    expect(s.sent).toEqual([
      { seq: 1, state: "done", assetId: ASSET, version: 1 },
      { seq: 2, state: "failed", reason: "upload_failed" },
    ])
  })

  it("posts nothing once dropped", async () => {
    const s = setup()
    s.reporter.update({ state: "rendering" })
    s.reporter.drop()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(s.post).not.toHaveBeenCalled()
  })
})

describe("the page's states", () => {
  it("keeps a well formed state, and drops one with anything out of its kind", () => {
    const exportId = "exp_0f8fad5b-d9cb-469f-a165-70867728950e"
    expect(readPageState({ exportId, state: "done", assetId: ASSET.toUpperCase(), version: 1, seconds: 3, width: 1280, height: 720 })).toEqual({
      exportId,
      state: "done",
      assetId: ASSET,
      version: 1,
      seconds: 3,
      width: 1280,
      height: 720,
    })
    for (const bad of [
      { exportId: "exp_1", state: "rendering" },
      { exportId, state: "paused" },
      { exportId, state: "rendering", progress: 1.5 },
      { exportId, state: "done" },
      { exportId, state: "failed", reason: "Not A Word" },
      { exportId, state: "cancelled", by: "someone" },
      { exportId, state: "uploading", width: 0 },
      { exportId, state: "done", assetId: ASSET, version: 1.5 },
    ]) {
      expect(readPageState(bad)).toBeNull()
    }
  })
})

/**
 * The server's own rule for a report (the export store's report step): a new
 * export is kept at seq 0; a report is kept only above the seq kept, and one
 * that is not is answered 409 `export_report_stale` with that seq.
 */
function serverRule(kept = 0) {
  const state = { kept, last: null as ExportReport | null }
  const post = vi.fn(async (body: ExportReport): Promise<ApiResult<null>> => {
    if (body.seq <= state.kept) return { ok: false, status: 409, code: "export_report_stale", transient: false, details: { seq: state.kept } }
    state.kept = body.seq
    state.last = body
    return { ok: true, value: null }
  })
  return { state, post }
}

describe("the export reporter against the server's rule", () => {
  const reporterOn = (post: (body: ExportReport) => Promise<ApiResult<null>>) =>
    createExportReporter({ post, now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) })

  it("has its first report kept at once: a Not now on the first export lands", async () => {
    const server = serverRule()
    const reporter = reporterOn(server.post)
    reporter.update({ state: "declined", by: "person" })
    await vi.advanceTimersByTimeAsync(0)
    await reporter.idle()
    expect(server.post).toHaveBeenCalledTimes(1)
    expect(server.state.last).toEqual({ seq: 1, state: "declined", by: "person" })
  })

  it("sends an end the server answered as stale again above the seq it kept (a reloaded panel counting from 1)", async () => {
    const server = serverRule(7)
    const reporter = reporterOn(server.post)
    reporter.update({ state: "done", assetId: ASSET })
    for (let i = 0; i < 3; i += 1) {
      await vi.advanceTimersByTimeAsync(10)
      await reporter.idle()
    }
    expect(server.post.mock.calls.map((c) => c[0].seq)).toEqual([1, 8])
    expect(server.state.last).toEqual({ seq: 8, state: "done", assetId: ASSET })
  })
})

describe("the export reporter when the server never takes its seq", () => {
  it("gives up after a few stale answers, with a definite end the flow acts on", async () => {
    const onOver = vi.fn()
    const post = vi.fn(async (): Promise<ApiResult<null>> => ({ ok: false, status: 409, code: "export_report_stale", transient: false, details: { seq: 0 } }))
    const reporter = createExportReporter({ post, now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>), onOver })
    reporter.update({ state: "done", assetId: ASSET })
    for (let i = 0; i < 10; i += 1) {
      await vi.advanceTimersByTimeAsync(10)
      await reporter.idle()
    }
    expect(post).toHaveBeenCalledTimes(EXPORT_STALE_ROUNDS_MAX + 1)
    expect(onOver).toHaveBeenCalledWith("export_report_stale")
  })
})

