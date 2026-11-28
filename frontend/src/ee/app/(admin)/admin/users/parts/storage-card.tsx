import { useState } from "react"
import { HardDrive, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAdminChangeStorageMutation, type AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { formatBytes } from "../user-admin-helpers"

const GB = 1024 * 1024 * 1024

const STORAGE_LIMIT_OPTIONS: ReadonlyArray<{ readonly label: string; readonly bytes: number }> = [
  { label: "1 GB (Free)", bytes: 1 * GB },
  { label: "10 GB (Basic)", bytes: 10 * GB },
  { label: "25 GB (Standard)", bytes: 25 * GB },
  { label: "50 GB (Pro)", bytes: 50 * GB },
  { label: "200 GB (Business)", bytes: 200 * GB },
  { label: "500 GB (Enterprise)", bytes: 500 * GB },
]

/** The share of the storage limit in use, 0-100. */
export function storageUsagePercent(user: Pick<AdminUser, "storage_used_bytes" | "storage_limit_bytes">): number {
  return user.storage_limit_bytes > 0 ? Math.min(100, (user.storage_used_bytes / user.storage_limit_bytes) * 100) : 0
}

/** Storage Management: usage, and the limit (a preset or a custom size). Shared by the opened row and the dashboard. */
export function StorageManagementCard({ user, onChanged }: { readonly user: AdminUser; readonly onChanged: () => void }) {
  const [storagePreset, setStoragePreset] = useState<string>(() => {
    const match = STORAGE_LIMIT_OPTIONS.find((o) => o.bytes === user.storage_limit_bytes)
    return match ? String(match.bytes) : "custom"
  })
  const [customStorageGB, setCustomStorageGB] = useState(() => {
    const match = STORAGE_LIMIT_OPTIONS.find((o) => o.bytes === user.storage_limit_bytes)
    return match ? "" : String(Math.round(user.storage_limit_bytes / GB))
  })
  const [savingStorage, setSavingStorage] = useState(false)
  const changeStorageMut = useAdminChangeStorageMutation()

  const handleStorageChange = async () => {
    const bytes = storagePreset === "custom" ? Math.round(Number(customStorageGB) * GB) : Number(storagePreset)
    if (!bytes || bytes <= 0) {
      toast.error("Storage limit must be a positive number")
      return
    }
    setSavingStorage(true)
    try {
      await changeStorageMut.mutateAsync({ userId: user.id, storageLimitBytes: bytes })
      toast.success(`Storage limit updated to ${formatBytes(bytes)}`)
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update storage limit")
    } finally {
      setSavingStorage(false)
    }
  }

  const usagePercent = storageUsagePercent(user)

  return (
    <div className="border rounded-lg p-2.5 bg-card space-y-3">
      <div className="flex items-center gap-2 text-xs font-medium">
        <HardDrive className="h-4 w-4" />
        Storage Management
      </div>
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">Usage</span>
        <span className="font-mono font-medium">
          {formatBytes(user.storage_used_bytes)} / {formatBytes(user.storage_limit_bytes)}
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full transition-all ${
            usagePercent > 90 ? "bg-red-500" : usagePercent > 70 ? "bg-amber-500" : "bg-gradient-to-r from-cyan-500 to-blue-500"
          }`}
          style={{ width: `${usagePercent}%` }}
        />
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>{Math.round(usagePercent)}% used</span>
        <span>{formatBytes(Math.max(0, user.storage_limit_bytes - user.storage_used_bytes))} remaining</span>
      </div>
      <div className="text-xs font-medium pt-1">Set Limit</div>
      <Select value={storagePreset} onValueChange={setStoragePreset}>
        <SelectTrigger className="w-full" aria-label="Storage limit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="z-[9999]">
          {STORAGE_LIMIT_OPTIONS.map((opt) => (
            <SelectItem key={opt.bytes} value={String(opt.bytes)}>
              {opt.label}
            </SelectItem>
          ))}
          <SelectItem value="custom">Custom</SelectItem>
        </SelectContent>
      </Select>
      {storagePreset === "custom" && (
        <div className="flex items-center gap-2">
          <Input
            type="number"
            placeholder="GB"
            value={customStorageGB}
            onChange={(e) => setCustomStorageGB(e.target.value)}
            className="flex-1"
            min={1}
          />
          <span className="text-xs text-muted-foreground">GB</span>
        </div>
      )}
      <Button
        size="sm"
        disabled={savingStorage || (storagePreset === "custom" && (!customStorageGB || Number(customStorageGB) <= 0))}
        onClick={handleStorageChange}
        className="w-full"
      >
        {savingStorage ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <HardDrive className="h-3 w-3 mr-1" />}
        {savingStorage ? "Updating..." : "Apply"}
      </Button>
    </div>
  )
}
