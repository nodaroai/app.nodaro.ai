import { useEffect } from "react"
import {
  IMAGE_MODEL3D_DETAILS,
  IMAGE_MODEL3D_FACE_COUNTS,
  IMAGE_MODEL3D_QUALITIES,
  IMAGE_MODEL3D_TEXTURES,
  imageModel3dDetailAllowed,
  imageModel3dFormat,
  imageModel3dFormats,
  imageModel3dProblem,
  imageModel3dQuality,
  imageModel3dTexture,
  type ImageModel3dDetail,
  type ImageModel3dTexture,
} from "@nodaro/render-rules"
import { model3dIsSingleFile } from "@nodaro/shared/media"
import { useT, type MessageKey } from "@/lib/i18n"
import { useModelCredits } from "@/hooks/use-model-credit-cost"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import type { UnitConfigKit } from "../exec-kit"
import { definition } from "./definition.generated"
import { problemMessage, problemVars, QUALITY_KEYS } from "./exec"
import { creditId } from "./price-id"
import type { ImageTo3dData } from "./types"

const PRICE_ROWS: Readonly<Record<string, number>> = definition.priceRows

/**
 * What a run of `data` holds and is charged: the price of the row of its
 * geometry quality and texture (price-id.ts, the backend price.ee.ts rule),
 * the editor's price mirror until the server answers. 0 with credits off.
 */
export function useRunCredits(data: Readonly<Record<string, unknown>>): number {
  const id = creditId(data)
  return useModelCredits(id, PRICE_ROWS[id] ?? PRICE_ROWS[definition.type] ?? 0)
}

const TEXTURE_KEYS: Readonly<Record<ImageModel3dTexture, MessageKey>> = {
  none: "imageTo3d.textureNone",
  "4k": "imageTo3d.texture4k",
  "8k": "imageTo3d.texture8k",
}
const DETAIL_KEYS: Readonly<Record<ImageModel3dDetail, MessageKey>> = {
  micro: "imageTo3d.detailMicro",
  smooth: "imageTo3d.detailSmooth",
}
/** The select's value for "no geometry detail" (a Select item cannot hold an empty value). */
const DETAIL_AUTO = "auto"
const grouped = (n: number): string => n.toLocaleString("en-US")

/**
 * The settings a stored node must drop so a run is never sent a combination
 * the model refuses: a geometry detail below High quality, and STL when a
 * texture is on (the format falls back to GLB). Pure, so the panel's effect
 * and its test read one rule. Empty when nothing is stale.
 */
export function staleSettingsPatch(data: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const detail = data.geometryDetail
  if (detail !== undefined && detail !== null && detail !== "" && !imageModel3dDetailAllowed(imageModel3dQuality(data.geometryQuality))) patch.geometryDetail = undefined
  const texture = imageModel3dTexture(data.texture)
  const format = imageModel3dFormat(data.fileFormat)
  if (!imageModel3dFormats(texture).includes(format)) patch.fileFormat = imageModel3dFormats(texture)[0]
  return patch
}

/**
 * Image to 3D's settings: the geometry quality, the texture, the file format
 * and, optionally, a face count and a geometry detail. Each value is read
 * through the render-rules helpers the route and the server payload use, so a
 * stale or hand-written value shows as the value a run sends. The levers
 * depend on each other: a geometry detail is offered only from High quality
 * up, and STL only without a texture. A lever that stops applying is hidden,
 * and its stored value is cleared or snapped to a valid one (the effect below)
 * — the same rule the server refuses a run with (`imageModel3dProblem`), which
 * still holds for a node this panel never opened.
 */
export function ConfigPanel({ data, onUpdate }: ConfigProps<ImageTo3dData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const quality = imageModel3dQuality(data.geometryQuality)
  const texture = imageModel3dTexture(data.texture)
  const formats = imageModel3dFormats(texture)
  const format = imageModel3dFormat(data.fileFormat)
  const detailAllowed = imageModel3dDetailAllowed(quality)
  const detail = IMAGE_MODEL3D_DETAILS.find((d) => d === data.geometryDetail)
  const faceRange = IMAGE_MODEL3D_FACE_COUNTS[quality]
  const faceCount = typeof data.faceCount === "number" && Number.isFinite(data.faceCount) ? String(data.faceCount) : ""
  const problem = imageModel3dProblem(data)
  const faceProblem = problem && (problem.code === "face-count-range" || problem.code === "face-count-whole") ? problem : null

  // The fail-safe: a value the current quality or texture no longer allows is cleared or snapped.
  const stale = staleSettingsPatch(data)
  const staleKey = JSON.stringify(Object.entries(stale).map(([k, v]) => [k, v ?? null]))
  useEffect(() => {
    if (staleKey !== "[]") onUpdate(stale)
    // `stale` is derived from the same values `staleKey` spells, so the key alone decides a re-run.
  }, [staleKey])

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-muted-foreground leading-snug">{t("imageTo3d.photosHint")}</p>

      <div className="flex flex-col gap-1.5">
        <Label>{t("imageTo3d.quality")}</Label>
        <Select value={quality} onValueChange={(v) => onUpdate({ geometryQuality: imageModel3dQuality(v) })}>
          <SelectTrigger aria-label={t("imageTo3d.quality")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {IMAGE_MODEL3D_QUALITIES.map((q) => (
              <SelectItem key={q} value={q}>{t(QUALITY_KEYS[q])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {quality === "ultra" && <p className="text-[11px] text-muted-foreground leading-snug">{t("imageTo3d.qualityUltraHint")}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("imageTo3d.texture")}</Label>
        <Select value={texture} onValueChange={(v) => onUpdate({ texture: imageModel3dTexture(v) })}>
          <SelectTrigger aria-label={t("imageTo3d.texture")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {IMAGE_MODEL3D_TEXTURES.map((x) => (
              <SelectItem key={x} value={x}>{t(TEXTURE_KEYS[x])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("imageTo3d.fileFormat")}</Label>
        <Select value={formats.includes(format) ? format : formats[0]} onValueChange={(v) => onUpdate({ fileFormat: imageModel3dFormat(v) })}>
          <SelectTrigger aria-label={t("imageTo3d.fileFormat")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {formats.map((f) => (
              <SelectItem key={f} value={f}>{f.toUpperCase()}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!model3dIsSingleFile(format) && <p className="text-[11px] text-muted-foreground leading-snug">{t("imageTo3d.packageHint", { format: format.toUpperCase() })}</p>}
        {texture !== "none" && <p className="text-[11px] text-muted-foreground leading-snug">{t("imageTo3d.stlHint")}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="image-to-3d-face-count">{t("imageTo3d.faceCount")}</Label>
        <Input
          id="image-to-3d-face-count"
          type="number"
          inputMode="numeric"
          className="h-8 text-sm"
          min={faceRange.min}
          max={faceRange.max}
          step={1000}
          value={faceCount}
          placeholder={t("imageTo3d.faceCountAuto")}
          aria-invalid={faceProblem ? true : undefined}
          onChange={(e) => {
            const n = e.target.value.trim() === "" ? undefined : Number(e.target.value)
            onUpdate({ faceCount: n !== undefined && Number.isFinite(n) ? n : undefined })
          }}
        />
        {faceProblem
          ? <p role="alert" className="text-[11px] text-destructive leading-snug">{t(problemMessage(faceProblem).key, problemVars(problemMessage(faceProblem), t))}</p>
          : <p className="text-[11px] text-muted-foreground leading-snug">{t("imageTo3d.faceCountHint", { min: grouped(faceRange.min), max: grouped(faceRange.max) })}</p>}
      </div>

      {detailAllowed ? (
        <div className="flex flex-col gap-1.5">
          <Label>{t("imageTo3d.geometryDetail")}</Label>
          <Select value={detail ?? DETAIL_AUTO} onValueChange={(v) => onUpdate({ geometryDetail: IMAGE_MODEL3D_DETAILS.find((d) => d === v) })}>
            <SelectTrigger aria-label={t("imageTo3d.geometryDetail")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={DETAIL_AUTO}>{t("imageTo3d.detailAuto")}</SelectItem>
              {IMAGE_MODEL3D_DETAILS.map((d) => (
                <SelectItem key={d} value={d}>{t(DETAIL_KEYS[d])}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground leading-snug">{t("imageTo3d.detailNeedsHigh")}</p>
      )}
    </div>
  )
}
