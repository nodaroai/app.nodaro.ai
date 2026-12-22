import {
  OBJECT_SEGMENT_MAX_OBJECTS,
  OBJECT_SEGMENT_OBJECTS,
  OBJECT_SEGMENT_PLACEMENTS,
  OBJECT_SEGMENT_PROMPT_MAX,
  OBJECT_SEGMENT_RESOLUTIONS,
  objectSegmentImagesHeld,
  objectSegmentObjects,
  objectSegmentPlacement,
  objectSegmentProblem,
  objectSegmentResolution,
  type ObjectSegmentPlacement,
  type ObjectSegmentProblem,
} from "@nodaro/render-rules"
import { Plus, X } from "lucide-react"
import { useT } from "@/lib/i18n"
import { hasCredits } from "@/lib/edition"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { useUnitUpstreamOutput } from "@/components/nodes/use-unit-upstream-output"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import type { UnitConfigKit } from "../exec-kit"
import { definition } from "./definition.generated"
import { problemMessage } from "./exec"
import { creditId } from "./price-id"
import type { SegmentObjectsData } from "./types"

const PRICE_ROWS: Readonly<Record<string, number>> = definition.priceRows

/**
 * What a run of `data` holds: the charged price of its hold row (one cutout per
 * object named, else 6, at its resolution — price-id.ts, the backend
 * price.ee.ts rule), the editor's price mirror until the server answers. 0 with
 * credits off. The Run button and the hold line read this one figure.
 */
export function useHoldCredits(data: Readonly<Record<string, unknown>>): number {
  const id = creditId(data)
  return useModelCredits(id, PRICE_ROWS[id] ?? PRICE_ROWS[definition.type] ?? 0)
}

/** Each placement's label and hint keys. */
const PLACEMENT_KEYS: Readonly<Record<ObjectSegmentPlacement, { label: "segmentObjects.placementOriginal" | "segmentObjects.placementCentered"; hint: "segmentObjects.placementOriginalHint" | "segmentObjects.placementCenteredHint" }>> = {
  original: { label: "segmentObjects.placementOriginal", hint: "segmentObjects.placementOriginalHint" },
  centered: { label: "segmentObjects.placementCentered", hint: "segmentObjects.placementCenteredHint" },
}

type Translate = ReturnType<typeof useT>

/** What a run's names or instructions are refused for, in the person's language (the route's 400 says the same in English). */
function problemText(t: Translate, problem: ObjectSegmentProblem): string {
  const { key, vars } = problemMessage(problem)
  return t(key, vars)
}

/**
 * Segment Objects' settings: the objects to cut out (1 to 6 names, in the
 * order the cutouts come back), where each cutout sits, its resolution and
 * optional extra instructions; below them, what a run holds. Each value is
 * read through the render-rules helpers the route and the server payload use,
 * so a stale or hand-written value shows as the value a run sends. The model
 * is fixed (Nano Banana 3 Segment), so no lever depends on another and no
 * stored value needs snapping (root CLAUDE.md Provider Enum Sync 12b).
 */
export function ConfigPanel({ data, onUpdate, nodeId }: ConfigProps<SegmentObjectsData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const placement = objectSegmentPlacement(data.placement)
  const resolution = objectSegmentResolution(data.resolution)
  const prompt = typeof data.prompt === "string" ? data.prompt : ""
  // The rows as typed (untrimmed), so typing a space is not undone.
  const rows = objectSegmentObjects(data.objects) && Array.isArray(data.objects) ? data.objects.map((o) => (typeof o === "string" ? o : "")) : []
  const hold = useHoldCredits(data)
  const images = objectSegmentImagesHeld(data)
  // A marked image wired in (and made) lets the names be left empty.
  const marked = useUnitUpstreamOutput(nodeId, "marked")
  const problem = objectSegmentProblem(data, marked !== undefined)
  const { maxChars } = OBJECT_SEGMENT_OBJECTS
  const setRows = (next: string[]) => onUpdate({ objects: next })
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label>{t("segmentObjects.objects")}</Label>
        {rows.map((text, i) => {
          const label = t("segmentObjects.objectN", { n: i + 1 })
          return (
            <div key={i} className="flex items-center gap-1.5">
              <Input
                aria-label={label}
                className="h-8 text-sm"
                value={text}
                maxLength={maxChars}
                placeholder={t("segmentObjects.objectPlaceholder")}
                onChange={(e) => setRows(rows.map((r, j) => (j === i ? e.target.value.slice(0, maxChars) : r)))}
              />
              <Button type="button" variant="ghost" size="icon-xs" aria-label={t("segmentObjects.objectRemove", { n: i + 1 })} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                <X />
              </Button>
            </div>
          )
        })}
        {rows.length < OBJECT_SEGMENT_MAX_OBJECTS && (
          <Button type="button" variant="outline" size="xs" className="self-start" onClick={() => setRows([...rows, ""])}>
            <Plus />
            {t("segmentObjects.objectAdd")}
          </Button>
        )}
        <p className="text-[11px] text-muted-foreground leading-snug">{t("segmentObjects.objectsHint", { max: OBJECT_SEGMENT_MAX_OBJECTS, chars: maxChars })}</p>
        {problem && (
          <p role="alert" className="text-[11px] text-destructive leading-snug">{problemText(t, problem)}</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("segmentObjects.placement")}</Label>
        <Select value={placement} onValueChange={(v) => onUpdate({ placement: objectSegmentPlacement(v) })}>
          <SelectTrigger aria-label={t("segmentObjects.placement")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {OBJECT_SEGMENT_PLACEMENTS.map((p) => (
              <SelectItem key={p} value={p}>{t(PLACEMENT_KEYS[p].label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground leading-snug">{t(PLACEMENT_KEYS[placement].hint)}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("segmentObjects.resolution")}</Label>
        <Select value={resolution} onValueChange={(v) => onUpdate({ resolution: objectSegmentResolution(v) })}>
          <SelectTrigger aria-label={t("segmentObjects.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {OBJECT_SEGMENT_RESOLUTIONS.map((r) => (
              <SelectItem key={r} value={r}>{r}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground leading-snug">{t("segmentObjects.resolutionHint")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="segment-objects-prompt">{t("segmentObjects.prompt")}</Label>
        <Textarea
          id="segment-objects-prompt"
          className="min-h-[64px] text-sm resize-y"
          value={prompt}
          maxLength={OBJECT_SEGMENT_PROMPT_MAX}
          placeholder={t("segmentObjects.promptPlaceholder")}
          onChange={(e) => onUpdate({ prompt: e.target.value.slice(0, OBJECT_SEGMENT_PROMPT_MAX) })}
        />
        <div className="flex items-start justify-end gap-2">
          <span data-testid="segment-objects-prompt-count" aria-live="polite" className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
            {`${prompt.length} / ${OBJECT_SEGMENT_PROMPT_MAX}`}
          </span>
        </div>
      </div>

      {hasCredits() && (
        <p className="text-[11px] text-muted-foreground leading-snug border-t border-border pt-2">
          {objectSegmentObjects(data.objects)
            ? t("segmentObjects.hold", { credits: hold, images })
            : t("segmentObjects.holdMarked", { credits: hold, images })}
        </p>
      )}
    </div>
  )
}
