import {
  LAYER_SPLIT_MAX_LAYERS,
  LAYER_SPLIT_MODELS,
  LAYER_SPLIT_NB3_ASPECT_RATIOS,
  LAYER_SPLIT_NB3_LAYERS,
  LAYER_SPLIT_NB3_LAYER_PROMPTS,
  LAYER_SPLIT_NB3_RESOLUTIONS,
  LAYER_SPLIT_PROMPT_MAX,
  LAYER_SPLIT_SIZES,
  layerSplitMaxLayers,
  layerSplitModel,
  layerSplitNb3AspectRatio,
  layerSplitNb3ImagesHeld,
  layerSplitNb3LayerPrompts,
  layerSplitNb3NumLayers,
  layerSplitNb3Problem,
  layerSplitNb3Resolution,
  layerSplitSize,
  type LayerSplitModel,
  type LayerSplitNb3Problem,
} from "@nodaro/render-rules"
import { useEffect } from "react"
import { Plus, X } from "lucide-react"
import { useT } from "@/lib/i18n"
import { hasCredits } from "@/lib/edition"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ClampedNumberInput } from "@/components/ui/clamped-number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import type { UnitConfigKit } from "../exec-kit"
import { definition } from "./definition.generated"
import { creditId } from "./price-id"
import type { SplitIntoLayersData } from "./types"

/** The box mark a description may carry, shown in the hint as typed (corners on 0–1000 of the picture). */
const BBOX_MARK = "<bbox>x1 y1 x2 y2</bbox>"

const PRICE_ROWS: Readonly<Record<string, number>> = definition.priceRows

/**
 * What a run of `data` holds: the charged price of its hold row (Max layers
 * plus the base, at its size's tier — price-id.ts, the backend price.ee.ts
 * rule), the editor's price mirror until the server answers. 0 with credits
 * off. The Run button and the hold line read this one figure.
 */
export function useHoldCredits(data: Readonly<Record<string, unknown>>): number {
  const id = creditId(data)
  return useModelCredits(id, PRICE_ROWS[id] ?? PRICE_ROWS[definition.type] ?? 0)
}

/** Each model's label key. */
const MODEL_LABEL_KEYS: Readonly<Record<LayerSplitModel, "splitIntoLayers.modelSeedream" | "splitIntoLayers.modelNb3">> = {
  "seedream-5.5": "splitIntoLayers.modelSeedream",
  "nano-banana-3": "splitIntoLayers.modelNb3",
}

type Translate = ReturnType<typeof useT>

/** What a Nano Banana 3 run's layer descriptions are refused for, in the person's language (the route's 400 says the same in English). */
function nb3ProblemText(t: Translate, problem: LayerSplitNb3Problem): string {
  const { min, max, maxChars } = LAYER_SPLIT_NB3_LAYER_PROMPTS
  switch (problem.code) {
    case "prompt-count":
      return t("splitIntoLayers.problemPromptCount", { min, max, count: problem.count })
    case "prompt-blank":
      return t("splitIntoLayers.problemPromptBlank", { n: problem.index + 1 })
    case "prompt-too-long":
      return t("splitIntoLayers.problemPromptTooLong", { n: problem.index + 1, max: maxChars })
    case "count-mismatch":
      return t("splitIntoLayers.problemCountMismatch", { layers: problem.numLayers, count: problem.count })
  }
}

/**
 * Nano Banana 3's layer controls (decided 2026-12-19): the aspect ratio, the
 * layer count (the background included, or Auto) and a description per layer
 * (3 to 6, the background's first). With descriptions, the layer count offers
 * only Auto and their number, and adding or removing one moves a set count
 * with it, so the two never disagree; a hand-written pair that does is shown
 * as it is (the stored count joins the options) and named below them, as the
 * run would be refused for it.
 */
function Nb3LayerControls({ data, onUpdate }: { readonly data: SplitIntoLayersData; readonly onUpdate: (patch: Record<string, unknown>) => void }) {
  const t = useT()
  const aspectRatio = layerSplitNb3AspectRatio(data.aspectRatio)
  const numLayers = layerSplitNb3NumLayers(data.numLayers)
  const prompts = layerSplitNb3LayerPrompts(data.layerPrompts)
  // The rows as typed (untrimmed), so typing a space is not undone.
  const rows = prompts && Array.isArray(data.layerPrompts) ? data.layerPrompts.map((p) => (typeof p === "string" ? p : "")) : undefined
  const problem = layerSplitNb3Problem({ ...data, provider: "nano-banana-3" })
  const { min, max, maxChars } = LAYER_SPLIT_NB3_LAYER_PROMPTS
  // With descriptions: Auto and their number, and a stored count that is not
  // theirs too (a hand-written pair), so the select shows what the node holds
  // beside the alert below rather than an empty value; never snapped away,
  // since the run is refused for it (decided 2026-12-19).
  const countOptions = rows
    ? ["auto", ...[...new Set([rows.length, ...(numLayers !== "auto" ? [numLayers] : [])])].sort((a, b) => a - b).map(String)]
    : ["auto", ...Array.from({ length: LAYER_SPLIT_NB3_LAYERS.max - LAYER_SPLIT_NB3_LAYERS.min + 1 }, (_, i) => String(LAYER_SPLIT_NB3_LAYERS.min + i))]
  // Rows added or removed carry a set count with them (Auto stays Auto).
  const setRows = (next: string[]) => onUpdate({ layerPrompts: next, ...(numLayers !== "auto" ? { numLayers: next.length } : {}) })
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label>{t("splitIntoLayers.aspectRatio")}</Label>
        <Select value={aspectRatio} onValueChange={(v) => onUpdate({ aspectRatio: layerSplitNb3AspectRatio(v) })}>
          <SelectTrigger aria-label={t("splitIntoLayers.aspectRatio")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {LAYER_SPLIT_NB3_ASPECT_RATIOS.map((r) => (
              <SelectItem key={r} value={r}>{r === "auto" ? t("splitIntoLayers.aspectRatioAuto") : r}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.aspectRatioHint")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("splitIntoLayers.numLayers")}</Label>
        <Select value={String(numLayers)} onValueChange={(v) => onUpdate({ numLayers: layerSplitNb3NumLayers(v) })}>
          <SelectTrigger aria-label={t("splitIntoLayers.numLayers")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {countOptions.map((v) => (
              <SelectItem key={v} value={v}>{v === "auto" ? t("splitIntoLayers.numLayersAuto") : v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.numLayersHint")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("splitIntoLayers.layerPrompts")}</Label>
        {rows ? (
          <>
            {rows.map((text, i) => {
              const label = i === 0 ? t("splitIntoLayers.layerPromptBackground") : t("splitIntoLayers.layerN", { n: i })
              return (
                <div key={i} className="flex items-start gap-1.5">
                  <Textarea
                    aria-label={label}
                    className="min-h-[52px] text-sm resize-y"
                    value={text}
                    maxLength={maxChars}
                    placeholder={i === 0 ? t("splitIntoLayers.layerPromptBackgroundPlaceholder") : t("splitIntoLayers.layerPromptPlaceholder")}
                    onChange={(e) => setRows(rows.map((r, j) => (j === i ? e.target.value.slice(0, maxChars) : r)))}
                  />
                  {i > 0 && rows.length > min && (
                    <Button type="button" variant="ghost" size="icon-xs" aria-label={t("splitIntoLayers.layerPromptRemove", { n: i })} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                      <X />
                    </Button>
                  )}
                </div>
              )
            })}
            <div className="flex items-center gap-2">
              {rows.length < max && (
                <Button type="button" variant="outline" size="xs" onClick={() => setRows([...rows, ""])}>
                  <Plus />
                  {t("splitIntoLayers.layerPromptsAdd")}
                </Button>
              )}
              <Button type="button" variant="ghost" size="xs" onClick={() => onUpdate({ layerPrompts: undefined })}>
                {t("splitIntoLayers.layerPromptsClear")}
              </Button>
            </div>
          </>
        ) : (
          <Button type="button" variant="outline" size="xs" className="self-start" onClick={() => onUpdate({ layerPrompts: Array.from({ length: numLayers === "auto" ? min : numLayers }, () => "") })}>
            <Plus />
            {t("splitIntoLayers.layerPromptsStart")}
          </Button>
        )}
        <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.layerPromptsHint", { min, max, chars: maxChars })}</p>
        {problem && (
          <p role="alert" className="text-[11px] text-destructive leading-snug">{nb3ProblemText(t, problem)}</p>
        )}
      </div>
    </>
  )
}

/**
 * Split into Layers' settings: the model, then Seedream 5.5's Max layers and
 * size or Nano Banana 3's resolution, aspect ratio, layer count and layer
 * descriptions, and an optional description of what to separate; below them,
 * what a run holds. Each model shows only its own levers, and each value is
 * read through the render-rules helpers the route and the server payload use,
 * so a stale or hand-written value shows as the value a run sends and the other
 * model's values are never sent (`layerSplitRunSettings` drops Nano Banana 3's
 * on a Seedream node). Nano Banana 3's two layer dropdowns also follow root
 * CLAUDE.md Provider Enum Sync 12b (decided 2026-12-19): a stored value is
 * snapped to the one a run sends, and cleared when the node moves to a model
 * without the lever. Typed layer descriptions are kept across a switch.
 */
export function ConfigPanel({ data, onUpdate }: ConfigProps<SplitIntoLayersData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const model = layerSplitModel(data.provider)
  const nb3 = model === "nano-banana-3"
  const maxLayers = layerSplitMaxLayers(data.maxLayers)
  const size = layerSplitSize(data.size)
  const resolution = layerSplitNb3Resolution(data.resolution)
  const prompt = typeof data.prompt === "string" ? data.prompt : ""
  const hold = useHoldCredits(data)
  // Nano Banana 3's hold: its layer count, else its number of layer descriptions, else 10.
  const nb3Images = layerSplitNb3ImagesHeld(data)
  // Fail-safe (Provider Enum Sync 12b): the aspect ratio and the layer count are
  // Nano Banana 3's levers only. On it, a stored value snaps to the one a run
  // sends; on Seedream, both are cleared.
  useEffect(() => {
    const patch: Record<string, unknown> = {}
    if (data.aspectRatio !== undefined) {
      const next = nb3 ? layerSplitNb3AspectRatio(data.aspectRatio) : undefined
      if (next !== data.aspectRatio) patch.aspectRatio = next
    }
    if (data.numLayers !== undefined) {
      const next = nb3 ? layerSplitNb3NumLayers(data.numLayers) : undefined
      if (next !== data.numLayers) patch.numLayers = next
    }
    if (Object.keys(patch).length > 0) onUpdate(patch)
  }, [nb3, data.aspectRatio, data.numLayers, onUpdate])
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label>{t("splitIntoLayers.model")}</Label>
        <Select value={model} onValueChange={(v) => onUpdate({ provider: layerSplitModel(v) })}>
          <SelectTrigger aria-label={t("splitIntoLayers.model")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {LAYER_SPLIT_MODELS.map((m) => (
              <SelectItem key={m} value={m}>{t(MODEL_LABEL_KEYS[m])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.modelHint")}</p>
      </div>

      {nb3 ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label>{t("splitIntoLayers.resolution")}</Label>
            <Select value={resolution} onValueChange={(v) => onUpdate({ resolution: layerSplitNb3Resolution(v) })}>
              <SelectTrigger aria-label={t("splitIntoLayers.resolution")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {LAYER_SPLIT_NB3_RESOLUTIONS.map((r) => (
                  <SelectItem key={r} value={r}>{r}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.resolutionHint")}</p>
          </div>
          <Nb3LayerControls data={data} onUpdate={onUpdate} />
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="split-layers-max">{t("splitIntoLayers.maxLayers")}</Label>
            <ClampedNumberInput
              id="split-layers-max"
              className="w-24"
              value={maxLayers}
              min={LAYER_SPLIT_MAX_LAYERS.min}
              max={LAYER_SPLIT_MAX_LAYERS.max}
              step={1}
              onCommit={(n) => onUpdate({ maxLayers: layerSplitMaxLayers(n) })}
            />
            <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.maxLayersHint")}</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>{t("splitIntoLayers.size")}</Label>
            <Select value={size} onValueChange={(v) => onUpdate({ size: layerSplitSize(v) })}>
              <SelectTrigger aria-label={t("splitIntoLayers.size")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {LAYER_SPLIT_SIZES.map((s) => (
                  <SelectItem key={s} value={s}>{s === "auto" ? t("splitIntoLayers.sizeAuto") : s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground leading-snug">{t("splitIntoLayers.sizeHint")}</p>
          </div>
        </>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="split-layers-prompt">{t("splitIntoLayers.prompt")}</Label>
        <Textarea
          id="split-layers-prompt"
          className="min-h-[80px] text-sm resize-y"
          value={prompt}
          maxLength={LAYER_SPLIT_PROMPT_MAX}
          placeholder={t("splitIntoLayers.promptPlaceholder")}
          onChange={(e) => onUpdate({ prompt: e.target.value.slice(0, LAYER_SPLIT_PROMPT_MAX) })}
        />
        <div className="flex items-start justify-between gap-2">
          <p className="text-[11px] text-muted-foreground leading-snug">{nb3 ? t("splitIntoLayers.promptHintNb3") : t("splitIntoLayers.promptHint", { bbox: BBOX_MARK })}</p>
          <span data-testid="split-layers-prompt-count" aria-live="polite" className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
            {`${prompt.length} / ${LAYER_SPLIT_PROMPT_MAX}`}
          </span>
        </div>
      </div>

      {hasCredits() && (
        <p className="text-[11px] text-muted-foreground leading-snug border-t border-border pt-2">
          {nb3
            ? t("splitIntoLayers.holdNb3", { credits: hold, images: nb3Images, layers: nb3Images - 1 })
            : t("splitIntoLayers.hold", { credits: hold, layers: maxLayers })}
        </p>
      )}
    </div>
  )
}
