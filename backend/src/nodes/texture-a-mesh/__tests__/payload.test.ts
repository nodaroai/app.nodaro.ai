// @test-watches backend/src/nodes/texture-a-mesh/*.ts
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, it, expect, vi } from "vitest"

const m = vi.hoisted(() => ({ linkRefusal: vi.fn((): { code: string; message: string } | null => null) }))
vi.mock("@/lib/link-imports.js", () => ({ linkImportRefusal: m.linkRefusal }))

import type { UnitPayloadKit } from "../../kit.js"
import { payload } from "../payload.js"

/** The workflow payload holds the row the route holds for the same settings, reads the model and the photos off their inputs, and refuses what the route refuses before anything is held. */
function kitOf(data: Record<string, unknown>, unitInputs?: Record<string, unknown>): UnitPayloadKit {
  return {
    node: { id: "n1", type: "texture-a-mesh", data },
    data,
    resolvedInputs: { ...(unitInputs ? { unitInputs } : {}) },
    jobId: "job-1",
    usageLogId: "ul-1",
    ffmpegResult: (jobName: string, p: Record<string, unknown>, modelIdentifier = jobName) => ({ jobName, queueName: "video-generation", payload: p, modelIdentifier }),
  } as unknown as UnitPayloadKit
}

const GLB = "https://cdn.test/models/job-0.glb"
const FRONT = "https://media.test/front.png"

describe("texture-a-mesh payload", () => {
  it("the wired model and front photo with the defaults, holding a 4K texture", () => {
    const r = payload(kitOf({}, { model: GLB, front: FRONT }))
    expect(r.jobName).toBe("texture-a-mesh")
    expect(r.modelIdentifier).toBe("texture-a-mesh:4k")
    expect(r.payload).toEqual({ jobId: "job-1", meshUrl: GLB, frontImageUrl: FRONT, textureResolution: "4k", fileFormat: "glb", model: "seed3d-3-mesh-to-texture", usageLogId: "ul-1" })
  })

  it("every wired view under its own key, and the node's settings", () => {
    const r = payload(kitOf(
      { textureResolution: "8k", fileFormat: "fbx", preserveUv: true },
      { model: GLB, front: FRONT, back: "https://media.test/b.png", left: "https://media.test/l.png", right: "https://media.test/r.png", top: "https://media.test/t.png", bottom: "https://media.test/u.png" },
    ))
    expect(r.modelIdentifier).toBe("texture-a-mesh:8k")
    expect(r.payload).toEqual({
      jobId: "job-1", meshUrl: GLB, frontImageUrl: FRONT, backImageUrl: "https://media.test/b.png", leftImageUrl: "https://media.test/l.png", rightImageUrl: "https://media.test/r.png",
      topImageUrl: "https://media.test/t.png", bottomImageUrl: "https://media.test/u.png",
      textureResolution: "8k", fileFormat: "fbx", preserveUv: true, model: "seed3d-3-mesh-to-texture", usageLogId: "ul-1",
    })
  })

  it("the node's own link when no model is wired, and the wired model ahead of it", () => {
    expect(payload(kitOf({ meshUrl: "https://files.test/chair.glb" }, { front: FRONT })).payload.meshUrl).toBe("https://files.test/chair.glb")
    expect(payload(kitOf({ meshUrl: "https://files.test/chair.glb" }, { model: GLB, front: FRONT })).payload.meshUrl).toBe(GLB)
  })

  it("an outside link is handed on as it was given: nothing is fetched, and no stored copy can ride in from the node's data", () => {
    const r = payload(kitOf({ meshUrl: "https://files.test/chair.glb", meshStoredUrl: "https://cdn.test/models/someone-elses.glb" }, { front: FRONT }))
    expect(r.payload.meshUrl).toBe("https://files.test/chair.glb")
    expect(r.payload).not.toHaveProperty("meshStoredUrl")
  })

  it("a deployment that fetches no outside link fails the node with its sentence, before anything is held", () => {
    m.linkRefusal.mockReturnValueOnce({ code: "link_imports_disabled", message: "Links to outside content are turned off here." })
    expect(() => payload(kitOf({ meshUrl: "https://files.test/chair.glb" }, { front: FRONT }))).toThrow("Links to outside content are turned off here.")
    expect(m.linkRefusal).toHaveBeenCalledWith("https://files.test/chair.glb")
  })

  it("a server run's own `quality` on the node changes neither the model nor the row held", () => {
    const r = payload(kitOf({ quality: "draft", textureResolution: "8k" }, { model: GLB, front: FRONT }))
    expect(r.modelIdentifier).toBe("texture-a-mesh:8k")
    expect(r.payload).not.toHaveProperty("quality")
  })

  it.each([
    ["no model at all", {}, { front: FRONT }, /Connect a 3D model \(a GLB file\)/],
    ["a model input wired to a node that made a package, or nothing", {}, { model: "", front: FRONT }, /holds no GLB file/],
    ["a wired USDZ model", {}, { model: "https://cdn.test/models/job-0.usdz", front: FRONT }, /USDZ files cannot be textured/],
    ["a wired STL model", {}, { model: "https://cdn.test/models/job-0.stl", front: FRONT }, /STL files cannot be textured/],
    ["a link to a ZIP package", { meshUrl: "https://cdn.test/models/job-0.zip" }, { front: FRONT }, /ZIP files cannot be textured/],
    ["a link that is not a web address", { meshUrl: "chair.glb" }, { front: FRONT }, /must be a link to a GLB file/],
    ["no front photo", {}, { model: GLB, back: "https://media.test/b.png" }, /Connect a front photo/],
    ["a view wired to nothing", {}, { model: GLB, front: FRONT, left: "" }, /left photo is wired, but its input made no picture/],
    ["a view wired to text", {}, { model: GLB, front: FRONT, top: "a chair" }, /top photo is wired to something that is not a picture/],
    ["a texture size the model does not make", { textureResolution: "2k" }, { model: GLB, front: FRONT }, /texture size must be 4k or 8k/i],
    ["a file format the model does not make", { fileFormat: "ply" }, { model: GLB, front: FRONT }, /file format must be one of/i],
    ["STL as the file format", { fileFormat: "stl" }, { model: GLB, front: FRONT }, /STL files carry no texture/],
    ["a UV setting that is neither on nor off", { preserveUv: "maybe" }, { model: GLB, front: FRONT }, /must be on or off/],
  ])("%s fails the node with the route's sentence, before anything is held", (_name, data, inputs, message) => {
    expect(() => payload(kitOf(data, inputs))).toThrow(message)
  })
})

// The hold comes before any fetch (decided 2026-12-28). A workflow run reaches
// the reservation through payload.ts alone, and a request through quote.ts and
// route.ts: none of them may load what copies a link. The copy lives in
// worker.ts, which runs off the queue, after the hold.
describe("nothing ahead of the hold can fetch a link", () => {
  const here = join(dirname(fileURLToPath(import.meta.url)), "..")
  const read = (name: string) => readFileSync(join(here, name), "utf8")
  it.each(["payload.ts", "route.ts", "quote.ts"])("%s names no copy and no download", (name) => {
    expect(read(name)).not.toMatch(/glbInputOnStorage|outside-input-copy|copyOutsideInput|safeFetch|downloadFile|uploadToR2/)
  })
  it("payload.ts imports nothing that can reach the network: the rules, the model key, the link-import switch (a setting read, no fetch) and types", () => {
    const imports = [...read("payload.ts").matchAll(/from "([^"]+)"/g)].map((m) => m[1])
    expect(imports.sort()).toEqual(["../../lib/link-imports.js", "../../providers/kie/models.js", "../kit.js", "./descriptor.generated.js", "@nodaro/render-rules"].sort())
  })
  it("the copy is the worker's", () => {
    expect(read("worker.ts")).toMatch(/glbInputOnStorage\(/)
  })
})
