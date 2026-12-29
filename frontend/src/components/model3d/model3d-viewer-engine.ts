/**
 * The 3D preview's viewer (decided 2026-12-27): three.js, loaded only through
 * a dynamic `import()` from `model3d-preview.tsx`, so no page pays for it
 * until a preview opens.
 *
 * What it may load: nothing. It is handed the model's bytes, downloaded and
 * checked by `fetchModelForPreview`, and parses them in place. The loader's
 * every address goes through `guardViewerUrl`, which lets through only bytes
 * held inline (`data:`) and the in-memory pictures the loader makes from the
 * file's own bytes (`blob:`): were a link to another file to reach it despite
 * the check, the load fails instead of fetching it. No Draco, Meshopt or
 * Basis decoder is registered (none is fetched, none is bundled): a file that
 * needs one is refused before it gets here and shows its file card. The
 * loader runs no script from a file: of three's GLTFLoader, only buffers and
 * pictures are ever fetched, both through the guarded manager; the file's
 * animations and skins are taken out before anything is loaded
 * (`withoutMotion`), and its cameras and unknown extensions are not used.
 *
 * Memory: the downloaded bytes are parsed where they are (no copy of the
 * file is made here; the loader makes its own of the parts it keeps), and
 * nothing here holds them once the model is parsed.
 *
 * How it draws: one frame when something changed (a drag, a resize, coming
 * back into view), never a running loop; nothing moves by itself, so there is
 * no motion to reduce. It draws nothing while out of view or while the tab is
 * hidden. `dispose()` frees the geometry, materials, textures, the
 * environment, the controls and the WebGL context, and so does a failure at
 * any step after the context was opened.
 *
 * Where it is (`surface`): on the editor's canvas and in a dialog the wheel
 * zooms and one finger rotates. On a page that scrolls, the preview must not
 * trap the scroll: the wheel zooms only with Ctrl or ⌘ held (a plain wheel is
 * left to the page and reported through `onPlainWheel`), one finger scrolls
 * the page (`touch-action: pan-y`) and two fingers rotate and zoom.
 */
import {
  Box3,
  LoadingManager,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Sphere,
  Spherical,
  TOUCH,
  Vector3,
  WebGLRenderer,
  type Material,
  type Mesh,
  type Object3D,
  type Texture,
} from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import { guardViewerUrl } from "./model3d-preview-rules"

/** Where a preview is: on the editor's canvas, in a dialog, or on a page that scrolls. */
export type Model3dPreviewSurface = "canvas" | "dialog" | "page"

/** Where the view is, as a person would say it. */
export interface Model3dView {
  /** How far around the model the eye is, in whole degrees (0 to 359). */
  readonly turn: number
  /** How far above (or, negative, below) level the eye is, in whole degrees (-89 to 89). */
  readonly tilt: number
  /** How near the eye is, in percent of the first view (100 at the start, larger is nearer). */
  readonly zoom: number
}

export interface Model3dViewer {
  /** Turn the view around the model: `azimuth` to the side, `polar` up or down, in radians. */
  orbit(azimuth: number, polar: number): void
  /** Move the eye nearer (`factor` below 1) or farther (above 1). */
  zoom(factor: number): void
  /** Move the view sideways and up or down, in fractions of what is in view (0.1 is a tenth of the view). */
  pan(right: number, up: number): void
  /** Back to the first view. */
  resetView(): void
  /** Where the view is now. */
  view(): Model3dView
  /** The canvas's size on the page, in CSS pixels. */
  resize(width: number, height: number): void
  /** Whether the preview is in view in a visible tab: nothing is drawn while it is not. */
  setActive(active: boolean): void
  dispose(): void
}

const FIELD_OF_VIEW = 35
const POLAR_EDGE = 0.01

/**
 * The preview shows the model as it stands: it plays no animation and poses
 * no skeleton. So both are taken out of the document before the loader reads
 * anything (a loader plugin's `beforeRoot`, which runs ahead of every load):
 * the loader would otherwise read every animation's data and build a track
 * for every channel, and a skeleton for every skin, whatever their size. The
 * marks the loader made from the skins (which nodes are bones, which meshes
 * are skinned) go with them, so a skinned mesh loads as a plain mesh, in the
 * shape its own vertices give it. The file's lights are left out the
 * same way: the preview has its own even light, and a light for each of
 * thousands of nodes would make every material's shader that much larger.
 */
function withoutMotion(parser: { json: Record<string, unknown> }): { name: string; beforeRoot: () => null } {
  return {
    name: "NODARO_preview_still",
    beforeRoot: () => {
      const json = parser.json
      delete json.animations
      delete json.skins
      for (const node of (json.nodes as Array<Record<string, unknown>> | undefined) ?? []) {
        delete node.skin
        delete node.isBone
        // The preview lights the model itself: a file's lights are not made (each would be one more light for every material's shader).
        const extensions = node.extensions as Record<string, unknown> | undefined
        if (extensions && typeof extensions === "object") delete extensions.KHR_lights_punctual
      }
      for (const mesh of (json.meshes as Array<Record<string, unknown>> | undefined) ?? []) delete mesh.isSkinnedMesh
      return null
    },
  }
}

/**
 * Parse a GLB's bytes with a loader that may fetch nothing. A refused address
 * fails the whole load, also where the loader itself would carry on without
 * the file (it draws a model without a picture it could not load).
 */
export function parseGlbForPreview(bytes: Uint8Array): Promise<Object3D> {
  return parseGlbForPreviewWhole(bytes).then((loaded) => loaded.scene)
}

/** `parseGlbForPreview`, with what else the loader made (its animations: always none). */
export function parseGlbForPreviewWhole(bytes: Uint8Array): Promise<{ scene: Object3D; animations: readonly unknown[] }> {
  const manager = new LoadingManager()
  let refused = false
  manager.setURLModifier((url) => {
    try {
      return guardViewerUrl(url)
    } catch (error) {
      refused = true
      throw error
    }
  })
  const loader = new GLTFLoader(manager)
  loader.register((parser) => withoutMotion(parser as unknown as { json: Record<string, unknown> }) as never)
  // The file's own buffer, not a copy of it (a copy only when the bytes are a part of a larger buffer).
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
  const buffer = (whole ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) as ArrayBuffer
  // No resource path: nothing in the file may name another file.
  return new Promise((resolve, reject) => {
    loader.parse(
      buffer,
      "",
      (gltf) => {
        if (!refused) return resolve({ scene: gltf.scene, animations: gltf.animations })
        disposeModel(gltf.scene)
        reject(new Error("The 3D preview loads nothing but the model file itself."))
      },
      (error) => reject(error instanceof Error ? error : new Error(String((error as { message?: string })?.message ?? error))),
    )
  })
}

/** Free everything a parsed model holds on the GPU. */
export function disposeModel(root: Object3D): void {
  const seen = new Set<Texture>()
  root.traverse((object) => {
    const mesh = object as Partial<Mesh>
    mesh.geometry?.dispose()
    const materials: Material[] = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    for (const material of materials) {
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        const texture = value as Partial<Texture> | null
        if (texture && typeof texture === "object" && texture.isTexture === true && !seen.has(texture as Texture)) {
          seen.add(texture as Texture)
          ;(texture.image as { close?: () => void } | undefined)?.close?.()
          texture.dispose?.()
        }
      }
      material.dispose()
    }
  })
}

/** The new eye position after turning around `target` and moving nearer or farther, kept off the poles and inside the distance limits. */
export function orbitedPosition(
  eye: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  step: { azimuth?: number; polar?: number; zoom?: number; minDistance: number; maxDistance: number },
): Vector3 {
  const offset = new Vector3(eye.x - target.x, eye.y - target.y, eye.z - target.z)
  const spherical = new Spherical().setFromVector3(offset)
  spherical.theta += step.azimuth ?? 0
  spherical.phi = Math.min(Math.PI - POLAR_EDGE, Math.max(POLAR_EDGE, spherical.phi + (step.polar ?? 0)))
  spherical.radius = Math.min(step.maxDistance, Math.max(step.minDistance, spherical.radius * (step.zoom ?? 1)))
  return offset.setFromSpherical(spherical).add(new Vector3(target.x, target.y, target.z))
}

/** An angle around the model in whole degrees, 0 to 359. */
export function azimuthDegrees(radians: number): number {
  const degrees = Math.round((radians * 180) / Math.PI) % 360
  return degrees < 0 ? degrees + 360 : degrees + 0
}

/** How far above level an eye at `polar` radians from the top is, in whole degrees. */
export function tiltDegrees(polar: number): number {
  return Math.round(90 - (polar * 180) / Math.PI) + 0
}

export async function createModel3dViewer(input: {
  readonly canvas: HTMLCanvasElement
  /** The model's bytes. Not kept: the caller may let go of them as soon as this resolves. */
  readonly bytes: Uint8Array
  /** Where the preview is. */
  readonly surface?: Model3dPreviewSurface
  /** The browser took the WebGL context away. */
  readonly onContextLost: () => void
  /** On a page: the wheel turned over the preview without Ctrl or ⌘, and was left to the page. */
  readonly onPlainWheel?: () => void
}): Promise<Model3dViewer> {
  const { canvas, onContextLost, onPlainWheel } = input
  const onPage = (input.surface ?? "page") === "page"
  const root = await parseGlbForPreview(input.bytes)

  // Everything taken from here on is given back by `dispose`, last taken first: at the end of the preview's life, or at once when a later step throws.
  const undo: Array<() => void> = [() => disposeModel(root)]
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const step of undo.reverse()) {
      try {
        step()
      } catch {
        // One step that fails does not keep the rest from being given back.
      }
    }
  }

  try {
    // Frame the model: its bounding sphere inside the view, seen from the front-right, a little above.
    const sphere = new Box3().setFromObject(root).getBoundingSphere(new Sphere())
    if (!Number.isFinite(sphere.radius) || sphere.radius <= 0 || ![sphere.center.x, sphere.center.y, sphere.center.z].every(Number.isFinite)) {
      throw new Error("The model has nothing to show.")
    }
    const distance = (sphere.radius / Math.sin((FIELD_OF_VIEW * Math.PI) / 360)) * 1.1

    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "default" })
    undo.push(() => {
      renderer.dispose()
      // Give the context back now, not when the canvas is collected.
      renderer.forceContextLoss()
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = NeutralToneMapping
    // See-through: the page's own surface is the background, in either theme.
    renderer.setClearColor(0x000000, 0)

    const scene = new Scene()
    // Even, colourless light from every side: the model's own colours, no tint and no hard shadow.
    const pmrem = new PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    let environment: ReturnType<PMREMGenerator["fromScene"]>
    try {
      environment = pmrem.fromScene(room, 0.04)
    } finally {
      room.dispose()
      pmrem.dispose()
    }
    undo.push(() => environment.dispose())
    scene.environment = environment.texture
    scene.add(root)
    undo.push(() => scene.remove(root))

    const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, distance / 100, distance * 100)
    camera.position.copy(sphere.center).add(new Vector3(0.6, 0.4, 1).normalize().multiplyScalar(distance))
    camera.lookAt(sphere.center)

    let frame = 0
    let active = true
    const draw = () => {
      frame = 0
      if (disposed || !active) return
      renderer.render(scene, camera)
    }
    const invalidate = () => {
      if (frame === 0 && active && !disposed) frame = requestAnimationFrame(draw)
    }
    undo.push(() => {
      if (frame !== 0) cancelAnimationFrame(frame)
    })

    // On a page, a plain wheel is the page's: this listener is added before the controls' own, so it can keep the event from them.
    if (onPage) {
      const wheel = (event: WheelEvent) => {
        if (event.ctrlKey || event.metaKey) return
        event.stopImmediatePropagation()
        onPlainWheel?.()
      }
      canvas.addEventListener("wheel", wheel, { passive: true })
      undo.push(() => canvas.removeEventListener("wheel", wheel))
    }

    const controls = new OrbitControls(camera, canvas)
    undo.push(() => controls.dispose())
    controls.target.copy(sphere.center)
    controls.enableDamping = false // damping needs a running loop
    controls.autoRotate = false
    controls.minDistance = sphere.radius * 0.05
    controls.maxDistance = distance * 6
    if (onPage) {
      // One finger is the page's scroll; two fingers rotate and zoom.
      controls.touches = { ONE: null, TWO: TOUCH.DOLLY_ROTATE }
      canvas.style.touchAction = "pan-y"
    }
    controls.update()
    controls.saveState()
    controls.addEventListener("change", invalidate)
    undo.push(() => controls.removeEventListener("change", invalidate))

    const lost = (event: Event) => {
      event.preventDefault()
      if (!disposed) onContextLost()
    }
    canvas.addEventListener("webglcontextlost", lost)
    undo.push(() => canvas.removeEventListener("webglcontextlost", lost))

    const limits = () => ({ minDistance: controls.minDistance, maxDistance: controls.maxDistance })
    const moveEye = (step: { azimuth?: number; polar?: number; zoom?: number }) => {
      camera.position.copy(orbitedPosition(camera.position, controls.target, { ...step, ...limits() }))
      camera.lookAt(controls.target)
      controls.update()
      invalidate()
    }

    invalidate()
    return {
      orbit: (azimuth, polar) => moveEye({ azimuth, polar }),
      zoom: (factor) => moveEye({ zoom: factor }),
      pan: (right, up) => {
        // What is in view at the target's distance, top to bottom.
        const span = 2 * camera.position.distanceTo(controls.target) * Math.tan((FIELD_OF_VIEW * Math.PI) / 360)
        const move = new Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(right * span)
        move.add(new Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(up * span))
        camera.position.add(move)
        controls.target.add(move)
        controls.update()
        invalidate()
      },
      resetView: () => {
        controls.reset()
        invalidate()
      },
      view: () => ({
        turn: azimuthDegrees(controls.getAzimuthalAngle()),
        tilt: tiltDegrees(controls.getPolarAngle()),
        zoom: Math.round((distance / camera.position.distanceTo(controls.target)) * 100),
      }),
      resize: (width, height) => {
        if (disposed || width <= 0 || height <= 0) return
        renderer.setSize(width, height, false)
        camera.aspect = width / height
        camera.updateProjectionMatrix()
        invalidate()
      },
      setActive: (next) => {
        active = next
        if (next) invalidate()
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}
