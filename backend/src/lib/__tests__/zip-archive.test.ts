// @test-reads-none reads only the temporary archives it writes itself
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import zlib from "node:zlib"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { extractZipEntry, readZipDirectory, ZipArchiveError, ZipArchiveWriter, type ZipDirectory } from "../zip-archive.js"
import { buildZip, type ZipFixtureEntry } from "./zip-fixture.js"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "zip-archive-test-"))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function withArchive<T>(bytes: Buffer, run: (file: Awaited<ReturnType<typeof open>>, size: number) => Promise<T>): Promise<T> {
  const path = join(dir, `a-${Math.random().toString(36).slice(2)}.zip`)
  await writeFile(path, bytes)
  const file = await open(path, "r")
  try {
    return await run(file, bytes.length)
  } finally {
    await file.close()
  }
}

async function directoryOf(entries: readonly ZipFixtureEntry[], maxEntries = 16): Promise<ZipDirectory> {
  return withArchive(buildZip(entries), (file, size) => readZipDirectory(file, size, { maxEntries }))
}

async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (err) {
    if (err instanceof ZipArchiveError) return err.code
    throw err
  }
  return "no error"
}

describe("readZipDirectory", () => {
  it("lists every entry with the sizes, method and offset the directory states", async () => {
    const body = Buffer.from("o cube\nv 0 0 0\n".repeat(200))
    const archive = await directoryOf([
      { name: "model.obj", data: body },
      { name: "textures/", data: Buffer.alloc(0), method: 0 },
      { name: "textures/base.png", data: Buffer.from([1, 2, 3, 4]), method: 0 },
    ])
    expect(archive.entries.map((e) => e.name)).toEqual(["model.obj", "textures/", "textures/base.png"])
    const [model, folder, texture] = archive.entries
    expect(model).toMatchObject({ method: 8, uncompressedSize: body.length, isDirectory: false, isSymlink: false, localHeaderOffset: 0 })
    expect(model!.compressedSize).toBeLessThan(body.length)
    expect(folder).toMatchObject({ isDirectory: true, uncompressedSize: 0 })
    expect(texture).toMatchObject({ method: 0, compressedSize: 4, uncompressedSize: 4 })
  })

  it("keeps a hostile name exactly as written, for the caller's allow-list to refuse", async () => {
    const archive = await directoryOf([{ name: "../../etc/passwd", data: Buffer.from("x") }, { name: "/abs.glb", data: Buffer.from("x") }])
    expect(archive.entries.map((e) => e.name)).toEqual(["../../etc/passwd", "/abs.glb"])
  })

  it("marks a Unix symbolic link", async () => {
    const archive = await directoryOf([{ name: "model.glb", data: Buffer.from("/etc/passwd"), method: 0, unixMode: 0o120777 }])
    expect(archive.entries[0]!.isSymlink).toBe(true)
  })

  it("refuses a file that is not a ZIP", async () => {
    expect(await codeOf(withArchive(Buffer.from("not a zip at all, just some text that is long enough"), (f, s) => readZipDirectory(f, s, { maxEntries: 16 })))).toBe("not_a_zip")
    expect(await codeOf(withArchive(Buffer.from("tiny"), (f, s) => readZipDirectory(f, s, { maxEntries: 16 })))).toBe("not_a_zip")
  })

  it("refuses an archive that states more entries than the cap, before reading one", async () => {
    const entries = Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.from("x") }))
    expect(await codeOf(directoryOf(entries, 4))).toBe("too_many_entries")
  })

  it("refuses an archive cut short (its directory is gone)", async () => {
    const bytes = buildZip([{ name: "model.glb", data: Buffer.alloc(5000, 7) }])
    const cut = bytes.subarray(0, bytes.length - 30)
    expect(await codeOf(withArchive(cut, (f, s) => readZipDirectory(f, s, { maxEntries: 16 })))).toBe("not_a_zip")
  })

  it("refuses a directory that points outside the file", async () => {
    const bytes = Buffer.from(buildZip([{ name: "model.glb", data: Buffer.from("abc"), method: 0 }]))
    // The end record's directory offset (its last 6 bytes before the comment length): moved past the file.
    bytes.writeUInt32LE(bytes.length + 100, bytes.length - 6)
    expect(await codeOf(withArchive(bytes, (f, s) => readZipDirectory(f, s, { maxEntries: 16 })))).toBe("truncated")
  })

  it("refuses an encrypted entry, an unknown compression method, and ZIP64 sizes", async () => {
    expect(await codeOf(directoryOf([{ name: "model.glb", data: Buffer.from("abc"), flags: 0x1 }]))).toBe("unsupported")
    expect(await codeOf(directoryOf([{ name: "model.glb", data: Buffer.from("abc"), methodOverride: 12 }]))).toBe("unsupported")
    expect(await codeOf(directoryOf([{ name: "model.glb", data: Buffer.from("abc"), method: 0, statedUncompressedSize: 0xffffffff, statedCompressedSize: 0xffffffff }]))).toBe("unsupported")
  })

  it("refuses an entry whose data would reach past the directory", async () => {
    expect(await codeOf(directoryOf([{ name: "model.glb", data: Buffer.from("abc"), method: 0, statedCompressedSize: 5000, statedUncompressedSize: 5000 }]))).toBe("bad_entry")
  })
})

describe("extractZipEntry", () => {
  async function extract(entries: readonly ZipFixtureEntry[], index = 0, signal?: AbortSignal): Promise<{ bytes: Buffer; written: number }> {
    const dest = join(dir, `out-${Math.random().toString(36).slice(2)}`)
    const written = await withArchive(buildZip(entries), async (file, size) => {
      const archive = await readZipDirectory(file, size, { maxEntries: 16 })
      return extractZipEntry(file, archive, archive.entries[index]!, dest, signal ? { signal } : {})
    })
    return { bytes: await readFile(dest), written }
  }

  it("writes a deflated entry's exact bytes", async () => {
    const data = Buffer.from("glTF binary stand-in ".repeat(5000))
    const { bytes, written } = await extract([{ name: "model.glb", data }])
    expect(written).toBe(data.length)
    expect(bytes.equals(data)).toBe(true)
  })

  it("writes a stored entry's exact bytes, the second entry too", async () => {
    const data = Buffer.from([0, 255, 1, 254, 2, 253])
    const { bytes } = await extract([{ name: "model.mtl", data: Buffer.from("newmtl a\n") }, { name: "model.stl", data, method: 0 }], 1)
    expect(bytes.equals(data)).toBe(true)
  })

  it("writes an empty entry as an empty file", async () => {
    const { bytes, written } = await extract([{ name: "model.mtl", data: Buffer.alloc(0), method: 0 }])
    expect(written).toBe(0)
    expect(bytes.length).toBe(0)
  })

  it("stops a bomb at the size the directory states: more bytes than stated is refused", async () => {
    // 4 MB of zeros deflates to a few KB; the directory claims it is 10 bytes.
    const bomb = Buffer.alloc(4 * 1024 * 1024)
    expect(await codeOf(extract([{ name: "model.glb", data: bomb, statedUncompressedSize: 10 }]))).toBe("entry_too_large")
  })

  it("refuses an entry that gives fewer bytes than stated", async () => {
    expect(await codeOf(extract([{ name: "model.glb", data: Buffer.from("short"), statedUncompressedSize: 500 }]))).toBe("truncated")
  })

  it("refuses an entry whose deflate stream is damaged", async () => {
    const data = Buffer.from("x".repeat(4000))
    const compressed = zlib.deflateRawSync(data)
    const damaged = Buffer.concat([compressed.subarray(0, 8), Buffer.alloc(compressed.length - 8, 0xff)])
    expect(await codeOf(extract([{ name: "model.glb", data, rawCompressed: damaged }]))).toBe("truncated")
  })

  it("refuses an entry whose bytes do not match its checksum", async () => {
    expect(await codeOf(extract([{ name: "model.glb", data: Buffer.from("abcdef"), method: 0, crcOverride: 0x12345678 }]))).toBe("crc_mismatch")
  })

  it("refuses a folder entry and a symbolic link", async () => {
    expect(await codeOf(extract([{ name: "textures/", data: Buffer.alloc(0), method: 0 }]))).toBe("bad_entry")
    expect(await codeOf(extract([{ name: "model.glb", data: Buffer.from("/etc/passwd"), method: 0, unixMode: 0o120777 }]))).toBe("bad_entry")
  })

  it("refuses an entry whose header is not where the directory points", async () => {
    expect(await codeOf(extract([{ name: "a.txt", data: Buffer.from("aaaa"), method: 0 }, { name: "model.glb", data: Buffer.from("bbbb"), method: 0, localHeaderOffsetOverride: 2 }], 1))).toBe("bad_entry")
  })

  it("never writes over an existing file", async () => {
    const dest = join(dir, "exists")
    await writeFile(dest, "keep")
    const run = withArchive(buildZip([{ name: "model.glb", data: Buffer.from("new") }]), async (file, size) => {
      const archive = await readZipDirectory(file, size, { maxEntries: 16 })
      return extractZipEntry(file, archive, archive.entries[0]!, dest)
    })
    await expect(run).rejects.toThrow()
    expect((await readFile(dest)).toString()).toBe("keep")
  })

  it("stops when its signal is aborted", async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(extract([{ name: "model.glb", data: Buffer.alloc(1024 * 1024, 3) }], 0, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  })
})

describe("ZipArchiveWriter", () => {
  async function write(run: (writer: ZipArchiveWriter) => Promise<void>, maxBytes = 10 * 1024 * 1024): Promise<Buffer> {
    const path = join(dir, `w-${Math.random().toString(36).slice(2)}.zip`)
    const writer = await ZipArchiveWriter.create(path, { scratchDir: dir, maxBytes })
    try {
      await run(writer)
      await writer.finish()
    } finally {
      await writer.close()
    }
    return readFile(path)
  }
  async function source(name: string, data: Buffer): Promise<string> {
    const path = join(dir, name)
    await writeFile(path, data)
    return path
  }

  it("writes files and a folder a reader gives back unchanged, in the order they were added", async () => {
    const text = Buffer.from("v 0 0 0\n".repeat(2000))
    const noise = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7919) % 251))
    const zip = await write(async (w) => {
      await w.addFile("model.obj", await source("s1", text))
      await w.addFolder("textures/")
      await w.addFile("textures/a.png", await source("s2", noise))
      await w.addFile("empty.mtl", await source("s3", Buffer.alloc(0)))
    })
    await withArchive(zip, async (file, size) => {
      const archive = await readZipDirectory(file, size, { maxEntries: 10 })
      expect(archive.entries.map((e) => [e.name, e.method, e.uncompressedSize, e.isDirectory])).toEqual([
        ["model.obj", 8, text.length, false], // packs smaller: deflated
        ["textures/", 0, 0, true],
        ["textures/a.png", 8, noise.length, false],
        ["empty.mtl", 0, 0, false],
      ])
      const out = join(dir, "out-1")
      await extractZipEntry(file, archive, archive.entries[0]!, out)
      expect((await readFile(out)).equals(text)).toBe(true)
      const out2 = join(dir, "out-2")
      await extractZipEntry(file, archive, archive.entries[2]!, out2)
      expect((await readFile(out2)).equals(noise)).toBe(true)
    })
    // The first byte is the first entry's header; the last 22 are the end record, with no comment.
    expect(zip.readUInt32LE(0)).toBe(0x04034b50)
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50)
    expect(zip.readUInt16LE(zip.length - 2)).toBe(0)
  })

  it("stores bytes that do not pack as they are", async () => {
    const { randomBytes } = await import("node:crypto")
    const data = randomBytes(5000)
    const zip = await write(async (w) => w.addFile("model.fbx", await source("s1", data)))
    await withArchive(zip, async (file, size) => {
      const archive = await readZipDirectory(file, size, { maxEntries: 10 })
      expect(archive.entries[0]).toMatchObject({ name: "model.fbx", method: 0, compressedSize: 5000, uncompressedSize: 5000 })
    })
  })

  it("writes the same bytes for the same files (no clock, no machine in it)", async () => {
    const data = Buffer.from("newmtl m\n".repeat(50))
    const a = await write(async (w) => w.addFile("model.mtl", await source("s1", data)))
    const b = await write(async (w) => w.addFile("model.mtl", await source("s2", data)))
    expect(a.equals(b)).toBe(true)
  })

  it.each(["", "/abs.obj", "../up.obj", "a/../b.obj", "a\\b.obj", "a\u0000b", "C:evil.obj", "x/", "a//b.obj", "./a.obj"])("refuses the file name %j", async (name) => {
    await expect(write(async (w) => w.addFile(name, await source("s1", Buffer.from("x"))))).rejects.toMatchObject({ code: "bad_entry" })
  })

  it("refuses the same name twice, and a folder name without its slash", async () => {
    await expect(write(async (w) => {
      await w.addFile("model.obj", await source("s1", Buffer.from("x")))
      await w.addFile("model.obj", await source("s2", Buffer.from("y")))
    })).rejects.toMatchObject({ code: "bad_entry" })
    await expect(write(async (w) => w.addFolder("textures"))).rejects.toMatchObject({ code: "bad_entry" })
  })

  it("stops when the archive would pass its size limit", async () => {
    const { randomBytes } = await import("node:crypto")
    await expect(write(async (w) => {
      await w.addFile("a.bin", await source("s1", randomBytes(3000)))
      await w.addFile("b.bin", await source("s2", randomBytes(3000)))
    }, 5000)).rejects.toMatchObject({ code: "entry_too_large" })
  })
})
