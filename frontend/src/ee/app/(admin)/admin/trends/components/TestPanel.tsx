// Test the SAVED draft: fill its slots with pictures and run a 4 s preview or
// the full clip, billed to the admin's own account at the price users pay.
// The runs of this trend by admin accounts are listed below with their result,
// status and inputs; a finished full-length one can become an example, and
// any one's composed engine prompt can be opened (admins only, never users),
// with a Full / 4 s preview switch: the engine prompt of the mode the run ran
// in, and the trend's own prompt parts for either (a preview run sends the
// preview's own role names, reference lines, pre and trend prompts, each
// falling back to the full run's). "Steps" opens what its preparation steps
// made (labels, layouts, sheets, an LLM-written prompt, the scene text).
// Every chip of every slot can be set here, the ones hidden from people too,
// so each variant can be tried before choosing what people see.
//
// "Copy inputs" fills the form with a run's pictures, chips, preview,
// resolution, draft and details, to make another run close to it — the run is
// started with Run test as always, against the saved draft. "Delete" removes a
// run and its media after a confirmation (not while it is running).
//
// The sizes: the ones the saved draft's engine makes (480p, 720p, 1080p on
// Prism; 720p, 1080p on Pulse), a draft only at Prism's 480p, as before; where
// this environment's engine reads trend runs by the size delivered, the
// server's `runSizes` instead (the sizes a run is delivered at, 4K among them),
// and Draft a switch of its own: the engine's 480p take whatever the sizes, so
// the size buttons step aside while it is on.

import { useId, useRef, useState } from "react"
import { Copy, Eye, Link2, ListChecks, Loader2, Maximize2, Play, Sparkles, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { CAST_SWAP_RESOLUTIONS_BY_ENGINE, castSwapEngineFrom, castSwapEngineOfRun, castSwapEngineHasDraft } from "@nodaro/shared/models"
import type {
  AdminTrendEngine,
  AdminTrendPromptMode,
  AdminTrendPromptPart,
  AdminTrendPromptParts,
  AdminTrendRun,
  AdminTrendSlot,
  TrendChipKey,
  TrendChoice,
  TrendResolution,
  TrendRunSize,
  TrendTestRunRequest,
} from "@/lib/api"
import {
  isTrendRunInFlight,
  useDeleteTrendTestRun,
  useStartTrendTestRun,
  useTrendRunPrompt,
  useTrendTestRuns,
} from "@/ee/hooks/queries/use-admin-queries"
import { CHIPS_BY_KIND, CHIP_LABELS, MAX_IMAGES_PER_SLOT, shownChips, type PreviewClipStatus } from "../model"
import { MediaPicker } from "./MediaPicker"
import { trendRunCreditLine } from "../../jobs/admin-job-credits"
import { uploadLocalFile } from "./uploads"
import { StepsDialog } from "./StepsDialog"

type ChipChoices = Partial<Record<TrendChipKey, TrendChoice>>

const CHOICE_LABELS: Readonly<Record<TrendChoice, string>> = { new: "New", original: "Keep original" }

/** The value a chip runs with when the test leaves it alone: the slot's, else New. */
const slotValue = (s: AdminTrendSlot, chip: TrendChipKey): TrendChoice => s.defaults?.[chip] ?? "new"

interface Props {
  readonly trendId: string
  /** The SAVED draft's slots: a test run runs what is saved. */
  readonly slots: AdminTrendSlot[]
  readonly hasPreview: boolean
  /**
   * The SAVED draft's preview input clip: `"current"` = a preview run edits
   * the prepared clip (on an engine that takes one); else it cuts the window
   * from the source itself. Absent (an older caller): nothing is said.
   */
  readonly previewInput?: PreviewClipStatus
  /** The SAVED draft's engine: its resolutions are offered, and a draft only where it has one. */
  readonly engine: AdminTrendEngine
  /** The SAVED draft runs on its engine's Flash choice: no draft. */
  readonly flash?: boolean
  /**
   * The sizes a test run may ask for where this environment's engine reads trend runs by the size delivered
   * (the server's `runSizes`); absent: the sizes the saved draft's engine makes, as before.
   */
  readonly runSizes?: { readonly resolutions: readonly TrendRunSize[]; readonly delivered: true }
  /** Unsaved edits: a run would not test them, so it waits for a save. */
  readonly dirty: boolean
  readonly promotingId: string | null
  readonly onPromote: (jobId: string) => void
}

/** A size in words: "4K" for "4k". */
const sizeLabel = (size: string): string => (size === "4k" ? "4K" : size)

export function TestPanel({ trendId, slots, hasPreview, previewInput, engine, flash, runSizes, dirty, promotingId, onPromote }: Props) {
  const delivered = runSizes?.delivered === true && runSizes.resolutions.length > 0
  const resolutions: readonly TrendRunSize[] = delivered ? runSizes!.resolutions : (CAST_SWAP_RESOLUTIONS_BY_ENGINE[engine] as readonly TrendResolution[])
  const hasDraft = castSwapEngineHasDraft(engine) && flash !== true
  const start = useStartTrendTestRun(trendId)
  const runs = useTrendTestRuns(trendId)
  const [images, setImages] = useState<Record<string, string[]>>({})
  const [chips, setChips] = useState<Record<string, ChipChoices>>({})
  const [uploadingKey, setUploadingKey] = useState<string | null>(null)
  const [preview, setPreview] = useState(true)
  const [picked, setResolution] = useState<TrendRunSize>(resolutions[0]!)
  // A resolution the saved engine does not render (it changed since) falls back to its default.
  const resolution = resolutions.includes(picked) ? picked : resolutions[0]!
  // A Prism 480p test runs plain, like a user's default run; the switch makes it a draft. Read by the size delivered,
  // the draft is the engine's 480p take whatever size is picked.
  const [draft, setDraft] = useState(false)
  const draftable = hasDraft && (delivered || resolution === "480p")
  const draftOn = draftable && draft
  const [details, setDetails] = useState("")
  const [promptOf, setPromptOf] = useState<{ jobId: string; runMode: AdminTrendPromptMode } | null>(null)
  const [stepsOf, setStepsOf] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<AdminTrendRun | null>(null)
  const remove = useDeleteTrendTestRun(trendId)
  const formTop = useRef<HTMLDivElement>(null)
  const fieldId = useId()

  /** The form set to `r`'s inputs, by slot key; a slot it filled from an example or a default stays empty. */
  const copyInputs = (r: AdminTrendRun) => {
    const bySlot = new Map(r.slots.map((x) => [x.key, x]))
    const nextImages: Record<string, string[]> = {}
    const nextChips: Record<string, ChipChoices> = {}
    for (const s of slots) {
      const used = bySlot.get(s.key)
      if (!used) continue
      if (!used.fromExample && !used.fromDefault && used.images.length > 0) nextImages[s.key] = used.images.slice(0, MAX_IMAGES_PER_SLOT)
      const set = Object.fromEntries(CHIPS_BY_KIND[s.kind].filter((c) => used[c]).map((c) => [c, used[c]])) as ChipChoices
      if (Object.keys(set).length > 0) nextChips[s.key] = set
    }
    setImages(nextImages)
    setChips(nextChips)
    setPreview(r.preview)
    if ((resolutions as readonly string[]).includes(r.resolution)) setResolution(r.resolution as TrendRunSize)
    setDraft(r.draft)
    setDetails(r.details ?? "")
    const gone = r.slots.filter((x) => !slots.some((s) => s.key === x.key)).map((x) => x.label || x.key)
    toast.success(
      gone.length > 0
        ? `Inputs copied. Not in the saved draft any more: ${gone.join(", ")}.`
        : "Inputs copied. Change what you want, then Run test.",
    )
    formTop.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const confirmDelete = () => {
    if (!deleting) return
    remove.mutate(deleting.jobId, {
      onSuccess: () => {
        toast.success("Run deleted")
        setDeleting(null)
      },
      onError: (err: Error) => toast.error(err.message),
    })
  }

  const add = (key: string, urls: string[]) =>
    setImages((m) => ({ ...m, [key]: [...(m[key] ?? []), ...urls].slice(0, MAX_IMAGES_PER_SLOT) }))
  const fromFiles = async (key: string, files: File[]) => {
    setUploadingKey(key)
    try {
      for (const f of files.slice(0, MAX_IMAGES_PER_SLOT)) add(key, [await uploadLocalFile(f)])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploadingKey(null)
    }
  }

  const missingRequired = slots.filter((s) => s.required && !(images[s.key]?.length ?? 0))
  const canRun = !dirty && slots.length > 0 && missingRequired.length === 0 && !start.isPending

  const setChip = (key: string, chip: TrendChipKey, v: TrendChoice | "slot") =>
    setChips((m) => {
      const next: ChipChoices = { ...m[key] }
      if (v === "slot") delete next[chip]
      else next[chip] = v
      return { ...m, [key]: next }
    })
  /** The chips the admin set on this slot, only its kind's own. */
  const chipsOf = (s: AdminTrendSlot): ChipChoices => {
    const set = chips[s.key] ?? {}
    return Object.fromEntries(CHIPS_BY_KIND[s.kind].filter((c) => set[c]).map((c) => [c, set[c]]))
  }

  const run = () => {
    const body: TrendTestRunRequest = {
      slots: Object.fromEntries(
        slots
          .map((s) => {
            const list = images[s.key] ?? []
            const set = chipsOf(s)
            return [s.key, { ...(list.length > 0 ? { images: list } : {}), ...set }] as const
          })
          .filter(([, entry]) => Object.keys(entry).length > 0),
      ),
      preview: hasPreview && preview,
      // A draft read by the size delivered sends no size: it is the engine's 480p take.
      ...(delivered && draftOn ? {} : { resolution }),
      ...(draftable ? { draft } : {}),
      ...(details.trim() ? { details: details.trim() } : {}),
    }
    start.mutate(body, {
      onSuccess: () => toast.success("Test run started. It shows below when it is done."),
      onError: (err: Error) => toast.error(err.message),
    })
  }

  return (
    <div ref={formTop} className="flex scroll-mt-4 flex-col gap-4">
      {slots.length === 0 ? (
        <p className="text-sm text-muted-foreground">Save a draft with slots to test it.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {slots.map((s) => {
            const list = images[s.key] ?? []
            return (
              <div key={s.key} className="flex flex-col gap-2 rounded-md border p-3">
                <div className="text-sm font-medium">
                  {s.label.en || s.key} <span className="font-normal text-muted-foreground">· {s.kind}{s.required ? " · required" : " · optional"}</span>
                </div>
                {list.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {list.map((url, j) => (
                      <div key={url + j} className="relative">
                        <img src={url} alt={`${s.key} ${j + 1}`} className="h-16 w-16 rounded object-cover" />
                        <button
                          type="button"
                          aria-label={`Remove ${s.key} picture ${j + 1}`}
                          className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border bg-background shadow"
                          onClick={() => setImages((m) => ({ ...m, [s.key]: list.filter((_, k) => k !== j) }))}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <MediaPicker
                  accept="image/*"
                  multiple
                  uploadLabel={`Pictures for ${s.key} (${list.length} / ${MAX_IMAGES_PER_SLOT})`}
                  busy={uploadingKey === s.key}
                  disabled={list.length >= MAX_IMAGES_PER_SLOT}
                  onFiles={(files) => void fromFiles(s.key, files)}
                  onUrl={(url) => add(s.key, [url])}
                />
                {CHIPS_BY_KIND[s.kind].length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-3">
                    {CHIPS_BY_KIND[s.kind].map((chip) => {
                      const hidden = !shownChips(s).includes(chip)
                      return (
                        <div key={chip} className="flex flex-col gap-1 text-xs" data-test-chip={`${s.key}.${chip}`}>
                          <span className="text-muted-foreground">
                            {CHIP_LABELS[chip]}
                            {hidden && (
                              <Badge variant="secondary" className="ml-1 font-normal">
                                Hidden from people
                              </Badge>
                            )}
                          </span>
                          <Select
                            value={chips[s.key]?.[chip] ?? "slot"}
                            onValueChange={(v) => setChip(s.key, chip, v as TrendChoice | "slot")}
                          >
                            <SelectTrigger className="h-9" aria-label={`Test ${s.key} ${CHIP_LABELS[chip]}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="slot">{`Slot's value (${CHOICE_LABELS[slotValue(s, chip)]})`}</SelectItem>
                              <SelectItem value="new">{CHOICE_LABELS.new}</SelectItem>
                              <SelectItem value="original">{CHOICE_LABELS.original}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}

          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label htmlFor={`${fieldId}-preview`} className={cn("flex min-h-9 items-center gap-2", !hasPreview && "opacity-50")}>
              <Switch id={`${fieldId}-preview`} aria-label="4 s preview" checked={hasPreview && preview} disabled={!hasPreview} onCheckedChange={setPreview} />
              4 s preview
            </label>
            {hasPreview && preview && (
              <span className="basis-full text-xs text-muted-foreground">
                A preview run sends each role as "In the 4 s preview" describes it, and the preview's own reference lines and prompts (each left empty: the full run's).
              </span>
            )}
            {hasPreview && preview && previewInput && (
              <span className="basis-full text-xs text-muted-foreground" data-preview-input={previewInput}>
                {previewInput === "current"
                  ? "It edits the prepared preview input (1. Source clip → Preview input) on an engine that takes one; an older engine cuts the window from the source."
                  : "No prepared preview input is stored for the saved draft: the run cuts the window from the source. Save the draft to prepare it."}
              </span>
            )}
            <div className="flex items-center gap-1" role="group" aria-label="Resolution">
              {resolutions.map((r) => (
                <Button
                  key={r}
                  type="button"
                  size="sm"
                  className="min-h-9"
                  variant={resolution === r && !(delivered && draftOn) ? "default" : "outline"}
                  aria-pressed={resolution === r && !(delivered && draftOn)}
                  disabled={delivered && draftOn}
                  onClick={() => setResolution(r)}
                >
                  {sizeLabel(r)}
                </Button>
              ))}
            </div>
            {hasDraft && (
              <label className={cn("flex min-h-9 items-center gap-2", !draftable && "opacity-50")}>
                <Switch aria-label="Draft" checked={draftOn} disabled={!draftable} onCheckedChange={setDraft} />
                {delivered ? "Draft (480p)" : "Draft"}
              </label>
            )}
            {delivered && (
              <span className="basis-full text-xs text-muted-foreground" data-run-sizes="delivered">
                {draftOn
                  ? "A draft is the engine's own 480p take, whatever size is picked; Full Quality can finish it at 1080p."
                  : "The sizes a run is delivered at in this environment, as people see them."}
              </span>
            )}
          </div>
          <label htmlFor={`${fieldId}-details`} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">
              Details <span className="text-xs font-normal text-muted-foreground">optional, as a user's "Add details"</span>
            </span>
            <Textarea id={`${fieldId}-details`} rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" className="min-h-9" disabled={!canRun} onClick={run}>
              {start.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Play className="mr-1 h-4 w-4" />}
              Run test
            </Button>
            <span className="text-xs text-muted-foreground">
              {dirty
                ? "Save the draft first: a test runs the saved draft."
                : missingRequired.length > 0
                  ? `Add pictures for: ${missingRequired.map((s) => s.key).join(", ")}.`
                  : "Billed to your own account at the price users pay."}
            </span>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Runs by admins</h3>
        {runs.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : runs.error ? (
          <p className="text-sm text-destructive">{runs.error.message}</p>
        ) : (runs.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No runs yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {runs.data!.map((r) => (
              <RunCard
                key={r.jobId}
                run={r}
                promoting={promotingId === r.jobId}
                onPromote={() => onPromote(r.jobId)}
                onShowPrompt={() => setPromptOf({ jobId: r.jobId, runMode: r.preview ? "preview" : "full" })}
                onShowSteps={() => setStepsOf(r.jobId)}
                onCopyInputs={() => copyInputs(r)}
                onDelete={() => setDeleting(r)}
              />
            ))}
          </ul>
        )}
      </div>

      <PromptDialog key={promptOf?.jobId ?? ""} run={promptOf} onClose={() => setPromptOf(null)} />
      <StepsDialog jobId={stepsOf} onClose={() => setStepsOf(null)} />
      <Dialog open={deleting !== null} onOpenChange={(o) => !o && !remove.isPending && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this run?</DialogTitle>
            <DialogDescription>
              The run and its video and pictures are deleted for good. An example made from it stays: examples are copies.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-9" disabled={remove.isPending} onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" className="min-h-9" disabled={remove.isPending} onClick={confirmDelete}>
              {remove.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1 h-4 w-4" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * A run's video in a fixed-height black frame (a wide clip letterboxes instead
 * of shrinking to a strip the controls cover), with Fullscreen and Copy link.
 */
function RunVideo({ url, posterUrl }: { readonly url: string; readonly posterUrl: string | null }) {
  const video = useRef<HTMLVideoElement>(null)
  const fullscreen = () => {
    const el = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    if (!el) return
    if (el.requestFullscreen) void el.requestFullscreen().catch(() => toast.error("Couldn't open fullscreen"))
    else el.webkitEnterFullscreen?.()
  }
  const copyLink = () =>
    navigator.clipboard.writeText(url).then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link"),
    )
  return (
    <div className="flex flex-col gap-1">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- a test run's generated video; no captions exist for it */}
      <video
        ref={video}
        src={url}
        poster={posterUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        className="h-52 w-full rounded bg-black object-contain"
      />
      <div className="flex gap-1">
        <Button type="button" variant="outline" size="sm" className="min-h-9 flex-1 px-2 text-xs" onClick={fullscreen}>
          <Maximize2 className="mr-1 h-4 w-4" />
          Fullscreen
        </Button>
        <Button type="button" variant="outline" size="sm" className="min-h-9 flex-1 px-2 text-xs" onClick={copyLink}>
          <Link2 className="mr-1 h-4 w-4" />
          Copy link
        </Button>
      </div>
    </div>
  )
}

function RunCard({
  run,
  promoting,
  onPromote,
  onShowPrompt,
  onShowSteps,
  onCopyInputs,
  onDelete,
}: {
  readonly run: AdminTrendRun
  readonly promoting: boolean
  readonly onPromote: () => void
  readonly onShowPrompt: () => void
  readonly onShowSteps: () => void
  readonly onCopyInputs: () => void
  readonly onDelete: () => void
}) {
  const inFlight = isTrendRunInFlight(run)
  const why = run.status !== "completed"
    ? "Only a finished run can be an example."
    : run.unchanged
      ? "This run's video came back unchanged, so it can't be an example."
      : run.preview
        ? "A 4 s preview can't be an example."
        : !run.ownerIsAdmin
          ? "Only a run by an admin account can be an example."
          : null
  return (
    <li className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row">
      <div className="w-full shrink-0 sm:w-48">
        {run.videoUrl ? (
          <RunVideo url={run.videoUrl} posterUrl={run.posterUrl} />
        ) : (
          <div className="flex h-24 items-center justify-center rounded bg-muted text-xs text-muted-foreground">
            {isTrendRunInFlight(run) ? <Loader2 className="h-4 w-4 animate-spin" /> : "No video"}
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={run.status === "failed" ? "destructive" : "outline"}>
            {run.status}
            {isTrendRunInFlight(run) && run.progress !== null ? ` ${run.progress}%` : ""}
          </Badge>
          <span>v{run.trend.version}</span>
          <span>{run.preview ? "preview" : "full"}</span>
          <span>
            {sizeLabel(run.resolution)}
            {run.draft ? " draft" : ""}
          </span>
          {castSwapEngineOfRun(run.engine) === "happywan" && (
            <span>{run.engineName ?? (run.engine === "nodaro-wave-prime" ? "Nodaro Wave Prime" : "Nodaro Wave")}</span>
          )}
          {castSwapEngineFrom(run.engine) === "kling-4" && <span>{run.engineName ?? "Nodaro Pulse"} (Kling 4)</span>}
          {run.unchanged && (
            <Badge variant="secondary" title={run.unchanged.message}>
              Unchanged
            </Badge>
          )}
          {run.fullQualityOf && (
            <Badge variant="secondary" title={`Full Quality version of run ${run.fullQualityOf}`}>
              Full Quality
            </Badge>
          )}
          {/* The run's charge, every step it ran included, beside its hold. */}
          {trendRunCreditLine(run) && <span>{trendRunCreditLine(run)}</span>}
          <span className="text-muted-foreground">{new Date(run.createdAt).toLocaleString()}</span>
        </div>
        {run.error && <p className="text-destructive">{run.error.message}</p>}
        {run.unchanged && <p className="text-muted-foreground">{run.unchanged.message}</p>}
        <div className="flex flex-wrap gap-3">
          {run.slots.map((s) => (
            <div key={s.key} className="flex flex-col gap-1">
              <span className="text-muted-foreground">
                {s.label}
                {s.fromExample ? " (example)" : s.fromDefault ? " (default)" : ""}
              </span>
              <div className="flex gap-1">
                {s.images.map((u, i) => (
                  <img key={u + i} src={u} alt={`${s.label} ${i + 1}`} className="h-10 w-10 rounded object-cover" />
                ))}
              </div>
              {CHIPS_BY_KIND[s.kind].some((c) => s[c]) && (
                <span className="text-muted-foreground">
                  {CHIPS_BY_KIND[s.kind]
                    .filter((c) => s[c])
                    .map((c) => `${CHIP_LABELS[c]}: ${CHOICE_LABELS[s[c]!]}`)
                    .join(" · ")}
                </span>
              )}
            </div>
          ))}
        </div>
        {run.details && <p className="whitespace-pre-wrap text-muted-foreground" dir="auto">“{run.details}”</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" className="min-h-9" disabled={why !== null || promoting} onClick={onPromote} title={why ?? undefined}>
            {promoting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}
            Use as example
          </Button>
          <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={onShowPrompt}>
            <Eye className="mr-1 h-4 w-4" /> Show prompt
          </Button>
          <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={onShowSteps}>
            <ListChecks className="mr-1 h-4 w-4" /> Steps
          </Button>
          <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={onCopyInputs}>
            <Copy className="mr-1 h-4 w-4" /> Copy inputs
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-9 text-destructive"
            disabled={inFlight}
            title={inFlight ? "Wait for it to finish to delete it." : undefined}
            onClick={onDelete}
          >
            <Trash2 className="mr-1 h-4 w-4" /> Delete
          </Button>
          {why && run.status === "completed" && <span className="text-muted-foreground">{why}</span>}
        </div>
      </div>
    </li>
  )
}

const MODE_LABELS: Readonly<Record<AdminTrendPromptMode, string>> = { full: "Full", preview: "4 s preview" }

/**
 * "Show prompt": the engine prompt of one run and the trend's prompt parts, as
 * a Full or a 4 s preview run (the mode it ran in first). The engine prompt
 * exists only for the mode the run ran in; the parts, for either.
 */
function PromptDialog({
  run,
  onClose,
}: {
  readonly run: { jobId: string; runMode: AdminTrendPromptMode } | null
  readonly onClose: () => void
}) {
  const [picked, setMode] = useState<AdminTrendPromptMode | null>(null)
  const mode = picked ?? run?.runMode ?? "full"
  const prompt = useTrendRunPrompt(run?.jobId ?? null, mode)
  const data = prompt.data
  const previewOffered = data ? data.previewOffered || data.runMode === "preview" : true
  return (
    <Dialog open={run !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Prompt</DialogTitle>
          <DialogDescription>
            What the engine was sent for this run, and the trend's prompt parts. Admins only; users never see it.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Prompt of">
          {(["full", "preview"] as const).map((m) => (
            <Button
              key={m}
              type="button"
              size="sm"
              className="min-h-9"
              variant={mode === m ? "default" : "outline"}
              aria-pressed={mode === m}
              disabled={m === "preview" && !previewOffered}
              title={m === "preview" && !previewOffered ? "This trend offers no 4 s preview." : undefined}
              onClick={() => setMode(m)}
            >
              {MODE_LABELS[m]}
            </Button>
          ))}
        </div>
        {prompt.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : prompt.error ? (
          <p className="text-sm text-destructive">{prompt.error.message}</p>
        ) : data ? (
          <div className="flex max-h-[60vh] flex-col gap-3 overflow-auto">
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold">Engine prompt</h3>
              {data.prompt !== null ? (
                <pre className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-xs" dir="auto">
                  {data.prompt}
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {data.mode === data.runMode
                    ? "This run has no engine prompt yet."
                    : `This was a ${data.runMode === "full" ? "full" : "4 s preview"} run: the engine was never sent a ${MODE_LABELS[data.mode].toLowerCase()} prompt for it. The trend's parts for one are below.`}
                </p>
              )}
            </div>
            {data.parts && <PromptParts parts={data.parts} />}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** The trend's prompt parts for one mode, marking what a preview takes from the full run. */
function PromptParts({ parts }: { readonly parts: AdminTrendPromptParts }) {
  const preview = parts.mode === "preview"
  return (
    <div className="flex flex-col gap-2 text-xs" data-prompt-parts={parts.mode}>
      <h3 className="text-sm font-semibold">{preview ? "The trend's prompt parts in the 4 s preview" : "The trend's prompt parts"}</h3>
      <p className="text-muted-foreground">As this run's version is saved now. The run's details follow the trend prompt.</p>
      <PartRow label="Pre prompt" part={parts.prePrompt} preview={preview} />
      {parts.roles.map((r) => (
        <PartRow key={r.key} label={`Role: ${r.label || r.key}`} part={r.roleName} preview={preview} />
      ))}
      {parts.references.map((r, i) => (
        <PartRow key={i} label={`Reference ${i + 1}`} part={r.line} preview={preview} />
      ))}
      <PartRow label="Trend prompt" part={parts.trendPrompt} preview={preview} />
    </div>
  )
}

function PartRow({ label, part, preview }: { readonly label: string; readonly part: AdminTrendPromptPart | null; readonly preview: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border p-2">
      <span className="flex flex-wrap items-center gap-2 font-medium">
        {label}
        {preview && part?.fromFullRun && (
          <Badge variant="secondary" className="font-normal">
            Same as the full run
          </Badge>
        )}
      </span>
      {part && part.text ? (
        <span className="whitespace-pre-wrap break-words text-muted-foreground" dir="auto">
          {part.text}
        </span>
      ) : (
        <span className="text-muted-foreground">None</span>
      )}
    </div>
  )
}
