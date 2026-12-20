"use client"

import { useT } from "@/lib/i18n"
import { defaultVideoAspectRatio } from "@nodaro/shared/models"
import type { FieldMappings } from "@/types/nodes"
import { AspectRatioSelector } from "./aspect-ratio-selector"
import { MappableField } from "./mappable-field"
import { getAspectRatiosForVideoModel } from "./model-options"
import type { SourceNodeInfo } from "./types"

/** The Muse Video 2.0 node data these fields read and write. */
export interface MuseVideo2FieldData {
  readonly aspectRatio?: string
}

/**
 * Muse Video 2.0's levers in a video config panel (Generate Video and the
 * legacy Image to Video / Text to Video, decided 2026-12-19): the aspect ratio
 * on every run (a start frame always rides as a reference image, so a run with
 * a frame wired and no ratio chosen takes the ratio nearest the frame's shape;
 * the note says so). Sound is always generated (no switch), there is no
 * resolution choice (720p only), no negative prompt and no seed (the catalog's
 * `noNegativePrompt` / `noSeed`), and no end frame.
 */
export function MuseVideo2Fields({
  provider,
  data,
  onUpdate,
  showAspectRatio = true,
  frameWired,
  showReferenceLimits,
  sources,
  fieldMappings,
  onMapField,
}: {
  readonly provider: string
  readonly data: MuseVideo2FieldData
  readonly onUpdate: (updates: Partial<MuseVideo2FieldData>) => void
  /** False where the panel renders its own aspect selector (the legacy Text to Video panel). */
  readonly showAspectRatio?: boolean
  /** A start frame is wired: an unset aspect ratio follows the frame's shape, so no ratio shows as chosen. */
  readonly frameWired: boolean
  /** References are wired: the limits the run is held to are shown. */
  readonly showReferenceLimits: boolean
  readonly sources: ReadonlyArray<SourceNodeInfo>
  readonly fieldMappings: FieldMappings
  readonly onMapField: (field: string, sourceNodeId: string | null) => void
}) {
  const t = useT()
  return (
    <>
      {showAspectRatio && (
      <MappableField field="aspectRatio" label={t("field.aspectRatio")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField}>
        <AspectRatioSelector
          options={getAspectRatiosForVideoModel(provider)}
          value={data.aspectRatio || (frameWired ? "" : defaultVideoAspectRatio(provider))}
          onValueChange={(v) => onUpdate({ aspectRatio: v })}
        />
        {frameWired && !data.aspectRatio && (
          <p className="text-[11px] text-muted-foreground mt-1">{t("vidcfg.magi2AspectFollowsFrame")}</p>
        )}
      </MappableField>
      )}
      {showReferenceLimits && (
        <p className="text-[11px] leading-snug text-muted-foreground px-1">{t("vidcfg.museVideo2RefLimits")}</p>
      )}
      <p className="text-[11px] text-muted-foreground px-1">{t("vidcfg.museVideo2Note")}</p>
    </>
  )
}
