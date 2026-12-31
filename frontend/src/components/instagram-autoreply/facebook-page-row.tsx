import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { classifySocialConnectMessage } from "@/components/integrations/social-connect-message"
import { autoReplyKeys } from "@/hooks/queries/use-instagram-autoreply-queries"
import { useT } from "@/lib/i18n"
import { getFacebookPageConnectUrl, type AutoReplyFacebookPage } from "@/lib/instagram-autoreply-api"
import { runtimeCallbackOrigin } from "@/lib/runtime-config"

/** The network whose callback page answers the Page connect (the Pages login of the Instagram provider). */
const CONNECT_PLATFORM = "instagram-standalone"

interface FacebookPageRowProps {
  /** The Page linked to the account, or null while it is not connected. */
  readonly page: AutoReplyFacebookPage | null
}

/**
 * The "Facebook Page" row under the Instagram account. An Instagram account
 * linked to a Facebook Page gets its messages through the Page, so the Page is
 * connected here too; the same connection lets rules answer on the Page.
 */
export function FacebookPageRow({ page }: FacebookPageRowProps) {
  const t = useT()
  const qc = useQueryClient()
  const [connecting, setConnecting] = useState(false)
  const stopRef = useRef<(() => void) | null>(null)

  useEffect(() => () => stopRef.current?.(), [])

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: autoReplyKeys.accounts() })
  }, [qc])

  const connect = useCallback(async () => {
    setConnecting(true)
    try {
      const { url } = await getFacebookPageConnectUrl()
      const popup = window.open(url, "social-auth-facebook-page", "width=600,height=700,scrollbars=yes")
      const finish = () => {
        stopRef.current?.()
        stopRef.current = null
        setConnecting(false)
        refresh()
      }
      // Only the pop-up opened above, from its callback page's origin, can end
      // the connect; any other message is ignored and changes nothing.
      const handler = (e: MessageEvent) => {
        const verdict = classifySocialConnectMessage(e, {
          popup,
          expectedOrigin: runtimeCallbackOrigin(),
          platform: CONNECT_PLATFORM,
        })
        if (verdict.kind === "ignore") return
        if (verdict.kind === "connected") toast.success(t("igAuto.fbConnected"))
        else toast.error(verdict.message ?? t("igAuto.fbConnectFailed"))
        finish()
      }
      window.addEventListener("message", handler)
      const interval = setInterval(() => {
        if (popup?.closed) finish()
      }, 1000)
      stopRef.current = () => {
        clearInterval(interval)
        window.removeEventListener("message", handler)
      }
    } catch {
      toast.error(t("igAuto.fbConnectFailed"))
      setConnecting(false)
    }
  }, [refresh, t])

  const connected = page !== null && !page.reconnectNeeded
  const state = page === null
    ? t("igAuto.fbNotConnected")
    : page.reconnectNeeded
      ? t("igAuto.fbReconnectState", { name: page.name })
      : t("igAuto.fbConnectedState", { name: page.name })

  return (
    <div className="flex flex-col gap-2 border-t pt-3" data-testid="facebook-page-row">
      <div className="flex flex-wrap items-center gap-3">
        <div
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1877f2] text-base font-bold text-white"
          aria-hidden
        >
          f
        </div>
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold">{t("igAuto.fbTitle")}</span>
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {state}
          </span>
        </div>
        {!connected && (
          <Button
            type="button"
            size="sm"
            className="ms-auto bg-[#1877f2] text-white hover:bg-[#166fe5]"
            disabled={connecting}
            onClick={() => void connect()}
          >
            {connecting && <Loader2 className="h-4 w-4 animate-spin" />}
            {page === null ? t("igAuto.fbConnect") : t("igAuto.fbReconnect")}
          </Button>
        )}
      </div>
      {!connected && (
        <p className="rounded-md border border-[#1877f2]/30 bg-[#1877f2]/5 p-2.5 text-xs text-muted-foreground">
          {t("igAuto.fbHint")}
        </p>
      )}
    </div>
  )
}
