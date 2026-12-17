import { CoverButton } from "@/components/ui/cover-button"
import { useEffect, useState } from "react"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { LOCATION_BUCKET_TO_CATALOG_ID, LOCATION_PRESET_TO_CATALOG } from "@nodaro/shared/catalogs"
import { generateLocationAsset, removeLocationAsset } from "@/lib/api"
import { tx, useT, type MessageKey } from "@/lib/i18n"
import { MultiImageLightbox } from "@/components/ui/multi-image-lightbox"
import { useLocalizedCatalog } from "@/hooks/use-localized-entry"
import { useLocationStudioJobs, type LocationStudioJobs } from "./use-location-studio-jobs"
import { presetState, lowerNameSet } from "../studio-shell/preset-state"
import type { LocationStudioState } from "./use-location-studio"
import type { LocationAssetItem, LocationNodeData } from "@/types/nodes"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/**
 * Shared workhorse for the 5 environmental asset tabs — Time of Day, Weather,
 * Seasons, Angles, Lighting. Each thin wrapper (see `time-of-day-tab.tsx` etc.)
 * imports this component and passes the bucket name, preset list, asset-type
 * enum value, and label.
 *
 * Layout (matches PR-1 Appearance tab conventions):
 *  - Header row: title + "Generate All" button.
 *  - Asset grid: existing items (with hover ✕ remove) followed by in-flight
 *    placeholder cards from `useLocationStudioJobs.tracked` filtered to this
 *    bucket. Empty-state copy when both are zero.
 *  - Preset chip row: clickable buttons that fire `generateLocationAsset` with
 *    the configured `bucketName` (used as both the route's `assetType` and
 *  - Custom prompt input: free-form text that fires `assetType: "custom"`
 *    with the typed text as both `variant` and `userPrompt` (the route's
 *    `buildVariantPrompt` prefers `userPrompt` for the custom path so the
 *    long-form user description wins over the short variant literal).
 *
 * Auto-attach: when `attachToLocationId` + `attachToColumn` + `attachName`
 * are all set, the worker appends the produced asset onto the location row's
 * JSONB column via `append_location_asset` RPC at job-completion time. The
 * frontend doesn't need to manually patch `stagedData.<bucket>` — the studio
 * refresh path on next open / next save round-trip will pull the new entry
 * from the canonical row. The in-flight placeholder gives the user a visual
 * acknowledgment until that round-trip completes.
 *
 * Save-before-gen (Q-8): `studio.ensureSavedBeforeGen()` is awaited BEFORE
 * the `generateLocationAsset` call so we never enqueue a job whose
 * `attachToLocationId` is empty — the worker would silently skip the attach
 * step in that case, the asset would land in R2 but never appear on the row.
 */
export type LocationEnvironmentalBucket =
  | "timeOfDay"
  | "weather"
  | "seasons"
  | "angles"
  | "lighting"

export type LocationEnvironmentalColumn =
  | "time_of_day"
  | "weather"
  | "seasons"
  | "angles"
  | "lighting"

const BUCKET_TO_COLUMN: Record<LocationEnvironmentalBucket, LocationEnvironmentalColumn> = {
  timeOfDay: "time_of_day",
  weather: "weather",
  seasons: "seasons",
  angles: "angles",
  lighting: "lighting",
}

const BUCKET_LABEL: Record<LocationEnvironmentalBucket, MessageKey> = {
  timeOfDay: "studio.bucketTimeOfDay",
  weather: "studio.bucketWeather",
  seasons: "studio.bucketSeasons",
  angles: "studio.bucketAngles",
  lighting: "studio.bucketLighting",
}

interface EnvironmentalAssetTabProps {
  readonly studio: LocationStudioState
  readonly bucketName: LocationEnvironmentalBucket
  readonly presets: readonly string[]
  readonly iconLabel: string
}

export function EnvironmentalAssetTab({
  studio,
  bucketName,
  presets,
  iconLabel,
}: EnvironmentalAssetTabProps) {
  const data = studio.stagedData
  const [customPrompt, setCustomPrompt] = useState("")
  const jobs = useLocationStudioJobs([])
  // Localized labels for preset chips. The English preset string is still the
  // load-bearing value (sent as `variant` / `attachName` to the API + stored
  // in the locations row). Localization only affects what we RENDER. Each
  // location-studio bucket maps to ONE canonical picker catalog
  // (lighting / atmosphere / framing / seasons) so the location studio
  // reuses the same translations that the camera-motion / framing / lighting
  // picker nodes already ship — no parallel `location-variants` catalog.
  const catalogId = LOCATION_BUCKET_TO_CATALOG_ID[bucketName]
  const { resolveLabel } = useLocalizedCatalog(catalogId)

  // The worker appends the asset to the location row's bucket via
  // `append_location_asset` — nothing to patch here. The tracked placeholder
  // drops on resolve; on next modal save/reopen the canonical row refreshes.
  // Only the failure toast is wired so users see if a chip click no-ops.
  useEffect(() => {
    jobs.onFailed((jobId, failed) => {
      // What a deployment's wallet said when it declined the job, beside the line (nothing for any other failure).
      toast.error(tx("studio.genFailedId", { id: jobId.slice(0, 8) }), ...walletOfferToastArgs(failed))
    })
  }, [jobs.onFailed])

  // `stagedData` starts null and is filled by an effect, so the gate opens
  // while mounted: the hooks that need the data live in the body, which mounts
  // only once it is there. The ones above stay here, so the in-flight jobs,
  // the typed prompt and the catalog's labels do not wait for it.
  if (!data) return null
  return (
    <EnvironmentalAssetBody
      studio={studio}
      bucketName={bucketName}
      presets={presets}
      iconLabel={iconLabel}
      data={data}
      customPrompt={customPrompt}
      setCustomPrompt={setCustomPrompt}
      jobs={jobs}
      resolveLabel={resolveLabel}
    />
  )
}

interface EnvironmentalAssetBodyProps extends EnvironmentalAssetTabProps {
  readonly data: LocationNodeData
  readonly customPrompt: string
  readonly setCustomPrompt: (value: string) => void
  readonly jobs: LocationStudioJobs
  readonly resolveLabel: (id: string, englishLabel: string) => string
}

function EnvironmentalAssetBody({
  studio,
  bucketName,
  presets,
  iconLabel,
  data,
  customPrompt,
  setCustomPrompt,
  jobs,
  resolveLabel,
}: EnvironmentalAssetBodyProps) {
  const t = useT()
  const items: ReadonlyArray<LocationAssetItem> =
    ((data as unknown as Record<LocationEnvironmentalBucket, LocationAssetItem[] | undefined>)[
      bucketName
    ] ?? []) as ReadonlyArray<LocationAssetItem>

  const disabled = studio.isApprovingMainImage

  async function fireGen(variant: string, isCustom: boolean): Promise<void> {
    if (!data) return
    const trimmedVariant = isCustom ? variant.slice(0, 100) : variant
    // Optimistic "Generating…" card the instant the user clicks — before the
    // save + generate round-trips. The placeholder name MUST match the name
    // later passed to the real trackJob so the chip stays "creating" across the
    // swap. settleJob swaps it for the real job; abortJob drops it on failure.
    const tempId = jobs.beginJob(bucketName, trimmedVariant)
    // `ensureSavedBeforeGen` (saveStaged) toasts its OWN failure ("Save failed"
    // / 409 reload), so bail quietly on a save error to avoid a double-toast.
    let locationDbId: string
    try {
      locationDbId = await studio.ensureSavedBeforeGen()
    } catch {
      jobs.abortJob(tempId)
      return
    }
    try {
      const result = await generateLocationAsset({
        assetType: isCustom ? "custom" : bucketName,
        variant: trimmedVariant,
        userPrompt: isCustom ? variant : undefined,
        name: data.locationName || "Location",
        category: data.category,
        style: data.style,
        // Pass main image as the source only when the user has style-lock on —
        // the worker uses it to anchor the variant to the approved look. When
        // style-lock is off, the worker falls back to text-only generation.
        sourceImageUrl: data.styleLock && data.sourceImageUrl ? data.sourceImageUrl : undefined,
        attachToLocationId: locationDbId,
        attachToColumn: BUCKET_TO_COLUMN[bucketName],
        attachName: trimmedVariant,
      })
      jobs.settleJob(tempId, result.jobId)
    } catch (e) {
      jobs.abortJob(tempId)
      // `generateLocationAsset` (apiJson) THROWS without toasting — surface the
      // backend message so the optimistic card doesn't vanish unexplained. This
      // silent swallow is exactly what hid the "Sunset Boat" style-enum 400.
      toast.error(e instanceof Error ? e.message : tx("studio.generateVariantFailed"), ...walletOfferToastArgs(e))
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
      toast.info(tx("studio.allPresetsGenerated"))
      return
    }
    if (missing.length >= 4) {
      if (!window.confirm(tx("studio.confirmQueueJobs", { n: missing.length }))) return
    }
    for (const variant of missing) {
      // Sequential so we don't blast N parallel POSTs at once. The orchestrator
      // / worker happily parallelizes downstream; the throttle here is just
      // about giving the credit reservation path a moment to settle.
      // eslint-disable-next-line no-await-in-loop -- intentional sequential
      await fireGen(variant, false)
    }
  }

  async function handleCustom(): Promise<void> {
    if (disabled) return
    const trimmed = customPrompt.trim()
    if (!trimmed) return
    if (trimmed.length > 2000) {
      toast.error(tx("studio.customPromptTooLong"))
      return
    }
    await fireGen(trimmed, true)
    setCustomPrompt("")
  }

  async function handleRemove(idx: number): Promise<void> {
    const target = items[idx]
    const next = items.filter((_, i) => i !== idx)
    // Optimistically mutate just this bucket on the staged data so the UX
    // stays snappy. Cast through Partial so TypeScript accepts the dynamic key
    // — every bucket name in the registry maps to a LocationAssetItem[] on
    // LocationNodeData.
    studio.patch({ [bucketName]: next } as Partial<LocationNodeData>)
    // Persist the removal. The studio's UPDATE deliberately excludes these
    // worker-owned bucket columns, so a local-only patch never reaches the DB
    // and the asset reappears on reopen. The remove-asset route is the
    // authoritative atomic removal. On failure, surface a toast (do NOT
    // silently swallow) so the user knows the row is out of sync.
    const id = studio.stagedData?.locationDbId
    if (id && target) {
      try {
        await removeLocationAsset(id, { column: BUCKET_TO_COLUMN[bucketName], url: target.url })
      } catch {
        toast.error(tx("studio.deleteAssetFailed"))
      }
    }
  }

  // Phase 2 #10 — Bulk asset operations. The Set tracks selected items by
  // their ORIGINAL index in the unfiltered `items` array so search filtering
  // doesn't desync the selection. Multi-select shows a checkbox overlay on
  // every card (always visible, not just on hover) once at least one card
  // is selected; the floating action bar at the top of the grid offers
  // "Delete N" + "Cancel". `mark-favorite` and `export-zip` are deferred —
  // delete-all is the most-asked-for action.
  const [selectedIdx, setSelectedIdx] = useState<ReadonlySet<number>>(new Set())
  const isSelectionMode = selectedIdx.size > 0

  function toggleSelected(idx: number) {
    setSelectedIdx((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) {
        next.delete(idx)
      } else {
        next.add(idx)
      }
      return next
    })
  }

  function clearSelection() {
    setSelectedIdx(new Set())
  }

  async function handleBulkDelete(): Promise<void> {
    if (selectedIdx.size === 0) return
    // Capture the URLs to remove BEFORE clearing the selection / filtering.
    const targets = items.filter((_, i) => selectedIdx.has(i))
    const remaining = items.filter((_, i) => !selectedIdx.has(i))
    studio.patch({ [bucketName]: remaining } as Partial<LocationNodeData>)
    clearSelection()
    // Persist each removal (see handleRemove for why a local patch isn't
    // enough). Fire them in parallel; toast once if any failed.
    const id = studio.stagedData?.locationDbId
    if (id && targets.length > 0) {
      const results = await Promise.allSettled(
        targets.map((t) =>
          removeLocationAsset(id, { column: BUCKET_TO_COLUMN[bucketName], url: t.url }),
        ),
      )
      if (results.some((r) => r.status === "rejected")) {
        toast.error(tx("studio.deleteSomeAssetsFailed"))
      }
    }
  }

  const trackedForBucket = jobs.tracked.filter((j) => j.assetType === bucketName)
  // Chip states: "created" once an asset of that name exists, "creating" while
  // a job (real or optimistic) is in flight. Lowercased for case-insensitive
  // match (preset literals vs stored item/job names may differ in case).
  const createdNames = lowerNameSet(items)
  const busyNames = lowerNameSet(trackedForBucket)
  const customDisabled = disabled || !customPrompt.trim()

  // Phase 2 #11 — Search/filter. Show the input only when the combined count
  // (items + tracked placeholders + presets) exceeds a small threshold so we
  // don't clutter sparse grids. The query filters items by `item.name`,
  // tracked placeholders by `j.name`, and preset chips by BOTH the raw preset
  // literal AND the resolved localized label (so a French user typing
  // "néon" still finds the canonical "neon" preset chip).
  const [searchQuery, setSearchQuery] = useState("")
  // Fullscreen viewer: click an asset to open; ←/→ navigate, Esc closes.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const q = searchQuery.trim().toLowerCase()
  const visibleItems = q
    ? items.filter((i) => i.name.toLowerCase().includes(q))
    : items
  const visiblePresets = q
    ? presets.filter((p) => {
        const label = resolveLabel(LOCATION_PRESET_TO_CATALOG[p]?.entryId ?? p, p)
        return p.toLowerCase().includes(q) || label.toLowerCase().includes(q)
      })
    : presets
  const visibleTracked = q
    ? trackedForBucket.filter((j) => j.name.toLowerCase().includes(q))
    : trackedForBucket
  const totalCount = items.length + trackedForBucket.length + presets.length
  const showSearch = totalCount > 10
  const zeroResults =
    q.length > 0 &&
    visibleItems.length === 0 &&
    visibleTracked.length === 0 &&
    visiblePresets.length === 0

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
          {t("studio.generateAll")}
        </button>
      </div>

      {showSearch && (
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("studio.searchBucketPh", { bucket: t(BUCKET_LABEL[bucketName]) })}
            aria-label={t("studio.searchBucketAria", { bucket: t(BUCKET_LABEL[bucketName]) })}
            className="flex-1 px-3 py-1.5 text-[11px] bg-[#1a1d27] border border-[#1e293b] rounded text-slate-200 placeholder:text-slate-600"
          />
          {q && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="text-[11px] text-slate-400 hover:text-slate-200"
            >
              {t("common.clear")}
            </button>
          )}
        </div>
      )}

      {/* Phase 2 #10 — Bulk action bar. Appears only when at least one card
          is selected. The Delete button is destructive, so it gets the same
          rose treatment as other destructive UI in the editor. */}
      {isSelectionMode && (
        <div
          role="toolbar"
          aria-label={t("studio.bulkActions")}
          className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-[#1a1d27] border border-[#1e293b] text-[11px] text-slate-300"
        >
          <span>
            {t("studio.nSelected", { n: selectedIdx.size })}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={clearSelection}
              className="px-2 py-1 rounded text-slate-400 hover:bg-[#1e293b] hover:text-slate-200"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void handleBulkDelete()}
              className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium"
            >
              {t("studio.deleteN", { n: selectedIdx.size })}
            </button>
          </div>
        </div>
      )}

      {/* Asset grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {visibleItems.map((item) => {
          // We need the index from the ORIGINAL items array so handleRemove
          // patches the correct entry — filtering changes positional indices.
          const originalIdx = items.indexOf(item)
          const isSelected = selectedIdx.has(originalIdx)
          return (
            <div
              key={`${item.url}-${originalIdx}`}
              // The mouse's way in; the keyboard's and a screen reader's is
              // the CoverButton below, so the card itself is no control.
              role="presentation"
              onClick={(e) => {
                // In selection mode, clicking anywhere on the card toggles
                // selection. Outside selection mode a click opens the asset in
                // the fullscreen lightbox (←/→ to navigate, Esc to close).
                if (isSelectionMode) {
                  e.preventDefault()
                  toggleSelected(originalIdx)
                } else {
                  setLightboxIndex(visibleItems.indexOf(item))
                }
              }}
              className={
                "relative group aspect-video border rounded overflow-hidden bg-[#0e1117] "
                + (isSelected
                  ? "border-[#22d3ee] ring-2 ring-[#22d3ee] cursor-pointer"
                  : "border-[#1e293b] " + (isSelectionMode ? "cursor-pointer" : "cursor-zoom-in"))
              }
            >
              <img
                src={item.url}
                alt={item.name}
                loading="lazy"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[11px] px-1.5 py-0.5">
                {item.name}
              </div>
              {/* Phase 2 #10 — selection checkbox. Always visible when at
                  least one card is already selected; otherwise opacity-0 so
                  it only appears on hover. Stops propagation so the card-
                  level click handler doesn't double-fire. */}
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) => {
                  e.stopPropagation()
                  toggleSelected(originalIdx)
                }}
                onClick={(e) => e.stopPropagation()}
                aria-label={t("studio.selectNamed", { name: item.name })}
                className={
                  "absolute top-1 start-1 size-4 accent-[#22d3ee] cursor-pointer "
                  + (isSelectionMode ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")
                }
              />
              {!isSelectionMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleRemove(originalIdx)
                  }}
                  aria-label={t("cfgshared.removeModel", { name: item.name })}
                  className="absolute top-1 end-1 px-1.5 py-0.5 text-[11px] rounded bg-black/60 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/80"
                >
                  {t("common.remove")}
                </button>
              )}
              {/* In selection mode it toggles the card and says whether it is picked. */}
              <CoverButton
                label={t(isSelectionMode ? "common.select" : "common.preview")}
                pressed={isSelectionMode ? isSelected : undefined}
                onActivate={() => (isSelectionMode ? toggleSelected(originalIdx) : setLightboxIndex(visibleItems.indexOf(item)))}
              />
            </div>
          )
        })}
        {visibleTracked.map((j) => (
          <div
            key={j.jobId}
            className="aspect-video border border-[#1e293b] rounded bg-[#0e1117] flex flex-col items-center justify-center gap-2 text-[11px] text-slate-400"
          >
            <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
            <span className="truncate max-w-full px-2">{t("studio.generatingName", { name: j.name })}</span>
          </div>
        ))}
        {!q && items.length === 0 && trackedForBucket.length === 0 && (
          <div className="col-span-full text-center text-[11px] text-slate-500 py-8 border border-dashed border-[#1e293b] rounded">
            {t("studio.noVariantsYet", { bucket: t(BUCKET_LABEL[bucketName]) })}
          </div>
        )}
        {zeroResults && (
          <div className="col-span-full text-center text-[11px] text-slate-500 py-6 border border-dashed border-[#1e293b] rounded">
            {t("studio.noMatchesFor", { q: searchQuery.trim() })}{" "}
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="text-pink-400 hover:underline"
            >
              {t("common.clear")}
            </button>
          </div>
        )}
      </div>

      {/* Preset chips. Location renders its own bar (not the shared
          `<PresetChips>`) because each chip shows a LOCALIZED label and the
          row is search-filtered (`visiblePresets`) — neither of which the
          shared component supports. It derives chip state from the SAME
          `presetState` helper PresetChips uses, so the look + behavior
          (spinner/✓/disabled, press feedback) stay in lockstep. */}
      <div className="flex flex-wrap gap-2">
        {visiblePresets.map((p) => {
          const st = presetState(p, createdNames, busyNames)
          const inactive = st !== "idle"
          const label = resolveLabel(LOCATION_PRESET_TO_CATALOG[p]?.entryId ?? p, p)
          return (
            <button
              key={p}
              type="button"
              data-state={st}
              disabled={disabled || inactive}
              title={
                disabled
                  ? undefined
                  : st === "created"
                    ? t("studio.presetAlreadyGenerated", { name: label })
                    : st === "creating"
                      ? t("studio.presetGenerating", { name: label })
                      : t("studio.generateNamed", { name: label })
              }
              onClick={() => handlePresetClick(p)}
              className="px-3 py-1 text-[11px] rounded bg-[#1a1d27] hover:bg-[#1e293b] border border-[#1e293b] text-slate-300 inline-flex items-center gap-1.5 transition-transform active:scale-95 disabled:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed data-[state=created]:text-emerald-300/80 data-[state=created]:border-emerald-700/40"
            >
              {st === "creating" && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
              {st === "created" && <Check className="w-2.5 h-2.5" />}
              {label}
            </button>
          )
        })}
      </div>

      {/* Custom prompt */}
      <div className="flex gap-2">
        <input
          type="text"
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          placeholder={t("studio.customPromptPh")}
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

      <MultiImageLightbox
        items={visibleItems.map((i) => ({ url: i.url, alt: i.name }))}
        startIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  )
}
