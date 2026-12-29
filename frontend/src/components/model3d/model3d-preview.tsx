import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Loader2, Minus, Plus, RotateCcw, Rotate3d } from "lucide-react"
import type { Model3dResult } from "@nodaro/shared/media"
import { useT } from "@/lib/i18n"
import { isOnOwnStorage } from "./model3d-download"
import { fetchModelForPreview, Model3dPreviewRefused } from "./model3d-fetch"
import { formatModelBytes, Model3dFileCard } from "./model3d-file-card"
import { claimPreviewSlot } from "./model3d-preview-pool"
import {
  model3dNoPreviewReason,
  model3dPreviewDecision,
  model3dPreviewReadCap,
  webglAvailable,
  type Model3dNoPreviewReason,
  type Model3dPreviewDecision,
} from "./model3d-preview-rules"
import type { Model3dPreviewSurface, Model3dViewer } from "./model3d-viewer-engine"

type ViewerEngine = typeof import("./model3d-viewer-engine")
let viewerEngine: Promise<ViewerEngine> | undefined

/** The viewer's code (three.js), fetched once for every preview on the page; a fetch that failed is asked again by the next load. */
function loadViewerEngine(): Promise<ViewerEngine> {
  viewerEngine ??= import("./model3d-viewer-engine").catch((error: unknown) => {
    viewerEngine = undefined
    throw error
  })
  return viewerEngine
}

/** What this browser and deployment add to the model's own facts. The WebGL probe is asked only for a model that could be shown. */
function previewEnv(model: Model3dResult): { ownStorage: boolean; webgl: boolean } {
  const ownStorage = Boolean(model.modelUrl) && isOnOwnStorage(model.modelUrl!)
  const couldShow = model.format === "glb" && model.previewable && ownStorage
  return { ownStorage, webgl: couldShow ? webglAvailable() : true }
}

/** Whether this model gets a preview here at all (`none`: the file card only), and whether it loads by itself. */
export function model3dPreviewOffer(model: Model3dResult): Model3dPreviewDecision {
  return model3dPreviewDecision(model, previewEnv(model))
}

const NO_PREVIEW_LINE = {
  format: "model3d.noPreviewFormat",
  file: "model3d.noPreviewFile",
  webgl: "model3d.noPreviewWebgl",
  size: "model3d.noPreviewSize",
} as const satisfies Record<Model3dNoPreviewReason, string>

/** One key press's turn, zoom and move. */
const KEY_TURN = Math.PI / 12
const KEY_ZOOM = 0.85
const KEY_PAN = 0.1

/** How long the "hold Ctrl to zoom" hint stays after a plain wheel. */
const WHEEL_HINT_MS = 1600

interface Model3dPreviewProps {
  readonly model: Model3dResult
  readonly className?: string
  /** The viewing area's own classes (its height): the node fills its body, a dialog names a height. */
  readonly areaClassName?: string
  /**
   * Where the preview is. `page` (the default: a published app's result card,
   * any place that scrolls) never traps the scroll: the wheel zooms only with
   * Ctrl or ⌘ held, one finger scrolls the page and two rotate and zoom.
   * `canvas` (a node) and `dialog` take the wheel and one finger themselves.
   */
  readonly surface?: Model3dPreviewSurface
}

/**
 * A 3D model result with a rotatable preview (decided 2026-12-27): the model
 * in a viewing area — drag to rotate, wheel or pinch to zoom, right-drag to
 * move; arrow keys, Shift with the arrows, plus and minus and 0 from the
 * keyboard; reset and zoom buttons — above the file card, which keeps the
 * download.
 *
 * Only a GLB the server marked previewable, on the deployment's own storage,
 * gets one (`model3dPreviewOffer`); every other result is the file card with
 * a line that says why, and so is this one once its bytes are refused. A
 * model above the automatic size waits for "Load preview", and so does one
 * that came into view while every preview slot was in use. The viewer
 * (three.js) is fetched when a preview first loads, never before.
 */
export function Model3dPreview({ model, className = "", areaClassName = "h-56", surface = "page" }: Model3dPreviewProps) {
  const env = useMemo(() => previewEnv(model), [model])
  const none = model3dNoPreviewReason(model, env)
  // The bytes turned out not to be shown (they failed the check, or are larger than a preview reads): the file card from then on.
  const [refused, setRefused] = useState<{ url: string | undefined; reason: Model3dNoPreviewReason } | null>(null)
  const reason = none ?? (refused && refused.url === model.modelUrl ? refused.reason : undefined)
  if (reason !== undefined || !model.modelUrl) return <Model3dNoPreview model={model} reason={reason ?? "format"} className={className} />
  return (
    <Model3dPreviewArea
      key={model.modelUrl}
      model={model}
      url={model.modelUrl}
      auto={model3dPreviewDecision(model, env) === "auto"}
      className={className}
      areaClassName={areaClassName}
      surface={surface}
      onRefused={(why) => setRefused({ url: model.modelUrl, reason: why })}
    />
  )
}

/** A model with no preview: its file card (name, format, size, Download) in the middle of the space it was given, and why there is no preview. */
function Model3dNoPreview({ model, reason, className }: { model: Model3dResult; reason: Model3dNoPreviewReason; className: string }) {
  const t = useT()
  return (
    <div className={`flex min-h-0 flex-col items-stretch justify-center gap-2 ${className}`} data-testid="model3d-no-preview">
      <Model3dFileCard model={model} />
      <p className="text-center text-[11px] text-muted-foreground">{t(NO_PREVIEW_LINE[reason])}</p>
    </div>
  )
}

type Phase =
  /** A small model that has not come into view yet. */
  | "waiting"
  /** The "Load preview" button. */
  | "idle"
  /** Loading or live. */
  | "wanted"
  /** The file could not be fetched: "Try again". */
  | "unreachable"

interface AreaProps {
  model: Model3dResult
  url: string
  auto: boolean
  className: string
  areaClassName: string
  surface: Model3dPreviewSurface
  onRefused: (reason: Model3dNoPreviewReason) => void
}

function Model3dPreviewArea({ model, url, auto, className, areaClassName, surface, onRefused }: AreaProps) {
  const t = useT()
  const helpId = useId()
  const areaRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const viewerRef = useRef<Model3dViewer | null>(null)
  const inViewRef = useRef(false)
  // Whether the load now running was asked for by a press: only such a load reads past the automatic size or takes a slot from a preview in view.
  const byPressRef = useRef(false)
  const refusedRef = useRef(onRefused)
  refusedRef.current = onRefused
  const [phase, setPhase] = useState<Phase>(auto ? "waiting" : "idle")
  const [ready, setReady] = useState(false)
  // What the view last did from a key or a button, said politely to a screen reader.
  const [said, setSaid] = useState("")
  const [wheelHint, setWheelHint] = useState(false)
  const wanted = phase === "wanted"

  const syncActive = useCallback(() => {
    viewerRef.current?.setActive(inViewRef.current && document.visibilityState !== "hidden")
  }, [])

  const start = useCallback((byPress: boolean) => {
    byPressRef.current = byPress
    setPhase("wanted")
  }, [])

  // In view or not: a small model starts loading when it first comes into view, and a live one draws only while it is.
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    if (typeof IntersectionObserver === "undefined") {
      inViewRef.current = true
      if (phase === "waiting") start(false)
      return
    }
    const observer = new IntersectionObserver((entries) => {
      inViewRef.current = entries.some((entry) => entry.isIntersecting)
      if (inViewRef.current && phase === "waiting") start(false)
      syncActive()
    })
    observer.observe(area)
    return () => observer.disconnect()
  }, [phase, start, syncActive])

  useEffect(() => {
    document.addEventListener("visibilitychange", syncActive)
    return () => document.removeEventListener("visibilitychange", syncActive)
  }, [syncActive])

  // The preview's whole life: take a slot, download and check the file, fetch the viewer, open the context; undone in reverse.
  useEffect(() => {
    if (!wanted) return
    const byPress = byPressRef.current
    const abort = new AbortController()
    let viewer: Model3dViewer | undefined
    const letGo = () => { setPhase("idle"); setReady(false) }
    // The slot first: nothing is downloaded for a preview that has no slot, so no more downloads run at once than previews may be live.
    const freeSlot = claimPreviewSlot({ release: letGo, isVisible: () => inViewRef.current }, byPress)
    if (!freeSlot) {
      letGo()
      return
    }
    void (async () => {
      let stage: "fetch" | "engine" | "draw" = "fetch"
      try {
        // Held only until the viewer has parsed them.
        let bytes: Uint8Array | undefined = await fetchModelForPreview(url, model3dPreviewReadCap(byPress), abort.signal)
        stage = "engine"
        const { createModel3dViewer } = await loadViewerEngine()
        const canvas = canvasRef.current
        if (abort.signal.aborted || !canvas) return
        stage = "draw"
        const making = createModel3dViewer({
          canvas,
          bytes,
          surface,
          onContextLost: letGo,
          onPlainWheel: () => setWheelHint(true),
        })
        bytes = undefined
        const made = await making
        if (abort.signal.aborted) { made.dispose(); return }
        viewer = made
        viewerRef.current = made
        // The laid-out size, not the size on screen: the canvas's zoom scales the picture, never the drawing.
        made.resize(canvas.clientWidth, canvas.clientHeight)
        made.setActive(inViewRef.current && document.visibilityState !== "hidden")
        setReady(true)
      } catch (error) {
        if (abort.signal.aborted) return
        freeSlot()
        setReady(false)
        const kind = error instanceof Model3dPreviewRefused ? error.kind : stage === "engine" ? "network" : "file"
        // Larger than a load that started by itself reads: the person may still ask for it.
        if (kind === "too_large" && !byPress) setPhase("idle")
        // Trying again may work: the file or the viewer's code could not be fetched.
        else if (kind === "network") setPhase("unreachable")
        // Trying again would not: the file card, and why.
        else refusedRef.current(kind === "too_large" ? "size" : "file")
      }
    })()
    return () => {
      abort.abort()
      viewerRef.current = null
      viewer?.dispose()
      freeSlot()
    }
  }, [wanted, url, surface])

  // The canvas follows its area's size.
  useEffect(() => {
    const area = areaRef.current
    if (!wanted || !area || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      viewerRef.current?.resize(area.clientWidth, area.clientHeight)
    })
    observer.observe(area)
    return () => observer.disconnect()
  }, [wanted])

  useEffect(() => {
    if (!wheelHint) return
    const timer = setTimeout(() => setWheelHint(false), WHEEL_HINT_MS)
    return () => clearTimeout(timer)
  }, [wheelHint])

  /** Do one thing to the view from a key or a button, and say where the view now is. */
  const act = (action: (viewer: Model3dViewer) => void) => {
    const viewer = viewerRef.current
    if (!viewer) return
    action(viewer)
    const view = viewer.view()
    setSaid(t("model3d.viewStatus", { turn: String(view.turn), tilt: String(view.tilt), zoom: String(view.zoom) }))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!viewerRef.current || event.altKey || event.ctrlKey || event.metaKey) return
    // Only keys pressed on the view itself: a button inside the area keeps its own.
    if ((event.target as HTMLElement).closest("button")) return
    const shift = event.shiftKey
    switch (event.key) {
      case "ArrowLeft": act((v) => (shift ? v.pan(-KEY_PAN, 0) : v.orbit(-KEY_TURN, 0))); break
      case "ArrowRight": act((v) => (shift ? v.pan(KEY_PAN, 0) : v.orbit(KEY_TURN, 0))); break
      case "ArrowUp": act((v) => (shift ? v.pan(0, KEY_PAN) : v.orbit(0, -KEY_TURN))); break
      case "ArrowDown": act((v) => (shift ? v.pan(0, -KEY_PAN) : v.orbit(0, KEY_TURN))); break
      case "+": case "=": act((v) => v.zoom(KEY_ZOOM)); break
      case "-": case "_": act((v) => v.zoom(1 / KEY_ZOOM)); break
      case "0": case "Home": act((v) => v.resetView()); break
      default: return
    }
    // The key was the preview's: it neither scrolls the page nor moves the node under it.
    event.preventDefault()
    event.stopPropagation()
  }

  const viewButton = (label: string, icon: ReactNode, action: (viewer: Model3dViewer) => void) => (
    <button
      type="button"
      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background/80 text-foreground hover:bg-accent"
      aria-label={label}
      title={label}
      onClick={(event) => { event.stopPropagation(); act(action) }}
    >
      {icon}
    </button>
  )

  // On the editor's canvas, a drag over the preview turns the model and the wheel zooms it; the canvas under it stays put (nodrag / nowheel / nopan). A page keeps its scroll.
  const hold = surface === "canvas" ? "nodrag nowheel nopan " : ""
  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className}`} data-testid="model3d-preview">
      <div
        ref={areaRef}
        role="presentation"
        className={`${hold}relative min-h-32 overflow-hidden rounded-lg border border-border bg-muted/40 ${areaClassName}`}
        onContextMenu={(event) => { if (wanted) { event.preventDefault(); event.stopPropagation() } }}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        {wanted ? (
          <>
            {/* The view: a named, focusable region whose instructions are its description. Its keys are handled by the area around it. */}
            <div
              role="region"
              tabIndex={0}
              aria-label={t("model3d.previewName")}
              aria-describedby={helpId}
              aria-busy={!ready}
              className="absolute inset-0 cursor-grab outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
              data-testid="model3d-preview-view"
            >
              <canvas ref={canvasRef} className="block h-full w-full" aria-hidden="true" />
            </div>
            <span id={helpId} className="sr-only">{t(surface === "page" ? "model3d.previewHelpPage" : "model3d.previewHelp")}</span>
            <span className="sr-only" role="status" aria-live="polite" data-testid="model3d-preview-said">{said}</span>
            {!ready && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-foreground" role="status">
                <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <span className="text-[11px]">{t("model3d.previewLoading")}</span>
              </div>
            )}
            {ready && (
              <div className="absolute end-2 top-2 flex flex-col gap-1">
                {viewButton(t("model3d.resetView"), <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />, (v) => v.resetView())}
                {viewButton(t("model3d.zoomIn"), <Plus className="h-3.5 w-3.5" aria-hidden="true" />, (v) => v.zoom(KEY_ZOOM))}
                {viewButton(t("model3d.zoomOut"), <Minus className="h-3.5 w-3.5" aria-hidden="true" />, (v) => v.zoom(1 / KEY_ZOOM))}
              </div>
            )}
            {wheelHint && (
              // Sighted help only: the same words are in the view's description.
              <div className="pointer-events-none absolute inset-x-2 bottom-2 flex justify-center" aria-hidden="true">
                <span className="rounded-md bg-foreground/85 px-2 py-1 text-[11px] text-background">{t("model3d.wheelHint")}</span>
              </div>
            )}
          </>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground">
            <Rotate3d className="h-6 w-6" aria-hidden="true" />
            {phase === "unreachable" && <p className="text-[11px]" role="status">{t("model3d.previewLoadFailed")}</p>}
            {phase !== "waiting" && (
              <button
                type="button"
                className="inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent"
                onClick={(event) => { event.stopPropagation(); start(true) }}
              >
                {phase === "unreachable"
                  ? t("common.tryAgain")
                  : model.bytes !== undefined ? t("model3d.loadPreviewSize", { size: formatModelBytes(model.bytes) }) : t("model3d.loadPreview")}
              </button>
            )}
          </div>
        )}
      </div>
      <Model3dFileCard model={model} className="shrink-0" />
    </div>
  )
}
