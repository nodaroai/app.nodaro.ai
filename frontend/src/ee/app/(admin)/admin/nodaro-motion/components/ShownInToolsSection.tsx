// Admin → Video Remake, "Shown in Tools": per environment, which engines and choices the Tools pages list. It never
// changes what a run may name: the API and the MCP tools follow "Offered in" alone. Saved on its own with its own
// button (PUT /v1/admin/video-remake/tools-shown, the body `{ shown }`); not a stored settings section.
//
// The server takes at least one engine per environment, and a choice only with its engine; its message is said in place.

import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import type { VideoRemakeToolsShown, VideoRemakeToolsShownView } from "@/lib/api"
import { useSaveVideoRemakeToolsShown, useVideoRemakeToolsShown } from "../use-video-remake-tools-shown"

export const SHOWN_IN_TOOLS_HEADING = "Shown in Tools"
export const SHOWN_IN_TOOLS_HINT =
  "Which engines and choices people see on the Tools pages, per environment. It changes the Tools pages only: everything offered above stays available in the API and MCP. Saved on its own with the button below; not part of the stored settings sets."
/** Said beside a tick for an id its environment does not offer. */
export const SHOWN_NOT_OFFERED = "Not offered there: Tools shows it only once it is."

const shownOf = (view: VideoRemakeToolsShownView): VideoRemakeToolsShown => Object.fromEntries(view.environments.map((env) => [env.id, [...env.shown]]))

export function ShownInToolsSection() {
  const query = useVideoRemakeToolsShown()
  const save = useSaveVideoRemakeToolsShown()
  // The ticks changed since the setting loaded (null: none).
  const [edits, setEdits] = useState<VideoRemakeToolsShown | null>(null)
  const id = useId()
  const hintId = `${id}-hint`
  const view = query.data
  const draft = view ? (edits ?? shownOf(view)) : {}
  const changed = !!view && JSON.stringify(draft) !== JSON.stringify(shownOf(view))

  const tick = (environment: string, item: string, on: boolean) => {
    if (!view) return
    save.reset()
    const chosen = new Set(draft[environment])
    if (on) chosen.add(item)
    else chosen.delete(item)
    setEdits({ ...draft, [environment]: view.ids.map((entry) => entry.id).filter((entry) => chosen.has(entry)) })
  }

  const onSave = async () => {
    try {
      await save.mutateAsync(draft)
      setEdits(null)
      toast.success("Saved.")
    } catch {
      // Said in place (save.error).
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="mb-6 rounded-lg border p-4" data-testid="shown-in-tools">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
        <h2 id={`${id}-heading`} className="text-base font-semibold">
          {SHOWN_IN_TOOLS_HEADING}
        </h2>
        <Button size="sm" className="min-h-9" disabled={!changed || save.isPending} onClick={() => void onSave()}>
          {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          Save shown
        </Button>
      </div>
      <p id={hintId} className="mb-3 text-xs text-muted-foreground">
        {SHOWN_IN_TOOLS_HINT}
      </p>
      {view ? (
        <div className="flex flex-col gap-3 text-sm">
          {view.environments.length === 0 && <p className="text-xs text-muted-foreground">No environment reports its engine package yet.</p>}
          {view.environments.map((env) => (
            <fieldset key={env.id} className="flex min-w-0 flex-col gap-2 rounded-md border p-3" aria-describedby={hintId}>
              <legend className="px-1 font-medium">{env.id}</legend>
              {view.ids.map((item) => {
                const boxId = `${id}-${env.id}-${item.id}`
                const noteId = `${boxId}-note`
                const offered = env.offered[item.id] === true
                return (
                  <div key={item.id} className="flex min-w-0 items-start gap-2">
                    <Checkbox
                      id={boxId}
                      className="mt-0.5"
                      checked={draft[env.id]?.includes(item.id) ?? false}
                      aria-describedby={offered ? undefined : noteId}
                      onCheckedChange={(on) => tick(env.id, item.id, on === true)}
                    />
                    <div className="flex min-w-0 flex-col">
                      <Label htmlFor={boxId} className="font-normal">
                        {item.name}
                      </Label>
                      {!offered && (
                        <span id={noteId} className="text-xs text-amber-700 dark:text-amber-400">
                          {SHOWN_NOT_OFFERED}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </fieldset>
          ))}
        </div>
      ) : query.error ? (
        <p className="text-xs text-destructive">{query.error.message}</p>
      ) : (
        <p className="text-xs text-muted-foreground">Loading…</p>
      )}
      {save.error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {save.error.message}
        </p>
      )}
    </section>
  )
}
