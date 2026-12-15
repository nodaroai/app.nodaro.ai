import { useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useSaveVideoRouteSwitches, useVideoRouteSwitches } from "@/ee/hooks/queries/use-video-route"
import type { VideoRouteSwitches, VideoRouteSwitchesView } from "@/ee/lib/video-route-api"

/**
 * Admin → Video route, "Switches per environment" (GET/PUT /v1/admin/video-routes/switches,
 * backend/src/ee/routes/admin-video-route-switches.ts): which runs the alternate route takes only
 * where it is switched on, and where a run it accepted and failed is run again on the default
 * provider. One tick per environment; staging and production share the database, so each row
 * names every environment it is on in. Nothing ticked: every switch off.
 *
 * DIRECTION: logical Tailwind properties only.
 */
export const RETRY_LABEL = "Retry on the default supplier when the alternate route fails a run it accepted"

export function switchLabel(model: string, taskType: string): string {
  return `The alternate route takes ${taskType} runs of ${model}`
}

/** Each environment once, in order: the row as the server stores it. */
function onceEach(environments: readonly string[]): string[] {
  return [...new Set(environments)].sort()
}

function toggled(environments: readonly string[], env: string, on: boolean): string[] {
  return onceEach(on ? [...environments, env] : environments.filter((e) => e !== env))
}

function savedOf(view: VideoRouteSwitchesView): VideoRouteSwitches {
  return { taskTypes: view.taskTypes, retry: view.retry }
}

function SwitchRow({ label, environments, on, onChange }: { label: string; environments: string[]; on: readonly string[]; onChange: (next: string[]) => void }) {
  return (
    <tr className="border-t">
      <th scope="row" className="py-2 pe-4 text-start font-normal">
        {label}
      </th>
      {environments.map((env) => (
        <td key={env} className="py-2 pe-4 text-center">
          <input type="checkbox" aria-label={`${label}: ${env}`} checked={on.includes(env)} onChange={(e) => onChange(toggled(on, env, e.target.checked))} />
        </td>
      ))}
    </tr>
  )
}

/** The form: the saved switches as drawn, edited here, saved whole. */
export function RouteSwitchesForm({ view, saving, onSave }: { view: VideoRouteSwitchesView; saving: boolean; onSave: (switches: VideoRouteSwitches) => void }) {
  const saved = useMemo(() => savedOf(view), [view])
  const [draft, setDraft] = useState<VideoRouteSwitches>(saved)
  // A newer saved view (this save's answer, or a fresh read) replaces the draft.
  const [shown, setShown] = useState(saved)
  if (shown !== saved) {
    setShown(saved)
    setDraft(saved)
  }
  const changed = JSON.stringify(draft) !== JSON.stringify(saved)

  const setPair = (model: string, taskType: string, environments: string[]) =>
    setDraft((d) => ({ ...d, taskTypes: { ...d.taskTypes, [model]: { ...(d.taskTypes[model] ?? {}), [taskType]: { environments } } } }))

  return (
    <>
      {view.environments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No environment has recorded itself yet. Each one does when it starts.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="pe-4 text-start font-normal">
                  Switch
                </th>
                {view.environments.map((env) => (
                  <th key={env} scope="col" className="pe-4 text-center font-mono font-normal">
                    {env}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.switchable.map(({ model, taskType }) => (
                <SwitchRow
                  key={`${model}:${taskType}`}
                  label={switchLabel(model, taskType)}
                  environments={view.environments}
                  on={draft.taskTypes[model]?.[taskType]?.environments ?? []}
                  onChange={(next) => setPair(model, taskType, next)}
                />
              ))}
              <SwitchRow label={RETRY_LABEL} environments={view.environments} on={draft.retry.environments} onChange={(next) => setDraft((d) => ({ ...d, retry: { environments: next } }))} />
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onSave(draft)} disabled={!changed || saving}>
          Save switches
        </Button>
        {changed && (
          <Button variant="outline" onClick={() => setDraft(saved)} disabled={saving}>
            Discard changes
          </Button>
        )}
      </div>
    </>
  )
}

export function RouteSwitchesSection() {
  const { data, isLoading, isError } = useVideoRouteSwitches()
  const save = useSaveVideoRouteSwitches()

  return (
    <section className="flex flex-col gap-2" aria-label="Switches per environment">
      <h2 className="font-medium">Switches per environment</h2>
      <p className="text-sm text-muted-foreground">
        Runs the alternate route takes only where it is switched on, and whether a run it accepted and then failed is run again on the
        default provider. Each switch is on only in the environments ticked; nothing ticked keeps these runs on the default provider. These
        switches are saved on their own, apart from the setting above, and new jobs use them within a few seconds.
      </p>
      {isLoading ? (
        <Loader2 className="size-5 animate-spin" aria-label="Loading the switches" />
      ) : isError || !data ? (
        <p className="text-sm text-destructive">Could not load the switches.</p>
      ) : (
        <RouteSwitchesForm
          view={data}
          saving={save.isPending}
          onSave={(switches) =>
            void save.mutateAsync(switches).then(
              () => toast.success("Switches saved. New jobs use them within a few seconds."),
              (error: unknown) => toast.error(error instanceof Error ? error.message : "Could not save the switches"),
            )
          }
        />
      )}
    </section>
  )
}
