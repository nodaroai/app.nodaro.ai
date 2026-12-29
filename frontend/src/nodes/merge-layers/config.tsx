import { LAYER_MERGE_FORMATS, LAYER_MERGE_MAX_LAYERS, layerMergeFormat, type LayerMergeFormat } from "@nodaro/render-rules"
import { useState } from "react"
import { useT } from "@/lib/i18n"
import { hasCredits } from "@/lib/edition"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import type { UnitConfigKit } from "../exec-kit"
import { definition } from "./definition.generated"
import type { MergeLayersData } from "./types"

const PRICE_ROWS: Readonly<Record<string, number>> = definition.priceRows

/** What a run costs: the charged price of the unit's row (the price mirror until the server answers). 0 with credits off. */
export function useRunCredits(): number {
  return useModelCredits(definition.type, PRICE_ROWS[definition.type] ?? 0)
}

/** A format's name as it is written everywhere: the file type's own letters, the same in every language. */
const formatName = (format: LayerMergeFormat): string => format.toUpperCase()

/** The places typed as "1, 3, 4": each whole number from 1 to the most layers, once, in the order typed. */
export function selectionFromText(text: string): number[] {
  const places = text
    .split(/[^0-9]+/)
    .filter((part) => part !== "")
    .map((part) => Number.parseInt(part, 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= LAYER_MERGE_MAX_LAYERS)
  return [...new Set(places)]
}

/** The saved places as the text the field shows. */
export function selectionText(value: unknown): string {
  return Array.isArray(value) ? value.filter((n) => typeof n === "number").join(", ") : ""
}

/**
 * Merge Layers' settings: which layers to keep (their places in the layer
 * list; empty keeps every layer) and the format. Nothing depends on a
 * provider, so nothing snaps (root CLAUDE.md Provider Enum Sync 12b does not
 * apply); the format is read through the render-rules helper the route and the
 * server payload use.
 */
export function ConfigPanel({ data, onUpdate }: ConfigProps<MergeLayersData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const format = layerMergeFormat(data.format)
  const credits = useRunCredits()
  // The text as typed, so a comma or a space is not eaten mid-entry; the node holds the places it reads as.
  const [typed, setTyped] = useState<string | null>(null)
  const shown = typed ?? selectionText(data.layersToMerge)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="merge-layers-selection">{t("mergeLayers.layersToMerge")}</Label>
        <Input
          id="merge-layers-selection"
          inputMode="numeric"
          value={shown}
          placeholder={t("mergeLayers.layersToMergePlaceholder")}
          onChange={(e) => {
            setTyped(e.target.value)
            onUpdate({ layersToMerge: selectionFromText(e.target.value) })
          }}
          onBlur={() => setTyped(null)}
        />
        <p className="text-[11px] text-muted-foreground leading-snug">{t("mergeLayers.layersToMergeHint")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("mergeLayers.format")}</Label>
        <Select value={format} onValueChange={(v) => onUpdate({ format: layerMergeFormat(v) })}>
          <SelectTrigger aria-label={t("mergeLayers.format")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {LAYER_MERGE_FORMATS.map((f) => <SelectItem key={f} value={f}>{formatName(f)}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground leading-snug">{t("mergeLayers.formatHint")}</p>
      </div>

      <p className="text-[11px] text-muted-foreground leading-snug">{t("mergeLayers.wireHint")}</p>

      {hasCredits() && (
        <p className="text-[11px] text-muted-foreground leading-snug border-t border-border pt-2">{t("mergeLayers.price", { credits })}</p>
      )}
    </div>
  )
}
