import { describe, expect, it } from "vitest"
import type { ZipEntry } from "../zip-archive.js"
import {
  MODEL3D_ARCHIVE_MAX_BYTES,
  MODEL3D_ARCHIVE_MAX_ENTRIES,
  MODEL3D_MAX_COMPRESSION_RATIO,
  MODEL3D_MAX_UNPACKED_BYTES,
  Model3dArchiveError,
  planModel3dArchive,
} from "../model3d-archive.js"

function entry(name: string, over: Partial<ZipEntry> = {}): ZipEntry {
  return { name, method: 8, compressedSize: 1000, uncompressedSize: 2000, crc32: 0, localHeaderOffset: 0, isDirectory: name.endsWith("/"), isSymlink: false, ...over }
}

function refusal(run: () => unknown): string {
  try {
    run()
  } catch (err) {
    if (err instanceof Model3dArchiveError) return err.reason
    throw err
  }
  return "accepted"
}

const ARCHIVE_BYTES = 10_000

describe("planModel3dArchive", () => {
  it("picks the model out of a single-file package, for each single-file format", () => {
    for (const format of ["glb", "usdz", "3mf", "stl"] as const) {
      const model = entry(`model.${format}`)
      expect(planModel3dArchive([model], format, ARCHIVE_BYTES)).toEqual({ kind: "file", entry: model })
    }
  })

  it("keeps a multi-file package whole: OBJ with its material file and textures", () => {
    const entries = [entry("model.obj"), entry("model.mtl"), entry("textures/", { compressedSize: 0, uncompressedSize: 0, method: 0 }), entry("textures/base_color.png"), entry("textures/normal.jpg")]
    // The folder entry is not kept: the files under it carry the folder in their names.
    expect(planModel3dArchive(entries, "obj", ARCHIVE_BYTES)).toEqual({ kind: "package", entries: [entries[0], entries[1], entries[3], entries[4]] })
  })

  it("keeps FBX and USD packages whole, with or without a textures folder", () => {
    expect(planModel3dArchive([entry("model.fbx"), entry("textures/t.png")], "fbx", ARCHIVE_BYTES)).toMatchObject({ kind: "package", entries: [{ name: "model.fbx" }, { name: "textures/t.png" }] })
    expect(planModel3dArchive([entry("model.usd")], "usd", ARCHIVE_BYTES)).toMatchObject({ kind: "package", entries: [{ name: "model.usd" }] })
  })

  it("refuses a package without the model the format names", () => {
    expect(refusal(() => planModel3dArchive([entry("model.obj")], "glb", ARCHIVE_BYTES))).toBe("unexpected_file")
    expect(refusal(() => planModel3dArchive([], "glb", ARCHIVE_BYTES))).toBe("no_model")
    expect(refusal(() => planModel3dArchive([entry("textures/t.png")], "fbx", ARCHIVE_BYTES))).toBe("no_model")
  })

  it("refuses a name that climbs out, is absolute, or hides a separator", () => {
    for (const name of ["../model.glb", "../../etc/passwd", "/model.glb", "C:\\model.glb", "textures/../../x.png", "textures\\x.png", "textures//x.png", "./model.glb", "model.glb\u0000.png", "textures/sub/x.png", "Model.glb", "model.GLB"]) {
      expect(refusal(() => planModel3dArchive([entry("model.glb"), entry(name)], "glb", ARCHIVE_BYTES)), name).toBe("unexpected_file")
      expect(refusal(() => planModel3dArchive([entry("model.obj"), entry(name)], "obj", ARCHIVE_BYTES)), name).toBe("unexpected_file")
    }
  })

  it("refuses a file the format does not come with", () => {
    expect(refusal(() => planModel3dArchive([entry("model.glb"), entry("readme.txt")], "glb", ARCHIVE_BYTES))).toBe("unexpected_file")
    // A single-file format never comes with materials or textures.
    expect(refusal(() => planModel3dArchive([entry("model.glb"), entry("textures/t.png")], "glb", ARCHIVE_BYTES))).toBe("unexpected_file")
    expect(refusal(() => planModel3dArchive([entry("model.stl"), entry("model.mtl")], "stl", ARCHIVE_BYTES))).toBe("unexpected_file")
    // The material file is OBJ's only.
    expect(refusal(() => planModel3dArchive([entry("model.fbx"), entry("model.mtl")], "fbx", ARCHIVE_BYTES))).toBe("unexpected_file")
    // A texture is a picture.
    expect(refusal(() => planModel3dArchive([entry("model.obj"), entry("textures/run.sh")], "obj", ARCHIVE_BYTES))).toBe("unexpected_file")
    expect(refusal(() => planModel3dArchive([entry("model.obj"), entry("textures/x.svg")], "obj", ARCHIVE_BYTES))).toBe("unexpected_file")
  })

  it("refuses the same name twice", () => {
    expect(refusal(() => planModel3dArchive([entry("model.glb"), entry("model.glb")], "glb", ARCHIVE_BYTES))).toBe("duplicate_file")
  })

  it("refuses a symbolic link, even under an accepted name", () => {
    expect(refusal(() => planModel3dArchive([entry("model.glb", { isSymlink: true })], "glb", ARCHIVE_BYTES))).toBe("unexpected_file")
  })

  it("a folder standing where the model should be is no model", () => {
    expect(refusal(() => planModel3dArchive([entry("model.glb/")], "glb", ARCHIVE_BYTES))).toBe("no_model")
  })

  describe("harmless variation does not fail a paid run", () => {
    const kept = (entries: ZipEntry[], format: "obj" | "fbx" | "usd") => {
      const plan = planModel3dArchive(entries, format, ARCHIVE_BYTES)
      return plan.kind === "package" ? plan.entries.map((e) => e.name) : [plan.entry.name]
    }

    it("takes a texture whose extension is in capitals, and one with spaces or other plain characters in its name", () => {
      const names = ["textures/Base Color.PNG", "textures/normal (1).Jpg", "textures/roughness+metal_v2.TGA", "textures/漆.webp", "textures/a&b, c.jpeg"]
      expect(kept([entry("model.obj"), ...names.map((n) => entry(n))], "obj")).toEqual(["model.obj", ...names])
    })

    it("still holds a texture to one level under textures/, with no separator, control character or leading dot", () => {
      for (const name of ["textures/sub/x.png", "textures/a\\b.png", "textures/.hidden.png", "textures/a\u0000.png", "textures/a\u001f.png", "textures/a:b.png", "textures/ .png", "textures/.png", "Textures/x.png", "textures/x.svg", "textures/x.png.exe", `textures/${"a".repeat(201)}.png`]) {
        expect(refusal(() => planModel3dArchive([entry("model.obj"), entry(name)], "obj", ARCHIVE_BYTES)), JSON.stringify(name)).toBe("unexpected_file")
      }
    })

    it("drops the junk an archiver adds, and folder entries: not stored, not a failure", () => {
      const junk = ["__MACOSX/", "__MACOSX/._model.obj", "__MACOSX/textures/._a.png", ".DS_Store", "textures/.DS_Store", "Thumbs.db", "textures/thumbs.db", "textures/", "some folder/"]
      expect(kept([entry("model.obj"), entry("model.mtl"), ...junk.map((n) => entry(n)), entry("textures/a.png")], "obj")).toEqual(["model.obj", "model.mtl", "textures/a.png"])
      // A single-file format too: the model is still picked out.
      const model = entry("model.glb")
      expect(planModel3dArchive([entry("__MACOSX/._model.glb"), model, entry(".DS_Store")], "glb", ARCHIVE_BYTES)).toEqual({ kind: "file", entry: model })
    })

    it("dropped entries count for nothing: not toward the unpacked size, not as a tightly packed file", () => {
      const heavyJunk = entry("__MACOSX/._model.obj", { compressedSize: 10, uncompressedSize: MODEL3D_MAX_UNPACKED_BYTES })
      expect(kept([entry("model.obj"), heavyJunk], "obj")).toEqual(["model.obj"])
    })

    it("a junk name is not a pass for an unsafe one: a link, or a name that climbs out, still refuses the package", () => {
      for (const bad of [entry(".DS_Store", { isSymlink: true }), entry("__MACOSX/x", { isSymlink: true }), entry("../.DS_Store"), entry("__MACOSX/../../x"), entry("/Thumbs.db"), entry("../up/"), entry("a\\b/"), entry("__MACOSX\\x")]) {
        expect(refusal(() => planModel3dArchive([entry("model.obj"), bad], "obj", ARCHIVE_BYTES)), bad.name).toBe("unexpected_file")
      }
    })

    it("refuses two names that differ only in the case of their letters (one would overwrite the other on many disks)", () => {
      expect(refusal(() => planModel3dArchive([entry("model.obj"), entry("textures/A.png"), entry("textures/a.PNG")], "obj", ARCHIVE_BYTES))).toBe("duplicate_file")
    })

    it("names every unexpected file for an admin, and only the first for the person", () => {
      try {
        planModel3dArchive([entry("model.obj"), entry("readme.txt"), entry("textures/a.png"), entry("scene.blend"), entry("bad\u0007name.bin")], "obj", ARCHIVE_BYTES)
        throw new Error("accepted")
      } catch (err) {
        expect(err).toBeInstanceOf(Model3dArchiveError)
        const e = err as Model3dArchiveError
        expect(e.reason).toBe("unexpected_file")
        expect(e.message).toContain("readme.txt")
        expect(e.message).not.toContain("scene.blend")
        expect(e.internalDetails).toBe('3D model package (obj): unexpected entries: "readme.txt", "scene.blend", "bad?name.bin"')
      }
    })
  })

  it("refuses more entries than a model package can hold", () => {
    const textures = Array.from({ length: MODEL3D_ARCHIVE_MAX_ENTRIES }, (_, i) => entry(`textures/t${i}.png`))
    expect(refusal(() => planModel3dArchive([entry("model.obj"), ...textures], "obj", ARCHIVE_BYTES))).toBe("too_many_files")
  })

  it("refuses a package that would unpack to more than the size cap", () => {
    const big = entry("model.glb", { compressedSize: MODEL3D_MAX_UNPACKED_BYTES, uncompressedSize: MODEL3D_MAX_UNPACKED_BYTES + 1 })
    expect(refusal(() => planModel3dArchive([big], "glb", MODEL3D_ARCHIVE_MAX_BYTES))).toBe("too_large")
    // Summed over every entry, not only the model.
    const half = Math.ceil(MODEL3D_MAX_UNPACKED_BYTES / 2) + 1
    expect(refusal(() => planModel3dArchive([entry("model.obj", { compressedSize: half, uncompressedSize: half }), entry("textures/t.png", { compressedSize: half, uncompressedSize: half })], "obj", MODEL3D_ARCHIVE_MAX_BYTES))).toBe("too_large")
  })

  it("refuses a package larger than the archive cap", () => {
    expect(refusal(() => planModel3dArchive([entry("model.glb")], "glb", MODEL3D_ARCHIVE_MAX_BYTES + 1))).toBe("too_large")
  })

  it("refuses an entry packed tighter than any real model is (a bomb)", () => {
    const bomb = entry("model.glb", { compressedSize: 1000, uncompressedSize: 1000 * MODEL3D_MAX_COMPRESSION_RATIO + 1 })
    expect(refusal(() => planModel3dArchive([bomb], "glb", ARCHIVE_BYTES))).toBe("compression_ratio")
    // Exactly at the ratio is accepted.
    const edge = entry("model.glb", { compressedSize: 1000, uncompressedSize: 1000 * MODEL3D_MAX_COMPRESSION_RATIO })
    expect(planModel3dArchive([edge], "glb", ARCHIVE_BYTES)).toEqual({ kind: "file", entry: edge })
  })

  it("refuses an empty model", () => {
    expect(refusal(() => planModel3dArchive([entry("model.glb", { compressedSize: 0, uncompressedSize: 0, method: 0 })], "glb", ARCHIVE_BYTES))).toBe("no_model")
  })

  it("says what was wrong in a sentence a person can read, without echoing a hostile name raw", () => {
    try {
      planModel3dArchive([entry("model.glb"), entry("../../etc/\u0007passwd")], "glb", ARCHIVE_BYTES)
      throw new Error("accepted")
    } catch (err) {
      expect(err).toBeInstanceOf(Model3dArchiveError)
      const message = (err as Error).message
      expect(message).toContain("3D model")
      expect(message).not.toContain("\u0007")
    }
  })
})
