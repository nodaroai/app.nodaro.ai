/**
 * What one Merge Layers run may pull in: each distinct link once, the files of
 * a run under one total of bytes, every download inside one deadline, the rest
 * stopped when one fails; and the whole run on real pixels with the downloads
 * stubbed (a base over the size limits is scaled, its pixel boxes with it).
 */
// @test-reads-none reads only the files it writes into its own temp dir
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sharp from "sharp"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const m = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  throwIfJobCancelled: vi.fn(),
  files: new Map<string, Buffer>(),
}))

vi.mock("../../video/ffmpeg-utils.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../video/ffmpeg-utils.js")>()
  return {
    ...original,
    downloadFile: m.downloadFile,
    // The shared render slot is the queue's; here every step runs at once.
    withFfmpegSlot: <T>(fn: () => Promise<T>) => fn(),
  }
})

vi.mock("../../../lib/job-cancellation.js", () => ({ throwIfJobCancelled: m.throwIfJobCancelled }))

import { MERGE_DOWNLOAD_BUDGET_MS, MERGE_MAX_TOTAL_DOWNLOAD_BYTES, createLayerMerge, createRunDownloads } from "../merge-layers.js"
import { DOWNLOAD_TIMEOUT_MS } from "../../video/ffmpeg-timeouts.js"
import { OVERLAY_MAX_DOWNLOAD_BYTES, OVERLAY_MAX_LAYER_EDGE } from "../overlay-contract.js"

type Opts = { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal }
const MB = 1024 * 1024
const link = (name: string) => `https://media.test/${name}`

/** The stub: writes the bytes registered for the link, refusing past `maxBytes` as the real one does. */
function serveFiles() {
  m.downloadFile.mockImplementation(async (url: string, dest: string, opts: Opts = {}) => {
    const bytes = m.files.get(url)
    if (!bytes) throw new Error(`HTTP 404 for ${url}`)
    if (opts.maxBytes !== undefined && bytes.length > opts.maxBytes) throw new Error(`Download exceeds ${opts.maxBytes} bytes`)
    await writeFile(dest, bytes)
    return dest
  })
}

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "merge-layers-downloads-"))
  m.files.clear()
  m.downloadFile.mockReset()
  m.throwIfJobCancelled.mockReset().mockResolvedValue(undefined)
  serveFiles()
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(dir, { recursive: true, force: true })
})

describe("the limits of one run, as stated", () => {
  it("400 MB of files and 8 minutes of downloads", () => {
    expect(MERGE_MAX_TOTAL_DOWNLOAD_BYTES).toBe(400 * MB)
    expect(MERGE_DOWNLOAD_BUDGET_MS).toBe(8 * 60_000)
  })
})

describe("createRunDownloads", () => {
  it("a hundred asks for one link download it once, and answer the same file", async () => {
    m.files.set(link("a.png"), Buffer.alloc(10))
    const downloads = createRunDownloads(dir)
    const paths = await Promise.all(Array.from({ length: 100 }, (_, i) => downloads.fetch(link("a.png"), `layer ${i + 1}`)))
    expect(m.downloadFile).toHaveBeenCalledTimes(1)
    expect(new Set(paths).size).toBe(1)
  })

  it("each file under its own cap and its own timeout, with the run's stop signal", async () => {
    m.files.set(link("a.png"), Buffer.alloc(10))
    await createRunDownloads(dir).fetch(link("a.png"), "layer 1")
    const opts = m.downloadFile.mock.calls[0]![2] as Opts
    expect(opts.maxBytes).toBe(OVERLAY_MAX_DOWNLOAD_BYTES)
    expect(opts.timeoutMs).toBe(DOWNLOAD_TIMEOUT_MS)
    expect(opts.signal).toBeInstanceOf(AbortSignal)
  })

  it("the files of a run add up to at most the total: the file that passes it is refused with the total's sentence", async () => {
    for (const name of ["a", "b", "c"]) m.files.set(link(name), Buffer.alloc(40))
    const downloads = createRunDownloads(dir, { maxTotalBytes: 100, maxFileBytes: 60 })
    await downloads.fetch(link("a"), "layer 1")
    await downloads.fetch(link("b"), "layer 2")
    // 20 bytes of room are left: the third file is cut at them.
    await expect(downloads.fetch(link("c"), "layer 3")).rejects.toThrow(/^Merge Layers: the base and the layer files add up to more than /)
    expect((m.downloadFile.mock.calls[2]![2] as Opts).maxBytes).toBe(20)
    // Nothing more is downloaded once the run has failed.
    m.files.set(link("d"), Buffer.alloc(1))
    await expect(downloads.fetch(link("d"), "layer 4")).rejects.toThrow(/add up to more than/)
    expect(m.downloadFile).toHaveBeenCalledTimes(3)
  })

  it("a file over its own cap, with room left in the total, is that file's failure", async () => {
    m.files.set(link("big"), Buffer.alloc(70))
    await expect(createRunDownloads(dir, { maxTotalBytes: 1000, maxFileBytes: 60 }).fetch(link("big"), "layer 5")).rejects.toThrow(/^Merge Layers: layer 5 could not be downloaded/)
  })

  it("a failure names the layer and never the link", async () => {
    const err = await createRunDownloads(dir).fetch(link("missing.png?sig=secret"), "layer 9").catch((e: Error) => e)
    expect((err as Error).message).toBe("Merge Layers: layer 9 could not be downloaded")
  })

  it("one deadline for every download: a later file gets what is left of it, and none starts past it", async () => {
    vi.useFakeTimers()
    m.files.set(link("a"), Buffer.alloc(1))
    m.files.set(link("b"), Buffer.alloc(1))
    m.files.set(link("c"), Buffer.alloc(1))
    const downloads = createRunDownloads(dir, { budgetMs: 150_000 })
    await downloads.fetch(link("a"), "layer 1")
    expect((m.downloadFile.mock.calls[0]![2] as Opts).timeoutMs).toBe(DOWNLOAD_TIMEOUT_MS)
    vi.setSystemTime(Date.now() + 100_000)
    await downloads.fetch(link("b"), "layer 2")
    expect((m.downloadFile.mock.calls[1]![2] as Opts).timeoutMs).toBe(50_000)
    vi.setSystemTime(Date.now() + 60_000)
    await expect(downloads.fetch(link("c"), "layer 3")).rejects.toThrow(/^Merge Layers: the downloads took longer than /)
    expect(m.downloadFile).toHaveBeenCalledTimes(2)
  })

  it("the first failure stops the downloads still running, and they answer with it", async () => {
    let aborted = false
    m.downloadFile.mockImplementation((url: string, dest: string, opts: Opts = {}) => {
      if (url === link("bad")) return Promise.reject(new Error("HTTP 500"))
      return new Promise((_, reject) => {
        opts.signal?.addEventListener("abort", () => {
          aborted = true
          reject(new Error("aborted"))
        })
      })
    })
    const downloads = createRunDownloads(dir)
    const slow = downloads.fetch(link("slow"), "layer 1").catch((e: Error) => e.message)
    await expect(downloads.fetch(link("bad"), "layer 2")).rejects.toThrow("Merge Layers: layer 2 could not be downloaded (HTTP 500)")
    expect(aborted).toBe(true)
    expect(await slow).toBe("Merge Layers: layer 2 could not be downloaded (HTTP 500)")
  })

  it("a cancelled job starts no further download and stops the ones running, with the cancellation itself", async () => {
    class Cancelled extends Error {}
    let signal: AbortSignal | undefined
    m.downloadFile.mockImplementation((_url: string, _dest: string, opts: Opts = {}) => {
      signal = opts.signal
      return new Promise((_, reject) => opts.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
    })
    const downloads = createRunDownloads(dir)
    const running = downloads.fetch(link("a"), "layer 1").catch((e: Error) => e)
    await vi.waitFor(() => expect(signal).toBeDefined())
    m.throwIfJobCancelled.mockRejectedValue(new Cancelled("cancelled"))
    await expect(downloads.fetch(link("b"), "layer 2")).rejects.toBeInstanceOf(Cancelled)
    expect(m.downloadFile).toHaveBeenCalledTimes(1)
    expect(signal!.aborted).toBe(true)
    expect(await running).toBeInstanceOf(Cancelled)
  })

  it("stop() aborts what is still downloading (a job that ended)", async () => {
    let signal: AbortSignal | undefined
    m.downloadFile.mockImplementation((_url: string, _dest: string, opts: Opts = {}) => {
      signal = opts.signal
      return new Promise((_, reject) => opts.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
    })
    const downloads = createRunDownloads(dir)
    const pending = downloads.fetch(link("a"), "layer 1").catch(() => "stopped")
    await vi.waitFor(() => expect(signal).toBeDefined())
    downloads.stop()
    expect(await pending).toBe("stopped")
    expect(signal!.aborted).toBe(true)
  })
})

describe("createLayerMerge, downloads stubbed", () => {
  const solid = (width: number, height: number, rgb: [number, number, number]) =>
    sharp({ create: { width, height, channels: 4, background: { r: rgb[0], g: rgb[1], b: rgb[2], alpha: 1 } } }).png().toBuffer()

  it("a hundred layers naming one file: the file is downloaded once", async () => {
    m.files.set(link("base.png"), await solid(60, 40, [0, 0, 255]))
    m.files.set(link("layer.png"), await solid(4, 4, [255, 0, 0]))
    const layers = Array.from({ length: 100 }, (_, i) => ({ url: link("layer.png"), position: i + 1, zIndex: i + 1, box: { x1: 0, y1: 0, x2: 10, y2: 10 } }))
    const out = await createLayerMerge({ imageUrl: link("base.png"), layers, format: "png", workDirPrefix: "merge-layers-test" })
    try {
      expect(m.downloadFile).toHaveBeenCalledTimes(2)
      expect([out.width, out.height, out.drawn]).toEqual([60, 40, 100])
    } finally {
      await rm(join(out.outputPath, ".."), { recursive: true, force: true })
    }
  })

  it("the base's own link as a layer is not downloaded again", async () => {
    m.files.set(link("base.png"), await solid(60, 40, [0, 0, 255]))
    const out = await createLayerMerge({ imageUrl: link("base.png"), layers: [{ url: link("base.png"), position: 1, zIndex: 1 }], format: "png", workDirPrefix: "merge-layers-test" })
    try {
      expect(m.downloadFile).toHaveBeenCalledTimes(1)
    } finally {
      await rm(join(out.outputPath, ".."), { recursive: true, force: true })
    }
  })

  it("a layer that cannot be downloaded fails the run naming it, and leaves no work dir behind", async () => {
    m.files.set(link("base.png"), await solid(60, 40, [0, 0, 255]))
    m.files.set(link("a.png"), await solid(4, 4, [255, 0, 0]))
    let workDir = ""
    const serve = m.downloadFile.getMockImplementation()!
    m.downloadFile.mockImplementation(async (url: string, dest: string, opts: Opts) => {
      workDir = join(dest, "..")
      return serve(url, dest, opts)
    })
    await expect(
      createLayerMerge({
        imageUrl: link("base.png"),
        layers: [{ url: link("a.png"), position: 1, zIndex: 1 }, { url: link("gone.png"), position: 2, zIndex: 2 }],
        format: "png",
        workDirPrefix: "merge-layers-test",
      }),
    ).rejects.toThrow(/^Merge Layers: layer 2 could not be downloaded/)
    await expect(readFile(join(workDir, "file-0"))).rejects.toThrow()
  })

  it("a base over the size limits is scaled down to them, not refused, and a pixel box is read on the base as it was sent", async () => {
    // 8200 × 8200 is over both the longest edge and the pixel limit of one decode.
    const side = 8200
    const big = await sharp(Buffer.alloc(side * side, 40), { raw: { width: side, height: side, channels: 1 }, limitInputPixels: false }).png().toBuffer()
    m.files.set(link("big.png"), big)
    m.files.set(link("layer.png"), await solid(4, 4, [255, 0, 0]))
    const out = await createLayerMerge({
      imageUrl: link("big.png"),
      // The right half of the base as it was sent.
      layers: [{ url: link("layer.png"), position: 1, zIndex: 1, box: { x1: side / 2, y1: 0, x2: side, y2: side } }],
      format: "jpeg",
      workDirPrefix: "merge-layers-test",
    })
    try {
      expect([out.width, out.height]).toEqual([OVERLAY_MAX_LAYER_EDGE, OVERLAY_MAX_LAYER_EDGE])
      const { data, info } = await sharp(out.outputPath, { limitInputPixels: false }).extract({ left: OVERLAY_MAX_LAYER_EDGE / 2 - 8, top: 100, width: 16, height: 1 }).raw().toBuffer({ resolveWithObject: true })
      const px = (x: number) => [...data.subarray(x * info.channels, x * info.channels + 3)]
      // Left of the middle: the base; right of it: the layer.
      expect(px(2)[0]).toBeLessThan(80)
      expect(px(13)[0]).toBeGreaterThan(200)
      expect(px(13)[1]).toBeLessThan(60)
    } finally {
      await rm(join(out.outputPath, ".."), { recursive: true, force: true })
    }
  }, scaledTimeout(120_000))
})
