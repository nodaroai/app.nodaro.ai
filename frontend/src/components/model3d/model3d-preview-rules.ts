import type { Model3dResult } from "@nodaro/shared/media"

/**
 * When a 3D model result gets a rotatable preview (decided 2026-12-27), and
 * what the viewer may load. Plain rules, no three.js: the viewer itself is a
 * separate chunk that is fetched only after these say yes.
 */

/** A megabyte as the file card states sizes (`formatModelBytes`): 1024 × 1024 bytes. The docs and the "Load preview" label use the same one. */
const MB = 1024 * 1024

/** A model up to this size (32 MB) is loaded as soon as its preview scrolls into view, and an unasked load reads no more than this. */
export const MODEL3D_PREVIEW_AUTO_MAX_BYTES = 32 * MB

/** A model above the automatic size and up to this one (128 MB) is loaded when the person asks ("Load preview"); a larger one is a download only. */
export const MODEL3D_PREVIEW_MAX_BYTES = 128 * MB

/**
 * `none`: the file card only. `ask`: the file card and a "Load preview"
 * button with the size. `auto`: the preview loads when it comes into view.
 */
export type Model3dPreviewDecision = "none" | "ask" | "auto"

/** Why a model has no preview: its format, the file itself, the browser, or its size. */
export type Model3dNoPreviewReason = "format" | "file" | "webgl" | "size"

interface PreviewEnv {
  /** The file is on the deployment's own storage. */
  readonly ownStorage: boolean
  readonly webgl: boolean
}

type PreviewFacts = Pick<Model3dResult, "previewable" | "modelUrl" | "bytes" | "format">

/** Why `model` has no preview here, or nothing when it has one. */
export function model3dNoPreviewReason(model: PreviewFacts, env: PreviewEnv): Model3dNoPreviewReason | undefined {
  if (model.format !== "glb" || !model.modelUrl) return "format"
  if (!model.previewable || !env.ownStorage) return "file"
  if (!env.webgl) return "webgl"
  if (model.bytes !== undefined && model.bytes > MODEL3D_PREVIEW_MAX_BYTES) return "size"
  return undefined
}

/**
 * A preview is offered only for a GLB the server checked when it stored it
 * (`previewable`), kept on the deployment's own storage, in a browser that can
 * draw it. Its stated size (the result's `modelBytes`) decides only whether
 * it starts by itself; how much is read is capped by how it started
 * (`model3dPreviewReadCap`), never by what the result states.
 */
export function model3dPreviewDecision(model: PreviewFacts, env: PreviewEnv): Model3dPreviewDecision {
  if (model3dNoPreviewReason(model, env) !== undefined) return "none"
  if (model.bytes === undefined) return "ask"
  return model.bytes > MODEL3D_PREVIEW_AUTO_MAX_BYTES ? "ask" : "auto"
}

/** The most a load may read: the automatic size for one that started by itself, the largest size only for one the person pressed "Load preview" for. */
export function model3dPreviewReadCap(byPress: boolean): number {
  return byPress ? MODEL3D_PREVIEW_MAX_BYTES : MODEL3D_PREVIEW_AUTO_MAX_BYTES
}

/**
 * The one address rule of the viewer's loader. The viewer is handed the
 * model's bytes, already downloaded and checked, so the loader has nothing to
 * fetch: the only addresses it may resolve are bytes held inline (`data:`) and
 * the in-memory pictures it makes from the file's own bytes (`blob:`). Any
 * other address — a relative name, an http(s) link, a protocol-relative one —
 * throws, which fails the load and leaves the file card.
 */
export function guardViewerUrl(url: string): string {
  if (typeof url === "string" && /^(?:data|blob):/i.test(url)) return url
  throw new Error("The 3D preview loads nothing but the model file itself.")
}

let webglSupport: boolean | undefined

/** Whether this browser can open a WebGL context (asked once: a probe context is itself one of the few a page may hold). */
export function webglAvailable(): boolean {
  if (webglSupport !== undefined) return webglSupport
  try {
    const canvas = document.createElement("canvas")
    const context = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null
    webglSupport = Boolean(context)
    // Give the probe's context back at once.
    context?.getExtension("WEBGL_lose_context")?.loseContext()
  } catch {
    webglSupport = false
  }
  return webglSupport
}

/** For tests: forget the probe's answer. */
export function resetWebglProbeForTests(): void {
  webglSupport = undefined
}
