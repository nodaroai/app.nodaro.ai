import { SEED_AUDIO_LIMITS, SEED_AUDIO_V2A_ID } from "@nodaro/shared/models"
import { imageReferenceLimit, requestImageLimit, VIDEO_REF_LIMITS_BY_PROVIDER, isSeedanceVideoEditProvider, videoToVideoProviderOf, videoProviderAppendsFrames, videoKeyframesMiddleCap } from "@nodaro/shared/models"
import { nodeIsMasked } from "@nodaro/shared/workflow"
import { hasFeature, IMAGE_MODEL_ROLE_DEFAULTS, imageVideoReferenceLimit } from "@nodaro/shared/model-catalog"
import { isAnalyzablePicker } from "@nodaro/prompts/picker-catalogs"
import { catalogModelLabel } from "@/lib/catalog-model-text"
import { imageRunModels } from "@/lib/image-video-reference-text"
import {
  PROVIDERS_WITH_END_FRAME,
  PROVIDERS_WITH_REFERENCES,
} from "@/components/editor/config-panels/model-options"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/**
 * Connection counts a caller can thread into `getHandleConnectionLimit` so the
 * limit can account for OTHER wired inputs that compete for the same runtime
 * resource. Today only Seedance 2's Generate Video `imageReferences` handle
 * uses this: its `reference_image_urls` array is a single 9-slot pool shared by
 * the user image refs (this handle) + the start frame + the end frame + any
 * wired identity assets (characters/objects/…) that the resolver merges into
 * the same array. See `resolveSeedance2Inputs` (the backend SoT) and
 * `seedance2ImagePoolSlotsConsumed` below.
 *
 * Omitted entirely by the per-node `fakeNode` callers that only need the static
 * provider-capability cap (and only inspect `limit === 0` to disable a handle);
 * supplied by the handle popover, which has the live edge list.
 */
export interface HandleConnectionCounts {
  /** Slots already consumed in Seedance 2's `reference_image_urls` pool by
   *  inputs OTHER than the handle being measured — start/end frame + wired
   *  identity assets. Subtracted from the image-pool budget. */
  readonly seedance2ImagePoolConsumed?: number
  /** Which end frames are wired: a keyframes model's in-between cap depends on
   *  them (`videoKeyframesMiddleCap`). Absent = neither. */
  readonly wiredEndFrames?: { readonly hasStartFrame: boolean; readonly hasEndFrame: boolean }
  /** Whether the node carries a mask, painted or wired (`nodeIsMasked`, which
   *  needs the edges). Absent = only a painted mask (`data.maskUrl`) counts. */
  readonly masked?: boolean
  /** Modify Image's image input: the images its run sends beyond one per row
   *  wired into that input — the node's own reference image, its attached
   *  characters and images, and the extra images a wired Character or
   *  Location adds — read from the run's own request
   *  (`modifyImageSentImages` minus the rows, which needs the graph). Absent =
   *  only the node's attached images and reference image count. */
  readonly imagesBesideRows?: number
}

/** Which of the node's start / end frame handles are wired. */
export function wiredEndFrames(
  edges: readonly WorkflowEdge[],
  nodeId: string,
): { hasStartFrame: boolean; hasEndFrame: boolean } {
  let hasStartFrame = false
  let hasEndFrame = false
  for (const e of edges) {
    if (e.target !== nodeId) continue
    if (e.targetHandle === "startFrame") hasStartFrame = true
    else if (e.targetHandle === "endFrame") hasEndFrame = true
  }
  return { hasStartFrame, hasEndFrame }
}

/**
 * Generate-Video target handles whose wired producers the resolver merges into
 * the SAME `reference_image_urls` array as the user `imageReferences` refs.
 * Derived from the resolver's real routing (input-resolver.ts):
 *   - `startFrame` / `endFrame` → `startFrameUrl`/`endFrameUrl`, which
 *     `resolveSeedance2Inputs` appends to the tail of `reference_image_urls`.
 *   - `assets` → identity nodes (character/object/location/creature/face) that
 *     fall through to ENTITY_NODE_TYPES source-routing → `referenceImageUrls`.
 * Pickers on `look`/`elements` become prompt fragments (never image slots) and
 * video/audio refs use separate pools, so neither appears here.
 *
 * `imageReferences` itself is intentionally absent — it is the handle being
 * measured, so its own connections are counted by the popover, not subtracted.
 */
const SEEDANCE2_IMAGE_POOL_HANDLES: ReadonlySet<string> = new Set([
  "startFrame",
  "endFrame",
  "assets",
])

/**
 * Count the Seedance 2 `reference_image_urls` slots consumed by inputs wired to
 * a Generate Video node OTHER than its `imageReferences` handle. `startFrame`
 * and `endFrame` are clamped to 1 each (the resolver only ever appends one of
 * each); `assets` edges are counted 1 slot per edge (each identity node emits
 * one reference image into the pool). Used to turn the flat `imageReferences`
 * cap into a shared budget so the user can't wire 9 refs + a frame = 10 and
 * have the runtime silently drop the overflow into a frame's `Image N`.
 */
export function seedance2ImagePoolSlotsConsumed(
  edges: readonly WorkflowEdge[],
  nodeId: string,
): number {
  let startFrame = 0
  let endFrame = 0
  let assets = 0
  for (const e of edges) {
    if (e.target !== nodeId) continue
    const h = e.targetHandle ?? ""
    if (!SEEDANCE2_IMAGE_POOL_HANDLES.has(h)) continue
    if (h === "startFrame") startFrame = 1
    else if (h === "endFrame") endFrame = 1
    else assets += 1
  }
  return startFrame + endFrame + assets
}

export interface HandleConnectionLimit {
  /** Number of connections the runtime will actually consume on this
   *  handle for the consumer's current model. Connections beyond this
   *  count are wired but silently ignored at execution. */
  readonly limit: number
  /** Short human-readable identifier — provider id for single-provider
   *  nodes, "selected models" for multi-provider. Used in tooltip copy. */
  readonly providerLabel: string
  /** True when the consumer node is in multi-provider mode and the limit
   *  was computed from the MIN across selected providers; the tooltip
   *  should clarify "may not be used by all selected models". */
  readonly isMultiProviderMin: boolean
  /** True when a run past the limit is refused before anything is held,
   *  rather than sent with its first connections: the popover says so. */
  readonly overflowRefused?: boolean
}

/**
 * Whether a handle takes nothing on the node's model: a limit of 0 that means
 * the model has no use for the input (its edges are dimmed as unused). A limit
 * that a run past is refused at (`overflowRefused`) can reach 0 because other
 * images already fill it; the input is still used, so it is not dimmed.
 */
export function handleTakesNothing(limit: HandleConnectionLimit | null | undefined): boolean {
  return limit?.limit === 0 && limit.overflowRefused !== true
}

/**
 * Returns the effective MAX connection count for a given (node, handle)
 * pair, derived from the consumer's currently-selected model. The popover
 * uses this to show "M of N max" in the count label and to gray out any
 * wired rows past the limit (they're still saved with the workflow but
 * the runtime drops them).
 *
 * Returns `null` when there is no per-model limit for this handle — most
 * handles fall here.
 *
 * Covers Generate Image's `references` handle, Modify Image's `image` handle
 * on a model whose mask lowers its image limit, and the video and single-clip
 * handles below. Extend to other handles (Assets, etc.) when their limits
 * become available in @nodaro/shared.
 */
export function getHandleConnectionLimit(
  node: WorkflowNode | undefined,
  handleId: string,
  counts?: HandleConnectionCounts,
): HandleConnectionLimit | null {
  if (!node) return null

  // video-retake's `video` target accepts exactly one source clip — the LTX
  // 2.3 Pro endpoint replaces a time-window in a single uploaded video.
  if (node.type === "video-retake" && handleId === "video") {
    return { limit: 1, providerLabel: "Retake", isMultiProviderMin: false }
  }

  // Every analyzable picker's `picker-json` target accepts exactly one
  // image→picker analysis result — the consumer applies a single JSON into
  // its fields. Set-driven via `isAnalyzablePicker` (@nodaro/shared) so a new
  // analyzable picker inherits the cap without editing this list.
  if (isAnalyzablePicker(node.type) && handleId === "picker-json") {
    return { limit: 1, providerLabel: "Picker", isMultiProviderMin: false }
  }

  if (node.type === "generate-image" && handleId === "references") {
    const data = node.data as { provider?: string; providers?: readonly string[] } | undefined
    const providers: readonly string[] =
      data?.providers && data.providers.length > 0
        ? data.providers
        : [data?.provider || IMAGE_MODEL_ROLE_DEFAULTS.general]

    // Filter to providers that actually consume reference images — others
    // ignore them entirely, so their "limit" of zero would be misleading.
    // `imageReferenceLimit` returns 0 for a non-consumer and resolves T2I ids to
    // their auto-routed i2i sibling's cap (grok→1, gpt-image-2→16), matching the
    // generate-image route + the reference-support warning.
    const refConsumers = providers.filter((p) => imageReferenceLimit(p) > 0)
    if (refConsumers.length === 0) return null

    // Multi-provider: pick the MIN limit across selected providers — past
    // that count, AT LEAST one provider will silently drop the ref. The
    // tooltip can clarify that this is the most-restrictive provider.
    let minLimit = Infinity
    for (const p of refConsumers) {
      const lim = imageReferenceLimit(p)
      if (lim < minLimit) minLimit = lim
    }
    if (!Number.isFinite(minLimit)) return null

    return {
      limit: minLimit,
      providerLabel: refConsumers.length > 1 ? "selected models" : refConsumers[0],
      isMultiProviderMin: refConsumers.length > 1,
    }
  }

  // Generate Image's and Modify Image's video reference: one video, on Nano
  // Banana 3 only (its catalog `videoReference`, decided 2026-12-23), and none
  // beside a mask on Modify Image. A run past the limit — a wired video on a
  // model that takes none, a second video, a video beside a mask — is refused
  // before anything is held, never sent without it: the popover says so. Every
  // model of a multi-model run must take it.
  if ((node.type === "generate-image" || node.type === "modify-image") && handleId === "videoReference") {
    const data = node.data as { provider?: string } | undefined
    const fallback = node.type === "generate-image" ? IMAGE_MODEL_ROLE_DEFAULTS.general : IMAGE_MODEL_ROLE_DEFAULTS.edit
    // The run's own list (`imageRunModels`, as execute-node asks the rule).
    const providers = imageRunModels(node.data as Record<string, unknown> | undefined, data?.provider || fallback)
    const masked = node.type === "modify-image" && (counts?.masked ?? nodeIsMasked(node.id, node.data as Record<string, unknown>, []))
    const limit = Math.min(...providers.map((p) => imageVideoReferenceLimit(p, { masked })))
    return {
      limit,
      providerLabel: providers.length > 1 ? "selected models" : catalogModelLabel(providers[0]),
      isMultiProviderMin: providers.length > 1,
      overflowRefused: true,
    }
  }

  // Modify Image's `image` input carries the photo and its references. A model
  // that takes fewer images with its own mask (its catalog `maskedEdit`: Nano
  // Banana 3, decided 2026-12-19) is held to that while the node carries a
  // mask, painted or wired: a masked run past it is refused before anything
  // is held. The number is the routes' own (`requestImageLimit`), less the
  // images the run sends beyond one per wired row (`imagesBesideRows`, read
  // from the run's own request), which count in the same total: the rows fit
  // exactly when the request does. When one row sends several images (a
  // wired Character or Location), the line falls after the row count that
  // fits in total, not at the row whose images cross it.
  if (node.type === "modify-image" && handleId === "image") {
    const data = node.data as { provider?: string; extraRefs?: ReadonlyArray<{ url?: string }>; referenceImageUrl?: string } | undefined
    const provider = data?.provider
    if (!provider) return null
    const masked = counts?.masked ?? nodeIsMasked(node.id, node.data as Record<string, unknown>, [])
    const maskedLimit = requestImageLimit(provider, { masked })
    if (!masked || maskedLimit >= requestImageLimit(provider)) return null
    const attached = (data?.extraRefs ?? []).filter((r) => typeof r?.url === "string" && r.url.length > 0).length
    const manual = typeof data?.referenceImageUrl === "string" && data.referenceImageUrl.length > 0 ? 1 : 0
    const beside = counts?.imagesBesideRows ?? attached + manual
    return {
      limit: Math.max(0, maskedLimit - beside),
      providerLabel: catalogModelLabel(provider),
      isMultiProviderMin: false,
      overflowRefused: true,
    }
  }

  // `generate-video` isn't yet in the SceneNodeType union (added in a
  // later task — Task 3.4 only widened EXECUTABLE_TYPES for the backend
  // parity check). Compare against the runtime string until the union
  // catches up.
  if ((node.type as string) === "generate-video") {
    const data = node.data as { provider?: string } | undefined
    const provider = data?.provider ?? "kling"
    // Use the catalog label if available so the tooltip reads naturally
    // ("Beyond Kling 2.6's max" rather than "Beyond kling's max"); fall
    // back to the raw provider id when the catalog has no entry yet.
    const providerLabel = catalogModelLabel(provider)
    const caps = VIDEO_REF_LIMITS_BY_PROVIDER[provider]
    // Every handle is gated ONLY by provider capability — never by an input
    // "mode". Seedance 2 used to force a frames-vs-references choice here, but
    // the backend resolver (resolveSeedance2Inputs) now decides the mode from
    // the connected inputs at run time, so all S2 inputs are always available.
    switch (handleId) {
      case "startFrame":
        return { limit: 1, providerLabel, isMultiProviderMin: false }
      case "endFrame":
        return PROVIDERS_WITH_END_FRAME.includes(provider)
          ? { limit: 1, providerLabel, isMultiProviderMin: false }
          : { limit: 0, providerLabel, isMultiProviderMin: false }
      case "imageReferences": {
        if (!PROVIDERS_WITH_REFERENCES.includes(provider)) {
          return { limit: 0, providerLabel, isMultiProviderMin: false }
        }
        const poolMax = caps?.images ?? 1
        // Every model that appends its frames after the user's refs
        // (`videoProviderAppendsFrames` — one shared image list): that list is
        // ONE pool shared by user image refs (this handle) + start/end frame +
        // wired identity assets, because the frames are appended into it. Subtract the slots those other inputs consume so the
        // user-ref cap reflects the budget the runtime resolver will actually
        // honor — wiring more than this many user refs would push the overflow
        // off the tail (where the frames live), corrupting `Image N`. Other ref
        // providers (the Gemini Omni family=7, wan-i2v, …) don't merge
        // frames/assets into one shared pool, so they keep their flat
        // capability cap straight off
        // VIDEO_REF_LIMITS_BY_PROVIDER. Floor at 0 so the popover shows
        // "N of 0 max" (handle full) rather than a negative max.
        // A keyframes model: the in-between frames a clip of this length takes
        // (videoKeyframesMiddleCap — the rule the panel and the runner read).
        // Kling 4.0 Keyframes shares its frame cap with the start/end frames
        // (3s → 4 … 9s or longer → 10); Grok Imagine Video 1.5's start and end
        // frames ride their own fields, and it takes one in-between frame per
        // whole second inside the clip, at most 4. Wired assets never become
        // frames on either, so they take no slot.
        if (hasFeature(provider, "keyframes")) {
          const duration = (node.data as { duration?: number | string } | undefined)?.duration
          const middle = videoKeyframesMiddleCap(provider, duration, counts?.wiredEndFrames ?? { hasStartFrame: false, hasEndFrame: false })
          return { limit: Math.max(0, Math.min(poolMax, middle ?? poolMax)), providerLabel, isMultiProviderMin: false }
        }
        const limit = videoProviderAppendsFrames(provider)
          ? Math.max(0, poolMax - (counts?.seedance2ImagePoolConsumed ?? 0))
          : poolMax
        return { limit, providerLabel, isMultiProviderMin: false }
      }
      case "videoReferences": {
        const cap = caps?.videos
        return cap != null
          ? { limit: cap, providerLabel, isMultiProviderMin: false }
          : { limit: 0, providerLabel, isMultiProviderMin: false }
      }
      // No `audio` case: Generate Video has no soundtrack input (a Merge Video
      // & Audio node lays one over the clip); Generate Video Pro's is below.
      case "audioReferences": {
        // Multimodal audio reference input — gated by the provider's
        // audio-ref capability; a model driven by one clip (catalog feature
        // `audio-to-video`, LTX 2.3 Pro) takes exactly that one.
        const cap = caps?.audio ?? (hasFeature(provider, "audio-to-video") ? 1 : undefined)
        return cap != null
          ? { limit: cap, providerLabel, isMultiProviderMin: false }
          : { limit: 0, providerLabel, isMultiProviderMin: false }
      }
      default:
        return null
    }
  }

  // Generate Video Pro — Seedance-2-family only (all three providers share
  // SEEDANCE_2_REF_LIMITS via VIDEO_REF_LIMITS_BY_PROVIDER, images: 9), so
  // this reuses the same provider-limits source as generate-video above
  // rather than a hand-picked literal — it stays correct if that shared cap
  // is ever retuned.
  if (node.type === "generate-video-pro") {
    const data = node.data as { provider?: string } | undefined
    const provider = data?.provider ?? "seedance-2"
    const providerLabel = catalogModelLabel(provider)
    switch (handleId) {
      case "startFrame":
      case "endFrame":
        return { limit: 1, providerLabel, isMultiProviderMin: false }
      case "imageReferences": {
        const cap = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 9
        return { limit: cap, providerLabel, isMultiProviderMin: false }
      }
      case "videoReferences":
        // The EXTEND SOURCE — exactly one, by design (the pro engine
        // continues from it; Seedance's 3-video ref cap doesn't apply, this
        // is a continuation-transport input, not a style-reference pool).
        return { limit: 1, providerLabel, isMultiProviderMin: false }
      case "audio":
        // Post-gen soundtrack overlay (merged onto the final stitched
        // deliverable) — one track, mirroring generate-video's non-LTX cap.
        return { limit: 1, providerLabel, isMultiProviderMin: false }
      case "audioReferences": {
        // Seedance-2 r2v multimodal audio conditioning — same provider-cap
        // source generate-video reads (SEEDANCE_2_REF_LIMITS.audio = 3).
        const cap = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.audio
        return cap != null
          ? { limit: cap, providerLabel, isMultiProviderMin: false }
          : { limit: 0, providerLabel, isMultiProviderMin: false }
      }
      default:
        return null
    }
  }

  // Edit Video Pro — Seedance-2-family only, same provider set as its gvp
  // sibling (GVP_PROVIDERS = VIDEO_GEN_MODELS filtered by isGvpSupportedProvider,
  // shared verbatim between both config panels). `video` accepts exactly one
  // source clip, like video-retake: Seedance-2 replaces a time-window in a
  // single source video (see edit-video-pro-handles.ts). `imageReferences` is
  // capped the same way as generate-video-pro's case above —
  // VIDEO_REF_LIMITS_BY_PROVIDER rather than a hand-picked literal, so it
  // stays correct if that shared cap is ever retuned. No pool-consumption
  // subtraction here: unlike legacy generate-video's Seedance-2 mode, this
  // node's `video` and `imageReferences` route to SEPARATE payload fields
  // (`videoUrl` / `referenceImageUrls` — see payload-builder.ts's
  // "edit-video-pro" case and input-resolver.ts's SELECTED_NODE_FALLBACKS
  // comment), so there is no shared reference_image_urls pool to subtract
  // from — mirrors generate-video-pro, which has the same separation.
  if (node.type === "edit-video-pro") {
    switch (handleId) {
      case "video":
        return { limit: 1, providerLabel: "Edit Video", isMultiProviderMin: false }
      case "imageReferences": {
        const data = node.data as { provider?: string } | undefined
        const provider = data?.provider ?? "seedance-2"
        const providerLabel = catalogModelLabel(provider)
        const cap = VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 9
        return { limit: cap, providerLabel, isMultiProviderMin: false }
      }
      default:
        return null
    }
  }

  // Video to Video — `imageReferences` / `audioReferences` exist for the
  // Seedance EDIT lane only (Seedance has no v2v endpoint; the node dispatches
  // a text-to-video job in edit shape, which is what carries multimodal refs).
  // Every `/v1/video-to-video` ROUTE provider takes at most a single
  // `referenceImageUrl` and no audio at all, so both handles report 0 there —
  // the node dims the pip and the popover says "not supported by [Model]",
  // exactly as generate-video does for a provider without the capability.
  // Caps come from VIDEO_REF_LIMITS_BY_PROVIDER (the shared numeric source),
  // never a literal, so a retune of the Seedance caps reaches this handle for
  // free. No pool subtraction: unlike generate-video's Seedance-2 mode this
  // node has no frame handles, and the source clip rides
  // `referenceVideoUrls` — a separate array from `reference_image_urls`.
  if (node.type === "video-to-video" && (handleId === "imageReferences" || handleId === "audioReferences")) {
    // A node that stores no model runs the default (Seedance 2.5 edit).
    const provider = videoToVideoProviderOf((node.data as { provider?: string } | undefined)?.provider)
    const providerLabel = catalogModelLabel(provider)
    if (!isSeedanceVideoEditProvider(provider)) {
      return { limit: 0, providerLabel, isMultiProviderMin: false }
    }
    const caps = VIDEO_REF_LIMITS_BY_PROVIDER[provider]
    const cap = handleId === "imageReferences" ? caps?.images : caps?.audio
    return { limit: cap ?? 0, providerLabel, isMultiProviderMin: false }
  }

  // Video SFX — single video producer feeds the SFX generator. The prompt
  // and negative handles accept multiple producers (text/picker fragments
  // are concatenated upstream), so they are NOT capped here. MMAudio is the
  // only provider today; if more providers are added, switch to a per-
  // provider table the same way generate-video does above.
  const sfxSeed = (node.data as { provider?: string } | undefined)?.provider === SEED_AUDIO_V2A_ID
  if (node.type === "video-sfx" && handleId === "video") {
    return { limit: 1, providerLabel: sfxSeed ? "Seed Audio 1.5" : "MMAudio", isMultiProviderMin: false }
  }
  // Video SFX's reference voices: Seed Audio 1.5 takes up to 6, MMAudio none (the pip dims).
  if (node.type === "video-sfx" && handleId === "audioReferences") {
    return sfxSeed
      ? { limit: SEED_AUDIO_LIMITS.VOICE_REFS_MAX, providerLabel: "Seed Audio 1.5", isMultiProviderMin: false }
      : { limit: 0, providerLabel: "MMAudio", isMultiProviderMin: false }
  }

  // Video Mask — segments exactly one clip (the route takes one videoUrl).
  if (node.type === "video-mask" && handleId === "video") {
    return { limit: 1, providerLabel: "SAM 3", isMultiProviderMin: false }
  }

  // Mask Composite — one foreground, one background, one mask video; a second
  // edge on any of them would silently pick a winner.
  if (node.type === "mask-composite" && (handleId === "video" || handleId === "background-video" || handleId === "mask-video")) {
    return { limit: 1, providerLabel: "Mask Composite", isMultiProviderMin: false }
  }

  // Video Analysis — its `video` target analyzes exactly one source clip.
  if (node.type === "video-analysis" && handleId === "video") {
    return { limit: 1, providerLabel: "Video Analysis", isMultiProviderMin: false }
  }

  // AI Audit — one clip on `video`, one finished analysis on `analysis`. Both
  // are singular: the audit re-watches ONE video against ONE analysis, and a
  // second edge on either would silently pick a winner.
  if (node.type === "video-audit" && (handleId === "video" || handleId === "analysis")) {
    return { limit: 1, providerLabel: "AI Audit", isMultiProviderMin: false }
  }

  return null
}
