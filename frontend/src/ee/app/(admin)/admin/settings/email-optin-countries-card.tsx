// Admin → Settings → where the sign-in window's "email me" box starts
// unticked (backend ee/lib/email-optin-config.ts). A saved list replaces the
// built-in one whole, so the field always starts from the list in force (the
// built-in one while none is saved), never from a sample. An empty list is
// refused; Reset puts the built-in list back in the field, to save.

import { useState } from "react"
import { MailCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useAdminSettings } from "@/ee/hooks/queries/use-admin-queries"
import { useUpdateSettingMutation } from "@/hooks/queries/use-app-settings-queries"

const KEY = "welcome_email_optin_off_countries"

/** Country codes as the server stores them: capitals, split on spaces, commas or lines. */
function codesOf(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean)
}

export function EmailOptInCountriesCard() {
  const { data: settings } = useAdminSettings()
  const update = useUpdateSettingMutation()
  const stored = settings?.welcome_email_optin_off_countries ?? []
  const builtIn = settings?.welcome_email_optin_builtin_countries ?? []
  const inForce = stored.length > 0 ? stored : builtIn
  // null: untouched, the field shows the list in force.
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const value = text ?? inForce.join(" ")
  const list = codesOf(value)
  const changed = JSON.stringify(list) !== JSON.stringify(inForce)

  const save = async () => {
    setError(null)
    if (list.length === 0) {
      setError("The list cannot be empty. Reset to the built-in list to start again.")
      return
    }
    try {
      await update.mutateAsync({ key: KEY, value: list })
      setText(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save")
    }
  }

  return (
    <div className="border rounded-lg p-4 bg-card">
      <div className="flex items-center gap-2 mb-4">
        <MailCheck className="h-4 w-4 text-muted-foreground" />
        <h2 className="font-medium">Sign-in email box</h2>
      </div>
      <div className="space-y-2">
        <Label htmlFor="email-off-countries">Email box unticked in these countries</Label>
        <p className="text-xs text-muted-foreground">
          Two-letter country codes (ISO 3166), separated by spaces. In these countries, and wherever the visitor&apos;s
          country is not known, the &quot;email me&quot; box in the sign-in window starts unticked, and a box that arrives
          ticked is not taken as a yes; elsewhere it starts ticked. This list replaces the built-in one whole.{" "}
          {stored.length > 0 ? "A list of its own is saved." : "Showing the built-in list (nothing saved)."}
        </p>
        <Textarea id="email-off-countries" rows={3} value={value} onChange={(e) => setText(e.target.value)} />
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void save()} disabled={!settings || !changed || update.isPending}>
            Save the list
          </Button>
          <Button size="sm" variant="outline" onClick={() => setText(builtIn.join(" "))} disabled={!settings || builtIn.length === 0}>
            Reset to the built-in list
          </Button>
        </div>
      </div>
    </div>
  )
}
