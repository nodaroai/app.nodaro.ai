// @test-reads-none builds its GLB files in memory
import { describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import { GLB_LIMITS, GLB_MAX_JSON_BYTES, GLB_MAX_JSON_DEPTH, glbDocumentProblem, imageHeaderSize, inspectGlb, inspectGlbBytes } from "@nodaro/render-rules"
import { buildGlb, buildModelGlb, jpegHeader, MINIMAL_GLTF, pngHeader, webpHeader } from "./glb-fixture.js"

const judge = (file: Buffer) => inspectGlbBytes(new Uint8Array(file))
const refusedFor = (reason: string) => ({ previewable: false, reason })

describe("inspectGlb: a GLB a viewer may open is complete in itself", () => {
  it("accepts a valid minimal GLB, with and without a binary chunk", async () => {
    expect(await judge(buildGlb())).toEqual({ previewable: true })
    expect(await judge(buildGlb({ document: { asset: { version: "2.0" } }, bin: null }))).toEqual({ previewable: true })
  })

  it("accepts buffers and pictures held inline: no uri, or a base64 data: URI", async () => {
    const document = {
      ...MINIMAL_GLTF,
      buffers: [{ byteLength: 8 }, { byteLength: 3, uri: "data:application/octet-stream;base64,AAAA" }],
      images: [{ uri: `DATA:image/png;base64,${pngHeader(64, 64).toString("base64")}` }],
    }
    expect(await judge(buildGlb({ document }))).toEqual({ previewable: true })
    expect(await judge(buildModelGlb({ triangles: 12, images: [pngHeader(2048, 2048), jpegHeader(1024, 512), webpHeader("VP8X", 4096, 4096)] }))).toEqual({ previewable: true })
  })

  it("refuses a buffer that names a file outside the GLB", async () => {
    for (const uri of ["https://elsewhere.test/model.bin", "model.bin", "//elsewhere.test/model.bin", "../model.bin", "file:///etc/passwd", "blob:https://app.test/1", " data:,x", ""]) {
      const document = { ...MINIMAL_GLTF, buffers: [{ byteLength: 8, uri }] }
      expect(await judge(buildGlb({ document })), uri).toEqual(refusedFor("external_uri"))
    }
  })

  it("refuses a picture that names a file outside the GLB", async () => {
    const document = { ...MINIMAL_GLTF, images: [{ uri: "https://elsewhere.test/pixel.png" }] }
    expect(await judge(buildGlb({ document }))).toEqual(refusedFor("external_uri"))
  })

  it("refuses a uri anywhere in the document, whatever names it: an extension's own link, a uri that is no string", async () => {
    expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, extensions: { VENDOR_thing: { sources: [{ uri: "https://elsewhere.test/a" }] } } } }))).toEqual(refusedFor("external_uri"))
    expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, images: [{ URI: "https://elsewhere.test/a.png" }] } }))).toEqual(refusedFor("external_uri"))
    expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, buffers: [{ byteLength: 8, uri: ["https://elsewhere.test/a"] }] } }))).toEqual(refusedFor("external_uri"))
    expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, buffers: [{ byteLength: 8, uri: null }] } }))).toEqual(refusedFor("external_uri"))
  })

  it("refuses the wrong magic", async () => {
    expect(await judge(buildGlb({ magic: 0x04034b50 }))).toEqual(refusedFor("not_glb"))
    expect(await judge(Buffer.from("not a model at all, only some text"))).toEqual(refusedFor("not_glb"))
    expect(await judge(Buffer.alloc(0))).toEqual(refusedFor("not_glb"))
    expect(await judge(buildGlb().subarray(0, 19))).toEqual(refusedFor("not_glb"))
  })

  it("refuses another version than 2", async () => {
    expect(await judge(buildGlb({ version: 1 }))).toEqual(refusedFor("version"))
    expect(await judge(buildGlb({ version: 3 }))).toEqual(refusedFor("version"))
  })

  it("refuses a stated length that is not the file's", async () => {
    expect(await judge(buildGlb({ lengthDelta: 4 }))).toEqual(refusedFor("length"))
    expect(await judge(buildGlb({ lengthDelta: -4 }))).toEqual(refusedFor("length"))
    // A file cut short, or with bytes after it.
    const whole = buildGlb()
    expect(await judge(whole.subarray(0, whole.length - 4))).toEqual(refusedFor("length"))
    expect(await judge(Buffer.concat([whole, Buffer.alloc(4)]))).toEqual(refusedFor("length"))
  })

  it("refuses a JSON chunk over the cap without parsing it", async () => {
    const jsonBytes = Buffer.alloc(GLB_MAX_JSON_BYTES + 4, 0x20)
    jsonBytes.write("{}")
    expect(await judge(buildGlb({ jsonBytes }))).toEqual(refusedFor("json_too_large"))
  })

  it("refuses chunks that are not a JSON chunk then at most one binary chunk, inside the file", async () => {
    expect(await judge(buildGlb({ firstChunkType: 0x004e4942 }))).toEqual(refusedFor("chunks"))
    expect(await judge(buildGlb({ secondChunkType: 0x4e4f534a }))).toEqual(refusedFor("chunks"))
    expect(await judge(buildGlb({ trailing: Buffer.alloc(12) }))).toEqual(refusedFor("chunks"))
    expect(await judge(buildGlb({ bin: null, trailing: Buffer.alloc(4) }))).toEqual(refusedFor("chunks"))
    // A JSON chunk that says it is longer than the file.
    const file = buildGlb({ bin: null })
    file.writeUInt32LE(file.length, 12)
    expect(await judge(file)).toEqual(refusedFor("chunks"))
    const empty = buildGlb({ jsonBytes: Buffer.alloc(0), bin: null })
    expect(await judge(empty)).toEqual(refusedFor("chunks"))
  })

  it("refuses a JSON chunk that is not a JSON object in UTF-8", async () => {
    expect(await judge(buildGlb({ jsonBytes: Buffer.from("{ not json") }))).toEqual(refusedFor("json_invalid"))
    expect(await judge(buildGlb({ jsonBytes: Buffer.from("[1,2]") }))).toEqual(refusedFor("json_invalid"))
    expect(await judge(buildGlb({ jsonBytes: Buffer.from('"text"  ') }))).toEqual(refusedFor("json_invalid"))
    expect(await judge(buildGlb({ jsonBytes: Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]) }))).toEqual(refusedFor("json_invalid"))
  })

  it("refuses a document nested deeper than the cap", () => {
    let deep: unknown = {}
    for (let i = 0; i < GLB_MAX_JSON_DEPTH + 2; i++) deep = { a: deep }
    expect(glbDocumentProblem(deep)).toBe("json_invalid")
  })

  it("refuses a file that needs a decoder the viewer does not carry", async () => {
    for (const name of ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu"]) {
      expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, extensionsUsed: [name] } })), name).toEqual(refusedFor("needs_decoder"))
      expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, extensionsRequired: [name] } })), name).toEqual(refusedFor("needs_decoder"))
    }
    expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, extensionsUsed: ["KHR_materials_emissive_strength", "KHR_texture_transform"] } }))).toEqual({ previewable: true })
    expect(await judge(buildGlb({ document: { ...MINIMAL_GLTF, extensionsUsed: "KHR_draco_mesh_compression" } }))).toEqual(refusedFor("json_invalid"))
  })

  it("reads the header, the JSON chunk and each picture's first bytes, never the geometry", async () => {
    const file = buildModelGlb({ triangles: 4000, images: [pngHeader(512, 512)] })
    const reads: Array<[number, number]> = []
    const result = await inspectGlb((offset, length) => { reads.push([offset, length]); return new Uint8Array(file.subarray(offset, offset + length)) }, file.length)
    expect(result).toEqual({ previewable: true })
    const jsonBytes = file.readUInt32LE(12)
    const binStart = 20 + jsonBytes + 8
    expect(reads).toEqual([[0, 20], [20 + jsonBytes, 8], [20, jsonBytes], [binStart + 4000 * 36, 30]])
  })
})

describe("inspectGlb: a previewable GLB is bounded once opened", () => {
  const refusedBy = async (edit: (document: Record<string, any>) => void, options: { triangles?: number; images?: Buffer[] } = {}) => (await judge(buildModelGlb({ ...options, edit })) as { reason?: string }).reason

  it("accepts real geometry: accessors that lie inside their views, with or without indices and a stride", async () => {
    expect(await judge(buildModelGlb({ triangles: 500 }))).toEqual({ previewable: true })
    expect(await refusedBy((d) => {
      // Positions and normals interleaved in one view of 24-byte elements, drawn through indices.
      d.bufferViews[0].byteStride = 24
      d.accessors[0].count = 750
      d.accessors.push({ bufferView: 0, byteOffset: 12, componentType: 5126, count: 750, type: "VEC3" })
      d.accessors.push({ bufferView: 0, componentType: 5123, count: 3000, type: "SCALAR" })
      d.bufferViews[0].byteStride = undefined
      d.meshes[0].primitives[0].attributes.NORMAL = 1
      d.meshes[0].primitives[0].indices = 2
    }, { triangles: 500 })).toBeUndefined()
  })

  it("refuses an accessor that states a count with no bytes behind it: 300,000,000 elements and no buffer view", async () => {
    expect(await refusedBy((d) => { d.accessors.push({ componentType: 5126, count: 300_000_000, type: "VEC3" }) })).toBe("layout")
    // The same count behind a view that is far too short for it.
    expect(await refusedBy((d) => { d.accessors[0].count = 300_000_000 })).toBe("layout")
  })

  it("refuses a sparse accessor, and an accessor of an unknown kind or with no elements", async () => {
    expect(await refusedBy((d) => { d.accessors[0].sparse = { count: 1, indices: { bufferView: 0, componentType: 5123 }, values: { bufferView: 0 } } })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].componentType = 5130 })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].type = "VEC9" })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].count = 0 })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].count = 2.5 })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].bufferView = 7 })).toBe("layout")
  })

  it("refuses an accessor that does not fit inside its view: by its offset, its count or the view's stride", async () => {
    expect(await refusedBy((d) => { d.accessors[0].count += 1 })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].byteOffset = 4 })).toBe("layout")
    expect(await refusedBy((d) => { d.bufferViews[0].byteStride = 16 })).toBe("layout")
    expect(await refusedBy((d) => { d.bufferViews[0].byteStride = 8 })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].byteOffset = -12 })).toBe("layout")
  })

  it("refuses a buffer view that does not fit inside its buffer, and a buffer longer than the binary chunk", async () => {
    expect(await refusedBy((d) => { d.bufferViews[0].byteLength += 4 })).toBe("layout")
    expect(await refusedBy((d) => { d.bufferViews[0].byteOffset = 8 })).toBe("layout")
    expect(await refusedBy((d) => { d.bufferViews[0].buffer = 1 })).toBe("layout")
    expect(await refusedBy((d) => { d.buffers[0].byteLength += 4 })).toBe("layout")
    // A second buffer with no bytes of its own, and one whose inline bytes are fewer than it states.
    expect(await refusedBy((d) => { d.buffers.push({ byteLength: 4 }) })).toBe("layout")
    expect(await refusedBy((d) => { d.buffers.push({ byteLength: 400, uri: "data:application/octet-stream;base64,AAAA" }) })).toBe("layout")
    expect(await refusedBy((d) => { d.buffers.push({ byteLength: 1, uri: "data:application/octet-stream,A" }) })).toBe("layout")
    // No binary chunk at all behind a buffer that says it has one.
    expect(await judge(buildGlb({ bin: null }))).toEqual(refusedFor("layout"))
  })

  it("refuses many views of the same bytes: together they are more than twice the buffers", async () => {
    expect(await refusedBy((d) => { d.bufferViews.push({ ...d.bufferViews[0] }) })).toBeUndefined()
    expect(await refusedBy((d) => { for (let i = 0; i < 2; i++) d.bufferViews.push({ ...d.bufferViews[0] }) })).toBe("layout")
  })

  it("refuses more of anything than the limits: 100,000 nodes sharing one mesh", async () => {
    expect(await refusedBy((d) => {
      d.nodes = Array.from({ length: 100_000 }, () => ({ mesh: 0 }))
      d.scenes[0].nodes = d.nodes.map((_: unknown, i: number) => i)
    })).toBe("too_complex")
    for (const key of ["nodes", "meshes", "accessors", "bufferViews", "buffers", "images", "textures", "samplers", "materials", "scenes", "animations", "skins", "cameras"] as const) {
      const document = { asset: { version: "2.0" }, [key]: Array.from({ length: GLB_LIMITS[key] + 1 }, () => ({})) }
      expect(glbDocumentProblem(document), key).toBe("too_complex")
    }
    expect(await refusedBy((d) => { d.meshes[0].primitives = Array.from({ length: GLB_LIMITS.primitives + 1 }, () => ({ attributes: { POSITION: 0 } })) })).toBe("too_complex")
    expect(glbDocumentProblem({ asset: { version: "2.0" }, nodes: {} })).toBe("json_invalid")
  })

  it("refuses a mesh placed so often that its triangles pass the limit, though each count is small", async () => {
    // 9,000 placements of a 5,000-triangle mesh: 45,000,000 triangles to draw.
    const place = (count: number) => (d: Record<string, any>) => {
      d.nodes = Array.from({ length: count }, () => ({ mesh: 0 }))
      d.scenes[0].nodes = d.nodes.map((_: unknown, i: number) => i)
    }
    expect(await refusedBy(place(9000), { triangles: 5000 })).toBe("too_complex")
    expect(await refusedBy(place(4000), { triangles: 5000 })).toBeUndefined()
    expect(await refusedBy((d) => { d.nodes[0].extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } } } })).toBe("too_complex")
  })

  it("refuses totals above the limits for vertices, indices and triangles", () => {
    const big = (count: number, primitive: Record<string, unknown>) => ({
      asset: { version: "2.0" },
      buffers: [{ byteLength: count * 12 }],
      bufferViews: [{ buffer: 0, byteLength: count * 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, count, type: "VEC3" }, { bufferView: 0, componentType: 5125, count: count * 3, type: "SCALAR" }],
      meshes: [{ primitives: [primitive] }],
    })
    const bin = (count: number) => count * 12
    expect(glbDocumentProblem(big(GLB_LIMITS.vertices + 3, { attributes: { POSITION: 0 } }), bin(GLB_LIMITS.vertices + 3))).toBe("too_complex")
    expect(glbDocumentProblem(big(GLB_LIMITS.vertices, { attributes: { POSITION: 0 } }), bin(GLB_LIMITS.vertices))).toBeUndefined()
    expect(glbDocumentProblem(big(GLB_LIMITS.indices / 3 + 1, { attributes: { POSITION: 0 }, indices: 1 }), bin(GLB_LIMITS.indices / 3 + 1))).toBe("too_complex")
    // 10,000,002 triangles drawn through indices over a few vertices.
    expect(glbDocumentProblem(big(GLB_LIMITS.triangles + 2, { attributes: { POSITION: 0 }, indices: 1 }), bin(GLB_LIMITS.triangles + 2))).toBe("too_complex")
    // Morph targets count as vertices too.
    expect(glbDocumentProblem(big(GLB_LIMITS.vertices / 4, { attributes: { POSITION: 0 }, targets: [{ POSITION: 0 }, { POSITION: 0 }, { POSITION: 0 }, { POSITION: 0 }] }), bin(GLB_LIMITS.vertices / 4))).toBe("too_complex")
  })

  it("refuses nodes that are not a plain forest: a node with two parents, a root with a parent or listed twice, a loop", async () => {
    expect(await refusedBy((d) => { d.nodes = [{ children: [2] }, { children: [2] }, { mesh: 0 }]; d.scenes[0].nodes = [0, 1] })).toBe("layout")
    expect(await refusedBy((d) => { d.nodes = [{ children: [1] }, { mesh: 0 }]; d.scenes[0].nodes = [0, 1] })).toBe("layout")
    expect(await refusedBy((d) => { d.scenes = [{ nodes: [0] }, { nodes: [0] }] })).toBe("layout")
    expect(await refusedBy((d) => { d.nodes = [{ mesh: 0 }, { children: [2] }, { children: [1] }] })).toBe("layout")
    expect(await refusedBy((d) => { d.nodes = [{ children: [0] }] })).toBe("layout")
    expect(await refusedBy((d) => { d.nodes[0].children = [5] })).toBe("layout")
    expect(await refusedBy((d) => { d.nodes[0].mesh = 3 })).toBe("layout")
    expect(await refusedBy((d) => { d.nodes = [{ children: [1, 2] }, { mesh: 0 }, { mesh: 0 }] })).toBeUndefined()
  })

  it("refuses a primitive that points at nothing", async () => {
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].attributes.POSITION = 9 })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].attributes = { NORMAL: 0 } })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].indices = 9 })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].mode = 9 })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives = "all" })).toBe("layout")
  })
})

describe("inspectGlb: a primitive's attributes are the standard ones, of POSITION's count, and bounded in bytes", () => {
  const refusedBy = async (edit: (document: Record<string, any>) => void, triangles = 100) => (await judge(buildModelGlb({ triangles, edit })) as { reason?: string }).reason
  /** A second accessor over the positions' own bytes, of `count` elements of `type`. */
  const another = (d: Record<string, any>, count: number, type = "VEC3", componentType = 5126) => d.accessors.push({ bufferView: 0, componentType, count, type }) - 1

  it("refuses an attribute far larger than POSITION, and any attribute or morph target that is not of POSITION's count", async () => {
    // POSITION is 3 vertices; the normals claim 300.
    expect(await refusedBy((d) => { d.accessors[0].count = 3; d.meshes[0].primitives[0].attributes.NORMAL = another(d, 300) })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].attributes.TEXCOORD_0 = another(d, 299, "VEC2") })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].count = 3; d.meshes[0].primitives[0].targets = [{ POSITION: another(d, 300) }] })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].targets = [{ POSITION: 0, NORMAL: another(d, 3) }] })).toBe("layout")
    expect(await refusedBy((d) => {
      const p = d.meshes[0].primitives[0]
      p.attributes.NORMAL = another(d, 300)
      p.attributes.TEXCOORD_0 = another(d, 300, "VEC2")
      p.attributes.COLOR_0 = another(d, 300, "VEC4", 5121)
      p.attributes.JOINTS_0 = another(d, 300, "VEC4", 5121)
      p.attributes.WEIGHTS_0 = another(d, 300, "VEC4", 5121)
      p.targets = [{ POSITION: another(d, 300), NORMAL: another(d, 300), TEXCOORD_0: another(d, 300, "VEC2") }]
    })).toBeUndefined()
  })

  it("allows only the standard attribute names, the numbered ones below the limit", async () => {
    const withAttribute = (name: string) => refusedBy((d) => { d.meshes[0].primitives[0].attributes[name] = 0 })
    for (const name of ["NORMAL", "TANGENT", "TEXCOORD_0", `TEXCOORD_${GLB_LIMITS.attributeSets - 1}`, "COLOR_1", "JOINTS_0", "WEIGHTS_3"]) expect(await withAttribute(name), name).toBeUndefined()
    for (const name of ["_CUSTOM", "position", "TEXCOORD", "TEXCOORD_", `TEXCOORD_${GLB_LIMITS.attributeSets}`, "TEXCOORD_01", "COLOR_999", "BINORMAL", "NORMAL_0"]) expect(await withAttribute(name), name).toBe("layout")
    const inTarget = (name: string) => refusedBy((d) => { d.meshes[0].primitives[0].targets = [{ [name]: 0 }] })
    for (const name of ["POSITION", "NORMAL", "TANGENT", "TEXCOORD_0", "COLOR_0"]) expect(await inTarget(name), name).toBeUndefined()
    for (const name of ["JOINTS_0", "WEIGHTS_0", "_CUSTOM"]) expect(await inTarget(name), name).toBe("layout")
  })

  it("refuses more attributes or morph targets on one primitive than the limits", async () => {
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].targets = Array.from({ length: GLB_LIMITS.morphTargetsPerPrimitive + 1 }, () => ({ POSITION: 0 })) })).toBe("too_complex")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].targets = Array.from({ length: GLB_LIMITS.morphTargetsPerPrimitive }, () => ({ POSITION: 0 })) })).toBeUndefined()
    expect(await refusedBy((d) => {
      const attributes = d.meshes[0].primitives[0].attributes
      for (const family of ["TEXCOORD", "COLOR", "JOINTS"]) for (let n = 0; n < 6; n++) attributes[`${family}_${n}`] = 0
    })).toBe("too_complex")
  })

  it("refuses primitives whose accessors together come to more bytes than the limit, though they share the same few bytes of file", () => {
    // 2,000,000 vertices of 12 bytes, used by 50 primitives with their normals: 2.4 GB of attributes from 24 MB of file.
    const count = 2_000_000
    const document = (uses: number) => ({
      asset: { version: "2.0" },
      buffers: [{ byteLength: count * 12 }],
      bufferViews: [{ buffer: 0, byteLength: count * 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, count, type: "VEC3" }],
      meshes: [{ primitives: Array.from({ length: uses }, () => ({ attributes: { POSITION: 0, NORMAL: 0 } })) }],
    })
    expect(glbDocumentProblem(document(50), count * 12)).toBe("too_complex")
    expect(glbDocumentProblem(document(5), count * 12)).toBeUndefined()
    expect(GLB_LIMITS.geometryBytes).toBe(1024 * 1024 * 1024)
  })

  it("refuses points, lines, strips and fans: a preview shows a plain list of triangles", async () => {
    for (const mode of [0, 1, 2, 3, 5, 6]) expect(await refusedBy((d) => { d.meshes[0].primitives[0].mode = mode }), String(mode)).toBe("not_triangles")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].mode = 4 })).toBeUndefined()
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].mode = 7 })).toBe("layout")
    // Many strips sharing one accessor on a 252-byte stride and a small index accessor: a viewer copies the whole of it for each.
    const strips = {
      asset: { version: "2.0" },
      buffers: [{ byteLength: 100_000 * 252 + 12 }],
      bufferViews: [{ buffer: 0, byteLength: 100_000 * 252, byteStride: 252 }, { buffer: 0, byteOffset: 100_000 * 252, byteLength: 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 100_000, type: "VEC3" }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
      meshes: [{ primitives: Array.from({ length: 5000 }, () => ({ attributes: { POSITION: 0 }, indices: 1, mode: 5 })) }],
    }
    expect(glbDocumentProblem(strips, 100_000 * 252 + 12)).toBe("not_triangles")
    // 9,000 placements of 5,000 points would have counted as no triangles at all.
    expect(await refusedBy((d) => {
      d.meshes[0].primitives[0].mode = 0
      d.nodes = Array.from({ length: 9000 }, () => ({ mesh: 0 }))
      d.scenes[0].nodes = d.nodes.map((_: unknown, i: number) => i)
    }, 5000)).toBe("not_triangles")
  })

  it("holds a skin's joints to the nodes there are", async () => {
    expect(await refusedBy((d) => { d.skins = [{ joints: [0] }]; d.nodes[0].skin = 0 })).toBeUndefined()
    expect(await refusedBy((d) => { d.skins = [{ joints: [4] }] })).toBe("layout")
    expect(await refusedBy((d) => { d.skins = [{ joints: Array.from({ length: 1000 }, () => 0) }] })).toBe("layout")
    expect(await refusedBy((d) => { d.skins = [{}] })).toBe("layout")
  })
})

describe("inspectGlb: a number the file supplies is a number, and every limit fails closed", () => {
  const refusedBy = async (edit: (document: Record<string, any>) => void, triangles = 100) => (await judge(buildModelGlb({ triangles, edit })) as { reason?: string }).reason

  it("refuses an accessor whose type or component type is a name every object has: constructor, __proto__, toString", async () => {
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(await refusedBy((d) => { d.accessors[0].type = name }), name).toBe("layout")
      expect(await refusedBy((d) => { d.accessors[0].componentType = name }), name).toBe("layout")
      // The same accessor as a second one beside honest geometry: its size must not reach the totals.
      expect(await refusedBy((d) => { d.accessors.push({ bufferView: 0, componentType: 5126, count: 300_000_000, type: name }) }), name).toBe("layout")
    }
    expect(await refusedBy((d) => { d.accessors[0].componentType = "5126" })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].type = ["VEC3"] })).toBe("layout")
  })

  it("refuses a count, an offset, a length, a stride or an index that is not a whole number from 0 up", async () => {
    const bad = [null, "3", 1.5, -1, 1e400, Number.NaN, [3], { valueOf: 3 }, true, 2 ** 53]
    for (const value of bad) {
      const label = JSON.stringify(value) ?? String(value)
      expect(await refusedBy((d) => { d.accessors[0].count = value }), `count ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.accessors[0].byteOffset = value }), `accessor offset ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.bufferViews[0].byteOffset = value }), `view offset ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.bufferViews[0].byteLength = value }), `view length ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.bufferViews[0].byteStride = value }), `stride ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.buffers[0].byteLength = value }), `buffer length ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.meshes[0].primitives[0].mode = value }), `mode ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.meshes[0].primitives[0].indices = value }), `indices ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.meshes[0].primitives[0].targets = value }), `targets ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.nodes[0].children = value }), `children ${label}`).toBe("layout")
      expect(await refusedBy((d) => { d.scenes[0].nodes = value }), `roots ${label}`).toBe("layout")
    }
  })

  it("refuses a scene, a material or a camera that is not there", async () => {
    expect(await refusedBy((d) => { d.scene = 1 })).toBe("layout")
    expect(await refusedBy((d) => { d.scene = "0" })).toBe("layout")
    expect(await refusedBy((d) => { d.meshes[0].primitives[0].material = 0 })).toBe("layout")
    expect(await refusedBy((d) => { d.materials = [{}]; d.meshes[0].primitives[0].material = 0 })).toBeUndefined()
    expect(await refusedBy((d) => { d.nodes[0].camera = 0 })).toBe("layout")
    expect(await refusedBy((d) => { d.cameras = [{ type: "perspective" }]; d.nodes[0].camera = 0 })).toBeUndefined()
  })

  it("refuses an accessor that is not aligned to its component's size, as the loader could not read it", async () => {
    expect(await refusedBy((d) => { d.accessors[0].byteOffset = 2; d.accessors[0].count -= 1 })).toBe("layout")
    expect(await refusedBy((d) => { d.accessors[0].byteOffset = 12; d.accessors[0].count -= 1 })).toBeUndefined()
  })
})

describe("inspectGlb: a view with a stride is charged as the loader uploads it", () => {
  /** One view of `rows` rows of `stride` bytes; `edit` adds the accessors and primitives. */
  const strided = (rows: number, stride: number, edit: (d: Record<string, any>) => void) => {
    const d: Record<string, any> = {
      asset: { version: "2.0" },
      buffers: [{ byteLength: rows * stride }],
      bufferViews: [{ buffer: 0, byteLength: rows * stride, byteStride: stride }],
      accessors: [],
      meshes: [{ primitives: [] }],
    }
    edit(d)
    return glbDocumentProblem(d, rows * stride)
  }
  const position = (count: number, byteOffset = 0) => ({ bufferView: 0, byteOffset, componentType: 5126, count, type: "VEC3" })

  it("refuses many accessors of differing counts over one view with a 252-byte stride: each is its own buffer of count × 252 bytes", () => {
    // 5,000 primitives of about 1,100 vertices: 65 MB counted by the element, 1.35 GB as the loader uploads them.
    // Each starts in its own row or has its own count, so the loader keeps each as a buffer of its own.
    const many = (primitives: number) => strided(1200, 252, (d) => {
      for (let i = 0; i < primitives; i++) {
        const firstRow = i % 25
        d.accessors.push(position(1175 - Math.floor(i / 25), firstRow * 252))
        d.meshes[0].primitives.push({ attributes: { POSITION: i } })
      }
    })
    expect(many(5000)).toBe("too_complex")
    expect(many(40)).toBeUndefined()
  })

  it("charges one interleaved buffer once, however many attributes and primitives read it", () => {
    // 500,000 rows of 252 bytes (126 MB) read as position, normal and tangent by nine primitives.
    expect(strided(500_000, 252, (d) => {
      d.accessors.push(position(500_000), position(500_000, 12), { ...position(500_000, 24), type: "VEC4" })
      for (let i = 0; i < 9; i++) d.meshes[0].primitives.push({ attributes: { POSITION: 0, NORMAL: 1, TANGENT: 2 } })
    })).toBeUndefined()
    // A different count, or a different component type, is another buffer over the same rows.
    expect(strided(500_000, 252, (d) => {
      for (let i = 0; i < 9; i++) {
        d.accessors.push(position(500_000 - i))
        d.meshes[0].primitives.push({ attributes: { POSITION: i } })
      }
    })).toBe("too_complex")
  })

  it("holds a strided accessor to what the loader reads: whole rows inside the view, a stride its component divides", () => {
    // The last row is cut short of its stride: the element fits, the loader's row does not.
    expect(glbDocumentProblem({ asset: { version: "2.0" }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36, byteStride: 24 }], accessors: [position(2)] }, 36)).toBe("layout")
    expect(glbDocumentProblem({ asset: { version: "2.0" }, buffers: [{ byteLength: 48 }], bufferViews: [{ buffer: 0, byteLength: 48, byteStride: 24 }], accessors: [position(2), position(2, 12)] }, 48)).toBeUndefined()
    expect(glbDocumentProblem({ asset: { version: "2.0" }, buffers: [{ byteLength: 52 }], bufferViews: [{ buffer: 0, byteLength: 52, byteStride: 26 }], accessors: [position(2)] }, 52)).toBe("layout")
    // A stride that is the element's own size is no interleaving at all.
    expect(glbDocumentProblem({ asset: { version: "2.0" }, buffers: [{ byteLength: 24 }], bufferViews: [{ buffer: 0, byteLength: 24, byteStride: 12 }], accessors: [position(2)] }, 24)).toBeUndefined()
  })
})

describe("inspectGlb: what a viewer builds from the scene is bounded", () => {
  const refusedBy = async (edit: (document: Record<string, any>) => void, triangles = 1) => (await judge(buildModelGlb({ triangles, edit })) as { reason?: string }).reason

  it("refuses a mesh of many parts placed many times, though it draws no triangle: each placement is a copy of every part", async () => {
    const place = (parts: number, placements: number) => (d: Record<string, any>) => {
      // One vertex a part: no triangle at all.
      d.accessors[0].count = 1
      d.meshes[0].primitives = Array.from({ length: parts }, () => ({ attributes: { POSITION: 0 } }))
      d.nodes = Array.from({ length: placements }, () => ({ mesh: 0 }))
      d.scenes[0].nodes = d.nodes.map((_: unknown, i: number) => i)
    }
    expect(await refusedBy(place(1000, 1000))).toBe("too_complex")
    expect(await refusedBy(place(100, 1000))).toBeUndefined()
    expect(GLB_LIMITS.placedPrimitives).toBe(100_000)
  })

  it("refuses nodes nested deeper than the limit", async () => {
    const chain = (depth: number) => (d: Record<string, any>) => {
      d.nodes = Array.from({ length: depth }, (_, i) => (i + 1 < depth ? { children: [i + 1] } : { mesh: 0 }))
      d.scenes[0].nodes = [0]
    }
    expect(await refusedBy(chain(GLB_LIMITS.nodeDepth))).toBeUndefined()
    expect(await refusedBy(chain(GLB_LIMITS.nodeDepth + 1))).toBe("too_complex")
  })

  it("charges morph targets as the viewer holds them", () => {
    const doc = (count: number, primitive: Record<string, unknown>) => ({
      asset: { version: "2.0" },
      buffers: [{ byteLength: count * 12 }],
      bufferViews: [{ buffer: 0, byteLength: count * 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, count, type: "VEC3" }],
      meshes: [{ primitives: [primitive] }],
    })
    // 250,000 vertices with 64 targets of position and normal: 16.25 M vertices (allowed), 0.2 GB of accessors, 512 MB more as the viewer's morph data.
    const targets = (n: number) => Array.from({ length: n }, () => ({ POSITION: 0, NORMAL: 0 }))
    expect(glbDocumentProblem(doc(250_000, { attributes: { POSITION: 0 }, targets: targets(64) }), 250_000 * 12)).toBeUndefined()
    expect(glbDocumentProblem(doc(300_000, { attributes: { POSITION: 0, NORMAL: 0 }, targets: Array.from({ length: 64 }, () => ({ POSITION: 0, NORMAL: 0, COLOR_0: 0 })) }), 300_000 * 12)).toBe("too_complex")
  })
})

describe("inspectGlb: what the materials make a viewer upload is bounded", () => {
  const eightK = () => pngHeader(8192, 8192)
  const judgeWith = async (images: Buffer[], edit: (document: Record<string, any>) => void) => (await judge(buildModelGlb({ images, edit })) as { reason?: string }).reason
  const material = (...textures: Array<[string, number]>) => {
    const out: Record<string, any> = { pbrMetallicRoughness: {} }
    for (const [slot, index] of textures) (slot === "baseColorTexture" || slot === "metallicRoughnessTexture" ? out.pbrMetallicRoughness : out)[slot] = { index }
    return out
  }

  it("charges a picture once for each sampler it is used with, with a third more for its smaller copies", async () => {
    const samplers = Array.from({ length: 5 }, (_, i) => ({ wrapS: i % 2 ? 10497 : 33071, magFilter: 9728 + (i % 2) }))
    const use = (count: number) => (d: Record<string, any>) => {
      d.samplers = samplers
      d.textures = Array.from({ length: count }, (_, i) => ({ source: 0, sampler: i }))
      d.materials = d.textures.map((_: unknown, i: number) => material(["normalTexture", i]))
    }
    // One 8K picture: four uploads are 5⅓ × 8192² pixels, five are 6⅔.
    expect(await judgeWith([eightK()], use(4))).toBeUndefined()
    expect(await judgeWith([eightK()], use(5))).toBe("image_too_large")
  })

  it("charges a picture used as colour and as data twice, and one used the same way by many textures once", async () => {
    const both = (d: Record<string, any>) => {
      d.textures = [{ source: 0 }, { source: 1 }, { source: 2 }]
      d.materials = [0, 1, 2].map((i) => material(["baseColorTexture", i], ["normalTexture", i]))
    }
    // Three 8K pictures, each as colour and as data: 6 uploads, 8 × 8192² pixels.
    expect(await judgeWith([eightK(), eightK(), eightK()], both)).toBe("image_too_large")
    const same = (d: Record<string, any>) => {
      d.textures = Array.from({ length: 200 }, (_, i) => ({ source: i % 3 }))
      d.materials = d.textures.map((_: unknown, i: number) => material(["baseColorTexture", i], ["emissiveTexture", i]))
    }
    expect(await judgeWith([eightK(), eightK(), eightK()], same)).toBeUndefined()
    // A picture no material uses is not uploaded.
    expect(await judgeWith([eightK(), eightK(), eightK(), eightK()], (d) => { d.textures = [{ source: 0 }] })).toBeUndefined()
  })

  it("reads a texture in an extension of a material, and a picture a texture names through an extension", async () => {
    const samplers = Array.from({ length: 5 }, () => ({}))
    expect(await judgeWith([eightK()], (d) => {
      d.samplers = samplers
      d.textures = samplers.map((_, i) => ({ sampler: i, extensions: { EXT_texture_webp: { source: 0 } } }))
      d.materials = [{ extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: 0 }, clearcoatRoughnessTexture: { index: 1 }, clearcoatNormalTexture: { index: 2 } }, KHR_materials_sheen: { sheenRoughnessTexture: { index: 3 } }, KHR_materials_transmission: { transmissionTexture: { index: 4 } } } }]
    })).toBe("image_too_large")
  })

  it("bounds its own work: a texture's pictures are counted once each and at most four, and a document's texture references are capped", async () => {
    const one = [pngHeader(64, 64)]
    const through = (count: number, source = 0) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`EXT_${i}`, { source }]))
    // The same picture named a thousand times is one picture.
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 0, extensions: through(1000) }]; d.materials = [material(["baseColorTexture", 0])] })).toBeUndefined()
    // Five different pictures behind one texture are too many.
    const five = Array.from({ length: 5 }, () => pngHeader(64, 64))
    expect(await judgeWith(five, (d) => { d.textures = [{ extensions: Object.fromEntries(five.map((_, i) => [`EXT_${i}`, { source: i }])) }] })).toBe("too_complex")
    expect(await judgeWith(five, (d) => { d.textures = [{ source: 0, extensions: Object.fromEntries([1, 2, 3].map((i) => [`EXT_${i}`, { source: i }])) }] })).toBeUndefined()
    // References: at the limit allowed, one more refused.
    const refs = (count: number) => (d: Record<string, any>) => {
      d.textures = [{ source: 0 }]
      d.materials = [{ extensions: { X: Array.from({ length: count }, () => ({ someTexture: { index: 0 } })) } }]
    }
    expect(await judgeWith(one, refs(GLB_LIMITS.textureReferences))).toBeUndefined()
    expect(await judgeWith(one, refs(GLB_LIMITS.textureReferences + 1))).toBe("too_complex")
  })

  it("judges the largest document it reads in time that grows with its size, not faster", { timeout: scaledTimeout(15_000) }, () => {
    // About 16 MB of JSON shaped to make the check work hardest: a texture with many sources, referenced many times.
    const sources = Object.fromEntries(Array.from({ length: 200_000 }, (_, i) => [`E${i}`, { source: 0 }]))
    const document = {
      asset: { version: "2.0" },
      images: [{ uri: "data:image/png;base64,AAAA" }],
      textures: [{ source: 0, extensions: sources }],
      materials: [{ extensions: { X: Array.from({ length: 400_000 }, () => ({ aTexture: { index: 0 } })) } }],
    }
    expect(JSON.stringify(document).length).toBeGreaterThan(12_000_000)
    const started = performance.now()
    expect(glbDocumentProblem(document)).toBe("too_complex")
    // 200,000 × 400,000 steps would take hours; linear work takes well under this on any machine.
    expect(performance.now() - started).toBeLessThan(scaledTimeout(3000))
  })

  it("refuses a texture, a sampler or a material texture that points at nothing", async () => {
    const one = [pngHeader(64, 64)]
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 0 }]; d.materials = [material(["baseColorTexture", 0])] })).toBeUndefined()
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 1 }] })).toBe("layout")
    expect(await judgeWith(one, (d) => { d.textures = [{}] })).toBe("layout")
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 0, sampler: 0 }] })).toBe("layout")
    expect(await judgeWith(one, (d) => { d.samplers = [{}]; d.textures = [{ source: 0, sampler: 1 }] })).toBe("layout")
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 0, extensions: { EXT_texture_webp: { source: 9 } } }] })).toBe("layout")
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 0 }]; d.materials = [material(["normalTexture", 1])] })).toBe("layout")
    expect(await judgeWith(one, (d) => { d.textures = [{ source: 0 }]; d.materials = [{ extensions: { KHR_materials_sheen: { sheenColorTexture: { index: -1 } } } }] })).toBe("layout")
  })
})

describe("inspectGlb: a previewable GLB's pictures are of a known type and a bounded size", () => {
  const withImages = async (...images: Buffer[]) => (await judge(buildModelGlb({ images })) as { reason?: string }).reason
  const inline = async (mime: string, bytes: Buffer) => (await judge(buildModelGlb({ edit: (d) => { d.images = [{ uri: `data:${mime};base64,${bytes.toString("base64")}` }] } })) as { reason?: string }).reason

  it("reads a picture's size from its header: PNG, JPEG and the three forms of WebP", async () => {
    const at = (bytes: Buffer) => imageHeaderSize((offset, length) => new Uint8Array(bytes.subarray(offset, offset + length)), bytes.length)
    expect(await at(pngHeader(4096, 2048))).toEqual({ type: "png", width: 4096, height: 2048 })
    expect(await at(jpegHeader(8192, 4096))).toEqual({ type: "jpeg", width: 8192, height: 4096 })
    // The frame header far into the file, behind a large application segment.
    expect(await at(jpegHeader(640, 480, 60_000))).toEqual({ type: "jpeg", width: 640, height: 480 })
    expect(await at(webpHeader("VP8 ", 1000, 500))).toEqual({ type: "webp", width: 1000, height: 500 })
    expect(await at(webpHeader("VP8L", 1000, 500))).toEqual({ type: "webp", width: 1000, height: 500 })
    expect(await at(webpHeader("VP8X", 16384, 9000))).toEqual({ type: "webp", width: 16384, height: 9000 })
  })

  it("refuses a 16384 × 16384 PNG, in the binary chunk and inline", async () => {
    expect(await withImages(pngHeader(16384, 16384))).toBe("image_too_large")
    expect(await inline("image/png", pngHeader(16384, 16384))).toBe("image_too_large")
    expect(await withImages(pngHeader(GLB_LIMITS.imageSide + 1, 16))).toBe("image_too_large")
    expect(await withImages(jpegHeader(16, GLB_LIMITS.imageSide + 1))).toBe("image_too_large")
    expect(await withImages(webpHeader("VP8X", 16384, 16384))).toBe("image_too_large")
    expect(await withImages(pngHeader(GLB_LIMITS.imageSide, GLB_LIMITS.imageSide))).toBeUndefined()
  })

  it("refuses pictures that are together more pixels than the limit, though each is allowed", async () => {
    const eightK = () => pngHeader(8192, 8192)
    expect(await withImages(eightK(), eightK(), eightK(), eightK())).toBeUndefined()
    expect(await withImages(eightK(), eightK(), eightK(), eightK(), pngHeader(16, 16))).toBe("image_too_large")
  })

  it("refuses an SVG data: image, and every other type than PNG, JPEG and WebP, whatever type it states", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>')
    expect(await inline("image/svg+xml", svg)).toBe("image_type")
    expect(await inline("image/png", svg)).toBe("image_type")
    expect(await withImages(svg)).toBe("image_type")
    const avif = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from("ftypavif"), Buffer.alloc(24)])
    const ktx2 = Buffer.concat([Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)])
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(24)])
    for (const other of [avif, ktx2, gif, Buffer.alloc(40), Buffer.from("x")]) expect(await withImages(other)).toBe("image_type")
    // A picture cut short of its size, a JPEG with no frame header, and a picture that is not base64.
    expect(await withImages(pngHeader(64, 64).subarray(0, 20))).toBe("image_type")
    expect(await withImages(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image_type")
    expect((await judge(buildModelGlb({ edit: (d) => { d.images = [{ uri: "data:image/png,%89PNG" }] } })) as { reason?: string }).reason).toBe("image_type")
    expect((await judge(buildModelGlb({ edit: (d) => { d.images = [{ mimeType: "image/png" }] } })) as { reason?: string }).reason).toBe("layout")
    expect((await judge(buildModelGlb({ edit: (d) => { d.images = [{ bufferView: 40 }] } })) as { reason?: string }).reason).toBe("layout")
  })
})
