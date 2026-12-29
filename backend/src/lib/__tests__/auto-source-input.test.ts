// @test-watches backend/src/lib/auto-source-input.ts
import { beforeEach, describe, expect, it, vi } from "vitest"
import sharp from "sharp"
import { mkdtemp, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * The picture an edit follows the size of, on a model whose "auto" renders
 * its source at the source's own size (decided 2026-12-27): stored on this
 * install first, then read from the stored bytes, so the size priced is the
 * size of the bytes the provider is sent.
 */
const mocks = vi.hoisted(() => ({
  copyOutsideInput: vi.fn(),
  inspectOutsideInput: vi.fn(),
  probeImageDisplaySize: vi.fn(),
  fetchOwnMedia: vi.fn(),
}))
vi.mock("../outside-input-copy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../outside-input-copy.js")>()),
  copyOutsideInput: mocks.copyOutsideInput,
  inspectOutsideInput: mocks.inspectOutsideInput,
}))
vi.mock("../image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../image-source-size.js")>()),
  probeImageDisplaySize: mocks.probeImageDisplaySize,
}))
vi.mock("../fetch-own-media.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../fetch-own-media.js")>()),
  fetchOwnMedia: mocks.fetchOwnMedia,
}))

import {
  AUTO_SOURCE_MAX_BYTES,
  AUTO_SOURCE_BUSY_WAITS_MS,
  autoSourceForSend,
  autoSourceRefusal,
  storeAutoSourceWaiting,
  autoSourceSent,
  autoSourceStamp,
  localImageSize,
  ownImageSize,
  runFollowsSourceSize,
  storeAutoSource,
} from "../auto-source-input.js"
import { OutsideInputBusyError, OutsideInputInspectRefusedError, OutsideInputTooLargeError, OutsideInputWrongKindError } from "../outside-input-copy.js"
import { DeterministicJobError } from "../deterministic-job-error.js"
import { LinkImportsDisabledError } from "../link-imports.js"

const I2I = "ideogram-4-6-dev-i2i"
const OWN = "https://cdn.example.com/a/b.png"
const COPY = "https://cdn.example.com/tmp/provider-input/outside-input-1.png"
const OUTSIDE = "https://pictures.example.org/p.png"
const png = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#fff" } }).png().toBuffer()
const signal = new AbortController().signal

beforeEach(() => {
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.resetAllMocks()
})

describe("which runs follow the source's size", () => {
  it("an edit on auto, or with no ratio, of a model that renders its source at its own size", () => {
    expect(runFollowsSourceSize(I2I, "auto")).toBe(true)
    expect(runFollowsSourceSize(I2I, undefined)).toBe(true)
    expect(runFollowsSourceSize(I2I, "")).toBe(true)
    expect(runFollowsSourceSize(I2I, "3:4")).toBe(false)
    expect(runFollowsSourceSize("ideogram-4-6-dev", "auto")).toBe(false)
    expect(runFollowsSourceSize("flux-3-klein-i2i", "auto")).toBe(false)
    expect(runFollowsSourceSize(undefined, "auto")).toBe(false)
  })
})

describe("storing the source first", () => {
  it("an outside picture is copied under the image cap and read from the copy's own bytes", async () => {
    mocks.copyOutsideInput.mockResolvedValue({ url: COPY, bytes: 10, copied: true, inspected: { width: 1024, height: 768 } })
    expect(await storeAutoSource(OUTSIDE, { userId: "u1", jobId: "j1" })).toEqual({ url: COPY, size: { width: 1024, height: 768 }, copied: true })
    expect(mocks.copyOutsideInput).toHaveBeenCalledWith(OUTSIDE, expect.objectContaining({ kind: "image", maxBytes: AUTO_SOURCE_MAX_BYTES, userId: "u1", jobId: "j1", inspect: localImageSize }))
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalled()
  })

  it("a picture already stored here is not copied: its stored address, read from its header", async () => {
    mocks.copyOutsideInput.mockResolvedValue({ url: OWN, bytes: 10, copied: false })
    mocks.probeImageDisplaySize.mockResolvedValue({ width: 3000, height: 4000 })
    expect(await storeAutoSource(`${OWN}?v=2`, { userId: "u1" })).toEqual({ url: OWN, size: { width: 3000, height: 4000 }, copied: false })
    expect(mocks.probeImageDisplaySize).toHaveBeenCalledWith(OWN)
  })

  it("a quote reads the same way and stores nothing", async () => {
    mocks.inspectOutsideInput.mockResolvedValue({ bytes: 10, outside: true, inspected: { width: 800, height: 600 } })
    expect(await storeAutoSource(OUTSIDE, { userId: "u1", quote: true })).toEqual({ url: OUTSIDE, size: { width: 800, height: 600 }, copied: false })
    expect(mocks.copyOutsideInput).not.toHaveBeenCalled()
  })

  it("a stored picture whose header says nothing is decoded whole; one nothing reads is refused", async () => {
    mocks.copyOutsideInput.mockResolvedValue({ url: OWN, bytes: 10, copied: false })
    mocks.probeImageDisplaySize.mockResolvedValue(undefined)
    const bytes = await png(640, 480)
    mocks.fetchOwnMedia.mockResolvedValue(new Response(new Uint8Array(bytes), { status: 200 }))
    expect((await storeAutoSource(OWN, { userId: "u1" })).size).toEqual({ width: 640, height: 480 })
    mocks.fetchOwnMedia.mockResolvedValue(new Response("not a picture", { status: 200 }))
    const refused = await storeAutoSource(OWN, { userId: "u1" }).catch((e: unknown) => e)
    expect(autoSourceRefusal(refused)).toMatchObject({ status: 400, code: "input_refused" })
    expect(autoSourceRefusal(refused)!.message).not.toMatch(/again/i)
  })
})

describe("reading a size from bytes in hand", () => {
  it("a local file: its header, else the whole picture decoded, in the shape it is displayed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "auto-source-test-"))
    try {
      const plain = join(dir, "a.png")
      await writeFile(plain, await png(300, 200))
      expect(await localImageSize(plain, signal)).toEqual({ width: 300, height: 200 })
      // A WebP that carries EXIF ahead of its frame: the header reader may not reach the size.
      const webp = join(dir, "b.webp")
      await writeFile(webp, await sharp({ create: { width: 500, height: 300, channels: 3, background: "#000" } }).withExif({ IFD0: { ImageDescription: "x".repeat(4000) } }).webp().toBuffer())
      expect(await localImageSize(webp, signal)).toEqual({ width: 500, height: 300 })
      const turned = join(dir, "c.jpg")
      await writeFile(turned, await sharp({ create: { width: 400, height: 100, channels: 3, background: "#000" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer())
      expect(await localImageSize(turned, signal)).toEqual({ width: 100, height: 400 })
      const junk = join(dir, "d.png")
      await writeFile(junk, "not a picture")
      await expect(localImageSize(junk, signal)).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("a stored file: one header read, then the decode", async () => {
    mocks.probeImageDisplaySize.mockResolvedValue({ width: 10, height: 20 })
    expect(await ownImageSize(OWN)).toEqual({ width: 10, height: 20 })
    expect(mocks.fetchOwnMedia).not.toHaveBeenCalled()
    mocks.probeImageDisplaySize.mockResolvedValue(undefined)
    mocks.fetchOwnMedia.mockResolvedValue(new Response("busy", { status: 503 }))
    expect(await ownImageSize(OWN)).toBeUndefined()
  })
})

describe("what a refusal says", () => {
  it("each of the copy's refusals, before anything is held", () => {
    expect(autoSourceRefusal(new OutsideInputTooLargeError(AUTO_SOURCE_MAX_BYTES))).toMatchObject({ status: 400, code: "input_too_large" })
    expect(autoSourceRefusal(new OutsideInputWrongKindError("image"))).toMatchObject({ status: 400, code: "input_wrong_kind" })
    expect(autoSourceRefusal(new OutsideInputInspectRefusedError(new Error("x")))).toMatchObject({ status: 400, code: "input_refused" })
    expect(autoSourceRefusal(new LinkImportsDisabledError())).toMatchObject({ status: 403 })
    expect(autoSourceRefusal(new Error("boom"))).toBeUndefined()
  })
})

describe("the stored copy rides beside the caller's own link", () => {
  it("stamped only when the address sent differs, and read back only for that picture", () => {
    expect(autoSourceStamp(OUTSIDE, COPY)).toEqual({ autoSourceUrl: OUTSIDE, autoSourceStoredUrl: COPY })
    expect(autoSourceStamp(OWN, OWN)).toEqual({})
    const job = autoSourceStamp(OUTSIDE, COPY)
    expect(autoSourceSent(job, OUTSIDE)).toBe(COPY)
    expect(autoSourceSent(job, OWN)).toBe(OWN)
    expect(autoSourceSent({}, OUTSIDE)).toBe(OUTSIDE)
    // A stamp that is not a stored file of this install is never sent.
    expect(autoSourceSent({ autoSourceUrl: OUTSIDE, autoSourceStoredUrl: "https://elsewhere.example.org/x.png" }, OUTSIDE)).toBe(OUTSIDE)
  })
})

describe("at the worker, before the provider is called", () => {
  const ctx = { userId: "u1", jobId: "j1" }
  const run = (url: string | undefined, aspectRatio: unknown = "auto", modelId = I2I) => ({ modelId, aspectRatio, url })

  it("the job's stored copy is what is sent, with nothing copied again", async () => {
    expect(await autoSourceForSend(autoSourceStamp(OUTSIDE, COPY), run(OUTSIDE), ctx)).toBe(COPY)
    expect(mocks.copyOutsideInput).not.toHaveBeenCalled()
  })

  it("a lane that priced without the copy: an outside picture is stored now, in the job's folder", async () => {
    mocks.copyOutsideInput.mockResolvedValue({ url: COPY, bytes: 10, copied: true, inspected: { width: 10, height: 10 } })
    expect(await autoSourceForSend({}, run(OUTSIDE), ctx)).toBe(COPY)
    expect(mocks.copyOutsideInput).toHaveBeenCalledWith(OUTSIDE, expect.objectContaining({ userId: "u1", jobId: "j1" }))
    expect(await autoSourceForSend({}, run(OUTSIDE, undefined), ctx)).toBe(COPY)
  })

  it("nothing is copied for a stored file, a named ratio, another model or no picture", async () => {
    expect(await autoSourceForSend({}, run(OWN), ctx)).toBe(OWN)
    expect(await autoSourceForSend({}, run(OUTSIDE, "3:4"), ctx)).toBe(OUTSIDE)
    expect(await autoSourceForSend({}, run(OUTSIDE, "auto", "flux-3-klein-i2i"), ctx)).toBe(OUTSIDE)
    expect(await autoSourceForSend({}, run(undefined), ctx)).toBeUndefined()
    expect(mocks.copyOutsideInput).not.toHaveBeenCalled()
  })

  it("a refused picture fails the job for good; a busy or failed copy is left to the job's retry", async () => {
    mocks.copyOutsideInput.mockRejectedValue(new OutsideInputWrongKindError("image"))
    await expect(autoSourceForSend({}, run(OUTSIDE), ctx)).rejects.toBeInstanceOf(DeterministicJobError)
    // After its bounded wait (the waits themselves are tested below).
    mocks.copyOutsideInput.mockRejectedValue(new OutsideInputBusyError())
    vi.useFakeTimers()
    try {
      const busy = autoSourceForSend({}, run(OUTSIDE), ctx).catch((e: unknown) => e)
      await vi.runAllTimersAsync()
      expect(await busy).toBeInstanceOf(OutsideInputBusyError)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("the worker asks about the model the request reaches", () => {
  const ctx = { userId: "u1", jobId: "j1" }

  it("a text-to-image id sent with a picture runs on its edit: an entity node or a Reference Board naming ideogram-4-6-dev copies the outside picture", async () => {
    mocks.copyOutsideInput.mockResolvedValue({ url: COPY, bytes: 10, copied: true, inspected: { width: 10, height: 10 } })
    expect(await autoSourceForSend({}, { modelId: "ideogram-4-6-dev", aspectRatio: "auto", url: OUTSIDE }, ctx)).toBe(COPY)
    expect(await autoSourceForSend({}, { modelId: "ideogram-4-6-dev", aspectRatio: undefined, url: OUTSIDE }, ctx)).toBe(COPY)
    expect(mocks.copyOutsideInput).toHaveBeenCalledTimes(2)
  })

  it("a named ratio on the text id copies nothing", async () => {
    expect(await autoSourceForSend({}, { modelId: "ideogram-4-6-dev", aspectRatio: "1:1", url: OUTSIDE }, ctx)).toBe(OUTSIDE)
    expect(mocks.copyOutsideInput).not.toHaveBeenCalled()
  })
})

describe("a busy or slow copy is waited for, within a bound", () => {
  const waits: number[] = []
  const wait = async (ms: number) => { waits.push(ms) }
  beforeEach(() => { waits.length = 0 })

  it("tries again after a wait and answers with the copy", async () => {
    mocks.copyOutsideInput
      .mockRejectedValueOnce(new OutsideInputBusyError())
      .mockRejectedValueOnce(new OutsideInputBusyError())
      .mockResolvedValue({ url: COPY, bytes: 10, copied: true, inspected: { width: 10, height: 10 } })
    expect((await storeAutoSourceWaiting(OUTSIDE, { userId: "u1", jobId: "j1" }, { wait })).url).toBe(COPY)
    expect(waits).toHaveLength(2)
  })

  it("gives up after its last try with the refusal it got", async () => {
    mocks.copyOutsideInput.mockRejectedValue(new OutsideInputBusyError())
    await expect(storeAutoSourceWaiting(OUTSIDE, { userId: "u1", jobId: "j1" }, { wait })).rejects.toBeInstanceOf(OutsideInputBusyError)
    expect(mocks.copyOutsideInput).toHaveBeenCalledTimes(AUTO_SOURCE_BUSY_WAITS_MS.length + 1)
    expect(waits).toEqual([...AUTO_SOURCE_BUSY_WAITS_MS])
  })

  it("a refusal of the picture itself is not tried again", async () => {
    mocks.copyOutsideInput.mockRejectedValue(new OutsideInputWrongKindError("image"))
    await expect(storeAutoSourceWaiting(OUTSIDE, { userId: "u1", jobId: "j1" }, { wait })).rejects.toBeInstanceOf(OutsideInputWrongKindError)
    expect(mocks.copyOutsideInput).toHaveBeenCalledTimes(1)
    expect(waits).toEqual([])
  })
})
