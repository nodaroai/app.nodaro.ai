// The upload buffer budget (lib/upload-buffer-budget.ts): the default derived
// from the machine, the UPLOAD_BUFFER_BUDGET_MB setting, and a hold's own
// arithmetic. The routes' use of it, over real sockets, is in
// routes/__tests__/upload-buffer-budget-*.test.ts.
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { config, envSchema } from "../config.js"
import { faststartBudgetMs } from "../../utils/faststart.js"
import { STORAGE_MAX_ATTEMPTS, STORAGE_RETRY_BACKOFF_MAX_MS, storageTransferTimeoutMs } from "../storage-timeouts.js"
import {
  MAX_VIDEO_UPLOAD_COUNTED_BYTES,
  UPLOAD_BUDGET_CEILING_BYTES,
  UPLOAD_BUDGET_FLOOR_BYTES,
  openUploadBufferHold,
  uploadCallerShareBytes,
  withUploadHold,
  sweepUploadBufferHolds,
  uploadHoldSweepBoundMs,
  UPLOAD_STALL_MS,
  stopUploadBufferSweepForTests,
  uploadBufferSnapshot,
  uploadBufferOpenHolds,
  UPLOAD_HOLD_SWEEP_EVERY_MS,
  setUploadStallForTests,
  reserveRemuxCopy,
  UPLOAD_COPY_ALLOWANCE_BYTES,
  UPLOAD_BUDGET_FLOOR_BYTES as FLOOR,
  setUploadBufferBudgetForTests,
  uploadBufferBudgetFor,
  uploadBufferBytesInUse,
  describeUploadBufferBudget,
  uploadBufferBudgetWarning,
} from "../upload-buffer-budget.js"
import { TOKEN_UPLOAD_MAX_BYTES } from "../../utils/file-validation.js"
import { EventEmitter } from "node:events"
import type { FastifyReply, FastifyRequest } from "fastify"

const MIB = 1024 * 1024
const GIB = 1024 * MIB

describe("the derived default", () => {
  it("is an eighth of the memory, clamped", () => {
    expect(uploadBufferBudgetFor(undefined, { bytes: 32 * GIB, source: "cgroup-v2" }).bytes).toBe(4096 * MIB)
    expect(uploadBufferBudgetFor(undefined, { bytes: 4 * GIB, source: "host" }).bytes).toBe(UPLOAD_BUDGET_FLOOR_BYTES)
    expect(uploadBufferBudgetFor(undefined, { bytes: 1 * GIB, source: "host" }).bytes).toBe(UPLOAD_BUDGET_FLOOR_BYTES)
    expect(uploadBufferBudgetFor(undefined, { bytes: 256 * GIB, source: "host" }).bytes).toBe(UPLOAD_BUDGET_CEILING_BYTES)
  })

  it("admits one maximum-size video with its remux copy, with room beside it, even on the smallest box", () => {
    expect(TOKEN_UPLOAD_MAX_BYTES).toBe(500 * MIB)
    expect(UPLOAD_BUDGET_FLOOR_BYTES - MAX_VIDEO_UPLOAD_COUNTED_BYTES).toBeGreaterThanOrEqual(400 * MIB)
  })

  it("one caller's share: a maximum-size video with its copy, or a quarter, never more than half", () => {
    // The smallest default: half wins; a 500 MB body (and a widget's 10 x 50 MB) still fits.
    expect(uploadCallerShareBytes(UPLOAD_BUDGET_FLOOR_BYTES)).toBe(768 * MIB)
    expect(uploadCallerShareBytes(UPLOAD_BUDGET_FLOOR_BYTES)).toBeGreaterThan(TOKEN_UPLOAD_MAX_BYTES)
    // A 32 GB box: the video with its copy.
    expect(uploadCallerShareBytes(4096 * MIB)).toBe(MAX_VIDEO_UPLOAD_COUNTED_BYTES)
    // The ceiling: a quarter.
    expect(uploadCallerShareBytes(UPLOAD_BUDGET_CEILING_BYTES)).toBe(2048 * MIB)
    for (const budget of [64 * MIB, UPLOAD_BUDGET_FLOOR_BYTES, 4096 * MIB, UPLOAD_BUDGET_CEILING_BYTES]) {
      expect(2 * uploadCallerShareBytes(budget)).toBeLessThanOrEqual(budget)
    }
  })

  it("a configured value wins; 0 is off", () => {
    expect(uploadBufferBudgetFor(2048, { bytes: 32 * GIB, source: "host" })).toMatchObject({ bytes: 2048 * MIB, source: "configured" })
    expect(uploadBufferBudgetFor(0, { bytes: 32 * GIB, source: "host" })).toMatchObject({ bytes: 0, source: "off" })
  })

  it("warns at boot when the budget is more than a quarter of the memory detected", () => {
    // The floor on a 4 GB machine (1536 of 4096 MiB): warned.
    expect(uploadBufferBudgetWarning(uploadBufferBudgetFor(undefined, { bytes: 4 * GIB, source: "host" }))).toMatch(
      /large videos need more memory; set UPLOAD_BUFFER_BUDGET_MB/,
    )
    // An eighth of 32 GB: not warned; a configured 12 GB on it: warned; off: not warned.
    expect(uploadBufferBudgetWarning(uploadBufferBudgetFor(undefined, { bytes: 32 * GIB, source: "host" }))).toBeUndefined()
    expect(uploadBufferBudgetWarning(uploadBufferBudgetFor(12 * 1024, { bytes: 32 * GIB, source: "host" }))).toMatch(/12288 MiB/)
    expect(uploadBufferBudgetWarning(uploadBufferBudgetFor(0, { bytes: GIB, source: "host" }))).toBeUndefined()
  })

  it("names its source in the boot line", () => {
    expect(describeUploadBufferBudget(uploadBufferBudgetFor(undefined, { bytes: 32 * GIB, source: "cgroup-v2" }))).toBe(
      "upload buffer budget 4096 MiB = an eighth of 32768 MiB (cgroup-v2 memory), clamped to 1536–8192 MiB, 1050 MiB per caller",
    )
    expect(describeUploadBufferBudget(uploadBufferBudgetFor(0, { bytes: GIB, source: "host" }))).toMatch(/off/)
  })
})

describe("UPLOAD_BUFFER_BUDGET_MB parsing", () => {
  const parse = (value: unknown) => envSchema.shape.UPLOAD_BUFFER_BUDGET_MB.safeParse(value)
  it("unset or blank derives; 0 is off; 64..1048576 is taken", () => {
    expect(parse(undefined)).toMatchObject({ success: true, data: undefined })
    expect(parse("  ")).toMatchObject({ success: true, data: undefined })
    expect(parse("0")).toMatchObject({ success: true, data: 0 })
    expect(parse("2048")).toMatchObject({ success: true, data: 2048 })
  })
  it.each(["10", "63", "1048577", "1.5", "lots"])("refuses %s", (value) => {
    expect(parse(value).success).toBe(false)
  })
})

/** A request/response pair just real enough for a hold: headers, a socket, and a response that closes. */
function pair(contentLength?: number) {
  const res = Object.assign(new EventEmitter(), { destroyed: false, closed: false })
  const socket = { destroyed: false, destroy() { this.destroyed = true } }
  const raw = Object.assign(new EventEmitter(), { destroyed: false, complete: false, socket })
  const req = { headers: contentLength === undefined ? {} : { "content-length": String(contentLength) }, raw } as unknown as FastifyRequest
  const reply = { raw: res } as unknown as FastifyReply
  return { req, reply, socket, close: () => res.emit("close") }
}

function open(caller: string, p = pair()) {
  const opened = openUploadBufferHold("t", caller, p.req, p.reply)
  if (!opened.ok) throw new Error(`refused: ${opened.refusal.code}`)
  return { ...p, hold: opened.hold }
}

// 10 MiB budget: one caller's share is 5 MiB.
describe("a hold", () => {
  beforeEach(() => setUploadBufferBudgetForTests(10 * MIB))
  afterEach(() => {
    setUploadBufferBudgetForTests(undefined)
    setUploadStallForTests(undefined)
    expect(uploadBufferBytesInUse()).toBe(0)
  })

  it("reserves nothing when it opens, grows as bytes arrive, and is given back once when the response closes", () => {
    const a = open("u1")
    expect(uploadBufferBytesInUse()).toBe(0)
    expect(a.hold.ensure(512 * 1024)).toBeNull()
    expect(uploadBufferBytesInUse()).toBe(512 * 1024)
    expect(a.hold.ensure(3 * MIB)).toBeNull()
    expect(uploadBufferBytesInUse()).toBe(3 * MIB)
    expect(uploadBufferBytesInUse("u1")).toBe(3 * MIB)
    a.close()
    a.close()
    a.hold.release()
    expect(uploadBufferBytesInUse()).toBe(0)
    expect(uploadBufferBytesInUse("u1")).toBe(0)
  })

  it("while the route still works with the bytes, a closed connection does not give them back; the end of the work does", async () => {
    const a = open("u1")
    let finishWork!: () => void
    const working = withUploadHold(a.hold, a.reply, () => new Promise<void>((r) => { finishWork = r }))
    expect(a.hold.ensure(2 * MIB)).toBeNull()
    a.close()
    expect(uploadBufferBytesInUse()).toBe(2 * MIB)
    // Still counted while the route holds the bytes, and its copy too.
    expect(a.hold.add(MIB)).toBeNull()
    expect(uploadBufferBytesInUse()).toBe(3 * MIB)
    finishWork()
    await working
    expect(uploadBufferBytesInUse()).toBe(0)
  })

  it("the remux copy counts against the whole budget only: past the caller's share it is still taken; only a full budget refuses it", () => {
    const a = open("u1")
    expect(a.hold.ensure(4 * MIB)).toBeNull()
    const copy = reserveRemuxCopy(a.hold)
    // 4 MiB body + up to 4.4 MiB copy: over the 5 MiB share, within the 10 MiB budget.
    const taken = copy(4.4 * MIB)
    expect(taken).not.toBeNull()
    expect(uploadBufferBytesInUse()).toBe(8.4 * MIB)
    expect(uploadBufferBytesInUse("u1")).toBe(4 * MIB)
    // The budget itself has no room for another such copy.
    expect(copy(2 * MIB)).toBeNull()
    // Settled to the copy's real size: the rest of the room is given back.
    taken!.settle(4 * MIB)
    expect(uploadBufferBytesInUse()).toBe(8 * MIB)
    a.close()
    expect(uploadBufferBytesInUse()).toBe(0)
    expect(copy(MIB)).toBeNull()
  })

  it("a copy reservation given back (no copy after all) returns all its room", () => {
    const a = open("u1")
    a.hold.ensure(MIB)
    const taken = reserveRemuxCopy(a.hold)(3 * MIB)
    expect(uploadBufferBytesInUse()).toBe(4 * MIB)
    taken!.release()
    taken!.release()
    expect(uploadBufferBytesInUse()).toBe(MIB)
    a.close()
  })

  it("a caller's copies are bounded by one maximum-size upload's copy, on top of its share", () => {
    expect(UPLOAD_COPY_ALLOWANCE_BYTES).toBe(Math.ceil(TOKEN_UPLOAD_MAX_BYTES * 1.1))
    setUploadBufferBudgetForTests(8 * GIB)
    const a = open("u1")
    const a2 = open("u1")
    const b = open("u2")
    expect(reserveRemuxCopy(a.hold)(UPLOAD_COPY_ALLOWANCE_BYTES)).not.toBeNull()
    // The same caller's second copy is over its allowance: skipped, though the budget has room.
    expect(reserveRemuxCopy(a2.hold)(MIB)).toBeNull()
    // Another caller has its own allowance.
    expect(reserveRemuxCopy(b.hold)(UPLOAD_COPY_ALLOWANCE_BYTES)).not.toBeNull()
    a.close()
    // Given back with the hold: the caller's next copy fits again.
    expect(reserveRemuxCopy(a2.hold)(MIB)).not.toBeNull()
    a2.close()
    b.close()
  })

  it("on the smallest default budget, the worst one caller can hold (its share and one copy) still leaves another caller room to proceed", () => {
    setUploadBufferBudgetForTests(FLOOR)
    const a = open("u1")
    expect(a.hold.ensure(uploadCallerShareBytes(FLOOR))).toBeNull()
    expect(reserveRemuxCopy(a.hold)(UPLOAD_COPY_ALLOWANCE_BYTES)).not.toBeNull()
    // 768 + 550 = 1318 of 1536 MiB: 218 MiB left for everyone else.
    expect(uploadBufferBytesInUse()).toBe(1318 * MIB)
    const b = open("u2")
    expect(b.hold.ensure(200 * MIB)).toBeNull()
    a.close()
    b.close()
  })

  it("on the smallest default budget one maximum-size video and its copy fit, with room left", () => {
    setUploadBufferBudgetForTests(FLOOR)
    const a = open("u1")
    expect(a.hold.ensure(TOKEN_UPLOAD_MAX_BYTES)).toBeNull()
    expect(reserveRemuxCopy(a.hold)(Math.ceil(TOKEN_UPLOAD_MAX_BYTES * 1.1))).not.toBeNull()
    expect(FLOOR - uploadBufferBytesInUse()).toBeGreaterThanOrEqual(480 * MIB)
    a.close()
  })

  it("a handler whose hold was already given back does no work and writes no answer", async () => {
    const a = open("u1")
    a.hold.ensure(MIB)
    a.close()
    let hijacked = false
    let destroyed = false
    const reply = { hijack: () => { hijacked = true }, raw: { socket: { destroy: () => { destroyed = true } } } } as unknown as FastifyReply
    let ran = false
    await withUploadHold(a.hold, reply, async () => { ran = true })
    expect(ran).toBe(false)
    expect(hijacked).toBe(true)
    expect(destroyed).toBe(true)
    expect(uploadBufferBytesInUse()).toBe(0)
  })

  it("a hold given back grants nothing more", () => {
    const a = open("u1")
    a.hold.ensure(MIB)
    a.hold.release()
    expect(a.hold.add(MIB)).toMatchObject({ status: 503 })
    expect(a.hold.ensure(2 * MIB)).toMatchObject({ status: 503 })
    expect(uploadBufferBytesInUse()).toBe(0)
  })

  it("one caller past its share is refused 429; another caller goes on; past the whole budget 503; one hold past the share alone 413", () => {
    const a = open("u1")
    expect(a.hold.ensure(4 * MIB)).toBeNull()
    const a2 = open("u1")
    expect(a2.hold.ensure(2 * MIB)).toMatchObject({ status: 429, code: "too_many_uploads_in_progress", retryAfterSec: 10 })
    const b = open("u2")
    expect(b.hold.ensure(4 * MIB)).toBeNull()
    const c = open("u3")
    expect(c.hold.ensure(3 * MIB)).toMatchObject({ status: 503, code: "uploads_busy", retryAfterSec: 10 })
    expect(c.hold.ensure(6 * MIB)).toMatchObject({ status: 413, code: "upload_exceeds_server_budget" })
    expect(c.hold.ensure(6 * MIB)?.retryAfterSec).toBeUndefined()
    a.close()
    expect(a2.hold.ensure(2 * MIB)).toBeNull()
    for (const h of [a2, b, c]) h.close()
  })

  it("a declared length refuses early: past one upload's share 413, past the caller's share 429, past the room left 503", () => {
    expect(openUploadBufferHold("t", "u1", pair(6 * MIB).req, pair().reply)).toMatchObject({ ok: false, refusal: { status: 413 } })
    const a = open("u1")
    a.hold.ensure(4 * MIB)
    expect(openUploadBufferHold("t", "u1", pair(2 * MIB).req, pair().reply)).toMatchObject({ ok: false, refusal: { status: 429 } })
    const b = open("u2")
    b.hold.ensure(4 * MIB)
    expect(openUploadBufferHold("t", "u3", pair(3 * MIB).req, pair().reply)).toMatchObject({ ok: false, refusal: { status: 503 } })
    a.close()
    b.close()
  })

  it("counts nothing and refuses nothing when the budget is off", () => {
    setUploadBufferBudgetForTests(0)
    const a = open("u1", pair(100 * GIB))
    expect(a.hold.ensure(50 * GIB)).toBeNull()
    expect(uploadBufferBytesInUse()).toBe(0)
    a.close()
  })

  it("with the stall bound on, a body that sends nothing for it is cut", async () => {
    setUploadStallForTests(50)
    const a = open("u1")
    a.hold.ensure(MIB)
    await new Promise((r) => setTimeout(r, 30))
    a.hold.ensure(2 * MIB)
    await new Promise((r) => setTimeout(r, 30))
    expect(a.socket.destroyed).toBe(false)
    await new Promise((r) => setTimeout(r, 60))
    expect(a.socket.destroyed).toBe(true)
    a.close()
  })
})

describe("the sweep of holds never given back", () => {
  beforeEach(() => setUploadBufferBudgetForTests(10 * MIB))
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    setUploadBufferBudgetForTests(undefined)
    expect(uploadBufferBytesInUse()).toBe(0)
  })

  /** The longest a hold of the largest upload can last, from the constants each part is bounded by. */
  const worstCase = (arrivalMs: number) =>
    arrivalMs +
    faststartBudgetMs(TOKEN_UPLOAD_MAX_BYTES) +
    STORAGE_MAX_ATTEMPTS * storageTransferTimeoutMs(Math.ceil(TOKEN_UPLOAD_MAX_BYTES * 1.1)) +
    (STORAGE_MAX_ATTEMPTS - 1) * STORAGE_RETRY_BACKOFF_MAX_MS

  it("the storage client's retry cap is the client's own", async () => {
    // The backend does not depend on the client's retry package directly; this holds our copy of its cap to it.
    const retry = await import("@smithy/util-retry")
    expect(STORAGE_RETRY_BACKOFF_MAX_MS).toBe(retry.MAXIMUM_RETRY_DELAY)
  })

  it("its bound outlasts the longest legitimate hold of the largest upload, by half again, never under 30 minutes", () => {
    for (const timeoutMs of [330_000, 10_000, 3_600_000, 0]) {
      const arrival = timeoutMs > 0 ? timeoutMs : UPLOAD_STALL_MS
      const bound = uploadHoldSweepBoundMs(timeoutMs)
      expect(bound).toBeGreaterThan(worstCase(arrival))
      expect(bound).toBeGreaterThanOrEqual(worstCase(arrival) * 1.5)
      expect(bound).toBeGreaterThanOrEqual(30 * 60_000)
      expect(bound).toBe(Math.max(30 * 60_000, Math.ceil(worstCase(arrival) * 1.5)))
    }
    // At the default timeout: about 1,150 s of legitimate work, so the bound is past 28 minutes, and the floor's 30 wins.
    expect(worstCase(330_000)).toBeGreaterThan(1_100_000)
    expect(uploadHoldSweepBoundMs(330_000)).toBe(Math.max(30 * 60_000, Math.ceil(worstCase(330_000) * 1.5)))
  })

  it("with the request timeout on: reclaims a hold past its bound from its opening, telling a forgotten hold from a working one", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const bound = uploadHoldSweepBoundMs(330_000)
    const a = open("u1")
    a.hold.ensure(2 * MIB)
    const t0 = Date.now()
    expect(sweepUploadBufferHolds(t0 + bound - 60_000, 330_000)).toBe(0)
    expect(uploadBufferSnapshot(t0 + 60_000)).toMatchObject({ inUseBytes: 2 * MIB, openHolds: 1 })
    expect(uploadBufferSnapshot(t0 + 60_000).oldestHoldAgeMs).toBeGreaterThanOrEqual(60_000)
    expect(sweepUploadBufferHolds(t0 + bound + 60_000, 330_000)).toBe(1)
    expect(uploadBufferBytesInUse()).toBe(0)
    expect(errors).toHaveBeenLastCalledWith(expect.stringMatching(/reclaimed a hold that was never given back \(no handler owned it\): lane=t ageMs=\d+/))
    // One whose handler is still working is named as such.
    const b = open("u1")
    b.hold.ensure(MIB)
    b.hold.begin()
    expect(sweepUploadBufferHolds(Date.now() + bound + 60_000, 330_000)).toBe(1)
    expect(errors).toHaveBeenLastCalledWith(expect.stringMatching(/reclaimed a hold whose handler was still working: lane=t/))
    a.close()
    b.close()
  })

  it("with the request timeout off: counts its bound from the last byte", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    vi.useFakeTimers()
    const bound = uploadHoldSweepBoundMs(0)
    const a = open("u1")
    a.hold.ensure(MIB)
    vi.advanceTimersByTime(bound - 60_000)
    a.hold.ensure(2 * MIB)
    expect(sweepUploadBufferHolds(Date.now() + bound - 60_000, 0)).toBe(0)
    expect(sweepUploadBufferHolds(Date.now() + bound + 60_000, 0)).toBe(1)
    a.close()
  })

  it("runs on its own every minute", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    stopUploadBufferSweepForTests()
    vi.useFakeTimers()
    const before = uploadBufferOpenHolds()
    const a = open("u1")
    a.hold.ensure(MIB)
    // The sweep reads the configured request timeout (unset in tests: its default).
    const bound = uploadHoldSweepBoundMs(config.HTTP_REQUEST_TIMEOUT_MS)
    vi.advanceTimersByTime(bound - 60_000)
    expect(uploadBufferOpenHolds()).toBe(before + 1)
    vi.advanceTimersByTime(2 * UPLOAD_HOLD_SWEEP_EVERY_MS + 60_000)
    expect(uploadBufferOpenHolds()).toBe(before)
    stopUploadBufferSweepForTests()
    a.close()
  })
})
