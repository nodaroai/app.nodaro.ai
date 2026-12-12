import { useState } from "react"
import { Bell, Plus, Trash2, Loader2, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

import {
  useAdminAlerts,
  useCreateAlertMutation,
  useUpdateAlertMutation,
  useDeleteAlertMutation,
} from "@/ee/hooks/queries/use-admin-queries"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"

interface Alert {
  readonly id: string
  readonly alert_type: string
  readonly threshold: number
  readonly user_id: string | null
  readonly is_enabled: boolean
  readonly created_at: string
}

const ALERT_TYPE_LABELS: Record<string, string> = {
  cost_overrun: "Cost Overrun",
  credit_low: "Low Credits",
  usage_spike: "Usage Spike",
}

/** An alert on what generations cost the platform, in dollars. */
const COST_ALERT = "cost_overrun"

/**
 * What the page offers and says, by whether the deployment hides its provider
 * details: there, what generations cost the platform is told nowhere, so no
 * alert is set on it and none is listed.
 */
function alertsCopy(providerDetailsHidden: boolean) {
  return providerDetailsHidden
    ? {
        title: "Alerts",
        createTitle: "New Alert",
        firstType: "credit_low",
        types: ["credit_low", "usage_spike"],
        empty: "Create alerts to monitor low credits and usage spikes.",
      }
    : {
        title: "Cost Alerts",
        createTitle: "Create Cost Alert",
        firstType: COST_ALERT,
        types: [COST_ALERT, "credit_low", "usage_spike"],
        empty: "Create alerts to monitor cost overruns, low credits, and usage spikes.",
      }
}

export default function AdminAlertsPage() {
  const providerDetailsHidden = useProviderDetailsHidden()
  const copy = alertsCopy(providerDetailsHidden)
  const { data: alertsResult, isLoading: loading, error: queryError } = useAdminAlerts()
  const alerts: ReadonlyArray<Alert> = ((alertsResult?.data ?? []) as ReadonlyArray<Alert>).filter(
    (alert) => !providerDetailsHidden || alert.alert_type !== COST_ALERT,
  )
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  // Form state. Null until a type is picked: the first type offered, which the
  // deployment's answer can change after the first render.
  const [pickedAlertType, setPickedAlertType] = useState<string | null>(null)
  const newAlertType = pickedAlertType !== null && copy.types.includes(pickedAlertType) ? pickedAlertType : copy.firstType
  const [newThreshold, setNewThreshold] = useState("100")

  const createAlertMut = useCreateAlertMutation()
  const updateAlertMut = useUpdateAlertMutation()
  const deleteAlertMut = useDeleteAlertMutation()

  const handleCreate = async () => {
    setSaving(true)
    setError(null)
    try {
      await createAlertMut.mutateAsync({
        alertType: newAlertType,
        threshold: Number(newThreshold) || 0,
        isEnabled: true,
      })
      setDialogOpen(false)
      setPickedAlertType(null)
      setNewThreshold("100")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create alert")
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (alert: Alert) => {
    setError(null)
    try {
      await updateAlertMut.mutateAsync({ id: alert.id, isEnabled: !alert.is_enabled })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update alert")
    }
  }

  const handleDelete = async (id: string) => {
    setError(null)
    try {
      await deleteAlertMut.mutateAsync(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete alert")
    }
  }

  if (loading && alerts.length === 0) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-primary-ink" />
          <h1 className="text-xl font-bold">{copy.title}</h1>
        </div>

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button size="sm">
              <Plus className="h-4 w-4 mr-2" />
              New Alert
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{copy.createTitle}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <div className="space-y-2">
                <Label htmlFor="alert-type">Alert Type</Label>
                <Select value={newAlertType} onValueChange={setPickedAlertType}>
                  <SelectTrigger id="alert-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {copy.types.map((type) => (
                      <SelectItem key={type} value={type}>
                        {ALERT_TYPE_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="threshold">
                  Threshold {newAlertType === "cost_overrun" ? "(USD)" : newAlertType === "credit_low" ? "(credits)" : "(% above normal)"}
                </Label>
                <Input
                  id="threshold"
                  type="number"
                  min={0}
                  value={newThreshold}
                  onChange={(e) => setNewThreshold(e.target.value)}
                />
              </div>
              <Button onClick={handleCreate} disabled={saving} className="w-full">
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Creating...
                  </>
                ) : (
                  "Create Alert"
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {(error || queryError) && (
        <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-500 text-sm flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />
          {error || (queryError instanceof Error ? queryError.message : "Failed to load alerts")}
        </div>
      )}

      {alerts.length === 0 ? (
        <div className="border rounded-lg p-8 bg-card text-center">
          <Bell className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
          <p className="text-muted-foreground">No alerts configured yet.</p>
          <p className="text-sm text-muted-foreground mt-1">{copy.empty}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className="border rounded-lg p-4 bg-card flex items-center gap-4"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm">
                    {ALERT_TYPE_LABELS[alert.alert_type] ?? alert.alert_type}
                  </span>
                  <Badge variant={alert.is_enabled ? "default" : "secondary"}>
                    {alert.is_enabled ? "Active" : "Disabled"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Threshold: {alert.alert_type === "cost_overrun"
                    ? `$${alert.threshold}`
                    : alert.alert_type === "usage_spike"
                      ? `${alert.threshold}% above normal`
                      : `${alert.threshold} credits`}
                </p>
                <p className="text-xs text-muted-foreground">
                  Created: {new Date(alert.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleToggle(alert)}
                  className="h-8"
                >
                  {alert.is_enabled ? "Disable" : "Enable"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleDelete(alert.id)}
                  className="h-8 text-red-500 hover:text-red-600 hover:bg-red-500/10"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
