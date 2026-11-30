"use client"

import { useT } from "@/lib/i18n"
import { useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { Wand2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { SelectItem } from "@/components/ui/select"

interface AspectRatioOption {
  readonly value: string
  readonly label: string
}

interface AspectRatioSelectorProps {
  readonly options: readonly AspectRatioOption[]
  /** Unset: no tile is picked (the run sends the model's own default). */
  readonly value: string | undefined
  readonly onValueChange: (value: string) => void
  readonly className?: string
  /** The value is decided elsewhere (e.g. a Seedance Edit keeps the video's
   *  own shape): the tiles show it and cannot be changed. */
  readonly disabled?: boolean
}

/** Parse W:H ratio from value or label. Returns null for non-ratio values like "Auto". */
function parseRatio(value: string, label: string): { w: number; h: number } | null {
  const fromValue = value.match(/^(\d+):(\d+)$/)
  if (fromValue) return { w: +fromValue[1], h: +fromValue[2] }
  const fromLabel = label.match(/(\d+):(\d+)/)
  if (fromLabel) return { w: +fromLabel[1], h: +fromLabel[2] }
  return null
}

/** SVG icon showing a proportional rectangle for the given aspect ratio.
 *  Exported so other surfaces (e.g., the generate-image quick-toolbar's
 *  aspect-ratio dropdown items) can reuse the same visual. */
export function RatioIcon({ value, label }: { value: string; label: string }) {
  const ratio = parseRatio(value, label)
  if (!ratio) return <Wand2 className="w-4 h-4 shrink-0" />

  const { w, h } = ratio
  const vw = 24, vh = 18
  const scale = Math.min(vw / w, vh / h) * 0.78
  const rw = w * scale, rh = h * scale
  const x = (vw - rw) / 2, y = (vh - rh) / 2

  return (
    <svg width="24" height="18" viewBox={`0 0 ${vw} ${vh}`} className="shrink-0" aria-hidden="true">
      <rect x={x} y={y} width={rw} height={rh} rx={2} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  )
}

/** Short display text: "16:9" from value, or the label's first word for
 *  non-ratio values — cut at a space or an opening parenthesis, ASCII or
 *  full-width, since some languages set a qualifier as "自動（…）" or "자동(…)"
 *  with no space. The whole label stays in the tile's tooltip. */
function displayText(value: string, label: string): string {
  if (value.includes(":")) return value
  return label.split(/[\s(（]/)[0] || value
}

export function AspectRatioSelector({ options, value, onValueChange, className, disabled = false }: AspectRatioSelectorProps) {
  const t = useT()
  const localizeOption = useLocalizeOptionLabel()
  const cols = options.length <= 2 ? "grid-cols-2" : "grid-cols-3"
  return (
    <div role="radiogroup" aria-label={t("field.aspectRatio")} aria-disabled={disabled || undefined} className={cn("grid gap-1.5", cols, disabled && "opacity-50", className)}>
      {options.map((opt) => {
        const selected = opt.value === value
        const label = localizeOption(opt.label)
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onValueChange(opt.value)}
            title={label !== opt.value ? label : undefined}
            className={cn(
              "flex items-center justify-center gap-1 px-1.5 py-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer disabled:cursor-not-allowed",
              selected
                ? "border-[#ff0073] bg-[#ff0073]/10 text-white"
                : "border-gray-200 dark:border-[#2D2D2D] bg-gray-50 dark:bg-[#161616] text-gray-600 dark:text-[#94A3B8] hover:border-gray-300 dark:hover:border-[#3D3D3D] hover:text-gray-800 dark:hover:text-[#E2E8F0]",
            )}
          >
            <RatioIcon value={opt.value} label={opt.label} />
            <span>{displayText(opt.value, label)}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Aspect-ratio dropdown item: proportional rectangle icon on the left,
 *  text label to its right. Icon-led layout makes the ratio visually
 *  scannable — eye lands on the shape before reading the label. Same
 *  `RatioIcon` SVG as the full config panel's tile grid. Shared so the
 *  quick-toolbars and the run-strip controls render identical option rows. */
export function AspectRatioItem({ value, label }: { value: string; label: string }) {
  const localizeOption = useLocalizeOptionLabel()
  return (
    <SelectItem value={value} className="text-xs pe-8">
      <span className="flex w-full items-center gap-2">
        <span className="text-muted-foreground shrink-0">
          <RatioIcon value={value} label={label} />
        </span>
        <span className="flex-1">{localizeOption(label)}</span>
      </span>
    </SelectItem>
  )
}
