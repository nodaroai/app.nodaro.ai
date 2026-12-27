import { useMemo } from "react"
import {
  VIDEO_GEN_MODELS,
  VIDEO_RESOLUTION_OPTIONS,
  getAspectRatiosForVideoModel,
  getDurationsForVideoModel,
  getVideoModelCapabilitiesTooltip,
  withoutDeniedModels,
} from "@/components/editor/config-panels/model-options"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { isDrivingAudioRun } from "@nodaro/shared/credits"
import { countFrameEdges, countRefModalityEdges } from "@nodaro/shared/workflow"
import { generateVideoQuoteLane, nodeReferenceRun, offersVideoLength, offersVideoSize, videoRunLength, videoSizeChoice, videoSizeShown, type VideoRunStart } from "@nodaro/render-rules"
import { videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { generateVideoProviderSnap, staleVideoHdrPatch } from "@/lib/generate-video-provider-snap"
import { withPickedChoice } from "@/lib/retired-choices"
import { getModel, isAutoVideoDuration, pictureOnlyAspectRatioAt, isSeedanceDraftCapable } from "@nodaro/shared/model-catalog"
import { ltx25LengthSnap } from "@/components/editor/config-panels/ltx-2-5-fields"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useFreeVideoLimits } from "@/hooks/use-free-video-limits"
import { lockedVideoDuration, lockedVideoModel, lockedVideoResolution, type FreeVideoLimits } from "@/lib/free-video-locks"
import { offeredRouteOptions } from "@/lib/route-choice-options"
import { tx } from "@/lib/i18n"
import { shortenLabel } from "./strip-label"
import { draftLockedResolutions, getQuickConfigs } from "./node-quick-configs"
import type { GenerateVideoNodeData } from "@/types/nodes"
import { offersVideoResolution, wiredVideoFrames, wiredVideoSendsPicture } from "@/lib/video-start-frame-only"
import { useSeedanceTaskTypeAsRun } from "@/hooks/use-seedance-task-type-as-run"
import { seedanceClipKept } from "@/lib/seedance-task-type"
import { KLING_3_PROVIDER } from "@nodaro/shared/models"
import { kling3NodeRun } from "@/components/editor/config-panels/kling-settings"

/**
 * Single source for the generate-video run-strip derivation: model / aspect /
 * duration / resolution / versions, plus all change handlers and the run
 * action. Consumed by BOTH the hover quick-toolbar and the inline in-body run
 * strip so they can never disagree (provider-enum-sync hazard).
 *
 * Body lifted verbatim from generate-video-quick-toolbar.tsx (the original
 * lines 124-198 derivation). Also re-exports `getVideoModelCapabilitiesTooltip`
 * so the caller can thread the model-row tooltip through unchanged.
 */
/**
 * The patch a model switch from the strip writes: the new provider plus the
 * config panel's own fail-safe snap (`generateVideoProviderSnap` — one function
 * for both surfaces). The panel's effect runs only while the panel is mounted,
 * so a switch made from the strip alone used to leave e.g. Seedance's "480p" on
 * a MiniMax H3 node (which renders 2K). A pick, the running model again
 * included, forgets the retired model the node was saved on (`withPickedChoice`).
 */
export function generateVideoModelSwitchPatch(
  data: Record<string, unknown>,
  provider: string,
  limits: FreeVideoLimits | null = null,
  start?: VideoRunStart,
): Record<string, unknown> {
  // The person's own switch: a saved value the new model is not offered right now moves to the nearest offered one.
  return withPickedChoice(data, "provider", { provider, ...generateVideoProviderSnap(data, provider, limits, { switched: true, start }) })
}

export function useGenerateVideoStripModel(nodeId: string, data: GenerateVideoNodeData) {
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  // The free-credit video limits: options the server would refuse are listed
  // locked, with why — never removed, never snapped.
  const freeVideoLimits = useFreeVideoLimits()
  // The menu hides the models this deployment does not offer (the panel's
  // `withoutDeniedModels`); the set lands after the first paint, so subscribe.
  // The node's CURRENT model is read off the full list, so a hidden model a
  // saved node holds keeps its name on the pill.
  const availability = useSurfaceAvailability()

  const currentProvider = data.provider || "seedance-2-fast"

  const modelEntry = useMemo(
    () => VIDEO_GEN_MODELS.find((m) => m.value === currentProvider),
    [currentProvider],
  )
  const modelLabel = modelEntry?.label ?? currentProvider
  // Short-form label for the compact pill (drops vendor prefix, fits ~10 chars).
  const modelShort = useMemo(() => {
    const lbl = modelEntry?.label ?? currentProvider
    return lbl.length > 12 ? lbl.slice(0, 11).trimEnd() + "…" : lbl
  }, [modelEntry?.label, currentProvider])

  // Audio clips wired (a primitive): an audio-to-video model (catalog `drivingAudio`, LTX 2.5 Fast) with
  // one makes the clip as long as its audio, 16:9 without a start frame — no length or shape to pick (the
  // stored values are kept), and its free-credit lock is judged by its shortest audio-driven clip.
  const audioRefCount = useWorkflowStore((s) => countRefModalityEdges(s.edges ?? [], nodeId, "audio"))
  const drivingAudio = isDrivingAudioRun(currentProvider, audioRefCount)
  // Pictures wired as references (a primitive): a model that renders a reference run at one length is
  // locked on that length for an account on free credits, as the config panel and the server judge it.
  const imageRefCount = useWorkflowStore((s) => countRefModalityEdges(s.edges ?? [], nodeId, "image"))
  // Frames wired in (a primitive): with Delivery set to Reference they are sent as reference pictures.
  const frameCount = useWorkflowStore((s) => countFrameEdges(s.edges ?? [], nodeId))
  const referenceRun = useMemo(() => nodeReferenceRun("generate-video", data as Record<string, unknown>, imageRefCount, "image-to-video", frameCount), [data, imageRefCount, frameCount])
  // A choice the model is not offered right now (lib/route-choice-options.ts) is left out of each
  // lever, except the value the node holds: kept (shown as unavailable), never moved — only where the
  // run is judged on that setting (a declared edit or a voiced run is judged by its mode alone).
  const routeData = useMemo(() => ({ ...(data as Record<string, unknown>), provider: currentProvider }), [data, currentProvider])
  // Whether the run sends a picture (a start or end frame, or a reference
  // image): a ratio the model renders only from one (Seedance 2.6's
  // "Adaptive", decided 2026-12-21) is offered only then, and a held one shows
  // the ratio a run with none renders (never rewritten). A run that declares
  // an edit or an extend keeps its clip's shape: that rule is a generation's
  // (decided 2026-12-22), so it is not applied to one (as the config panel).
  const wiredPicture = useWorkflowStore((s) => wiredVideoSendsPicture(nodeId, s.edges ?? []))
  const taskTypeAsRun = useSeedanceTaskTypeAsRun(nodeId, currentProvider, data.duration as number | string | undefined, data as Record<string, unknown>)
  const sendsPicture = taskTypeAsRun.taskType === "edit" || taskTypeAsRun.taskType === "extend" ? undefined : wiredPicture
  // While that Edit or Extend holds, the strip shows the run's own shape (and
  // an edit's own length, Auto), fixed, as the config panel does: never the
  // stored values, which the run moves (and keeps on the node).
  const clipKept = seedanceClipKept(taskTypeAsRun)
  const keptReason = clipKept ? tx(clipKept.taskType === "edit" ? "vidcfg.seedanceTaskTypeEditLocked" : "vidcfg.seedanceTaskTypeExtendLocked") : undefined
  // A Kling 3.0 multi-shot run is as long as its shots, whatever length the
  // node holds: shown, fixed, as the config panel does.
  const shotsClip = currentProvider === KLING_3_PROVIDER ? kling3NodeRun(data).clip : undefined
  const shotsSec = shotsClip?.fromShots ? shotsClip.durationSec : undefined
  const fixedSec = clipKept?.duration ?? shotsSec
  const fixedFields = useMemo(() => {
    const fixed = new Map<string, string>()
    if (keptReason !== undefined) fixed.set("aspectRatio", keptReason)
    if (keptReason !== undefined && clipKept?.duration !== undefined) fixed.set("duration", keptReason)
    if (shotsSec !== undefined) fixed.set("duration", tx("cfgext.kling3DurationFromShots", { n: shotsSec }))
    return fixed
  }, [keptReason, clipKept?.duration, shotsSec])
  const pictureRatios = useMemo(
    () => getAspectRatiosForVideoModel(currentProvider).filter((o) => pictureOnlyAspectRatioAt(currentProvider, o.value, sendsPicture) === o.value),
    [currentProvider, sendsPicture],
  )
  const aspectOptions = useMemo(
    () => (drivingAudio ? [] : offeredRouteOptions("generate-video", routeData, "aspectRatio", pictureRatios, data.aspectRatio)),
    // `availability`: the version the hidden choices are read through.
    [drivingAudio, data.aspectRatio, routeData, availability, pictureRatios],
  )
  const modelOptions = useMemo(
    () => withoutDeniedModels(VIDEO_GEN_MODELS, { nodeType: "generate-video" }).map((o) => ({
      ...o,
      locked: lockedVideoModel(freeVideoLimits, o.value, isDrivingAudioRun(o.value, audioRefCount) ? { audioDriven: true } : undefined),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `availability` is the version the filter reads through
    [freeVideoLimits, availability, audioRefCount],
  )
  // What the run starts from: some models render, and are priced at, another
  // size from text than from an image, for a size the node names or none.
  const runStart = useWorkflowStore((s) => videoRunStart(nodeId, s.nodes, s.edges))
  // The size the run renders and is charged for, by the run's own rule
  // (`videoSizeShown`): never the first option for a size the model does not
  // list, and Kling 3.0's by its quality, which its run reads first.
  const runSize = videoSizeShown(currentProvider, runStart, data)
  const runLane = generateVideoQuoteLane(currentProvider, runStart)
  // Only the lengths the run renders at the node's resolution and frame rate
  // (LTX 2.5 Fast: 10 s at most at 1440p) — the rule the run is priced and sent by.
  const durationOptions = useMemo(() => {
    if (drivingAudio) return []
    const lengths = getDurationsForVideoModel(currentProvider).filter((o) => offersVideoLength(currentProvider, runLane, { resolution: runSize, fps: data.fps }, o.value))
    const listed = offeredRouteOptions("generate-video", routeData, "duration", lengths, data.duration)
      .map((o) => ({ ...o, locked: o.routeHidden ? tx("routeChoice.unavailable") : lockedVideoDuration(freeVideoLimits, currentProvider, o.value, referenceRun) }))
    // An edit's own length (Auto) where the menu lists none (Seedance 2.6
    // Flash takes Auto on an edit alone), and a multi-shot length it does not
    // list: added so the fixed lever names it.
    if (fixedSec === undefined || listed.some((o) => o.value === fixedSec)) return listed
    return [...listed, { value: fixedSec, label: isAutoVideoDuration(fixedSec) ? tx("vidcfg.durationAuto") : `${fixedSec}s`, locked: null }]
    // `availability`: the version the hidden choices are read through.
  }, [currentProvider, freeVideoLimits, runSize, runLane, data.duration, data.fps, drivingAudio, routeData, availability, fixedSec, referenceRun])
  // What is wired beside the start frame (primitives, so the strip re-renders
  // only when they change): a tier that takes a start frame only (Grok Imagine
  // Video 1.5 at 1080p) is offered only while nothing else would be sent.
  const hasEndFrame = useWorkflowStore((s) => wiredVideoFrames(nodeId, s.edges ?? []).hasEndFrame)
  const inBetweenFrameCount = useWorkflowStore((s) => wiredVideoFrames(nodeId, s.edges ?? []).inBetweenFrameCount)
  // A Seedance draft renders at 480p only, so while Draft is on the lever
  // offers just that — the same rule as the generic strip and the panel. A
  // start-frame-only tier is left out while other frames are wired, unless it
  // is the node's saved value: that stays, never snapped, and the panel's note
  // and the Run say why such a run is refused. A size the run does not render
  // from where it starts (Hailuo 02 Standard's 512P, from text) is left out.
  const resolutionOptions = useMemo(() => {
    const opts = VIDEO_RESOLUTION_OPTIONS[currentProvider]
    if (!opts) return undefined
    const frames = { hasEndFrame, inBetweenFrameCount }
    const nodeSettings = { resolution: data.resolution, duration: data.duration }
    const sizes = draftLockedResolutions(currentProvider, data.draft, opts)
      .filter((o) => offersVideoSize(currentProvider, runStart, o.value) && offersVideoResolution(currentProvider, o.value, nodeSettings, frames))
    return offeredRouteOptions("generate-video", routeData, "resolution", sizes, data.resolution)
      .map((o) => ({ ...o, locked: o.routeHidden ? tx("routeChoice.unavailable") : lockedVideoResolution(freeVideoLimits, currentProvider, o.value) }))
    // `availability`: the version the hidden choices are read through.
  }, [currentProvider, data.draft, data.resolution, data.duration, runStart, hasEndFrame, inBetweenFrameCount, freeVideoLimits, routeData, availability])
  // The registry's Draft lever (one definition for every strip); null when the
  // model cannot draft.
  const draftControl = useMemo(
    () => (isSeedanceDraftCapable(currentProvider) ? getQuickConfigs("generate-video").find((c) => c.field === "draft") ?? null : null),
    [currentProvider],
  )
  // The registry's frame-rate lever (LTX 2.5); null for a model that lists no frame rates.
  const fpsControl = useMemo(
    () => ((getModel(currentProvider)?.frameRates?.length ?? 0) > 0 ? getQuickConfigs("generate-video").find((c) => c.field === "fps") ?? null : null),
    [currentProvider],
  )
  // The unified GenerateVideoNodeData picks up a `[key: string]: unknown`
  // index signature via the underlying ImageToVideoData / TextToVideoData
  // intersection — explicit fields like `resolution` survive the Omit, but
  // their inferred type widens to `unknown`-ish when accessed. Coerce to a
  // string at the read boundary; the dropdowns + payload builders all
  // expect strings.
  const currentAspect: string = clipKept?.aspectRatio ?? pictureOnlyAspectRatioAt(currentProvider, (typeof data.aspectRatio === "string" ? data.aspectRatio : undefined) ?? aspectOptions[0]?.value ?? "", sendsPicture)
  // The length and the size shown are the ones the run renders and is charged
  // for, for whatever the node stores: a value the model lists as it is, one it
  // does not list (an import, a switch made elsewhere) as the one it renders
  // instead, none as the model's own default. Read by the run's own rules
  // (`videoRunLength`, `videoSizeShown`), so the strip, the panel, the price and
  // the request cannot drift apart. A size or length the menu has no row for
  // (Kling 3.0's 4K) is named as it is.
  const currentDuration: number | undefined =
    fixedSec ??
    videoRunLength(data.provider, runLane, data) ??
    (typeof data.duration === "number" ? data.duration : undefined)
  const currentResolution: string = (resolutionOptions ? runSize : undefined) ?? (typeof data.resolution === "string" ? data.resolution : "")

  // Short labels for the pill — strips the parenthetical descriptor that
  // option labels often carry ("1080p (High)" → "1080p", "16:9 (Landscape)" →
  // "16:9"). The full label still renders inside the dropdown items.
  const aspectShort = shortenLabel(aspectOptions.find((o) => o.value === currentAspect)?.label ?? currentAspect)
  const resolutionShort = shortenLabel(resolutionOptions?.find((o) => o.value === currentResolution)?.label ?? currentResolution)
  const durationShort = currentDuration !== undefined
    ? (durationOptions.find((o) => o.value === currentDuration)?.label ?? `${currentDuration}s`)
    : ""

  // Versions / repeat count — how many results to generate per run. Clamped to
  // 1-4 in this UI.
  const repeatCount = Math.min(Math.max(1, (data.repeatCount as number | undefined) ?? 1), 4)
  const handleRepeatChange = (value: string) => {
    const n = parseInt(value, 10)
    updateNodeData(nodeId, { repeatCount: Number.isFinite(n) ? n : 1 })
  }

  const handleModelChange = (value: string) => {
    if (lockedVideoModel(freeVideoLimits, value, isDrivingAudioRun(value, audioRefCount) ? { audioDriven: true } : undefined)) return
    updateNodeData(nodeId, generateVideoModelSwitchPatch(data as Record<string, unknown>, value, freeVideoLimits, runStart))
  }
  const handleAspectChange = (value: string) => {
    updateNodeData(nodeId, { aspectRatio: value })
  }
  const handleDurationChange = (value: string) => {
    const n = parseInt(value, 10)
    if (lockedVideoDuration(freeVideoLimits, currentProvider, n, referenceRun)) return
    if (Number.isFinite(n)) {
      updateNodeData(nodeId, { duration: n })
    }
  }
  const handleResolutionChange = (value: string) => {
    if (lockedVideoResolution(freeVideoLimits, currentProvider, value)) return
    if (resolutionOptions && !resolutionOptions.some((o) => o.value === value)) return
    // The length moves with it where the resolution caps it (LTX 2.5 Fast at 1440p).
    const lengthSnap = getModel(currentProvider)?.longClipLimit ? ltx25LengthSnap(currentProvider, { ...(data as Record<string, unknown>), resolution: value }) : {}
    // HDR turns off at a size it does not render (HappyWan Prime below 4K, Kling 4.0 at
    // 720p): the size picked is kept, never a pair the run refuses (decided 2026-12-19).
    const hdrOff = staleVideoHdrPatch(currentProvider, { dynamicRange: data.dynamicRange, resolution: value }) ?? {}
    updateNodeData(nodeId, { ...videoSizeChoice(currentProvider, value), ...lengthSnap, ...hdrOff })
  }

  return {
    modelLabel,
    modelShort,
    currentProvider,
    modelOptions,
    getModelTooltip: getVideoModelCapabilitiesTooltip,
    aspectOptions,
    currentAspect,
    aspectShort,
    durationOptions,
    currentDuration,
    durationShort,
    fixedFields,
    resolutionOptions,
    currentResolution,
    resolutionShort,
    draftControl,
    fpsControl,
    repeatCount,
    onModelChange: handleModelChange,
    onAspectChange: handleAspectChange,
    onDurationChange: handleDurationChange,
    onResolutionChange: handleResolutionChange,
    onRepeatChange: handleRepeatChange,
    runSingleNode,
  }
}
