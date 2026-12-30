// Admin → Settings → Interrupted text runs: whether the credits of a text run
// whose server stopped before its usage was recorded are returned (backend
// lib/app-settings.ts METERED_SWEEP_RETURN_UNKNOWN_COST_KEY). Saves on toggle,
// like the pricing safety switch beside it; off by default, and on only for a
// stored `true`, as the server reads it.

import { useState } from "react"
import { Undo2 } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useAdminSettings } from "@/ee/hooks/queries/use-admin-queries"
import { useUpdateSettingMutation } from "@/hooks/queries/use-app-settings-queries"

export function InterruptedTextRunsCard() {
  const { data: settings } = useAdminSettings()
  const update = useUpdateSettingMutation()
  const [error, setError] = useState<string | null>(null)
  const enabled = settings?.metered_sweep_return_unknown_cost ?? false

  const toggle = async (value: boolean) => {
    setError(null)
    try {
      await update.mutateAsync({ key: "metered_sweep_return_unknown_cost", value })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save")
    }
  }

  return (
    <div className="border rounded-lg p-4 bg-card">
      <div className="flex items-center gap-2 mb-4">
        <Undo2 className="h-4 w-4 text-muted-foreground" />
        <h2 className="font-medium">Interrupted text runs</h2>
      </div>
      <div className="flex items-center justify-between">
        <div className="pr-4">
          <Label htmlFor="interrupted-text-runs">Return the credits of interrupted text runs</Label>
          <div className="text-xs text-muted-foreground mt-0.5 space-y-1.5">
            <p>
              A text run is interrupted when our server stops before the run&apos;s usage is recorded. The run then ends
              by itself after about an hour.
            </p>
            <p>
              On: its credits are returned, even if the model had already answered. A user who cancels it gets them back
              too, once it has shown no sign of life for 40 minutes.
            </p>
            <p>Off: it is charged all the credits it held, cancelled or not.</p>
            <p>
              A run whose usage was recorded, or that is cancelled while it is still working, is charged as usual either
              way.
            </p>
            <p>
              Not covered: text steps that run in the background, such as Generate Script. The switch changes nothing for
              them.
            </p>
            <p>A change takes effect within about a minute. Turned on, it covers text runs that start after that.</p>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive mt-1">
              {error}
            </p>
          )}
        </div>
        <Switch
          id="interrupted-text-runs"
          checked={enabled}
          disabled={!settings || update.isPending}
          onCheckedChange={(value) => void toggle(value)}
        />
      </div>
    </div>
  )
}
