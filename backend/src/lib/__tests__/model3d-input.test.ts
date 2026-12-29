// @test-reads-none reads only the temporary files it writes while it runs
/**
 * A 3D model as a node's input (lib/model3d-input.ts): one GLB file on the
 * deployment's own storage. A stored file is a GLB by its stored name; an
 * outside link goes through the outside-link copy as kind `model`, with a
 * check of its own (the header's stated length is the file's).
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ copy: vi.fn(), inspect: vi.fn(), restricted: vi.fn(), order: [] as string[] }))
vi.mock("../outside-input-copy.js", async () => {
  const actual = await vi.importActual<typeof import("../outside-input-copy.js")>("../outside-input-copy.js")
  return { ...actual, copyOutsideInput: m.copy, inspectOutsideInput: m.inspect }
})
vi.mock("../content-restriction-gate.js", async () => {
  const actual = await vi.importActual<typeof import("../content-restriction-gate.js")>("../content-restriction-gate.js")
  return { ...actual, restrictedInputKey: m.restricted }
})
vi.mock("../own-storage-url.js", () => ({ isOwnStoredFileUrl: (url: string) => url.startsWith("https://cdn.test/") }))

import { LinkImportsDisabledError } from "../link-imports.js"
import { sniffInputType } from "../media-sniff.js"
import { CONTENT_RESTRICTED_MESSAGE } from "../content-restriction-gate.js"
import { glbInputOnStorage, glbInputRefusal, inspectGlbInput, Model3dInputNotGlbError, Model3dInputRestrictedError } from "../model3d-input.js"
import {
  OUTSIDE_INPUT_SIZE_SCALED_DOWNLOAD,
  OutsideInputBusyError,
  OutsideInputFailedError,
  OutsideInputInspectRefusedError,
  OutsideInputTimedOutError,
  OutsideInputTooLargeError,
  OutsideInputUnreadableError,
  OutsideInputWrongKindError,
} from "../outside-input-copy.js"

/** A GLB's 12-byte header and a body: the magic, version 2, and the length it states. */
function glb(bodyBytes: number, statedBytes = 12 + bodyBytes): Buffer {
  const head = Buffer.alloc(12)
  head.write("glTF", 0, "latin1")
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(statedBytes, 8)
  return Buffer.concat([head, Buffer.alloc(bodyBytes, 1)])
}

const OPTS = { userId: "user-1", maxBytes: 1000 }
let dir = ""
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "model3d-input-test-")) })
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })
beforeEach(() => {
  m.order.length = 0
  m.copy.mockReset().mockImplementation(async () => { m.order.push("copy"); return { url: "https://cdn.test/models/j.glb", bytes: 500, copied: false } })
  m.inspect.mockReset().mockImplementation(async () => { m.order.push("inspect"); return { bytes: 500, outside: false } })
  m.restricted.mockReset().mockImplementation(async () => { m.order.push("restricted"); return null })
})

describe("the caller's own link is asked of the content restrictions before anything is read or copied", () => {
  // A link spelled so that it reads as an outside one would otherwise be
  // fetched and stored again under a new address, which no restriction names.
  it("asks about the link as it was given, for its caller, ahead of the copy and of a quote's read", async () => {
    await glbInputOnStorage("https://files.test/a.glb", OPTS)
    expect(m.restricted).toHaveBeenCalledWith({ url: "https://files.test/a.glb" }, { userId: "user-1" })
    expect(m.order).toEqual(["restricted", "copy"])
    m.order.length = 0
    await inspectGlbInput("https://files.test/a.glb", OPTS)
    expect(m.order).toEqual(["restricted", "inspect"])
  })

  it.each([
    ["a run", (url: string) => glbInputOnStorage(url, OPTS)],
    ["a run in a job's scratch folder", (url: string) => glbInputOnStorage(url, { ...OPTS, jobId: "job-1" })],
    ["a quote", (url: string) => inspectGlbInput(url, OPTS)],
  ])("%s of a restricted file is refused with the one sentence, and nothing is read, copied or stored", async (_name, bring) => {
    m.restricted.mockResolvedValue("models/j.glb")
    for (const url of ["https://cdn.test/models/j.glb", "https://proxy.test/file/models/j.glb"]) {
      const err = await bring(url).then(() => undefined, (e: unknown) => e)
      expect(err).toBeInstanceOf(Model3dInputRestrictedError)
      expect((err as Error).message).toBe(CONTENT_RESTRICTED_MESSAGE)
    }
    expect(m.copy).not.toHaveBeenCalled()
    expect(m.inspect).not.toHaveBeenCalled()
  })

  it("is answered as a blocked request, in the one sentence, naming no address", () => {
    expect(glbInputRefusal(new Model3dInputRestrictedError())).toEqual({ status: 422, code: "job_blocked", message: CONTENT_RESTRICTED_MESSAGE })
  })
})

describe("the type of a model file", () => {
  it("reads a GLB from its first bytes, and nothing else as a model", () => {
    expect(sniffInputType(glb(20), "model")).toEqual({ ext: "glb", contentType: "model/gltf-binary" })
    // The first version of the container, a ZIP package, a picture and a text model are not one.
    const v1 = glb(20); v1.writeUInt32LE(1, 4)
    expect(sniffInputType(v1, "model")).toBeUndefined()
    expect(sniffInputType(Buffer.from("PK\u0003\u0004aaaaaaaaaaaa", "latin1"), "model")).toBeUndefined()
    expect(sniffInputType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]), "model")).toBeUndefined()
    expect(sniffInputType(Buffer.from("v 0 0 0\nv 1 1 1\n"), "model")).toBeUndefined()
    expect(sniffInputType(Buffer.from("glTF"), "model")).toBeUndefined()
  })

  it("a GLB is no picture, video or sound", () => {
    for (const kind of ["image", "video", "audio"] as const) expect(sniffInputType(glb(20), kind)).toBeUndefined()
  })

  it("a refusal of the wrong kind names a 3D model file", () => {
    expect(new OutsideInputWrongKindError("model").message).toBe("The file is not a 3D model file (GLB) this step can read.")
    expect(new OutsideInputWrongKindError("image").message).toBe("The file is not an image this step can read.")
    expect(new OutsideInputWrongKindError("video").message).toBe("The file is not a video this step can read.")
    expect(new OutsideInputWrongKindError("audio").message).toBe("The file is not an audio file this step can read.")
  })
})

describe("glbInputOnStorage", () => {
  it("hands a stored GLB to the lane as kind model, capped, in the job's scratch folder", async () => {
    await expect(glbInputOnStorage("https://cdn.test/models/j.glb", { ...OPTS, jobId: "job-1" })).resolves.toEqual({ url: "https://cdn.test/models/j.glb", bytes: 500, copied: false })
    expect(m.copy).toHaveBeenCalledWith("https://cdn.test/models/j.glb", { kind: "model", maxBytes: 1000, userId: "user-1", downloadRate: OUTSIDE_INPUT_SIZE_SCALED_DOWNLOAD, inspect: expect.any(Function), jobId: "job-1" })
  })

  it("answers an outside link's stored copy", async () => {
    m.copy.mockResolvedValue({ url: "https://cdn.test/tmp/provider-input/a.glb", bytes: 900, copied: true, inspected: { statedBytes: 900 } })
    await expect(glbInputOnStorage("https://files.test/chair", OPTS)).resolves.toEqual({ url: "https://cdn.test/tmp/provider-input/a.glb", bytes: 900, copied: true })
  })

  it.each(["usdz", "3mf", "stl", "zip", "png"])("refuses a stored .%s file before storage is asked: a stored model is a GLB by its name", async (ext) => {
    await expect(glbInputOnStorage(`https://cdn.test/models/j.${ext}`, OPTS)).rejects.toBeInstanceOf(Model3dInputNotGlbError)
    await expect(inspectGlbInput(`https://cdn.test/models/j.${ext}`, OPTS)).rejects.toBeInstanceOf(Model3dInputNotGlbError)
    expect(m.copy).not.toHaveBeenCalled()
    expect(m.inspect).not.toHaveBeenCalled()
  })

  it("an outside link needs no file name: its bytes decide", async () => {
    await glbInputOnStorage("https://files.test/download?id=7", OPTS)
    expect(m.copy).toHaveBeenCalledTimes(1)
  })
})

describe("the copy's own check", () => {
  const check = async (bytes: Buffer): Promise<unknown> => {
    await glbInputOnStorage("https://files.test/a.glb", OPTS)
    const inspect = m.copy.mock.calls.at(-1)![1].inspect as (path: string, signal: AbortSignal) => Promise<unknown>
    const path = join(dir, `m-${Math.random().toString(36).slice(2)}.glb`)
    await writeFile(path, bytes)
    return inspect(path, new AbortController().signal)
  }

  it("passes a whole GLB: its header states the file's length", async () => {
    await expect(check(glb(300))).resolves.toEqual({ statedBytes: 312 })
  })

  it("refuses a file cut short, one with bytes after its end, and one too short for a header", async () => {
    await expect(check(glb(300, 9999))).rejects.toBeInstanceOf(Model3dInputNotGlbError)
    await expect(check(glb(300, 100))).rejects.toBeInstanceOf(Model3dInputNotGlbError)
    await expect(check(Buffer.from("glTF"))).rejects.toBeInstanceOf(Model3dInputNotGlbError)
  })
})

describe("inspectGlbInput (a quote)", () => {
  it("runs the same checks and stores nothing", async () => {
    const stop = new AbortController()
    await expect(inspectGlbInput("https://files.test/a.glb", { ...OPTS, signal: stop.signal })).resolves.toEqual({ bytes: 500 })
    expect(m.inspect).toHaveBeenCalledWith("https://files.test/a.glb", { kind: "model", maxBytes: 1000, userId: "user-1", downloadRate: OUTSIDE_INPUT_SIZE_SCALED_DOWNLOAD, inspect: expect.any(Function), signal: stop.signal })
    expect(m.copy).not.toHaveBeenCalled()
  })

})

describe("glbInputRefusal", () => {
  it.each([
    ["a file that is not a GLB", new Model3dInputNotGlbError(), 400, "input_wrong_kind"],
    ["bytes that are not a model's", new OutsideInputWrongKindError("model"), 400, "input_wrong_kind"],
    ["a copy its own check refused", new OutsideInputInspectRefusedError(new Model3dInputNotGlbError()), 400, "input_wrong_kind"],
    ["a file over the cap", new OutsideInputTooLargeError(1000), 400, "input_too_large"],
    ["a link that cannot be read", new OutsideInputUnreadableError(), 400, "input_unreadable"],
    ["outside links turned off", new LinkImportsDisabledError(), 403, "link_imports_disabled"],
    ["too many downloads", new OutsideInputBusyError(), 429, "input_busy"],
    ["a read that took too long", new OutsideInputTimedOutError(), 503, "input_timed_out"],
    ["storage failing", new OutsideInputFailedError(), 503, "input_failed"],
  ])("%s", (_name, err, status, code) => {
    const refusal = glbInputRefusal(err)
    expect(refusal).toMatchObject({ status, code })
    expect(refusal!.message).not.toMatch(/https?:/)
  })

  it("is not a refusal for anything else (a stop is rethrown as it is)", () => {
    expect(glbInputRefusal(new Error("cancelled"))).toBeUndefined()
  })
})
