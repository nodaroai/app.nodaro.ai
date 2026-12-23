"use client"

/**
 * Under Modify Image's mask: what a masked edit runs with on a model whose own
 * mask limits the request (its catalog `maskedEdit`: Nano Banana 3), read from
 * the catalog — the ratio it runs at, that it takes no background, how
 * many input images, and that it takes no video reference. Shown only while the node carries a mask, painted or
 * wired. The stored settings are left as they are: the run is fitted on the
 * server (`normalizeModelInput` with `masked`), which keeps them for an edit
 * without a mask.
 */

import { getModel, isAutoAspectToken } from "@nodaro/shared/model-catalog"
import { useT } from "@/lib/i18n"
import { useCatalogModelLabel } from "@/lib/catalog-model-text"

export function MaskedEditNote({ provider, masked }: {
  /** The model the node runs. */
  readonly provider: string
  /** Whether the node carries a mask, painted or wired (`nodeIsMasked`). */
  readonly masked: boolean
}) {
  const t = useT()
  const modelLabel = useCatalogModelLabel()
  const rule = getModel(provider)?.maskedEdit
  if (!masked || !rule) return null
  const lines = [
    rule.aspectRatio !== undefined && isAutoAspectToken(rule.aspectRatio) ? t("imgcfg.maskedEditAuto", { model: modelLabel(provider) }) : undefined,
    rule.noBackground === true ? t("imgcfg.maskedEditNoBackground") : undefined,
    rule.maxInputImages !== undefined ? t("imgcfg.maskedEditImages", { count: rule.maxInputImages }) : undefined,
    rule.noVideo === true ? t("imgcfg.maskedEditNoVideo") : undefined,
  ].filter((line): line is string => line !== undefined)
  if (lines.length === 0) return null
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="masked-edit-note">
      {lines.join(" ")}
    </p>
  )
}
