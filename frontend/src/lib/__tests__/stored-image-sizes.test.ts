/**
 * The session's registry of stored pictures' sizes (decided 2026-12-29):
 * filled only from answers the server gave for an address, asked of the
 * lookup route for an address it does not know, in memory and bounded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  STORED_IMAGE_LOOKUP_BATCH,
  STORED_IMAGE_SIZES_MAX,
  LOOKUP_TIMEOUT_MS,
  REWRITABLE_SIZE_KEPT_MS,
  forgetStoredImageSizes,
  isWrittenOnceAddress,
  knownStoredImageSize,
  noteJobStoredImages,
  noteStoredImages,
  onStoredImageSizes,
  setStoredImageSizeFetcher,
  storedImageSizeOf,
  storedImageSizesVersion,
  type StoredImageSizeAnswer,
} from "../stored-image-sizes"

// Direct uploads: stored once under a random id.
const A = "https://cdn.example.com/uploads/images/0b0e7c1e-6d0a-4c57-9a55-0d3d3f6f6a01.png"
const B = "https://cdn.example.com/uploads/images/7f1d2c3b-4a5e-4f60-8b7a-9c0d1e2f3a4b.png"
// A job's result, named by its job: the same address can be written again.
const JOB = "https://cdn.example.com/images/5c9f1d0e-2b3a-4c4d-8e5f-6a7b8c9d0e1f.png"
const FOUR_K = { width: 3840, height: 2160 }

let asked: string[][]
let answer: (urls: readonly string[]) => Promise<readonly StoredImageSizeAnswer[]>

beforeEach(() => {
  vi.useFakeTimers()
  forgetStoredImageSizes()
  asked = []
  answer = async (urls) => urls.map((url) => ({ url }))
  setStoredImageSizeFetcher(async (urls) => {
    asked.push([...urls])
    return answer(urls)
  })
})
afterEach(() => {
  setStoredImageSizeFetcher(null)
  vi.useRealTimers()
})

describe("what the server answered", () => {
  it("is kept by its own address, whole records only", () => {
    noteStoredImages({ url: A, ...FOUR_K }, { url: B, width: 1024 }, null, undefined, "x", { url: "", width: 1, height: 1 })
    expect(knownStoredImageSize(A)).toEqual(FOUR_K)
    expect(knownStoredImageSize(B)).toBeUndefined()
    noteJobStoredImages({ imageUrl: B, width: 64, height: 64, storedImages: [{ url: B, width: 1024, height: 768 }] })
    expect(knownStoredImageSize(B)).toEqual({ width: 1024, height: 768 })
    // An output with no stamp tells nothing, whatever size it states.
    noteJobStoredImages({ imageUrl: "https://cdn.example.com/c.png", width: 64, height: 64 })
    expect(knownStoredImageSize("https://cdn.example.com/c.png")).toBeUndefined()
  })

  it("tells its listeners once per new size, and not for one already known", () => {
    const heard = vi.fn()
    const stop = onStoredImageSizes(heard)
    const before = storedImageSizesVersion()
    noteStoredImages({ url: A, ...FOUR_K })
    noteStoredImages({ url: A, ...FOUR_K })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(storedImageSizesVersion()).toBe(before + 1)
    stop()
    noteStoredImages({ url: B, ...FOUR_K })
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it("is bounded: the oldest is dropped first", () => {
    for (let i = 0; i <= STORED_IMAGE_SIZES_MAX; i++) noteStoredImages({ url: `https://cdn.example.com/${i}.png`, ...FOUR_K })
    expect(knownStoredImageSize("https://cdn.example.com/0.png")).toBeUndefined()
    expect(knownStoredImageSize(`https://cdn.example.com/${STORED_IMAGE_SIZES_MAX}.png`)).toEqual(FOUR_K)
  })

  it("is nowhere but in memory", () => {
    noteStoredImages({ url: A, ...FOUR_K })
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })
})

describe("an address not known yet", () => {
  it("reads as not known, is asked once with the others, and is known when the server answers", async () => {
    answer = async (urls) => urls.map((url) => (url === A ? { url, ...FOUR_K } : { url }))
    const heard = vi.fn()
    onStoredImageSizes(heard)
    expect(storedImageSizeOf(A)).toBeUndefined()
    expect(storedImageSizeOf(B)).toBeUndefined()
    expect(storedImageSizeOf(A)).toBeUndefined()
    expect(asked).toEqual([])
    await vi.advanceTimersByTimeAsync(50)
    expect(asked).toEqual([[A, B]])
    expect(heard).toHaveBeenCalledTimes(1)
    expect(storedImageSizeOf(A)).toEqual(FOUR_K)
    // Answered as not known: never asked again in this session.
    expect(storedImageSizeOf(B)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(storedImageSizeOf(B)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(50)
    expect(asked).toEqual([[A, B]])
  })

  it("takes from an answer only the addresses it asked about, and only whole sizes", async () => {
    answer = async () => [{ url: B, ...FOUR_K }, { url: A, width: 0, height: 10 }, null as never, { url: A, width: 12.5, height: 3 }]
    storedImageSizeOf(A)
    await vi.advanceTimersByTimeAsync(50)
    expect(knownStoredImageSize(A)).toBeUndefined()
    expect(knownStoredImageSize(B)).toBeUndefined()
  })

  it("asks at most the route's limit at once", async () => {
    for (let i = 0; i < STORED_IMAGE_LOOKUP_BATCH + 5; i++) storedImageSizeOf(`https://cdn.example.com/q${i}.png`)
    await vi.advanceTimersByTimeAsync(200)
    expect(asked.map((batch) => batch.length)).toEqual([STORED_IMAGE_LOOKUP_BATCH, 5])
  })

  it("a lookup that fails leaves it not known and asks again only after a pause", async () => {
    answer = async () => {
      throw new Error("offline")
    }
    expect(storedImageSizeOf(A)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(50)
    storedImageSizeOf(A)
    await vi.advanceTimersByTimeAsync(50)
    expect(asked).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(60_000)
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    storedImageSizeOf(A)
    await vi.advanceTimersByTimeAsync(50)
    expect(asked).toHaveLength(2)
    expect(storedImageSizeOf(A)).toEqual(FOUR_K)
  })

  it("asks nothing for what is no web address, or with no way to ask", async () => {
    for (const url of ["", "blob:https://app/1", "data:image/png;base64,AAAA", "/local.png"]) expect(storedImageSizeOf(url)).toBeUndefined()
    setStoredImageSizeFetcher(null)
    expect(storedImageSizeOf(A)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(200)
    expect(asked).toEqual([])
  })
})

describe("how long an answer is kept", () => {
  const job = (n: number) => `https://cdn.example.com/images/job-${n}.png`

  it("a direct upload's address is written once; every other stored address can be written again", () => {
    expect(isWrittenOnceAddress(A)).toBe(true)
    expect(isWrittenOnceAddress("https://cdn.example.com/uploads/0b0e7c1e-6d0a-4c57-9a55-0d3d3f6f6a01.jpg")).toBe(true)
    for (const url of [
      JOB,
      "https://cdn.example.com/images/5c9f1d0e-2b3a-4c4d-8e5f-6a7b8c9d0e1f-v1.png",
      // A keyed large upload sits under its owner (`uploads/<video|audio>/<user id>/<id>`), its poster beside it.
      "https://cdn.example.com/uploads/video/0b0e7c1e-6d0a-4c57-9a55-0d3d3f6f6a01/7f1d2c3b-4a5e-4f60-8b7a-9c0d1e2f3a4b.mp4",
      "https://cdn.example.com/uploads/video/0b0e7c1e-6d0a-4c57-9a55-0d3d3f6f6a01/7f1d2c3b-4a5e-4f60-8b7a-9c0d1e2f3a4b_thumb.png",
      // An id that is not a random one.
      "https://cdn.example.com/uploads/images/0b0e7c1e-6d0a-5c57-9a55-0d3d3f6f6a01.png",
      "https://cdn.example.com/templates/t1/cover.png",
      `${A}?v=2`,
      `${A}#x`,
      "https://cdn.example.com/uploads/images/photo.png",
    ]) expect(isWrittenOnceAddress(url), url).toBe(false)
  })

  it("a direct upload's size is kept for the session and never asked again", async () => {
    noteStoredImages({ url: A, ...FOUR_K })
    expect(storedImageSizeOf(A)).toEqual(FOUR_K)
    await vi.advanceTimersByTimeAsync(10 * REWRITABLE_SIZE_KEPT_MS)
    expect(storedImageSizeOf(A)).toEqual(FOUR_K)
    expect(asked).toEqual([])
  })

  it("nothing is asked for an address no estimate reads, however many finish and however long the page stays open", async () => {
    const heard = vi.fn()
    onStoredImageSizes(heard)
    for (let i = 0; i < 300; i++) noteJobStoredImages({ storedImages: [{ url: job(i), width: 1024, height: 768 }] })
    const told = heard.mock.calls.length
    await vi.advanceTimersByTimeAsync(20 * REWRITABLE_SIZE_KEPT_MS)
    expect(asked).toEqual([])
    // Nobody read them, so nobody is told their time is up either.
    expect(heard.mock.calls.length).toBe(told)
    // Past its time a size is not known, and asking nothing leaves it so.
    expect(knownStoredImageSize(job(0))).toBeUndefined()
    expect(asked).toEqual([])
  })

  it("past its time a size is not trusted, and is asked again only by the estimate that reads it", async () => {
    const heard = vi.fn()
    onStoredImageSizes(heard)
    for (let i = 0; i < 300; i++) noteJobStoredImages({ storedImages: [{ url: job(i), width: 1024, height: 768 }] })
    // One figure on screen reads two of them.
    expect(storedImageSizeOf(job(1))).toEqual({ width: 1024, height: 768 })
    expect(storedImageSizeOf(job(2))).toEqual({ width: 1024, height: 768 })
    heard.mockClear()
    // The files were written again, larger.
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS - 1_000)
    expect(heard).not.toHaveBeenCalled()
    expect(storedImageSizeOf(job(1))).toEqual({ width: 1024, height: 768 })
    // Their time is up: the listener is told once, and nothing was asked by the clock.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(asked).toEqual([])
    // The figure is computed again: its readings answer "not known" and ask, together and once.
    expect(storedImageSizeOf(job(1))).toBeUndefined()
    expect(storedImageSizeOf(job(2))).toBeUndefined()
    expect(storedImageSizeOf(job(1))).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[job(1), job(2)]])
    expect(heard).toHaveBeenCalledTimes(2)
    expect(storedImageSizeOf(job(1))).toEqual(FOUR_K)
    // Over a long session: one request per reading round, never one per kept address.
    for (let round = 0; round < 10; round++) {
      await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
      storedImageSizeOf(job(1))
      await vi.advanceTimersByTimeAsync(100)
      storedImageSizeOf(job(1))
    }
    expect(asked.length).toBe(11)
    expect(asked.slice(1).every((urls) => urls.length === 1 && urls[0] === job(1))).toBe(true)
  })

  it("a re-ask that confirms the same size tells the listener, since the figure had gone to not known", async () => {
    const heard = vi.fn()
    noteStoredImages({ url: JOB, ...FOUR_K })
    storedImageSizeOf(JOB)
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
    onStoredImageSizes(heard)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
  })

  it("is dropped when the server no longer knows the file, and stays not known while the lookup fails", async () => {
    noteStoredImages({ url: JOB, ...FOUR_K })
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB]])
    expect(knownStoredImageSize(JOB)).toBeUndefined()

    forgetStoredImageSizes()
    asked = []
    answer = async () => {
      throw new Error("offline")
    }
    noteStoredImages({ url: JOB, ...FOUR_K })
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    // Asked once; not again until the pause is over.
    expect(asked).toEqual([[JOB]])
  })

  it("a lookup's answer stands over a stamp noted while it was on its way", async () => {
    let release: (answers: readonly StoredImageSizeAnswer[]) => void = () => {}
    answer = () => new Promise((resolve) => { release = resolve })
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB]])
    // Meanwhile saved output is read: its stamp fills the address for now.
    noteJobStoredImages({ storedImages: [{ url: JOB, width: 1024, height: 768 }] })
    expect(knownStoredImageSize(JOB)).toEqual({ width: 1024, height: 768 })
    // The server's reading of the file as it is now replaces it.
    release([{ url: JOB, ...FOUR_K }])
    await vi.advanceTimersByTimeAsync(0)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
    // And a "not known" on its way removes a stamp noted meanwhile.
    forgetStoredImageSizes()
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    noteStoredImages({ url: JOB, ...FOUR_K })
    release([{ url: JOB }])
    await vi.advanceTimersByTimeAsync(0)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
  })

  it("an answer still replaces a size recorded before it was asked", async () => {
    noteStoredImages({ url: JOB, width: 1024, height: 768 })
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
  })
})

describe("a stamp noted again, answers out of order, and lookups that did not answer", () => {
  const SMALL = { width: 1024, height: 768 }
  const LOOKUP_PAUSE_MS = 60_000

  it("noted again at the same size after an estimate read it: its time is not renewed, and the listener is still told when it is up", async () => {
    const heard = vi.fn()
    noteJobStoredImages({ storedImages: [{ url: JOB, ...SMALL }] })
    expect(storedImageSizeOf(JOB)).toEqual(SMALL)
    onStoredImageSizes(heard)
    // The saved output is read again and again (a poll, a reload, a reconcile): the same stamp each time.
    for (let i = 1; i <= 5; i++) {
      await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS / 6)
      noteJobStoredImages({ storedImages: [{ url: JOB, ...SMALL }] })
      noteStoredImages({ url: JOB, ...SMALL })
    }
    expect(heard).not.toHaveBeenCalled()
    expect(knownStoredImageSize(JOB)).toEqual(SMALL)
    // Two minutes after the FIRST note, on an idle canvas: told once, and the size is not known.
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS / 6)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    // The same stamp does not bring it back; only the server's reading of the file does.
    noteJobStoredImages({ storedImages: [{ url: JOB, ...SMALL }] })
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
    // Nor does the old stamp replace what the server read since.
    noteJobStoredImages({ storedImages: [{ url: JOB, ...SMALL }] })
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
    // Nor does any other stamp: nothing tells a new one from an older one read again.
    noteJobStoredImages({ storedImages: [{ url: JOB, width: 2048, height: 2048 }] })
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
  })

  it("a saved stamp never beats a lookup: not one noted first after it, not a second one, and none renews a lookup's time", async () => {
    // A fresh page: the estimate reads the address and the server answers the large size.
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
    // Then saved output is read for the first time, with a smaller size from before.
    noteJobStoredImages({ storedImages: [{ url: JOB, ...SMALL }] })
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
    // A stamp of the very size the lookup answered is no new reading: the time is the lookup's.
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS - 1_000)
    noteStoredImages({ url: JOB, ...FOUR_K })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    // Past its time no stamp fills it either: only another lookup does.
    noteStoredImages({ url: JOB, ...SMALL })
    noteStoredImages({ url: JOB, ...FOUR_K })
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    // Nor an address the server answered as not known.
    answer = async (urls) => urls.map((url) => ({ url }))
    storedImageSizeOf(B)
    await vi.advanceTimersByTimeAsync(100)
    noteStoredImages({ url: B, ...SMALL })
    expect(knownStoredImageSize(B)).toBeUndefined()
  })

  it("once more addresses were decided than are remembered, no stamp fills any: a forgotten address cannot be trusted again", async () => {
    const stamped = (n: number) => `https://cdn.example.com/images/many-${n}.png`
    // The first address: filled by its stamp, and its time runs out.
    noteStoredImages({ url: stamped(0), ...SMALL })
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
    expect(knownStoredImageSize(stamped(0))).toBeUndefined()
    // A long session: more addresses than are remembered, so the first is forgotten.
    for (let i = 1; i <= STORED_IMAGE_SIZES_MAX; i++) noteStoredImages({ url: stamped(i), ...SMALL })
    // Its old stamp, read again, is not trusted a second time.
    noteStoredImages({ url: stamped(0), ...SMALL })
    expect(knownStoredImageSize(stamped(0))).toBeUndefined()
    // Nor is a stamp for an address never seen: it could be a forgotten one.
    noteStoredImages({ url: JOB, ...SMALL })
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    // Lookups still answer.
    answer = async (urls) => urls.map((url) => ({ url, ...FOUR_K }))
    storedImageSizeOf(stamped(0))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(stamped(0))).toEqual(FOUR_K)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
  })

  it("each lookup that did not answer has its own pause: a later failure's address is read again when its pause is over", async () => {
    const heard = vi.fn()
    onStoredImageSizes(heard)
    answer = async (urls) => urls.map((url) => ({ url, retry: true }))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    // Half a pause later another address fails.
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS / 2)
    const other = "https://cdn.example.com/images/other-job.png"
    storedImageSizeOf(other)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [other]])
    // The first pause ends: told; the first address is asked again, the second is still inside its own pause.
    answer = async (urls) => urls.map((url) => ({ url, ...SMALL }))
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS / 2)
    expect(heard).toHaveBeenCalledTimes(1)
    storedImageSizeOf(JOB)
    storedImageSizeOf(other)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [other], [JOB]])
    heard.mockClear()
    // The second pause ends: told again, and now its address is asked.
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS / 2)
    expect(heard).toHaveBeenCalledTimes(1)
    storedImageSizeOf(other)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [other], [JOB], [other]])
    expect(storedImageSizeOf(other)).toEqual(SMALL)
  })

  it.each([
    ["leaves an address out", (urls: readonly string[]) => urls.filter((url) => url !== JOB).map((url) => ({ url, ...FOUR_K }))],
    ["is no list", () => ({ data: "nothing" }) as unknown as StoredImageSizeAnswer[]],
    ["is empty", () => []],
  ] as const)("an answer that %s: the address is not known, is asked again after the pause, and the figure is told", async (_name, reply) => {
    const heard = vi.fn()
    answer = async (urls) => reply(urls)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    onStoredImageSizes(heard)
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS)
    expect(heard).toHaveBeenCalledTimes(1)
    answer = async (urls) => urls.map((url) => ({ url, ...SMALL }))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [JOB]])
    expect(storedImageSizeOf(JOB)).toEqual(SMALL)
  })

  it("a lookup that never answers is ended: its request is aborted, the figure is told after the pause, and a late answer is not taken", async () => {
    const heard = vi.fn()
    let release: (answers: readonly StoredImageSizeAnswer[]) => void = () => {}
    let signal: AbortSignal | undefined
    setStoredImageSizeFetcher((urls, s) => {
      asked.push([...urls])
      signal = s
      return new Promise((resolve) => { release = resolve })
    })
    onStoredImageSizes(heard)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(signal?.aborted).toBe(true)
    // What it answers now is of a file read long ago: not taken.
    release([{ url: JOB, ...SMALL }])
    await vi.advanceTimersByTimeAsync(0)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    expect(heard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS)
    expect(heard).toHaveBeenCalledTimes(1)
    // The next reading asks again.
    setStoredImageSizeFetcher(async (urls) => {
      asked.push([...urls])
      return urls.map((url) => ({ url, ...FOUR_K }))
    })
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [JOB]])
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
    expect(LOOKUP_TIMEOUT_MS).toBeGreaterThan(5_000)
    expect(LOOKUP_TIMEOUT_MS).toBeLessThan(LOOKUP_PAUSE_MS)
  })

  it("a lookup's answer for a size an estimate read keeps the notice: the listener is told when the new time is up", async () => {
    const heard = vi.fn()
    answer = async (urls) => urls.map((url) => ({ url, ...SMALL }))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(JOB)).toEqual(SMALL)
    onStoredImageSizes(heard)
    await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
  })

  it("a slow lookup's answer does not bring back a size a later lookup answered as not known", async () => {
    const releases: Array<(answers: readonly StoredImageSizeAnswer[]) => void> = []
    answer = () => new Promise((resolve) => { releases.push(resolve) })
    // The first lookup hangs past the pause; the address is read again and asked again.
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS + 100)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [JOB]])
    // The later lookup answers first: the file is gone.
    releases[1]!([{ url: JOB }])
    await vi.advanceTimersByTimeAsync(0)
    // Then the earlier one lands with the size the file had.
    releases[0]!([{ url: JOB, ...SMALL }])
    await vi.advanceTimersByTimeAsync(0)
    expect(knownStoredImageSize(JOB)).toBeUndefined()
    expect(storedImageSizeOf(JOB)).toBeUndefined()
  })

  it("a slow lookup's size does not replace a later lookup's size either", async () => {
    const releases: Array<(answers: readonly StoredImageSizeAnswer[]) => void> = []
    answer = () => new Promise((resolve) => { releases.push(resolve) })
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS + 100)
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    releases[1]!([{ url: JOB, ...FOUR_K }])
    await vi.advanceTimersByTimeAsync(0)
    releases[0]!([{ url: JOB, ...SMALL }])
    await vi.advanceTimersByTimeAsync(0)
    expect(storedImageSizeOf(JOB)).toEqual(FOUR_K)
  })

  it("a size the server could not read this time is asked again after the pause, and a figure on screen is told to read again", async () => {
    const heard = vi.fn()
    onStoredImageSizes(heard)
    answer = async (urls) => urls.map((url) => ({ url, retry: true }))
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB]])
    // Inside the pause nothing is asked again, however often it is read.
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS / 2)
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB]])
    expect(heard).not.toHaveBeenCalled()
    // The pause is over: told once; the reading that follows asks, and this time the server reads it.
    answer = async (urls) => urls.map((url) => ({ url, ...SMALL }))
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS / 2)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB], [JOB]])
    expect(storedImageSizeOf(JOB)).toEqual(SMALL)
  })

  it("a lookup that could not be made is asked again the same way, and an idle page with nothing read asks nothing", async () => {
    const heard = vi.fn()
    onStoredImageSizes(heard)
    answer = async () => {
      throw new Error("offline")
    }
    expect(storedImageSizeOf(JOB)).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toEqual([[JOB]])
    await vi.advanceTimersByTimeAsync(LOOKUP_PAUSE_MS)
    expect(heard).toHaveBeenCalledTimes(1)
    // Nothing reads it now: nothing is asked and nobody is told again.
    await vi.advanceTimersByTimeAsync(10 * LOOKUP_PAUSE_MS)
    expect(asked).toEqual([[JOB]])
    expect(heard).toHaveBeenCalledTimes(1)
    // A reading asks again.
    answer = async (urls) => urls.map((url) => ({ url, ...SMALL }))
    storedImageSizeOf(JOB)
    await vi.advanceTimersByTimeAsync(100)
    expect(storedImageSizeOf(JOB)).toEqual(SMALL)
  })
})

