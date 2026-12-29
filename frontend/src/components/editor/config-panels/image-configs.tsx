"use client"

import { ImageSetField } from "./image-set-field"
import { MaskedEditNote } from "./masked-edit-note"
import { VideoReferenceNote } from "./video-reference-note"
import { nodeIsMasked } from "@nodaro/shared/workflow"
import { nodeAspectRatio } from "@nodaro/shared/nodes"
import { useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { useLocalizedCatalog } from "@/hooks/use-localized-entry"
import { nodeTypeDefaultLabel } from "@/components/editor/config-panel-label"
import { useState, useRef, useEffect, Suspense, useMemo, memo } from "react"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { useOfferedModels } from "./use-offered-models"
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry"
import { optimizedImageUrl } from "@/lib/image"
import { nodeOf } from "@/lib/workflow-node"
import { RefineRegionsSection } from "./refine-regions-section"
import { X, FileText, Plus, UserPlus, Loader2, Upload, UserCircle, Package, MapPin, Paintbrush } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { TagTextarea } from "./tag-textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { CachedImage } from "@/components/ui/cached-image"
import { useT, tx } from "@/lib/i18n"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { prefetchModelCredits } from "@/ee/hooks/use-model-credits"
import { useMediaEditor, MediaEditorModal } from "@/components/editor/media-editor"
import { PromptHelperButton } from "./prompt-helper-button"
import { SnippetMenuButton } from "./snippet-menu-button"
import { useSnippetPool } from "@/hooks/queries/use-prompt-snippets-queries"
import type {
  GenerateImageData,
  ModifyImageData,
  UpscaleImageData,
  RemoveBackgroundData,
  GenerateMaskData,
  CharacterDefinition,
  CharacterNodeData,
  ManualReferenceImage,
  ImageProvider,
} from "@/types/nodes"
import { IMAGE_GEN_MODELS, MODIFY_IMAGE_MODELS, UPSCALE_IMAGE_MODELS, imageStylePresets, getAspectRatiosForModel, getSourcePhotoAspectRatios, withPhotoAuto, IMAGE_QUALITY_OPTIONS, IMAGE_BACKGROUND_OPTIONS, imageFormatFailSafe, imageSetFailSafe, outputFormatOf, imageResolutionOptionsAt, transparentResolutionFor, defaultQualityFor, firstFixedQuality, MODELS_WITH_REFERENCE_IMAGE_SUPPORT, REF_IMAGE_MAX_LIMITS, DEFAULT_REF_IMAGE_MAX, I2I_STRENGTH_SUPPORT, I2I_MASK_SUPPORT, SEED_SUPPORT, RENDERING_SPEED_SUPPORT, GUIDANCE_SCALE_SUPPORT, defaultResolutionFor, declaredDefaultResolution, withoutDeniedModels } from "./model-options"
import { ImageFormatFields, ImageBackgroundField } from "./image-format-fields"
import { ModelSelectOption } from "./model-select-option"
import { ModelSearchSelect } from "./model-search-select"
import { ModelDescriptionHint } from "./model-description-hint"
import { MultiProviderPicker } from "./multi-provider-picker"
import { intersectModelOptions } from "@/lib/multi-provider/intersect-model-options"
import { MappableField } from "./mappable-field"
import { AspectRatioSelector } from "./aspect-ratio-selector"
import { ReferenceImageList } from "./reference-image-list"
import { InjectedReferenceList } from "./injected-reference-list"
import { removeMentionToken, makeRemoveWiredSource, appendSuppressedSlug } from "./injected-reference-helpers"
import { ExtraRefsSection } from "./extra-refs-section"
import type { RefImageItem } from "./tag-textarea"
import { PromptEditor, useCatalogPacksVersion } from "@/lib/picker-ui"
import { usePromptEditorRefs } from "@/components/nodes/inline-node-prompt/use-prompt-editor-refs"
import { ReferenceSupportWarning } from "./reference-support-warning"
import { characterContextLookup, sourceCharacterNames, sourceOriginId } from "./source-character-names"
import { DEFAULT_LABEL_BY_SOURCE, type ConnectedReference, type ReferenceSource } from "@nodaro/shared/types"
import { characterMentionSlug, entityImageUrl, locationMentionSlug, expandExtraRefsToConnectedReferences, resolveEffectiveSourceType, sourceRefKey } from "@nodaro/shared/entities"
import { getMaxImagePromptChars, getMaxNegativePromptChars } from "@nodaro/shared/models"
import { NANO_BANANA_3_UPSCALE_MODEL_ID, NANO_BANANA_3_UPSCALE_RESOLUTIONS, NODARO_IMAGE_UPSCALE_MODEL_ID, nanoBanana3UpscaleResolution, resolveTopazUpscale, upscaleFactorsFor } from "@nodaro/shared/credits"
import { upscaleFactorSnapPatch } from "@/lib/upscale-factor-snap"
import { entityActiveImageUrl } from "@/lib/entity-output-url"
import { PromptLengthCounter } from "./prompt-length-counter"
import { buildImageConnectedReferences } from "./connected-references"
import { ConnectedMediaList } from "./connected-media-list"
import { PromptFieldFinalView, PromptFieldModeToggle } from "./prompt-field-final-view"
import { useFinalPromptSegments, negativeRoutingCaption } from "./use-final-prompt-segments"
import { usePromptFieldMode } from "@/hooks/use-prompt-field-mode"
import { ConnectedCinematographySources } from "./connected-cinematography-sources"
import { hasConnectedStyleNode } from "@/lib/cinematography-hints"
import type { ConfigProps } from "./types"
import type { SelectedAsset } from "../asset-selection-modal"
import { IDEOGRAM_4_6_DEV_T2I, IMAGE_MODEL_ROLE_DEFAULTS, imageResolutionFor8K, resolutionAtAspectRatio } from "@nodaro/shared/model-catalog"

const AssetSelectionModal = lazy(() => import("../asset-selection-modal").then(m => ({ default: m.AssetSelectionModal })))
const MaskPainterModal = lazy(() => import("../mask-painter-modal").then(m => ({ default: m.MaskPainterModal })))

const IMAGE_SOURCE_TYPES = new Set(["upload-image", "generate-image", "edit-image", "image-to-image", "modify-image", "upscale-image", "remove-background"])

/** Location variant buckets — kept in lockstep with backend
 *  `LOCATION_VARIANT_BUCKETS` in payload-builder.ts and the runtime path in
 *  `execute-node.ts`. Used here to expand a wired Location upstream into one
 *  `ConnectedReference` entry per (bucket, variant) pair so the
 *  `@`-autocomplete surfaces every variant for selection. */
const IMAGE_LOCATION_VARIANT_BUCKETS = [
  "timeOfDay",
  "weather",
  "seasons",
  "angles",
  "lighting",
  "atmosphereMotions",
] as const

/**
 * Expand a wired Location upstream into canonical + per-variant
 * `ConnectedReference` entries. The canonical entry holds the location's
 * main image; each variant entry holds one (bucket, name, url) triple from
 * the location node's per-bucket asset arrays. Mirrors
 * `expandLocationNodeIntoRefs` in execute-node.ts (runtime path) for
 * slice 3 of Location Studio Phase 2 #2.
 *
 * Returns null when the location has no source image (caller falls back to
 * the generic single-entry handling).
 */
function expandLocationSourceForAutocomplete(
  sourceId: string,
  nd: Record<string, unknown>,
  fallbackLabel: string,
): Array<ConnectedReference> | null {
  const locName = (nd.locationName as string) || fallbackLabel || tx("field.location")
  const locSlug = locationMentionSlug(locName)
  const sourceUrl = nd.sourceImageUrl as string | undefined
  if (!sourceUrl || !locSlug) return null
  const description = (nd.description as string | undefined) ?? undefined
  const canonicalDescription = (nd.canonicalDescription as string | null | undefined) ?? null
  const entries: ConnectedReference[] = []
  entries.push({
    id: sourceId,
    defaultName: locName,
    source: "wired-location",
    description,
    url: sourceUrl,
    locationSlug: locSlug,
    locationCanonicalDescription: canonicalDescription,
    locationVariantDisplayName: "canonical",
  })
  for (const bucket of IMAGE_LOCATION_VARIANT_BUCKETS) {
    const items = nd[bucket]
    if (!Array.isArray(items)) continue
    for (const item of items) {
      const variantName = (item as { name?: string }).name
      const variantUrl = (item as { url?: string }).url
      if (!variantName || !variantUrl) continue
      const variantSlug = locationMentionSlug(variantName)
      if (!variantSlug) continue
      entries.push({
        id: `${sourceId}_${bucket}_${variantSlug}`,
        defaultName: `${locName} / ${variantName}`,
        source: "wired-location",
        description,
        url: variantUrl,
        locationSlug: locSlug,
        locationCanonicalDescription: canonicalDescription,
        locationVariantBucket: bucket,
        locationVariantSlug: variantSlug,
        locationVariantDisplayName: variantName,
      })
    }
  }
  return entries
}

// REF_IMAGE_MAX_LIMITS / DEFAULT_REF_IMAGE_MAX live in @nodaro/shared (model-constants).

function GenerateImageConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, variableDisplayMode, nodeId }: ConfigProps<GenerateImageData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  // Style presets are catalog entries: resolved by id through the locale
  // sidecar (style.he.ts …), not by English string.
  const styleCatalog = useLocalizedCatalog("style")
  // imageStylePresets() curates at read; subscribe so a late pack registration re-renders the dropdown.
  useCatalogPacksVersion()
  // Re-render when the deployment's availability sets arrive: they land
  // after the first paint, and without a subscription this dropdown would
  // keep showing every model for the rest of the session.
  useSurfaceAvailability()
  const t = useT()
  useEffect(() => { prefetchModelCredits(IMAGE_GEN_MODELS.map((m) => m.value)) }, [])

  // Single source for the prompt editor's @-refs / variables / snippets — shared
  // with the inline canvas editor + quick-edit modal so they never drift. Supplies
  // referenceImages (was the local refImagesForAutocomplete), nodeRefs, refMap
  // (were function props), and promptSnippets (was useSnippetPool("image","prompt")).
  const { referenceImages, nodeRefs, refMap, promptSnippets } = usePromptEditorRefs(nodeId ?? "")
  const negativeSnippets = useSnippetPool("image", "negative")

  // The selected providers list is the source of truth. Legacy data with only
  // `data.provider` set falls back to `[data.provider]` so existing workflows work.
  const providersList = useMemo<readonly ImageProvider[]>(
    () => (data.providers && data.providers.length > 0
      ? data.providers
      : [data.provider || IMAGE_MODEL_ROLE_DEFAULTS.general]),
    [data.providers, data.provider],
  )
  const currentProvider = providersList[0] || IMAGE_MODEL_ROLE_DEFAULTS.general
  const isMulti = providersList.length > 1

  // Narrow option sets to what ALL selected providers support (intersection).
  // Single-provider mode falls back to that provider's full set.
  const intersected = useMemo(() => intersectModelOptions(providersList), [providersList])
  // The catalog's ratios (in multi mode, the ones every selected model shares) —
  // what a stale ratio snaps to — and the tiles: Auto (keep a wired photo's
  // shape) first, on every model.
  const listedAspectRatios = isMulti
    ? intersected.aspectRatios
    : getAspectRatiosForModel(currentProvider)
  const aspectRatioOptions = withPhotoAuto(listedAspectRatios)
  // One model: only the sizes it renders at the chosen ratio — an unset one is
  // Auto here, as the run sends it (GPT Image 2.5 draws 27:16, 16:27, 9:8 and
  // 8:9 at 1K only), so a size it cannot render snaps below when the ratio
  // changes.
  const resolutionOptions = isMulti
    ? (intersected.resolutions.length > 0 ? intersected.resolutions : undefined)
    : imageResolutionOptionsAt(currentProvider, nodeAspectRatio("generate-image", data.aspectRatio))
  const qualityOptions = isMulti
    ? (intersected.qualities.length > 0 ? intersected.qualities : undefined)
    : IMAGE_QUALITY_OPTIONS[currentProvider]
  const qualityDefault = isMulti ? firstFixedQuality(qualityOptions) : defaultQualityFor(currentProvider)
  // One model at a time: a background setting is not offered across several.
  const backgroundOptions = isMulti ? undefined : IMAGE_BACKGROUND_OPTIONS[currentProvider]
  // The file the node writes, one model at a time too. A GIF is square
  // (IMAGE_GIF_FRAME_SIZE a frame): its ratio and size do not apply, so both
  // controls hide while it is chosen (the stored values stay for another format).
  const formatProvider = isMulti ? undefined : currentProvider
  const writesFormat = formatProvider ? outputFormatOf(formatProvider, data.outputFormat) : undefined
  const writesGif = writesFormat === "gif"
  const supportsRefImage = isMulti
    ? intersected.supportsReferenceImage
    : MODELS_WITH_REFERENCE_IMAGE_SUPPORT.has(currentProvider)

  const supportsSeed = SEED_SUPPORT.has(currentProvider)
  const supportsRenderingSpeed = RENDERING_SPEED_SUPPORT.has(currentProvider)
  const maxRefImages = REF_IMAGE_MAX_LIMITS[currentProvider] ?? DEFAULT_REF_IMAGE_MAX
  // i2i levers — only shown for providers that accept them (single-provider
  // mode; in multi mode the i2i inpaint loop is not offered).
  const strengthConfig = isMulti ? undefined : I2I_STRENGTH_SUPPORT[currentProvider]
  const guidanceScaleConfig = isMulti ? undefined : GUIDANCE_SCALE_SUPPORT[currentProvider]

  // When the cohort changes (provider added/removed/swapped), reset narrowed
  // fields whose current value isn't supported by all providers, and drop ref
  // images if the cohort no longer supports them.
  useEffect(() => {
    const updates: Partial<GenerateImageData> = {}
    // "auto" is valid on every model here (see withPhotoAuto); any other stale
    // ratio snaps to the first listed ratio, as before.
    const aspectValues = aspectRatioOptions.map((o) => o.value)
    if (data.aspectRatio && !aspectValues.includes(data.aspectRatio)) {
      updates.aspectRatio = listedAspectRatios[0]?.value || "1:1"
    }
    // Resolution: if provider exposes this lever, snap to a valid option;
    // if it does NOT, clear the stale value so the backend Zod enum
    // (1K|2K|4K) doesn't reject what the provider doesn't even use.
    // Flux 2 uses ascending MP options ("0.5 MP"…"4 MP"), so we snap to
    // the provider default (2 MP Pro/Max, 1 MP Klein) instead of options[0]
    // (0.5 MP) when the current value is absent or invalid.
    const flux2Default = defaultResolutionFor(currentProvider)
    // A size the model does not list snaps to its first (Flux 2: its default).
    // One model: against its whole list; the ratio's own limit is applied below.
    const sizeOptions = isMulti ? resolutionOptions : imageResolutionOptionsAt(currentProvider, undefined)
    // "8K" on a model that does not list it lands on that model's largest
    // size, the size its run is sent and charged at (decided 2026-11-23);
    // every other stale value keeps its snap below.
    // With several models selected, 8K stays as it is: each model's run takes
    // it at that model's largest size (and says so in `adjustments`), which no
    // one size of the shared list could give them all.
    const keeps8KForEach = isMulti && typeof data.resolution === "string" && data.resolution.trim().toUpperCase() === "8K"
    const largestFor8K = isMulti ? undefined : imageResolutionFor8K(currentProvider, data.resolution)
    if (keeps8KForEach) {
      // nothing to snap
    } else if (sizeOptions && largestFor8K && sizeOptions.some((o) => o.value === largestFor8K)) {
      updates.resolution = largestFor8K
    } else if (sizeOptions) {
      if (flux2Default) {
        const valid = sizeOptions.some((o) => o.value === data.resolution)
        if (!valid && data.resolution !== flux2Default) updates.resolution = flux2Default
      } else if (data.resolution && !sizeOptions.some((o) => o.value === data.resolution)) {
        updates.resolution = sizeOptions[0]?.value
      }
    } else if (data.resolution !== undefined) {
      updates.resolution = undefined
    }
    if (qualityOptions) {
      if (data.quality && !qualityOptions.some((o) => o.value === data.quality)) {
        updates.quality = qualityDefault ?? qualityOptions[0]?.value
      }
    } else if (data.quality !== undefined) {
      updates.quality = undefined
    }
    // A size the ratio the run asks for does not render (an unset ratio is
    // Auto here) moves to the largest one it renders at or below it, the size
    // the run is sent and priced at (`resolutionsByAspectRatio`: GPT Image 2.5
    // renders 27:16, 16:27, 9:8 and 8:9 at 1K only).
    {
      const size = updates.resolution ?? data.resolution
      const fitted = resolutionAtAspectRatio(currentProvider, updates.aspectRatio ?? nodeAspectRatio("generate-image", data.aspectRatio), size)
      if (fitted !== size) updates.resolution = fitted
    }
    if (backgroundOptions) {
      if (data.background && !backgroundOptions.some((o) => o.value === data.background)) {
        updates.background = undefined
      }
    } else if (data.background !== undefined) {
      updates.background = undefined
    }
    // The file the node writes (one model at a time): a format the model does
    // not write is cleared, a GIF's / an SVG's levers move into its range, and a
    // transparent background becomes auto with a format that cannot keep it —
    // before the transparent size snap below reads the background.
    Object.assign(updates, imageFormatFailSafe(formatProvider, { ...data, ...updates }))
    // A set (one model at a time): cleared on a model that makes none, moved
    // into the range of one that does (Kling Image 4.0: 2 to 10).
    Object.assign(updates, imageSetFailSafe(formatProvider, data))
    // KIE renders a transparent background at one size only.
    const transparentAt = transparentResolutionFor(currentProvider)
    if ((updates.background ?? data.background) === "transparent" && transparentAt) {
      const size = updates.resolution ?? data.resolution
      if (size && size !== transparentAt) updates.resolution = transparentAt
    }
    if (!supportsRefImage && data.referenceImageUrl) {
      updates.referenceImageUrl = undefined
    }
    if (!supportsRefImage && data.referenceImageUrls?.length) {
      updates.referenceImageUrls = undefined
      updates.referenceImageOrder = undefined
    }
    // i2i levers: clear stale values when the new provider doesn't expose them
    // so the backend route's Zod schema doesn't reject params the provider can't
    // accept. maskUrl is NOT provider-gated in Phase 1 (the composite inpaint
    // floor works on all providers), so it is intentionally left untouched.
    if (data.strength != null && !I2I_STRENGTH_SUPPORT[currentProvider]) updates.strength = undefined
    if (data.guidanceScale != null && !GUIDANCE_SCALE_SUPPORT[currentProvider]) updates.guidanceScale = undefined
    if (Object.keys(updates).length > 0) {
      onUpdate(updates)
    }
  }, [providersList, currentProvider, data.aspectRatio, data.background, data.outputFormat]) // eslint-disable-line react-hooks/exhaustive-deps

  // Migrate legacy single referenceImageUrl to new multi-image format
  useEffect(() => {
    if (data.referenceImageUrl && !data.referenceImageUrls?.length) {
      const migrated: ManualReferenceImage = { id: crypto.randomUUID(), url: data.referenceImageUrl }
      onUpdate({ referenceImageUrls: [migrated], referenceImageUrl: undefined })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [isCustomStyle, setIsCustomStyle] = useState(
    () => !!data.style && !imageStylePresets().some((p) => p.value === data.style)
  )
  // The custom style field takes focus only when the user picks Custom, never
  // as the panel opens on a node that already has a custom style.
  const [customStylePicked, setCustomStylePicked] = useState(false)
  const styleNodeConnected = hasConnectedStyleNode(nodeId, nodes, edges ?? [])
  const [showAssetLibrary, setShowAssetLibrary] = useState(false)
  const [showDefineNewMenu, setShowDefineNewMenu] = useState(false)
  const refImageInputRef = useRef<HTMLInputElement>(null)
  const [uploadingRefImage, setUploadingRefImage] = useState(false)
  const [showMaskPainter, setShowMaskPainter] = useState(false)
  const genImgMediaEditor = useMediaEditor({
    onComplete: async (results) => {
      const currentManual = [...(data.referenceImageUrls ?? [])]
      for (const result of results) {
        const url = result.processedUrl ?? result.uploadResult.url
        const newImg: ManualReferenceImage = { id: crypto.randomUUID(), url }
        currentManual.push(newImg)
      }
      onUpdate({ referenceImageUrls: currentManual })
      setUploadingRefImage(false)
    },
    onCancel: () => setUploadingRefImage(false),
  })
  const allCharDefs = useWorkflowStore((s) => s.characterDefinitions)
  const addCharacterDefinition = useWorkflowStore((s) => s.addCharacterDefinition)
  const addNode = useWorkflowStore((s) => s.addNode)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const attachedIds = data.characterDefinitionIds ?? []
  const attachedChars = allCharDefs.filter((c) => attachedIds.includes(c.id))

  function detachCharacter(id: string) {
    onUpdate({ characterDefinitionIds: attachedIds.filter((cid) => cid !== id) })
  }

  function handleDefineNewAsset(assetType: "character" | "object" | "location") {
    const maxX = nodes.length > 0 ? Math.max(...nodes.map((n) => n.position.x)) + 300 : 200
    const avgY = nodes.length > 0 ? nodes.reduce((sum, n) => sum + n.position.y, 0) / nodes.length : 200
    const newNodeId = addNode(assetType, { x: maxX, y: avgY })
    if (newNodeId) {
      selectNode(newNodeId)
    }
    setShowDefineNewMenu(false)
  }

  function handleAssetSelected(asset: SelectedAsset) {
    const charDef: CharacterDefinition = {
      id: asset.id,
      name: asset.name,
      type: asset.thumbnailUrl ? "reference" : "description",
      category: asset.type,
      referenceImageUrl: asset.thumbnailUrl,
      description: asset.description,
    }
    const exists = allCharDefs.some((c) => c.id === asset.id)
    if (!exists) {
      addCharacterDefinition(charDef)
    }
    if (!attachedIds.includes(asset.id)) {
      onUpdate({ characterDefinitionIds: [...attachedIds, asset.id] })
    }
  }

  // Resolve wired images from upstream image-producing nodes
  const wiredImages = useMemo(() => {
    return sources
      .filter((s) => IMAGE_SOURCE_TYPES.has(s.type))
      .map((s) => {
        const nd = s.nodeData ?? {}
        const url = (nd.generatedImageUrl as string) || (nd.url as string) || ""
        return { id: s.id, url, label: s.label || nodeTypeDefaultLabel(s.type) }
      })
      .filter((w) => w.url)
  }, [sources])

  // Resolve character reference images
  const charRefImages = useMemo(() => {
    return attachedChars
      .filter((c) => c.referenceImageUrl)
      .map((c) => ({ id: `char_${c.id}`, url: c.referenceImageUrl!, label: c.name }))
  }, [attachedChars])

  // Rich connectedReferences for the inline final-view — mirrors the runtime
  // path through buildImagePrompt so the view shows the same fidelity
  // blocks the model will actually receive.
  const connectedReferences = useMemo<ConnectedReference[]>(
    () => buildImageConnectedReferences({ data, sources, nodes, attachedChars }),
    [data.referenceImageUrls, data.referenceImageOrder, data.extraRefs, sources, attachedChars, nodes],
  )

  // Per-field Edit⇄Final toggle state (persisted in node data). The assembled
  // segments are computed once and fed to whichever field is in final mode.
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    style: data.style,
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    provider: currentProvider,
    connectedReferences,
    identityMeta: data.identityMeta,
    snippets: promptSnippets,
    negativeSnippets,
  })

  // Inpaint base image. The node's own current result drives the in-place
  // inpaint loop (paint a mask on the last render, regenerate). If there's no
  // result yet, fall back to a connected upstream image (excluding the mask
  // input). An explicit `data.baseImageUrl` (persisted on a prior paint) wins.
  const currentResultUrl = data.generatedResults?.[data.activeResultIndex ?? 0]?.url ?? data.generatedImageUrl
  const upstreamImageUrl = useMemo(() => {
    const imgSource = sources.find((s) => IMAGE_SOURCE_TYPES.has(s.type) && s.targetHandle !== "mask")
    if (imgSource?.nodeData) {
      return (imgSource.nodeData.generatedImageUrl as string) || (imgSource.nodeData.url as string)
    }
    return undefined
  }, [sources])
  const sourceImageUrl = data.baseImageUrl ?? currentResultUrl ?? upstreamImageUrl

  function handleRefImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files || files.length === 0) return
    setUploadingRefImage(true)
    genImgMediaEditor.openEditor(Array.from(files))
    if (refImageInputRef.current) refImageInputRef.current.value = ""
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Provider — primary decision, determines which model-specific fields appear below */}
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="image">
        <MultiProviderPicker
          providers={providersList}
          options={withoutDeniedModels(IMAGE_GEN_MODELS, { nodeType: "generate-image" })}
          onChange={(next) => onUpdate({ providers: next, provider: next[0] })}
          renderHint={(p) => <ModelDescriptionHint modelId={p} />}
        />
        <ReferenceSupportWarning
          provider={currentProvider}
          prompt={data.prompt}
          attachedRefCount={connectedReferences.length}
        />
      </MappableField>

      <MappableField field="prompt" label={t("node.prompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="image" />
        <PromptHelperButton nodeType="generate-image" currentPrompt={data.prompt || ""} provider={currentProvider} aspectRatio={data.aspectRatio} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={t("imgcfg.describeImage")}
              referenceImages={referenceImages}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxImagePromptChars(currentProvider)} modelLabel={currentProvider} />
          </>
        )}
      </MappableField>
      <MappableField field="style" label={t("field.style")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select
          value={isCustomStyle ? "__custom__" : (data.style || "__none__")}
          onValueChange={(v) => {
            if (v === "__custom__") {
              setIsCustomStyle(true)
              setCustomStylePicked(true)
              onUpdate({ style: "" })
            } else if (v === "__none__") {
              setIsCustomStyle(false)
              onUpdate({ style: "" })
            } else {
              setIsCustomStyle(false)
              onUpdate({ style: v })
            }
          }}
          disabled={styleNodeConnected}
        >
          <SelectTrigger aria-label={t("field.style")}><SelectValue placeholder={t("imgcfg.noStyle")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">{t("imgcfg.noStyle")}</SelectItem>
            {imageStylePresets().map((p) => (
              <SelectItem key={p.value} value={p.value}>{styleCatalog.resolveLabel(p.value, p.label)}</SelectItem>
            ))}
            <SelectItem value="__custom__">{t("imgcfg.customOption")}</SelectItem>
          </SelectContent>
        </Select>
        {isCustomStyle && !styleNodeConnected && (
          <Input
            className="mt-1.5"
            value={data.style}
            onChange={(e) => onUpdate({ style: e.target.value })}
            placeholder={t("imgcfg.describeStyle")}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- only right after the user picks Custom in the style menu
            autoFocus={customStylePicked}
          />
        )}
        <p className="text-[11px] text-muted-foreground mt-0.5">
          {styleNodeConnected
            ? t("imgcfg.styleBypassed")
            : t("imgcfg.styleGuidance")}
        </p>
      </MappableField>
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt || ""} onInsert={(v) => onUpdate({ negativePrompt: v })} target="negative" media="image" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <TagTextarea
              rows={2}
              value={data.negativePrompt}
              onChange={(v) => onUpdate({ negativePrompt: v })}
              placeholder={t("imgcfg.thingsToAvoid")}
              nodeRefs={nodeRefs}
              displayMode={variableDisplayMode}
              refMap={refMap}
              snippets={negativeSnippets}
            />
            <PromptLengthCounter value={data.negativePrompt} max={getMaxNegativePromptChars(currentProvider)} modelLabel={currentProvider} noun={t("imgcfg.negativePrompt")} />
            <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.exclusionGuidance")}</p>
          </>
        )}
      </MappableField>

      <ExtraRefsSection
        extraRefs={data.extraRefs}
        onChange={(next) => onUpdate({ extraRefs: next })}
        consumerNodeId={nodeId}
        nodes={nodes}
        edges={edges ?? []}
      />

      {/* Assets section (characters, locations, objects) — descriptions work for all models */}
      <div className="pt-1">
        <Separator className="mb-3" />
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("imgcfg.assets")}</label>
        <div className="flex flex-col gap-1.5 mt-2">
          {attachedChars.map((char) => (
            <div key={char.id} className="flex items-start gap-2 p-2 rounded-md border bg-muted/30">
              {char.referenceImageUrl ? (
                <CachedImage src={char.referenceImageUrl} alt={char.name} className="w-8 h-8 rounded object-cover flex-shrink-0" thumbnail thumbnailWidth={80} />
              ) : (
                <div className="w-8 h-8 rounded bg-muted flex items-center justify-center flex-shrink-0">
                  <FileText className="w-3.5 h-3.5 text-muted-foreground" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-xs font-medium truncate">{char.name}</span>
                  <span className={`text-[11px] px-1 py-0.5 rounded ${
                    char.category === "location" ? "bg-cyan-500/10 text-cyan-500"
                    : char.category === "object" ? "bg-emerald-500/10 text-emerald-500"
                    : char.referenceImageUrl ? "bg-blue-500/10 text-blue-500"
                    : "bg-orange-500/10 text-orange-500"
                  }`}>
                    {char.category === "location" ? t("cfgext.assetTypeLocation") : char.category === "object" ? t("cfgext.assetTypeObject") : char.referenceImageUrl ? t("entity.badgeRef") : t("entity.badgeDesc")}
                  </span>
                  {char.type === "description" && !char.referenceImageUrl && (
                    <span className="text-[11px] text-orange-500" title={t("imgcfg.needsRefTitle")}>{t("imgcfg.needsRef")}</span>
                  )}
                </div>
                {char.type === "description" && char.description && (
                  <p className="text-[11px] text-muted-foreground truncate mt-0.5">{char.description}</p>
                )}
              </div>
              <button aria-label={t("common.remove")}
                type="button"
                onClick={() => detachCharacter(char.id)}
                className="p-0.5 rounded hover:bg-destructive/10 hover:text-destructive flex-shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          {attachedChars.length === 0 && (
            <p className="text-[11px] text-muted-foreground">{t("imgcfg.noAssetsAttached")}</p>
          )}
        </div>

        {/* Add buttons */}
        <div className="flex gap-1.5 mt-2">
          <button
            type="button"
            onClick={() => setShowAssetLibrary(true)}
            className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-muted transition-colors"
          >
            <Plus className="w-3 h-3" /> {t("imgcfg.addFromLibrary")}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowDefineNewMenu(!showDefineNewMenu)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-muted transition-colors"
            >
              <UserPlus className="w-3 h-3" /> {t("imgcfg.createNew")}
            </button>
            {showDefineNewMenu && (
              <div className="absolute top-full start-0 mt-1 w-36 rounded-md border bg-popover shadow-md z-30">
                <button
                  type="button"
                  className="w-full text-start px-3 py-2 text-xs hover:bg-pink-500/10 transition-colors flex items-center gap-2"
                  onClick={() => handleDefineNewAsset("character")}
                >
                  <UserCircle className="w-4 h-4 text-pink-500" />
                  <span>{t("field.character")}</span>
                </button>
                <button
                  type="button"
                  className="w-full text-start px-3 py-2 text-xs hover:bg-emerald-500/10 transition-colors flex items-center gap-2"
                  onClick={() => handleDefineNewAsset("object")}
                >
                  <Package className="w-4 h-4 text-emerald-500" />
                  <span>{t("field.object")}</span>
                </button>
                <button
                  type="button"
                  className="w-full text-start px-3 py-2 text-xs hover:bg-cyan-500/10 transition-colors flex items-center gap-2"
                  onClick={() => handleDefineNewAsset("location")}
                >
                  <MapPin className="w-4 h-4 text-cyan-500" />
                  <span>{t("field.location")}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Model-specific settings — these change based on selected provider */}
      <div className="pt-1">
        <Separator className="mb-3" />
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("imgcfg.modelSettings")}</label>
        <div className="flex flex-col gap-3 mt-2">
          {!writesGif && (
            <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <AspectRatioSelector
                options={aspectRatioOptions}
                value={nodeAspectRatio("generate-image", data.aspectRatio)}
                onValueChange={(v) => onUpdate({ aspectRatio: v })}
              />
            </MappableField>
          )}
          {resolutionOptions && !writesGif && (
            <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <Select
                value={data.resolution || resolutionOptions.find((o) => o.value === declaredDefaultResolution(currentProvider))?.value || resolutionOptions[0]?.value || "1K"}
                onValueChange={(v) => onUpdate({ resolution: v })}
              >
                <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {resolutionOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </MappableField>
          )}
          {qualityOptions && (
            <MappableField field="quality" label={t("field.quality")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <Select
                value={data.quality || qualityDefault || qualityOptions[0]?.value}
                onValueChange={(v) => onUpdate({ quality: v })}
              >
                <SelectTrigger aria-label={t("field.quality")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {qualityOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </MappableField>
          )}
          <ImageFormatFields
            provider={formatProvider}
            data={data}
            onUpdate={onUpdate}
            sources={sources}
            fieldMappings={fieldMappings}
            onMapField={onMapField}
          />
          <ImageBackgroundField
            options={backgroundOptions}
            value={data.background}
            format={writesFormat}
            onChange={(v) => onUpdate({ background: v })}
            sources={sources}
            fieldMappings={fieldMappings}
            onMapField={onMapField}
          />
          <ImageSetField
            provider={formatProvider}
            value={data.imageSetCount}
            onChange={(imageSetCount) => onUpdate({ imageSetCount })}
          />
          {supportsRefImage && (
            <>
              <input ref={refImageInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleRefImageUpload} />
              {/* Unified injected-references list — shows wired upstreams,
                  character canonicals, @-mention variants AND canonical
                  fallbacks in the EXACT API order. Drag to reorder. × removes:
                  edges (wired), mention tokens (@-mention), or adds to the
                  suppression list (canonical fallback). */}
              <InjectedReferenceList
                connectedReferences={connectedReferences}
                prompt={data.prompt || ""}
                referenceOrder={data.referenceOrder}
                suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
                onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
                onRemoveWiredSource={
                  nodeId
                    ? makeRemoveWiredSource(
                        nodeId,
                        edges ?? [],
                        useWorkflowStore.getState().deleteEdge,
                      )
                    : undefined
                }
                onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
                onSuppressCanonical={(slug) =>
                  onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
                }
                label={t("field.injectedReferences")}
              />
              {/* Legacy ReferenceImageList kept for the upload UI + per-row
                  manual ref removal. The InjectedReferenceList above shows
                  the SAME entries plus mention variants + canonical fallbacks
                  that the old list never surfaced. */}
              <ReferenceImageList
                manualImages={data.referenceImageUrls ?? []}
                imageOrder={data.referenceImageOrder ?? []}
                wiredImages={wiredImages}
                charRefImages={charRefImages}
                maxImages={maxRefImages}
                onUpdateManualImages={(imgs) => onUpdate({ referenceImageUrls: imgs })}
                onUpdateOrder={(order) => onUpdate({ referenceImageOrder: order })}
                onUpload={() => refImageInputRef.current?.click()}
                uploadingRef={uploadingRefImage}
              />
            </>
          )}
          <VideoReferenceNote models={providersList} videoCount={wiredVideoReferenceCount(nodeId, edges)} />
          {supportsRenderingSpeed && (
            <div>
              <Label className="text-xs">{t("field.renderingSpeed")}</Label>
              <Select
                value={data.renderingSpeed || "BALANCED"}
                onValueChange={(v) => onUpdate({ renderingSpeed: v })}
              >
                <SelectTrigger aria-label={t("field.renderingSpeed")} className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="TURBO">{t("imgcfg.speedTurbo")}</SelectItem>
                  <SelectItem value="BALANCED">{t("imgcfg.speedBalanced")}</SelectItem>
                  <SelectItem value="QUALITY">{t("imgcfg.speedQuality")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.speedCostHint")}</p>
            </div>
          )}
          {currentProvider === "ideogram-v3" && (
            <>
              <div>
                <Label className="text-xs">{t("field.styleType")}</Label>
                <Select
                  value={data.styleType || "AUTO"}
                  onValueChange={(v) => onUpdate({ styleType: v })}
                >
                  <SelectTrigger aria-label={t("field.styleType")} className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AUTO">{t("imgcfg.styleAuto")}</SelectItem>
                    <SelectItem value="GENERAL">{t("imgcfg.styleGeneral")}</SelectItem>
                    <SelectItem value="REALISTIC">{t("imgcfg.styleRealistic")}</SelectItem>
                    <SelectItem value="DESIGN">{t("imgcfg.styleDesign")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="expandPrompt"
                  checked={data.expandPrompt ?? false}
                  onChange={(e) => onUpdate({ expandPrompt: e.target.checked })}
                  className="rounded border-border"
                />
                <Label htmlFor="expandPrompt" className="text-xs cursor-pointer">{t("field.expandPrompt")}</Label>
                <p className="text-[11px] text-muted-foreground">{t("imgcfg.autoEnhance")}</p>
              </div>
            </>
          )}
          {/* Ideogram 4.6 Dev: the provider rewrites the prompt before drawing, on by
              default, on text to image only (its edit, which the run moves to once
              it sends an image, takes no such switch). */}
          {currentProvider === IDEOGRAM_4_6_DEV_T2I && wiredImages.length + charRefImages.length + (data.referenceImageUrls?.length ?? 0) === 0 && !data.baseImageUrl && (
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="expandPromptIdeogram46"
                checked={data.expandPrompt ?? true}
                onChange={(e) => onUpdate({ expandPrompt: e.target.checked })}
                className="rounded border-border"
              />
              <Label htmlFor="expandPromptIdeogram46" className="text-xs cursor-pointer">{t("field.expandPrompt")}</Label>
              <p className="text-[11px] text-muted-foreground">{t("imgcfg.autoEnhance")}</p>
            </div>
          )}
          {strengthConfig && (
            <div>
              <Label className="text-xs">{t("field.strength")}</Label>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="range"
                  min={strengthConfig.min}
                  max={strengthConfig.max}
                  step={strengthConfig.step}
                  value={data.strength ?? strengthConfig.default}
                  onChange={(e) => onUpdate({ strength: parseFloat(e.target.value) })}
                  className="flex-1"
                />
                <span className="text-xs text-muted-foreground w-8 text-end">
                  {(data.strength ?? strengthConfig.default).toFixed(2)}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.strengthHint")}</p>
            </div>
          )}
          {guidanceScaleConfig && (
            <div>
              <Label className="text-xs">{t("field.guidanceScale")}</Label>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="range"
                  min={guidanceScaleConfig.min}
                  max={guidanceScaleConfig.max}
                  step={guidanceScaleConfig.step}
                  value={data.guidanceScale ?? guidanceScaleConfig.default}
                  onChange={(e) => onUpdate({ guidanceScale: parseFloat(e.target.value) })}
                  className="flex-1"
                />
                <span className="text-xs text-muted-foreground w-8 text-end">
                  {(data.guidanceScale ?? guidanceScaleConfig.default).toFixed(1)}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.guidanceHint")}</p>
            </div>
          )}
          {supportsSeed && (
            <div>
              <Label className="text-xs">{t("field.seed")}</Label>
              <Input
                type="number"
                min={0}
                className="mt-1"
                value={data.seed ?? ""}
                onChange={(e) => {
                  const val = e.target.value
                  onUpdate({ seed: val === "" ? undefined : parseInt(val, 10) })
                }}
                placeholder={t("imgcfg.seedRandom")}
              />
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.seedHint")}</p>
            </div>
          )}
        </div>
      </div>

      {/* Inpainting Mask — paint over the node's current result (or a connected
          upstream image) to drive the worker's inpaint composite. Persists
          baseImageUrl alongside the mask so the worker knows which image the
          mask applies to. Not provider-gated: the composite floor works on all
          providers (Phase 1). */}
      {sourceImageUrl && (
        <div className="pt-1">
          <Separator className="mb-3" />
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("imgcfg.inpaintingMask")}</label>
          <div className="flex flex-col gap-2 mt-2">
            {data.maskUrl ? (
              <div className="flex items-center gap-2">
                <img src={optimizedImageUrl(data.maskUrl)} alt={t("imgcfg.maskAlt")} className="w-16 h-16 object-cover rounded border border-border dark:border-[#2D2D2D]" />
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => setShowMaskPainter(true)}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-muted transition-colors"
                  >
                    <Paintbrush className="w-3 h-3" /> {t("imgcfg.editMask")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdate({ maskUrl: undefined })}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-destructive/10 hover:text-destructive transition-colors"
                  >
                    <X className="w-3 h-3" /> {t("imgcfg.clearMask")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowMaskPainter(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border border-dashed hover:bg-muted transition-colors"
              >
                <Paintbrush className="w-3.5 h-3.5" />
                {t("imgcfg.paintMask")}
              </button>
            )}
            <p className="text-[11px] text-muted-foreground">{t("imgcfg.maskHint")}</p>
          </div>
          <Suspense fallback={null}>
            <MaskPainterModal
              isOpen={showMaskPainter}
              onClose={() => setShowMaskPainter(false)}
              imageUrl={sourceImageUrl}
              initialMaskUrl={data.maskUrl}
              onSave={(maskUrl) => onUpdate({ maskUrl, baseImageUrl: sourceImageUrl })}
            />
          </Suspense>
        </div>
      )}

      {/* Refine Regions — grok-2's task-chained region editing (free segment
          map → tick named regions → prompt edit). grok-2 only: the edit
          endpoint references a prior grok-2 generation's task id, so it can't
          serve other providers or arbitrary images. */}
      {currentProvider === "grok-2" && !isMulti && nodeId && (
        <RefineRegionsSection nodeId={nodeId} data={data} onUpdate={onUpdate} />
      )}

      {showAssetLibrary && (
        <Suspense fallback={null}>
          <AssetSelectionModal
            isOpen={showAssetLibrary}
            onClose={() => setShowAssetLibrary(false)}
            onSelect={handleAssetSelected}
            title={t("imgcfg.selectAsset")}
            excludeIds={attachedIds}
          />
        </Suspense>
      )}

      <MediaEditorModal editor={genImgMediaEditor} />

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

// Memoized so a ConfigPanel re-render whose props (configProps) are unchanged —
// e.g. an unrelated async load (userId), fullscreen toggle, or mobile-sheet
// drag — skips reconciling this ~840-line subtree.
export const GenerateImageConfig = memo(GenerateImageConfigImpl)

/** How many wires feed the node's Video Reference input (Generate Image, Modify Image). */
function wiredVideoReferenceCount(nodeId: string | undefined, edges: readonly { target: string; targetHandle?: string | null }[] | undefined): number {
  if (!nodeId) return 0
  return (edges ?? []).filter((e) => e.target === nodeId && e.targetHandle === "videoReference").length
}

function ModifyImageConfigImpl({ data, onUpdate, sources, fieldMappings, onMapField, nodes, edges, nodeRefs, refMap, nodeId }: ConfigProps<ModifyImageData> & { nodeId?: string }) {
  const localizeOption = useLocalizeOptionLabel()
  const offeredModifyModels = useOfferedModels(MODIFY_IMAGE_MODELS, { nodeType: "modify-image" }, data.provider || IMAGE_MODEL_ROLE_DEFAULTS.edit)
  const styleCatalog = useLocalizedCatalog("style")
  // imageStylePresets() curates at read; subscribe so a late pack registration re-renders the dropdown.
  useCatalogPacksVersion()
  const t = useT()
  const promptSnippets = useSnippetPool("image", "prompt")
  const negativeSnippets = useSnippetPool("image", "negative")
  useEffect(() => { prefetchModelCredits(MODIFY_IMAGE_MODELS.map((m) => m.value)) }, [])
  const currentProvider = data.provider || IMAGE_MODEL_ROLE_DEFAULTS.edit
  const isNanoBananaEdit = currentProvider === "nano-banana-edit"
  const supportsRefImage = !isNanoBananaEdit && MODELS_WITH_REFERENCE_IMAGE_SUPPORT.has(currentProvider)
  // The tiles: Auto (keep the photo's shape) on every model, then the model's
  // own ratios. The catalog list is still what a stale ratio snaps to below.
  const aspectRatioOptions = useMemo(() => getSourcePhotoAspectRatios(currentProvider), [currentProvider])
  const listedAspectRatios = useMemo(() => getAspectRatiosForModel(currentProvider), [currentProvider])
  // Only the sizes the model renders at the chosen ratio, an unset one being
  // Auto here as the run sends it (GPT Image 2.5: 1K only at 27:16, 16:27, 9:8
  // and 8:9).
  const resolutionOptions = useMemo(() => !isNanoBananaEdit ? imageResolutionOptionsAt(currentProvider, nodeAspectRatio("modify-image", data.aspectRatio)) : undefined, [currentProvider, isNanoBananaEdit, data.aspectRatio])
  // The model's whole size list: what a size it does not list at all snaps to.
  const allResolutionOptions = useMemo(() => !isNanoBananaEdit ? imageResolutionOptionsAt(currentProvider, undefined) : undefined, [currentProvider, isNanoBananaEdit])
  const qualityOptions = useMemo(() => !isNanoBananaEdit ? IMAGE_QUALITY_OPTIONS[currentProvider] : undefined, [currentProvider, isNanoBananaEdit])
  const backgroundOptions = useMemo(() => !isNanoBananaEdit ? IMAGE_BACKGROUND_OPTIONS[currentProvider] : undefined, [currentProvider, isNanoBananaEdit])
  // The file the edit writes; a GIF is square, so its ratio and size hide
  // while it is chosen (the stored values stay for another format).
  const writesFormat = outputFormatOf(currentProvider, data.outputFormat)
  const writesGif = writesFormat === "gif"
  const qualityDefault = defaultQualityFor(currentProvider)
  const strengthConfig = useMemo(() => !isNanoBananaEdit ? I2I_STRENGTH_SUPPORT[currentProvider] : undefined, [currentProvider, isNanoBananaEdit])
  const supportsSeed = SEED_SUPPORT.has(currentProvider)
  const supportsRenderingSpeed = !isNanoBananaEdit && RENDERING_SPEED_SUPPORT.has(currentProvider)
  const guidanceScaleConfig = useMemo(() => !isNanoBananaEdit ? GUIDANCE_SCALE_SUPPORT[currentProvider] : undefined, [currentProvider, isNanoBananaEdit])
  const supportsMask = !isNanoBananaEdit && I2I_MASK_SUPPORT.has(currentProvider)

  useEffect(() => {
    // "auto" is valid on every model here (see getSourcePhotoAspectRatios);
    // any other stale ratio snaps to the model's first listed ratio, as before.
    const validValues = aspectRatioOptions.map((o) => o.value)
    const updates: Partial<ModifyImageData> = {}
    if (data.aspectRatio && !validValues.includes(data.aspectRatio)) {
      updates.aspectRatio = listedAspectRatios[0]?.value || "1:1"
    }
    // Resolution / quality fail-safe: snap invalid values to a valid option
    // when the provider exposes the lever, otherwise clear the stale value
    // so the backend route's Zod enum doesn't reject it.
    // Flux 2 uses ascending MP options ("0.5 MP"…"4 MP"), so we snap to
    // the provider default (2 MP Pro/Max, 1 MP Klein) instead of options[0]
    // (0.5 MP) when the current value is absent or invalid.
    const flux2Default = defaultResolutionFor(currentProvider)
    // "8K" on a model that does not list it: its largest size, as its run (decided 2026-11-23).
    const largestFor8K = imageResolutionFor8K(currentProvider, data.resolution)
    if (allResolutionOptions && largestFor8K && allResolutionOptions.some((o) => o.value === largestFor8K)) {
      updates.resolution = largestFor8K
    } else if (allResolutionOptions) {
      if (flux2Default) {
        const valid = allResolutionOptions.some((o) => o.value === data.resolution)
        if (!valid && data.resolution !== flux2Default) updates.resolution = flux2Default
      } else if (data.resolution && !allResolutionOptions.some((o) => o.value === data.resolution)) {
        updates.resolution = allResolutionOptions[0]?.value
      }
    } else if (data.resolution !== undefined) {
      updates.resolution = undefined
    }
    if (qualityOptions) {
      if (data.quality && !qualityOptions.some((o) => o.value === data.quality)) {
        updates.quality = qualityDefault ?? qualityOptions[0]?.value
      }
    } else if (data.quality !== undefined) {
      updates.quality = undefined
    }
    // A size the ratio the run asks for does not render (an unset ratio is
    // Auto here) moves to the largest one it renders at or below it, the size
    // the run is sent and priced at (`resolutionsByAspectRatio`).
    if (allResolutionOptions) {
      const size = updates.resolution ?? data.resolution
      const fitted = resolutionAtAspectRatio(currentProvider, updates.aspectRatio ?? nodeAspectRatio("modify-image", data.aspectRatio), size)
      if (fitted !== size) updates.resolution = fitted
    }
    if (backgroundOptions) {
      if (data.background && !backgroundOptions.some((o) => o.value === data.background)) {
        updates.background = undefined
      }
    } else if (data.background !== undefined) {
      updates.background = undefined
    }
    // The file the edit writes: a format the model does not write is cleared,
    // a GIF's / an SVG's levers move into its range, and a transparent
    // background becomes auto with a format that cannot keep it — before the
    // transparent size snap below reads the background.
    Object.assign(updates, imageFormatFailSafe(currentProvider, { ...data, ...updates }))
    // KIE renders a transparent background at one size only.
    const transparentAt = transparentResolutionFor(currentProvider)
    if ((updates.background ?? data.background) === "transparent" && transparentAt) {
      const size = updates.resolution ?? data.resolution
      if (size && size !== transparentAt) updates.resolution = transparentAt
    }
    if (!supportsRefImage && data.referenceImageUrl) {
      updates.referenceImageUrl = undefined
    }
    if (!supportsMask && data.maskUrl) {
      updates.maskUrl = undefined
    }
    if (Object.keys(updates).length > 0) {
      onUpdate(updates)
    }
  }, [currentProvider, data.aspectRatio, data.background, data.outputFormat]) // eslint-disable-line react-hooks/exhaustive-deps

  const [isCustomStyle, setIsCustomStyle] = useState(
    () => !!data.style && !imageStylePresets().some((p) => p.value === data.style)
  )
  // The custom style field takes focus only when the user picks Custom, never
  // as the panel opens on a node that already has a custom style.
  const [customStylePicked, setCustomStylePicked] = useState(false)
  const styleNodeConnected = hasConnectedStyleNode(nodeId, nodes, edges ?? [])
  const [showAssetLibrary, setShowAssetLibrary] = useState(false)
  const [showDefineNewMenu, setShowDefineNewMenu] = useState(false)
  const refImageInputRef = useRef<HTMLInputElement>(null)
  const [uploadingRefImage, setUploadingRefImage] = useState(false)
  const modifyMediaEditor = useMediaEditor({
    onComplete: async (results) => {
      const result = results[0]
      if (!result) return
      const url = result.processedUrl ?? result.uploadResult.url
      onUpdate({ referenceImageUrl: url })
      setUploadingRefImage(false)
    },
    onCancel: () => setUploadingRefImage(false),
  })
  const [showMaskPainter, setShowMaskPainter] = useState(false)
  const allCharDefs = useWorkflowStore((s) => s.characterDefinitions)
  const addCharacterDefinition = useWorkflowStore((s) => s.addCharacterDefinition)
  const addNode = useWorkflowStore((s) => s.addNode)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const attachedIds = data.characterDefinitionIds ?? []
  const attachedChars = allCharDefs.filter((c) => attachedIds.includes(c.id))

  const sourceImageUrl = useMemo(() => {
    const imgSource = sources.find((s) => IMAGE_SOURCE_TYPES.has(s.type) && s.targetHandle !== "mask")
    if (imgSource?.nodeData) {
      return (imgSource.nodeData.generatedImageUrl as string) || (imgSource.nodeData.url as string)
    }
    return undefined
  }, [sources])

  // Connected reference list for the inline final-view + the `@` typeahead in
  // PromptEditor. Mirrors the runtime path through buildImagePrompt so the
  // view shows the same fidelity blocks the model will receive.
  const connectedReferences = useMemo<ConnectedReference[]>(() => {
    const wiredSourceTypeMap: Record<string, ReferenceSource> = {
      "upload-image": "wired-image",
      "generate-image": "wired-image",
      "edit-image": "wired-image",
      "image-to-image": "wired-image",
      "modify-image": "wired-image",
      "upscale-image": "wired-image",
      "remove-background": "wired-image",
      "extract-frame": "wired-image",
      "character": "wired-character",
      "face": "wired-face",
      "object": "wired-object",
      "creature": "wired-creature",
      "location": "wired-location",
      "scene": "wired-image",
    }
    const charCategorySource: Record<string, ReferenceSource> = {
      face: "wired-face",
      object: "wired-object",
      location: "wired-location",
    }

    const map = new Map<string, ConnectedReference>()

    // Manual ref image (single-slot in modify-image, unlike generate-image's array)
    if (data.referenceImageUrl) {
      const id = "manual-ref"
      map.set(id, {
        id,
        defaultName: t("field.referenceImage"),
        source: "manual",
        url: data.referenceImageUrl,
      })
    }

    // Wired upstream nodes. For `character` upstreams, expand into canonical +
    // per-variant entries (expressions / poses / motions / angles / etc.) so the
    // `@kira` / `@kira-smile` typeahead in the prompt editor sees them. Mirrors
    // `execute-node.ts` (runtime path), naming each character as the run does.
    const characterNames = sourceCharacterNames(sources)
    for (const s of sources) {
      const effectiveType = resolveEffectiveSourceType(s.type, s.sourceHandle)
      if (!(effectiveType in wiredSourceTypeMap)) continue
      const nd = s.nodeData ?? {}
      if (effectiveType === "character") {
        const charData = nd as unknown as CharacterNodeData
        const named = characterNames.get(sourceOriginId(s))
        const charName = named?.name ?? ""
        const slug = named?.slug ?? ""
        if (slug) {
          // Propagate the character node's default usage mode into every
          // derived entry — keeps the modify-image final-view in sync
          // with the runtime path through `buildImagePrompt`.
          const defaultUsageMode = charData.defaultUsageMode
          const canonicalUrl =
            // The portrait the run sends: the node's output (entityImageUrl).
            entityImageUrl(nd) ||
            (nd.generatedImageUrl as string) ||
            (nd.url as string) ||
            ""
          if (canonicalUrl) {
            map.set(s.id, {
              id: s.id,
              defaultName: charName,
              source: "wired-character",
              description: charData.description,
              url: canonicalUrl,
              characterSlug: slug,
              variantSlug: undefined,
              characterCanonicalDescription: charData.canonicalDescription ?? null,
              variantDescription: null,
              variantDisplayName: "canonical",
              defaultUsageMode,
            })
          }
          const assetArrays: Record<string, ReadonlyArray<{ readonly name: string; readonly url: string; readonly description?: string }>> = {
            expressions: charData.expressions ?? [],
            poses: charData.poses ?? [],
            motions: charData.motions ?? [],
            angles: charData.angles ?? [],
            bodyAngles: charData.bodyAngles ?? [],
            lightingVariations: charData.lightingVariations ?? [],
          }
          for (const [arrayName, items] of Object.entries(assetArrays)) {
            for (const item of items) {
              if (!item.url) continue
              const variantSlug = characterMentionSlug(item.name)
              if (!variantSlug) continue
              const variantId = `${s.id}_${arrayName}_${variantSlug}`
              map.set(variantId, {
                id: variantId,
                defaultName: `${charName} / ${item.name}`,
                source: "wired-character",
                description: item.description ?? charData.description,
                url: item.url,
                characterSlug: slug,
                variantSlug,
                characterCanonicalDescription: charData.canonicalDescription ?? null,
                variantDescription: item.description ?? null,
                variantDisplayName: item.name,
                defaultUsageMode,
              })
            }
          }
          continue
        }
        // Unnamed character — fall through to generic upstream handling.
      }
      // Location upstream — same expansion as in GenerateImageConfig.
      if (effectiveType === "location") {
        const expanded = expandLocationSourceForAutocomplete(s.id, nd as Record<string, unknown>, s.label)
        if (expanded) {
          for (const e of expanded) map.set(e.id, e)
          continue
        }
      }
      const url = entityActiveImageUrl(nd) || (nd.generatedImageUrl as string) || (nd.url as string) || (nd.referenceImageUrl as string) || ""
      if (!url) continue
      // Handle-scoped key so an entity node wired via both its identity handle
      // and its `image` handle produces two refs, not one clobbering the other.
      const refKey = sourceRefKey(s.id, s.sourceHandle, s.type)
      map.set(refKey, {
        id: refKey,
        defaultName: s.label || s.type,
        source: wiredSourceTypeMap[effectiveType],
        description: nd.description as string | undefined,
        url,
      })
    }

    // Attached character definitions. When the definition backs a canvas
    // Character node (matched by characterDbId), expand into canonical +
    // per-variant entries.
    for (const c of attachedChars) {
      if (c.type !== "reference" || !c.referenceImageUrl) continue
      const source = charCategorySource[c.category ?? ""] ?? "wired-character"
      const slug = source === "wired-character" ? characterMentionSlug(c.name) : ""
      const matchingCharNode = source === "wired-character" && slug
        ? nodeOf(nodes.find((n) => n.type === "character" && n.data.characterDbId === c.id), "character")
        : undefined
      if (matchingCharNode && slug) {
        const charData = matchingCharNode.data
        const defaultUsageMode = charData.defaultUsageMode
        const canonicalUrl = charData.defaultAssetUrl || c.referenceImageUrl || charData.sourceImageUrl
        if (canonicalUrl) {
          map.set(`char_${c.id}`, {
            id: `char_${c.id}`,
            defaultName: c.name,
            source,
            description: c.description ?? charData.description,
            url: canonicalUrl,
            characterSlug: slug,
            variantSlug: undefined,
            characterCanonicalDescription: charData.canonicalDescription ?? null,
            variantDescription: null,
            variantDisplayName: "canonical",
            defaultUsageMode,
          })
        }
        const assetArrays: Record<string, ReadonlyArray<{ readonly name: string; readonly url: string; readonly description?: string }>> = {
          expressions: charData.expressions ?? [],
          poses: charData.poses ?? [],
          motions: charData.motions ?? [],
          angles: charData.angles ?? [],
          bodyAngles: charData.bodyAngles ?? [],
          lightingVariations: charData.lightingVariations ?? [],
        }
        for (const [arrayName, items] of Object.entries(assetArrays)) {
          for (const item of items) {
            if (!item.url) continue
            const variantSlug = characterMentionSlug(item.name)
            if (!variantSlug) continue
            const variantId = `char_${c.id}_${arrayName}_${variantSlug}`
            map.set(variantId, {
              id: variantId,
              defaultName: `${c.name} / ${item.name}`,
              source,
              description: item.description ?? c.description ?? charData.description,
              url: item.url,
              characterSlug: slug,
              variantSlug,
              characterCanonicalDescription: charData.canonicalDescription ?? null,
              variantDescription: item.description ?? null,
              variantDisplayName: item.name,
              defaultUsageMode,
            })
          }
        }
        continue
      }
      // No matching canvas node — emit single canonical entry. For character
      // sources, still populate characterSlug so `@<name>` resolves.
      map.set(`char_${c.id}`, {
        id: `char_${c.id}`,
        defaultName: c.name,
        source,
        description: c.description,
        url: c.referenceImageUrl,
        ...(slug
          ? { characterSlug: slug, variantSlug: undefined, variantDisplayName: "canonical" }
          : {}),
      })
    }

    const base = Array.from(map.values())
    // User-attached extras — appended after regular refs so they get the
    // last positional slots, matching the runtime `execute-node.ts` order.
    const lookup = characterContextLookup(characterNames, nodes)
    const ctxLookup = (slug: string) => {
      const c = lookup(slug)
      return c && { defaultUsageMode: c.defaultUsageMode, canonicalDescription: c.canonicalDescription, displayName: c.displayName }
    }
    const extras = expandExtraRefsToConnectedReferences(data.extraRefs, ctxLookup)
    return [...base, ...extras]
  }, [data.referenceImageUrl, data.extraRefs, sources, attachedChars, nodes])

  // Ordered ref-image list for the `@` autocomplete in PromptEditor.
  const refImagesForAutocomplete = useMemo<RefImageItem[]>(() => {
    return connectedReferences.map((ref, i) => ({
      url: ref.url,
      label: ref.defaultName,
      // Map `wired-location` → "location" so the autocomplete renders cyan
      // location pills (slice 3 of Location Studio Phase 2 #2).
      source:
        ref.source === "manual" ? "uploaded"
        : ref.source === "wired-image" ? "wired"
        : ref.source === "wired-location" ? "location"
        : "character",
      index: i + 1,
      defaultLabel: DEFAULT_LABEL_BY_SOURCE[ref.source],
      // Extras render through their own body line, so they can never carry a
      // named-image `@<name-slug>:N` mention (shared `imageMentionSlugForRef`
      // excludes them). Carried so the editor offers the same set the
      // resolver will bind.
      isExtraRef: ref.isExtraRef,
      characterSlug: ref.characterSlug,
      variantSlug: ref.variantSlug,
      variantDisplayName: ref.variantDisplayName,
      bucket: ref.bucket,
      locationSlug: ref.locationSlug,
      locationVariantBucket: ref.locationVariantBucket,
      locationVariantSlug: ref.locationVariantSlug,
      locationVariantDisplayName: ref.locationVariantDisplayName,
      defaultUsageMode: ref.defaultUsageMode,
      loraTrainingStatus: ref.loraTrainingStatus,
    }))
  }, [connectedReferences])

  // Per-field Edit⇄Final toggle state (persisted in node data); segments built
  // once and fed to whichever field is in final mode.
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const negativeFieldMode = usePromptFieldMode(nodeId ?? "", "negativePrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    style: data.style,
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    provider: data.provider,
    connectedReferences,
    characterDefs: attachedChars,
    snippets: promptSnippets,
    negativeSnippets,
  })

  function detachCharacter(id: string) {
    onUpdate({ characterDefinitionIds: attachedIds.filter((cid) => cid !== id) })
  }

  function handleDefineNewAsset(assetType: "character" | "object" | "location") {
    const maxX = nodes.length > 0 ? Math.max(...nodes.map((n) => n.position.x)) + 300 : 200
    const avgY = nodes.length > 0 ? nodes.reduce((sum, n) => sum + n.position.y, 0) / nodes.length : 200
    const newNodeId = addNode(assetType, { x: maxX, y: avgY })
    if (newNodeId) {
      selectNode(newNodeId)
    }
    setShowDefineNewMenu(false)
  }

  function handleAssetSelected(asset: SelectedAsset) {
    const charDef: CharacterDefinition = {
      id: asset.id,
      name: asset.name,
      type: asset.thumbnailUrl ? "reference" : "description",
      category: asset.type,
      referenceImageUrl: asset.thumbnailUrl,
      description: asset.description,
    }
    const exists = allCharDefs.some((c) => c.id === asset.id)
    if (!exists) {
      addCharacterDefinition(charDef)
    }
    if (!attachedIds.includes(asset.id)) {
      onUpdate({ characterDefinitionIds: [...attachedIds, asset.id] })
    }
  }

  function handleRefImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingRefImage(true)
    modifyMediaEditor.openEditor([file])
    if (refImageInputRef.current) refImageInputRef.current.value = ""
  }

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="image">
        <ModelSearchSelect
          value={data.provider || IMAGE_MODEL_ROLE_DEFAULTS.edit}
          onChange={(v) => onUpdate({ provider: v as ModifyImageData["provider"] })}
          options={offeredModifyModels.map((m) => ({
            value: m.value,
            label: m.label,
            desc: "desc" in m ? (m as { desc?: string }).desc : (m as { description?: string }).description ?? "",
          }))}
          ariaLabel={t("cfgshared.provider")}
        />
      </MappableField>
      <MappableField field="prompt" label={isNanoBananaEdit ? t("imgcfg.editInstructions") : t("imgcfg.transformationPrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
        <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="image" />
        <PromptHelperButton nodeType="image-to-image" currentPrompt={data.prompt || ""} provider={data.provider} aspectRatio={data.aspectRatio} onAccept={(prompt, modelChange) => onUpdate({ prompt, ...(modelChange && { [modelChange.field]: modelChange.value }) })} />
      </span>}>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.promptPreviewEmpty")}
            minHeightRem={3 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={3}
              value={data.prompt}
              onChange={(v) => onUpdate({ prompt: v })}
              placeholder={isNanoBananaEdit ? t("imgcfg.describeEdit") : t("imgcfg.describeTransform")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={promptSnippets}
            />
            <PromptLengthCounter value={data.prompt} max={getMaxImagePromptChars(currentProvider)} modelLabel={currentProvider} />
          </>
        )}
      </MappableField>
      <MappableField field="style" label={t("field.style")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <Select
          value={isCustomStyle ? "__custom__" : (data.style || "__none__")}
          onValueChange={(v) => {
            if (v === "__custom__") {
              setIsCustomStyle(true)
              setCustomStylePicked(true)
              onUpdate({ style: "" })
            } else if (v === "__none__") {
              setIsCustomStyle(false)
              onUpdate({ style: "" })
            } else {
              setIsCustomStyle(false)
              onUpdate({ style: v })
            }
          }}
          disabled={styleNodeConnected}
        >
          <SelectTrigger aria-label={t("field.style")}><SelectValue placeholder={t("imgcfg.noStyle")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">{t("imgcfg.noStyle")}</SelectItem>
            {imageStylePresets().map((p) => (
              <SelectItem key={p.value} value={p.value}>{styleCatalog.resolveLabel(p.value, p.label)}</SelectItem>
            ))}
            <SelectItem value="__custom__">{t("imgcfg.customOption")}</SelectItem>
          </SelectContent>
        </Select>
        {isCustomStyle && !styleNodeConnected && (
          <Input
            className="mt-1.5"
            value={data.style ?? ""}
            onChange={(e) => onUpdate({ style: e.target.value })}
            placeholder={t("imgcfg.describeStyle")}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- only right after the user picks Custom in the style menu
            autoFocus={customStylePicked}
          />
        )}
        <p className="text-[11px] text-muted-foreground mt-0.5">
          {styleNodeConnected
            ? t("imgcfg.styleBypassed")
            : t("imgcfg.styleGuidance")}
        </p>
      </MappableField>
      <MappableField field="negativePrompt" label={t("field.negativePrompt")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} labelAction={<span className="inline-flex items-center gap-0.5">
        <PromptFieldModeToggle mode={negativeFieldMode.mode} onToggle={negativeFieldMode.toggle} />
        <SnippetMenuButton pool={negativeSnippets} value={data.negativePrompt || ""} onInsert={(v) => onUpdate({ negativePrompt: v })} target="negative" media="image" />
      </span>}>
        {negativeFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.negativeSegments}
            plainText={finalPrompt.negativeText}
            placeholder={t("imgcfg.negPreviewEmpty")}
            routingCaption={negativeRoutingCaption(finalPrompt.negativeRouting)}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <>
            <PromptEditor
              rows={2}
              value={data.negativePrompt ?? ""}
              onChange={(v) => onUpdate({ negativePrompt: v })}
              placeholder={t("imgcfg.thingsToAvoid")}
              referenceImages={refImagesForAutocomplete}
              nodeRefs={nodeRefs}
              refMap={refMap}
              snippets={negativeSnippets}
            />
            <PromptLengthCounter value={data.negativePrompt ?? ""} max={getMaxNegativePromptChars(currentProvider)} modelLabel={currentProvider} noun={t("imgcfg.negativePrompt")} />
            <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.exclusionGuidance")}</p>
          </>
        )}
      </MappableField>

      <ExtraRefsSection
        extraRefs={data.extraRefs}
        onChange={(next) => onUpdate({ extraRefs: next })}
        consumerNodeId={nodeId}
        nodes={nodes}
        edges={edges ?? []}
      />

      {/* Unified injected-references list — includes wired upstreams, character
          canonicals, @-mention variants AND canonical fallbacks. Drag-reorder
          writes to data.referenceOrder which the orchestrator + execute-node
          honor via the shared buildImagePrompt parameter. */}
      <InjectedReferenceList
        connectedReferences={connectedReferences}
        prompt={data.prompt || ""}
        referenceOrder={data.referenceOrder}
        suppressedCanonicalCharacterIds={data.suppressedCanonicalCharacterIds}
        onUpdateReferenceOrder={(order) => onUpdate({ referenceOrder: order })}
        onRemoveWiredSource={
          nodeId
            ? makeRemoveWiredSource(
                nodeId,
                edges ?? [],
                useWorkflowStore.getState().deleteEdge,
              )
            : undefined
        }
        onRemoveMention={(token) => onUpdate({ prompt: removeMentionToken(data.prompt || "", token) })}
        onSuppressCanonical={(slug) =>
          onUpdate({ suppressedCanonicalCharacterIds: appendSuppressedSlug(data.suppressedCanonicalCharacterIds, slug) })
        }
        label={t("field.injectedReferences")}
        primaryLabel={isNanoBananaEdit ? t("imgcfg.imageToEdit") : t("imgcfg.mainImage")}
      />
      <VideoReferenceNote
        models={[currentProvider]}
        videoCount={wiredVideoReferenceCount(nodeId, edges)}
        masked={nodeIsMasked(nodeId ?? "", data as Record<string, unknown>, edges ?? [])}
      />

      {/* Connected upstream images with ordering — kept alongside the unified
          injected list because `connectedMediaOrder` is what the modify-image
          route uses today to assign the "main image" slot. Both can be reordered
          independently; the InjectedReferenceList above shows the unified API
          order including @-mention variants the ConnectedMediaList never saw. */}
      {sources.filter((s) => IMAGE_SOURCE_TYPES.has(s.type)).length > 0 && (
        <ConnectedMediaList
          sources={sources}
          mediaOrder={data.connectedMediaOrder ?? []}
          onUpdateOrder={(order) => onUpdate({ connectedMediaOrder: order })}
          acceptedTypes={IMAGE_SOURCE_TYPES}
          mediaType="image"
          primaryLabel={isNanoBananaEdit ? t("imgcfg.imageToEdit") : t("imgcfg.mainImage")}
        />
      )}

      {/* Assets section (characters, locations, objects) */}
      <div className="pt-1">
        <Separator className="mb-3" />
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("imgcfg.assets")}</label>
        <div className="flex flex-col gap-1.5 mt-2">
          {attachedChars.map((char) => (
            <div key={char.id} className="flex items-start gap-2 p-2 rounded-md border bg-muted/30">
              {char.referenceImageUrl ? (
                <CachedImage src={char.referenceImageUrl} alt={char.name} className="w-8 h-8 rounded object-cover flex-shrink-0" thumbnail thumbnailWidth={80} />
              ) : (
                <div className="w-8 h-8 rounded bg-muted flex items-center justify-center flex-shrink-0">
                  <FileText className="w-3.5 h-3.5 text-muted-foreground" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-xs font-medium truncate">{char.name}</span>
                  <span className={`text-[11px] px-1 py-0.5 rounded ${
                    char.category === "location" ? "bg-cyan-500/10 text-cyan-500"
                    : char.category === "object" ? "bg-emerald-500/10 text-emerald-500"
                    : char.referenceImageUrl ? "bg-blue-500/10 text-blue-500"
                    : "bg-orange-500/10 text-orange-500"
                  }`}>
                    {char.category === "location" ? t("cfgext.assetTypeLocation") : char.category === "object" ? t("cfgext.assetTypeObject") : char.referenceImageUrl ? t("entity.badgeRef") : t("entity.badgeDesc")}
                  </span>
                </div>
                {char.type === "description" && char.description && (
                  <p className="text-[11px] text-muted-foreground truncate mt-0.5">{char.description}</p>
                )}
              </div>
              <button aria-label={t("common.remove")}
                type="button"
                onClick={() => detachCharacter(char.id)}
                className="p-0.5 rounded hover:bg-destructive/10 hover:text-destructive flex-shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          {attachedChars.length === 0 && (
            <p className="text-[11px] text-muted-foreground">{t("imgcfg.noAssetsAttached")}</p>
          )}
        </div>
        <div className="flex gap-1.5 mt-2">
          <button
            type="button"
            onClick={() => setShowAssetLibrary(true)}
            className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-muted transition-colors"
          >
            <Plus className="w-3 h-3" /> {t("imgcfg.addFromLibrary")}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowDefineNewMenu(!showDefineNewMenu)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-muted transition-colors"
            >
              <UserPlus className="w-3 h-3" /> {t("imgcfg.createNew")}
            </button>
            {showDefineNewMenu && (
              <div className="absolute top-full start-0 mt-1 w-36 rounded-md border bg-popover shadow-md z-30">
                <button
                  type="button"
                  className="w-full text-start px-3 py-2 text-xs hover:bg-pink-500/10 transition-colors flex items-center gap-2"
                  onClick={() => handleDefineNewAsset("character")}
                >
                  <UserCircle className="w-4 h-4 text-pink-500" />
                  <span>{t("field.character")}</span>
                </button>
                <button
                  type="button"
                  className="w-full text-start px-3 py-2 text-xs hover:bg-emerald-500/10 transition-colors flex items-center gap-2"
                  onClick={() => handleDefineNewAsset("object")}
                >
                  <Package className="w-4 h-4 text-emerald-500" />
                  <span>{t("field.object")}</span>
                </button>
                <button
                  type="button"
                  className="w-full text-start px-3 py-2 text-xs hover:bg-cyan-500/10 transition-colors flex items-center gap-2"
                  onClick={() => handleDefineNewAsset("location")}
                >
                  <MapPin className="w-4 h-4 text-cyan-500" />
                  <span>{t("field.location")}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mask Painter (ideogram-edit etc.) */}
      {supportsMask && (
        <div className="pt-1">
          <Separator className="mb-3" />
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("imgcfg.inpaintingMask")}</label>
          <div className="flex flex-col gap-2 mt-2">
            {data.maskUrl ? (
              <div className="flex items-center gap-2">
                <img src={optimizedImageUrl(data.maskUrl)} alt={t("imgcfg.maskAlt")} className="w-16 h-16 object-cover rounded border border-border dark:border-[#2D2D2D]" />
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => sourceImageUrl && setShowMaskPainter(true)}
                    disabled={!sourceImageUrl}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-muted transition-colors disabled:opacity-50"
                  >
                    <Paintbrush className="w-3 h-3" /> {t("imgcfg.editMask")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdate({ maskUrl: undefined })}
                    className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border hover:bg-destructive/10 hover:text-destructive transition-colors"
                  >
                    <X className="w-3 h-3" /> {t("imgcfg.clearMask")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => sourceImageUrl && setShowMaskPainter(true)}
                disabled={!sourceImageUrl}
                className="flex items-center gap-1.5 px-3 py-2 text-xs rounded-md border border-dashed hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Paintbrush className="w-3.5 h-3.5" />
                {sourceImageUrl ? t("imgcfg.paintMask") : t("imgcfg.connectImageFirst")}
              </button>
            )}
            <p className="text-[11px] text-muted-foreground">{t("imgcfg.maskHint")}</p>
            <MaskedEditNote provider={currentProvider} masked={nodeIsMasked(nodeId ?? "", data as Record<string, unknown>, edges)} />
          </div>
          {sourceImageUrl && (
            <Suspense fallback={null}>
              <MaskPainterModal
                isOpen={showMaskPainter}
                onClose={() => setShowMaskPainter(false)}
                imageUrl={sourceImageUrl}
                initialMaskUrl={data.maskUrl}
                onSave={(maskUrl) => onUpdate({ maskUrl })}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* Model-specific settings — hidden for nano-banana-edit except aspect ratio and seed */}
      <div className="pt-1">
        <Separator className="mb-3" />
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("imgcfg.modelSettings")}</label>
        <div className="flex flex-col gap-3 mt-2">
          {!writesGif && (
            <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <AspectRatioSelector
                options={aspectRatioOptions}
                value={nodeAspectRatio("modify-image", data.aspectRatio)}
                onValueChange={(v) => onUpdate({ aspectRatio: v })}
              />
            </MappableField>
          )}
          {resolutionOptions && !writesGif && (
            <MappableField field="resolution" label={t("field.resolution")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <Select
                value={data.resolution || resolutionOptions.find((o) => o.value === declaredDefaultResolution(currentProvider))?.value || resolutionOptions[0]?.value || "1K"}
                onValueChange={(v) => onUpdate({ resolution: v })}
              >
                <SelectTrigger aria-label={t("field.resolution")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {resolutionOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </MappableField>
          )}
          {qualityOptions && (
            <MappableField field="quality" label={t("field.quality")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
              <Select
                value={data.quality || qualityDefault || qualityOptions[0]?.value}
                onValueChange={(v) => onUpdate({ quality: v })}
              >
                <SelectTrigger aria-label={t("field.quality")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {qualityOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{localizeOption(o.label)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </MappableField>
          )}
          {!isNanoBananaEdit && (
            <ImageFormatFields
              provider={currentProvider}
              data={data}
              onUpdate={onUpdate}
              sources={sources}
              fieldMappings={fieldMappings}
              onMapField={onMapField}
            />
          )}
          <ImageBackgroundField
            options={backgroundOptions}
            value={data.background}
            format={writesFormat}
            onChange={(v) => onUpdate({ background: v })}
            sources={sources}
            fieldMappings={fieldMappings}
            onMapField={onMapField}
          />
          {strengthConfig && (
            <div>
              <Label className="text-xs">{t("field.strength")}</Label>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="range"
                  min={strengthConfig.min}
                  max={strengthConfig.max}
                  step={strengthConfig.step}
                  value={data.strength ?? strengthConfig.default}
                  onChange={(e) => onUpdate({ strength: parseFloat(e.target.value) })}
                  className="flex-1"
                />
                <span className="text-xs text-muted-foreground w-8 text-end">
                  {(data.strength ?? strengthConfig.default).toFixed(2)}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.strengthHint")}</p>
            </div>
          )}
          {guidanceScaleConfig && (
            <div>
              <Label className="text-xs">{t("field.guidanceScale")}</Label>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="range"
                  min={guidanceScaleConfig.min}
                  max={guidanceScaleConfig.max}
                  step={guidanceScaleConfig.step}
                  value={data.guidanceScale ?? guidanceScaleConfig.default}
                  onChange={(e) => onUpdate({ guidanceScale: parseFloat(e.target.value) })}
                  className="flex-1"
                />
                <span className="text-xs text-muted-foreground w-8 text-end">
                  {(data.guidanceScale ?? guidanceScaleConfig.default).toFixed(1)}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.guidanceHint")}</p>
            </div>
          )}
          {supportsRenderingSpeed && (
            <div>
              <Label className="text-xs">{t("field.renderingSpeed")}</Label>
              <Select
                value={data.renderingSpeed || "BALANCED"}
                onValueChange={(v) => onUpdate({ renderingSpeed: v })}
              >
                <SelectTrigger aria-label={t("field.renderingSpeed")} className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="TURBO">{t("imgcfg.speedTurbo")}</SelectItem>
                  <SelectItem value="BALANCED">{t("imgcfg.speedBalanced")}</SelectItem>
                  <SelectItem value="QUALITY">{t("imgcfg.speedQuality")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.speedCostHint")}</p>
            </div>
          )}
          {supportsSeed && (
            <div>
              <Label className="text-xs">{t("field.seed")}</Label>
              <Input
                type="number"
                min={0}
                className="mt-1"
                value={data.seed ?? ""}
                onChange={(e) => {
                  const val = e.target.value
                  onUpdate({ seed: val === "" ? undefined : parseInt(val, 10) })
                }}
                placeholder={t("imgcfg.seedRandom")}
              />
              <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.seedHint")}</p>
            </div>
          )}
          {!isNanoBananaEdit && supportsRefImage && (
            <div>
              <Label className="text-xs">{t("field.referenceImage")}</Label>
              {data.referenceImageUrl ? (
                <div className="flex items-center gap-2 mt-1">
                  <CachedImage src={data.referenceImageUrl} alt={t("imgcfg.referenceAlt")} className="w-16 h-16 rounded object-cover" thumbnail thumbnailWidth={128} />
                  <Button variant="ghost" size="sm" onClick={() => onUpdate({ referenceImageUrl: undefined })}>
                    <X className="w-3 h-3 me-1" /> {t("imgcfg.remove")}
                  </Button>
                </div>
              ) : (
                <div className="mt-1">
                  <input ref={refImageInputRef} type="file" accept="image/*" className="hidden" onChange={handleRefImageUpload} />
                  <Button variant="outline" size="sm" onClick={() => refImageInputRef.current?.click()} disabled={uploadingRefImage}>
                    {uploadingRefImage ? <Loader2 className="w-3 h-3 me-1 animate-spin" /> : <Upload className="w-3 h-3 me-1" />}
                    {t("imgcfg.uploadReference")}
                  </Button>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{t("imgcfg.refImageHint")}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showAssetLibrary && (
        <Suspense fallback={null}>
          <AssetSelectionModal
            isOpen={showAssetLibrary}
            onClose={() => setShowAssetLibrary(false)}
            onSelect={handleAssetSelected}
            title={t("imgcfg.selectAsset")}
            excludeIds={attachedIds}
          />
        </Suspense>
      )}

      <MediaEditorModal editor={modifyMediaEditor} />

      <ConnectedCinematographySources consumerNodeId={nodeId} nodes={nodes} edges={edges ?? []} />
    </div>
  )
}

export const ModifyImageConfig = memo(ModifyImageConfigImpl)

export function UpscaleImageConfig({ data, onUpdate, sources, fieldMappings, onMapField }: ConfigProps<UpscaleImageData>) {
  useLocalizeOptionLabel()
  const t = useT()
  const offeredUpscaleModels = useOfferedModels(UPSCALE_IMAGE_MODELS, { nodeType: "upscale-image" }, data.provider || "recraft-upscale")
  useEffect(() => { prefetchModelCredits(UPSCALE_IMAGE_MODELS.map((m) => m.value)) }, [])
  // Legacy node data carried a `targetResolution` (2K/4K/8K) that had no
  // provider parameter behind it. Fold it into the one real lever the first
  // time the panel mounts so the dropdown, the badge and the run all agree.
  useEffect(() => {
    if (data.provider !== "topaz-image-upscale") return
    if (data.upscaleFactor) return
    if (!data.targetResolution) return
    onUpdate({ upscaleFactor: resolveTopazUpscale({ targetResolution: data.targetResolution }).upscaleFactor })
  }, [data.provider, data.upscaleFactor, data.targetResolution, onUpdate])
  // Fail-safe (Provider Enum Sync 12b): a stored factor the model does not take
  // (8 from Nodaro Image Upscale, on Topaz) snaps to the one the run would render
  // there — the same resolver the route, the workflow run and the worker use —
  // and an 8 (only the house model takes it) on a model with no factor list
  // (Recraft) is cleared; any other factor there stands, as it always did. The
  // dropdown below writes the same patch with the model, so the switch is one step.
  useEffect(() => {
    const patch = upscaleFactorSnapPatch(data.provider, data)
    if (patch) onUpdate(patch)
  }, [data.provider, data.upscaleFactor, data.targetResolution, onUpdate])
  // Fail-safe (Provider Enum Sync 12b): Nano Banana 3 Upscale's lever is its
  // target size; a stored one it does not list (another spelling, written
  // straight into the workflow) snaps to the size its run renders
  // (`nanoBanana3UpscaleResolution`, the reading the price and the request use).
  useEffect(() => {
    if (data.provider !== NANO_BANANA_3_UPSCALE_MODEL_ID || data.targetResolution === undefined) return
    const size = nanoBanana3UpscaleResolution(data.targetResolution)
    if (size !== data.targetResolution) onUpdate({ targetResolution: size })
  }, [data.provider, data.targetResolution, onUpdate])
  const isTopaz = data.provider === "topaz-image-upscale"
  const isNodaroImageUpscale = data.provider === NODARO_IMAGE_UPSCALE_MODEL_ID
  const isNanoBanana3Upscale = data.provider === NANO_BANANA_3_UPSCALE_MODEL_ID
  // The factors the chosen model takes (none for Recraft).
  const factors = upscaleFactorsFor(data.provider)

  return (
    <div className="flex flex-col gap-3">
      <MappableField field="provider" label={t("field.provider")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="image">
        <Select
          value={data.provider || "recraft-upscale"}
          onValueChange={(v) => onUpdate({ provider: v as UpscaleImageData["provider"], ...upscaleFactorSnapPatch(v, data) })}
        >
          <SelectTrigger aria-label={t("field.provider")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {offeredUpscaleModels.map((m) => (
              <ModelSelectOption key={m.value} value={m.value} label={m.label} desc={m.description} />
            ))}
          </SelectContent>
        </Select>
      </MappableField>

      {factors && (
        <>
          <MappableField field="upscaleFactor" label={t("field.upscaleFactor")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
            <Select
              value={data.upscaleFactor || "2"}
              onValueChange={(v) => onUpdate({ upscaleFactor: v })}
            >
              <SelectTrigger aria-label={t("field.upscaleFactor")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {factors.map((f) => (
                  <SelectItem key={f} value={f}>{f === "1" ? t("imgcfg.upscaleEnhanceOnly") : `${f}x`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </MappableField>
        </>
      )}

      {isNanoBanana3Upscale && (
        <MappableField field="targetResolution" label={t("field.targetSize")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
          <Select
            value={nanoBanana3UpscaleResolution(data.targetResolution)}
            onValueChange={(v) => onUpdate({ targetResolution: v as UpscaleImageData["targetResolution"] })}
          >
            <SelectTrigger aria-label={t("field.targetSize")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {NANO_BANANA_3_UPSCALE_RESOLUTIONS.map((r) => (
                <SelectItem key={r} value={r}>{r}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </MappableField>
      )}

      {!isTopaz && !isNodaroImageUpscale && !isNanoBanana3Upscale && (
        <p className="text-xs text-muted-foreground px-1">
          {t("imgcfg.upscaleDesc")}
        </p>
      )}
      {isNanoBanana3Upscale && (
        <p className="text-xs text-muted-foreground px-1">
          {t("imgcfg.nanoBanana3UpscaleDesc")}
        </p>
      )}
      {isTopaz && (
        <p className="text-xs text-muted-foreground px-1">
          {t("imgcfg.topazUpscaleDesc")}
        </p>
      )}
      {isNodaroImageUpscale && (
        <p className="text-xs text-muted-foreground px-1">
          {t("imgcfg.nodaroImageUpscaleDesc")}
        </p>
      )}
    </div>
  )
}

export function RemoveBackgroundConfig(_props: ConfigProps<RemoveBackgroundData>) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground px-1">
        {t("imgcfg.removeBackgroundDesc")}
      </p>
    </div>
  )
}

export function GenerateMaskConfig({ data, onUpdate, nodes, edges, nodeId }: ConfigProps<GenerateMaskData> & { nodeId?: string }) {
  const t = useT()
  const { referenceImages, nodeRefs, refMap, promptSnippets } = usePromptEditorRefs(nodeId ?? "")
  // Edit⇄Final toggle for the mask prompt. Provider-less (Grounded SAM has no
  // buildImagePrompt assembly); persistence key = "prompt".
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "prompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: data.prompt,
    promptField: "prompt",
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
  })
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground px-1">
        {t("imgcfg.generateMaskDesc")}
      </p>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-muted-foreground">{t("imgcfg.describeWhatToMask")}</label>
          <span className="inline-flex items-center gap-0.5">
            <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
            <SnippetMenuButton pool={promptSnippets} value={data.prompt || ""} onInsert={(v) => onUpdate({ prompt: v })} target="prompt" media="image" />
          </span>
        </div>
        {promptFieldMode.mode === "final" ? (
          <PromptFieldFinalView
            segments={finalPrompt.promptSegments}
            plainText={finalPrompt.promptText}
            placeholder={t("imgcfg.maskPromptPreviewEmpty")}
            minHeightRem={2 * 1.5}
          />
        ) : (
          <PromptEditor
            rows={2}
            value={data.prompt ?? ""}
            onChange={(v) => onUpdate({ prompt: v })}
            placeholder={t("imgcfg.maskPromptExamples")}
            referenceImages={referenceImages}
            nodeRefs={nodeRefs}
            refMap={refMap}
            snippets={promptSnippets}
          />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-muted-foreground">{t("imgcfg.detectionThreshold")}</label>
          <span className="text-xs text-muted-foreground">{(data.threshold ?? 0.3).toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={0.05}
          max={0.95}
          step={0.05}
          value={data.threshold ?? 0.3}
          onChange={(e) => onUpdate({ threshold: parseFloat(e.target.value) })}
          className="w-full accent-[#ff0073]"
        />
        <p className="text-[11px] text-muted-foreground">{t("imgcfg.matchHint")}</p>
      </div>
    </div>
  )
}
