"use client"

/**
 * Under Generate Image's and Modify Image's references, while a video is wired
 * into the Video Reference input (decided 2026-12-23): what the model takes
 * (one file, its formats, length and size, read from the catalog), or, when
 * the run cannot use the video, why — the sentence the Run is refused with
 * before anything is sent. The server checks the file itself.
 */

import { imageVideoReferenceOf, imageVideoReferenceProblem } from "@nodaro/shared/model-catalog"
import { useT } from "@/lib/i18n"
import { useCatalogModelLabel } from "@/lib/catalog-model-text"
import { imageVideoReferenceProblemText } from "@/lib/image-video-reference-text"

const FORMAT_LABELS: Readonly<Record<string, string>> = { mp4: "MP4", mov: "MOV", webm: "WebM" }

export function VideoReferenceNote({ models, videoCount, masked }: {
  /** The models the run uses: the node's model, or every model of a run on several. */
  readonly models: readonly string[]
  /** How many videos are wired into the Video Reference input. */
  readonly videoCount: number
  /** Whether the node carries a mask, painted or wired (Modify Image). */
  readonly masked?: boolean
}) {
  const t = useT()
  const modelLabel = useCatalogModelLabel()
  if (videoCount <= 0 || models.length === 0) return null
  const problem = imageVideoReferenceProblem({ models, videoCount, masked })
  if (problem) {
    const text = imageVideoReferenceProblemText(problem, { multi: models.length > 1, label: modelLabel })
    return (
      <p className="text-[11px] text-amber-600 dark:text-amber-400" role="status" data-testid="video-reference-note">
        {text ? t(text.key, text.vars) : problem.message}
      </p>
    )
  }
  const spec = imageVideoReferenceOf(models[0])
  if (!spec) return null
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="video-reference-note">
      {t("imgcfg.videoReferenceNote", {
        model: modelLabel(models[0]),
        formats: spec.formats.map((f) => FORMAT_LABELS[f] ?? f).join(", "),
        minutes: Math.round(spec.maxSec / 60),
        mb: Math.round(spec.maxBytes / 1_000_000),
      })}
    </p>
  )
}
