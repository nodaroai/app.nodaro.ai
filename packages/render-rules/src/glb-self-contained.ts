/**
 * Whether a GLB file is one a viewer may open (decided 2026-12-27): a glTF 2.0
 * binary that is complete in itself and of a bounded size once opened. One
 * rule, run twice: by the server on the file it stores (the result says
 * `modelPreviewable`), and by the browser on the bytes it downloaded, before
 * any of them reaches a loader.
 *
 * A GLB is a 12-byte header (the magic `glTF`, the version, the file's whole
 * length), then chunks: first a JSON chunk (the scene's description), then at
 * most one binary chunk (its geometry and pictures). Two things in it can
 * hurt a viewer. The JSON can name files OUTSIDE the GLB by `uri`, and a
 * viewer that follows such a link fetches an address the file chose. And a
 * few bytes of JSON can ask for any amount of memory: an accessor that
 * states a count with no data behind it, a thousand views of the same bytes,
 * a tiny picture file that unpacks to a huge one. So a file is previewable
 * only when:
 *
 *   - its magic is `glTF`, its version 2, its stated length the file's own;
 *   - its first chunk is the JSON chunk, lies inside the file, is no larger
 *     than `GLB_MAX_JSON_BYTES` and parses as a JSON object;
 *   - a second chunk, when there is one, is the binary chunk and ends where
 *     the file does;
 *   - every `uri` anywhere in the JSON is a `data:` URI (the bytes inline).
 *     Every one, not only `buffers[].uri` and `images[].uri`: an extension
 *     that adds a link of its own is held to the same rule without being
 *     named here;
 *   - it uses no extension that needs a decoder the viewer does not carry
 *     (`GLB_DECODER_EXTENSIONS`: Draco, Meshopt, Basis Universal textures);
 *   - it holds no more of anything than `GLB_LIMITS` allows: nodes, meshes,
 *     primitives, accessors, buffer views, pictures, textures, samplers,
 *     materials, scenes, animations, skins and cameras; vertices, indices
 *     and triangles in all; meshes placed in the scene, and the triangles
 *     they come to;
 *   - its geometry is plain lists of triangles (no points, lines, strips or
 *     fans), each primitive carries
 *     only the standard attributes (POSITION, NORMAL, TANGENT, and
 *     TEXCOORD_n, COLOR_n, JOINTS_n, WEIGHTS_n below
 *     `GLB_LIMITS.attributeSets`), a bounded number of them and of morph
 *     targets, every one of POSITION's count, and the data of every accessor
 *     the primitives use comes to at most `GLB_LIMITS.geometryBytes`;
 *   - every number is backed by bytes: each buffer is the binary chunk or
 *     inline base64 and no longer than it, each buffer view lies inside its
 *     buffer (and the views together are no more than twice the buffers),
 *     each accessor has a buffer view, is not sparse, and its count of
 *     elements lies inside that view;
 *   - its nodes are a plain forest: each node has at most one parent, a
 *     scene's root has none and is listed once, and there is no loop;
 *   - every picture is a PNG, a JPEG or a WebP by its own first bytes, its
 *     header states a size of at most `GLB_LIMITS.imageSide` a side, the
 *     pictures together come to at most `GLB_LIMITS.imagePixels` pixels, and
 *     what the materials make a viewer upload (a picture once for each
 *     sampler and colour space it is used with, a third more for its
 *     smaller copies) comes to at most `GLB_LIMITS.texturePixels`.
 *
 * How the rule itself is written: a number the file supplies is used only
 * once it is known to be a whole number from 0 up (`isCount`), a name the
 * file supplies is looked up only in a `Map` or a `Set` (never as a key of a
 * plain object, where `constructor` or `__proto__` would find something),
 * and every limit is asked as `within(total, limit)`, which is false for
 * anything that is not a number at or under the limit. Its work grows with
 * the size of the JSON it reads and no faster.
 *
 * Animations and skins are counted but never judged further: the viewer
 * shows the model as it stands and takes both out of the document before it
 * loads anything (`model3d-viewer-engine.ts`), so their data is never read.
 *
 * The check reads the header, the JSON chunk and the first bytes of each
 * picture (never the geometry), so the server runs it on a file of any size
 * without holding it in memory.
 */
import { imageHeaderSize, type ImageBytesReader } from "./glb-image-size"

/** The largest JSON chunk read: a model's description is a few kilobytes to a few megabytes, whatever its geometry weighs. */
export const GLB_MAX_JSON_BYTES = 16 * 1024 * 1024

/** How deep the JSON is walked for `uri` values: a glTF document is a handful of levels. */
export const GLB_MAX_JSON_DEPTH = 64

/** Extensions whose data needs a decoder the viewer does not carry: a file that uses one is a download only. */
export const GLB_DECODER_EXTENSIONS: readonly string[] = ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu"]

/**
 * The most a previewable GLB may hold. Generous for a generated asset (the
 * densest mesh an Image to 3D run makes is 3,500,000 triangles, which is
 * 10,500,000 vertices when none is shared, with a few 8K texture maps), far
 * below what exhausts a browser tab.
 */
export const GLB_LIMITS = {
  nodes: 10_000,
  meshes: 10_000,
  /** Over all meshes. */
  primitives: 10_000,
  accessors: 50_000,
  bufferViews: 50_000,
  buffers: 16,
  images: 64,
  textures: 256,
  samplers: 256,
  materials: 1_024,
  scenes: 16,
  animations: 64,
  skins: 64,
  cameras: 64,
  /** Over all primitives (and their morph targets). */
  vertices: 20_000_000,
  indices: 30_000_000,
  triangles: 10_000_000,
  /** Nodes that place a mesh in the scene. */
  meshInstances: 10_000,
  /** The triangles of every placed mesh, a mesh placed twice counted twice. */
  instancedTriangles: 20_000_000,
  /** Attributes of one primitive. */
  attributesPerPrimitive: 16,
  /** Morph targets of one primitive. */
  morphTargetsPerPrimitive: 64,
  /** The numbered attributes allowed: TEXCOORD_0 to _7, and so on. */
  attributeSets: 8,
  /**
   * What the primitives make a viewer hold, 1 GiB: the data of every accessor
   * they use (attributes, morph targets, indices), each use counted; for an
   * accessor on a view with a stride, the whole rows it spans (count × stride),
   * each such span once; and the morph data a viewer builds (16 bytes for each
   * vertex, target and kind of data).
   */
  geometryBytes: 1024 * 1024 * 1024,
  /** Each placement of a mesh is a copy of every one of its primitives: the copies in all. */
  placedPrimitives: 100_000,
  /** How deep nodes may be nested (a root is 1). */
  nodeDepth: 256,
  /** The pictures one texture may name (its own and through extensions), counted once each. */
  textureSources: 4,
  /** The texture references of all materials together. */
  textureReferences: 16_384,
  /** A picture's longest side, in pixels. */
  imageSide: 8192,
  /** All pictures together, in pixels: four 8K maps. */
  imagePixels: 4 * 8192 * 8192,
  /** What the materials make a viewer upload, in pixels: each picture once per sampler and colour space it is used with, times 4/3 for its smaller copies. Four 8K maps come to 5⅓ × 8192². */
  texturePixels: 6 * 8192 * 8192,
} as const

const GLB_MAGIC = 0x46546c67 // "glTF", little-endian
const CHUNK_JSON = 0x4e4f534a // "JSON"
const CHUNK_BIN = 0x004e4942 // "BIN\0"
const HEADER_BYTES = 12
const CHUNK_HEADER_BYTES = 8

export type GlbRefusal =
  /** Shorter than a header and a chunk, or the magic is not `glTF`. */
  | "not_glb"
  /** A glTF binary of another version than 2. */
  | "version"
  /** The header's length is not the file's. */
  | "length"
  /** The first chunk is not a JSON chunk, or a chunk does not lie inside the file. */
  | "chunks"
  /** The JSON chunk is larger than the cap. */
  | "json_too_large"
  /** The JSON chunk is not UTF-8 JSON, is not an object, or nests deeper than the cap. */
  | "json_invalid"
  /** The JSON names a file outside the GLB. */
  | "external_uri"
  /** The file uses an extension that needs a decoder. */
  | "needs_decoder"
  /** More of something than `GLB_LIMITS` allows (or geometry instanced by an extension). */
  | "too_complex"
  /** A number with no bytes behind it: a buffer, view or accessor that does not fit, an accessor with no view or a sparse one, nodes that are not a plain forest, a reference to nothing. */
  | "layout"
  /** Geometry drawn as points, lines, a triangle strip or a triangle fan: a preview shows plain lists of triangles. */
  | "not_triangles"
  /** A picture that is not a PNG, a JPEG or a WebP by its own bytes (or whose header states no size). */
  | "image_type"
  /** A picture larger than the limits, or pictures that are together. */
  | "image_too_large"

export type GlbInspection = { readonly previewable: true } | { readonly previewable: false; readonly reason: GlbRefusal }

/** Reads `length` bytes at `offset` of the file (fewer only at its end). */
export type GlbReader = (offset: number, length: number) => Promise<Uint8Array> | Uint8Array

const refused = (reason: GlbRefusal): GlbInspection => ({ previewable: false, reason })

function u32(bytes: Uint8Array, at: number): number {
  return (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0
}

/** A `uri` that stays inside the file: the bytes inline. */
function isDataUri(value: string): boolean {
  return /^data:/i.test(value)
}

type DocumentRefusal = Extract<GlbRefusal, "json_invalid" | "external_uri" | "needs_decoder" | "too_complex" | "layout" | "not_triangles">

/** Where an embedded picture's bytes are. */
type ImageSource =
  /** `length` bytes at `offset` of buffer `buffer`. */
  | { readonly kind: "view"; readonly buffer: number; readonly offset: number; readonly length: number }
  /** Inline, in a `data:` URI. */
  | { readonly kind: "data"; readonly uri: string }

interface DocumentLayout {
  /** Each buffer's inline `data:` URI, or undefined for the binary chunk. */
  readonly bufferUris: ReadonlyArray<string | undefined>
  readonly images: readonly ImageSource[]
  /** One entry for each upload the materials cause: the picture's index, once per sampler and colour space it is used with. */
  readonly uploads: readonly number[]
}

/** The attribute names a primitive may carry: the glTF ones a viewer knows, the numbered ones below `GLB_LIMITS.attributeSets`. */
function knownAttribute(name: string, morphTarget: boolean): boolean {
  if (name === "POSITION" || name === "NORMAL" || name === "TANGENT") return true
  const numbered = /^(TEXCOORD|COLOR|JOINTS|WEIGHTS)_(0|[1-9]\d?)$/.exec(name)
  if (!numbered || Number(numbered[2]) >= GLB_LIMITS.attributeSets) return false
  return !morphTarget || numbered[1] === "TEXCOORD" || numbered[1] === "COLOR"
}

/** The material textures a viewer reads as colour (sRGB); every other one is data. */
const COLOUR_TEXTURES = new Set(["baseColorTexture", "emissiveTexture", "sheenColorTexture", "specularColorTexture", "diffuseTexture", "specularGlossinessTexture"])

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)
/** A whole number from 0 up, small enough to add up safely. */
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const isIndex = (value: unknown, length: number): value is number => isCount(value) && value < length
/** A limit, asked so that it fails closed: true only for a number at or under it (never for NaN or anything that is not a number). */
const within = (value: unknown, limit: number): boolean => typeof value === "number" && value <= limit
/** A value the file may leave out: its default when it is absent, itself (to be judged) when it is anything else, null included. */
const orDefault = (value: unknown, fallback: unknown): unknown => (value === undefined ? fallback : value)

// Looked up by a value the file supplies: Maps, whose only keys are these.
const COMPONENT_BYTES: ReadonlyMap<unknown, number> = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]])
const TYPE_COMPONENTS: ReadonlyMap<unknown, number> = new Map([["SCALAR", 1], ["VEC2", 2], ["VEC3", 3], ["VEC4", 4], ["MAT2", 4], ["MAT3", 9], ["MAT4", 16]])

/** Bytes a viewer holds for each vertex, target and kind of data (position, normal, colour) of a primitive with morph targets. */
const MORPH_TEXEL_BYTES = 16

/** The payload of a base64 `data:` URI, or nothing for any other form. */
function base64Payload(uri: string): string | undefined {
  const comma = uri.indexOf(",")
  if (comma < 0 || !/^data:[^,]*;base64$/i.test(uri.slice(0, comma))) return undefined
  return uri.slice(comma + 1)
}

/** How many bytes a base64 payload decodes to. */
function base64Bytes(payload: string): number {
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0
  return Math.floor((payload.length * 3) / 4) - padding
}

function decodeBase64(payload: string): Uint8Array | undefined {
  try {
    const text = atob(payload)
    const out = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
    return out
  } catch {
    return undefined
  }
}

/** A top-level list of objects: empty when absent, nothing when it is anything else. */
function listOf(doc: Json, key: string): Json[] | undefined {
  const value = doc[key]
  if (value === undefined) return []
  return Array.isArray(value) && value.every(isObject) ? (value as Json[]) : undefined
}

/**
 * Judge a glTF document (the parsed JSON chunk) whose binary chunk is
 * `binBytes` long: its links, its extensions, its counts, and whether every
 * number in it is backed by bytes. Answers what is wrong, or where its
 * pictures are (their headers are read by `inspectGlb`).
 */
function documentLayout(document: unknown, binBytes: number): { readonly problem: DocumentRefusal } | DocumentLayout {
  const no = (problem: DocumentRefusal) => ({ problem })
  if (!isObject(document)) return no("json_invalid")
  // Every `uri` at any depth, walked without recursion (a hostile document cannot exhaust the stack).
  const stack: Array<{ value: unknown; depth: number }> = [{ value: document, depth: 0 }]
  while (stack.length > 0) {
    const { value, depth } = stack.pop()!
    if (typeof value !== "object" || value === null) continue
    if (depth > GLB_MAX_JSON_DEPTH) return no("json_invalid")
    if (Array.isArray(value)) {
      for (const item of value) stack.push({ value: item, depth: depth + 1 })
      continue
    }
    for (const [key, child] of Object.entries(value)) {
      // A `uri` is a string in every glTF schema; anything else under that name is refused, not guessed at.
      if (key.toLowerCase() === "uri" && !(typeof child === "string" && isDataUri(child))) return no("external_uri")
      // Geometry repeated by an extension is outside what the counts below see.
      if (key === "EXT_mesh_gpu_instancing") return no("too_complex")
      stack.push({ value: child, depth: depth + 1 })
    }
  }
  for (const list of [document.extensionsUsed, document.extensionsRequired]) {
    if (list === undefined) continue
    if (!Array.isArray(list)) return no("json_invalid")
    if (list.some((name) => typeof name === "string" && GLB_DECODER_EXTENSIONS.includes(name))) return no("needs_decoder")
    if (list.includes("EXT_mesh_gpu_instancing")) return no("too_complex")
  }

  const lists: Record<string, Json[]> = {}
  for (const key of ["nodes", "meshes", "accessors", "bufferViews", "buffers", "images", "textures", "samplers", "materials", "scenes", "animations", "skins", "cameras"] as const) {
    const list = listOf(document, key)
    if (!list) return no("json_invalid")
    if (!within(list.length, GLB_LIMITS[key])) return no("too_complex")
    lists[key] = list
  }
  const { nodes, meshes, accessors, bufferViews, buffers, images, textures, samplers, materials, scenes, skins, cameras } = lists as Record<string, Json[]>
  if (document.scene !== undefined && !isIndex(document.scene, scenes!.length)) return no("layout")

  // Buffers: the binary chunk (the first one only) or inline base64, and no longer than it.
  const bufferBytes: number[] = []
  const bufferUris: Array<string | undefined> = []
  let allBufferBytes = 0
  for (const [i, buffer] of buffers!.entries()) {
    if (!isCount(buffer.byteLength)) return no("layout")
    let available: number
    if (buffer.uri === undefined) {
      if (i !== 0) return no("layout")
      available = binBytes
      bufferUris.push(undefined)
    } else {
      const payload = typeof buffer.uri === "string" ? base64Payload(buffer.uri) : undefined
      if (payload === undefined) return no("layout")
      available = base64Bytes(payload)
      bufferUris.push(buffer.uri as string)
    }
    if (!within(buffer.byteLength, available)) return no("layout")
    bufferBytes.push(buffer.byteLength)
    allBufferBytes += buffer.byteLength
  }

  // Buffer views: inside their buffer; together no more than twice the buffers (a viewer copies each view).
  let allViewBytes = 0
  const viewBytes: number[] = []
  const viewStrides: Array<number | undefined> = []
  for (const view of bufferViews!) {
    const offset = orDefault(view.byteOffset, 0)
    if (!isIndex(view.buffer, bufferBytes.length) || !isCount(offset) || !isCount(view.byteLength) || view.byteLength === 0) return no("layout")
    if (!within(offset + view.byteLength, bufferBytes[view.buffer]!)) return no("layout")
    if (view.byteStride !== undefined && !(isCount(view.byteStride) && view.byteStride >= 4 && view.byteStride <= 252)) return no("layout")
    allViewBytes += view.byteLength
    if (!within(allViewBytes, 2 * allBufferBytes)) return no("layout")
    viewBytes.push(view.byteLength)
    viewStrides.push(view.byteStride as number | undefined)
  }

  // Accessors: a view behind each, never sparse, aligned, and all of what a loader reads for it inside the view.
  const accessorCounts: number[] = []
  /** What a use of the accessor makes a viewer hold: its own data, or (on a view with a stride) the rows it spans. */
  const accessorBytes: number[] = []
  /** For an accessor on a view with a stride: the span of rows a loader keeps once, however many accessors read it. */
  const accessorSpans: Array<string | undefined> = []
  for (const accessor of accessors!) {
    if (accessor.sparse !== undefined || !isIndex(accessor.bufferView, viewBytes.length)) return no("layout")
    const componentBytes = COMPONENT_BYTES.get(accessor.componentType)
    const components = TYPE_COMPONENTS.get(accessor.type)
    const offset = orDefault(accessor.byteOffset, 0)
    if (componentBytes === undefined || components === undefined || !isCount(offset) || !isCount(accessor.count) || accessor.count === 0) return no("layout")
    // A loader reads the data as numbers of the component's size, which must then start on a multiple of it.
    if (offset % componentBytes !== 0) return no("layout")
    const element = componentBytes * components
    const stride = viewStrides[accessor.bufferView]
    if (stride === undefined || stride === element) {
      if (!within(offset + accessor.count * element, viewBytes[accessor.bufferView]!)) return no("layout")
      accessorBytes.push(accessor.count * element)
      accessorSpans.push(undefined)
    } else {
      // Interleaved: a loader keeps `count` whole rows from the row the accessor starts in, as numbers of the component's size.
      if (stride < element || stride % componentBytes !== 0 || (offset % stride) + element > stride) return no("layout")
      const firstRow = Math.floor(offset / stride)
      if (!within((firstRow + accessor.count) * stride, viewBytes[accessor.bufferView]!)) return no("layout")
      accessorBytes.push(accessor.count * stride)
      accessorSpans.push(`${accessor.bufferView}:${accessor.componentType as number}:${firstRow}:${accessor.count}`)
    }
    accessorCounts.push(accessor.count)
  }

  // Meshes: triangles only, standard attributes only, every one of POSITION's count; what they come to in vertices, indices, triangles and bytes.
  const meshTriangles: number[] = []
  const meshPrimitives: number[] = []
  const chargedSpans = new Set<string>()
  let primitives = 0
  let vertices = 0
  let indices = 0
  let triangles = 0
  let geometryBytes = 0
  /** Charge one use of an accessor: its data, or the rows it spans when no earlier use charged them. */
  const charge = (accessor: number): void => {
    const span = accessorSpans[accessor]
    if (span !== undefined) {
      if (chargedSpans.has(span)) return
      chargedSpans.add(span)
    }
    geometryBytes += accessorBytes[accessor]!
  }
  for (const mesh of meshes!) {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.every(isObject)) return no("layout")
    primitives += mesh.primitives.length
    if (!within(primitives, GLB_LIMITS.primitives)) return no("too_complex")
    let ofMesh = 0
    for (const primitive of mesh.primitives as Json[]) {
      const attributes = primitive.attributes
      if (!isObject(attributes) || !isIndex(attributes.POSITION, accessorCounts.length)) return no("layout")
      if (primitive.material !== undefined && !isIndex(primitive.material, materials!.length)) return no("layout")
      const points = accessorCounts[attributes.POSITION]!
      const targets = orDefault(primitive.targets, [])
      if (!Array.isArray(targets) || !targets.every(isObject)) return no("layout")
      if (!within(Object.keys(attributes).length, GLB_LIMITS.attributesPerPrimitive) || !within(targets.length, GLB_LIMITS.morphTargetsPerPrimitive)) return no("too_complex")
      // Every attribute, of the primitive and of each morph target: a known name, an accessor of POSITION's count.
      const morphKinds = new Set<string>()
      for (const [set, morphTarget] of [[attributes, false], ...(targets as Json[]).map((target) => [target, true])] as Array<[Json, boolean]>) {
        const names = Object.keys(set)
        if (!within(names.length, GLB_LIMITS.attributesPerPrimitive)) return no("too_complex")
        for (const name of names) {
          const accessor = set[name]
          if (!knownAttribute(name, morphTarget) || !isIndex(accessor, accessorCounts.length) || accessorCounts[accessor] !== points) return no("layout")
          charge(accessor)
          if (morphTarget) morphKinds.add(name)
        }
      }
      vertices += (1 + targets.length) * points
      // The morph data a viewer builds: one value of 16 bytes for each vertex, target and kind of data.
      geometryBytes += points * targets.length * morphKinds.size * MORPH_TEXEL_BYTES
      let drawn = points
      if (primitive.indices !== undefined) {
        if (!isIndex(primitive.indices, accessorCounts.length)) return no("layout")
        drawn = accessorCounts[primitive.indices]!
        indices += drawn
        charge(primitive.indices)
      }
      // A plain list of triangles only. Points and lines (modes 0 to 3) are not previewed, and neither are strips and
      // fans (5 and 6): a viewer rebuilds each such primitive as a copy of all its data, which no shared charge covers.
      const mode = orDefault(primitive.mode, 4)
      if (!isCount(mode) || mode > 6) return no("layout")
      if (mode !== 4) return no("not_triangles")
      ofMesh += Math.floor(drawn / 3)
      if (!within(vertices, GLB_LIMITS.vertices) || !within(indices, GLB_LIMITS.indices) || !within(geometryBytes, GLB_LIMITS.geometryBytes)) return no("too_complex")
    }
    triangles += ofMesh
    if (!within(triangles, GLB_LIMITS.triangles)) return no("too_complex")
    meshTriangles.push(ofMesh)
    meshPrimitives.push(mesh.primitives.length)
  }

  // Nodes: a plain forest, so nothing is reached twice; and what the placed meshes come to.
  const parents = new Array<number>(nodes!.length).fill(0)
  let meshInstances = 0
  let instancedTriangles = 0
  let placedPrimitives = 0
  for (const node of nodes!) {
    const children = orDefault(node.children, [])
    if (!Array.isArray(children) || !children.every((c) => isIndex(c, nodes!.length))) return no("layout")
    for (const child of children as number[]) if (++parents[child]! > 1) return no("layout")
    if (node.camera !== undefined && !isIndex(node.camera, cameras!.length)) return no("layout")
    if (node.mesh !== undefined) {
      if (!isIndex(node.mesh, meshTriangles.length)) return no("layout")
      meshInstances += 1
      instancedTriangles += meshTriangles[node.mesh]!
      placedPrimitives += meshPrimitives[node.mesh]!
      if (!within(meshInstances, GLB_LIMITS.meshInstances) || !within(instancedTriangles, GLB_LIMITS.instancedTriangles) || !within(placedPrimitives, GLB_LIMITS.placedPrimitives)) return no("too_complex")
    }
  }
  const rooted = new Array<boolean>(nodes!.length).fill(false)
  for (const scene of scenes!) {
    const roots = orDefault(scene.nodes, [])
    if (!Array.isArray(roots) || !roots.every((r) => isIndex(r, nodes!.length))) return no("layout")
    for (const root of roots as number[]) {
      if (parents[root] !== 0 || rooted[root]) return no("layout")
      rooted[root] = true
    }
  }
  // No loop, and no deeper than the limit: walking down from the nodes without a parent reaches every node.
  const walk: Array<[node: number, depth: number]> = []
  let reached = 0
  for (let i = 0; i < nodes!.length; i++) if (parents[i] === 0) walk.push([i, 1])
  while (walk.length > 0) {
    const [index, depth] = walk.pop()!
    if (!within(depth, GLB_LIMITS.nodeDepth)) return no("too_complex")
    reached += 1
    for (const child of (nodes![index]!.children as number[] | undefined) ?? []) walk.push([child, depth + 1])
  }
  if (reached !== nodes!.length) return no("layout")

  // Skins: joints that are nodes, no more of them than there are nodes (the viewer takes skins out; this keeps the document honest).
  for (const skin of skins!) {
    if (!Array.isArray(skin.joints) || !within(skin.joints.length, nodes!.length) || !skin.joints.every((j) => isIndex(j, nodes!.length))) return no("layout")
  }

  // Textures: a picture and a sampler that exist. A texture may name its picture itself or through an extension (a WebP one); each picture counts once.
  const textureSources: number[][] = []
  for (const texture of textures!) {
    if (texture.sampler !== undefined && !isIndex(texture.sampler, samplers!.length)) return no("layout")
    const sources = new Set<number>()
    const named: unknown[] = texture.source === undefined ? [] : [texture.source]
    if (texture.extensions !== undefined) {
      if (!isObject(texture.extensions)) return no("layout")
      for (const extension of Object.values(texture.extensions)) if (isObject(extension) && extension.source !== undefined) named.push(extension.source)
    }
    for (const source of named) {
      if (!isIndex(source, images!.length)) return no("layout")
      sources.add(source)
      if (!within(sources.size, GLB_LIMITS.textureSources)) return no("too_complex")
    }
    if (sources.size === 0) return no("layout")
    textureSources.push([...sources])
  }

  // Materials: what they make a viewer upload. A picture is uploaded once for each sampler and colour space it is used with.
  // Each (texture, colour space) pair is worked through once, however often it is referenced.
  const seenUses = new Set<number>()
  const uploaded = new Set<string>()
  const uploads: number[] = []
  let textureReferences = 0
  for (const material of materials!) {
    const walk: unknown[] = [material]
    while (walk.length > 0) {
      const value = walk.pop()
      if (typeof value !== "object" || value === null) continue
      if (Array.isArray(value)) {
        for (const item of value) walk.push(item)
        continue
      }
      for (const [key, child] of Object.entries(value)) {
        if (key.endsWith("Texture") && isObject(child) && child.index !== undefined) {
          if (!isIndex(child.index, textureSources.length)) return no("layout")
          textureReferences += 1
          if (!within(textureReferences, GLB_LIMITS.textureReferences)) return no("too_complex")
          const colour = COLOUR_TEXTURES.has(key)
          const use = child.index * 2 + (colour ? 1 : 0)
          if (!seenUses.has(use)) {
            seenUses.add(use)
            for (const source of textureSources[child.index]!) {
              const upload = `${source}:${String(textures![child.index]!.sampler)}:${colour ? "colour" : "data"}`
              if (!uploaded.has(upload)) {
                uploaded.add(upload)
                uploads.push(source)
              }
            }
          }
        }
        walk.push(child)
      }
    }
  }

  // Pictures: where each one's bytes are.
  const sources: ImageSource[] = []
  for (const image of images!) {
    if (image.bufferView !== undefined) {
      if (!isIndex(image.bufferView, bufferViews!.length)) return no("layout")
      const view = bufferViews![image.bufferView]!
      // Both were judged as whole numbers above.
      sources.push({ kind: "view", buffer: view.buffer as number, offset: (view.byteOffset as number | undefined) ?? 0, length: view.byteLength as number })
    } else if (typeof image.uri === "string") {
      sources.push({ kind: "data", uri: image.uri })
    } else {
      return no("layout")
    }
  }
  return { bufferUris, images: sources, uploads }
}

/**
 * What is wrong with a glTF document (the parsed JSON chunk) whose binary
 * chunk is `binBytes` long, or nothing. Its pictures' own sizes are not
 * judged here: `inspectGlb` reads their headers.
 */
export function glbDocumentProblem(document: unknown, binBytes = 0): DocumentRefusal | undefined {
  const layout = documentLayout(document, binBytes)
  return "problem" in layout ? layout.problem : undefined
}

/**
 * Judge a GLB file of `fileBytes` bytes through `read`. Never throws for what
 * the file holds; a failing `read` (a disk or network error) is thrown as is.
 */
export async function inspectGlb(read: GlbReader, fileBytes: number): Promise<GlbInspection> {
  if (!Number.isSafeInteger(fileBytes) || fileBytes < HEADER_BYTES + CHUNK_HEADER_BYTES) return refused("not_glb")
  const head = await read(0, HEADER_BYTES + CHUNK_HEADER_BYTES)
  if (head.length < HEADER_BYTES + CHUNK_HEADER_BYTES || u32(head, 0) !== GLB_MAGIC) return refused("not_glb")
  if (u32(head, 4) !== 2) return refused("version")
  if (u32(head, 8) !== fileBytes) return refused("length")
  const jsonBytes = u32(head, HEADER_BYTES)
  if (u32(head, HEADER_BYTES + 4) !== CHUNK_JSON) return refused("chunks")
  const jsonEnd = HEADER_BYTES + CHUNK_HEADER_BYTES + jsonBytes
  if (jsonBytes === 0 || jsonEnd > fileBytes) return refused("chunks")
  if (jsonBytes > GLB_MAX_JSON_BYTES) return refused("json_too_large")
  // What follows the JSON is nothing, or exactly one binary chunk that ends where the file does.
  let binBytes = 0
  if (jsonEnd !== fileBytes) {
    if (fileBytes - jsonEnd < CHUNK_HEADER_BYTES) return refused("chunks")
    const next = await read(jsonEnd, CHUNK_HEADER_BYTES)
    if (next.length < CHUNK_HEADER_BYTES || u32(next, 4) !== CHUNK_BIN) return refused("chunks")
    binBytes = u32(next, 0)
    if (jsonEnd + CHUNK_HEADER_BYTES + binBytes !== fileBytes) return refused("chunks")
  }
  const binStart = jsonEnd + CHUNK_HEADER_BYTES
  const json = await read(HEADER_BYTES + CHUNK_HEADER_BYTES, jsonBytes)
  if (json.length !== jsonBytes) return refused("chunks")
  let document: unknown
  try {
    document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json))
  } catch {
    return refused("json_invalid")
  }
  const layout = documentLayout(document, binBytes)
  if ("problem" in layout) return refused(layout.problem)

  // Each picture's size, from its header, before any of it is decoded.
  const decoded = new Map<string, Uint8Array | undefined>()
  const inline = (uri: string): Uint8Array | undefined => {
    if (!decoded.has(uri)) {
      const payload = base64Payload(uri)
      decoded.set(uri, payload === undefined ? undefined : decodeBase64(payload))
    }
    return decoded.get(uri)
  }
  let pixels = 0
  const imagePixels: number[] = []
  for (const image of layout.images) {
    let readImage: ImageBytesReader
    let imageBytes: number
    const bufferUri = image.kind === "view" ? layout.bufferUris[image.buffer] : image.uri
    if (bufferUri === undefined) {
      // In the binary chunk: read from the file, inside the picture's own view.
      const view = image as Extract<ImageSource, { kind: "view" }>
      imageBytes = view.length
      readImage = (offset, length) => read(binStart + view.offset + offset, Math.max(0, Math.min(length, view.length - offset)))
    } else {
      const bytes = inline(bufferUri)
      if (!bytes) return refused("image_type")
      const from = image.kind === "view" ? image.offset : 0
      const to = image.kind === "view" ? Math.min(bytes.length, image.offset + image.length) : bytes.length
      const own = bytes.subarray(from, to)
      imageBytes = own.length
      readImage = (offset, length) => own.subarray(offset, offset + length)
    }
    const size = await imageHeaderSize(readImage, imageBytes)
    if (!size) return refused("image_type")
    if (!within(size.width, GLB_LIMITS.imageSide) || !within(size.height, GLB_LIMITS.imageSide)) return refused("image_too_large")
    imagePixels.push(size.width * size.height)
    pixels += size.width * size.height
    if (!within(pixels, GLB_LIMITS.imagePixels)) return refused("image_too_large")
  }
  // What the materials upload: each use of a picture, with its smaller copies (a third more).
  let uploadedPixels = 0
  for (const image of layout.uploads) uploadedPixels += imagePixels[image]!
  if (!within((uploadedPixels * 4) / 3, GLB_LIMITS.texturePixels)) return refused("image_too_large")
  return { previewable: true }
}

/** Judge a GLB held whole in memory (the browser's downloaded bytes). */
export function inspectGlbBytes(bytes: Uint8Array): Promise<GlbInspection> {
  return inspectGlb((offset, length) => bytes.subarray(offset, Math.min(bytes.length, offset + length)), bytes.length)
}
