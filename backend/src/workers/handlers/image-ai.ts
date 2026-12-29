import { generateImage, editImage } from "../../providers/index.js"
import {
  setJobProgress,
  startProgressRamp,
  type HandlerFn,
} from "../shared.js"
import { attachAssetToCharacter, resolveAssetColumn } from "../../lib/character-auto-attach.js"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { safeFetch } from "../../lib/safe-fetch.js"
import { locateGrokSegments } from "../../lib/grok-segment-placement.js"
import { providerKindForImageModel } from "../../lib/reconcile/provider-kind.js"
import { finalizeJobWithMedia } from "../../lib/job-finalize.js"
import { withImageRouteProvider } from "../../lib/image-route.js"
import { runNodaroImageUpscaleJob } from "../../lib/nodaro-image-upscale-lane.js"
import { supabase } from "../../lib/supabase.js"
import { IMAGE_MASK_MODE, T2I_TO_I2I_VARIANT, TASK_CHAINED_EDIT_PROVIDERS, type ImageGenProvider } from "@nodaro/shared/models"
import { describeMaskRegion } from "@nodaro/shared/media"
import { NANO_BANANA_3_UPSCALE_MODEL_ID, NODARO_IMAGE_UPSCALE_MODEL_ID, nanoBanana3UpscaleResolution, resolveTopazUpscale } from "@nodaro/shared/credits"
import { defaultImageModel, defaultOutputFormatOf, imageVideoReferenceLimit, isKlingImage4 } from "@nodaro/shared/model-catalog"
import { EDIT_IMAGE_DEFAULT_PROVIDER, generateImageModelOf } from "./default-models.js"
import { autoSourceForSend } from "../../lib/auto-source-input.js"
import { compositeInpaint, maskBoundingBoxFromUrl, imageDimensions, pasteSourceOutsideMask } from "../../services/inpaint/composite.js"

/** The text-to-image model each image-to-image sibling belongs to
 *  (`T2I_TO_I2I_VARIANT`, reversed). With references attached, both engines
 *  route the sibling id, while tables like IMAGE_MASK_MODE are keyed by the
 *  text-to-image id (ImageGenProvider). */
export const TEXT_TO_IMAGE_MODEL_OF_SIBLING: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(T2I_TO_I2I_VARIANT).map(([textToImage, sibling]) => [sibling, textToImage]),
)

/**
 * The output format's provider params, in the provider's own spelling: nothing
 * for the model's own default (`defaultOutputFormatOf`: PNG on every model but
 * Nano Banana 3, whose default is `auto`), so such a request is sent exactly as
 * one naming no format, the format for any other (Nano Banana 3's PNG
 * included), and a GIF's frames and speed or an SVG's level only with that
 * format. The provider maps the level to its own setting and sends only what
 * the model's schema takes.
 */
export function outputFormatParams(levers: {
  outputFormat?: string
  gifFrames?: number
  gifFrameDurationMs?: number
  svgLevel?: string
}, model?: string): Record<string, unknown> {
  const { outputFormat } = levers
  if (!outputFormat || outputFormat === defaultOutputFormatOf(model)) return {}
  return {
    output_format: outputFormat,
    ...(outputFormat === "gif" && levers.gifFrames != null && { frame_count: levers.gifFrames }),
    ...(outputFormat === "gif" && levers.gifFrameDurationMs != null && { frame_duration_ms: levers.gifFrameDurationMs }),
    ...(outputFormat === "svg" && levers.svgLevel && { svg_level: levers.svgLevel }),
  }
}

/**
 * The model's `video_url`: the one video a run sends as a reference (decided
 * 2026-12-23), only to a model whose catalog entry takes one, and never beside
 * the model's own mask where it refuses both. Every path that starts a run
 * refuses such a request before anything is held; one that reaches here anyway
 * fails (and is refunded) rather than run without the video it was given.
 */
export function videoReferenceParams(model: string, referenceVideoUrls: readonly string[] | undefined, opts: { readonly masked?: boolean } = {}): Record<string, unknown> {
  const urls = (referenceVideoUrls ?? []).filter((u) => typeof u === "string" && u.length > 0)
  if (urls.length === 0) return {}
  if (urls.length > imageVideoReferenceLimit(model, opts)) {
    throw new Error(`${model} cannot take ${urls.length === 1 ? "this video reference" : `${urls.length} video references`}${opts.masked ? " beside its mask" : ""}; nothing was sent.`)
  }
  return { video_url: urls[0] }
}

const handleGenerateImage: HandlerFn = async function handleGenerateImage(job, ctx) {
  const { prompt, referenceImageUrls, provider, model, aspectRatio, resolution, quality, background, outputFormat, gifFrames, gifFrameDurationMs, svgLevel, imageSetCount, imageSubjects, negativePrompt, seed, renderingSpeed, styleType, expandPrompt, extraParams: upstreamExtras, baseImageUrl, maskUrl, strength, guidanceScale, referenceVideoUrls } = job.data as {
    jobId: string
    prompt: string
    referenceImageUrls?: string[]
    /** The one video the model reads as a reference (Nano Banana 3), sent as its `video_url`. */
    referenceVideoUrls?: string[]
    provider?: string
    /** Synthetic model id (e.g. "flux-lora-character") when the orchestrator
     *  or single-node route swaps to an internal-only model. The router's
     *  second positional arg is the *model* id, not the provider — without
     *  this destructure the worker would pass `provider` as the model and
     *  break LoRA routing. */
    model?: string
    aspectRatio?: string
    resolution?: string
    quality?: string
    background?: string
    /** The file the run writes, and a GIF's or an SVG's own levers (catalog-snapped at the route / payload builder). */
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    /** A set's images (2 to 10), catalog-snapped: only a model that makes sets carries one. */
    imageSetCount?: number
    /** Kling Image 4.0's named subjects, grouped and priced at plan time (lib/kling-image-4-subjects.ts). */
    imageSubjects?: ReadonlyArray<{ name: string; imageUrls: readonly string[]; description?: string }>
    negativePrompt?: string
    seed?: number
    renderingSpeed?: string
    styleType?: string
    expandPrompt?: boolean
    /** Upstream-supplied provider-specific params (e.g. `lora_version` +
     *  `lora_trigger` for `flux-lora-character`). Merged with the rebuilt
     *  per-field params below. */
    extraParams?: Record<string, unknown>
    /** Inpaint: base image to edit + white=edit/black=keep mask. When both are
     *  present the handler runs i2i conditioned on the base, then composites
     *  the masked region of the result over the base (the correctness floor). */
    baseImageUrl?: string
    maskUrl?: string
    strength?: number
    guidanceScale?: number
  }
  // The model, and whether this is an edit of a base (an inpaint, or an
  // EXPLICIT baseImageUrl — the "refine from this result" / full-image i2i
  // case) run as image-to-image conditioned on the base. The route only swaps
  // T2I→I2I when referenceImageUrls is non-empty, which it isn't for a
  // baseImageUrl-driven edit — so the swap happens here, and the base is made
  // a reference below. Shared with the concurrency lanes' provider attribution.
  const { resolvedModel, effectiveModel, inpaintBase, isInpaint, isI2I } = generateImageModelOf({
    model, provider, aspectRatio, baseImageUrl, referenceImageUrls, maskUrl,
  })
  const providerRefs = isI2I
    ? [inpaintBase!, ...(referenceImageUrls ?? []).filter((u) => u !== inpaintBase)]
    : referenceImageUrls
  console.log(`[worker] generate-image ${ctx.jobId} (model: ${effectiveModel}${isInpaint ? ", inpaint" : isI2I ? ", i2i" : ""}): "${prompt}"`)
  if (providerRefs?.length) {
    console.log(`[worker] Reference images (${providerRefs.length}): ${providerRefs.join(", ")}`)
  }

  const extraParams: Record<string, unknown> = {
    ...(upstreamExtras ?? {}),
    ...(aspectRatio && { aspect_ratio: aspectRatio }),
    ...(resolution && { resolution }),
    ...(quality && { quality }),
    ...(background && { background }),
    ...outputFormatParams({ outputFormat, gifFrames, gifFrameDurationMs, svgLevel }, effectiveModel),
    // An inpaint delivers one composited picture, so it never asks for a set.
    ...(imageSetCount != null && imageSetCount > 1 && !maskUrl && { image_set_count: imageSetCount }),
    ...((imageSubjects?.length ?? 0) > 0 && { image_subjects: imageSubjects }),
    // Kling Image 4.0 names each image by its number: the prompt numbers the
    // references, while a base is sent first (`providerRefs`).
    ...(isKlingImage4(effectiveModel) && isI2I && { image_prompt_order: referenceImageUrls ?? [] }),
    ...(negativePrompt && { negative_prompt: negativePrompt }),
    ...(seed != null && { seed }),
    ...(renderingSpeed && { rendering_speed: renderingSpeed }),
    ...(styleType && { style_type: styleType }),
    ...(expandPrompt != null && { expand_prompt: expandPrompt }),
    ...(strength != null && { strength }),
    ...(guidanceScale != null && { guidance_scale: guidanceScale }),
    // Generate Image's inpaint is a composite: the model is never sent a mask, so a video goes beside one.
    ...videoReferenceParams(effectiveModel, referenceVideoUrls),
  }
  const hasExtraParams = Object.keys(extraParams).length > 0
  await setJobProgress(job, ctx.jobId, 10)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 80 })
  // Reconcile kind is keyed off the model actually called (the i2i variant on
  // an inpaint), so the task-created persistence records the right provider kind.
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForImageModel(effectiveModel))

  // Tier-B hint (best-effort; NEVER fails the job). IMAGE_MASK_MODE is keyed by
  // the text-to-image id (ImageGenProvider), not an i2i variant: with references
  // attached `resolvedModel` is already the sibling (the route sends it as
  // `provider`, a workflow run as `model`), so look it up by the model that
  // sibling belongs to.
  const maskModeModel = TEXT_TO_IMAGE_MODEL_OF_SIBLING[resolvedModel] ?? resolvedModel
  let effectivePrompt = prompt
  if (isInpaint && IMAGE_MASK_MODE[maskModeModel as ImageGenProvider] === "prompt") {
    try {
      const [box, dims] = await Promise.all([
        maskBoundingBoxFromUrl(maskUrl!),
        imageDimensions(inpaintBase!),
      ])
      if (box && dims.width && dims.height) effectivePrompt = describeMaskRegion(box, dims).fragment + prompt
    } catch {
      /* hint is best-effort — the composite floor still guarantees correctness */
    }
  }

  let result
  try {
    // The picture a run follows the size of goes as a file of our own storage:
    // the job's stored copy of it, else a copy made now (lib/auto-source-input.ts).
    const firstSent = await autoSourceForSend(
      job.data as Record<string, unknown>,
      { modelId: effectiveModel, aspectRatio, url: providerRefs?.[0] },
      { userId: ctx.jobUserId, jobId: ctx.jobId },
    )
    const sentRefs = firstSent !== undefined && providerRefs ? [firstSent, ...providerRefs.slice(1)] : providerRefs
    result = withImageRouteProvider(await generateImage(
      effectivePrompt,
      effectiveModel,
      sentRefs,
      hasExtraParams ? extraParams : undefined,
      // The job's own opt-in to an image route (lib/image-route.ts): a no-op unless it carries a decision.
      { onTaskCreated, imageRouteJob: { jobId: ctx.jobId, jobType: "generate-image" } },
    ))
  } finally {
    ramp.stop()
  }
  await setJobProgress(job, ctx.jobId, 85)

  // REFUND-CRITICAL: run the composite BEFORE finalizeJobWithMedia and let a
  // plain Error propagate. Do NOT wrap this in try/catch or runPostProcessing —
  // swallowing the throw (or running it after finalize) would mark the job
  // completed and charge the user for a broken composite. The worker's
  // charge-for-nothing guard only refunds when the job is NOT yet completed.
  // See test "composite rejects (plain Error): ... finalize is NOT called".
  // The composite is the delivered image: it goes to finalize as the result's
  // url (one image, so no extraUrls), and finalize uploads it like any other
  // image — watermark and the user's storage included (#2386).
  const { extraUrls: _uncomposited, ...single } = result
  const delivered = isInpaint
    ? {
        ...single,
        url: await compositeInpaint({
          baseUrl: inpaintBase!,
          resultUrl: result.url,
          maskUrl: maskUrl!,
          jobId: ctx.jobId,
        }),
      }
    : result

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "generate-image",
    result: delivered,
  })
  if (!ok) return
  await setJobProgress(job, ctx.jobId, 100)
  console.log(`[worker] Job ${ctx.jobId} completed (provider: ${result.providerUsed}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`)
}

const handleEditImage: HandlerFn = async function handleEditImage(job, ctx) {
  const { imageUrl, taskId, prompt, provider, upscaleFactor, targetResolution, aspectRatio, negativePrompt, style, seed, maskUrl, maskIndexes } = job.data as {
    jobId: string
    imageUrl?: string
    taskId?: string
    prompt?: string
    provider?: string
    upscaleFactor?: string
    targetResolution?: string
    aspectRatio?: string
    negativePrompt?: string
    style?: string
    seed?: number
    maskUrl?: string
    maskIndexes?: number[]
  }
  const resolvedProvider = provider ?? EDIT_IMAGE_DEFAULT_PROVIDER
  // Nodaro Image Upscale is a house model: run through the seam's runner and
  // delivered through its one delivery (lib/nodaro-image-upscale-lane.ts) —
  // never a provider client of this worker's own.
  if (resolvedProvider === NODARO_IMAGE_UPSCALE_MODEL_ID) {
    await setJobProgress(job, ctx.jobId, 10)
    await runNodaroImageUpscaleJob(job.data as Record<string, unknown>, { jobId: ctx.jobId })
    return
  }
  // The task-chained Grok providers (grok-2-edit / grok-2-segment) take a
  // prior Grok task_id instead of an image URL; the
  // KIE provider's editImage uses `imageParam` to route the input value to
  // the correct request key, so we just plumb taskId through the imageUrl
  // arg and let imageParam: "task_id" (in models.ts) place it correctly.
  const isTaskChained = TASK_CHAINED_EDIT_PROVIDERS.has(resolvedProvider)
  const inputId = isTaskChained ? taskId : imageUrl
  if (!inputId) {
    throw new Error(
      isTaskChained
        ? `${resolvedProvider} requires taskId from a prior Grok generation`
        : "edit-image requires imageUrl",
    )
  }
  // Append style to prompt if present (same pattern as generate-image)
  const effectivePrompt = style && prompt ? `${prompt}. Style: ${style}` : prompt
  console.log(`[worker] edit-image ${ctx.jobId} (provider: ${resolvedProvider}): "${effectivePrompt ?? "(no prompt)"}"`)

  // Topaz is the ONE provider whose quality lever is billed: the reserved tier
  // and the value sent here are both derived from resolveTopazUpscale, so a
  // user can never pay for a tier we did not render (app-reports §4.3). Always
  // explicit — relying on the model default in kie/models.ts would silently
  // re-introduce the drift the moment that default changes.
  const topaz = resolvedProvider === "topaz-image-upscale"
    ? resolveTopazUpscale({ upscaleFactor, targetResolution })
    : undefined
  if (topaz?.adjustments.length) {
    console.warn(
      `[worker] topaz upscale ${ctx.jobId}: ` +
      topaz.adjustments.map((a) => `${a.field} "${a.from}" → ${a.to}`).join("; "),
    )
  }

  // Nano Banana 3 Upscale's lever is its target size, sent as its
  // `resolution` and always explicit, for the same reason as Topaz's factor:
  // the size priced (`buildCreditModelIdentifier`) is read the same way.
  const nb3UpscaleSize = resolvedProvider === NANO_BANANA_3_UPSCALE_MODEL_ID
    ? nanoBanana3UpscaleResolution(targetResolution)
    : undefined

  const extraParams: Record<string, unknown> = {
    ...(topaz
      ? { upscale_factor: topaz.upscaleFactor }
      : nb3UpscaleSize
        ? { resolution: nb3UpscaleSize }
        : upscaleFactor
          ? { upscale_factor: upscaleFactor }
          : {}),
    ...(aspectRatio && { image_size: aspectRatio }),
    ...(negativePrompt && { negative_prompt: negativePrompt }),
    ...(seed != null && { seed }),
    ...(maskUrl && { mask_url: maskUrl }),
    // grok-2-edit region targeting: 1-based segment indexes from a prior
    // grok-2-segment run — KIE's param spelling is `mask_indexs`.
    ...(maskIndexes?.length && { mask_indexs: maskIndexes }),
  }
  const hasExtraParams = Object.keys(extraParams).length > 0

  await setJobProgress(job, ctx.jobId, 10)
  const editRamp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 55 })
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForImageModel(resolvedProvider))
  let result
  try {
    result = withImageRouteProvider(await editImage(
      inputId,
      resolvedProvider,
      effectivePrompt,
      hasExtraParams ? extraParams : undefined,
      { onTaskCreated, imageRouteJob: { jobId: ctx.jobId, jobType: "edit-image" } },
    ))
  } finally {
    editRamp.stop()
  }
  await setJobProgress(job, ctx.jobId, 60)

  // grok-2-segment: recover each cutout's placement in the SOURCE image so
  // the UI can outline regions in place — Grok returns no geometry, only
  // ~128×128 alpha-masked cutouts (see lib/grok-segment-placement.ts). Uses
  // the caller-supplied imageUrl (the generation result being segmented);
  // best-effort — on any failure segments ship without bboxes and the UI
  // degrades to non-overlaid chips.
  let segmentsOut = result.segments
  if (resolvedProvider === "grok-2-segment" && result.segments?.length && imageUrl) {
    try {
      const fetchBuffer = async (url: string) =>
        Buffer.from(await (await safeFetch(url)).arrayBuffer())
      const cutoutUrls = [result.url, ...(result.extraUrls ?? [])]
      const [sourceBuf, ...cutoutBufs] = await Promise.all([
        fetchBuffer(imageUrl),
        ...cutoutUrls.map(fetchBuffer),
      ])
      const located = await locateGrokSegments(sourceBuf, cutoutBufs)
      segmentsOut = result.segments.map((seg, i) => {
        const hit = located[i]
        return hit
          ? {
              ...seg,
              bbox: { x: hit.bbox.x, y: hit.bbox.y, w: hit.bbox.w, h: hit.bbox.h },
              // Content box inside the cutout tile — the tile has transparent
              // aspect-fit padding, so the UI must map only this sub-rect
              // onto the bbox when masking, or the outline renders shrunken.
              tile: hit.tile,
            }
          : seg
      })
      console.log(
        `[worker] grok-2-segment placement: located ${located.filter(Boolean).length}/${located.length} regions`
      )
    } catch (err) {
      console.warn(
        `[worker] grok-2-segment placement skipped: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "edit-image",
    result,
    // grok-2-segment: persist the named-region metadata next to the masks —
    // entries are order-aligned with the R2-uploaded output imageUrls, and
    // `index` is what grok-2-edit's maskIndexes expects; `bbox` (normalized,
    // when placement succeeded) is where the region sits in the source image.
    ...(segmentsOut?.length && { extraOutputData: { segments: segmentsOut } }),
  })
  if (!ok) return
  await setJobProgress(job, ctx.jobId, 100)
  console.log(`[worker] Job ${ctx.jobId} completed (provider: ${result.providerUsed}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`)
}

const handleImageToImage: HandlerFn = async function handleImageToImage(job, ctx) {
  const { imageUrl, referenceImageUrls, prompt, provider, resolution, quality, background, outputFormat, gifFrames, gifFrameDurationMs, svgLevel, strength, aspectRatio, negativePrompt, seed, renderingSpeed, guidanceScale, maskUrl, referenceVideoUrls, attachToCharacterId, attachToColumn, attachName, description, realLifeRefs } = job.data as {
    jobId: string
    imageUrl: string
    referenceImageUrls?: string[]
    /** The one video the model reads as a reference (Nano Banana 3), sent as its `video_url`. */
    referenceVideoUrls?: string[]
    prompt: string
    provider?: string
    resolution?: string
    quality?: string
    background?: string
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    strength?: number
    aspectRatio?: string
    negativePrompt?: string
    seed?: number
    renderingSpeed?: string
    guidanceScale?: number
    maskUrl?: string
    // Character Studio auto-attach. Best-effort: result lands in jobs.output_data
    // regardless; failures to attach are logged and ignored.
    attachToCharacterId?: string
    attachToColumn?: string
    attachName?: string
    // Character Studio Identity Foundation (PR 1) — richer asset-item fields
    // forwarded by the route on the studio path. Both are optional: the route
    // only includes them when attachToCharacterId is set, and the LLM-drafted
    // `description` may have failed (route swallows that error). Worker
    // forwards them straight through to attachAssetToCharacter's `item`.
    description?: string
    realLifeRefs?: string[]
  }
  const resolvedProvider = provider ?? defaultImageModel("edit", aspectRatio)
  // Combine main image with additional reference images (e.g., from Location/Character nodes)
  const allImages = [imageUrl, ...(referenceImageUrls ?? [])]
  console.log(`[worker] image-to-image ${ctx.jobId} (provider: ${resolvedProvider}, images: ${allImages.length}): "${prompt}"`)

  const extraParams: Record<string, unknown> = {
    ...(aspectRatio && { aspect_ratio: aspectRatio }),
    ...(resolution && { resolution }),
    ...(quality && { quality }),
    ...(background && { background }),
    ...outputFormatParams({ outputFormat, gifFrames, gifFrameDurationMs, svgLevel }, resolvedProvider),
    // Kling Image 4.0 names each image by its number: the prompt numbers the
    // references, while the source is sent first.
    ...(isKlingImage4(resolvedProvider) && { image_prompt_order: referenceImageUrls ?? [] }),
    ...(strength != null && { strength }),
    ...(negativePrompt && { negative_prompt: negativePrompt }),
    ...(seed != null && { seed }),
    ...(renderingSpeed && { rendering_speed: renderingSpeed }),
    ...(guidanceScale != null && { guidance_scale: guidanceScale }),
    ...(maskUrl && { mask_url: maskUrl }),
    ...videoReferenceParams(resolvedProvider, referenceVideoUrls, { masked: !!maskUrl }),
  }
  const hasExtraParams = Object.keys(extraParams).length > 0
  await setJobProgress(job, ctx.jobId, 10)
  // Ramp progress while the KIE / Replicate call is in flight — providers
  // don't expose incremental progress, so without this the widget shows
  // 10% for the full 30s–2min the call can take (especially nano-banana-pro
  // 4K). Match the T2I handler's ramp shape; cap below the post-call jump.
  const i2iRamp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 55 })
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForImageModel(resolvedProvider))
  let result
  try {
    // The source an edit follows the size of goes as a file of our own storage
    // (lib/auto-source-input.ts): the job's stored copy, else a copy made now.
    const sentSource = await autoSourceForSend(
      job.data as Record<string, unknown>,
      { modelId: resolvedProvider, aspectRatio, url: imageUrl },
      { userId: ctx.jobUserId, jobId: ctx.jobId },
    )
    result = withImageRouteProvider(await generateImage(
      prompt,
      resolvedProvider,
      sentSource !== undefined ? [sentSource, ...allImages.slice(1)] : allImages,
      hasExtraParams ? extraParams : undefined,
      { onTaskCreated, imageRouteJob: { jobId: ctx.jobId, jobType: "image-to-image" } },
    ))
  } finally {
    i2iRamp.stop()
  }
  await setJobProgress(job, ctx.jobId, 60)

  // A model that redraws the whole picture around a mask (the provider says
  // so with `maskEditSourceUrl`, the source it was sent): the source is pasted
  // back everywhere outside the mask, so the rest of the picture is the
  // source's own. REFUND-CRITICAL, as the generate-image composite above: it
  // runs BEFORE finalize and a plain Error propagates (no try/catch), so a
  // failed composite fails the job and refunds instead of charging for a
  // picture that was never delivered. One image, so no variants.
  const pasted = maskUrl && result.maskEditSourceUrl
    ? await pasteSourceOutsideMask({
        sourceUrl: result.maskEditSourceUrl,
        resultUrl: result.url,
        maskUrl,
        jobId: ctx.jobId,
        // Transparency only when the run asked for it (or the photo has some).
        transparent: background === "transparent",
      })
    : undefined
  const { extraUrls: _unpasted, ...single } = result
  const delivered = pasted ? { ...single, url: pasted } : result

  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "image-to-image",
    result: delivered,
    // The delivered picture is the source outside the mask.
    ...(pasted && { extraOutputData: { maskComposited: true } }),
  })
  if (!ok) return
  await setJobProgress(job, ctx.jobId, 100)

  // Character Studio auto-attach. Read the persisted r2 URL back from the
  // job row (finalize wrote it into output_data.imageUrl) — finalize doesn't
  // return the upload URLs, so this is the canonical lookup.
  if (attachToCharacterId && attachToColumn && attachName && ctx.jobUserId) {
    const column = resolveAssetColumn(attachToColumn)
    if (column) {
      const { data: jobRow } = await supabase
        .from("jobs")
        .select("output_data")
        .eq("id", ctx.jobId)
        .single()
      const r2Url = (jobRow?.output_data as { imageUrl?: string } | null)?.imageUrl
      if (r2Url) {
        await attachAssetToCharacter({
          characterId: attachToCharacterId,
          userId: ctx.jobUserId,
          column,
          item: {
            name: attachName,
            url: r2Url,
            description,
            realLifeRefs,
          },
        })
      }
    }
  }

  console.log(`[worker] Job ${ctx.jobId} completed (provider: ${result.providerUsed}, cost: $${result.cost?.toFixed(6) ?? "N/A"})`)
}

export const imageAIHandlers: Record<string, HandlerFn> = {
  "generate-image": handleGenerateImage,
  "edit-image": handleEditImage,
  "image-to-image": handleImageToImage,
  "reference-board": handleGenerateImage, // board = single-pass image gen; same processing
}
