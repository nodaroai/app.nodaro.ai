import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * How an estimate reads the files its Edit Video Pro nodes cut into: each once
 * however many nodes edit it, a few at a time, and never waited for past the
 * time an estimate has. A video it could not read is left out: its node is
 * priced at the most the edit can hold.
 */
const h = vi.hoisted(() => ({ probe: vi.fn() }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (orig) => ({ ...(await orig<Record<string, unknown>>()), probeVideoSource: h.probe }))

import type { ChargedPriceTable, EstimateNode } from "../credits.js"
import { __forgetUploadClipLengths } from "../upload-clip-lengths.js"
import { withEditedVideos } from "../video-pro-node-estimate.js"

const VIDEO = { width: 1280, height: 720, durationSeconds: 20 }
const url = (n: number) => `https://cdn.example.com/${n}.mp4`
/** One Edit Video Pro node per link. */
const edits = (links: readonly string[]): EstimateNode[] => links.map((videoUrl, i) => ({ id: `e${i}`, type: "edit-video-pro", data: { videoUrl } }))
const read = async (links: readonly string[]) => (await withEditedVideos({} as ChargedPriceTable, edits(links), [], new Set())).editedVideos
/** A read that ends when the test says so. */
const held = () => {
  let end = (_: unknown): void => undefined
  return { answer: new Promise((done) => { end = done }), end: () => end(VIDEO) }
}

beforeEach(() => {
  vi.useFakeTimers()
  __forgetUploadClipLengths()
  h.probe.mockReset().mockResolvedValue(VIDEO)
})
afterEach(() => { vi.useRealTimers() })

describe("the files an estimate's Edit Video Pro nodes edit", () => {
  it("one file behind forty nodes is read once, and not again by the next estimate", async () => {
    const videos = await read(Array.from({ length: 40 }, () => url(1)))
    expect(videos?.size).toBe(40)
    expect(videos?.get("e39")).toEqual({ width: 1280, height: 720, durationSec: 20 })
    expect(h.probe).toHaveBeenCalledTimes(1)
    await read([url(1)])
    expect(h.probe).toHaveBeenCalledTimes(1)
  })

  it("two estimates that ask while the file is being read share that read", async () => {
    const reading = held()
    h.probe.mockReturnValue(reading.answer)
    const both = Promise.all([read([url(1)]), read([url(1)])])
    await vi.advanceTimersByTimeAsync(1_000)
    reading.end()
    expect((await both).map((videos) => videos?.size)).toEqual([1, 1])
    expect(h.probe).toHaveBeenCalledTimes(1)
  })

  it("a file that cannot be read is left alone for a minute, then asked again", async () => {
    h.probe.mockRejectedValue(new Error("unreadable"))
    expect(await read([url(1), url(1)])).toBeUndefined()
    expect(await read([url(1)])).toBeUndefined()
    expect(h.probe).toHaveBeenCalledTimes(1)
    h.probe.mockResolvedValue(VIDEO)
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await read([url(1)]))?.size).toBe(1)
    expect(h.probe).toHaveBeenCalledTimes(2)
  })

  it("many different files are read a few at a time", async () => {
    let running = 0
    let most = 0
    h.probe.mockImplementation(async () => {
      most = Math.max(most, ++running)
      await new Promise((done) => setTimeout(done, 100))
      running--
      return VIDEO
    })
    const videos = read(Array.from({ length: 30 }, (_, i) => url(i)))
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await videos)?.size).toBe(30)
    expect(most).toBe(8)
  })

  it("a file that does not answer keeps the estimate ten seconds and no longer; the ones that did are known", async () => {
    const silent = held()
    h.probe.mockImplementation((link: string) => (link === url(1) ? silent.answer : Promise.resolve(VIDEO)))
    let videos: Awaited<ReturnType<typeof read>>
    const asked = read([url(1), url(2)]).then((answer) => { videos = answer; return "answered" })
    await vi.advanceTimersByTimeAsync(9_000)
    expect(videos).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await asked).toBe("answered")
    expect([...(videos ?? [])].map(([id]) => id)).toEqual(["e1"])
    // Its own read is told to stop, and what it still brings serves the next estimate.
    expect((h.probe.mock.calls[0]![1] as { signal?: AbortSignal }).signal).toBeInstanceOf(AbortSignal)
    silent.end()
    expect((await read([url(1)]))?.size).toBe(1)
    expect(h.probe).toHaveBeenCalledTimes(2)
  })
})
