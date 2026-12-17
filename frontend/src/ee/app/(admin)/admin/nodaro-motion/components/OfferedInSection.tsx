// Admin → Video Remake, "Offered in" (video-remake-offer.ts): one row per listed engine or choice, one tick per
// environment, saved on its own with its own button (PUT /v1/admin/video-remake/offer, the body `{ offer }`). Not a
// stored settings section: the page's Save, a loaded set and Save all never touch it.
//
// Beside a tick whose environment's engine package does not run the id, a note: the tick can be saved, but has no
// effect there until the package runs it. An environment the setting names and no package reports is shown ticked,
// so it can be taken back.

import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import type { VideoRemakeOffer } from "@/lib/api"
import {
  OFFERED_IN_HEADING,
  OFFERED_IN_HINT,
  OFFER_ENVIRONMENT_UNREPORTED,
  OFFER_NOTHING_LISTED,
  OFFER_NOT_RUN_THERE,
  offerTicksOf,
  offerToSaved,
  offerWithTick,
} from "../video-remake-offer"
import { useSaveVideoRemakeOffer, useVideoRemakeOffer } from "../use-video-remake-offer"

/** Said while no environment reports its engine package. */
const NO_ENVIRONMENTS = "No environment reports its engine package yet."

export function OfferedInSection() {
  const query = useVideoRemakeOffer()
  const save = useSaveVideoRemakeOffer()
  // The ticks changed since the setting loaded (null: none, the draft follows what is stored).
  const [edits, setEdits] = useState<VideoRemakeOffer | null>(null)
  const id = useId()
  const hintId = `${id}-hint`
  const view = query.data
  const draft = view ? offerToSaved(edits ?? view.offer, view) : {}
  const changed = !!view && JSON.stringify(draft) !== JSON.stringify(offerToSaved(view.offer, view))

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
    <section aria-labelledby={`${id}-heading`} className="mb-6 rounded-lg border p-4" data-testid="offered-in">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
        <h2 id={`${id}-heading`} className="text-base font-semibold">
          {OFFERED_IN_HEADING}
        </h2>
        <Button size="sm" className="min-h-9" disabled={!changed || save.isPending} onClick={() => void onSave()}>
          {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          Save offer
        </Button>
      </div>
      <p id={hintId} className="mb-3 text-xs text-muted-foreground">
        {OFFERED_IN_HINT}
      </p>
      {view ? (
        <div className="flex flex-col gap-3 text-sm">
          {view.ids.length === 0 && <p className="text-xs text-muted-foreground">{OFFER_NOTHING_LISTED}</p>}
          {view.ids.length > 0 && view.environments.length === 0 && <p className="text-xs text-muted-foreground">{NO_ENVIRONMENTS}</p>}
          {view.ids.map((item) => (
            <fieldset key={item.id} className="flex min-w-0 flex-col gap-2 rounded-md border p-3" aria-describedby={hintId}>
              <legend className="px-1 font-medium">{item.name}</legend>
              <span className="text-xs text-muted-foreground">{item.type === "choice" ? "A per-run choice" : "An engine"}</span>
              {offerTicksOf(view, item.id, draft).map((tick) => {
                const boxId = `${id}-${item.id}-${tick.environment}`
                const noteId = `${boxId}-note`
                const note = tick.runs === false ? OFFER_NOT_RUN_THERE : tick.reported ? null : OFFER_ENVIRONMENT_UNREPORTED
                return (
                  <div key={tick.environment} className="flex min-w-0 items-start gap-2">
                    <Checkbox
                      id={boxId}
                      className="mt-0.5"
                      checked={draft[item.id]?.environments.includes(tick.environment) ?? false}
                      aria-describedby={note ? noteId : undefined}
                      onCheckedChange={(on) => {
                        save.reset()
                        setEdits(offerWithTick(draft, view, item.id, tick.environment, on === true))
                      }}
                    />
                    <div className="flex min-w-0 flex-col">
                      <Label htmlFor={boxId} className="font-normal">
                        {tick.environment}
                      </Label>
                      {note && (
                        <span id={noteId} className="text-xs text-amber-700 dark:text-amber-400">
                          {note}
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
