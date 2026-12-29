import {
  MESH_TEXTURE_FORMATS,
  MESH_TEXTURE_LINK_MAX_BYTES,
  MESH_TEXTURE_LINK_MAX_LENGTH,
  MESH_TEXTURE_RESOLUTIONS,
  meshTextureFormat,
  meshTextureLinkProblem,
  meshTextureProblem,
  meshTextureResolution,
  meshTextureRunSettings,
  type MeshTextureResolution,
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
import { modelProblemMessage, problemMessage, problemVars } from "./exec"
import { creditId } from "./price-id"
import type { TextureAMeshData } from "./types"

const PRICE_ROWS: Readonly<Record<string, number>> = definition.priceRows

/**
 * What a run of `data` holds and is charged: the price of the row of its
 * texture size (price-id.ts, the backend price.ee.ts rule), the editor's price
 * mirror until the server answers. 0 with credits off.
 */
export function useRunCredits(data: Readonly<Record<string, unknown>>): number {
  const id = creditId(data)
  return useModelCredits(id, PRICE_ROWS[id] ?? PRICE_ROWS[definition.type] ?? 0)
}

const RESOLUTION_KEYS: Readonly<Record<MeshTextureResolution, MessageKey>> = {
  "4k": "textureMesh.resolution4k",
  "8k": "textureMesh.resolution8k",
}

/** The UV select's values: the model's own choice, keep, or make a new one (a Select item cannot hold an empty value). */
const UV_AUTO = "auto"
const UV_KEEP = "keep"
const UV_NEW = "new"

/** The size limit of a linked model, in MB, as the hint says it. */
const linkMaxMb = (): number => Math.floor(MESH_TEXTURE_LINK_MAX_BYTES / 1_000_000)

/**
 * Texture a Mesh's settings: a link to the model (used when none is wired),
 * the texture size, the file format and the UV layout. Each value is read
 * through the render-rules helpers the route and the server payload use, so a
 * stale or hand-written value shows as the value a run sends. Every lever
 * applies to every run (one model, no provider menu), so none is hidden and
 * none goes stale; a value the model refuses (STL, a link to another kind of
 * file) is named under its field by the same rule the server refuses a run
 * with, which still holds for a node this panel never opened.
 */
export function ConfigPanel({ data, onUpdate }: ConfigProps<TextureAMeshData> & { readonly kit: UnitConfigKit; readonly nodeId: string }) {
  const t = useT()
  const run = meshTextureRunSettings(data)
  const link = typeof data.meshUrl === "string" ? data.meshUrl : ""
  const linkProblem = link.trim() === "" ? undefined : meshTextureLinkProblem(link.trim())
  const linkMessage = linkProblem ? modelProblemMessage(linkProblem.code, linkProblem.format) : undefined
  const problem = meshTextureProblem(data)
  const formatProblem = problem?.code === "stl-format" || problem?.code === "format-unknown" ? problemMessage(problem) : undefined
  const uv = run.preserveUv === undefined ? UV_AUTO : run.preserveUv ? UV_KEEP : UV_NEW

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-muted-foreground leading-snug">{t("textureMesh.hint")}</p>
      <p className="text-[11px] text-muted-foreground leading-snug">{t("textureMesh.modelHint")}</p>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="texture-a-mesh-link">{t("textureMesh.meshUrl")}</Label>
        <Input
          id="texture-a-mesh-link"
          type="url"
          inputMode="url"
          className="h-8 text-sm"
          maxLength={MESH_TEXTURE_LINK_MAX_LENGTH}
          value={link}
          placeholder="https://"
          aria-invalid={linkMessage ? true : undefined}
          onChange={(e) => onUpdate({ meshUrl: e.target.value === "" ? undefined : e.target.value })}
        />
        {linkMessage
          ? <p role="alert" className="text-[11px] text-destructive leading-snug">{t(linkMessage.key, problemVars(linkMessage, t))}</p>
          : <p className="text-[11px] text-muted-foreground leading-snug">{t("textureMesh.meshUrlHint", { mb: linkMaxMb() })}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("textureMesh.resolution")}</Label>
        <Select value={run.textureResolution} onValueChange={(v) => onUpdate({ textureResolution: meshTextureResolution(v) })}>
          <SelectTrigger aria-label={t("textureMesh.resolution")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {MESH_TEXTURE_RESOLUTIONS.map((r) => (
              <SelectItem key={r} value={r}>{t(RESOLUTION_KEYS[r])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {run.textureResolution === "8k" && <p className="text-[11px] text-muted-foreground leading-snug">{t("textureMesh.resolution8kHint")}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("textureMesh.fileFormat")}</Label>
        <Select value={run.fileFormat} onValueChange={(v) => onUpdate({ fileFormat: meshTextureFormat(v) })}>
          <SelectTrigger aria-label={t("textureMesh.fileFormat")} aria-invalid={formatProblem ? true : undefined}><SelectValue /></SelectTrigger>
          <SelectContent>
            {MESH_TEXTURE_FORMATS.map((f) => (
              <SelectItem key={f} value={f}>{f.toUpperCase()}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {formatProblem && <p role="alert" className="text-[11px] text-destructive leading-snug">{t(formatProblem.key)}</p>}
        {!formatProblem && !model3dIsSingleFile(run.fileFormat) && <p className="text-[11px] text-muted-foreground leading-snug">{t("textureMesh.packageHint", { format: run.fileFormat.toUpperCase() })}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label>{t("textureMesh.preserveUv")}</Label>
        <Select value={uv} onValueChange={(v) => onUpdate({ preserveUv: v === UV_KEEP ? true : v === UV_NEW ? false : undefined })}>
          <SelectTrigger aria-label={t("textureMesh.preserveUv")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={UV_AUTO}>{t("textureMesh.preserveUvAuto")}</SelectItem>
            <SelectItem value={UV_KEEP}>{t("textureMesh.preserveUvOn")}</SelectItem>
            <SelectItem value={UV_NEW}>{t("textureMesh.preserveUvOff")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
