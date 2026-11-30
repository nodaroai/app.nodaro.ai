// The trend's slots: what a user replaces (people, a place, products, pets).
// A slot's key is stable once saved (examples and runs name slots by key);
// its label and hint are per language; its roleName (hidden) names who it is
// in the source clip, and its previewRoleName (hidden, optional, shown only
// while the trend offers a 4 s preview) who it is in that preview; a person / pet / product carries its kind's default chips,
// each shown to people (they may change it) or hidden (fixed at its value).
// A slot may carry a hint picture (e.g. a frame of that actor from the
// original), copied into the trend's storage as it is added; shown with the
// slot, never sent with a run.
// Every optional slot may also carry its original look (SlotDefaultImages):
// pictures of that role as it is in the clip, which a run sends when the
// person leaves the slot empty (unless the trend hides its original). Never
// needed to publish.

import { useId, useState } from "react"
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { TrendChipKey, TrendChoice, TrendSlotKind } from "@/lib/api"
import { useTrendMedia } from "@/ee/hooks/queries/use-admin-queries"
import {
  CHIPS_BY_KIND,
  CHIP_HINTS,
  CHIP_LABELS,
  OPT_IN_CHIPS,
  SLOT_CAPS,
  SLOT_KEY_RE,
  SLOT_KINDS,
  newSlot,
  shownChips,
  withChipShown,
  withKind,
  type FormSlot,
} from "../model"
import { LocalizedField } from "./LocalizedField"
import { MediaPicker } from "./MediaPicker"
import { SlotDefaultImages } from "./SlotDefaultImages"
import { hasOriginalLook } from "../original-look"
import type { CropOriginal } from "./FrameCropDialog"
import { uploadLocalFile } from "./uploads"

const KIND_LABELS: Readonly<Record<TrendSlotKind, string>> = {
  person: "Person",
  location: "Place",
  product: "Product",
  pet: "Pet",
}

/** What "In the clip" holds, per kind: a description of the role as the clip shows it, never a name. */
const IN_THE_CLIP_EXAMPLES: Readonly<Record<TrendSlotKind, string>> = {
  person: "the woman on the left",
  location: "the bar",
  product: "the red bottle",
  pet: "the brown dog",
}

const CHOICES: ReadonlyArray<{ value: TrendChoice | "default"; label: string }> = [
  { value: "default", label: "Engine default" },
  { value: "new", label: "New" },
  { value: "original", label: "Keep original" },
]

/** What a hidden chip is fixed at: its value, else the engine's default (New). */
function fixedLabel(v: TrendChoice | undefined): string {
  return v === "original" ? "Keep original" : "New"
}

interface Props {
  readonly trendId: string
  readonly slots: FormSlot[]
  /** The trend offers a 4 s preview: each slot shows its preview role name (kept, not shown, otherwise). */
  readonly hasPreview: boolean
  /** The trend's clip preparation is Full depth: its runs never fill an empty optional slot from an example. */
  readonly fullDepth?: boolean
  /** The trend hides its original: its runs fill an empty optional slot from the example, never its original look. */
  readonly hideOriginal?: boolean
  /** The saved original, for "Take from the original"; null while there is none. */
  readonly original?: CropOriginal | null
  /** Why "Take from the original" waits (the source clip is not saved yet). */
  readonly originalWaitFor?: string
  /** Functional: a hint picture arrives asynchronously, after other edits may have landed. */
  readonly onChange: (fn: (slots: FormSlot[]) => FormSlot[]) => void
}

export function SlotsEditor({ trendId, slots, hasPreview, fullDepth = false, hideOriginal = false, original = null, originalWaitFor, onChange }: Props) {
  // By uid, on the slots as they are when the change lands (never the ones this render saw).
  const update = (uid: string, fn: (s: FormSlot) => FormSlot) => onChange((ss) => ss.map((s) => (s.uid === uid ? fn(s) : s)))
  const move = (uid: string, by: -1 | 1) =>
    onChange((ss) => {
      const i = ss.findIndex((s) => s.uid === uid)
      const j = i + by
      if (i < 0 || j < 0 || j >= ss.length) return ss
      const next = [...ss]
      ;[next[i], next[j]] = [next[j]!, next[i]!]
      return next
    })
  const remove = (uid: string) => onChange((ss) => ss.filter((s) => s.uid !== uid))
  const countOf = (kind: TrendSlotKind) => slots.filter((s) => s.kind === kind).length

  return (
    <div className="flex flex-col gap-3">
      {slots.length === 0 && <p className="text-sm text-muted-foreground">No slots yet.</p>}
      {slots.map((s, i) => (
        <SlotCard
          key={s.uid}
          trendId={trendId}
          slot={s}
          index={i}
          count={slots.length}
          hasPreview={hasPreview}
          fullDepth={fullDepth}
          hideOriginal={hideOriginal}
          original={original}
          originalWaitFor={originalWaitFor}
          kindFull={(k) => k !== s.kind && countOf(k) >= SLOT_CAPS[k]}
          onChange={(next) => update(s.uid, () => next)}
          onHintImage={(url) => update(s.uid, (x) => withHintImage(x, url))}
          onDefaultImages={(fn) => update(s.uid, (x) => withDefaultImages(x, fn(x.defaultImages ?? [])))}
          onMove={(by) => move(s.uid, by)}
          onRemove={() => remove(s.uid)}
        />
      ))}
      <div className="flex flex-wrap gap-2">
        {SLOT_KINDS.map((k) => (
          <Button
            key={k}
            type="button"
            variant="outline"
            size="sm"
            className="min-h-9"
            disabled={countOf(k) >= SLOT_CAPS[k]}
            onClick={() => onChange((ss) => [...ss, newSlot(k, ss)])}
          >
            <Plus className="mr-1 h-4 w-4" /> {KIND_LABELS[k]}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** The slot with these default pictures, or with none (empty: the key is removed, never saved empty). */
function withDefaultImages(s: FormSlot, images: readonly string[]): FormSlot {
  const rest: FormSlot = { ...s }
  delete rest.defaultImages
  return images.length > 0 ? { ...rest, defaultImages: [...images] } : rest
}

/** The slot with this hint picture, or with none (`undefined`: the key is removed, never saved empty). */
function withHintImage(s: FormSlot, url: string | undefined): FormSlot {
  const rest: FormSlot = { ...s }
  delete rest.hintImageUrl
  return url ? { ...rest, hintImageUrl: url } : rest
}

interface CardProps {
  readonly trendId: string
  readonly slot: FormSlot
  readonly index: number
  readonly count: number
  readonly hasPreview: boolean
  readonly fullDepth: boolean
  readonly hideOriginal: boolean
  readonly original: CropOriginal | null
  readonly originalWaitFor: string | undefined
  readonly kindFull: (k: TrendSlotKind) => boolean
  readonly onChange: (s: FormSlot) => void
  /** Applied to the slot as it is when the picture lands. */
  readonly onHintImage: (url: string | undefined) => void
  /** Applied to the slot's default pictures as they are when the change lands. */
  readonly onDefaultImages: (fn: (images: readonly string[]) => readonly string[]) => void
  readonly onMove: (by: -1 | 1) => void
  readonly onRemove: () => void
}

function SlotCard({ trendId, slot, index, count, hasPreview, fullDepth, hideOriginal, original, originalWaitFor, kindFull, onChange, onHintImage, onDefaultImages, onMove, onRemove }: CardProps) {
  const n = index + 1
  const keyOk = SLOT_KEY_RE.test(slot.key)
  const fieldId = useId()
  const setChip = (chip: TrendChipKey, v: TrendChoice | "default") => {
    const defaults = { ...slot.defaults }
    if (v === "default") delete defaults[chip]
    else defaults[chip] = v
    onChange({ ...slot, defaults })
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border p-3" data-slot-card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">
          Slot {n} · {KIND_LABELS[slot.kind]}
        </span>
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" className="h-9 w-9 p-0" aria-label={`Move slot ${n} up`} disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-9 w-9 p-0" aria-label={`Move slot ${n} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
            <ArrowDown className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-9 w-9 p-0 text-destructive" aria-label={`Remove slot ${n}`} onClick={onRemove}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Key</span>
          <Input
            value={slot.key}
            readOnly={!slot.isNew}
            aria-invalid={!keyOk}
            autoCapitalize="none"
            onChange={(e) => onChange({ ...slot, key: e.target.value })}
            className="h-9 font-mono"
          />
          <span className="text-xs text-muted-foreground">{slot.isNew ? "a–z, 0–9, _ — fixed once saved" : "Fixed: examples and runs use it"}</span>
        </label>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Kind</span>
          <Select value={slot.kind} onValueChange={(k) => onChange(withKind(slot, k as TrendSlotKind))}>
            <SelectTrigger className="h-9" aria-label={`Slot ${n} kind`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SLOT_KINDS.map((k) => (
                <SelectItem key={k} value={k} disabled={kindFull(k)}>
                  {KIND_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <label htmlFor={`${fieldId}-required`} className="flex min-h-9 items-center gap-2 self-end text-sm">
          <Switch id={`${fieldId}-required`} aria-label={`Slot ${n} required`} checked={slot.required} onCheckedChange={(required) => onChange({ ...slot, required })} />
          Required
        </label>
      </div>

      <LocalizedField label="Label" value={slot.label} maxLength={100} onChange={(label) => onChange({ ...slot, label })} />
      <LocalizedField
        label="Hint"
        optional
        multiline
        value={slot.hint ?? { en: "" }}
        maxLength={500}
        onChange={(hint) => onChange({ ...slot, hint })}
      />
      <HintPicture trendId={trendId} n={n} url={slot.hintImageUrl} onChange={onHintImage} />
      {/* Every optional slot, whatever the clip preparation; a required one still holding some shows them, to remove. */}
      {(!slot.required || hasOriginalLook(slot)) && (
        <SlotDefaultImages
          trendId={trendId}
          n={n}
          images={slot.defaultImages ?? []}
          kind={slot.kind}
          required={slot.required}
          fullDepth={fullDepth}
          hideOriginal={hideOriginal}
          original={original}
          originalWaitFor={originalWaitFor}
          onChange={onDefaultImages}
        />
      )}

      <label htmlFor={`${fieldId}-role`} className="flex flex-col gap-1 text-sm">
        <span className="font-medium">In the clip</span>
        <Input
          id={`${fieldId}-role`}
          value={slot.roleName}
          maxLength={200}
          aria-invalid={!slot.roleName.trim()}
          placeholder={IN_THE_CLIP_EXAMPLES[slot.kind]}
          onChange={(e) => onChange({ ...slot, roleName: e.target.value })}
          className="h-9"
        />
        <span className="text-xs text-muted-foreground">Describe them as the source clip shows them, never by a name: "the singer", not "David". Hidden from users; goes into the prompt.</span>
      </label>
      {hasPreview && (
        <label htmlFor={`${fieldId}-preview-role`} className="flex flex-col gap-1 text-sm">
          <span className="font-medium">In the 4 s preview</span>
          <Input
            id={`${fieldId}-preview-role`}
            value={slot.previewRoleName ?? ""}
            maxLength={200}
            placeholder="Same as the full run"
            onChange={(e) => onChange({ ...slot, previewRoleName: e.target.value })}
            className="h-9"
          />
          <span className="text-xs text-muted-foreground">How the 4 s preview shows them, if it needs other words. Empty: as "In the clip".</span>
        </label>
      )}

      {CHIPS_BY_KIND[slot.kind].length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Chips</span>
          <span className="text-xs text-muted-foreground">
            Each chip's starting value, and whether people see it. A hidden chip is fixed at its value: people's runs cannot change it (test runs can).
          </span>
          <div className="grid gap-2 sm:grid-cols-3">
            {CHIPS_BY_KIND[slot.kind].map((chip) => {
              const shown = shownChips(slot).includes(chip)
              return (
                <div key={chip} className="flex flex-col gap-1" data-chip={chip}>
                  <span className="text-xs text-muted-foreground">{CHIP_LABELS[chip]}</span>
                  <Select value={slot.defaults?.[chip] ?? "default"} onValueChange={(v) => setChip(chip, v as TrendChoice | "default")}>
                    <SelectTrigger className="h-9" aria-label={`Slot ${n} ${CHIP_LABELS[chip]}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CHOICES.map((c) => (
                        <SelectItem key={c.value} value={c.value}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <label className="flex min-h-9 items-center gap-2 text-xs">
                    <Switch
                      aria-label={`Slot ${n} ${CHIP_LABELS[chip]} shown to people`}
                      checked={shown}
                      onCheckedChange={(on) => onChange(withChipShown(slot, chip, on))}
                    />
                    {shown
                      ? "Shown to people"
                      : OPT_IN_CHIPS.includes(chip) && slot.defaults?.[chip] === undefined
                        ? "Hidden: from the picture"
                        : `Hidden: fixed at ${fixedLabel(slot.defaults?.[chip])}`}
                  </label>
                  {CHIP_HINTS[chip] && <span className="text-xs text-muted-foreground">{CHIP_HINTS[chip]}</span>}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

interface HintProps {
  readonly trendId: string
  readonly n: number
  readonly url: string | undefined
  readonly onChange: (url: string | undefined) => void
}

/** The slot's optional hint picture: added (uploaded or pasted, then copied into trend storage) or removed. */
function HintPicture({ trendId, n, url, onChange }: HintProps) {
  const media = useTrendMedia(trendId)
  const [uploading, setUploading] = useState(false)

  const store = async (from: string) => {
    try {
      onChange((await media.mutateAsync({ url: from, kind: "hint" })).url)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not store the picture")
    }
  }
  const fromFile = async (file: File) => {
    setUploading(true)
    try {
      await store(await uploadLocalFile(file))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setUploading(false)
    }
  }

  return (
    <div role="group" aria-label={`Slot ${n} hint picture`} className="flex flex-col gap-1 text-sm">
      <span className="font-medium">
        Hint picture <span className="font-normal text-muted-foreground">(optional)</span>
      </span>
      <span className="text-xs text-muted-foreground">
        Who this slot replaces, e.g. a frame of that actor from the original. Shown to people with the slot; never sent with a run.
      </span>
      {url ? (
        <div className="relative self-start">
          <img src={url} alt={`Slot ${n} hint`} className="h-20 w-20 rounded object-cover" />
          <button
            type="button"
            aria-label={`Remove slot ${n} hint picture`}
            className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border bg-background shadow"
            onClick={() => onChange(undefined)}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <MediaPicker
          accept="image/*"
          uploadLabel="Add hint picture"
          busy={uploading || media.isPending}
          onFiles={(files) => void fromFile(files[0]!)}
          onUrl={(u) => void store(u)}
        />
      )}
    </div>
  )
}
