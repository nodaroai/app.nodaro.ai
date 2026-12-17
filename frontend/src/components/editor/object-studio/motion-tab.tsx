import { useEffect, useState } from "react"
import { Loader2, Maximize2 } from "lucide-react"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { toast } from "sonner"
import { OBJECT_MOTION_PROVIDERS, type ObjectMotionProvider } from "@nodaro/shared/models"
import { resolveEntityAspect, aspectRatioToNumber } from "@nodaro/shared/entities"
import { generateObjectMotion, removeObjectAsset } from "@/lib/api"
import { tx, useT } from "@/lib/i18n"
import { MultiImageLightbox } from "@/components/ui/multi-image-lightbox"
import { useObjectStudioJobs } from "./use-object-studio-jobs"
import { PresetChips } from "../studio-shell/preset-chips"
import { lowerNameSet } from "../studio-shell/preset-state"
import { StudioAssetMedia } from "../studio-shell/studio-asset-media"
import type { ObjectStudioState } from "./use-object-studio"
import type { ObjectAssetItem, ObjectNodeData } from "@/types/nodes"

/**
 * MotionTab — the 5th and final Object Studio tab. Produces motion clips
 * via the i2v provider chain (Kling family + Wan family + Seedance +
 * BytedanceLite), always anchored to the approved main image.
 *
 * Mirrors the location-studio MotionTab precedent with location -> object
 * substitution + object-specific deltas:
 *  - OBJECT_MOTION_PROVIDERS (8 providers, default kling-turbo) NOT
 *    LOCATION_ATMOSPHERE_PROVIDERS (6 providers, default kling).
 *  - Default aspect ratio "1:1" (product-showcase) NOT location's "16:9".
 *  - 9 OBJECT-SPECIFIC motion presets (rotate-360 / hover / spin-slow /
 *    parallax / pulse / drift / dolly-around / push-in / drone-orbit) NOT
 *    location's atmospheric set.
 *  - attachToColumn is implicit server-side ("motion_clips"); per E1's
 *    generateObjectMotion contract the route sets it internally so callers
 *    don't supply it (mirrors location precedent for atmosphere_motions).
 *  - data.motionClips is the bucket on ObjectNodeData (not
 *    atmosphereMotions).
 *
 * Source frame requirement: every i2v call needs a source image. When
 * `sourceImageUrl` is empty we disable every interactive control, show a
 * banner, and tooltip each disabled chip so the user understands why.
 *
 * Save-before-gen: `studio.ensureSavedBeforeGen()` resolves the objects
 * row id (saving on first generate when absent) before the API call so the
 * auto-attach path never silently no-ops.
 */
const MOTION_PRESETS = [
  "rotate-360",
  "hover",
  "spin-slow",
  "parallax",
  "pulse",
  "drift",
  "dolly-around",
  "push-in",
  "drone-orbit",
] as const

type AspectRatio = "1:1" | "3:4" | "16:9" | "9:16"
const ASPECT_RATIOS: ReadonlyArray<AspectRatio> = ["1:1", "3:4", "16:9", "9:16"]

interface MotionTabProps {
  readonly studio: ObjectStudioState
}

export function MotionTab({ studio }: MotionTabProps) {
  const t = useT()
  const data = studio.stagedData
  const [customPrompt, setCustomPrompt] = useState("")
  const [provider, setProvider] = useState<ObjectMotionProvider>("kling-turbo")
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("1:1")
  // Fullscreen viewer (videos): Enlarge to open; ←/→ navigate, Esc closes.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const jobs = useObjectStudioJobs([])

  useEffect(() => {
    jobs.onFailed((jobId, failed) => {
      // What a deployment's wallet said when it declined the job, beside the line (nothing for any other failure).
      toast.error(tx("studio.motionGenFailed", { id: jobId.slice(0, 8) }), ...walletOfferToastArgs(failed))
    })
  }, [jobs.onFailed])

  if (!data) return null

  const items: ReadonlyArray<ObjectAssetItem> = data.motionClips ?? []
  const noSourceImage = !data.sourceImageUrl
  const disabled = studio.isApprovingMainImage || noSourceImage

  async function fireGen(motionPrompt: string): Promise<void> {
    if (!data) return
    if (!data.sourceImageUrl) {
      toast.error(tx("studio.approveMainImageFirst"))
      return
    }
    const trimmed = motionPrompt.slice(0, 200)
    // Optimistic "Generating…" card immediately — before the save + generate
    // round-trips. settleJob swaps it for the real job; abortJob drops it on failure.
    const tempId = jobs.beginJob("motion_clips", trimmed)
    try {
      const objectDbId = await studio.ensureSavedBeforeGen()
      const result = await generateObjectMotion({
        motionPrompt,
        sourceImageUrl: data.sourceImageUrl,
        provider,
        aspectRatio,
        name: data.objectName || "Object",
        category: data.category,
        style: data.style,
        canonicalDescription: data.canonicalDescription || undefined,
        attachToObjectId: objectDbId,
        attachName: trimmed,
      })
      jobs.settleJob(tempId, result.jobId)
    } catch {
      jobs.abortJob(tempId)
      // ensureSavedBeforeGen / generateObjectMotion already toast on failure.
    }
  }

  async function handlePresetClick(motionPrompt: string): Promise<void> {
    if (disabled) return
    await fireGen(motionPrompt)
  }

  async function handleGenerateAll(): Promise<void> {
    if (disabled) return
    const existingNames = new Set(items.map((i) => i.name.toLowerCase()))
    const missing = MOTION_PRESETS.filter((p) => !existingNames.has(p.toLowerCase()))
    if (missing.length === 0) {
      toast.info(tx("studio.allPresetsGenerated"))
      return
    }
    if (missing.length >= 4) {
      if (!window.confirm(tx("studio.confirmQueueMotionJobs", { n: missing.length }))) return
    }
    for (const variant of missing) {
      // eslint-disable-next-line no-await-in-loop -- intentional sequential
      await fireGen(variant)
    }
  }

  async function handleCustom(): Promise<void> {
    if (disabled) return
    const trimmed = customPrompt.trim()
    if (!trimmed) return
    if (trimmed.length > 2000) {
      toast.error(tx("studio.customMotionPromptTooLong"))
      return
    }
    await fireGen(trimmed)
    setCustomPrompt("")
  }

  async function handleRemove(idx: number): Promise<void> {
    const target = items[idx]
    const next = items.filter((_, i) => i !== idx)
    // Optimistic local patch (snappy UX), then persist via the remove-asset
    // route — the studio's UPDATE excludes the worker-owned motion_clips
    // column, so a local-only delete reappears on reopen.
    studio.patch({ motionClips: next } as Partial<ObjectNodeData>)
    const id = studio.stagedData?.objectDbId
    if (id && target) {
      try {
        await removeObjectAsset(id, { column: "motion_clips", url: target.url })
      } catch {
        toast.error(tx("studio.deleteAssetFailed"))
      }
    }
  }

  const trackedMotions = jobs.tracked.filter((j) => j.assetType === "motion_clips")
  const createdNames = lowerNameSet(items)
  const busyNames = lowerNameSet(trackedMotions)
  const customDisabled = disabled || !customPrompt.trim()
  const presetTooltip = noSourceImage ? t("studio.approveMainImageFirst") : undefined

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center justify-between">
        <h2 className="text-[12px] font-medium text-slate-300">🎬 {t("studio.motionClips")}</h2>
        <button
          type="button"
          onClick={handleGenerateAll}
          disabled={disabled}
          title={presetTooltip}
          className="px-3 py-1 text-[11px] rounded bg-[#1a1d27] hover:bg-[#1e293b] border border-[#1e293b] text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {t("studio.generateAll")}
        </button>
      </div>

      {noSourceImage && (
        <div
          role="note"
          className="bg-[#1a1d27] border border-[#1e293b] text-slate-300 p-3 rounded text-[11px]"
        >
          {t("studio.approveFirstNeedsSource")}
        </div>
      )}

      {/* Asset grid — video cards + in-flight placeholders */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {items.map((item, idx) => (
          <div
            key={`${item.url}-${idx}`}
            data-testid={`object-motion-card-${idx}`}
            className="relative group border border-[#1e293b] rounded overflow-hidden bg-[#0e1117]"
          >
            <StudioAssetMedia
              url={item.url}
              kind="video"
              fallbackAspect={aspectRatioToNumber(
                resolveEntityAspect({ entity: "object", assetType: "motion" }),
              )}
              className="w-full rounded"
            />
            <div className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[11px] px-1.5 py-0.5 pointer-events-none">
              {item.name}
            </div>
            <div className="absolute top-1 end-1 flex gap-1 opacity-0 group-hover:opacity-100 z-10">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setLightboxIndex(idx)
                }}
                aria-label={t("studio.enlargeNamed", { name: item.name })}
                title={t("common.enlarge")}
                className="w-6 h-6 flex items-center justify-center rounded bg-black/60 text-white hover:bg-black/80"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void handleRemove(idx)
                }}
                aria-label={t("cfgshared.removeModel", { name: item.name })}
                className="px-1.5 py-0.5 text-[11px] rounded bg-black/60 text-white hover:bg-black/80"
              >
                {t("common.remove")}
              </button>
            </div>
          </div>
        ))}
        {trackedMotions.map((j) => (
          <div
            key={j.jobId}
            className="aspect-square border border-[#1e293b] rounded bg-[#0e1117] flex flex-col items-center justify-center gap-2 text-[11px] text-slate-400"
          >
            <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
            <span className="truncate max-w-full px-2">{t("studio.generatingName", { name: j.name })}</span>
          </div>
        ))}
        {items.length === 0 && trackedMotions.length === 0 && (
          <div className="col-span-full text-center text-[11px] text-slate-500 py-8 border border-dashed border-[#1e293b] rounded">
            {t("studio.noMotionClipsYet")}
          </div>
        )}
      </div>

      {/* Provider + aspect-ratio picker */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <label htmlFor="object-motion-provider" className="text-[12px] text-slate-300">
            {t("studio.providerColon")}
          </label>
          <select
            id="object-motion-provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value as ObjectMotionProvider)}
            disabled={disabled}
            className="px-2 py-1 text-[12px] bg-[#1a1d27] border border-[#1e293b] rounded text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {OBJECT_MOTION_PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="object-motion-aspect" className="text-[12px] text-slate-300">
            {t("studio.aspectRatioColon")}
          </label>
          <select
            id="object-motion-aspect"
            value={aspectRatio}
            onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
            disabled={disabled}
            className="px-2 py-1 text-[12px] bg-[#1a1d27] border border-[#1e293b] rounded text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {ASPECT_RATIOS.map((ar) => (
              <option key={ar} value={ar}>
                {ar}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Preset chips */}
      <PresetChips
        presets={MOTION_PRESETS}
        createdNames={createdNames}
        busyNames={busyNames}
        disabled={disabled}
        disabledHint={presetTooltip}
        onPick={(p) => void handlePresetClick(p)}
      />

      {/* Custom prompt */}
      <div className="flex gap-2">
        <input
          type="text"
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          placeholder={t("studio.customMotionPromptPh")}
          disabled={disabled}
          title={presetTooltip}
          className="flex-1 px-3 py-2 text-[12px] bg-[#1a1d27] border border-[#1e293b] rounded text-slate-200 placeholder:text-slate-600 disabled:opacity-40"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              void handleCustom()
            }
          }}
        />
        <button
          type="button"
          onClick={() => {
            void handleCustom()
          }}
          disabled={customDisabled}
          title={presetTooltip}
          className="px-4 py-2 text-[12px] rounded bg-cta hover:bg-cta-hover disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium"
        >
          {t("common.generate")}
        </button>
      </div>

      <MultiImageLightbox
        items={items.map((i) => ({ url: i.url, alt: i.name, kind: "video" as const }))}
        startIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  )
}
