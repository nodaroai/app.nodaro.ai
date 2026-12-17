import { CoverButton } from "@/components/ui/cover-button"
import { useEffect, useMemo, useState } from "react"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { POSES as BASE_POSES, POSE_CATEGORY_LABELS, POSE_CATEGORY_ORDER, getPoseLabel, getPosePromptHint, type PoseCategory } from "@nodaro/prompts/pickers"
import { resolveEntityAspect, aspectRatioToNumber } from "@nodaro/shared/entities"
import { generateCreatureAsset, removeCreatureAsset } from "@/lib/api"
import { MultiImageLightbox } from "@/components/ui/multi-image-lightbox"
import { useCreatureStudioJobs } from "./use-creature-studio-jobs"
import { PresetChips } from "../studio-shell/preset-chips"
import { lowerNameSet } from "../studio-shell/preset-state"
import { StudioAssetMedia } from "../studio-shell/studio-asset-media"
import type { CreatureStudioState } from "./use-creature-studio"
import type { ObjectAssetItem, CreatureNodeData } from "@/types/nodes"
import { useCuratedEntries } from "@/lib/picker-ui"

/**
 * Shared workhorse for the 3 creature image-asset tabs — Angles, Poses,
 * Variations. Each thin wrapper (see `angles-tab.tsx` etc.) imports this
 * component and passes the bucket name, preset list, and label.
 *
 * Mirrors the object-studio precedent (`object-asset-tab.tsx`) with object →
 * creature substitution. Creature-specific deltas:
 *  - 3 tabKind values (angles/poses/variations), NOT object's
 *    (angles/materials/variations) — `poses` replaces `materials`.
 *  - The Poses tab includes a "Browse Pose catalog" affordance (mirrors the
 *    object Materials catalog browser) backed by the @nodaro/shared POSES
 *    catalog. Picking a pose fires `generateCreatureAsset({ assetType:
 *    "custom", userPrompt: label, seedPromptHint: hint })`.
 *  - `attachToColumn` matches the DB column name (angles/poses/variations
 *    match the bucket name as-is).
 *  - `sourceImageUrl` is optional on the route (safeUrlSchema.optional()) — like
 *    object we pass the main image only when style-lock is on, else undefined
 *    (NOT "" — an empty string fails the route's URL validation).
 *
 * Auto-attach: when `attachToCreatureId` + `attachToColumn` + `attachName`
 * are all set, the worker appends the produced asset onto the creature row's
 * JSONB column via `append_creature_asset` RPC at job-completion time.
 *
 * Save-before-gen: `studio.ensureSavedBeforeGen()` is awaited BEFORE the
 * `generateCreatureAsset` call so we never enqueue a job whose
 * `attachToCreatureId` is empty.
 */
export type CreatureAssetBucket = "angles" | "poses" | "variations"

const BUCKET_TO_COLUMN: Record<CreatureAssetBucket, "angles" | "poses" | "variations"> = {
  angles: "angles",
  poses: "poses",
  variations: "variations",
}

const BUCKET_LABEL_KEY: Record<CreatureAssetBucket, MessageKey> = {
  angles: "creature.bucketAngles",
  poses: "creature.bucketPoses",
  variations: "creature.bucketVariations",
}

interface CreatureAssetTabProps {
  readonly studio: CreatureStudioState
  readonly tabKind: CreatureAssetBucket
  readonly presets: readonly string[]
  readonly iconLabel: string
}

export function CreatureAssetTab({
  studio,
  tabKind,
  presets,
  iconLabel,
}: CreatureAssetTabProps) {
  const t = useT()
  const data = studio.stagedData
  const [customPrompt, setCustomPrompt] = useState("")
  // Fullscreen viewer: click an asset to open; ←/→ navigate, Esc closes.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const jobs = useCreatureStudioJobs([])

  useEffect(() => {
    jobs.onFailed((jobId, failed) => {
      // What a deployment's wallet said when it declined the job, beside the line (nothing for any other failure).
      toast.error(tx("creature.generationFailed", { id: jobId.slice(0, 8) }), ...walletOfferToastArgs(failed))
    })
  }, [jobs.onFailed])

  if (!data) return null

  const items: ReadonlyArray<ObjectAssetItem> =
    ((data as unknown as Record<CreatureAssetBucket, ObjectAssetItem[] | undefined>)[
      tabKind
    ] ?? []) as ReadonlyArray<ObjectAssetItem>

  const disabled = studio.isApprovingMainImage

  // Card fallback container ratio (until the real media aspect is probed).
  // Drawn from the single entity-aspect table so the placeholder framing
  // matches what's requested at generation time (angles/variations 1:1,
  // full-body poses 3:4).
  const fallbackAspect = aspectRatioToNumber(
    resolveEntityAspect({ entity: "creature", assetType: tabKind }),
  )

  async function fireGen(variant: string, isCustom: boolean, seedPromptHint?: string): Promise<void> {
    if (!data) return
    const trimmedVariant = isCustom ? variant.slice(0, 100) : variant
    // Optimistic "Generating…" card the instant the user clicks — before the
    // save + generate round-trips. settleJob swaps it for the real job;
    // abortJob drops it on any failure.
    const tempId = jobs.beginJob(tabKind, trimmedVariant)
    try {
      const creatureDbId = await studio.ensureSavedBeforeGen()
      const result = await generateCreatureAsset({
        assetType: isCustom ? "custom" : tabKind,
        variant: trimmedVariant,
        userPrompt: isCustom ? variant : undefined,
        name: data.creatureName || "Creature",
        description: data.description || undefined,
        category: data.category,
        style: data.style,
        // Per the object precedent: pass main image as source only when
        // style-lock is on (worker uses it to anchor variants to the approved
        // look). When style-lock is off, omit it (undefined) for text-only
        // generation — the route's safeUrlSchema.optional() rejects "" (an
        // empty string is not a valid URL → HTTP 400), so undefined is the
        // correct way to express "no reference image".
        sourceImageUrl: data.styleLock && data.sourceImageUrl ? data.sourceImageUrl : undefined,
        attachToCreatureId: creatureDbId,
        attachToColumn: BUCKET_TO_COLUMN[tabKind],
        attachName: trimmedVariant,
        ...(seedPromptHint ? { seedPromptHint } : {}),
      })
      jobs.settleJob(tempId, result.jobId)
    } catch {
      jobs.abortJob(tempId)
      // ensureSavedBeforeGen / generateCreatureAsset already toast on failure.
    }
  }

  async function handlePresetClick(variant: string): Promise<void> {
    if (disabled) return
    await fireGen(variant, false)
  }

  async function handleGenerateAll(): Promise<void> {
    if (disabled) return
    const existingNames = new Set(items.map((i) => i.name.toLowerCase()))
    const missing = presets.filter((p) => !existingNames.has(p.toLowerCase()))
    if (missing.length === 0) {
      toast.info(tx("creature.allPresetsGenerated"))
      return
    }
    if (missing.length >= 4) {
      if (!window.confirm(tx("creature.confirmQueueJobs", { n: missing.length }))) return
    }
    for (const variant of missing) {
      // eslint-disable-next-line no-await-in-loop -- intentional sequential
      await fireGen(variant, false)
    }
  }

  async function handleCustom(): Promise<void> {
    if (disabled) return
    const trimmed = customPrompt.trim()
    if (!trimmed) return
    if (trimmed.length > 2000) {
      toast.error(tx("creature.customPromptTooLong"))
      return
    }
    await fireGen(trimmed, true)
    setCustomPrompt("")
  }

  async function handleRemove(idx: number): Promise<void> {
    const target = items[idx]
    const next = items.filter((_, i) => i !== idx)
    // Optimistic local patch (snappy UX), then persist via the remove-asset
    // route — the studio's UPDATE excludes worker-owned bucket columns, so a
    // local-only delete reappears on reopen.
    studio.patch({ [tabKind]: next } as Partial<CreatureNodeData>)
    const id = studio.stagedData?.creatureDbId
    if (id && target) {
      try {
        await removeCreatureAsset(id, { column: BUCKET_TO_COLUMN[tabKind], url: target.url })
      } catch {
        toast.error(tx("creature.deleteAssetFailed"))
      }
    }
  }

  // Pose-catalog browser pick handler. Only used when tabKind === "poses".
  async function handlePosePick(poseId: string): Promise<void> {
    if (disabled || !data) return
    const label = getPoseLabel(poseId)
    const hint = getPosePromptHint(poseId)
    await fireGen(label, true, hint || undefined)
  }

  const trackedForBucket = jobs.tracked.filter((j) => j.assetType === tabKind)
  // Chip states: "created" once an asset of that name exists, "creating" while
  // a job (real or optimistic) is in flight.
  const createdNames = lowerNameSet(items)
  const busyNames = lowerNameSet(trackedForBucket)
  const customDisabled = disabled || !customPrompt.trim()

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center justify-between">
        <h2 className="text-[12px] font-medium text-slate-300">{iconLabel}</h2>
        <button
          type="button"
          onClick={handleGenerateAll}
          disabled={disabled}
          className="px-3 py-1 text-[11px] rounded bg-[#1a1d27] hover:bg-[#1e293b] border border-[#1e293b] text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {t("creature.generateAll")}
        </button>
      </div>

      {/* Asset grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {items.map((item, idx) => (
          <div
            key={`${item.url}-${idx}`}
            role="presentation"
            onClick={() => setLightboxIndex(idx)}
            className="relative group border border-[#1e293b] rounded overflow-hidden bg-[#0e1117] cursor-zoom-in"
          >
            <StudioAssetMedia
              url={item.url}
              alt={item.name}
              fallbackAspect={fallbackAspect}
              className="w-full rounded"
            />
            <div className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[11px] px-1.5 py-0.5">
              {item.name}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                void handleRemove(idx)
              }}
              aria-label={t("creature.removeNameAria", { name: item.name })}
              className="absolute top-1 end-1 px-1.5 py-0.5 text-[11px] rounded bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-black/80"
            >
              {t("common.remove")}
            </button>
            <CoverButton label={t("common.preview")} onActivate={() => (() => setLightboxIndex(idx))()} />
          </div>
        ))}
        {trackedForBucket.map((j) => (
          <div
            key={j.jobId}
            className="aspect-square border border-[#1e293b] rounded bg-[#0e1117] flex flex-col items-center justify-center gap-2 text-[11px] text-slate-400"
          >
            <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
            <span className="truncate max-w-full px-2">{t("creature.generatingName", { name: j.name })}</span>
          </div>
        ))}
        {items.length === 0 && trackedForBucket.length === 0 && (
          <div className="col-span-full text-center text-[11px] text-slate-500 py-8 border border-dashed border-[#1e293b] rounded">
            {t("creature.noVariantsYet", { bucket: t(BUCKET_LABEL_KEY[tabKind]) })}
          </div>
        )}
      </div>

      {/* Preset chips */}
      <PresetChips
        presets={presets}
        createdNames={createdNames}
        busyNames={busyNames}
        disabled={disabled}
        onPick={(p) => void handlePresetClick(p)}
      />

      {/* Custom prompt */}
      <div className="flex gap-2">
        <input
          type="text"
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          placeholder={t("creature.customPromptPlaceholder")}
          disabled={disabled}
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
          className="px-4 py-2 text-[12px] rounded bg-cta hover:bg-cta-hover disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium"
        >
          {t("common.generate")}
        </button>
      </div>

      {/* Pose catalog browser — UNIQUE to the Poses tab (mirrors the object
          Materials catalog browser). Renders the @nodaro/shared POSES catalog
          grouped by PoseCategory. Picking fires generateCreatureAsset with
          assetType="custom" + userPrompt=label + seedPromptHint=catalog hint. */}
      {tabKind === "poses" && (
        <PoseCatalogBrowser disabled={disabled} onPick={handlePosePick} />
      )}

      <MultiImageLightbox
        items={items.map((i) => ({ url: i.url, alt: i.name }))}
        startIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pose catalog browser — sub-component. UNIQUE Poses-tab affordance.
// ---------------------------------------------------------------------------

interface PoseCatalogBrowserProps {
  readonly disabled: boolean
  readonly onPick: (poseId: string) => void | Promise<void>
}

export function PoseCatalogBrowser({ disabled, onPick }: PoseCatalogBrowserProps) {
  const t = useT()
  // The catalog as THIS deployment offers it — a pack may have removed or
  // reworded entries, and a pick here becomes a generation prompt directly.
  const POSES = useCuratedEntries("pose", BASE_POSES)
  // Pre-bucket the catalog by category once so the render path doesn't
  // iterate the full list per category section.
  const byCategory = useMemo(() => {
    const map = new Map<PoseCategory, typeof POSES[number][]>()
    for (const p of POSES) {
      const arr = map.get(p.category) ?? []
      arr.push(p)
      map.set(p.category, arr)
    }
    return map
  }, [POSES])

  return (
    <div
      data-testid="pose-catalog-browser"
      className="space-y-3 mt-2 pt-3 border-t border-[#1e293b]"
    >
      <h3 className="text-[11px] font-medium text-slate-300">
        {t("creature.browsePoseCatalog")}
      </h3>
      <p className="text-[11px] text-slate-500">
        {t("creature.poseCatalogHint")}
      </p>
      {POSE_CATEGORY_ORDER.map((category) => {
        const entries = byCategory.get(category) ?? []
        if (entries.length === 0) return null
        return (
          <div key={category}>
            <div className="text-[11px] uppercase tracking-widest text-slate-600 mb-1.5">
              {POSE_CATEGORY_LABELS[category]}
            </div>
            <div className="flex flex-wrap gap-2">
              {entries.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    void onPick(p.id)
                  }}
                  disabled={disabled}
                  title={p.description}
                  className="px-2.5 py-1 text-[11px] rounded bg-[#1a1d27] hover:bg-[#1e293b] border border-[#1e293b] text-slate-300 transition-transform active:scale-95 disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
