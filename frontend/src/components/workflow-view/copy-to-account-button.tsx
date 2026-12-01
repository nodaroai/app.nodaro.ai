import type { MouseEvent } from "react"
import { Copy, Loader2, LogIn } from "lucide-react"
import { Link } from "react-router-dom"
import { useCachedUserId } from "@/hooks/use-auth"
import { useImportWorkflowJson } from "@/hooks/use-import-workflow-json"
import { workflowViewExportPath } from "@/lib/api"
import { askHeaderSignIn } from "@/lib/header-sign-in"
import { useT } from "@/lib/i18n"

const BUTTON =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-cta px-2.5 text-xs font-medium text-primary-foreground hover:bg-cta-hover disabled:opacity-60"

/** The saved copy's text, read without the session: the token is the credential. */
async function readSavedCopy(token: string): Promise<string> {
  const res = await fetch(workflowViewExportPath(token), { credentials: "omit" })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

/**
 * Under the site header, a plain click asks for the header's sign-in window:
 * the visitor signs in over the canvas and the button turns into the copy
 * button in place. A click meant for a new tab or window, a header that does
 * not open its window, and every page without that header keep the link.
 */
function signInOverThePage(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (askHeaderSignIn("action")) event.preventDefault()
}

/**
 * A view page's "make it mine" button, shown where the owner saved a
 * downloadable copy. Signed in: that saved copy (never the live canvas) is
 * imported into the visitor's own account, exactly as the downloaded file
 * would be, and opens in the editor. Signed out: a link to sign in that comes
 * back to this page, or the site header's sign-in window where there is one.
 */
export function CopyToAccountButton({ token }: { readonly token: string }) {
  const t = useT()
  const userId = useCachedUserId()
  const { importFrom, isImporting } = useImportWorkflowJson()

  if (!userId) {
    return (
      <Link to={`/login?redirect=${encodeURIComponent(`/view/${token}`)}`} className={BUTTON} title={t("workflowView.signInToCopy")} onClick={signInOverThePage}>
        <LogIn className="h-3.5 w-3.5" />
        <span className="max-sm:sr-only">{t("workflowView.signInToCopy")}</span>
      </Link>
    )
  }

  return (
    <button type="button" className={BUTTON} disabled={isImporting} onClick={() => void importFrom(() => readSavedCopy(token))}>
      {isImporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
      <span className="max-sm:sr-only">{isImporting ? t("workflowView.copyingToAccount") : t("workflowView.copyToAccount")}</span>
    </button>
  )
}
