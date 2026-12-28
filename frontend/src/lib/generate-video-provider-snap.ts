import {
  VIDEO_DURATION_OPTIONS,
  VIDEO_FPS_OPTIONS,
  getAspectRatiosForVideoModel,
  getVideoResolutionOptions,
} from "@/components/editor/config-panels/model-options"
import { isFrameDelivery, isFrameFit, supportsReferenceDelivery } from "@/components/editor/config-panels/frame-fit-fields"
import { hasStaleSeedanceDraft } from "@/components/editor/config-panels/seedance-draft-toggle"
import { hasStaleSeedanceTaskType } from "@/lib/seedance-task-type"
import { openVideoDuration, openVideoResolution, type FreeVideoLimits } from "@/lib/free-video-locks"
import { isRouteChoiceUnavailable } from "@/lib/route-choice-options"
import { generateVideoQuoteLane, offersAutoLengthGeneration, videoRunLength, videoRunSize, type RouteChoiceSetting, type VideoQuoteLane, type VideoRunStart } from "@nodaro/render-rules"
import {
  getModel,
  isAutoVideoDuration,
  normalizeModelInput,
} from "@nodaro/shared/model-catalog"
import {
  isGeminiOmniProvider,
  isGeminiOmniPerSecondProvider,
  speaksWan3Request,
  isViduQ4Provider,
  isKling4RunnerProvider,
  isPixverseV6MaxProvider,
  isLtx25Provider,
  isMagi2Provider,
  isMuseVideo2Provider,
  videoDurationCappedAt,
  videoSourceTrimMaxSec,
  videoTakesHdr,
  videoRunsHdr,
} from "@nodaro/shared/models"
import {
  uiDurationFill,
  uiResolutionFill,
} from "@nodaro/shared/video"

/**
 * The Generate Video fail-safe (CLAUDE.md Provider Enum Sync step 12b): the
 * patch that moves every stored value the model `provider` cannot take onto one
 * it can. ONE function for both surfaces that change the model — the config
 * panel's provider effect and the node's run strip. The strip used to write the
 * provider alone (the panel's effect runs only while the panel is mounted), so a
 * Seedance "480p" rode onto MiniMax H3, whose resolutions are 2K / 768P.
 *
 * A size or length the model does not list moves to the one its run renders
 * for it (`videoRunSize`, `videoRunLength`), never to the first of the list: the
 * panel, opened, changes neither the clip nor its price. Only a switch of the
 * model still takes a length it does not list to the model's first. A size the
 * run renders though the menu has no row for it (Grok Imagine from text at
 * 1080p, Kling 3.0 set to 4K) stays as saved. `start` is what the node's run
 * starts from, where the caller sees its graph: some models render another size
 * from text than from a picture.
 *
 * Where it picks a value it picks an OPEN one under the account's free-credit
 * video limits (`limits`, null = none): never a resolution or duration the
 * run would refuse.
 *
 * It never writes a value the model is not offered right now (a choice no
 * path of its routing can serve, lib/route-choice-options.ts). A saved value
 * that is one is moved only when the person switches the model (`switched`:
 * their own action), to the nearest value offered; on a model that did not
 * change (the panel's effect as it mounts) it stays as saved, shown as
 * unavailable, and its run is refused by name.
 *
 * Returns only the fields that change; `{}` when the node already fits.
 */
export function generateVideoProviderSnap(
  data: Readonly<Record<string, unknown>>,
  provider: string,
  limits: FreeVideoLimits | null = null,
  opts: { readonly switched?: boolean; readonly start?: VideoRunStart } = {},
): Record<string, unknown> {
  const updates: Record<string, unknown> = {}
  const switched = opts.switched === true
  const node: Readonly<Record<string, unknown>> = { ...data, provider }
  const hiddenHere = (setting: RouteChoiceSetting, value: unknown) => isRouteChoiceUnavailable("generate-video", node, setting, value)
  const offered = <T>(setting: RouteChoiceSetting, values: ReadonlyArray<T>): T[] => values.filter((v) => !hiddenHere(setting, v))
  const resolution = typeof data.resolution === "string" ? data.resolution : undefined
  const resOpts = getVideoResolutionOptions(provider)
  const sizes = resOpts?.map((o) => o.value) ?? []
  const lane = generateVideoQuoteLane(provider, opts.start)
  // The size the run renders for what the node stores (none: its default), then the one a run from the other start does.
  const rendered = [lane, lane === "text-to-video" ? "image-to-video" : "text-to-video"] as const
  const [runSize, otherSize] = rendered.map((l) => videoRunSize(provider, l, node))
  const landing = [runSize, otherSize, ...sizes].filter((v): v is string => v !== undefined && sizes.includes(v))
  if (resOpts) {
    if (resolution && !sizes.includes(resolution)) {
      const keeps = opts.start !== undefined && !switched && runSize !== undefined && !sizes.includes(runSize)
      if (!keeps) updates.resolution = openVideoResolution(limits, provider, offered("resolution", landing))
    } else if (switched && resolution && hiddenHere("resolution", resolution)) {
      updates.resolution = nearestOffered(sizes, resolution, offered("resolution", sizes))
    }
  } else if (data.resolution !== undefined) {
    updates.resolution = undefined
  }
  // Start/end frame handling — a stale value the select cannot render is
  // cleared, and delivery is cleared outright on a model with no reference-
  // image support (the lever does not exist there; the backend collapses it
  // to frame mode anyway).
  if (data.frameFit !== undefined && !isFrameFit(data.frameFit)) {
    updates.frameFit = undefined
  }
  if (data.frameDelivery !== undefined && (!isFrameDelivery(data.frameDelivery) || !supportsReferenceDelivery(provider))) {
    updates.frameDelivery = undefined
  }
  const duration = typeof data.duration === "number" ? data.duration : undefined
  const durations = VIDEO_DURATION_OPTIONS[provider]?.map((o) => o.value) ?? null
  if (isAutoVideoDuration(duration) && !offersAutoLengthGeneration(provider)) {
    // Auto (-1) is a capability of the model: one that cannot honour it runs and
    // bills its own default, so the Auto is cleared rather than snapped to the
    // shortest tier. A model served only by a route takes Auto on its edit
    // alone (`offersAutoLengthGeneration`), never on a generation.
    updates.duration = undefined
  } else if (durations && duration && !durations.includes(duration)) {
    const runLength = switched ? undefined : videoRunLength(provider, lane, { ...node, ...updates })
    updates.duration = openVideoDuration(limits, provider, offered("duration", [...durations.filter((d) => d === runLength), ...durations]))
  } else if (switched && duration !== undefined && hiddenHere("duration", duration)) {
    // Auto is moved to the length the model renders by default, or the nearest one offered.
    const lengths = (durations ?? []).filter((d) => d > 0)
    const from = isAutoVideoDuration(duration) ? (uiDurationFill(provider) ?? getModel(provider)?.defaultDuration ?? lengths[0] ?? 0) : duration
    updates.duration = nearestOffered(lengths, from, offered("duration", lengths))
  }
  // fps lever — only providers in VIDEO_FPS_OPTIONS (LTX 2.3 Pro/Fast today)
  // expose fps. Snap or clear so a stale LTX value never leaks onto a provider
  // without an fps lever.
  const fpsOpts = VIDEO_FPS_OPTIONS[provider]
  const fps = data.fps as number | undefined
  if (fpsOpts) {
    if (fps !== undefined && !fpsOpts.some((o) => o.value === fps)) {
      updates.fps = fpsOpts[0]?.value
    }
  } else if (fps !== undefined) {
    updates.fps = undefined
  }
  // Aspect ratio — snap a stale EXPLICIT value to the new provider's first
  // valid option whenever it isn't in that provider's set. Data-driven off the
  // dropdown's own option source (no hardcoded provider list). An unset value
  // stays unset.
  const aspectOpts = getAspectRatiosForVideoModel(provider)
  const offeredRatios = offered("aspectRatio", aspectOpts.map((o) => o.value))
  if (typeof data.aspectRatio === "string" && data.aspectRatio && !aspectOpts.some((o) => o.value === data.aspectRatio)) {
    updates.aspectRatio = offeredRatios[0]
  } else if (switched && typeof data.aspectRatio === "string" && data.aspectRatio && hiddenHere("aspectRatio", data.aspectRatio)) {
    updates.aspectRatio = offeredRatios[0]
  }
  if (isGeminiOmniProvider(provider)) {
    // Persist the 8s default when duration is unset so the dropdown, the credit
    // identifier, and the KIE payload all agree (the credit id + provider both
    // default to 8 when undefined, while the dropdown would otherwise show the
    // first option, 4s). Family-scoped so gemini-omni-flash inherits it.
    if (data.duration == null) updates.duration = openVideoDuration(limits, provider, offered("duration", [8, ...(VIDEO_DURATION_OPTIONS[provider]?.map((o) => o.value) ?? [])]))
  }
  if (speaksWan3Request(provider)) {
    // Wan 3.0 (and HappyWan, which speaks its request) is priced on a duration × resolution ladder and its BARE credit
    // identifier is the 5s @ 720p tier. Persist those two values explicitly so
    // the dropdown, the credit badge and the KIE payload quote the same render —
    // never `opts[0]`, which is 480p under the catalog's ascending convention.
    // One rule for an unset AND an unsupported resolution: the size the run renders.
    if (!resOpts?.some((o) => o.value === resolution)) {
      updates.resolution = openVideoResolution(limits, provider, offered("resolution", landing))
    }
    if (data.duration == null || ("duration" in updates && updates.duration === undefined)) {
      updates.duration = openVideoDuration(limits, provider, offered("duration", [uiDurationFill(provider) ?? 5, ...(VIDEO_DURATION_OPTIONS[provider]?.map((o) => o.value) ?? [])]))
    }
    // `adaptive` is Wan 3.0's own default aspect ratio and what the backend DAG
    // path fills for an untouched node.
    if (data.aspectRatio == null) updates.aspectRatio = hiddenHere("aspectRatio", "adaptive") ? offeredRatios[0] : "adaptive"
  }
  if (provider === "kling-4-5-preview" || isViduQ4Provider(provider) || isKling4RunnerProvider(provider) || isGeminiOmniPerSecondProvider(provider) || provider === "pixverse-v7" || isPixverseV6MaxProvider(provider) || isLtx25Provider(provider) || isMagi2Provider(provider) || isMuseVideo2Provider(provider)) {
    // Same rule as Wan 3.0 (Vidu Q4, Kling 4.0 and its Flash tier, Omni Flash 1.2, PixVerse V6 Max, MAGI-2, Muse Video 2.0): the bare credit identifier is a declared
    // duration @ 720p tier while the catalog ladders start lower (1s / 3s / 360p, 540p), so persist the declared
    // defaults rather than `opts[0]`. No aspect fill — a frame run takes the
    // frame's shape and a reference run defaults to 16:9.
    if (!resOpts?.some((o) => o.value === resolution)) {
      updates.resolution = openVideoResolution(limits, provider, offered("resolution", landing))
    }
    if (data.duration == null || ("duration" in updates && updates.duration === undefined)) {
      updates.duration = openVideoDuration(limits, provider, offered("duration", [uiDurationFill(provider) ?? 5, ...(VIDEO_DURATION_OPTIONS[provider]?.map((o) => o.value) ?? [])]))
    }
  }
  // A model whose long clips render only at some resolutions and frame rates
  // (catalog `longClipLimit`, LTX 2.5 Fast: 10 s at most at 1440p or 48 / 50
  // fps): the length the node lands on is one it renders at its resolution and
  // frame rate — the server's own move (`videoDurationCappedAt`).
  if (getModel(provider)?.longClipLimit) {
    const landed = "duration" in updates ? updates.duration : data.duration
    const atResolution = ("resolution" in updates ? updates.resolution : data.resolution) ?? uiResolutionFill(provider)
    const atFps = "fps" in updates ? updates.fps : data.fps
    if (typeof landed === "number" && landed > 0) {
      const capped = videoDurationCappedAt(provider, landed, { resolution: atResolution as string | undefined, fps: atFps })
      if (capped !== landed) updates.duration = capped
    }
  } else if (!switched) {
    // LTX 2.3 Fast renders more than 10 s at 1080p only: as the panel opens, a
    // saved 16 s at 4k moves to the 10 s its run makes there, the size kept.
    const landed = "duration" in updates ? updates.duration : data.duration
    const made = typeof landed === "number" && landed > 0 ? videoRunLength(provider, lane, { ...node, ...updates }) : undefined
    if (made !== undefined && made !== landed) updates.duration = made
  }
  // A model that takes no negative prompt (catalog `noNegativePrompt`, LTX
  // 2.5): the field is hidden, and a stored one is cleared.
  if (getModel(provider)?.noNegativePrompt === true && typeof data.negativePrompt === "string" && data.negativePrompt !== "") {
    updates.negativePrompt = undefined
  }
  // A source-clip trim set on a model that allows a wider window.
  if (isGeminiOmniProvider(provider) && typeof data.videoTrimEnd === "number") {
    const start = typeof data.videoTrimStart === "number" ? data.videoTrimStart : 0
    const widest = videoSourceTrimMaxSec(provider)
    if (data.videoTrimEnd - start > widest) updates.videoTrimEnd = start + widest
  }
  if (hasStaleSeedanceDraft(provider, data.draft)) updates.draft = undefined
  if (hasStaleSeedanceTaskType(provider, data.referenceTaskType)) updates.referenceTaskType = undefined
  Object.assign(updates, videoHdrSnap({ ...data, ...updates }, provider))
  return updates
}

/**
 * The same move of the size and the length for the older Image to Video and
 * Text to Video nodes, whose panels hold their other settings by rules of their
 * own: a stored one the model does not list goes to the one the run makes as
 * the panel opens, so neither the clip nor its price moves; on a switch of the
 * model (`switched`), to its first length and the size a run with none renders
 * and is charged at (`uiResolutionFill`), which is not the first of every list:
 * Wan 3.0's starts at 480p, under its 720p.
 */
export function videoSizeAndLengthSnap(
  data: { readonly resolution?: string; readonly duration?: number },
  provider: string,
  lane: VideoQuoteLane,
  limits: FreeVideoLimits | null,
  switched: boolean,
): { resolution?: string; duration?: number } {
  const updates: { resolution?: string; duration?: number } = {}
  const sizes = getVideoResolutionOptions(provider)?.map((o) => o.value)
  const lengths = VIDEO_DURATION_OPTIONS[provider]?.map((o) => o.value)
  const made = switched ? undefined : videoRunSize(provider, lane, data)
  if (!sizes) {
    // No size to pick here: a stored one goes, unless the run still follows it (Grok Imagine from text).
    if (data.resolution !== undefined && made === undefined) updates.resolution = undefined
  } else if (data.resolution && !sizes.includes(data.resolution)) {
    updates.resolution = openVideoResolution(limits, provider, [...sizes.filter((size) => size === made), uiResolutionFill(provider), ...sizes])
  }
  if (lengths && data.duration && !lengths.includes(data.duration)) {
    const runs = switched ? undefined : videoRunLength(provider, lane, { ...data, ...updates })
    updates.duration = openVideoDuration(limits, provider, [...lengths.filter((seconds) => seconds === runs), ...lengths])
  }
  return updates
}

/**
 * The value of `list` nearest to `from` among `offered` (by position in the
 * list for text values, by size for numbers); undefined when none is offered.
 */
function nearestOffered<T extends string | number>(list: ReadonlyArray<T>, from: T, offered: ReadonlyArray<T>): T | undefined {
  if (offered.length === 0) return undefined
  const distance = (v: T) =>
    typeof v === "number" && typeof from === "number" ? Math.abs(v - from) : Math.abs(list.indexOf(v) - list.indexOf(from))
  return offered.reduce((best, v) => (distance(v) < distance(best) ? v : best))
}

/**
 * The HDR setting held to the model (catalog `hdr`: Kling 4.0, HappyWan
 * Prime): cleared on a model without it. On an HDR node at a size HDR does not
 * render at (Kling 4.0 at 720p, HappyWan Prime below 4K, or none set: the size
 * it renders), what the run would otherwise refuse:
 *   - `turnedOn` (the person ticked HDR on this node: the config panel's
 *     switch, the run strip's HDR choice): the size moves up to the first HDR
 *     renders at, shown with its price;
 *   - otherwise (a model switch, the panel's fail-safe): HDR is turned off and
 *     the size kept (decided 2026-12-19), as `normalizeModelInput` does at a
 *     workflow or MCP write — nothing the person did not choose raises the price.
 */
export function videoHdrSnap(
  data: Readonly<Record<string, unknown>>,
  provider: string,
  opts: { readonly turnedOn?: boolean } = {},
): Record<string, unknown> {
  if (data.dynamicRange === undefined) return {}
  if (!videoTakesHdr(provider)) return { dynamicRange: undefined }
  const resolution = typeof data.resolution === "string" ? data.resolution : uiResolutionFill(provider)
  const fitted = normalizeModelInput(provider, { resolution, dynamicRange: String(data.dynamicRange) }, { hdrRaisesSize: opts.turnedOn === true })
  const updates: Record<string, unknown> = {}
  if (fitted.dynamicRange !== data.dynamicRange) updates.dynamicRange = fitted.dynamicRange === "sdr" ? undefined : fitted.dynamicRange
  if (fitted.resolution !== undefined && fitted.resolution !== data.resolution && fitted.resolution !== resolution) updates.resolution = fitted.resolution
  return updates
}

/**
 * Whether a node's HDR holds: HDR on, on a model with the setting, at a size
 * HDR renders at (catalog `hdr.resolutions`; none stored: the size it renders).
 */
function hdrHoldsAt(provider: string, data: { readonly dynamicRange?: unknown; readonly resolution?: unknown }): boolean {
  if (!videoRunsHdr(provider, data.dynamicRange)) return false
  const size = typeof data.resolution === "string" ? data.resolution : uiResolutionFill(provider)
  return size !== undefined && (getModel(provider)?.hdr?.resolutions ?? []).includes(size)
}

/**
 * A model's resolution options with HDR on at a size HDR renders: only those
 * sizes (catalog `hdr.resolutions`), so a menu never offers the pair the run
 * refuses. The list unchanged with HDR off, on a model without the setting,
 * and on a node whose HDR is stale (on at a size HDR does not render: a model
 * switch made with the panel closed, an import): there the HDR choice is what
 * gives way ({@link staleVideoHdrPatch}), never the stored size (decided
 * 2026-12-19) — a menu filtered to the HDR sizes would snap the size up.
 */
export function hdrResolutionOptions<O extends { value: string }>(
  provider: string,
  data: { readonly dynamicRange?: unknown; readonly resolution?: unknown },
  opts: readonly O[] | undefined,
): readonly O[] | undefined {
  if (!opts || !hdrHoldsAt(provider, data)) return opts
  const sizes = getModel(provider)?.hdr?.resolutions ?? []
  return opts.filter((o) => sizes.includes(o.value))
}

/**
 * The patch that turns a stale HDR off, keeping the size: `{ dynamicRange:
 * undefined }` on a node with HDR on at a size HDR does not render (or on a
 * model without the setting), else undefined. The one rule the menus' fail-safes
 * and a size picked from the run strip apply — what a workflow or MCP write
 * does (`normalizeModelInput`): nothing the person did not choose raises the size.
 */
export function staleVideoHdrPatch(
  provider: string,
  data: { readonly dynamicRange?: unknown; readonly resolution?: unknown },
): { dynamicRange: undefined } | undefined {
  // Unset, cleared (an app run's values carry a cleared field as null) or SDR: nothing to turn off.
  if (data.dynamicRange == null || data.dynamicRange === "" || data.dynamicRange === "sdr") return undefined
  return hdrHoldsAt(provider, data) ? undefined : { dynamicRange: undefined }
}
