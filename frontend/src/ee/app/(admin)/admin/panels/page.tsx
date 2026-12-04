import { useParams } from "react-router-dom"
import { useAdminPanels } from "@/ee/hooks/queries/use-admin-panels"
import { usePanelLanguage } from "@/ee/lib/admin-panel-language"
import { PanelFrame, PanelPage } from "@/ee/components/admin/panels/panel-page"
import { PANEL_CHROME } from "@/ee/components/admin/panels/panel-style"

/**
 * Admin → a panel a server plugin declares (`/admin/panels/:id`). The page is
 * generic: it finds the panel in `GET /v1/admin/panels` and shows whatever the
 * panel's own route answers, full width, in the language the admin picked.
 */
export default function AdminPanelRoutePage() {
  const { id = "" } = useParams<{ id: string }>()
  const [lang, setLang] = usePanelLanguage()
  const { data: panels, isPending, isError } = useAdminPanels(true)
  const panel = panels?.find((entry) => entry.id === id)
  const dir = lang === "he" ? "rtl" : "ltr"
  const chrome = PANEL_CHROME[lang]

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
  // A new session per panel and per route (a deploy may move a panel's route).
  return <PanelPage key={`${panel.id} ${panel.route}`} panel={panel} lang={lang} onLanguage={setLang} />
}
