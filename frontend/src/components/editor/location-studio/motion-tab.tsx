import { CoverButton } from "@/components/ui/cover-button"
import { useEffect, useState } from "react"
import { Check, Loader2, Maximize2 } from "lucide-react"
import { toast } from "sonner"
import { LOCATION_ATMOSPHERE_PROVIDERS, type LocationAtmosphereProvider } from "@nodaro/shared/models"
import { LOCATION_PRESET_TO_CATALOG } from "@nodaro/shared/catalogs"
import { generateLocationMotion, removeLocationAsset } from "@/lib/api"
import { tx, useT } from "@/lib/i18n"
import { MultiImageLightbox } from "@/components/ui/multi-image-lightbox"
import { useLocalizedCatalog } from "@/hooks/use-localized-entry"
import { useLocationStudioJobs, type LocationStudioJobs } from "./use-location-studio-jobs"
import { presetState, lowerNameSet } from "../studio-shell/preset-state"
import type { LocationStudioState } from "./use-location-studio"
import type { LocationAssetItem, LocationNodeData } from "@/types/nodes"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/**
 * MotionTab — the 6th and final Location Studio tab. Produces atmosphere video
 * clips via the i2v provider chain (Kling family + Wan family + Seedance 2),
 * always anchored to the approved main image.
 *
 * Differs from `EnvironmentalAssetTab` (the workhorse for the 5 image-based
 * tabs — time of day, weather, seasons, angles, lighting) in three ways:
 *   1. Outputs are video assets — display via `<video preload="metadata">`
 *      with native controls. No autoplay (preserves network + battery).
 *   2. Provider picker: an i2v model dropdown sourced from
 *      `LOCATION_ATMOSPHERE_PROVIDERS` in `@nodaro/shared`. Defaults to
 *      `"kling"` (the route's Zod default).
 *   3. Source frame requirement: every i2v call needs a source image. When
 *      `sourceImageUrl` is empty we disable every interactive control, show
 *      a banner, and tooltip each disabled chip so the user understands why.
 *
 * Auto-attach: when `attachToLocationId` + `attachToColumn` + `attachName`
 * are set the worker appends `{name, url}` to the locations row's
 * `atmosphere_motions` JSONB column on job completion. The bucket is fixed
 * (`atmosphere_motions` — the column is determined route-side, not by the
 * caller, because locations only have one motion column).
 *
 * Save-before-gen (Q-8): `studio.ensureSavedBeforeGen()` resolves the
 * locations row id (saving on first generate when absent) before the API
 * call so the auto-attach path never silently no-ops.
 */
const MOTION_PRESETS = [
  "slow dolly-in",
  "slow pan-left",
  "slow pan-right",
  "push up",
  "drone fly-over",
  "gentle drift",
  "parallax",
  "static atmospheric",
] as const

interface MotionTabProps {
  readonly studio: LocationStudioState
}

export function MotionTab({ studio }: MotionTabProps) {
  const data = studio.stagedData
  const [customPrompt, setCustomPrompt] = useState("")
  const [provider, setProvider] = useState<LocationAtmosphereProvider>("kling")
  const jobs = useLocationStudioJobs([])
  // Localized labels for the 8 motion preset chips. The English preset string
  // is still the load-bearing value (sent as `motionPrompt` / `attachName` and
  // stored in the locations row). Localization only affects what we RENDER.
  // Pulls from the existing `camera-motions` picker catalog — same
  // translations users see in the camera-motion picker node.
  const { resolveLabel } = useLocalizedCatalog("camera-motions")

  // The worker appends to `atmosphere_motions` via `append_location_asset` —
  // nothing to patch locally. Canvas refresh happens on next save / modal reopen.
  useEffect(() => {
    jobs.onFailed((jobId, failed) => {
      // What a deployment's wallet said when it declined the job, beside the line (nothing for any other failure).
      toast.error(tx("studio.motionGenFailed", { id: jobId.slice(0, 8) }), ...walletOfferToastArgs(failed))
    })
  }, [jobs.onFailed])

  // `stagedData` starts null and is filled by an effect, so the gate opens
  // while mounted: the hooks that need the data live in the body, which mounts
  // only once it is there. The ones above stay here, so the in-flight jobs,
  // the typed prompt, the chosen provider and the catalog's labels do not
  // wait for it.
  if (!data) return null
  return (
    <MotionTabBody
      studio={studio}
      data={data}
      customPrompt={customPrompt}
      setCustomPrompt={setCustomPrompt}
      provider={provider}
      setProvider={setProvider}
      jobs={jobs}
      resolveLabel={resolveLabel}
    />
  )
}

interface MotionTabBodyProps extends MotionTabProps {
  readonly data: LocationNodeData
  readonly customPrompt: string
  readonly setCustomPrompt: (value: string) => void
  readonly provider: LocationAtmosphereProvider
  readonly setProvider: (value: LocationAtmosphereProvider) => void
  readonly jobs: LocationStudioJobs
  readonly resolveLabel: (id: string, englishLabel: string) => string
}

function MotionTabBody({
  studio,
  data,
  customPrompt,
  setCustomPrompt,
  provider,
  setProvider,
  jobs,
  resolveLabel,
}: MotionTabBodyProps) {
  const t = useT()
  const items: ReadonlyArray<LocationAssetItem> = data.atmosphereMotions ?? []
  const noSourceImage = !data.sourceImageUrl
  const disabled = studio.isApprovingMainImage || noSourceImage

  async function fireGen(motionPrompt: string): Promise<void> {
    if (!data) return
    if (!data.sourceImageUrl) {
      toast.error(tx("studio.approveMainImageFirst"))
      return
    }
    const trimmed = motionPrompt.slice(0, 200)
    // Optimistic "Generating…" card the instant the user clicks — before the
    // save + generate round-trips. The placeholder name MUST match the name
    // later passed to the real trackJob so the chip stays "creating" across the
    // swap. settleJob swaps it for the real job; abortJob drops it on failure.
    const tempId = jobs.beginJob("atmosphere_motions", trimmed)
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
      const result = await generateLocationMotion({
        motionPrompt,
        sourceImageUrl: data.sourceImageUrl,
        provider,
        name: data.locationName || "Location",
        category: data.category,
        style: data.style,
        canonicalDescription: data.canonicalDescription || undefined,
        attachToLocationId: locationDbId,
        attachToColumn: "atmosphere_motions",
        attachName: trimmed,
      })
      jobs.settleJob(tempId, result.jobId)
    } catch (e) {
      jobs.abortJob(tempId)
      // `generateLocationMotion` (apiJson) THROWS without toasting — surface the
      // backend message so the optimistic card doesn't vanish unexplained.
      toast.error(e instanceof Error ? e.message : tx("studio.generateMotionFailed"), ...walletOfferToastArgs(e))
    }
  }

  async function handlePresetClick(motionPrompt: string): Promise<void> {
    if (disabled) return
    await fireGen(motionPrompt)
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
    // route — the studio's UPDATE excludes the worker-owned atmosphere_motions
    // column, so a local-only delete reappears on reopen.
    studio.patch({ atmosphereMotions: next } as Partial<LocationNodeData>)
    const id = studio.stagedData?.locationDbId
    if (id && target) {
      try {
        await removeLocationAsset(id, { column: "atmosphere_motions", url: target.url })
      } catch {
        toast.error(tx("studio.deleteAssetFailed"))
      }
    }
  }

  // Phase 2 #10 — Bulk select + delete. Same shape as
  // EnvironmentalAssetTab; see that file for the rationale.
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
    studio.patch({ atmosphereMotions: remaining } as Partial<LocationNodeData>)
    clearSelection()
    const id = studio.stagedData?.locationDbId
    if (id && targets.length > 0) {
      const results = await Promise.allSettled(
        targets.map((t) =>
          removeLocationAsset(id, { column: "atmosphere_motions", url: t.url }),
        ),
      )
      if (results.some((r) => r.status === "rejected")) {
        toast.error(tx("studio.deleteSomeAssetsFailed"))
      }
    }
  }

  const trackedMotions = jobs.tracked.filter(
    (j) => j.assetType === "atmosphere_motions",
  )
  // Chip states: "created" once a clip of that name exists, "creating" while a
  // job (real or optimistic) is in flight. Lowercased for case-insensitive match.
  const createdNames = lowerNameSet(items)
  const busyNames = lowerNameSet(trackedMotions)
  const customDisabled = disabled || !customPrompt.trim()
  const presetTooltip = noSourceImage ? t("studio.approveMainImageFirst") : undefined

  // Phase 2 #11 — Search/filter. Same shape as EnvironmentalAssetTab: hide
  // input until the grid is large enough to need it. Filter items by name,
  // tracked placeholders by name, presets by both raw + localized label.
  const [searchQuery, setSearchQuery] = useState("")
  // Fullscreen viewer (videos): Enlarge to open; ←/→ navigate, Esc closes.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const q = searchQuery.trim().toLowerCase()
  const visibleItems = q
    ? items.filter((i) => i.name.toLowerCase().includes(q))
    : items
  const visiblePresets = q
    ? MOTION_PRESETS.filter((p) => {
        const label = resolveLabel(LOCATION_PRESET_TO_CATALOG[p]?.entryId ?? p, p)
        return p.toLowerCase().includes(q) || label.toLowerCase().includes(q)
      })
    : MOTION_PRESETS
  const visibleTracked = q
    ? trackedMotions.filter((j) => j.name.toLowerCase().includes(q))
    : trackedMotions
  const totalCount = items.length + trackedMotions.length + MOTION_PRESETS.length
  const showSearch = totalCount > 10
  const zeroResults =
    q.length > 0 &&
    visibleItems.length === 0 &&
    visibleTracked.length === 0 &&
    visiblePresets.length === 0

  return (
    <div className="space-y-4 max-w-4xl">
      <h2 className="text-[12px] font-medium text-slate-300">
        🎬 {t("studio.atmosphereMotionClips")}
      </h2>

      {noSourceImage && (
        <div
          role="note"
          className="bg-[#1a1d27] border border-[#1e293b] text-slate-300 p-3 rounded text-[11px]"
        >
          {t("studio.approveFirstNeedsSource")}
        </div>
      )}

      {showSearch && (
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("studio.searchAtmosphereMotionsPh")}
            aria-label={t("studio.searchAtmosphereMotions")}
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

      {/* Phase 2 #10 — Bulk action bar. Same shape as EnvironmentalAssetTab. */}
      {isSelectionMode && (
        <div
          role="toolbar"
          aria-label={t("studio.bulkActions")}
          className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-[#1a1d27] border border-[#1e293b] text-[11px] text-slate-300"
        >
          <span>{t("studio.nSelected", { n: selectedIdx.size })}</span>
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

      {/* Asset grid — video cards + in-flight placeholders */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {visibleItems.map((item) => {
          const originalIdx = items.indexOf(item)
          const isSelected = selectedIdx.has(originalIdx)
          return (
            <div
              key={`${item.url}-${originalIdx}`}
              data-testid={`motion-card-${originalIdx}`}
              // The mouse's way in; in selection mode the keyboard's and a
              // screen reader's is the CoverButton below, so the card itself
              // is no control.
              role="presentation"
              onClick={(e) => {
                if (isSelectionMode) {
                  e.preventDefault()
                  toggleSelected(originalIdx)
                }
              }}
              className={
                "relative group aspect-video border rounded overflow-hidden bg-[#0e1117] "
                + (isSelected
                  ? "border-[#22d3ee] ring-2 ring-[#22d3ee] cursor-pointer"
                  : "border-[#1e293b] " + (isSelectionMode ? "cursor-pointer" : ""))
              }
            >
              {/* eslint-disable-next-line jsx-a11y/media-has-caption -- an atmosphere motion generated from the location's image; no captions exist for it */}
              <video
                src={item.url}
                preload="metadata"
                controls
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[11px] px-1.5 py-0.5 pointer-events-none">
                {item.name}
              </div>
              {/* Phase 2 #10 — selection checkbox. */}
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
                  "absolute top-1 start-1 size-4 accent-[#22d3ee] cursor-pointer z-10 "
                  + (isSelectionMode ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")
                }
              />
              {!isSelectionMode && (
                <div className="absolute top-1 end-1 flex gap-1 opacity-0 group-hover:opacity-100 has-[:focus-visible]:opacity-100 z-10">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setLightboxIndex(visibleItems.indexOf(item))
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
                      void handleRemove(originalIdx)
                    }}
                    aria-label={t("cfgshared.removeModel", { name: item.name })}
                    className="px-1.5 py-0.5 text-[11px] rounded bg-black/60 text-white hover:bg-black/80"
                  >
                    {t("common.remove")}
                  </button>
                </div>
              )}
              {/* The card only does something in selection mode; then this is its
                  keyboard control, saying whether the card is picked. It takes no
                  pointer events, so the video's own controls stay usable. */}
              {isSelectionMode && (
                <CoverButton label={t("common.select")} pressed={isSelected} onActivate={() => toggleSelected(originalIdx)} />
              )}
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
        {!q && items.length === 0 && trackedMotions.length === 0 && (
          <div className="col-span-full text-center text-[11px] text-slate-500 py-8 border border-dashed border-[#1e293b] rounded">
            {t("studio.noAtmosphereMotionsYet")}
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

      {/* Provider picker */}
      <div className="flex items-center gap-2">
        <label htmlFor="motion-provider" className="text-[12px] text-slate-300">
          {t("studio.providerColon")}
        </label>
        <select
          id="motion-provider"
          value={provider}
          onChange={(e) =>
            setProvider(e.target.value as LocationAtmosphereProvider)
          }
          disabled={disabled}
          className="px-2 py-1 text-[12px] bg-[#1a1d27] border border-[#1e293b] rounded text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {LOCATION_ATMOSPHERE_PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {/* Preset chips. Renders its own bar (not the shared `<PresetChips>`)
          because each chip shows a LOCALIZED label and the row is
          search-filtered (`visiblePresets`). Chip state comes from the SAME
          `presetState` helper PresetChips uses, so spinner/✓/disabled + press
          feedback stay in lockstep. When the whole bar is disabled (no source
          image) the title stays `presetTooltip` so the "why" tooltip shows. */}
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
                  ? presetTooltip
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
        items={visibleItems.map((i) => ({ url: i.url, alt: i.name, kind: "video" as const }))}
        startIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  )
}
