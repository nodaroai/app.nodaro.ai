/**
 * The fit thread: a job's layers are fitted on a worker thread of their own
 * (the real one, loaded from source), a search waits its turn when the turns
 * are taken while a download holds none, every answer is in by the job's
 * ceiling, and a thread that dies, never answers or cannot start flags the
 * layers and never throws.
 */
// @test-watches backend/src/providers/image/layer-fit-worker.ts backend/src/providers/image/layer-fit.ts
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest"
import sharp from "sharp"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { FIT_THREADS, fitLayersInThread, fitTurnsForTest, type Answer, type FitThread } from "../layer-fit-thread.js"

const W = 320
const H = 240
const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)

let dir = ""
let picturePath = ""
let movedPath = ""
let inPlacePath = ""

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "layer-fit-thread-"))
  const element = await sharp(svg(80, 60, `<ellipse cx="40" cy="32" rx="36" ry="26" fill="#c0182a"/><rect x="24" y="2" width="32" height="10" fill="#8e0f1d"/><circle cx="28" cy="26" r="6" fill="#f6b8bf"/><rect x="16" y="46" width="48" height="6" fill="#1f3a8a"/>`)).png().toBuffer()
  const scene = await sharp(svg(W, H, `<rect width="${W}" height="${H}" fill="#dfe6ee"/><rect y="180" width="${W}" height="60" fill="#9b7a52"/><rect x="230" y="20" width="60" height="90" fill="#6f8fb0"/>`)).png().toBuffer()
  const clear = () => sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  picturePath = join(dir, "picture.png")
  movedPath = join(dir, "moved.png")
  inPlacePath = join(dir, "in-place.png")
  await writeFile(picturePath, await sharp(scene).composite([{ input: element, left: 40, top: 120 }]).png().toBuffer())
  await writeFile(movedPath, await clear().composite([{ input: await sharp(element).resize(136, 102, { fit: "fill" }).png().toBuffer(), left: 150, top: 10 }]).png().toBuffer())
  await writeFile(inPlacePath, await clear().composite([{ input: element, left: 40, top: 120 }]).png().toBuffer())
}, scaledTimeout(30_000))

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

/** Far more than a layer needs: a slow host must not turn "placed" into `budget`. */
const ROOMY = { ceilingMs: scaledTimeout(120_000), layerBudgetMs: scaledTimeout(60_000) }
const TIMEOUT = scaledTimeout(60_000)
/** A thread that starts and never answers. */
const SILENT = "setInterval(() => {}, 1000)"
/** A thread that ends at once. */
const DYING = "process.exit(1)"
/** A thread that reads the picture, then never answers a layer. */
const SILENT_ON_LAYER = `const { parentPort } = require("node:worker_threads"); parentPort.on("message", (m) => { if (m.type === "picture") parentPort.postMessage({ type: "picture", ok: true }) }); setInterval(() => {}, 1000)`
/** A thread that reads the picture, then dies on its first layer. */
const DIES_ON_LAYER = `const { parentPort } = require("node:worker_threads"); parentPort.on("message", (m) => { if (m.type === "picture") parentPort.postMessage({ type: "picture", ok: true }); else process.exit(1) })`

/** Until every turn is back (a real thread's exit is not instant). */
const turnsBack = async (): Promise<void> => {
  await vi.waitFor(() => expect(fitTurnsForTest()).toEqual({ held: 0, waiting: 0 }), { timeout: scaledTimeout(10_000), interval: 20 })
}
afterEach(turnsBack)

/**
 * A thread the test controls: it reads the picture, its layer ask fails at
 * once (as an ask that timed out does), and it has exited only when the test
 * says so.
 */
function stuckThread(): { thread: FitThread; exit: () => void; ended: () => number } {
  let exit: () => void = () => undefined
  let ended = 0
  const gone = new Promise<void>((resolve) => { exit = resolve })
  const thread: FitThread = {
    ask: async (message) => {
      if ((message as { type: string }).type === "picture") return { type: "picture", ok: true } satisfies Answer
      throw new Error("the fit thread did not answer in time")
    },
    end: async () => { ended++ },
    gone,
  }
  return { thread, exit: () => exit(), ended: () => ended }
}
const ERROR = { placed: false, confidence: 0, reason: "error" }

describe("a turn lasts until its compute has really ended", () => {
  it("an ask that does not answer: the caller is answered at once, the turn is kept until the thread has exited, and no other ask is granted before that", async () => {
    const stuck = Array.from({ length: FIT_THREADS }, stuckThread)
    for (const s of stuck) {
      const started = Date.now()
      expect(await fitLayersInThread(async () => picturePath, [async () => movedPath], { ...ROOMY, startThread: () => s.thread })).toEqual([ERROR])
      expect(Date.now() - started).toBeLessThan(2_000)
      expect(s.ended()).toBeGreaterThanOrEqual(1)
    }
    // Every job has its answer, and every turn is still held by a thread that has not exited.
    expect(fitTurnsForTest()).toEqual({ held: FIT_THREADS, waiting: 0 })
    let started = false
    const late = stuckThread()
    const third = fitLayersInThread(async () => picturePath, [async () => inPlacePath], { ...ROOMY, startThread: () => { started = true; return late.thread } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(started).toBe(false)
    expect(fitTurnsForTest()).toEqual({ held: FIT_THREADS, waiting: 1 })
    // One whose ceiling comes while it waits is flagged, and takes no turn.
    expect(await fitLayersInThread(async () => picturePath, [async () => inPlacePath], { ceilingMs: 100 })).toEqual([{ placed: false, confidence: 0, reason: "budget" }])
    // The first thread exits: its turn, and only its turn, goes to the one waiting.
    stuck[0]!.exit()
    await vi.waitFor(() => expect(started).toBe(true))
    await third
    // The third's own thread has not exited either: it holds the turn it was given.
    expect(fitTurnsForTest().held).toBe(FIT_THREADS)
    for (const s of [...stuck, late]) s.exit()
  }, TIMEOUT)

  it("a turn is given back exactly once, however often its thread's exit is reported", async () => {
    const s = stuckThread()
    await fitLayersInThread(async () => picturePath, [async () => movedPath, async () => movedPath], { ...ROOMY, startThread: () => s.thread })
    expect(fitTurnsForTest().held).toBe(1)
    s.exit()
    s.exit()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fitTurnsForTest()).toEqual({ held: 0, waiting: 0 })
    // Every turn can still be taken, and no more than there are.
    const more = Array.from({ length: FIT_THREADS + 1 }, stuckThread)
    await Promise.all(more.slice(0, FIT_THREADS).map((x) => fitLayersInThread(async () => picturePath, [async () => movedPath], { ...ROOMY, startThread: () => x.thread })))
    expect(fitTurnsForTest().held).toBe(FIT_THREADS)
    for (const x of more) x.exit()
  }, TIMEOUT)

  it("a thread that had exited before its ask failed does not keep its turn", async () => {
    const s = stuckThread()
    s.exit()
    expect(await fitLayersInThread(async () => picturePath, [async () => movedPath], { ...ROOMY, startThread: () => s.thread })).toEqual([ERROR])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fitTurnsForTest()).toEqual({ held: 0, waiting: 0 })
  }, TIMEOUT)

  it("a thread that cannot be made gives its turn back at once", async () => {
    expect(await fitLayersInThread(async () => picturePath, [async () => movedPath], { ...ROOMY, startThread: () => { throw new Error("no thread") } })).toEqual([ERROR])
    expect(fitTurnsForTest()).toEqual({ held: 0, waiting: 0 })
  }, TIMEOUT)

  it("real threads: one that never answers, and one that ends by itself, give their turns back when they have exited", async () => {
    await fitLayersInThread(async () => picturePath, [async () => movedPath], { ceilingMs: 300, workerSource: SILENT })
    await fitLayersInThread(async () => picturePath, [async () => movedPath], { ...ROOMY, workerSource: DYING })
    await turnsBack()
  }, TIMEOUT)
})

describe("fitLayersInThread", () => {
  it("fits a job's layers on the real thread: the moved layer is placed on its element, the one in place stays", async () => {
    const done: number[] = []
    const fits = await fitLayersInThread(async () => picturePath, [async () => movedPath, async () => inPlacePath], { ...ROOMY, onLayerDone: (i) => void done.push(i) })
    expect(fits.map((f) => f.placed)).toEqual([true, true])
    // The element's opaque bounds in the picture start at (44, 122).
    expect(Math.abs(fits[0]!.box!.x1 - 44)).toBeLessThanOrEqual(3)
    expect(Math.abs(fits[0]!.box!.y1 - 122)).toBeLessThanOrEqual(3)
    expect(fits[1]!.box).toEqual(fits[1]!.source)
    expect(done).toEqual([0, 1])
  }, TIMEOUT)

  it("no layer: no thread, no picture read", async () => {
    let read = 0
    expect(await fitLayersInThread(async () => { read++; return picturePath }, [])).toEqual([])
    expect(read).toBe(0)
  })

  it("a layer's budget is counted on the thread: one too small for any search answers `budget`", async () => {
    const fits = await fitLayersInThread(async () => picturePath, [async () => movedPath], { ceilingMs: ROOMY.ceilingMs, layerBudgetMs: -1 })
    expect(fits).toEqual([{ placed: false, confidence: 0, reason: "budget" }])
  }, TIMEOUT)

  it("a picture or a layer that cannot be loaded, or that is no picture, is flagged `error`", async () => {
    const gone = async (): Promise<string> => { throw new Error("gone") }
    expect(await fitLayersInThread(gone, [async () => movedPath, async () => movedPath], ROOMY)).toEqual([{ placed: false, confidence: 0, reason: "error" }, { placed: false, confidence: 0, reason: "error" }])
    expect(await fitLayersInThread(async () => join(dir, "missing.png"), [async () => movedPath], ROOMY)).toEqual([{ placed: false, confidence: 0, reason: "error" }])
    const fits = await fitLayersInThread(async () => picturePath, [gone, async () => join(dir, "missing.png"), async () => inPlacePath], ROOMY)
    expect(fits.map((f) => (f.placed ? "placed" : f.reason))).toEqual(["error", "error", "placed"])
  }, TIMEOUT)

  it("a thread that ends before it answers, or that never answers by the ceiling: every layer flagged, nothing thrown", async () => {
    expect(await fitLayersInThread(async () => picturePath, [async () => movedPath, async () => movedPath], { ...ROOMY, workerSource: DYING })).toEqual([
      { placed: false, confidence: 0, reason: "error" },
      { placed: false, confidence: 0, reason: "error" },
    ])
    expect(await fitLayersInThread(async () => picturePath, [async () => movedPath], { ceilingMs: 300, workerSource: SILENT })).toEqual([{ placed: false, confidence: 0, reason: "budget" }])
  }, TIMEOUT)

  it("a thread that dies on a layer: that layer and the rest are flagged, and no later layer is loaded", async () => {
    let loaded = 0
    const load = async () => { loaded++; return movedPath }
    const fits = await fitLayersInThread(async () => picturePath, [load, load, load], { ...ROOMY, workerSource: DIES_ON_LAYER })
    expect(fits).toEqual([{ placed: false, confidence: 0, reason: "error" }, { placed: false, confidence: 0, reason: "error" }, { placed: false, confidence: 0, reason: "error" }])
    expect(loaded).toBe(1)
  }, TIMEOUT)

  it("a job past its ceiling loads no further layer: the rest are `budget`", async () => {
    let loaded = 0
    const fits = await fitLayersInThread(async () => picturePath, [async () => { loaded++; return movedPath }, async () => { loaded++; return movedPath }], { ceilingMs: -1 })
    expect(fits).toEqual([{ placed: false, confidence: 0, reason: "budget" }, { placed: false, confidence: 0, reason: "budget" }])
    expect(loaded).toBe(0)
  }, TIMEOUT)

  it("the last layer's search is cut to what is left of the ceiling: every answer is in by it, whatever a layer's budget", async () => {
    const started = Date.now()
    const fits = await fitLayersInThread(async () => picturePath, [async () => movedPath, async () => movedPath], { ceilingMs: 1_500, layerBudgetMs: 600_000, workerSource: SILENT_ON_LAYER })
    const took = Date.now() - started
    expect(fits).toEqual([{ placed: false, confidence: 0, reason: "budget" }, { placed: false, confidence: 0, reason: "budget" }])
    // The ceiling, and the short wait for the thread's end: far from the layer's budget or its answer's grace.
    expect(took).toBeGreaterThanOrEqual(1_400)
    expect(took).toBeLessThan(1_500 + 2_500)
  }, TIMEOUT)

  it("a download holds no turn: jobs still fetching their files keep no other job from its search", async () => {
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { open = resolve })
    // More jobs than there are turns, each waiting on its picture's download.
    const fetching = Array.from({ length: FIT_THREADS + 1 }, () => fitLayersInThread(async () => { await gate; return picturePath }, [async () => inPlacePath], ROOMY))
    const [fit] = await fitLayersInThread(async () => picturePath, [async () => inPlacePath], ROOMY)
    expect(fit!.placed).toBe(true)
    // A layer's download holds none either: this job's layer never arrives while another job is fitted.
    const slowLayer = fitLayersInThread(async () => picturePath, [async () => { await gate; return movedPath }], ROOMY)
    const [again] = await fitLayersInThread(async () => picturePath, [async () => inPlacePath], ROOMY)
    expect(again!.placed).toBe(true)
    open()
    expect((await Promise.all([...fetching, slowLayer])).flat().every((f) => f.placed)).toBe(true)
  }, TIMEOUT)

  it(`at most ${FIT_THREADS} searches at once: one more waits its turn, is flagged \`budget\` when its ceiling comes first, and runs once a turn is free`, async () => {
    // Every turn is taken by a job whose thread never answers (each ends at its own ceiling).
    const holders = Array.from({ length: FIT_THREADS }, () => fitLayersInThread(async () => picturePath, [async () => movedPath], { ceilingMs: 1_500, workerSource: SILENT }))
    let layerRead = 0
    const waited = await fitLayersInThread(async () => picturePath, [async () => { layerRead++; return movedPath }], { ceilingMs: 200 })
    expect(waited).toEqual([{ placed: false, confidence: 0, reason: "budget" }])
    expect(layerRead).toBe(0)
    // A job with time to wait gets its turn when a holder ends, and is fitted.
    const [late] = await fitLayersInThread(async () => picturePath, [async () => inPlacePath], ROOMY)
    expect(late!.placed).toBe(true)
    expect((await Promise.all(holders)).flat().every((f) => !f.placed)).toBe(true)
  }, TIMEOUT)
})
