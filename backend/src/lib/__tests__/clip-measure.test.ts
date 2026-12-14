/**
 * The ONE measurement of a clip (Speaker View's Video input, D16): the real end
 * of its picture track, from its own packets after a download behind the SSRF
 * guard — never the container's declared duration — and its pixels. Cached per
 * address and shared between concurrent callers, so the editor's run and the
 * server's run make the same number once.
 */
import { describe, it, expect, vi } from "vitest"
import { CLIP_MEASURE_ERROR_CODES, ClipMeasureError, clipCacheKey, clipMeasureRefusalOf, measureClip, parseFrameSize, type ClipMeasureDeps } from "../clip-measure.js"
import { PROBE_UNAVAILABLE } from "../../providers/video/probe-guard.js"
import { BOX_SHORTAGE_MESSAGE } from "../../providers/video/ffmpeg-shortage-retry.js"

const URL = "https://cdn.example.test/uploads/videos/clip.mp4"

function deps(over: Partial<ClipMeasureDeps> = {}): ClipMeasureDeps & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    download: vi.fn(async () => {}),
    streamEnds: vi.fn(async () => ({ video: { state: "measured" as const, endSec: 14.6 }, audio: { state: "measured" as const, endSec: 14.7 } })),
    frameSize: vi.fn(async () => ({ width: 640, height: 360 })),
    cacheGet: vi.fn(async (k: string) => store.get(k) ?? null),
    cacheSet: vi.fn(async (k: string, v: string) => { store.set(k, v) }),
    ...over,
  }
}

describe("measureClip", () => {
  it("returns the picture track's measured end in whole milliseconds, and the pixels", async () => {
    const d = deps()
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600, width: 640, height: 360 })
  })

  it("floors to a whole millisecond (a length past the last frame is billed per minute)", async () => {
    const d = deps({ streamEnds: vi.fn(async () => ({ video: { state: "measured" as const, endSec: 1.23459 }, audio: { state: "absent" as const } })) })
    expect((await measureClip(URL, d)).durationMs).toBe(1234)
  })

  it("reads the picture track, not the sound's (a podcast's audio can outlast its picture)", async () => {
    const d = deps({ streamEnds: vi.fn(async () => ({ video: { state: "measured" as const, endSec: 10 }, audio: { state: "measured" as const, endSec: 99 } })) })
    expect((await measureClip(URL, d)).durationMs).toBe(10_000)
  })

  it("never falls back to a declared duration: an unmeasured picture track is refused in plain words", async () => {
    const d = deps({ streamEnds: vi.fn(async () => ({ video: { state: "unmeasured" as const, reason: "x", declaredEndSec: 20 }, audio: { state: "absent" as const } })) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unmeasured" })
  })

  it("refuses a file with no picture", async () => {
    const d = deps({ streamEnds: vi.fn(async () => ({ video: { state: "absent" as const }, audio: { state: "measured" as const, endSec: 5 } })) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "no-picture" })
  })

  it("refuses an address the guard rejects without downloading anything", async () => {
    const d = deps()
    for (const bad of ["http://127.0.0.1/a.mp4", "http://169.254.169.254/x", "file:///etc/passwd", "not a url"]) {
      await expect(measureClip(bad, d)).rejects.toMatchObject({ code: "invalid-url" })
    }
    expect(d.download).not.toHaveBeenCalled()
  })

  it("says a download that failed is unreadable, without leaking the vendor error", async () => {
    const d = deps({ download: vi.fn(async () => { throw new Error("ECONNRESET secret-host") }) })
    const err = await measureClip(URL, d).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ClipMeasureError)
    expect((err as ClipMeasureError).code).toBe("unreadable")
    expect((err as ClipMeasureError).message).not.toMatch(/secret-host/)
  })

  it("keeps the length when the pixels cannot be read", async () => {
    const d = deps({ frameSize: vi.fn(async () => { throw new Error("no size") }) })
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600 })
  })

  it("measures an address once: the second ask is a cache hit", async () => {
    const d = deps()
    const first = await measureClip(URL, d)
    const second = await measureClip(URL, d)
    expect(second).toEqual(first)
    expect(d.download).toHaveBeenCalledTimes(1)
  })

  it("shares one measurement between concurrent callers", async () => {
    const d = deps()
    const [a, b] = await Promise.all([measureClip(URL, d), measureClip(URL, d)])
    expect(a).toEqual(b)
    expect(d.download).toHaveBeenCalledTimes(1)
  })

  it("does not cache a failure", async () => {
    const d = deps({ download: vi.fn().mockRejectedValueOnce(new Error("blip")).mockResolvedValue(undefined) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unreadable" })
    await expect(measureClip(URL, d)).resolves.toMatchObject({ durationMs: 14_600 })
  })

  it("survives a cache that is down", async () => {
    const d = deps({ cacheGet: vi.fn(async () => { throw new Error("redis down") }), cacheSet: vi.fn(async () => { throw new Error("redis down") }) })
    await expect(measureClip(URL, d)).resolves.toMatchObject({ durationMs: 14_600 })
  })

  it("ignores a malformed cache entry", async () => {
    const d = deps()
    d.store.set(clipCacheKey(URL), "{")
    await expect(measureClip(URL, d)).resolves.toMatchObject({ durationMs: 14_600 })
  })
})

// A read the server could not run (no process or thread free, or its reader
// never started) says nothing about the file: it is the busy answer every
// measuring route gives (`probe_unavailable`), never "unreadable" or
// "unmeasured". A file the reader ran on and could not read, and a read that
// ran out of time, keep their answers word for word.
describe("measureClip: a read the server could not run is not the clip's fault", () => {
  const UNREADABLE = "Could not read this video. Check that the file is a video that plays, then run again."
  const UNMEASURED = "Could not tell exactly how long this video runs, so Speaker View cannot cut it. Re-export it as an MP4 and try again."

  it("a stream listing whose launch was marked as the server's shortage is `unavailable`, with the busy sentence and the launch as its cause", async () => {
    const refused = Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true })
    const d = deps({ streamEnds: vi.fn(async () => { throw refused }) })
    const err = await measureClip(URL, d).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ClipMeasureError)
    expect(err).toMatchObject({ code: "unavailable", message: BOX_SHORTAGE_MESSAGE })
    expect((err as ClipMeasureError).cause).toBe(refused)
  })

  it("a stream listing that could not create its threads (marked, though it started) is `unavailable` too, in the busy sentence", async () => {
    const short = Object.assign(new Error("ffprobe failed: [h264 @ 0x1] pthread_create() failed: Resource temporarily unavailable"), { killed: false, timedOut: false, resourceShortage: true })
    const d = deps({ streamEnds: vi.fn(async () => { throw short }) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unavailable", message: BOX_SHORTAGE_MESSAGE })
  })

  it("a stream listing whose reader never started for another reason (too many open files) is `unavailable`, in PROBE_UNAVAILABLE's words", async () => {
    const d = deps({ streamEnds: vi.fn(async () => { throw Object.assign(new Error("ffprobe failed: spawn ffprobe EMFILE"), { killed: false, timedOut: false, notStarted: true }) }) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unavailable", message: PROBE_UNAVAILABLE.message })
  })

  it("a picture track whose packet scan the server could not run is `unavailable`, never `unmeasured`, worded by why", async () => {
    const busy = deps({ streamEnds: vi.fn(async () => ({ video: { state: "unmeasured" as const, reason: "ffprobe failed to spawn: spawn ffprobe EAGAIN", couldNotRun: "busy" as const }, audio: { state: "measured" as const, endSec: 5 } })) })
    await expect(measureClip(URL, busy)).rejects.toMatchObject({ code: "unavailable", message: BOX_SHORTAGE_MESSAGE })
    const notRun = deps({ streamEnds: vi.fn(async () => ({ video: { state: "unmeasured" as const, reason: "ffprobe failed to spawn: spawn ffprobe ENOENT", couldNotRun: "not-run" as const }, audio: { state: "absent" as const } })) })
    await expect(measureClip(URL, notRun)).rejects.toMatchObject({ code: "unavailable", message: PROBE_UNAVAILABLE.message })
  })

  it("a file the reader ran on and could not read keeps `unreadable`, word for word", async () => {
    const d = deps({ streamEnds: vi.fn(async () => { throw Object.assign(new Error("ffprobe failed: moov atom not found"), { killed: false, timedOut: false }) }) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unreadable", message: UNREADABLE })
  })

  it("a picture track that could not be measured for the file's own reasons keeps `unmeasured`, word for word", async () => {
    const d = deps({ streamEnds: vi.fn(async () => ({ video: { state: "unmeasured" as const, reason: "probeStreamEnds: ffprobe exit 1 on stream 0: Invalid data found when processing input" }, audio: { state: "absent" as const } })) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unmeasured", message: UNMEASURED })
  })

  it("a read that ran out of time keeps today's answers: the listing `unreadable`, the packet scan `unmeasured`", async () => {
    const listing = deps({ streamEnds: vi.fn(async () => { throw Object.assign(new Error("ffprobe failed: Command failed"), { killed: true, timedOut: true }) }) })
    await expect(measureClip(URL, listing)).rejects.toMatchObject({ code: "unreadable", message: UNREADABLE })
    const scan = deps({ streamEnds: vi.fn(async () => ({ video: { state: "unmeasured" as const, reason: "probeStreamEnds: ffprobe timed out after 3600000ms on stream 0" }, audio: { state: "absent" as const } })) })
    await expect(measureClip(URL, scan)).rejects.toMatchObject({ code: "unmeasured", message: UNMEASURED })
  })

  it("a stream listing that ran out of time AND carries the shortage mark is a timeout: `unreadable`, as before", async () => {
    const d = deps({ streamEnds: vi.fn(async () => { throw Object.assign(new Error("ffprobe failed: Resource temporarily unavailable"), { killed: true, timedOut: true, resourceShortage: true }) }) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unreadable", message: UNREADABLE })
  })

  it("a stream listing that printed the server's shortage with no mark is `unavailable` too", async () => {
    const d = deps({ streamEnds: vi.fn(async () => { throw Object.assign(new Error("ffprobe failed: [h264 @ 0x1] Error while opening decoder: Resource temporarily unavailable"), { killed: false, timedOut: false }) }) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unavailable" })
  })

  it("a busy answer is never cached: the next ask measures again", async () => {
    const short = Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { resourceShortage: true })
    const d = deps({ streamEnds: vi.fn().mockRejectedValueOnce(short).mockResolvedValue({ video: { state: "measured" as const, endSec: 14.6 }, audio: { state: "absent" as const } }) })
    await expect(measureClip(URL, d)).rejects.toMatchObject({ code: "unavailable" })
    await expect(measureClip(URL, d)).resolves.toMatchObject({ durationMs: 14_600 })
  })

  it("every code has one HTTP answer: busy is the retryable 503 probe_unavailable; a file over the cap, or one that cannot be read or measured, the 422s", () => {
    expect(clipMeasureRefusalOf("unavailable")).toEqual({ status: 503, code: PROBE_UNAVAILABLE.code })
    expect(clipMeasureRefusalOf("too-large")).toEqual({ status: 422, code: "video_too_large" })
    for (const code of ["invalid-url", "unreadable", "no-picture", "unmeasured"] as const) {
      expect(clipMeasureRefusalOf(code)).toEqual({ status: 422, code: "video_unreadable" })
    }
    expect([...CLIP_MEASURE_ERROR_CODES].sort()).toEqual(["invalid-url", "no-picture", "too-large", "unavailable", "unmeasured", "unreadable"])
  })
})

// A size read or a face look the server was too busy to run leaves the
// measurement without its size, or with faces "unknown". That answer is given
// (nothing is refused for it), but never cached: the next run measures again
// instead of living with the gap for an hour. A size or a face look that failed
// for the file's own reasons is cached as before.
describe("measureClip: a measurement a busy server left incomplete is not cached", () => {
  const busy = () => Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true })

  it("a size read the server was too busy to run: answered without the size, not cached — the next ask measures again", async () => {
    const d = deps({ frameSize: vi.fn().mockRejectedValueOnce(busy()).mockResolvedValue({ width: 640, height: 360 }) })
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600 })
    expect(d.store.size).toBe(0)
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600, width: 640, height: 360 })
    expect(d.download).toHaveBeenCalledTimes(2)
    expect(d.store.size).toBe(1)
  })

  it("a face look the server was too busy to run: faces unknown, not cached", async () => {
    const d = deps({ facePresence: vi.fn().mockRejectedValueOnce(Object.assign(new Error("spawn ffmpeg EAGAIN"), { code: "EAGAIN", syscall: "spawn ffmpeg" })).mockResolvedValue("present" as const) })
    await expect(measureClip(URL, d)).resolves.toMatchObject({ faces: "unknown" })
    expect(d.store.size).toBe(0)
    await expect(measureClip(URL, d)).resolves.toMatchObject({ faces: "present" })
    expect(d.download).toHaveBeenCalledTimes(2)
  })

  it("a size or a face look that failed for any other reason is cached as before", async () => {
    const d = deps({ frameSize: vi.fn(async () => { throw new Error("clip-measure: ffprobe size listing has no picture size") }), facePresence: vi.fn(async () => { throw new Error("no detector") }) })
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600, faces: "unknown" })
    expect(d.store.size).toBe(1)
    await measureClip(URL, d)
    expect(d.download).toHaveBeenCalledTimes(1)
  })
})

describe("measureClip: faces (decided 2026-10-12, R2)", () => {
  it("records whether the sampled frames show a face, from the downloaded file and its measured size", async () => {
    const facePresence = vi.fn(async () => "none" as const)
    const d = deps({ facePresence })
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600, width: 640, height: 360, faces: "none" })
    expect(facePresence).toHaveBeenCalledWith(expect.stringMatching(/clip\.mp4$/), { durationMs: 14_600, width: 640, height: 360 })
  })

  it("keeps the whole measurement when the face look fails: faces are unknown, nothing is refused", async () => {
    const d = deps({ facePresence: vi.fn(async () => { throw new Error("no detector") }) })
    await expect(measureClip(URL, d)).resolves.toEqual({ durationMs: 14_600, width: 640, height: 360, faces: "unknown" })
  })

  it("writes no faces field when the host has no face look at all", async () => {
    await expect(measureClip(URL, deps())).resolves.not.toHaveProperty("faces")
  })

  it("caches the answer with its faces, so the second run is instant and the same", async () => {
    const facePresence = vi.fn(async () => "present" as const)
    const d = deps({ facePresence })
    const first = await measureClip(URL, d)
    const second = await measureClip(URL, d)
    expect(second).toEqual(first)
    expect(second.faces).toBe("present")
    expect(facePresence).toHaveBeenCalledTimes(1)
  })

  it("never trusts an entry from before faces were measured (the v1 key is not read)", async () => {
    expect(clipCacheKey(URL)).toMatch(/^clip-measure:v2:/)
    const d = deps({ facePresence: vi.fn(async () => "present" as const) })
    d.store.set(clipCacheKey(URL).replace(":v2:", ":v1:"), JSON.stringify({ durationMs: 1, width: 1, height: 1 }))
    await expect(measureClip(URL, d)).resolves.toMatchObject({ durationMs: 14_600, faces: "present" })
  })

  it("drops a cached faces value it does not know", async () => {
    const d = deps()
    d.store.set(clipCacheKey(URL), JSON.stringify({ durationMs: 5000, faces: "maybe" }))
    await expect(measureClip(URL, d)).resolves.toMatchObject({ durationMs: 14_600 })
  })
})

describe("measureClip: the byte cap", () => {
  it("hands the download the cap it was given", async () => {
    const d = deps()
    await measureClip(URL, d, { maxBytes: 500 * 1024 * 1024 })
    expect(d.download).toHaveBeenCalledWith(URL, expect.any(String), { maxBytes: 500 * 1024 * 1024 })
  })

  it("says a file over the cap is too big, in plain words, and does not cache it", async () => {
    const tooBig = new Error("Download exceeds 500 MB: https://cdn.example.test/uploads/videos/clip.mp4")
    const d = deps({ download: vi.fn().mockRejectedValueOnce(tooBig).mockResolvedValue(undefined) })
    const err = await measureClip(URL, d, { maxBytes: 500 * 1024 * 1024 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ClipMeasureError)
    expect((err as ClipMeasureError).code).toBe("too-large")
    expect((err as ClipMeasureError).message).toMatch(/500 MB/)
    await expect(measureClip(URL, d, { maxBytes: 500 * 1024 * 1024 })).resolves.toMatchObject({ durationMs: 14_600 })
  })
})

describe("measureClip: concurrent callers with different caps", () => {
  it("F7: a capped caller never inherits an in-flight UNCAPPED measurement of the same address", async () => {
    // Answered by the caller's cap, not by call order: each caller awaits a real
    // temp-dir creation before it downloads, so which one downloads first is
    // not fixed (CI ran the capped one first and it waited on the uncapped stall).
    // The stall is one gate made up front, so releasing it does not depend on
    // the uncapped download having STARTED: under load the capped call could
    // finish first, the release then hit nothing, and the uncapped download
    // waited on a resolver no one held until the 5 s timeout (dev 2929ac537).
    let releaseFirst: () => void = () => {}
    const stall = new Promise<void>((resolve) => { releaseFirst = resolve })
    const download = vi.fn((_url: string, _dest: string, opts?: { maxBytes?: number }) =>
      opts?.maxBytes === undefined ? stall : Promise.reject(new Error("Download exceeds 500 MB: x")),
    )
    const d = deps({ download })
    const uncapped = measureClip(URL, d)
    const capped = measureClip(URL, d, { maxBytes: 500 * 1024 * 1024 })
    await expect(capped).rejects.toMatchObject({ code: "too-large" })
    releaseFirst()
    await expect(uncapped).resolves.toMatchObject({ durationMs: 14_600 })
    expect(download).toHaveBeenCalledTimes(2)
  })

  it("callers with the same cap still share one measurement", async () => {
    const d = deps()
    await Promise.all([measureClip(URL, d, { maxBytes: 1024 }), measureClip(URL, d, { maxBytes: 1024 })])
    expect(d.download).toHaveBeenCalledTimes(1)
  })
})

describe("parseFrameSize", () => {
  it("reads width and height", () => {
    expect(parseFrameSize(JSON.stringify({ streams: [{ width: 640, height: 360 }] }))).toEqual({ width: 640, height: 360 })
  })
  it("swaps a quarter-turn rotation (the picture is shown turned)", () => {
    expect(parseFrameSize(JSON.stringify({ streams: [{ width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }] }))).toEqual({ width: 1080, height: 1920 })
    expect(parseFrameSize(JSON.stringify({ streams: [{ width: 1920, height: 1080, tags: { rotate: "270" } }] }))).toEqual({ width: 1080, height: 1920 })
  })
  it("keeps a half-turn", () => {
    expect(parseFrameSize(JSON.stringify({ streams: [{ width: 1920, height: 1080, side_data_list: [{ rotation: 180 }] }] }))).toEqual({ width: 1920, height: 1080 })
  })
  it("throws on a listing with no picture size", () => {
    expect(() => parseFrameSize("{}")).toThrow()
    expect(() => parseFrameSize("nope")).toThrow()
  })
})
