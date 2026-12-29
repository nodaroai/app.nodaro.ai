import { memo } from "react"
import { Box } from "lucide-react"
import type { Model3dResult } from "@nodaro/shared/media"
import { Model3dPreview } from "@/components/model3d/model3d-preview"
import { useT } from "@/lib/i18n"
import { GlassCard, StatusBadge, type OutputStatus } from "./shared"

interface Model3dOutputCardProps {
  label: string
  status: OutputStatus
  /** The finished model, as `model3dOutputOf` reads it off the run's output or the node's saved result. */
  model?: Model3dResult
  /** What a failed card says in place of "generation failed" (a deployment wallet's reason); absent: as before. */
  failedText?: string
}

/**
 * A 3D model result in a published app or a presentation (decided 2026-12-27):
 * a download card with the file's name, format and size, under a rotatable
 * preview when the model is a GLB a viewer may open (`Model3dPreview`: the
 * same rules as on the canvas). It has no picture and nothing to open in the
 * media viewer.
 */
function Model3dOutputCardImpl({ label, status, model, failedText }: Model3dOutputCardProps) {
  const t = useT()
  const working = status === "running" || status === "waiting"
  return (
    <GlassCard>
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{label}</span>
        <StatusBadge status={status} />
      </div>
      {model && !working ? (
        <Model3dPreview model={model} areaClassName="h-72" />
      ) : (
        <div className="flex h-24 flex-col items-center justify-center rounded-lg bg-muted/30 text-muted-foreground" data-testid="model3d-output-empty">
          <Box className={`w-8 h-8 mb-1 ${working ? "animate-pulse" : ""}`} aria-hidden="true" />
          <span className="text-xs">
            {status === "failed" ? (failedText ?? t("present.generationFailed")) : t("present.awaitingGeneration")}
          </span>
        </div>
      )}
    </GlassCard>
  )
}

export const Model3dOutputCard = memo(Model3dOutputCardImpl)
