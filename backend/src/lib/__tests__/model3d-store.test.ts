// @test-reads-none reads only the temporary files the store writes while it runs
import { randomBytes } from "node:crypto"
import { mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildGlb, MINIMAL_GLTF } from "./glb-fixture.js"
import { buildZip, type ZipFixtureEntry } from "./zip-fixture.js"

const m = vi.hoisted(() => ({
  body: Buffer.alloc(0) as Buffer,
  fetchError: undefined as Error | undefined,
  fetched: [] as Array<{ url: string; maxBytes: number; label: string; rate: unknown }>,
  uploads: [] as Array<{ bytes: Buffer; jobId: string; format: string; userId: string | undefined }>,
  uploadError: undefined as Error | undefined,
}))

vi.mock("../safe-fetch-bytes.js", () => ({
  PublicDownloadTooLargeError: class PublicDownloadTooLargeError extends Error {},
  boundedPublicChunks: async function* (url: string, options: { maxBytes: number; label: string; rate: unknown }) {
    m.fetched.push({ url, maxBytes: options.maxBytes, label: options.label, rate: options.rate })
    if (m.fetchError) throw m.fetchError
    // In pieces, as a real body arrives.
    for (let at = 0; at < m.body.length; at += 1000) yield m.body.subarray(at, at + 1000)
  },
}))
vi.mock("../storage.js", () => ({
  uploadModelFileToR2: async (filePath: string, jobId: string, format: string, userId?: string) => {
    if (m.uploadError) throw m.uploadError
    m.uploads.push({ bytes: await readFile(filePath), jobId, format, userId })
    return `https://cdn.test/models/${jobId}.${format === "obj" || format === "fbx" || format === "usd" ? "zip" : format}`
  },
}))

import { DEFAULT_DOWNLOAD_LIMITS } from "../transfer-watchdog.js"
import { isDeterministicJobError } from "../deterministic-job-error.js"
import { MODEL3D_ARCHIVE_MAX_BYTES } from "../model3d-archive.js"
import { storeModel3dPackage } from "../model3d-store.js"
import { extractZipEntry, readZipDirectory } from "../zip-archive.js"

const SOURCE = "https://provider.test/result/model.zip"
const pack = (entries: readonly ZipFixtureEntry[]) => { m.body = buildZip(entries) }
/** A stored package's files, read back through the reader: names in order, bytes as hex. */
async function unpacked(bytes: Buffer): Promise<Array<{ name: string; data: string }>> {
  const dir = await mkdtemp(join(tmpdir(), "model3d-readback-"))
  try {
    const path = join(dir, "a.zip")
    await writeFile(path, bytes)
    const file = await open(path, "r")
    try {
      const archive = await readZipDirectory(file, bytes.length, { maxEntries: 64 })
      const out: Array<{ name: string; data: string }> = []
      for (const [i, entry] of archive.entries.entries()) {
        if (entry.isDirectory) { out.push({ name: entry.name, data: "" }); continue }
        const dest = join(dir, `e${i}`)
        await extractZipEntry(file, archive, entry, dest)
        out.push({ name: entry.name, data: (await readFile(dest)).toString("hex") })
      }
      return out
    } finally {
      await file.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Where a ZIP's entry headers disagree with its directory, or its bytes are not exactly its entries, directory and end record. */
function layoutProblems(zip: Buffer): string[] {
  const problems: string[] = []
  const end = zip.length - 22
  if (zip.readUInt32LE(end) !== 0x06054b50) return ["no end record at the end (a comment, or trailing bytes)"]
  const count = zip.readUInt16LE(end + 10)
  const directorySize = zip.readUInt32LE(end + 12)
  const directoryOffset = zip.readUInt32LE(end + 16)
  if (directoryOffset + directorySize !== end) problems.push("bytes between the directory and the end record")
  let at = directoryOffset
  let expected = 0
  for (let n = 0; n < count; n++) {
    const nameLength = zip.readUInt16LE(at + 28)
    const name = zip.subarray(at + 46, at + 46 + nameLength)
    const local = zip.readUInt32LE(at + 42)
    if (local !== expected) problems.push(`${name}: starts at ${local}, the bytes before it end at ${expected}`)
    if (zip.readUInt32LE(local) !== 0x04034b50) problems.push(`${name}: no header`)
    if (!zip.subarray(local + 30, local + 30 + zip.readUInt16LE(local + 26)).equals(name)) problems.push(`${name}: its header names another file`)
    if (zip.readUInt16LE(local + 28) !== 0 || zip.readUInt16LE(at + 30) !== 0 || zip.readUInt16LE(at + 32) !== 0) problems.push(`${name}: extra fields or a comment`)
    // flags, method / checksum, packed size, unpacked size
    if (!zip.subarray(local + 6, local + 10).equals(zip.subarray(at + 8, at + 12))) problems.push(`${name}: flags or method differ`)
    if (!zip.subarray(local + 14, local + 26).equals(zip.subarray(at + 16, at + 28))) problems.push(`${name}: checksum or sizes differ`)
    if ((zip.readUInt16LE(local + 6) & 0x8) !== 0) problems.push(`${name}: sizes left to a trailing record`)
    expected = local + 30 + nameLength + zip.readUInt32LE(at + 20)
    at += 46 + nameLength
  }
  if (expected !== directoryOffset) problems.push("bytes between the last entry and the directory")
  if (at !== end) problems.push("the directory holds more than its entries")
  return problems
}

const scratchDirs = async () => (await readdir(tmpdir())).filter((name) => name.startsWith("model3d-"))

beforeEach(() => {
  m.body = Buffer.alloc(0)
  m.fetchError = undefined
  m.fetched = []
  m.uploads = []
  m.uploadError = undefined
})

describe("storeModel3dPackage", () => {
  it("stores a single-file model as the file itself, taken out of the package", async () => {
    // Bytes that do not pack: a repeated pattern would trip the ratio cap, as it should.
    const glb = randomBytes(12_000)
    pack([{ name: "model.glb", data: glb }])
    const stored = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-1", userId: "u1", format: "glb" })
    expect(m.uploads).toHaveLength(1)
    expect(m.uploads[0]!.bytes.equals(glb)).toBe(true)
    expect(m.uploads[0]).toMatchObject({ jobId: "job-1", format: "glb", userId: "u1" })
    expect(stored).toEqual({
      url: "https://cdn.test/models/job-1.glb",
      // Not a GLB a viewer may open (these are random bytes): still delivered, as a download only.
      output: { modelUrl: "https://cdn.test/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: glb.length, modelPreviewable: false },
    })
  })

  it("marks a stored GLB that is complete in itself as previewable", async () => {
    const glb = buildGlb({ bin: randomBytes(12_000) })
    pack([{ name: "model.glb", data: glb }])
    const stored = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-p", userId: "u1", format: "glb" })
    expect(m.uploads[0]!.bytes.equals(glb)).toBe(true)
    expect(stored.output).toEqual({ modelUrl: "https://cdn.test/models/job-p.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: glb.length, modelPreviewable: true })
  })

  it("delivers a GLB that names a file outside itself, needs a decoder or is damaged as a download only: the paid run is not failed", async () => {
    const cases: Array<[string, Buffer]> = [
      ["an outside buffer", buildGlb({ document: { ...MINIMAL_GLTF, buffers: [{ byteLength: 8, uri: "https://elsewhere.test/model.bin" }] }, bin: randomBytes(4000) })],
      ["an outside picture", buildGlb({ document: { ...MINIMAL_GLTF, images: [{ uri: "https://elsewhere.test/pixel.png" }] }, bin: randomBytes(4000) })],
      ["a decoder", buildGlb({ document: { ...MINIMAL_GLTF, extensionsRequired: ["KHR_draco_mesh_compression"] }, bin: randomBytes(4000) })],
      ["a wrong length", buildGlb({ lengthDelta: 8, bin: randomBytes(4000) })],
      ["a wrong magic", buildGlb({ magic: 0x12345678, bin: randomBytes(4000) })],
    ]
    for (const [label, glb] of cases) {
      m.uploads = []
      pack([{ name: "model.glb", data: glb }])
      const stored = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-n", userId: "u1", format: "glb" })
      expect(m.uploads[0]!.bytes.equals(glb), label).toBe(true)
      expect(stored.output, label).toEqual({ modelUrl: "https://cdn.test/models/job-n.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: glb.length, modelPreviewable: false })
    }
  })

  it("stores each other single-file format the same way", async () => {
    for (const format of ["usdz", "3mf", "stl"] as const) {
      m.uploads = []
      const data = Buffer.from(`${format} bytes `.repeat(100))
      pack([{ name: `model.${format}`, data, method: 0 }])
      const stored = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-2", userId: undefined, format })
      expect(m.uploads[0]!.bytes.equals(data)).toBe(true)
      expect(stored.output).toEqual({ modelUrl: `https://cdn.test/models/job-2.${format}`, modelFormat: format, modelFileName: `model.${format}`, modelBytes: data.length })
    }
  })

  it("stores a multi-file model as a package of its own making: the same files under the same names, never the provider's bytes", async () => {
    const files = [
      { name: "model.obj", data: Buffer.from(randomBytes(4000).toString("hex")) },
      { name: "model.mtl", data: Buffer.from("newmtl m\n") },
      { name: "textures/", data: Buffer.alloc(0), method: 0 as const },
      { name: "textures/Base Color.PNG", data: Buffer.from([137, 80, 78, 71, 1, 2, 3]), method: 0 as const },
    ]
    // With what an archiver adds by itself: dropped, not stored, not a failure.
    pack([{ name: "__MACOSX/._model.obj", data: Buffer.from("resource fork") }, ...files, { name: ".DS_Store", data: Buffer.from("finder") }])
    const stored = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-3", userId: "u1", format: "obj" })
    expect(m.uploads).toHaveLength(1)
    const rebuilt = m.uploads[0]!.bytes
    expect(rebuilt.equals(m.body)).toBe(false)
    // The folder entry is not carried: the texture's name holds its folder.
    expect(await unpacked(rebuilt)).toEqual(files.filter((f) => !f.name.endsWith("/")).map((f) => ({ name: f.name, data: f.data.toString("hex") })))
    for (const dropped of ["__MACOSX", "DS_Store", "resource fork"]) expect(rebuilt.includes(Buffer.from(dropped)), dropped).toBe(false)
    expect(stored).toEqual({
      url: "https://cdn.test/models/job-3.zip",
      output: { modelArchiveUrl: "https://cdn.test/models/job-3.zip", modelFormat: "obj", modelFileName: "model-obj.zip", modelBytes: rebuilt.length },
    })
  })

  it("a package whose own headers, lead-in or gaps say something its directory does not: none of it reaches the stored package", async () => {
    // What a person's unzip tool may read instead of the directory: an entry's
    // own header naming another file, bytes ahead of the first entry, bytes
    // between entries. The directory is what was judged; only that is kept.
    const obj = Buffer.from(randomBytes(3000).toString("hex"))
    m.body = buildZip(
      [{ name: "model.obj", data: obj, localName: "../../run-me.command" }, { name: "model.mtl", data: Buffer.from("newmtl m\n"), localName: "evil.mtl" }],
      { prefix: Buffer.from("#!/bin/sh\necho HIDDEN-LEAD-IN\n"), gap: Buffer.from("HIDDEN-BETWEEN-ENTRIES") },
    )
    await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-3b", userId: "u1", format: "obj" })
    const rebuilt = m.uploads[0]!.bytes
    for (const hidden of ["run-me.command", "evil.mtl", "HIDDEN-LEAD-IN", "HIDDEN-BETWEEN-ENTRIES"]) expect(rebuilt.includes(Buffer.from(hidden)), hidden).toBe(false)
    expect(rebuilt.readUInt32LE(0)).toBe(0x04034b50)
    expect(await unpacked(rebuilt)).toEqual([{ name: "model.obj", data: obj.toString("hex") }, { name: "model.mtl", data: "6e65776d746c206d0a" }])
    // Every entry's own header says what the directory says, and the entries
    // run from the first byte to the directory with nothing between them.
    expect(layoutProblems(rebuilt)).toEqual([])
  })

  it("fetches the package through the public download path, size-scaled, capped at the archive limit", async () => {
    pack([{ name: "model.glb", data: Buffer.from("x".repeat(50)) }])
    await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-4", userId: "u1", format: "glb" })
    expect(m.fetched).toEqual([{ url: SOURCE, maxBytes: MODEL3D_ARCHIVE_MAX_BYTES, label: "File", rate: DEFAULT_DOWNLOAD_LIMITS }])
  })

  it("refuses a package with a file outside the documented layout, and stores nothing", async () => {
    pack([{ name: "model.glb", data: Buffer.from("ok") }, { name: "../../evil.sh", data: Buffer.from("rm -rf") }])
    const err = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-5", userId: "u1", format: "glb" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toMatch(/3D model package could not be used/)
    expect(m.uploads).toEqual([])
  })

  it("refuses a multi-file package whose entry lies about its size, before storing it", async () => {
    // The texture claims 10 bytes and unpacks to 2 MB: a package a person's own tool would choke on.
    pack([{ name: "model.fbx", data: Buffer.from("fbx") }, { name: "textures/t.png", data: Buffer.alloc(2 * 1024 * 1024), statedUncompressedSize: 10 }])
    const err = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-6", userId: "u1", format: "fbx" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(m.uploads).toEqual([])
  })

  it("refuses a cut-short package and a file that is not a ZIP", async () => {
    const whole = buildZip([{ name: "model.glb", data: Buffer.alloc(5000, 9) }])
    m.body = whole.subarray(0, whole.length - 40)
    const cut = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-7", userId: "u1", format: "glb" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(cut)).toBe(true)
    m.body = Buffer.from("<html>not a package</html>".repeat(10))
    const html = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-7", userId: "u1", format: "glb" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(html)).toBe(true)
    expect(m.uploads).toEqual([])
  })

  it("lets a failed download through as it is (the next attempt can fetch again)", async () => {
    m.fetchError = new Error("File download failed")
    const err = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-8", userId: "u1", format: "glb" }).catch((e: unknown) => e)
    expect(err).toBe(m.fetchError)
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("fails for good, in plain words, when the package is over the size cap", async () => {
    const { PublicDownloadTooLargeError } = await import("../safe-fetch-bytes.js")
    m.fetchError = new (PublicDownloadTooLargeError as unknown as new (message: string) => Error)("File too large")
    const err = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-8", userId: "u1", format: "glb" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toBe("The 3D model package could not be used: it is larger than 500 MB.")
  })

  it("refuses a model packed tighter than a real one is, before unpacking it", async () => {
    pack([{ name: "model.glb", data: Buffer.alloc(4 * 1024 * 1024) }])
    const err = await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-8", userId: "u1", format: "glb" }).catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toMatch(/packed tighter/)
    expect(m.uploads).toEqual([])
  })

  it("leaves no scratch folder behind, whether it stored, refused or failed", async () => {
    const before = (await scratchDirs()).length
    pack([{ name: "model.glb", data: Buffer.from("ok") }])
    await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-9", userId: "u1", format: "glb" })
    pack([{ name: "nope.txt", data: Buffer.from("x") }])
    await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-9", userId: "u1", format: "glb" }).catch(() => {})
    pack([{ name: "model.glb", data: Buffer.from("ok") }])
    m.uploadError = new Error("storage down")
    await storeModel3dPackage({ sourceUrl: SOURCE, jobId: "job-9", userId: "u1", format: "glb" }).catch(() => {})
    expect((await scratchDirs()).length).toBe(before)
  })
})
