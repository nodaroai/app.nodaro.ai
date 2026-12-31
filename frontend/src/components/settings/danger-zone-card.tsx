import { useId, useState } from "react"
import { Loader2, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { getAuthHeaders } from "@/lib/api"
import { useAuth } from "@/hooks/use-auth"
import { useT } from "@/lib/i18n"

/** The word the person types; the server takes exactly this (ee/routes/account-erasure-self.ts). */
export const DELETE_WORD = "DELETE"

/**
 * Settings → Danger zone → "Delete my account". Says only that everything
 * goes, never a list of what. The final button stays off until DELETE is typed
 * exactly; then the account is erased for good, the session ends and the
 * person lands on the sign-in page. A refusal (an admin account, one that must
 * stay for now) sends the person to support.
 */
export function DangerZoneCard() {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <section aria-labelledby="danger-zone-title" className="mt-10 rounded-lg border border-destructive/50 p-6">
      <h2 id="danger-zone-title" className="flex items-center gap-2 text-lg font-semibold text-destructive">
        <TriangleAlert className="h-5 w-5" />
        {t("settings.dangerZone.title")}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">{t("settings.dangerZone.description")}</p>
      <Button variant="destructive" className="mt-4" onClick={() => setOpen(true)}>
        {t("settings.dangerZone.delete")}
      </Button>
      {open && <DeleteAccountDialog onClose={() => setOpen(false)} />}
    </section>
  )
}

function DeleteAccountDialog({ onClose }: { readonly onClose: () => void }) {
  const t = useT()
  const { signOut } = useAuth()
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  const ready = typed === DELETE_WORD && !busy

  const erase = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/v1/me/account/erase", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({ confirm: typed }),
      })
      if (!res.ok) {
        // 409: an account that cannot go from here (an admin, one under hold): support handles it.
        setError(t(res.status === 409 ? "settings.dangerZone.contactSupport" : "settings.dangerZone.failed"))
        setBusy(false)
        return
      }
      toast.success(t("settings.dangerZone.deleted"))
      try {
        await signOut()
      } catch {
        // The account is already gone: the local session is cleared either way.
        window.location.assign("/login")
      }
    } catch {
      setError(t("settings.dangerZone.failed"))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("settings.dangerZone.confirmTitle")}</DialogTitle>
          <DialogDescription>{t("settings.dangerZone.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={inputId}>{t("settings.dangerZone.typeToConfirm", { word: DELETE_WORD })}</Label>
          <Input
            id={inputId}
            value={typed}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            placeholder={DELETE_WORD}
            onChange={(e) => setTyped(e.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("settings.dangerZone.cancel")}
          </Button>
          <Button variant="destructive" disabled={!ready} onClick={() => void erase()}>
            {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t("settings.dangerZone.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
