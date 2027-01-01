import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n"
import { scenePlanErrorKey } from "@/lib/scene-plan-error"

export interface FailedScene {
  id: string
  /** 1-based, as the script numbers it. */
  number: number
  metadata: Record<string, unknown> | null
}

type SceneRow = { id: string; entity_key: string; status: string; metadata?: Record<string, unknown> | null }

/** The scenes whose shot plan failed, in the film's order. */
export function failedScenesOf(rows: readonly SceneRow[]): FailedScene[] {
  return rows
    .filter((row) => row.status === "failed")
    .map((row) => ({
      id: row.id,
      number: Number(row.metadata?.scene_index ?? row.entity_key.replace("scene_", "")),
      metadata: row.metadata ?? null,
    }))
    .sort((a, b) => a.number - b.number)
}

/** The film waits at these scenes: why each has no shots, and a retry that plans only that one again. */
export function FailedScenes({ scenes, busy, onRetry }: {
  scenes: readonly FailedScene[]
  busy: boolean
  onRetry: (sceneId: string) => void
}) {
  const t = useT()
  return (
    <div role="alert" className="mb-4 space-y-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm">
      {scenes.map((scene) => (
        <div key={scene.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-red-400">{t("pipe.scenePlanFailed", { n: scene.number })}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t(scenePlanErrorKey(scene.metadata))}</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onRetry(scene.id)}
            aria-label={`${t("common.retry")}: ${t("pipe.sceneNumber", { n: scene.number })}`}
          >
            {t("common.retry")}
          </Button>
        </div>
      ))}
    </div>
  )
}
