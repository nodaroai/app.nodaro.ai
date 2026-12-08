import { useParams, useSearchParams } from "react-router-dom"
import { useAdminPanels } from "@/ee/hooks/queries/use-admin-panels"
import { usePanelLanguage } from "@/ee/lib/admin-panel-language"
import { PanelFrame, PanelPage } from "@/ee/components/admin/panels/panel-page"
import { PANEL_CHROME } from "@/ee/components/admin/panels/panel-style"

/** The longest view id the page passes on from its address. */
const VIEW_ID_MAX = 100

/** The view the page's address names (`?view=`), or none: what the panel opens on. */
function firstViewOf(params: URLSearchParams): string | undefined {
  const named = params.get("view")?.trim() ?? ""
  return named.length > 0 && named.length <= VIEW_ID_MAX ? named : undefined
}

/**
 * Admin → a panel a server plugin declares (`/admin/panels/:id`). The page is
 * generic: it finds the panel in `GET /v1/admin/panels` and shows whatever the
 * panel's own route answers, full width, in the language the admin picked.
 * `?view=<id>` opens the panel on that view (a tab of it), so another admin
 * page can link to one; the panel's route decides what an id it does not know
 * shows.
 */
export default function AdminPanelRoutePage() {
  const { id = "" } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const [lang, setLang] = usePanelLanguage()
  const { data: panels, isPending, isError } = useAdminPanels(true)
  const panel = panels?.find((entry) => entry.id === id)
  const dir = lang === "he" ? "rtl" : "ltr"
  const chrome = PANEL_CHROME[lang]
  const firstView = firstViewOf(params)

  if (isPending && !panels) {
    return (
      <PanelFrame lang={lang} dir={dir} busy onLanguage={setLang}>
        <p className="text-[15px]">{chrome.loading}</p>
      </PanelFrame>
    )
  }
  if (!panel) {
    return (
      <PanelFrame lang={lang} dir={dir} title={id} onLanguage={setLang}>
        <p role="alert" className="text-[15px]">
          {isError && !panels ? chrome.loadFailed : chrome.notFound}
        </p>
      </PanelFrame>
    )
  }
  // A new session per panel, per route (a deploy may move a panel's route) and per view the address names (a link to another tab of the panel shown).
  return <PanelPage key={`${panel.id} ${panel.route} ${firstView ?? ""}`} panel={panel} lang={lang} firstView={firstView} onLanguage={setLang} />
}
