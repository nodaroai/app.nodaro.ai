import { useCallback, useState } from "react"
import { toast } from "sonner"
import { generateCharacterAsset, modifyImage } from "@/lib/api"
import { tx, useT } from "@/lib/i18n"
import type { CharacterStudioState } from "./use-character-studio"
import type { CharacterStudioJobs, StudioAssetType } from "./use-character-studio-jobs"
import { AssetCard } from "./asset-card"
import { AssetGenPanel, type AssetGenSubmission } from "./asset-gen-panel"
import { GenerationBar } from "./generation-bar"
import { FailedCard, PendingCard } from "./pending-card"
import { PerVariantRealLifeRefsDrawer } from "./per-variant-refs-drawer"
import { MultiImageLightbox } from "@/components/ui/multi-image-lightbox"
import { injectAssetAsCanvasNode, setCharacterNodeDefaultAsset } from "./inject-helpers"
import { resolveCharacterAspectRatio, aspectRatioToNumber } from "@nodaro/shared/entities"
import { lowerNameSet } from "../studio-shell/preset-state"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

// Curated top-tier image models for character work. Drop budget/older options — the studio is
// opinionated about quality and these all produce high-fidelity character output by default.
export const IMAGE_MODELS = ["nano-banana-pro", "nano-banana-2-1", "gpt-image-2", "gpt-image-2-5-flare", "gpt-image-2-5-sunburst", "gpt-image-2-6-flare", "gpt-image-2-6-sunburst", "seedream"] as const
export const DEFAULT_IMAGE_MODEL: (typeof IMAGE_MODELS)[number] = "gpt-image-2"

const EXPRESSION_PRESETS = [
  "neutral",
  "smile",
  "angry",
  "surprised",
  "sad",
  "talking",
  "laughing",
  "disgusted",
  "fearful",
  "smirk",
  "crying",
] as const

// Reusable image-asset grid + generation bar. Used by Expressions, Poses, and (compactly) the
// Appearance tab's Head/Body Angles + Lighting sub-sections. The angles surface was split
// into head + body in migration 118 — `headAngles` writes to the legacy `angles` column
// (now semantically head-and-shoulders) and `bodyAngles` writes to the new `body_angles`
// column with full-body natural standing framing.
export type ImageAssetType =
  | "expressions"
  | "poses"
  | "angles"        // legacy alias (still accepted by the backend route)
  | "headAngles"
  | "bodyAngles"
  | "lighting"
export type ImageArrayField =
  | "expressions"
  | "poses"
  | "angles"
  | "bodyAngles"
  | "lightingVariations"

// Map the frontend `arrayField` (CharacterNodeData camelCase) to the DB column
// the worker writes to. Most are 1:1; `lightingVariations` → `lighting_variations`
// and `bodyAngles` → `body_angles` are the snake_case exceptions.
const ARRAY_FIELD_TO_COLUMN: Record<
  ImageArrayField,
  "expressions" | "poses" | "angles" | "body_angles" | "lighting_variations"
> = {
  expressions: "expressions",
  poses: "poses",
  angles: "angles",
  bodyAngles: "body_angles",
  lightingVariations: "lighting_variations",
}

// Map `arrayField` → `StudioAssetType` for jobs.track. The studio uses the
// arrayField as the canonical "where does this asset live" identity, so the
// tracking type follows that. (The route's prompt-shaping `assetType` is a
// separate concept — see ImageAssetType above.)
const ARRAY_FIELD_TO_TRACKING_TYPE: Record<ImageArrayField, StudioAssetType> = {
  expressions: "expressions",
  poses: "poses",
  angles: "angles",
  bodyAngles: "bodyAngles",
  lightingVariations: "lighting",
}

export function ImageAssetTab({
  state,
  jobs,
  assetType,
  arrayField,
  presets,
  title,
  description,
  onImport,
  onSwitchToAppearance,
}: {
  state: CharacterStudioState
  jobs: CharacterStudioJobs
  assetType: ImageAssetType
  arrayField: ImageArrayField
  presets: readonly string[]
  title: string
  description: string
  /** optional Import handler — opens the gallery picker; see Task 14 Step 1b */
  onImport?: () => void
  /** When provided, the tab gates generation on `sourceImageUrl` and offers a CTA to switch back
   *  to the Appearance tab. Omitted by the Angles + Lighting embeds inside Appearance — those are
   *  already on the Appearance tab and don't need the gate. See PR 2 Task 18. */
  onSwitchToAppearance?: () => void
}) {
  const t = useT()
  const items = (state.staged[arrayField] as { name: string; url: string }[]) ?? []
  const trackingAssetType = ARRAY_FIELD_TO_TRACKING_TYPE[arrayField]
  const pendingForType = Array.from(jobs.pending.entries()).filter(([, m]) => m.assetType === trackingAssetType)
  const failedForType = Array.from(jobs.failed.entries()).filter(([, m]) => m.assetType === trackingAssetType)
  // Track the currently-selected model so AssetCards and regen handlers use the same cost basis
  // as whatever the user picked in the GenerationBar.
  const [currentModel, setCurrentModel] = useState<string>(DEFAULT_IMAGE_MODEL)
  // Card/spinner fallback ratio = this asset type's generated aspect (override-aware),
  // so full-body poses (9:16) aren't cropped before the real media aspect probes in.
  const fallbackAspect = aspectRatioToNumber(
    resolveCharacterAspectRatio({ nodeOverride: state.staged.defaultAssetAspectRatio, assetType }),
  )
  // Fullscreen-lightbox index. Null = closed. The arrows on the lightbox cycle
  // through THIS tab's items, so each tab opens an isolated viewer (you don't
  // accidentally arrow from an expression into a pose).
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  // Identity Foundation v2: AssetGenPanel for "Custom prompt" path + per-variant
  // real-life refs drawer. Both are tab-local UI toggles; the actual state
  // (`realLifeRefsByVariant`) lives on the staged character data so it persists
  // across renders and saves.
  const [genPanelOpen, setGenPanelOpen] = useState(false)
  const [refsDrawerOpen, setRefsDrawerOpen] = useState(false)
  const presetSet = new Set(presets.map((p) => p.toLowerCase()))
  const attachToColumn = ARRAY_FIELD_TO_COLUMN[arrayField]

  const handleGenerate = useCallback(
    async (text: string, isPreset: boolean, model: string) => {
      const attachName = isPreset ? text : text.substring(0, 100)
      // Optimistic spinner card the instant the user clicks — appears BEFORE
      // the ensureSaved + generate round-trips so the click feels immediate.
      // settle() swaps it for the real job; abort() drops it on any failure.
      const tempId = jobs.begin(trackingAssetType, attachName)
      // Lazy-create the character row on first generation so the worker has a
      // target for auto-attach. If the user hasn't given the character a name
      // yet, ensureSaved throws — surface as a toast and bail.
      let characterId: string
      try {
        characterId = await state.ensureSaved()
      } catch (e) {
        jobs.abort(tempId)
        toast.error(e instanceof Error ? e.message : tx("studio.couldNotSaveCharacter"), ...walletOfferToastArgs(e))
        return
      }
      try {
        const { jobId } = await generateCharacterAsset({
          assetType: isPreset ? assetType : "custom",
          variant: isPreset ? text : text.substring(0, 100),
          userPrompt: isPreset ? undefined : text,
          name: state.staged.characterName,
          description: state.staged.description,
          gender: state.staged.gender,
          style: state.staged.style,
          baseOutfit: state.staged.baseOutfit,
          sourceImageUrl: state.staged.sourceImageUrl || undefined,
          provider: model,
          attachToCharacterId: characterId,
          attachToColumn,
          attachName,
          // Forward the character node's 4-pill toggle so the backend's
          // per-asset-type default can be overridden when the user has picked
          // a different ratio on the canvas.
          characterNodeAspectRatio: state.staged.defaultAssetAspectRatio,
        })
        jobs.settle(tempId, jobId)
      } catch (e) {
        jobs.abort(tempId)
        toast.error(e instanceof Error ? e.message : tx("studio.generationFailedDot"), ...walletOfferToastArgs(e))
      }
    },
    [state, jobs, assetType, attachToColumn, trackingAssetType],
  )

  const handleGenerateAll = useCallback(async () => {
    const existing = new Set(items.map((i) => i.name.toLowerCase()))
    const missing = presets.filter((p) => !existing.has(p.toLowerCase()))
    if (missing.length >= 4 && !window.confirm(tx("studio.confirmGenerateAll", { n: missing.length, title: title.toLowerCase() }))) return
    for (const p of missing) {
      // fire sequentially so the credit guard isn't slammed; await the request, not the job
      await handleGenerate(p, true, currentModel)
    }
  }, [items, presets, handleGenerate, currentModel, title])

  const handleRefine = useCallback(
    async (idx: number, refinementPrompt: string, mode: "replace" | "add") => {
      const asset = items[idx]
      let characterId: string
      try {
        characterId = await state.ensureSaved()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : tx("studio.couldNotSaveCharacter"), ...walletOfferToastArgs(e))
        return
      }
      const trackName = mode === "replace" ? asset.name : `${asset.name} (v)`
      if (mode === "replace") {
        // Remove the old card immediately; the worker auto-attach lands the new
        // image as a fresh entry on the row. Compute from the FRESHEST staged
        // array and match by URL (not the captured render index) so a poll
        // completion that appended a DIFFERENT asset during ensureSaved's await
        // isn't clobbered by writing back a stale snapshot.
        state.patchWith(
          (prev) =>
            ({
              [arrayField]: ((prev[arrayField] as { url: string }[] | undefined) ?? []).filter(
                (it) => it.url !== asset.url,
              ),
            }) as never,
        )
      }
      const { jobId } = await modifyImage(
        asset.url,
        refinementPrompt,
        currentModel,
        undefined,
        state.staged.sourceImageUrl ? [state.staged.sourceImageUrl] : undefined,
        {
          attachToCharacterId: characterId,
          attachToColumn,
          attachName: trackName,
        },
      )
      jobs.track(jobId, trackingAssetType, trackName)
    },
    [items, state, jobs, assetType, arrayField, currentModel, attachToColumn, trackingAssetType],
  )

  const handleRegenerate = useCallback(
    async (idx: number, mode: "replace" | "add") => {
      const asset = items[idx]
      const isPreset = presetSet.has(asset.name.toLowerCase())
      let characterId: string
      try {
        characterId = await state.ensureSaved()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : tx("studio.couldNotSaveCharacter"), ...walletOfferToastArgs(e))
        return
      }
      // "replace" deletes the old card immediately; the new generation lands as a fresh card on
      // completion. "add" leaves the old one in place and appends with a "(v)" suffix.
      if (mode === "replace") {
        // Match by URL on the FRESHEST staged array (not the captured render
        // index) so a poll completion that appended during ensureSaved's await
        // isn't clobbered. See patchWith in use-character-studio.ts.
        state.patchWith(
          (prev) =>
            ({
              [arrayField]: ((prev[arrayField] as { url: string }[] | undefined) ?? []).filter(
                (it) => it.url !== asset.url,
              ),
            }) as never,
        )
      }
      const trackName = mode === "replace" ? asset.name : `${asset.name} (v)`
      const { jobId } = await generateCharacterAsset({
        assetType: isPreset ? assetType : "custom",
        variant: isPreset ? asset.name : asset.name.substring(0, 100),
        userPrompt: isPreset ? undefined : asset.name,
        name: state.staged.characterName,
        description: state.staged.description,
        gender: state.staged.gender,
        style: state.staged.style,
        baseOutfit: state.staged.baseOutfit,
        sourceImageUrl: state.staged.sourceImageUrl || undefined,
        provider: currentModel,
        attachToCharacterId: characterId,
        attachToColumn,
        attachName: trackName,
        characterNodeAspectRatio: state.staged.defaultAssetAspectRatio,
      })
      jobs.track(jobId, trackingAssetType, trackName)
    },
    [items, state, jobs, assetType, arrayField, currentModel, presetSet, attachToColumn, trackingAssetType],
  )

  // Custom-prompt generation path (Identity Foundation v2). Routes through
  // generateCharacterAsset with assetType:"custom" so the route uses
  // submission.userPrompt as the variant prompt, plus the optional per-asset
  // `description` and `realLifeRefs` from the AssetGenPanel.
  const fireCustomGen = useCallback(
    async (submission: AssetGenSubmission) => {
      const variant = submission.userPrompt.slice(0, 100) || "custom"
      const tempId = jobs.begin(trackingAssetType, variant)
      let characterId: string
      try {
        characterId = await state.ensureSaved()
      } catch (e) {
        jobs.abort(tempId)
        toast.error(e instanceof Error ? e.message : tx("studio.couldNotSaveCharacter"), ...walletOfferToastArgs(e))
        return
      }
      try {
        const { jobId } = await generateCharacterAsset({
          assetType: "custom",
          variant,
          userPrompt: submission.userPrompt,
          name: state.staged.characterName,
          // Per-asset description from the panel overrides the character-level
          // description for THIS generation only. When empty the backend will
          // ask Claude Sonnet for a draft scoped to the canonical description.
          description: submission.description || state.staged.description,
          gender: state.staged.gender,
          style: state.staged.style,
          baseOutfit: state.staged.baseOutfit,
          sourceImageUrl: state.staged.sourceImageUrl || undefined,
          provider: currentModel,
          attachToCharacterId: characterId,
          attachToColumn,
          attachName: variant,
          realLifeRefs: submission.realLifeRefs,
          characterNodeAspectRatio: state.staged.defaultAssetAspectRatio,
        })
        jobs.settle(tempId, jobId)
      } catch (e) {
        jobs.abort(tempId)
        toast.error(e instanceof Error ? e.message : tx("studio.generationFailedDot"), ...walletOfferToastArgs(e))
      }
    },
    [state, jobs, assetType, currentModel, attachToColumn, trackingAssetType],
  )

  const existingNames = lowerNameSet(items)
  const missingCount = presets.filter((p) => !existingNames.has(p.toLowerCase())).length
  // Names with a generation in flight (real OR optimistic) — drives the
  // GenerationBar's per-chip "creating" spinner + disabled state.
  const busyNames = lowerNameSet(pendingForType.map(([, m]) => m))

  // Portrait-required gate (PR 2 Task 18). Only applies when the parent has wired a switch
  // callback — the Angles + Lighting embeds inside the Appearance tab omit it so they keep
  // working without a portrait (they're contextually part of the Appearance flow).
  if (!state.staged.sourceImageUrl && onSwitchToAppearance) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-3 py-6 text-center">
        <div className="text-[11px] text-amber-300 mb-2">
          {t("studio.generatePortraitFirstGate")}
        </div>
        <button
          type="button"
          onClick={onSwitchToAppearance}
          className="text-[11px] bg-[#3b82f6] text-white rounded px-3 py-1.5"
        >
          {t("studio.openProfile")}
        </button>
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden relative">
      <div className="px-4.5 pt-3 pb-2 border-b border-[#1e293b] flex items-center justify-between">
        <div>
          <div className="text-sm font-semibold text-slate-200">{title}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{description}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setGenPanelOpen(true)}
            className="text-[11px] bg-[#1e293b] rounded px-2.5 py-1 text-slate-300"
          >
            {t("studio.customPrompt")}
          </button>
          <button
            type="button"
            onClick={() => setRefsDrawerOpen(true)}
            className="text-[11px] bg-[#1e293b] rounded px-2.5 py-1 text-slate-300"
          >
            {t("studio.realLifeRefs")}
          </button>
          {onImport && (
            <button onClick={onImport} className="text-[11px] bg-[#1e293b] rounded px-2.5 py-1 text-slate-400">
              ↑ {t("common.import")}
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3.5">
        <div className="grid grid-cols-5 gap-2.5">
          {items.map((item, idx) => (
            <AssetCard
              key={`${item.url}-${idx}`}
              item={item}
              fallbackAspect={fallbackAspect}
              costModel={currentModel}
              onDelete={() => state.patch({ [arrayField]: items.filter((_, i) => i !== idx) } as never)}
              onRefine={(p, mode) => handleRefine(idx, p, mode)}
              onRegenerate={(mode) => handleRegenerate(idx, mode)}
              onEnlarge={() => setLightboxIndex(idx)}
              onInjectToCanvas={() =>
                injectAssetAsCanvasNode({ sourceCharacterNodeId: state.nodeId, item, isVideo: false })
              }
              onSetAsDefault={() => setCharacterNodeDefaultAsset(state.staged, state.patch, item)}
              isDefault={state.staged.defaultAssetUrl === item.url}
              onRename={(newName) =>
                state.patch({ [arrayField]: items.map((it, i) => (i === idx ? { ...it, name: newName } : it)) } as never)
              }
            />
          ))}
          {pendingForType.map(([jobId, m]) => (
            <PendingCard
              key={jobId}
              jobId={jobId}
              name={m.name}
              progress={m.progress}
              theme="image"
              aspect={fallbackAspect}
              onCancel={jobs.cancel}
            />
          ))}
          {failedForType.map(([jobId, m]) => (
            <FailedCard
              key={jobId}
              name={m.name}
              aspect={fallbackAspect}
              onRetry={() => {
                jobs.dismissFailed(jobId)
                void handleGenerate(m.name, presetSet.has(m.name.toLowerCase()), currentModel)
              }}
              onDismiss={() => jobs.dismissFailed(jobId)}
            />
          ))}
          <button
            className="rounded-md border border-dashed border-[#334155] flex items-center justify-center text-slate-500 text-xl"
            style={{ aspectRatio: fallbackAspect }}
            onClick={() => {
              const p = window.prompt(tx("studio.newPromptFor", { title: title.toLowerCase() }))
              if (p) handleGenerate(p, false, currentModel)
            }}
          >
            +
          </button>
        </div>
      </div>
      <GenerationBar
        presets={presets}
        models={IMAGE_MODELS}
        defaultModel={DEFAULT_IMAGE_MODEL}
        customPlaceholder={t("studio.customTitleExamplePh", { title: title.toLowerCase() })}
        onGenerate={handleGenerate}
        onGenerateAll={handleGenerateAll}
        generateAllCount={missingCount}
        onModelChange={setCurrentModel}
        createdNames={existingNames}
        busyNames={busyNames}
      />
      <MultiImageLightbox
        items={items.map((it) => ({ url: it.url, alt: it.name }))}
        startIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
      <AssetGenPanel
        open={genPanelOpen}
        onClose={() => setGenPanelOpen(false)}
        onGenerate={(submission) => {
          setGenPanelOpen(false)
          void fireCustomGen(submission)
        }}
        assetType={assetType}
        typeLabel={title.toLowerCase()}
        characterId={state.staged.characterDbId ?? ""}
        canonicalDescription={state.staged.canonicalDescription}
      />
      <PerVariantRealLifeRefsDrawer
        open={refsDrawerOpen}
        onClose={() => setRefsDrawerOpen(false)}
        title={t("studio.realLifeRefsTitle", { title })}
        variants={presets}
        refsByVariant={state.staged.realLifeRefsByVariant ?? {}}
        onChange={(next) => state.patch({ realLifeRefsByVariant: next })}
      />
    </div>
  )
}

export function ExpressionsTab({
  state,
  jobs,
  onSwitchToAppearance,
}: {
  state: CharacterStudioState
  jobs: CharacterStudioJobs
  onSwitchToAppearance?: () => void
}) {
  const t = useT()
  return (
    <ImageAssetTab
      state={state}
      jobs={jobs}
      assetType="expressions"
      arrayField="expressions"
      presets={EXPRESSION_PRESETS}
      title={t("studio.expressions")}
      description={t("studio.expressionsDescription")}
      onImport={() => {
        const url = window.prompt(tx("studio.pasteImageUrlExpression"))?.trim()
        if (url) state.patch({ expressions: [...state.staged.expressions, { name: "imported", url }] })
      }}
      onSwitchToAppearance={onSwitchToAppearance}
    />
  )
}
